import { SC } from "./const";
import { cnt } from "./counter";

/**
 * 定时任务的互斥闸门（带截止时间）。
 *
 * 为什么不是布尔：旧版是 `S.cronBusy = true/false`，一旦某一轮卡在**永远不会返回**的
 * 子请求上（DO fetch 没有超时，排队中的 DO 可能几十秒地不响应），这个 isolate 的 cron
 * 就永久停摆 —— 探活、seed 落盘、计量上报、快照全都不再跑；更糟的是手动
 * `/<uuid>/proxyip?refresh=1` 与 cron **共用同一个闩**，也会一直被 "cron in progress"
 * 挡在门外，等于没有任何逃生门。
 *
 * 改成「持有时间戳」后，超过 `SC.CRON_STALE_MS` 的一轮视为已经死掉：后来者接管并计
 * `cronStale`，一轮最多损失一次重投递窗口（cron 周期 30 分钟，远大于 8 分钟）。
 */
export class CronLock {
  /** 闸门持有时刻（0=空闲）：7.369 起由 CronLock 自己持有，不再放 AppState */
  heldAt = 0;
  /**
   * 功能：尝试持有闸门。
   * @param now 当前时间（毫秒时间戳；测试可注入）
   * @returns 拿到返回 true；正被一轮**未超时**的任务持有则返回 false
   */
  claim(now = Date.now()): boolean {
    const held = this.heldAt;
    // 没被持有，或持有已超时（上一轮大概率卡死了）→ 可以跑
    if (held && now - held < SC.CRON_STALE_MS) return false;
    // 超时接管要留痕：正常收尾的一轮不会走到这里
    if (held) cnt("cronStale");
    this.heldAt = now;
    return true;
  }

  /**
   * 功能：释放闸门（只在该轮真正收尾时调用）。
   * @param heldAt 自己那一轮的持有时刻（`claim` 成功后的 `heldAt`）；省略表示无条件释放
   * @returns 无
   */
  release(heldAt?: number): void {
    // 只释放自己那一轮：超时被接管后，前任的收尾不该把接管者的闩清掉 ——
    // 否则「卡死一轮」之后闩会短暂消失，第三轮能和接管者并跑，双写 seed、双跑探活。
    if (heldAt === undefined || this.heldAt === heldAt) this.heldAt = 0;
  }

  /**
   * 功能：闸门已持有多少毫秒。
   * @param now 当前时间
   * @returns 0 表示空闲
   */
  age(now = Date.now()): number {
    return this.heldAt ? now - this.heldAt : 0;
  }
}

/** cron 闸门的进程内唯一实例 */
export const CRON_LOCK = new CronLock();

/* 配额与订阅头：纯计算，不碰 IO */

/**
 * 功能：算有效配额：env.quotaBytes 优先，否则 1 TB；已用超过基数时按档位抬高上限。
 * @param env 环境变量
 * @param used 已用字节
 * @returns 配额字节数
 */
export function effectiveQuota(env: Env, used: number) {
  const base = Number(env.quotaBytes) > 0 ? Number(env.quotaBytes) : 1024 ** 4; // 默认 1 TB
  const u = Number(used);
  if (!Number.isFinite(u) || u <= 0) return base;
  let total = base;
  while (u >= total) total *= 2; // 不设上限，直到覆盖实际用量
  return total;
}

/**
 * 功能：生成订阅响应头（流量已用/总量、订阅到期提示）。
 * @param env 环境变量
 * @param stats 用量统计（up/down 字节）
 * @returns 可直接挂到 Response 的 Headers
 */
export function subHeaders(env: Env, stats: { up?: number; down?: number }) {
  const used = (stats.up || 0) + (stats.down || 0);
  const total = effectiveQuota(env, used);

  // expire=0 表示"无期限"。空值 / never / 0 / 非法日期 一律当无期限处理
  let exp = 0;
  const raw = String(env.expireAt || "").trim();
  if (raw && raw !== "0" && raw.toLowerCase() !== "never") {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) exp = Math.floor(n);
    else {
      const t = Date.parse(raw);
      if (!Number.isNaN(t)) exp = Math.floor(t / 1000);
    }
  }
  return {
    "Subscription-Userinfo": `upload=${stats.up || 0}; download=${stats.down || 0}; total=${total}; expire=${exp}`,
    "Profile-Update-Interval": "12",
    "Profile-Title": "edge",
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    "Access-Control-Allow-Origin": "*",
  };
}

