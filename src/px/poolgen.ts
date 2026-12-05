import { ISOLATE } from "../core/state";
import { POOL_MEMORY } from "./pool-memory";
import { cnt } from "../core/counter";
import { errMsg } from "../core/util";

import { logErr } from "../nodes/metrics";
import { NodeStatsTable } from "../nodes/score";
import { EG } from "../facts/egfacts";
import { kvGetStrict, kvGetStrictCached, kvSet } from "../store/index";
import { PX_TTL, SEED_KEY } from "./const";
import { POOL_MAX } from "./probe";
import { SEED_STORE } from "./seed";

/* 候选池的代际读写：单独一层，因为提交规则（跨 isolate 单调 + 两阶段锚点）本身就是一段逻辑 */

/**
 * 功能：取候选池 —— 内存 → KV(当前代际键) → 空；空时由 cronScan 触发重建。
 * @param env Worker 环境
 * @returns {Promise<PoolEntry[]>} 候选池（已按 POOL_MAX 截断）
 */
export async function ensurePool(env: Env) {
  // 内存空 → 读种子表拿当前代际号，再按代际键取池子；
  // 代际号是两阶段提交的锚点，读一个键比扫 px:pool:* 前缀便宜得多
  if (POOL_MEMORY.rows.length) return POOL_MEMORY.rows;
  await SEED_STORE.read(env);
  const gen = SEED_STORE.document.poolGen || 0;
  // 没有代际号说明从没成功提交过池子：返回空，交给 cronScan 去拉源重建
  if (!gen) return [];
  try {
    const v = await kvGetStrictCached<PoolEntry[]>(env, "px:pool:" + gen, 300);
    if (Array.isArray(v) && v.length) {
      // 截断到当前上限：KV 里的池子可能比配置的 POOL_MAX 大（上限被调小过）
      POOL_MEMORY.adopt(v.slice(0, POOL_MAX), gen);
      NodeStatsTable.invalidateRank();
    }
  } catch (e) {
    // 读失败与「还没有池子」在调用方看来都是空池，但前者要留证据：
    // 静默吞掉会让 KV 故障表现为「一直在重建池子」，排查时看不到任何线索。
    // 必须用严格读：普通 kvGet 把 get 抛错吞成 null，那样 try/catch 永远不会进 catch，
    // 这条 logErr 就是一句写在注释里的承诺（v7.192）。
    logErr("pool gen " + gen + " " + String(errMsg(e)).slice(0, 60), "kv");
  }
  return POOL_MEMORY.rows;
}

/** 池子锚点的两个数字：跨 isolate 的代际号与规模，都是共享事实 */
interface PoolAnchor {
  /** 共享代际号（KV `px:seed` 里的 `poolGen`） */
  gen: number;
  /** 共享规模（`poolN`）—— 判断「缩水」时的真相之一 */
  n: number;
}

/** 提交结果：`ok:false` 表示这次换池没有发生，调用方应保留旧池 */
type PoolCommit = { ok: true; gen: number; n: number } | { ok: false; reason: string };

/**
 * 功能：严格读一次 KV 锚点。
 * @param env Worker 环境
 * @returns 锚点；读失败返回 null（调用方必须放弃这次提交）
 */
async function readAnchor(env: Env): Promise<PoolAnchor | null> {
  try {
    const v = await kvGetStrict<{ poolGen?: number; poolN?: number } | null>(env, SEED_KEY);
    return { gen: Number(v && v.poolGen) || 0, n: Number(v && v.poolN) || 0 };
  } catch (e) {
    // 读不到锚点就不提交：盲写一个号可能落在别人的代际上，那比这轮不换池更糟。
    // 池子会由下一轮 cron 重试（调用方本来就按 TTL 反复尝试）。
    logErr("pool anchor read " + String(errMsg(e)).slice(0, 60), "kv");
    return null;
  }
}

/**
 * 功能：这次提交该用哪个代际号 —— 必须大于本地见过的、seed 文档里的、以及 KV 锚点上的号。
 * @param anchorGen KV 锚点代际号
 * @returns 新代际号
 */
function nextGen(anchorGen: number): number {
  // 代际号是跨 isolate 的锚点，本地 POOL_MEMORY.generation 只代表「这台见过的最大的号」，
  // 可能落后半小时：直接 +1 会撞上别的 isolate 已经提交过的号，
  // 结果用自己的（可能更小、更旧的）池子覆盖掉更新的那一代。
  return Math.max(POOL_MEMORY.generation || 0, Number(SEED_STORE.document.poolGen) || 0, anchorGen) + 1;
}

/**
 * 功能：判断新池相对「所有已知规模里最大的那个」是否算真缩水。
 * @param newN 新池规模
 * @param anchorN KV 锚点规模
 * @returns 判据里的基准规模
 */
function shrinkBase(anchorN: number): number {
  // 本地 POOL_MEMORY.rows 可能停在好几代以前的小池子上（内存优先命中时不会跟随代际更新），
  // 只比它就会把 300 → 80 这种真缩水当成正常重建放过去，把别的 isolate 刚提交的大池子覆盖掉。
  return Math.max(POOL_MEMORY.rows.length, anchorN, Number(SEED_STORE.document.poolN) || 0);
}

/**
 * 功能：第一阶段——把新池写成新代际键（此时还没有任何人引用它）。
 * @param env Worker 环境
 * @param gen 代际号
 * @param rows 新池
 * @returns 写成功返回 null，失败返回原因片段
 */
async function writeGeneration(env: Env, gen: number, rows: PoolEntry[]): Promise<string | null> {
  try {
    await kvSet(env, "px:pool:" + gen, rows, { expirationTtl: PX_TTL });
    return null;
  } catch (e) {
    return String(errMsg(e)).slice(0, 60);
  }
}

/**
 * 功能：第二阶段——把锚点写回 seed，**这一步才是提交点**。
 * @param env Worker 环境
 * @param gen 新代际号
 * @param n 新池规模
 * @param prev 提交前的锚点（失败时用来回滚）
 * @returns 是否提交成功
 */
async function publishAnchor(env: Env, gen: number, n: number, prev: PoolAnchor): Promise<boolean> {
  // 以前这里写失败只记一条日志、照样返回 ok，于是本 isolate 用着新池、别的 isolate 与
  // 自己的下次冷启动都按旧锚点读回旧代池子（`?why=1` 的 `pool.gen` 也与 KV 不一致）。
  // KV 没有 CAS，两阶段提交无法原子，但「锚点没写成功 = 这次换池没发生」是可以做到的：
  // 本地内存要等锚点写成功之后再 adopt，失败时内存与共享锚点仍然一致。
  SEED_STORE.document.poolGen = gen;
  SEED_STORE.document.poolN = n;
  SEED_STORE.document.builtAt = Date.now();
  let w = await SEED_STORE.write(env, ISOLATE.colo ? undefined : true, true);
  if (!w.ok) {
    // 重试一次：写失败多数是瞬时 KV 抖动，而失败一次的代价是整轮换池作废
    w = await SEED_STORE.write(env, ISOLATE.colo ? undefined : true, true);
  }
  if (w.ok) return true;
  // 提交失败：`write()` 失败时已把 document 回滚成「写之前」的样子（里面带着这次的 gen），
  // 再显式退回锚点值，避免下次 `poolAnchor()` 把我们没提交成功的号当成共享事实。
  // 刚写下的 `px:pool:<gen>` 不会被任何人引用，靠 TTL 自然过期。
  SEED_STORE.document.poolGen = prev.gen;
  SEED_STORE.document.poolN = prev.n;
  cnt("poolAnchorFail");
  logErr("pool anchor " + String(w.err || "write").slice(0, 60), "kv");
  return false;
}

/**
 * 功能：两阶段提交新候选池 —— 先写新代际键，锚点写回 seed 成功后才 adopt 到内存。
 * @param env Worker 环境
 * @param fresh 新候选（会在落盘前按 POOL_MAX 截断）
 * @param allowShrink 允许池子变小（手动 refill 时才传 true）
 * @returns 提交结果（`ok:false` 表示这次换池没有提交，调用方应保留旧池）
 */
export async function commitPool(env: Env, fresh: PoolEntry[], allowShrink = false): Promise<PoolCommit> {
  // 路由手动 refill 可能把多个源的合并结果直接传进来；落 KV/进内存前统一截断。
  // 7.512：落盘前把「出口族」写进条目 —— 冷 isolate 读池子时不必再探一遍就能跳过 v6 出口。
  const rows = fresh.slice(0, POOL_MAX).map((row) => ({ ...row, f: EG.famOf(String(row.h || "")) }));
  const newN = rows.length;
  if (!newN) return { ok: false, reason: "empty" };
  const anchor = await readAnchor(env);
  if (!anchor) return { ok: false, reason: "anchor read" };
  const base = shrinkBase(anchor.n);
  if (!allowShrink && base && newN < base * 0.6) return { ok: false, reason: `rejected ${newN} < 60% of ${base}` };
  const gen = nextGen(anchor.gen);
  const kvErr = await writeGeneration(env, gen, rows);
  if (kvErr !== null) return { ok: false, reason: "kv " + kvErr };
  if (!(await publishAnchor(env, gen, newN, anchor))) return { ok: false, reason: "anchor write" };
  POOL_MEMORY.adopt(rows, gen, Date.now());
  NodeStatsTable.invalidateRank();
  return { ok: true, gen, n: newN };
}
