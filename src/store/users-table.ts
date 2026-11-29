/**
 * 托管用户表的本地副本（7.468 起权威副本在计量 DO 里，KV 只留镜像）。
 *
 * 为什么要它：`src/index.ts` 对每个请求都调 `loadUsers`，而它原来每请求读一次 KV `users` ——
 * 线上 24 小时实测 32 546 次读（免费额度 10 万/天，已用 32%），流量再翻三倍就撞额度。
 * 用户表搬进 DO 之后，本副本让「同一个 isolate 的后续请求」不必再问任何人；
 * 别处改了表，靠两个信号发现：①DO 回包里捎带的 `uv` 比本地 `ver` 大；②本地副本超过
 * `USERS_FRESH_MS`（30 秒）没有确认过。
 */
export class UsersTable {
  /** 最近一次取到的托管用户表（`null` = 本 isolate 还没取过；行可能缺 `managed`，装配时按托管处理） */
  rows: Partial<UserRec>[] | null = null;
  /** 本地副本对应的版本号：DO 说 `uv` 更大，就说明别处改过表 */
  ver = 0;
  /** 取到副本的时刻（毫秒），`0` 表示还没取过 */
  at = 0;
  /** 副本对应的 env 签名（换了 uuid/密码之后旧副本必须作废） */
  sig = "";
  /** 上一次「用 KV 镜像写穿 DO」的尝试时刻（毫秒），`0` = 本 isolate 还没试过 */
  seedAt = 0;

  /**
   * 功能：这份副本还能不能直接用。
   * @param {string} sig 当前 env 签名
   * @param {number} ms 允许的最大年龄（毫秒；`0` 表示只认版本号、不认时间）
   * @returns {UserRec[] | null} 可用时返回副本，否则 `null`
   */
  fresh(sig: string, ms: number): Partial<UserRec>[] | null {
    // 签名不同 = 换了部署密钥，旧副本里的 id/pwd 一律不能再用
    if (!this.rows || this.sig !== sig) return null;
    if (ms <= 0) return null;
    // 时间闸门：即便 DO 没捎来新版本号，也不能让副本无限期停在旧表上
    if (Date.now() - this.at > ms) return null;
    return this.rows;
  }

  /**
   * 功能：收下一份新副本（同时把本地版本号对齐到 DO 的版本）。
   * @param {UserRec[]} rows 托管用户表
   * @param {number} ver DO 给的版本号
   * @param {string} sig 这份副本对应的 env 签名
   * @returns {void}
   */
  take(rows: Partial<UserRec>[], ver: number, sig: string): void {
    this.rows = rows;
    this.ver = ver;
    this.at = Date.now();
    this.sig = sig;
  }

  /**
   * 功能：听到别处的版本号（DO 回包捎带的 `uv`），比自己新就让副本失效。
   * @param {number} ver DO 当前的用户表版本号
   * @returns {void}
   */
  observe(ver: number): void {
    // `ver` 缺省/非法时不动：老 DO 的响应里没有这个字段，不能因此把副本全清掉
    if (!Number.isFinite(ver)) return;
    if (ver > this.ver) this.invalidate();
  }

  /**
   * 功能：问一次「现在该不该再试着用 KV 镜像写穿 DO」。
   *
   * 为什么要闸门：写穿发生在**读路径**上。DO 写失败（或 DO 被打满）时，如果每个请求都
   * 重试一次，就会让一个已经吃力的 DO 收到「与业务请求同量级」的写入 —— 这是典型的
   * 「把重试放在热路径上、且只在一条路径上执行」。闸门按 isolate 计，一分钟一次足够
   * 把「跨 isolate 初始化」这件事推进完，又不会在故障时放大压力。
   * @param {number} now 当前时刻（毫秒）
   * @param {number} ms 两次尝试之间的最小间隔（毫秒）
   * @returns {boolean} 允许尝试时返回 `true`，并就地记下本次尝试时刻
   */
  seedDue(now: number, ms: number): boolean {
    if (this.seedAt && now - this.seedAt < ms) return false;
    this.seedAt = now;
    return true;
  }

  /**
   * 功能：作废本地副本（面板刚写完表，或者听到更高的版本号）。
   * @returns {void}
   */
  invalidate(): void {
    this.rows = null;
    this.at = 0;
  }
}

/** 用户表副本的进程内实例：loadUsers / saveUsers 共用 */
export const USERS_TABLE = new UsersTable();
