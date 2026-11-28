// 「出口族 + 明细」的冷启动快照：把事实表里那些**跨 isolate 也成立**的客观结论
// （中继出口是 v4 还是 v6、出口在哪个国家、是不是机房）写进 KV，让冷 isolate 的第一次请求
// 不必从「零事实」开始盲挑。
//
// 边界（硬约束①「统计不跨 isolate」）：这里只放族/国家/网络类型这类客观事实，
// 任何成功率、延迟、样本数都不进来 —— 那些是各 isolate 自己的测量。
import type { EgDetail, EgRow } from "../facts/egfacts";
import { EG } from "../facts/egfacts";
import { kvGet, kvSet } from "./kv";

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
  /** 上次读或写的时刻（读写共用一个闸门：一轮里读到就不必再写） */
  at = 0;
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
 * @returns {Promise<void>} 无
 */
export async function qualSnapWrite(env: Env): Promise<void> {
  if (!env || !env.STATS) return;
  const now = Date.now();
  if (now - QUAL_SNAP.at < QUAL_GAP_MS) return;
  const rows = EG.snap();
  // 空表不写：否则会把上一次的好快照覆盖成空，冷启动反而更糟
  if (!rows.length) return;
  try {
    await kvSet(env, QUAL_SNAP_KEY, rows, { expirationTtl: QUAL_SNAP_TTL });
    QUAL_SNAP.at = now;
  } catch (e) {
    // 写失败不影响任何功能：下个 tick 再试，冷启动退回「没有快照」的旧行为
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
  if (now - QUAL_SNAP.at < QUAL_GAP_MS) return 0;
  QUAL_SNAP.at = now;
  try {
    const rows = await kvGet<EgRow[]>(env, QUAL_SNAP_KEY);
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
    return 0;
  }
}
