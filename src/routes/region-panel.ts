/**
 * 地区节点面板：控制器（渲染 / 分页 / 探测动作 / 自助写回）与它的展示缓存。
 * 从 `routes/tools.ts` 抽出来的原因：那个文件同时挂着 proxyip 与 debug 的再导出，
 * 面板逻辑占了大半篇幅，改动时看不出「这一改会影响谁」。
 */
import { RELAY_FAMILY } from "../px/relay-family";
import { EG } from "../facts/egfacts";
import { REGION_CACHE, buildPanelPage, decoratePanelRows, panelOrder } from "../route/read-models";
import { POOL_MEMORY } from "../px/pool-memory";
import { ISOLATE } from "../core/state";
import { SEED_STORE } from "../px/seed";
import { NODE_MEMORY } from "../core/node-memory";
import { IpFamily, IpKind } from "../core/enums";
import { QUALITY, qualityOf, COVERAGE, CONN_OBS } from "../px/regions";
import { aliveList, ensurePool, nsOf } from "../px/pool";
import { ScanHouse } from "../px/scan";
import { SOCKS } from "../px/selector";
import { geoLabel, probeSni } from "../px/probe";
import { html } from "../edge/respond";
import { adminOnly } from "../edge/auth";
import { splitRelay, relayIpOf } from "../core/relay-addr";
import { CONNECT_MS } from "../core/util";
import { BudgetedIO } from "../core/budgeted-io";
import type { UserCtx } from "../edge/respond";
import { renderRegionsPage, levelBadge, kindLabel, ccTag } from "../views/regions";
import type { RegionNodeRow } from "../route/read-models";
import { saveUsers } from "../proxy/protocol";
import { regionConfig, regionConfigList, type RegionConfig } from "../route/region-config";
import { runTfb } from "../route/tfb";


/**
 * 功能：根据单节点探测的状态码与响应字节，得出「连通 / 被 ban」的诊断结论。
* @param status HTTP 状态码（0 = 无应答）
* @param bytes 响应字节数
* @returns 中文结论
 */
export function nodeCheckConclusion(status: number, bytes: number): string {
  if (status >= 200 && status < 400) return "连通正常";
  if (status === 403 && bytes > 0 && bytes <= 2048) return "疑似被 ban（小响应 403，族拒绝）";
  if (status >= 400) return "HTTP " + status + "（可能被拒绝或业务 403）";
  return "无应答（连不上或超时）";
}

/** 功能：从存活表/seed 名单里查一个通道（IP / host:port / direct）的国家码，给探测结果标注出口国家。；@param relay 通道名："direct" / 纯 IP / host:port；@returns 两位大写国家码；查不到返回空串 */
export function countryOf(relay: string): string {
  if (relay === "direct") return String(ISOLATE.colo || "").toUpperCase();
  const [host] = splitRelay(relay, 443);
  // 展示优先真实 ISO 码：alive.cc / seed 桶键是机场码，不能当出口国家
  const iso = QUALITY.getIso(host);
  if (iso) return iso;
  // 先按完整 key 命中，再按 host 扫存活表（探测结果可能只带 IP 不带端口）
  const exact = NODE_MEMORY.alive.get(relay) || NODE_MEMORY.alive.get(host + ":443");
  if (exact?.cc) return String(exact.cc).toUpperCase();
  for (const node of NODE_MEMORY.alive.values()) {
    if (node.h === host && node.cc) return String(node.cc).toUpperCase();
  }
  const byColo = (SEED_STORE.document && SEED_STORE.document.byColo) || {};
  for (const [cc, bucket] of Object.entries(byColo)) {
    for (const n of bucket?.nodes || []) {
      if ((n.h === host || n.k === relay) && (n.cc || cc)) return String(n.cc || cc).toUpperCase();
    }
  }
  return "";
}
/** RFC 5737 文档地址段：不浪费子请求查、也避免测试假 IP 污染展示缓存 */
function isDocIp(h: string): boolean {
  return /^(192\.0\.2|198\.51\.100|203\.0\.113)\./.test(h);
}

/** 给展示层补真实 ISO 国家码：alive.cc/seed 存的是 CF 机场码，按出口 IP 批量查真实码回填 */
async function ensureIsoCountries(budget: BudgetedIO = BudgetedIO.unlimited()): Promise<number> {
  // 只查 IPv4 出口（v6 字面量含冒号，第三方源对它的字段不稳定），alive ∪ seed 去重
  const hosts = new Set<string>();
  for (const n of NODE_MEMORY.alive.values()) if (n.h && !n.h.includes(":")) hosts.add(n.h);
  const byColo = (SEED_STORE.document && SEED_STORE.document.byColo) || {};
  for (const bucket of Object.values(byColo)) {
    for (const n of bucket?.nodes || []) if (n.h && !n.h.includes(":")) hosts.add(n.h);
  }
  // 已缓存/负缓存内的都不重查（否则每 GET 重发 ip-api，1102 累积源）；geoLabel 单次≤100 IP，超出下轮补。
  const need = [...hosts].filter((h) => QUALITY.isoNeeded(h) && !isDocIp(h)).slice(0, 100);
  if (!need.length) return 0;
  for (const h of need) QUALITY.markIsoTried(h);
  const iso = await geoLabel(need, undefined, budget);
  let n = 0;
  // 结果写进展示专用表，绝不碰选路用的 alive.cc（那边存的是 CF 机场码）
  for (const [h, cc] of Object.entries(iso)) { QUALITY.noteIso(h, cc); n++; }
  return n;
}

/**
 * 功能：地区节点浏览器 —— 列出 alive ∪ seed 的全部已知节点及其质量/族/覆盖/目标延迟。
 */
export class RegionsView {
  /** 用户上下文（url 取 site 参数、auth 取当前用户配置） */
  private readonly c: UserCtx;
  /** 构造时保存上下文，不做任何 I/O */
  constructor(c: UserCtx) {
    this.c = c;
  }


  /**
   * 功能：JSON 输出（?format=json 显式请求，?limit= 可收窄）。
   * @param rows 本次要输出的行（可能是截断后的一段）
   * @param target 站点
   * @param total 截断前的总行数（响应里要如实带上，否则调用方以为拿到了全池）
   * @returns JSON 响应
   */
  private jsonView(rows: RegionNodeRow[], target: string, total: number): Response {
    const keys = rows.map((r) => r.key);
    const text = JSON.stringify({ // 紧凑序列化：带缩进的 650 KB 光 stringify 就吃满免费版 CPU
      nodes: rows,
      // 截断必须自证：`?format=json` 默认只回 200 行，没有这两个字段时调用方会把 12% 当全量
      total,
      limitedTo: rows.length,
      truncated: rows.length < total,
      coverage: COVERAGE.stats(keys),
      target,
      sample: Object.keys(nsOf(keys.slice(0, 32), 32)).length, // 只算前 32 个（nsOf 会算分，整池太贵）
      s5: SOCKS.snap(), // 通用出口（公共 SOCKS5）：能到任意站点，与 CF 中继是两回事
    });
    return new Response(text, { headers: { "content-type": "application/json;charset=utf-8" } });
  }

  /**
   * 功能：渲染自助面板 HTML 文本（不含响应头，便于整体进缓存）。
   * @param rows 本页展示行
   * @param cfg 本次配置快照
   * @param page 当前页（1 起）
   * @param pages 总页数
   * @param total 截断前的总行数
   * @returns HTML 文本
   */
  private pageText(rows: RegionNodeRow[], cfg: RegionConfig, page: number, pages: number, total: number): string {
    // 页面表单和行投影使用同一站点，避免漏传查询参数时只回显站点却不显示已有延迟。
    return renderRegionsPage({ rows: decoratePanelRows(rows, cfg.targetHost), target: cfg.targetHost,
      page, pages, total, userId: this.c.id, pageKey: this.c.pageKey || "", regions: cfg.regions,
      pinnedNodes: cfg.pinned, topN: cfg.topN });
  }

  /**
   * 功能：`?prof=1` —— 把 GET 的每一步单独计时，回答「1102 到底是哪一步吃满 CPU」。
   *
   * 为什么需要它：免费版每请求只有约 10 ms CPU，`/regions` 的冷路径要读整池、建 1600 行表、
   * 再渲染 90 KB 页面；只看总耗时分不清是哪一步吃满预算。这个端点把各步分别打点。
   *
   * 两种口径：默认测**线上真实形态**（不读池子、不清缓存，与 `run()` 今天的读路径一致）；
   * 加 `&cold=1` 才模拟冷 isolate（读存活表 + 读整池 + 清掉行缓存与名次表）。
   * 之所以要分开：7.574 复测发现「点两下 prof 就全 503」——prof 自己在跑 GET 已经不跑的
   * `ensurePool`/`aliveList`，测的是已经不存在的成本。
   * @returns 分步耗时 JSON
   */
  private async profile(): Promise<Response> {
    const clock = () => performance.now();
    const marks: Record<string, number> = {};
    const cold = this.c.url.searchParams.get("cold") === "1";
    let t0 = clock();
    // 只有冷口径才去读池子与存活表：它们是 7.574 从 GET 里删掉的固定成本
    if (cold && this.c.env) await aliveList(this.c.env);
    marks.aliveMs = Math.round(clock() - t0);
    t0 = clock();
    if (cold && this.c.env) await ensurePool(this.c.env);
    marks.poolMs = Math.round(clock() - t0);
    t0 = clock();
    if (cold) {
      REGION_CACHE.rows = null;
      REGION_CACHE.order = null;
    }
    const order = await panelOrder(this.c.env);
    marks.orderMs = Math.round(clock() - t0);
    marks.orderRows = order.length;
    t0 = clock();
    const rows = (await buildPanelPage(this.c.env, 0, 40)).rows;
    marks.buildMs = Math.round(clock() - t0);
    const cfg = regionConfig(this.c.auth.list.find((x) => x.id === this.c.id), "");
    t0 = clock();
    // 单独量一次「补站点相关列」的成本；下面 pageText 内部还会再补一次（renderMs 因此含它）
    const slice = decoratePanelRows(rows, cfg.targetHost);
    marks.decoratedRows = slice.length;
    marks.decorateMs = Math.round(clock() - t0);
    t0 = clock();
    const text = this.pageText(rows.slice(0, 40), cfg, 1, Math.max(1, Math.ceil(rows.length / 40)), rows.length);
    marks.renderMs = Math.round(clock() - t0);
    return Response.json({ ok: true, rows: rows.length, alive: NODE_MEMORY.alive.size,
      pool: POOL_MEMORY.rows.length, htmlBytes: text.length, marks });
  }

  /**
   * 功能：`?data=1&from=&n=` —— 面板的紧凑数据段（客户端渲染用）。
   *
   * 为什么必须分段：`?format=json` 全量 1600 行序列化约 400 KB，3 并发实测 98% 被 1102 杀掉；
   * 而一次只回 200 行（约 15 KB）既能把「浏览到最后一个节点」交给客户端连续加载，
   * 又不会让单次调用突破 CPU 上限。字段用数组而不是对象：键名在 1600 行上要重复 15 次。
   *
   * 每行顺序：`[id, cc, fam, level, kind, probed, dead, dn, dat, rtt, reach, blk, proxy, vpn, alive]`
   * - `fam` 取出口族事实（4/6/0），不是地址字面量推断的结果；
   * - `level` 只有 `probed` 为真时才有意义，`0` 表示未测（页面必须显示「未测」）；
   * - `reach` 1=可用 / -1=不通 / 0=未测；`blk` >1 表示封锁代价倍数。
   *
   * @param cfg 本次配置快照（含用于显示延迟的目标站）
   * @returns 紧凑 JSON 段（total 是全表行数，rows 只含本次这一段）
   */
  private async dataView(cfg: RegionConfig): Promise<Response> {
    const q = this.c.url.searchParams;
    const want = Math.max(0, Math.trunc(Number(q.get("from"))) || 0);
    const n = Math.min(300, Math.max(1, Math.trunc(Number(q.get("n"))) || 200));
    // 只材料化这一段：过去是先建 1600 行再 slice，客户端每滚一段目录都让服务端重算全表
    const pg = await buildPanelPage(this.c.env, want, n);
    // 偏移超过总数要报「总数、空页」，客户端靠这个判断已经到底了
    const from = Math.min(pg.total, want);
    // 再补站点数据，不为本段以外的节点重复查表。末段 n 必须报告实际返回数。
    const slice = decoratePanelRows(pg.rows, cfg.targetHost);
    const body = slice.map((r) => [
      r.key,
      r.country,
      r.egFamily || 0,
      r.levelKnown ? r.level : "unknown",
      String(r.kind),
      r.probed ? 1 : 0,
      r.dead ? 1 : 0,
      r.deadCount || 0,
      r.deadAt || 0,
      r.rtt == null ? -1 : Math.round(r.rtt),
      r.reach > 0 ? 1 : r.reach < 0 ? -1 : 0,
      r.blkPenalty > 1 ? Math.round(r.blkPenalty * 10) / 10 : 1,
      r.proxy ? 1 : 0,
      r.vpn ? 1 : 0,
      r.alive ? 1 : 0,
    ]);
    return Response.json({ total: pg.total, from, n: slice.length, cfg, rows: body });
  }

  /** 功能：POST 手动探测，指定网站走 runTfb、逐节点走质量重探；@returns 结果文本或等待提示 */
  private async probe(f: FormData): Promise<Response> {
    const op = String(f.get("op") || "");
    // 先把三张表补齐：POST 可能落在没 GET 过的 isolate，否则分派出去的方法会看到半张表
    await this.loadPanels();
    if (op === "socks") {
      return this.probeSocks(f);
    }
    if (op === "sitecheck") {
      return this.probeSite(f);
    }
    if (op === "probe") {
      return this.probeBatch(f);
    }
    if (op === "requality") {
      return this.probeQuality(f);
    }
    if (op === "fam") {
      return this.probeEgress(f);
    }
    if (op.startsWith("nodecheck:")) return this.probeNode(f);
    return new Response("未知操作", { status: 400 });
  }

  /**
   * 功能：懒载入面板三张表 —— POST 可能落到没 GET 过的 isolate，不载就只有半张表。
   * @returns 无
   */
  private async loadPanels(): Promise<void> {
    // aliveList 带 30 分钟缓存；`byColo` 为空说明 seed 从未读过
    if (this.c.env && !NODE_MEMORY.alive.size && !(SEED_STORE.document.byColo && Object.keys(SEED_STORE.document.byColo).length)) {
      await aliveList(this.c.env);
    }
    // 冷 isolate 池空则载入，否则「列全池」只剩 alive
    if (this.c.env && !POOL_MEMORY.rows.length) await ensurePool(this.c.env);
    await ensureIsoCountries(this.c.budget);
  }

  /**
   * 功能：公共 SOCKS5 池 —— refill=1 先抓列表，再实测验证若干条（每条一次 connect）。
   *
   * 验证口径（7.568 起）：握手成功还不够，必须让代理真的把 `www.example.com` 的 HTTP
   * 状态行读回来 —— 这才叫「能到非 CF 站」。结果里的成功数因此可以直接当「通用出口条数」看。
   * @param f 表单体
   * @returns 文本结果
   */
  private async probeSocks(f: FormData): Promise<Response> {
    if (String(f.get("refill") || "") === "1") await SOCKS.refill(this.c.env, this.c.budget);
    if (!SOCKS.snap().n) return new Response("公共代理池为空：请先抓取列表");
    const r = await SOCKS.verify(this.c.budget);
    // 抓完立刻写回共享清单：否则面板这一轮的成果只活在某一个 isolate 的内存里（7.569 的教训）
    await SOCKS.persist(this.c.env);
    const s = SOCKS.snap();
    return new Response(
      `公共代理：共 ${s.n} 条，本轮验证成功 ${r.ok}、失败 ${r.bad}；当前能到非 CF 站的共 ${s.nonCf} 条`,
    );
  }

  /**
   * 功能：「测连通」——只回答「这个站点现在能不能打开、是不是被 ban」，不做批量探测。
   * @param f 表单体（site）
   * @returns 文本结果
   */
  private async probeSite(f: FormData): Promise<Response> {
    const site = String(f.get("site") || "").trim().slice(0, 256);
    if (!site) return new Response("请先填写要检查的网站", { status: 400 });
    // 与 `probeBatch` 共用同一把键与同一窗口：两条入口探的是同一件事，节流漏一条就等于没有
    // （不节流时任何合法 uuid 都能反复让 DO 打两次往返并拨三条中继）。
    const ck = "s:" + site;
    if (!QUALITY.recheckReady(ck, 60_000)) return new Response("该站点 1 分钟内已探测过，请稍候再试");
    QUALITY.recheckMark(ck);
    const resp = await runTfb({ env: this.c.env }, site, 1, "", 3);
    const out = (await resp.json().catch(() => ({}))) as {
      verdict?: string;
      probed?: number;
      okN?: number;
      rows?: Array<{ relay: string; ok?: boolean; status?: number; err?: string }>;
    };
    const rows = (out.rows || []).slice(0, 4).map((r) => `${r.relay === "direct" ? "直连" : r.relay}：${r.ok ? "HTTP " + r.status : r.err || "失败"}`);
    return new Response(`检查 ${site}：${out.verdict || "?"} ${out.okN ?? 0}/${out.probed ?? 0}\n` + rows.join("\n"));
  }

  /**
   * 功能：指定网站批量探测 —— 复用 `/debug?tfb` 的同一实现，结果行写进 CONN_OBS 供面板显示延迟。
   * @param f 表单体（site、nodes）
   * @returns 文本结果
   */
  private async probeBatch(f: FormData): Promise<Response> {
    const site = String(f.get("site") || "").trim().slice(0, 256);
    if (!site) return new Response("请先填写要探测的网站", { status: 400 });
    // 勾选节点批量探测：nodes 是逗号分隔的 host:port；没勾就回退全池自动挑（原行为）。最多 12 条守 DO 预算
    const picked = f.getAll("nodes").map(String).flatMap((x) => x.split(",")).map((x) => x.trim()).filter(Boolean).slice(0, 12);
    const list = picked.join(",");
    const n = picked.length || 2;
    const ck = "s:" + site + (list ? "|" + list : "");
    if (!QUALITY.recheckReady(ck, 60_000)) return new Response("该站点 1 分钟内已探测过，请稍候再试");
    QUALITY.recheckMark(ck);
    const resp = await runTfb({ env: this.c.env }, site, n, list, Math.min(12, Math.max(3, n)));
    const out = (await resp.json().catch(() => ({}))) as { verdict?: string; probed?: number; okN?: number; rows?: Array<{ relay: string; status?: number; ms?: number }> };
    // 只去 IPv6 的方括号，不能把 host:port 的冒号也删掉（否则出现 45.136.117.194443 这种粘连）；
    // 每行前置出口国家码（从存活表/seed 查，零子请求），让「探测完显示国家」在结果里可见
    const rows = (out.rows || []).slice(0, 8).map((r) => {
      const relay = String(r.relay);
      const cc = ccTag(countryOf(relay));
      return `${cc}${relay.replace(/[[\]]/g, "")}:${r.status ?? "?"}/${r.ms ?? "?"}ms`;
    });
    return new Response(`探测 ${site}：${out.verdict || "?"} ${out.okN ?? 0}/${out.probed ?? 0} 成功\n` + rows.join("\n"));
  }

  /**
   * 功能：逐节点质量重探 —— 复用 QualityProbe.qualityOf（6 源合并），缓存 3 天，手动可强制刷新。
   * @param f 表单体（key、json）
   * @returns 结构化 JSON 或文本结果
   */
  private async probeQuality(f: FormData): Promise<Response> {
    const key = String(f.get("key") || "").trim().slice(0, 256);
    if (!key) return new Response("缺少节点", { status: 400 });
    const qk = "q:" + key;
    if (!QUALITY.recheckReady(qk, 60_000)) return new Response("该节点 1 分钟内已重探过，请稍候再试");
    QUALITY.recheckMark(qk);
    const [h] = splitRelay(key, 443);
    const fam = h.includes(":") ? IpFamily.IPv6 : IpFamily.IPv4;
    const q = await qualityOf(key, h, this.c.budget, fam);
    // 质量只查 IP 情报不拨节点；补一次拨号（扣 connect 不占 sub），黑洞节点当场暴露
    const [rh, rp] = splitRelay(key, 443);
    const sn = await probeSni(rh, rp, "www.cloudflare.com", CONNECT_MS, this.c.budget);
    const reachable = !!sn.hs && !sn.err;
    CONN_OBS.note(ISOLATE.colo || "??", key, "@reach", reachable ? 200 : 0, sn.hs || 0, fam, Date.now());
    const tags = [String(q.level), String(q.kind), q.proxy ? "代理" : "", q.vpn ? "VPN" : ""].filter(Boolean);
    const cc = ccTag(countryOf(key));
    // 出口族（中继自己从哪个地址族出网）：跨 isolate 的客观事实，面板「出口族」列直接用它
    // 族未知就顺手探一次：面板点「探测」时用户期待当场看到出口族，而族事实只由 cron 慢速积累
    const egressFam = EG.famOf(h);
    // 族未知时不再让用户干等：现探丢进后台（waitUntil），响应立刻回 pending，
    // 前端隔 2 秒问一次 op=fam —— 探测本身要经 DO 走一次 userland TLS，几秒起步
    if (!egressFam) this.c.ctx.waitUntil(RELAY_FAMILY.probeOne(this.c.env, this.c.budget, key).catch(() => 0));
    // 「非 CF」列与族解耦：中继只转发 Cloudflare 托管站点（非 CF 站点一律不转发），
    // 所以只要这次拨号证明中继可用，非 CF 一栏就已经有结论 —— 不必等族探出来再判
    // 「不通」与「未测」必须分开：未测 = 还没探过（族与可达都未知），不通 = 探了、连不上
    const other = reachable ? "不转发" : "不通";
    const famProbe = egressFam ? "cache" : "pending";
    // 面板按钮带 json=1：返回结构化结果供前端回填表格对应行，不跳转；文本路径保持不变（兼容旧测试/脚本）
    if (String(f.get("json") || "") === "1") {
      return Response.json({ ok: true, key, cc, fam: egressFam, family: egressFam, famProbe, other, org: q.org || "", reachable, reachMs: sn.hs || 0, level: String(q.level), kind: String(q.kind), proxy: !!q.proxy, vpn: !!q.vpn, label: tags.join(" / "), badge: levelBadge(String(q.level)), kindHtml: kindLabel(q.kind as IpKind) });
    }
    return new Response(`重探 ${cc}${key}：${tags.join(" / ")}`);
  }

  /**
   * 功能：前端轮询出口族 —— 后台现探写进 EG 之后就能读到（不占 connect，只读事实表）。
   * @param f 表单体（key）
   * @returns `{ ok, key, fam }`
   */
  private async probeEgress(f: FormData): Promise<Response> {
    const key = String(f.get("key") || "").trim().slice(0, 256);
    const [h] = splitRelay(key, 443);
    return Response.json({ ok: true, key, fam: EG.famOf(h) });
  }

  /**
   * 功能：对指定节点测用户输入的网站 —— 钉一条中继跑 runTfb 看连通与被 ban（只诊断展示）。
   * @param f 表单体（op 里带节点、checkSite）
   * @returns 文本结果
   */
  private async probeNode(f: FormData): Promise<Response> {
    const key = String(f.get("op") || "").slice("nodecheck:".length).trim().slice(0, 256);
    const site = String(f.get("checkSite") || "").trim().slice(0, 256);
    if (!key || !site) return new Response("缺少节点或网站", { status: 400 });
    const ck = "nc:" + key + ":" + site;
    if (!QUALITY.recheckReady(ck, 60_000)) return new Response("该节点对该站 1 分钟内已测过，请稍候再试");
    QUALITY.recheckMark(ck);
    // runTfb 内部仍按「两批共识 + 有 2xx」写判定
    const resp = await runTfb({ env: this.c.env }, site, 1, key);
    const out = (await resp.json().catch(() => ({}))) as {
      verdict?: string;
      rows?: Array<{ relay: string; ok: boolean; status?: number; bytes?: number; ms?: number }>;
    };
    const ip = relayIpOf(key);
    const row = (out.rows || []).find((r) => relayIpOf(String(r.relay)) === ip);
    const status = row?.status || 0;
    const bytes = row?.bytes || 0;
    // 737B「IPv6」这类族拒绝是小响应 403；业务 403 通常是整页，靠 body 大小只做诊断标签
    const conclusion = nodeCheckConclusion(status, bytes);
    const cc = ccTag(countryOf(key));
    return new Response("节点 " + cc + key + " → " + site + "\n结论：" + conclusion + "\n状态码：" + (status || "无") + " 字节：" + (bytes || "无") + " 耗时：" + (row?.ms ?? "无") + "ms\n判定：" + (out.verdict || "?"));
  }

  /**
   * 功能：POST 自助写回 —— 只改当前用户的地区配置，写进该用户的托管记录。
   * @returns 303 回到面板；用户表读失败或用户不存在时给对应状态码
   */
  private async post(): Promise<Response> {
    const f = await this.c.request.formData();
    // 探测类 POST 不改用户配置，也不依赖用户表可读性；单独分派
    // 页面上刚渲染的探测结论马上就会过期：先失效页面缓存，否则 303 回来看到的是旧结论（≤30 s）
    REGION_CACHE.page = null;
    const opRaw = String(f.get("op") || "");
    if (opRaw === "probe" || opRaw === "fam" || opRaw === "requality" || opRaw === "socks" || opRaw === "sitecheck" || opRaw.startsWith("nodecheck:")) return this.probe(f);
    const cur = this.c.auth;
    if (cur.ok === false) return new Response("用户表暂时读不到（KV 故障），请稍后重试", { status: 503 });
    const chosen = regionConfigList(cur, this.c.id, f, "self");
    if (!chosen.ok) return new Response(chosen.err, { status: 404 });
    await saveUsers(this.c.env, chosen.list);
    // 保存后的跳转仍需页面口令，否则配置成功却落到 403；保留无口令部署的原地址。
    const suffix = this.c.pageKey ? "?k=" + encodeURIComponent(this.c.pageKey) : "";
    return new Response(null, { status: 303, headers: { location: "/" + encodeURIComponent(this.c.id) + "/regions" + suffix } });
  }

  /**
   * 功能：响应 /<uuid>/regions —— POST 写回，默认 HTML，?format=json 兼容旧输出。
   * @returns 响应
   */
  async run(): Promise<Response> {
    // ?prof=1 自己按顺序跑每一步并计时，不能被下面的懒载入抢先污染（否则 aliveMs/poolMs 恒 0）
    if (this.c.url.searchParams.get("prof") === "1") return this.profile();
    // 有些只读探针只给 url/id、不带 request；缺 request 一律按 GET 处理
    if (this.c.request && this.c.request.method === "POST") {
      // 不在 POST 入口清整表缓存：重建 1600 行会累积触发 1102；四个站点相关列本就渲染时补算，节点列表/静态列靠 30 秒 TTL 自然过期。
      return this.post();
    }
    // 读路径**不预载**名单与整池：7.573 线上串行实测 `?data=1&n=5` 也 503，说明「为渲染几行去读整池」
    // 本身就是超限来源。名次表（KV `panel:order`，cron 每 30 分钟预建）为空时才回退载一次，
    // 那是「刚部署 / 池子刚换代」的兜底，不是常态。
    // 名单（px:seed）只读一次 KV、几毫秒，且名次表的「来源完整性」依赖它；池子 35 块密文才是贵的
    if (this.c.env && !SEED_STORE.readAt) await aliveList(this.c.env);
    let order = await panelOrder(this.c.env);
    if (!order.length && this.c.env) {
      await ensurePool(this.c.env);
      order = await panelOrder(this.c.env);
    }
    // JSON 只回原始行、不带补码出来的国家名：冷 isolate 上这张表要发一次 ip-api 子请求（实测 3 并发 42% 吃 503）
    const wantJson = this.c.url.searchParams.get("format") === "json";
    // 国家码回填不进首屏关键路径：线上冷 isolate 首次 GET 要 4.6 s，大头就是这次 ip-api 往返，
    // 而它只影响「未知地区」这一列的显示。有 ctx 就放到响应之后，本轮请求先出页面。
    if (!wantJson) {
      if (this.c.ctx) this.c.ctx.waitUntil(ensureIsoCountries(this.c.budget));
      else await ensureIsoCountries(this.c.budget);
    }
    const target = (this.c.url.searchParams.get("site") || "").trim().slice(0, 253);
    // 名次表（内存 → KV 共享 → 现算）只回答「有多少行、顺序是什么」，不材料化 1600 行：
    // 冷 isolate 上「现算」是唯一贵的一步，算完进 KV 后别的 isolate 只付一次网络等待，不吃 CPU
    const totalRows = order.length;
    // 面板走这条：分段取回紧凑数组，客户端自己分组/筛选/渲染（一次给 1600 行实测被 1102 杀掉，见下）
    if (this.c.url.searchParams.get("geocc") === "1") {
      // 16 次子请求 + 一次全池 KV 提交：不是普通用户点一下面板该付的代价
      // （注释与文档都写「管理员触发」，早期却只校验了 UUID —— 任何用户都能刷这个端点）
      const deny = await adminOnly(this.c);
      if (deny) return deny;
      // 一次性补国家码：管理员触发，16 次子请求；补完面板立刻能按国家分组
      const house = new ScanHouse();
      let filled = 0;
      // 8 轮 ×2 批 = 16 次子请求：一次把 1600 行的国家码补齐（常规路径是 cron 每轮 200 个）
      for (let i = 0; i < 8; i++) {
        const got = await house.poolCountries(this.c.env);
        if (!got) break;
        filled += got;
      }
      return Response.json({ ok: true, filled });
    }
    // 原始 JSON 仅按显式站点查询；用户页和分段目录共用已保存的默认站点。
    const data = this.c.url.searchParams.get("data") === "1";
    if (wantJson && !data) {
      // 默认只回前 200 行：全量 1600 行序列化后仍近 400KB，3 并发实测 98% 被 1102 杀掉；
      // 需要全量的调用方显式写 ?limit=0，面板走 HTML 分页不受影响。
      const rawLimit = this.c.url.searchParams.get("limit");
      // 仅显式的 0 请求全量。空白、负数和非数字沿用默认页长，避免无意生成超大响应。
      const limit = rawLimit === "0" ? 0 : rawLimit && /^[1-9]\d*$/.test(rawLimit)
        ? Math.min(totalRows || 1, Number(rawLimit)) : 200;
      const jkey = target + "|" + limit + "|" + totalRows;
      const nowJson = Date.now();
      const hitJson = REGION_CACHE.freshJson(jkey, nowJson);
      // 序列化结果同样缓存 30 秒：行缓存省掉了重建，但 650 KB 的 stringify 与覆盖率统计每次都要重算
      if (hitJson !== null) {
        return new Response(hitJson, { headers: { "content-type": "application/json;charset=utf-8" } });
      }
      const pg = await buildPanelPage(this.c.env, 0, limit);
      const respJson = this.jsonView(decoratePanelRows(pg.rows, target), target, pg.total);
      const bodyJson = await respJson.text();
      REGION_CACHE.json = { t: nowJson, key: jkey, text: bodyJson };
      return new Response(bodyJson, { headers: respJson.headers });
    }
    // 全池可达 1600 条：服务端分页，避免一次性渲染数 MB HTML；JSON 默认 200 行（见上面的 limit），
    // 全量要显式 `?limit=0` —— 响应里的 total/limitedTo/truncated 就是给调用方看的截断证据
    const me = this.c.auth.list.find((x) => x.id === this.c.id);
    const cfg = regionConfig(me, target);
    if (data) return this.dataView(cfg);
    const size = 40, pages = Math.max(1, Math.ceil(totalRows / size));
    const page = Math.min(pages, Math.max(1, Math.trunc(Number(this.c.url.searchParams.get("page"))) || 1));
    // 页面缓存键：用户 + 页 + 站点 + 配置摘要。配置一改键就变，不用另写失效逻辑。
    const pkey = [this.c.id, page, cfg.targetHost, cfg.regions.join(","), cfg.pinned.join(","), cfg.topN,
      this.c.pageKey || ""].join("|");
    const nowPage = Date.now();
    const hitPage = REGION_CACHE.freshPage(pkey, nowPage);
    if (hitPage !== null) return html(hitPage);
    // 一页只有 40 行：材料化 40 行而不是 1600 行，是这次抗 1102 的核心（40× 工作量差）
    const pg = await buildPanelPage(this.c.env, (page - 1) * size, size);
    const text = this.pageText(pg.rows, cfg, page, pages, pg.total);
    REGION_CACHE.savePage(pkey, nowPage, text);
    return html(text);
  }
}

/**
 * 功能：`/<uuid>/regions` 的路由入口 —— 装配在 `RegionsView`，这里只 new 一次并跑。
 * @param {UserCtx} c 用户上下文（url 取站点参数、auth 取当前用户配置）
 * @returns {Promise<Response>} 面板 HTML 或 JSON
 */
export function regions(c: UserCtx): Promise<Response> {
  return new RegionsView(c).run();
}
