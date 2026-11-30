// 「出口族 + 明细」的冷启动快照：把事实表里那些**跨 isolate 也成立**的客观结论
// （中继出口是 v4 还是 v6、出口在哪个国家、是不是机房）写进 KV，让冷 isolate 的第一次请求
// 不必从「零事实」开始盲挑。
//
// 边界（硬约束①「统计不跨 isolate」）：这里只放族/国家/网络类型这类客观事实，
// 任何成功率、延迟、样本数都不进来 —— 那些是各 isolate 自己的测量。
import type { EgDetail, EgRow } from "../facts/egfacts";
import { EG } from "../facts/egfacts";
import { cnt } from "../core/counter";
import { kvGetStrict, kvSet } from "./kv";

/** 快照键：与 `usage:snap` 并列，避免和 pool/seed 的键混淆 */
export const QUAL_SNAP_KEY = "qual:snap";

/** 快照寿命：族结论 6 小时过期，KV 留 24 小时足够给冷启动兜底 */
const QUAL_SNAP_TTL = 86400;

/** 快照读写的最小间隔：每小时最多各一次（cron 每 30 分钟跑，写频率减半不等于信息减半） */
const QUAL_GAP_MS = 60 * 60_000;

/**
 * 出口快照的进程内状态：只管「上次读写是什么时候」，跨请求可变所以必须进类。
 */
export class QualSnapState {
  /**
   * 上次**读**的时刻（毫秒）。
   *
   * 与写分开记：7.463 之前读写共用 `at`，于是一个请求 isolate 只要读过快照，
   * 同一 isolate 里随后跑的 cron 就再也写不进去（写被读的闸门挡掉），
   * 线上表现为 `qual:snap` 一直不存在、而日志里没有任何痕迹。
   */
  readAt = 0;
  /** 上次**写**的时刻（毫秒）：每小时最多一次，上限 24 写/天 */
  writeAt = 0;
}

/** 出口快照模块的进程内唯一实例 */
export const QUAL_SNAP = new QualSnapState();

/**
 * 功能：把出口族+明细写进 KV 快照，给冷启动用。
 *
 * 为什么要这条路径（7.447 实测）：事实表存在 DO 里，冷 isolate 第一次请求还没拉过，
 * 只能盲挑；而盲挑在 x.com 这类站点上约 70% 会撞 737B 的 `IPv6` 页。
 * 一次 KV 读就能拿到历史结论，写侧每小时最多一次 = 24 写/天（KV 免费额度 1000 写/天）。
 * @param {Env} env 环境变量
 * @returns {Promise<"ok" | "gap" | "empty" | "nokv" | "fail">} 写入结果（`gap` 是节流跳过，属正常）
 */
export async function qualSnapWrite(env: Env): Promise<"ok" | "gap" | "empty" | "nokv" | "fail"> {
  if (!env || !env.STATS) return "nokv";
  const now = Date.now();
  if (now - QUAL_SNAP.writeAt < QUAL_GAP_MS) return "gap";
  const rows = EG.snap();
  // 空表不写：否则会把上一次的好快照覆盖成空，冷启动反而更糟。
  // 但也必须能看见 —— 7.450–7.462 一直写不出快照，就是因为这里静默返回。
  if (!rows.length) return "empty";
  try {
    await kvSet(env, QUAL_SNAP_KEY, rows, { expirationTtl: QUAL_SNAP_TTL });
    QUAL_SNAP.writeAt = now;
    return "ok";
  } catch (e) {
    // 写失败不影响任何功能：下个 tick 再试，冷启动退回「没有快照」的旧行为
    return "fail";
  }
}

/**
 * 功能：冷启动时把 KV 里的出口明细灌进事实表（每个 isolate 每小时最多读一次）。
 *
 * 只灌**探测权威**的行（`p===1`）：反推行本来就是本 isolate 自己的流量算出来的，
 * 从 KV 复述一遍等于把别处的推测当成事实 —— 那正是 7.446「错标永生」缺陷的翻版。
 * @param {Env} env 环境变量
 * @returns {Promise<number>} 灌入的行数（0 表示没有快照或读失败）
 */
export async function qualSnapGet(env: Env): Promise<number> {
  if (!env || !env.STATS) return 0;
  const now = Date.now();
  if (now - QUAL_SNAP.readAt < QUAL_GAP_MS) return 0;
  // 闸门先占位：并发请求不该一起打 KV（与 `markSeedDirty` 的 `stamp` 占坑同一个理由）
  QUAL_SNAP.readAt = now;
  try {
    // 必须用严格读取：`kvGet` 把「读失败」吞成 null，而 null 在这里的含义是
    // 「还没有快照」—— 两者混起来，一次抖动就会被读成「本来就没有」
    const rows = await kvGetStrict<EgRow[]>(env, QUAL_SNAP_KEY);
    if (!Array.isArray(rows)) return 0;
    let n = 0;
    for (const r of rows) {
      if (!r || typeof r.i !== "string" || (r.f !== 4 && r.f !== 6)) continue;
      if (r.p !== 1) continue;
      // 超过事实寿命的行不灌：KV 的 TTL 是 24 小时，而族结论只有 6 小时的有效期
      if (typeof r.at !== "number" || r.at <= now - 6 * 60 * 60_000) continue;
      const det: EgDetail = {};
      if (r.x) det.x = r.x;
      if (r.q !== undefined) det.q = r.q;
      if (r.xp !== undefined) det.xp = r.xp;
      if (r.cc) det.cc = r.cc;
      EG.observe(r.i, r.f, det, r.pt || r.at);
      n += 1;
    }
    return n;
  } catch (e) {
    // 读失败不是「没有快照」：闸门已经推进一小时，如果不退回来，KV 恢复后这个
    // isolate 还要再等一小时才可能拿到冷启动事实（与 7.479 的 seed 落盘同一族）。
    // 退回 60 秒前而不是清零：既不每次请求都重试，也不把一次抖动放大成一小时失明。
    if (QUAL_SNAP.readAt === now) QUAL_SNAP.readAt = now - QUAL_GAP_MS + 60_000;
    cnt("snapGetFail");
    return 0;
  }
}
