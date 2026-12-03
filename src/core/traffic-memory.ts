/** 连接观测与字节遥测；上报确认按增量消费，不能整表清空。 */
export class TrafficMemory {
  /** 按站点聚合：连接数 / 成功数 / 下行字节 / 带宽样本 */
  aggregates = new Map<string, { n: number; ok: number; dn: number; v: number[] }>();
  /** 按通道（direct/node/v6）累计的已结算字节 */
  funnel: Record<string, number> = { direct: 0, node: 0, v6: 0 };
  /** 本 isolate 累计出流量（断流取证与「隔离体级上限」判断用） */
  egressBytes = 0;
  /**
   * 最近在直连腿上停住的站点（host → 停住时刻）。
   *
   * 为什么需要它：长连接没有恢复能力 —— 直连腿一停，整条 WS 就被关掉，客户端只能
   * 整轮重来（线上 210 MB 分 26 段仍有 6 段如此）。同一站点短时间内反复停住时，
   * 下一次把这一站改走中继腿，才有机会把大文件传完。只存 host 与时刻，不跨 isolate。
   */
  stalledAt = new Map<string, number>();
  /** 有界：超过这么多站点就淘汰最久没停过的（避免被随机 host 灌满内存） */
  private readonly stallMax = 256;
  /** 判定「仍值得切腿」的窗口：10 分钟内的停住才算 */
  private readonly stallTtlMs = 600000;

  /** 功能：记下某站点在直连腿上停住过。@param host 目标域名。@returns 无 */
  markStall(host: string): void {
    const key = String(host || "").toLowerCase();
    if (!key) return;
    this.stalledAt.set(key, Date.now());
    // 有界：只保留最近 stallMax 个站点，超出就淘汰最久没停过的那条（随机 host 灌不满内存）
    if (this.stalledAt.size <= this.stallMax) return;
    // 线性找最旧的一条：表只有几百行，比维护 LRU 链表省事且不会漏掉边界
    let oldestKey = "";
    let oldest = Infinity;
    for (const [k, at] of this.stalledAt) {
      if (at < oldest) {
        oldest = at;
        oldestKey = k;
      }
    }
    if (oldestKey) this.stalledAt.delete(oldestKey);
  }

  /** 功能：该站点最近是否在直连腿上停住过。@param host 目标域名。@returns 需要改走中继腿时为 true */
  preferRelay(host: string): boolean {
    const at = this.stalledAt.get(String(host || "").toLowerCase()) || 0;
    return at > 0 && Date.now() - at < this.stallTtlMs;
  }

  /** 功能：按通道累加已结算字节。@param via 通道名。@param bytes 增量字节。@returns 无 */
  account(via: string, bytes: number): void {
    this.funnel[via] = (this.funnel[via] || 0) + bytes;
  }
}

/** 连接遥测的 isolate 所有者。 */
export const TRAFFIC_MEMORY = new TrafficMemory();
