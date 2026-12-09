// 判定表的跨 isolate 同步：只同步「强证据」（blocked/dead），带 30 分钟 TTL。
// 目标 isolate 冷启动时拉一次，之后靠本地的记录增量回传，避免每请求都读 DO。
import { VT, VT_TTL_MS, VT_SYNC } from "../facts/verdict";
import { HEALTH } from "../facts/relay-health";
import { FactsStore, type FactsBody } from "../facts/factsstore";
import { cnt } from "../core/counter";
import { dropExpired, trimAged } from "../core/hostmem";
import { doFetch } from "./meter-client";
import { St } from "../core/enums";

interface VtRow {
  k: string; // `target|chan`
  s: number; // state
  t: number; // 到期时间
}

/** 自上次上报以来新学到的强证据（只发增量） */
export function vtDelta(): VtRow[] {
  const out: VtRow[] = [];
  const now = Date.now();
  // 上次交出去、还没 ack 的强证据：原样再带上（DO 可能没收到）
  // 待发项记的是 `{ s, t }` 而不是只记到期时间：以前只存到期时间、重发时硬写 `s: 2`，
  // 于是一条 state=3（dead，硬排除）的证据在重试后会被降级成「blocked」，从硬排除变软降权。
  for (const [k, p] of VT_SYNC.pending) {
    // 上限也在重发循环里判：pending 异常膨胀时，光靠下面新证据循环那道闸门
    // 挡不住一批 60+ 行（车身超限会让整批上报失败，证据永远同步不出去）
    if (out.length >= 60) break;
    const bar = k.indexOf("|");
    if (bar <= 0 || p.t <= now) continue;
    out.push({ k, s: p.s, t: p.t });
  }
  for (const v of VT.all()) {
    // 上限判断放在压入之前：写在压入之后时，`vtPend` 里已有 60 行就会返回 61 行
    // （与 7.161 修的 `delta()` 是同一个 shape，车身每多一行都超预算）
    if (out.length >= 60) break;
    if (v.state < St.Blocked) continue;
    // 表里不可能再有通配行：写入入口（`VerdictTable.blockWild`）直接拒绝 `*`。
    // 站点级证据（`站点|通道`）照旧同步 —— 那才是「这个站点这条通道被封」的可信事实。
    const k = v.target + "|" + v.channel;
    // 有效期跟判定表共用同一个常量：以前这里自己抄了一个 1800000，
    // 7.154 把 `SC.VT_TTL` 删掉之后这种副本就会静默漂移
    const exp = v.updatedAt + VT_TTL_MS;
    if (exp <= now) continue;
    if ((VT_SYNC.sent.get(k) || 0) >= exp) continue;
    if ((VT_SYNC.pending.get(k)?.t || 0) >= exp) continue;
    // 只登记 pending：DO 没收到时由调用方 nack，下轮还能再发一次
    VT_SYNC.pending.set(k, { s: v.state, t: exp });
    out.push({ k, s: v.state, t: exp });
  }
  if (out.length) cnt("vtSent", out.length);
  return out;
}


/** 上报成功：pending 正式生效 */
export function vtAck(): void {
  for (const [k, p] of VT_SYNC.pending) VT_SYNC.sent.set(k, p.t);
  VT_SYNC.pending.clear();
  // 键是「站点|通道」，判定表本身有上限、这张记账表没有：不同站点一路累加，
  // 过期行也永远不会被读端清掉（读端只做数值比较）。先删过期，再压回上限。
  dropExpired(VT_SYNC.sent);
  trimAged(VT_SYNC.sent);
}

/** 上报失败：丢掉 pending，下一轮重新登记 */
export function vtNack(): void {
  VT_SYNC.pending.clear();
}
/**
 * 功能：冷启动拉一次远端事实（失败静默：判定表本来就是「本 isolate 先信自己」）。
 * 两条并发纪律：
 * - single-flight：旧实现是「先同步置 `vtLoaded` 再 await」，于是同一波次里只有第 1 条连接真的在读，
 *   其余全部空手返回 —— DO 读确实只有 1 次，但代价是 19 条连接在冷启动时盲选（实测首次请求 40% 对 40%）。
 *   现在后到者等同一个 Promise（调用方用 200ms 上限，不会拖住首字节），换来同波次都有事实可用。
 * - colo 缓存：同一 POP 的多个 isolate 共享 90 秒快照，命中率 ≈ 1−e^(−λ·TTL/60)
 *   （λ=0.5/分、TTL=120s 时 63%，λ=2 时 86%），低流量下把「冷 isolate 只能盲选」的窗口压到十几次请求。
 * @param env 环境绑定
 * @returns {Promise<void>} 读完 resolve（失败也 resolve）
 */
export async function vtLoad(env: Env): Promise<void> {
  if (VT_SYNC.loaded) return;
  // 失败后 60 秒内不重试（一次抖动不该让首字节为坏运气反复排队），过期后允许再试一次
  if (VT_SYNC.coolUntil > Date.now()) return;
  if (VT_SYNC.flight) {
    cnt("factsJoin");
    return VT_SYNC.flight;
  }
  VT_SYNC.flight = vtFetch(env);
  return VT_SYNC.flight;
}

/**
 * 远端事实的响应体形状：五张事实表的字段从 factsstore 借用，再叠上判定表与中继健康度。
 * 为什么不再本地重声明一遍：本文件原来有一份自己的 FactsBody，五张表里漏了 dns ——
 * factsOut 明明发七张表，类型却只承认六张。tsc 不会报错（FactsStore.load 收更宽的类型），
 * 于是照这份声明写收发代码的人就会把 DNS 事实丢掉，而「跨界传值丢维度」正是这批缺陷的固定形状。
 */
type WireBody = FactsBody & {
  vt?: VtRow[];
  hl?: Array<{ i: string; o: number; b: number; d: number; t?: number }>;
  /** 用户表版本号（`/meter/vt` 从 7.468 起捎带）—— 7.483 把用户表只留在 DO 里之后
   *  已经没有读端，保留字段是因为老包还会发它；这里只做形状兼容，不再参与任何判断 */
  uv?: number;
};

/**
 * 功能：判断响应体是不是「真的七张表」。
 * 为什么需要它：`/meter/vt` 正常时恒返回 `{ vt: [...], hl: [...], eg/ps/dead/blk2/dns: [...] }`，
 * 而 DO 报错时给的是 5xx 加 `{"error":…}` 之类的对象 —— 两者都是合法 JSON，
 * 只看 `Array.isArray(jj.vt)` 会把错误体当成「事实为空」，然后让本 isolate 整个生命周期不再重读。
 * @param b 解析后的任意 JSON
 * @returns {boolean} 形状合格（vt 与 hl 都是数组）为 true
 */
function vtShape(b: unknown): b is WireBody {
  if (!b || typeof b !== "object") return false;
  const o = b as WireBody;
  // 七张表必须都在：factsOut() 恒发全七张（空表也是空数组）。
  // 只看 vt/hl 时，一个缺 eg/ps/dead/blk2/dns 的旧缓存或裁剪过的响应会被当成完整事实，
  // 于是 VT_SYNC.loaded 被置真、FactsStore.load 静默跳过缺的表 —— 本 isolate 余生看不到那五类事实。
  const FACT_TABLES = ["vt", "hl", "eg", "ps", "dead", "blk2", "dns"];
  return FACT_TABLES.every((k) => Array.isArray((o as unknown as Record<string, unknown>)[k]));
}

/** 缓存接口的结构化声明：Workers 的 `caches.default` 不在默认 TS lib 里，为它引 dom 类型不划算 */
type CacheLike = {
  match: (r: Request) => Promise<Response | undefined>;
  put: (r: Request, x: Response) => Promise<void>;
};

/**
 * 功能：取本 POP 的 facts 缓存句柄。
 * 为什么允许为 null：本地跑测试与部分运行时没有 Cache API，缺它只该退化成「每次都问 DO」。
 * @returns 缓存句柄，没有则 null
 */
function vtCache(): CacheLike | null {
  const cs = (globalThis as unknown as { caches?: { default?: CacheLike } }).caches;
  return cs && cs.default ? cs.default : null;
}

/**
 * 功能：从 POP 缓存取一次事实快照，坏缓存当未命中。
 * 为什么还要筛形状：修复前写进去的错误体（5xx 的错误对象）会在这 90 秒里被同一 POP 的
 * 每个 isolate 当成「事实为空」，越读越确信自己没有事实。
 * @param ckey 缓存键
 * @param cache 缓存句柄
 * @returns 形状合格的事实体；未命中或坏缓存返回 null
 */
async function vtFromCache(ckey: Request, cache: CacheLike | null): Promise<WireBody | null> {
  if (!cache) return null;
  const hit = await cache.match(ckey);
  if (!hit) return null;
  const bo = await hit.json();
  if (!vtShape(bo)) {
    cnt("vtCacheBad");
    return null;
  }
  cnt("factsCacheHit");
  return bo;
}

/**
 * 功能：问 DO 要一次事实快照，并顺手回写 POP 缓存。
 * 为什么必须查状态码再筛形状：5xx 的错误体也是合法 JSON，只看 `Array.isArray(jj.vt)`
 * 会把「DO 报错」读成「事实为空」—— 这是旧实现的根部问题（7.130）。
 * @param env 环境绑定
 * @param ckey 缓存键
 * @param cache 缓存句柄
 * @returns 形状合格的事实体
 */
async function vtFromDo(env: Env, ckey: Request, cache: CacheLike | null): Promise<WireBody> {
  const raw = String(env.uuid || env.uuids).split(",")[0].trim().toLowerCase();
  const rr = await doFetch(env, raw, "https://meter/vt");
  if (!rr.ok) throw new Error("do " + rr.status);
  const bo = await rr.json();
  // 形状再筛一道：DO 有可能 200 返回一个不含事实的对象（比如被中间件改写）
  if (!vtShape(bo)) throw new Error("do shape");
  cnt("factsDo");
  // 回写缓存不阻塞连接：写失败（无 Cache API / 配额）也不影响本次结果
  if (cache) {
    void cache
      .put(ckey, new Response(JSON.stringify(bo), { headers: { "cache-control": "max-age=90" } }))
      .catch(() => {});
  }
  return bo;
}

/**
 * 功能：把一份事实体装进本 isolate 的七张表，并置「已读过」。
 * 为什么 `loaded` 放在最后一行：前面任何一步都可能因为行的形状不对而抛错，
 * 那时若 `loaded` 已是 true，本 isolate 余生都不会再读，而外观只是「什么都不信」。
 * @param jj 形状合格的事实体
 * @returns {void}
 */
function vtApply(jj: WireBody): void {
  // 过滤掉历史版本外发出去的通配封锁：它们已经在别的 isolate 里造成过大面积误封，重新导入只会复发
  const rows = (jj.vt ?? []).filter((r) => !r.k.startsWith("*|"));
  // import() 内部已把每行登记为 vtSent（已送达），vtDelta 不会回传续期（7.366）
  VT.import(rows);
  cnt("vtDO", rows.length);
  HEALTH.merge(jj.hl ?? []);
  const nf = FactsStore.load(jj);
  cnt("egDO", nf.eg);
  cnt("psDO", nf.ps);
  cnt("deadDO", nf.dead);
  cnt("blkDO", nf.blk2);
  cnt("dnsDO", nf.dns);
  // 只有真的拿到回答并全部装进表里，才算「读过」：否则失败的 isolate 会一直带着空事实选路
  VT_SYNC.loaded = true;
}

/**
 * 功能：真正的一次读取（single-flight 的内核）—— 先看 colo 缓存，未命中再问 DO。
 * @param env 环境绑定
 * @returns {Promise<void>} 无返回值
 */
async function vtFetch(env: Env): Promise<void> {
  try {
    const ckey = new Request(
      "https://facts.internal/meter/vt?u=" + encodeURIComponent(String(env.uuid || env.uuids || "")),
    );
    const cache = vtCache();
    // 缓存命中省一次 DO 往返（DO 是每日 10 万次额度的紧口），未命中才付这一趟
    const jj = (await vtFromCache(ckey, cache)) ?? (await vtFromDo(env, ckey, cache));
    vtApply(jj);
  } catch {
    // 读不到就当作没有事实（不阻塞连接），但记下冷却时间，60 秒后允许重试
    VT_SYNC.coolUntil = Date.now() + 60000;
    // 7.506：失败必须留痕。成功路径有 `vtDO/egDO/psDO/…` 五个计数，失败却什么都没有 ⇒
    // 「事实一直读不下来」与「这个 isolate 刚起来、还没有事实」在外观上完全一样。
    // 计数随 `?day=1` 的日计数可见；store 层不能 import nodes 的 logErr（分层反向），所以只计数。
    cnt("vtLoadFail");
  } finally {
    // 单飞标记必须无条件清掉：否则一次失败会让同波次的后到者永远挂在同一个已 reject 的 Promise 上
    VT_SYNC.flight = null;
  }
}

/**
 * 功能：一批上报成功后的统一确认 —— 健康度、判定表、四类事实一起 ack。
 * 口径：只有真的送到 DO 才清 pending，否则下一轮重发等于重试（不是重复计数）。
 * @returns {void}
 */
export function syncAckAll(): void {
  HEALTH.ack();
  vtAck();
  FactsStore.ack();
}

/**
 * 功能：一批上报失败后的统一退回 —— 三份增量都保留，下一轮重发。
 * @returns {void}
 */
export function syncNackAll(): void {
  HEALTH.nack();
  vtNack();
  FactsStore.nack();
}
