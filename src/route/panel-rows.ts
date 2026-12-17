/**
 * 地区面板的建表层：候选键 → 名次表 → 本页展示行。
 *
 * 2026-12（7.572）从 `route/read-models.ts` 整块搬出来：那个文件撞了 560 行上限，
 * 而面板建表（名次、索引、行缓存、分页材料化）本来就是自成一体的一块。
 * 依赖方向仍是单向：`routes/*` 与读模型都从这里取，这里不认识路由与 HTTP。
 */

import { cnt } from "../core/counter";
import { IpFamily, IpKind } from "../core/enums";
import { relayIpOf, splitRelay } from "../core/relay-addr";
import { ISOLATE } from "../core/state";
import { BLK } from "../facts/blkfacts";
import { DEAD } from "../facts/deadfacts";
import { DNS } from "../facts/dnsfacts";
import { EG, EG_KINDS } from "../facts/egfacts";
import { PS } from "../facts/psfacts";
import { AliveBoard } from "../px/pool";
import { NODE_MEMORY } from "../core/node-memory";
import { POOL_MEMORY } from "../px/pool-memory";
import { QUALITY, COVERAGE, CONN_OBS } from "../px/regions";
import { SEED_STORE } from "../px/seed";
import { kvGet, kvSet } from "../store/kv";

/** 单个节点在浏览器里的展示行 */
export interface RegionNodeRow {
  key: string;        // host:port 键（订阅 `?node=` 用这个值）
  country: string;    // 国家码，空 = 未知地区
  family: IpFamily;   // v4 / v6
  alive: boolean;     // 是否在本 isolate 存活表
  source: string;     // 来源：alive / seed / 两者
  kind: IpKind;       // 质量种类，unknown = 未探过
  level: string;      // good / normal / risky
  proxy: boolean;     // 是否代理
  vpn: boolean;       // 是否 VPN
  org: string;        // IP 所属组织（客观属性，随质量表跨 isolate 传播）
  reach: number;      // 连通实测：1=可用 / -1=黑洞 / 0=未测（本 isolate CONN_OBS，不跨 isolate）
  probed: boolean;    // 覆盖账本里记过探测
  rtt: number | null; // 目标站点延迟（毫秒，null = 没测）
  egFamily: number;   // 出口族事实 4/6/0（0=未知）
  psOk: number;       // 站点成功率 0..1，-1=无样本
  dead: boolean;        // 是否被判死（连接层连不上）
  blkPenalty: number;   // 封锁代价倍数，1=无封锁
  dnsV6: number;        // DNS 事实 1=有 AAAA/0=无/-1=不知道
  deadCount?: number;   // 连续失败次数（黑洞行的证据，来自判死表）
  deadAt?: number;      // 判死时间戳（毫秒）
  levelKnown?: boolean; // 质量是否真有结论，未测不能显示为一般
}

/**
 * 地区页面缓存所有者：行表、JSON 文本、渲染好的 HTML 三段分开，各自带寿命。
 *
 * 为什么要连 HTML 也缓存：`/<uuid>/regions` 被 1102（Worker 超资源上限）打掉的主因是
 * 「冷 isolate 上建 1600 行表 + 渲染 90 KB 页面」这一整套 CPU 全压在一个请求里；
 * 同一个人点两次（刷新、返回、切页再切回）没有必要重算第二遍。
 * 缓存键包含用户配置摘要，配置一改键就变，不需要额外失效逻辑。
 */
export class RegionPageCache {
  /** 节点行缓存（90 秒）：站点相关列在渲染前才补算，静态列陈旧的代价只是展示 */
  rows: { t: number; rows: RegionNodeRow[] } | null = null;
  /** JSON 文本缓存（30 秒）：同一份结果不重复序列化 */
  json: { t: number; key: string; text: string } | null = null;
  /** 渲染好的页面 HTML（30 秒）：键含页面、站点与配置摘要，避免把 A 用户的页面发给 B */
  page: { t: number; key: string; text: string } | null = null;
  /** 名次表（10 分钟）：1600 行的排序结果，页面分页与 KV 共享都读它 */
  order: { t: number; sig: string; list: PanelRank[] } | null = null;
  /**
   * 功能：在寿命内返回名次表。
   * @param now 当前时间
   * @param sig 当前池子签名（池子一换名次就必须重算，否则页面会少掉新节点）
   * @returns 名次表或 null
   */
  freshOrder(now: number, sig: string): PanelRank[] | null {
    return this.order && this.order.sig === sig && now - this.order.t < PANEL_ORDER_MS
      ? this.order.list : null;
  }
  /** 功能：在寿命内返回基础行，站点投影由调用方复制。@param now 当前时间。@returns 行或 null */
  freshRows(now: number): RegionNodeRow[] | null {
    return this.rows && now - this.rows.t < 90000 ? this.rows.rows : null;
  }
  /** 功能：命中已渲染页面。@param key 页面缓存键。@param now 当前时间。@returns HTML 或 null */
  freshPage(key: string, now: number): string | null {
    return this.page && this.page.key === key && now - this.page.t < 30000 ? this.page.text : null;
  }
  /** 功能：存下刚渲染好的页面。@param key 页面缓存键。@param now 当前时间。@param text HTML。@returns 无 */
  savePage(key: string, now: number, text: string): void {
    this.page = { t: now, key, text };
  }
  /** 功能：按目标与条数命中序列化缓存。@param key 请求键。@param now 当前时间。@returns JSON 或 null */
  freshJson(key: string, now: number): string | null {
    return this.json && this.json.key === key && now - this.json.t < 30000 ? this.json.text : null;
  }
}
/** 地区展示缓存所有者，不保存用户上下文或口令。 */
export const REGION_CACHE = new RegionPageCache();

/**
 * 功能：把 host 归到地址族（字面量 IPv6 带冒号，其余按 v4）。
 * @param h 主机（IP 字面量或域名）
 * @returns 地址族枚举
 */
export function familyOf(h: string): IpFamily {
  return h.includes(":") ? IpFamily.IPv6 : IpFamily.IPv4;
}

/**
 * 功能：把 seed 的 byColo 分桶摊平成 `key → 国家码` 的映射（跨 isolate 的已知节点）。
 * @returns key 到 cc 的表
 */
function seedNodes(): Map<string, string> {
  const out = new Map<string, string>();
  const byColo = (SEED_STORE.document && SEED_STORE.document.byColo) || {};
  for (const [cc, bucket] of Object.entries(byColo)) {
    for (const n of bucket?.nodes || []) {
      const k = n.k || `${n.h}:${n.p}`;
      if (!out.has(k)) out.set(k, String(n.cc || cc).toUpperCase());
    }
  }
  return out;
}

/** 节点的唯一键：活表、种子表、池子行三处必须用同一个拼法，拼错一处就对不上号 */
function nodeKey(row: { h: string; p: number }): string {
  return `${row.h}:${row.p}`;
}

/** 活表一行的类型（`AliveBoard.list()` 的元素），避免在这里重复声明一份结构 */
type AliveRow = ReturnType<AliveBoard["list"]>[number];

/** 判死表一行的类型（`DEAD.snap()` 的元素） */
type DeadRow = ReturnType<typeof DEAD.snap>[number];

/**
 * 名次行：只保存排序要用的四列，不含任何展示字段。
 *
 * 为什么要把「排序」和「材料化」拆开：`/<uuid>/regions` 一页只看 40 行（分页目录 200 行），
 * 但过去每次都把 1600 行完整拼出来再排、再切片 —— 冷 isolate 上这正是 1102 的主因。
 * 名次表只有四列，能整体进 KV 跨 isolate 共享；一个请求只需要材料化它要的那 40 行。
 */
interface PanelRank {
  /** 节点键 `host:port` */
  k: string;
  /** 已探测 1 / 未探测 0（排序第一优先） */
  p: number;
  /** 存活 1 / 未存活 0（第二优先） */
  alive: number;
  /** 质量等级序号：good 0 / normal 1 / risky 2 / 未知 3 */
  rank: number;
  /** 国家码，空串表示未知地区 */
  c: string;
}

/** 面板一页：总行数（分页器要）与本页要渲染的行 */
export interface PanelPage {
  /** 排序后的总行数 */
  total: number;
  /** 本页的行，已按名次切片、未补站点相关列 */
  rows: RegionNodeRow[];
}

/** KV 里共享的名次表键 */
export const PANEL_ORDER_KEY = "panel:order";
/** 名次表在 KV 里的寿命（秒）：cron 每 30 分钟刷一次，40 分钟留一个周期的余量，
 * 免得过期瞬间的并发请求各自现算一遍（那正是 1102 想避免的形态） */
export const PANEL_ORDER_TTL_S = 40 * 60;
/** 名次表在内存里的寿命（毫秒） */
export const PANEL_ORDER_MS = 10 * 60e3;

/** 建表所需的五张索引：一次建好，逐行查表才不会退化成 1600 次线性查找 */
interface PanelInputs {
  /** 全部候选键（alive ∪ seed ∪ 池子行，已去重，顺序稳定） */
  keys: string[];
  /** 键 → 种子表给的国家码 */
  seeds: Map<string, string>;
  /** 键 → 活表行（alive 上限 800，逐 key find() 是 64 万次拼接） */
  liveByKey: Map<string, AliveRow>;
  /** 键 → 池子行自带的国家码（来源里 `ip:port#CC` 解析出来的） */
  poolCc: Map<string, string>;
  /** ip → 判死行（连续失败次数与判定时间） */
  deadByIp: Map<string, DeadRow>;
}

/**
 * 功能：把三份来源拍平成建表输入。
 * @param now 当前时间（判死表的证据按它判新鲜）
 * @returns 五张索引
 */
function panelInputs(now: number): PanelInputs {
  const alive = new AliveBoard().list();
  const seeds = seedNodes();
  const pool = POOL_MEMORY.rows;
  const keys = [...new Set([...alive.map(nodeKey), ...seeds.keys(), ...pool.map(nodeKey)])];
  return {
    keys,
    seeds,
    liveByKey: new Map(alive.map((n) => [nodeKey(n), n])),
    // 池子行自带 cc：1600 行里绝大多数只有这一份 cc，漏掉它就会把整表塞进「未知地区」
    // 一个分组（7.528 之前的线上就是这样）
    poolCc: new Map(pool.map((x) => [nodeKey(x), String(x.cc || "")])),
    deadByIp: new Map(DEAD.snap(now).map((d) => [d.i, d])),
  };
}

/**
 * 功能：从一条名次行直接拼出展示行（读路径唯一需要的建表方式）。
 *
 * 为什么不再走 `panelInputs`：名次行里已经带了 `p`（探过没）、`alive`（在本 isolate 存活表没）、
 * `rank`（等级序号）与 `c`（国家码）四列，而其余展示列全部是**按键查表**就能拿到的事实行
 * （`QUALITY.getFor`、`EG.qualityOf`、`DEAD.rowOf`）。7.573 的 `pageInputs` 还要扫一遍 1600 行池子，
 * 线上串行实测（`?data=1&n=5` 也 503）证明：真正的 CPU 大头是「为渲染 5 行动页面去读整张池子」，
 * 而不是行数本身。读路径因此彻底不碰池子/存活表/种子表。
 * @param rank 名次行
 * @param now 当前时间
 * @returns 一行展示数据
 */
export function rowFromRank(rank: PanelRank, now: number): RegionNodeRow {
  const [h, p] = splitRelay(rank.k, 443);
  const ip = h;
  const q = QUALITY.getFor(h, p, now);
  const det = EG.qualityOf(ip, now);
  const detKind = det && det.q !== undefined ? EG_KINDS[det.q] : undefined;
  // 等级口径与 `panelRow` 必须一致：机房 = normal，住宅/移动/商业 = good
  const detLevel = detKind === IpKind.Hosting ? "normal" : detKind ? "good" : undefined;
  const deadRow = DEAD.rowOf(ip, now);
  const egFam = EG.famOf(ip, now);
  return {
    key: rank.k,
    country: rank.c,
    family: familyOf(h),
    alive: rank.alive === 1,
    source: rank.alive === 1 ? "alive" : "seed",
    kind: q?.kind ?? detKind ?? IpKind.Unknown,
    level: q?.level ?? detLevel ?? "normal",
    proxy: q?.proxy ?? (det?.xp === 1),
    vpn: q?.vpn ?? det?.xp === 1,
    org: q?.org || "",
    reach: 0,
    probed: rank.p === 1,
    rtt: null,
    egFamily: egFam,
    psOk: -1,
    dead: DEAD.isDead(ip, now),
    deadCount: deadRow ? deadRow.n : 0,
    deadAt: deadRow ? deadRow.at : 0,
    levelKnown: !!(q?.level || detLevel),
    blkPenalty: 1,
    dnsV6: -1,
  } as RegionNodeRow;
}

/**
 * 功能：拼出一行的展示字段；空着的列留给 `decoratePanelRows` 补。
 * @param key 节点键 `host:port`
 * @param input 建表索引
 * @param now 当前时间
 * @returns 一行展示数据
 */
function panelRow(key: string, input: PanelInputs, now: number): RegionNodeRow {
  const [h, p] = splitRelay(key, 443);
  const ip = h;
  const seedCc = input.seeds.get(key) || "";
  const live = input.liveByKey.get(key);
  const q = QUALITY.getFor(h, p, now);
  const cov = COVERAGE.rows.get(key);
  const isoCc = QUALITY.getIso(h);
  // 质量列为空的回退：探测中继出口族时顺带拿到的国家/网络类型（7.447）。
  // 为什么必须回退：`QUALITY`/`COVERAGE` 都是 isolate 内存，进程一换就全空，于是「已经探测过的节点」
  // 过一会又显示「未探测」——而同一份信息的事实表版本存在 DO 里，跨 isolate 都在。
  const det = EG.qualityOf(ip, now);
  const detKind = det && det.q !== undefined ? EG_KINDS[det.q] : undefined;
  // 质量等级口径与 `IpKind` 一致（住宅/移动/商业 = good，机房 = normal），不能把 `IpKind` 直接塞进 `level`
  const detLevel = detKind === IpKind.Hosting ? "normal" : detKind ? "good" : undefined;
  const deadRow = input.deadByIp.get(ip);
  // 出口族只查一次：`probed` 与 `egFamily` 问的是同一条事实，查两遍等于把 1600 行的查表量翻倍
  const egFam = EG.famOf(ip, now);
  return {
    key,
    country: String(isoCc || det?.cc || live?.cc || seedCc || input.poolCc.get(key) || "").toUpperCase(),
    family: familyOf(h),
    alive: !!live,
    source: live && seedCc ? "alive+seed" : live ? "alive" : "seed",
    kind: q?.kind ?? detKind ?? IpKind.Unknown,
    level: q?.level ?? detLevel ?? "normal",
    proxy: q?.proxy ?? (det?.xp === 1),
    vpn: q?.vpn ?? det?.xp === 1,
    org: q?.org || "",
    reach: 0,
    // 探测过 = 有本地质量样本，或事实表里已有一条「探过」的出口行（`famOf` 非 0 也算探过）
    probed: !!cov || !!q || !!det || egFam !== 0,
    rtt: null,
    egFamily: egFam,
    psOk: -1,
    dead: DEAD.isDead(ip, now),
    deadCount: deadRow ? deadRow.n : 0,
    deadAt: deadRow ? deadRow.at : 0,
    // 「未测」必须是独立状态：level 默认 normal 只是给模板兜底，不是结论
    levelKnown: !!(q?.level || detLevel),
    blkPenalty: 1,
    dnsV6: -1,
  } as RegionNodeRow;
}

/** 排序口径：已探测在前，再按质量等级 → 国家 → key；全部是稳定优先级，不许改成「比较分数」 */
const PANEL_RANK: Record<string, number> = { good: 0, normal: 1, risky: 2 };

/**
 * 功能：算一行的名次四列（不拼展示字段）。
 * @param key 节点键
 * @param input 建表索引
 * @param now 当前时间
 * @returns 名次行
 */
function rankOf(key: string, input: PanelInputs, now: number): PanelRank {
  const [h, p] = splitRelay(key, 443);
  const q = QUALITY.getFor(h, p, now);
  const cov = COVERAGE.rows.get(key);
  const det = EG.qualityOf(h, now);
  const detKind = det && det.q !== undefined ? EG_KINDS[det.q] : undefined;
  // 名次只认「有结论」的等级：探测中继出口族时顺带拿到的结论也算（与展示列同一口径）
  const level = q?.level ?? (detKind === IpKind.Hosting ? "normal" : detKind ? "good" : "");
  const live = input.liveByKey.get(key);
  const cc = String(QUALITY.getIso(h) || det?.cc || live?.cc || input.seeds.get(key) ||
    input.poolCc.get(key) || "").toUpperCase();
  return {
    k: key,
    p: cov || q || det || EG.famOf(h, now) !== 0 ? 1 : 0,
    alive: live ? 1 : 0,
    rank: PANEL_RANK[level] ?? 3,
    c: cc,
  };
}

/**
 * 功能：两行的名次顺序。
 * @param a 左名次
 * @param b 右名次
 * @returns 负数表示 a 在前
 */
function compareRanks(a: PanelRank, b: PanelRank): number {
  return b.p - a.p || b.alive - a.alive || a.rank - b.rank ||
    (a.c < b.c ? -1 : a.c > b.c ? 1 : 0) || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0);
}

/**
 * 功能：给全部候选键算名次并排序。
 * @param input 建表索引
 * @param now 当前时间
 * @returns 排好序的名次表
 */
function rankList(input: PanelInputs, now: number): PanelRank[] {
  const list = input.keys.map((key) => rankOf(key, input, now));
  list.sort(compareRanks);
  return list;
}

/**
 * 功能：名次表签名 —— 池子代际、池子行数、存活数三者任一变化就让缓存作废。
 *
 * 为什么必须签名：名次缓存 10 分钟、行缓存 90 秒，而池子可能在这期间重建（cron 每 30 分钟一轮）。
 * 只按寿命判断的后果是「页面上一秒 1600 行、下一秒 300 行，名次表却仍是旧的」。
 * @returns 签名串
 */
function orderSig(): string {
  // 首个键也要进签名：数量不变、节点换了一批（种子表整份替换）时数量签名会撞，
  // 那会让页面继续按旧名次渲染 —— 7.572 的单测就是这样暴露出来的
  // 取「第一条存活节点」只为当身份指纹（数量没变、换了一批节点时必须重建），不是按插入序淘汰
  let aliveFirst = "";
  for (const key of NODE_MEMORY.alive.keys()) {
    aliveFirst = key;
    break;
  }
  const poolFirst = POOL_MEMORY.rows[0] ? POOL_MEMORY.rows[0].h + ":" + POOL_MEMORY.rows[0].p : "";
  const byColo = (SEED_STORE.document && SEED_STORE.document.byColo) || {};
  const firstCc = Object.keys(byColo)[0] || "";
  const seedFirst = byColo[firstCc]?.nodes?.[0]?.k || "";
  return [POOL_MEMORY.generation, POOL_MEMORY.rows.length, poolFirst, NODE_MEMORY.alive.size,
    aliveFirst, firstCc, seedFirst].join("|");
}

/**
 * 功能：拼出全部节点行（alive ∪ seed），顺序与面板分页同源。
 * @returns 展示行数组
 */
export function buildPanelRows(): RegionNodeRow[] {
  // 行缓存 90 秒、命中只看寿命：后台探活改 alive 不主动失效（重建一次 1600 行很贵）
  const now = Date.now();
  const cached = REGION_CACHE.freshRows(now);
  if (cached) return cached;
  const input = panelInputs(now);
  // 先算名次再按名次材料化：排序口径只有 compareRanks 一处，两条路径不会给出两种顺序
  const list = rankList(input, now);
  const rows = list.map((r) => panelRow(r.k, input, now));
  REGION_CACHE.rows = { t: now, rows };
  REGION_CACHE.order = { t: now, sig: orderSig(), list };
  return rows;
}

/**
 * 功能：取名次表 —— 内存 → KV 共享 → 现算。
 *
 * 冷 isolate 上「现算」是唯一贵的一步（1600 行 × 5 次查表），所以算完就进 KV：
 * 别的 isolate 读一次 KV（网络等待，不吃 CPU）就能直接材料化自己那 40 行。
 * @param env 环境（无 env 时只走内存/现算，供单测使用）
 * @param now 当前时间
 * @returns 名次表
 */
export async function panelOrder(env: Env | undefined, now = Date.now()): Promise<PanelRank[]> {
  const sig = orderSig();
  const mem = REGION_CACHE.freshOrder(now, sig);
  if (mem) return mem;
  if (env) {
    const shared = await kvGet<{ at?: number; list?: PanelRank[]; full?: boolean }>(env, PANEL_ORDER_KEY);
    const list = shared?.list;
    // 只信任「完整」的共享表：7.575 之前请求侧 isolate 的池子为空（GET 不再预载整池），
    // panelInputs 只剩 alive∪seed（约 8 行），却把这份残缺名次写进了 KV，所有 isolate 都
    // 只看得到 8 行（线上面板「只剩 8 个」的根因）。`full` 是 7.576 加的完整性标记，
    // 旧条目没有它一律不信任，宁可现算。
    if (shared?.full === true && Array.isArray(list) && list.length && list.every((x) => typeof x?.k === "string")) {
      // 跨 isolate 的共享表不做签名比对：代际是各 isolate 自己的，比了只会把 cron 的好表全判死
      // 内存缓存的起点是「本 isolate 读到它的时刻」，不是 KV 里的写入时刻：cron 每 30 分钟写一次、
      // 用 shared.at 会让写后第 10–30 分钟的每个请求都当缓存过期，反复解密 93 KB 名次表（7.577）
      REGION_CACHE.order = { t: now, sig, list };
      cnt("panelOrderKv");
      return list;
    }
  }
  return refreshPanelOrder(env, now);
}

/**
 * 功能：重算名次表；只有池子已载入（完整表）时才进内存缓存并回写 KV。
 *
 * 为什么必须判完整：请求侧 isolate 为了躲 1102 不再预载整池，此时能看到的只有
 * alive∪seed 的 8 行；把它当名次表写进 KV/内存，所有 isolate 会一起只显示 8 行。
 * 不完整就只返回本轮渲染用的临时表，不缓存、不回写。
 * @param env 环境（可缺省，单测只走内存）
 * @param now 当前时间
 * @returns 新的名次表
 */
export async function refreshPanelOrder(env: Env | undefined, now = Date.now()): Promise<PanelRank[]> {
  const list = rankList(panelInputs(now), now);
  cnt("panelOrderBuild");
  if (!POOL_MEMORY.rows.length) return list;
  REGION_CACHE.order = { t: now, sig: orderSig(), list };
  // 没有 KV 绑定时只写内存：单测与本地仿真拿不到 STATS，不该让页面因此 500
  // （`kvGet` 自己已经挡住了读，写这边得自己判，7.572 首次跑测试就是在这里抛的）
  if (env?.STATS) await kvSet(env, PANEL_ORDER_KEY, { at: now, list, full: true }, { expirationTtl: PANEL_ORDER_TTL_S });
  return list;
}

/**
 * 功能：只材料化分页要的那一段行（面板真正的热路径）。
 * @param env 环境（名次表可跨 isolate 读）
 * @param from 起始下标（0 起）
 * @param n 要几行（0 = 从 from 到结尾）
 * @returns 总行数与本页行
 */
export async function buildPanelPage(env: Env | undefined, from: number, n: number): Promise<PanelPage> {
  const now = Date.now();
  const list = await panelOrder(env, now);
  // 只有名次 + 逐键的事实查表：读路径不碰池子、存活表、种子表（那三步就是 1102 的来源）
  const slice = n > 0 ? list.slice(from, from + n) : list.slice(from);
  return { total: list.length, rows: slice.map((rank) => rowFromRank(rank, now)) };
}

/** 功能：给要渲染的那几行补上站点相关列；@param rows 切片后的行；@param target 站点；@returns 同一批行 */
export function decoratePanelRows(rows: RegionNodeRow[], target: string): RegionNodeRow[] {
  // 只补切片：整表 1600 行 × 5 次查表就是 1102 的来源之一
  const now = Date.now();
  const coloNow = ISOLATE.colo || "??";
  const v6 = target ? DNS.v6Of(target, now) : -1;
  // 基础行由缓存共享；派生站点字段写入新对象，避免本次展示污染下一次请求。
  return rows.map((r) => {
    const ip = relayIpOf(r.key);
    const reachRow = CONN_OBS.get(coloNow, r.key, "@reach", now);
    return { ...r, reach: reachRow ? (reachRow.ok ? 1 : -1) : 0,
      rtt: target ? CONN_OBS.rttOf(coloNow, r.key, target, now) : null,
      psOk: target ? PS.okOf(target, ip, now) : -1,
      blkPenalty: target ? BLK.penOf(target, ip, now) : 1, dnsV6: v6 };
  });
}