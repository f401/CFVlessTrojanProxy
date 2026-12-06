import { NODE_MEMORY } from "../core/node-memory";
// 冷 isolate 起搏：池子里一条存活中继都没有时，就地探几个候选。
// 与 pool.ts 分开放，是因为 pool.ts 已经贴着单文件 560 行的架构上限。
import { SC } from "../core/const";
import { cnt } from "../core/counter";
import { isCfIp } from "../core/net";
import { NodeStatsTable } from "../nodes/score";
import { chunks, probeProxy } from "./probe";
import { bumpProbeBad, COOLDOWN, ensurePool, noteProbe } from "./pool";
import type { BudgetedIO } from "../core/budgeted-io";
import { isBudgetExhausted } from "../core/budget-ledger";

/** 冷启动起搏的节流时钟：7.369 起从 AppState 下放，只有本模块读写 */
export class WarmPacer {
  /** 上次起搏探活的时刻（节流：别把免费计划的名额打光） */
  lastProbeAt = 0;
}

/** 冷启动起搏时钟的进程内唯一实例 */
export const WARM = new WarmPacer();

/**
 * 功能：冷 isolate 的按需起搏 —— 一条存活中继都没有时，就地探几个候选写进 `NODE_MEMORY.alive`。
 *       没有它，新机房（或被回收过的 isolate）要等 30 分钟一轮的 cron 才有中继可用，
 *       而这段时间里对 CF 托管站点的每个请求都只能直连（实测必 403）。
 * @param env 环境绑定
 * @param gate 本次请求的额度闸门：起搏探活是真实 `connect()`，必须走账本，
 *   否则冷启动那 4 条会把免费计划的 6 个名额悄悄借给后台、和同一请求的数据面抢
 * @param n 本轮最多探几个（默认 `SC.PROBE_CONC`=4，给数据面留 2 条 connect 余量；6 是平台硬上限）
 * @returns 本次探活成功并写进 `NODE_MEMORY.alive` 的条数
 */
export async function seedAlive(env: Env, gate: BudgetedIO, n = SC.PROBE_CONC): Promise<number> {
  const pool = await ensurePool(env);
  if (!pool.length || NODE_MEMORY.alive.size) return 0;
  const now = Date.now();
  // 节流 5 分钟：冷启动只该付一次代价，不能让每个冷请求都烧掉一轮起搏的 connect 名额。
  if (now - (WARM.lastProbeAt || 0) < 300000) return 0;
  const cand = pool.filter((c) => !COOLDOWN.skip(c.h + ":" + c.p));
  // 非 CF 网段优先：CF 边缘地址做中继时对 CF 托管站点是 CF→CF，改判不了地址族。
  const nonCf = cand.filter((c) => !isCfIp(c.h));
  const pick = (nonCf.length ? nonCf : cand).slice(0, Math.max(1, n));
  let got = 0;
  for (const seg of chunks(pick, SC.PROBE_CONC)) {
    // 额度耗尽时这里不 return null 而是让它上抛：调用方（ensureReady）据此记 warmBudget，
    // 而不是把「没名额」当成「这几条中继探不通」（那会给健康中继记探活失败）。
    const part = await Promise.all(
      seg.map((c) => probeProxy(c.h, c.p, gate).catch((e) => {
        if (isBudgetExhausted(e)) throw e;
        return null;
      })),
    );
    for (let j = 0; j < seg.length; j++) {
      const x = part[j];
      noteProbe(x);
      const k = seg[j].h + ":" + seg[j].p;
      bumpProbeBad(k, !!(x && !x.bad));
      if (!x || x.bad) continue;
      NODE_MEMORY.alive.set(k, { h: x.h, p: x.p, cc: (x as { cc?: string }).cc || "", ms: x.ms });
      // 不要把探活的 RTT 写进「真实首字节」的两个矩（nsLatency）：它是 ClientHello→ServerHello
      // 到中继的往返，比经中继的 TTFB 小一个数量级。写进去以后，第一条真实请求会被当成
      // 成倍的延迟回归 —— nsLatency 里的 CUSUM 立刻越线，把这个刚起搏出来的中继冻结 60 秒，
      // 而冷启动时它恰恰是唯一能用的那条。排序并不缺这个数：优先延迟读 a.ms（上一行的 ms），
      // tcp/tls 由 nsProbe 记。
      NodeStatsTable.nsProbe(k, x.ms, x.tcp || x.ms, x.tls || 0);
      got++;
    }
  }
  // 节流时钟写在「知道结果之后」：一条都没探通时把基线往前推满 5 分钟，
  // 等于让这个冷 isolate 在 5 分钟里继续没有中继可用（与 7.479 的
  // markSeedDirty 同族：把失败的尝试当成已经做完的事）。探通就按 5 分钟节流，
  // 没探通只压到 1 分钟 —— 既不每连接重试，也不把一次抖动放大成 5 分钟空窗。
  WARM.lastProbeAt = got ? now : now - 240000;
  if (!got) cnt("seedAliveZero");
  return got;
}
