/**
 * 地区节点面板：控制器（渲染 / 分页 / 探测动作 / 自助写回）与它的展示缓存。
 * 从 `routes/tools.ts` 抽出来的原因：那个文件同时挂着 proxyip 与 debug 的再导出，
 * 面板逻辑占了大半篇幅，改动时看不出「这一改会影响谁」。
 */
import { RELAY_FAMILY } from "../px/relay-family";
import { EG } from "../facts/egfacts";
import { REGION_CACHE, buildPanelRows, decoratePanelRows } from "../route/read-models";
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
import type { RegionNodeRow } from "../views/regions";
import { regionConfigList, saveUsers } from "../proxy/protocol";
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

  /** 功能：渲染自助面板 HTML；@param rows 展示行；@param target 站点；@returns HTML 响应 */
  private htmlView(rows: RegionNodeRow[], target: string, page: number, pages: number, total: number): Response {
    // 查询编排只组装当前用户的只读数据；HTML 与安全转义由视图层负责。
    const me = this.c.auth.list.find((x) => x.id === this.c.id);
    const cov = COVERAGE.stats(rows.map((r) => r.key));
    const socks = SOCKS.snap();
    // 没有 ?site= 时回填用户存过的 targetHost：不回填就是「换个浏览器打开 → 输入框空 → 保存即抹掉」
    const shown = target || String(me?.targetHost || "");
    return html(renderRegionsPage({ rows, target: shown, page, pages, total, userId: this.c.id,
      pageKey: this.c.pageKey || "", regions: me?.regions || [], pinnedNodes: me?.pinnedNodes || [],
      topN: me?.regionTopN || 3, coveredCount: cov.probed, socksCount: socks.n, socksOk: socks.ok }));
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
   * @param rows 全量展示行（已按可用度排好序）
   * @param target 当前目标站（补延迟/成功率用）
   * @returns 紧凑 JSON 段
   */
  private dataView(rows: RegionNodeRow[], target: string): Response {
    const q = this.c.url.searchParams;
    const from = Math.max(0, Number(q.get("from")) || 0);
    const n = Math.min(300, Math.max(1, Number(q.get("n")) || 200));
    const slice = decoratePanelRows(rows.slice(from, from + n), target);
    // 用户配置：面板首次加载据此回填输入框与每区上限（与 htmlView 同一个来源）
    const me = this.c.auth.list.find((x) => x.id === this.c.id);
    const cfg = {
      // 与 `htmlView` 的 `const shown = target || String(me?.targetHost || "")` 保持同一优先级：
      // 反过来的话首屏输入框按 ?site= 回填、随后被 ?data=1 改回存值，保存下去的目标站与屏幕上的不一致。
      targetHost: String(target || me?.targetHost || ""),
      topN: Number(me?.regionTopN || 3),
      // 已保存的节点：面板按它回填勾选。不带这一项时客户端只能显示「已保存 0 个」，
      // 而保存按钮按勾选重算 nodes/regions ⇒ 点一次保存就把已存配置清空
      pinned: (me?.pinnedNodes || []).slice(0, 24),
    };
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
    return Response.json({ total: rows.length, from, n: slice.length, cfg, rows: body });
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
   * @param f 表单体
   * @returns 文本结果
   */
  private async probeSocks(f: FormData): Promise<Response> {
    if (String(f.get("refill") || "") === "1") await SOCKS.refill(this.c.env, this.c.budget);
    if (!SOCKS.snap().n) return new Response("公共代理池为空：请先抓取列表");
    const r = await SOCKS.verify(this.c.budget);
    return new Response(`公共代理：共 ${SOCKS.snap().n} 条，本轮验证成功 ${r.ok}、失败 ${r.bad}`);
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
    const opRaw = String(f.get("op") || "");
    if (opRaw === "probe" || opRaw === "fam" || opRaw === "requality" || opRaw === "socks" || opRaw === "sitecheck" || opRaw.startsWith("nodecheck:")) return this.probe(f);
    const cur = this.c.auth;
    if (cur.ok === false) return new Response("用户表暂时读不到（KV 故障），请稍后重试", { status: 503 });
    // 客户勾选写进 nodes（逗号分隔）才是本次权威；pinnedNodes 隐藏输入只是无 JS 时的旧值兜底。
    // 若照旧读隐藏输入，新勾的节点永远存不上（勾 3 个，存进去的还是上一次的旧值）。
    const nodeField = f.getAll("nodes").map(String).join(",");
    // 同一地区可能被多个隐藏输入重复提交，先去重去空：清空全部勾选必须真的清空
    const regions = [...new Set(f.getAll("regions").map(String).flatMap((x) => x.split(",")).map((x) => x.trim()).filter(Boolean))];
    const topN = Number(f.get("topN")) || 3;
    // 表单没带目标站（换了浏览器 / 清过草稿 / JS 未加载）时保留已存值：
    // 空串无条件覆盖会让「地区节点名带目标站延迟」这个功能静默失效
    const typed = String(f.get("targetHost") || "").trim();
    const targetHost = typed || String(this.c.auth.list.find((x) => x.id === this.c.id)?.targetHost || "");
    const pinnedNodes = nodeField
      ? [...new Set(nodeField.split(",").map((x) => x.trim()).filter(Boolean))].slice(0, 24)
      : f.getAll("pinnedNodes").map(String);
    const chosen = regionConfigList(cur, this.c.id, regions, topN, targetHost, pinnedNodes);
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
    // 有些只读探针只给 url/id、不带 request；缺 request 一律按 GET 处理
    if (this.c.request && this.c.request.method === "POST") {
      // 不在 POST 入口清整表缓存：重建 1600 行会累积触发 1102；四个站点相关列本就渲染时补算，节点列表/静态列靠 30 秒 TTL 自然过期。
      return this.post();
    }
    // 冷 isolate 先载名单再渲染，否则面板恒空；aliveList 自带 30 分钟缓存，暖 isolate 几乎零成本
    if (this.c.env && !NODE_MEMORY.alive.size && !(SEED_STORE.document.byColo && Object.keys(SEED_STORE.document.byColo).length)) {
      await aliveList(this.c.env);
    }
    if (this.c.env && !POOL_MEMORY.rows.length) await ensurePool(this.c.env); // 冷 isolate 池空则载入，否则「列全池」只剩 alive
    // JSON 只回原始行、不带补码出来的国家名：冷 isolate 上这张表要发一次 ip-api 子请求（实测 3 并发 42% 吃 503）
    const wantJson = this.c.url.searchParams.get("format") === "json";
    if (!wantJson) await ensureIsoCountries(this.c.budget);
    const target = (this.c.url.searchParams.get("site") || "").slice(0, 256);
    const rows = buildPanelRows(); // 建表与排序；站点相关列交给 decorate() 只补切片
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
    if (this.c.url.searchParams.get("data") === "1") return this.dataView(rows, target);
    if (this.c.url.searchParams.get("format") === "json") {
      // 默认只回前 200 行：全量 1600 行序列化后仍近 400KB，3 并发实测 98% 被 1102 杀掉；
      // 需要全量的调用方显式写 ?limit=0，面板走 HTML 分页不受影响。
      const rawLimit = this.c.url.searchParams.get("limit");
      const limit = rawLimit === null ? 200 : Math.max(0, Number(rawLimit) || 0);
      const jkey = target + "|" + limit + "|" + rows.length;
      const nowJson = Date.now();
      const hitJson = REGION_CACHE.freshJson(jkey, nowJson);
      // 序列化结果同样缓存 30 秒：行缓存省掉了重建，但 650 KB 的 stringify 与覆盖率统计每次都要重算
      if (hitJson !== null) {
        return new Response(hitJson, { headers: { "content-type": "application/json;charset=utf-8" } });
      }
      const respJson = this.jsonView(decoratePanelRows(limit > 0 ? rows.slice(0, limit) : rows, target), target, rows.length);
      const bodyJson = await respJson.text();
      REGION_CACHE.json = { t: nowJson, key: jkey, text: bodyJson };
      return new Response(bodyJson, { headers: respJson.headers });
    }
    // 全池可达 1600 条：服务端分页，避免一次性渲染数 MB HTML；JSON 默认 200 行（见上面的 limit），
    // 全量要显式 `?limit=0` —— 响应里的 total/limitedTo/truncated 就是给调用方看的截断证据
    const size = 40, pages = Math.max(1, Math.ceil(rows.length / size));
    const page = Math.min(pages, Math.max(1, Number(this.c.url.searchParams.get("page")) || 1));
    return this.htmlView(decoratePanelRows(rows.slice((page - 1) * size, page * size), target), target, page, pages, rows.length);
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
