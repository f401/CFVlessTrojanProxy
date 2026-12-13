/* 日计数器：进程内计数、跨天清零、批次回滚。7.369 起自持状态，不再寄存在 AppState。 */

/** 日计数器：独占 keys/values/day/sent 四张表，进程内计数、跨天清零、批次回滚。 */
export class Counter {
  /** 允许统计的键白名单：未登记的键运行时只告警、门禁直接失败 */
  readonly keys = [
    "restore",
    "restoreSkip",
    "pendFail",
    "pendBudget",
    "cfProbeFail",
    "cfBudget",
    "snapGetFail",
    "poolCcFill",
    "poolCcFail",
    "poolCcCommitFail",
    "vtLoadFail",
    "diagFactsFail",
    "diagProbeFail",
    "diagProbeBudget",
    "dnsBudget",
    "qualSnapThrow",
    "s5Budget",
    "s5RefillSkipped",
    "cronHbFail",
  "hotSaved",
  "hotSaveFail",
  "hotNote",
  "hotNoteFail",
  "pxFallbackDirect",
  "pxBackDirect",
  "pinRotate",
  "pinRotateNone",
  "regionBudget",
  "emptyCloseNonCf",
    "hbFail",
    "errPushFail",
    "snapWriteFail",
    "snapReadFail",
    "snapFlushReadFail",
    "snapFlushFail",
    "snapUsersFail",
    "seedWriteFail",
    "accEmit",
  "statsSeedFail",
  "admStatsSkip",
    "snapSkip",
    "srcSkip",
    "refillBudget",
    "pendSkip",
    "egSent",
    "pinDirect",
    "noRelayNonCf",
    "s5Refill",
    "s5Ok",
    "s5Bad",
    "s5Dial",
    "s5Auto",
    "s5AutoFail",
    "s5AutoNone",
  "s5KvHit",
  "s5KvFail",
  "s5Seed",
  "panelOrderKv",
  "panelOrderBuild",
  "panelOrderCron",
    "rgFail",
    "psNote",
    "psDO",
    "deadNote",
    "deadDO",
    "deadClear",
    "ftSkip",
    "blkBatch",
    "blkWrote",
    "blkNoPeer",
    "blkDO",
    "bizSweeps",
    "blkContra",
    "blkMutedSkip",
    "cronStale",
    "factsJoin",
    "factsDo",
    "factsCacheHit",
    "vtCacheBad",
    // 账本解不开（换过 kek / 值被写坏）：次数不为 0 就说明有实例在从零记账，
    // 原文会被 save() 备份到 `a_bak`，人工可抢救（v7.220）
    "doBad",
    "logsDoFail",
  "dayDoFail",
  "shardBad",
  "shardOrphan",
  // 单键提交成功后删残片失败：只留痕，不能回滚这次已落盘的用量（见 metershard.ts）
  "shardPruneFail",
    "capSet",
    "capNoise",
    "rehab",
    "dnsProbe",
  // DoH 探测整段失败（catch 里计数）：以前是静默 catch，仪表里看不出这一轮到底有没有探
  "dnsFail",
  // DoH 探了但一条都没答上来（超时/NXDOMAIN）：与「还没探过」必须区分，否则死站占槽看不见
  "dnsNoAnswer",
    "dnsDO",
    "egDO",
    "cfObs",
    "conn",
    "direct",
    "node",
    "eCloseD",
    "eCloseP",
    "px4",
    "tfb",
    "skipCfRelay", "badRelay",
  "pxf",
    "sw",
    "noCand",
    "tput",
"stall",
    "ustall",
    "cut",
    "ccut",
    "fbwd",
    "dead",
    "noPayload",
    "noAuth",
    "wsFail",
    "vtSent",
    "vtDO",
    "trHit",
    "trSmall",
    "smN",
    "smD",
    "sz1",
    "sz2",
    "sz3",
    "sz4",
    "vwild",
    "famProbe",
    "famProbeFail",
    "famV4",
    "famV6",
    "famDetail",
    "famDetailFail",
    "egDisagree",
    "famRound",
    "snapQualOk",
    "snapQualSkip",
    "kvEdgeHit",
    "kvEdgeMiss",
    "kvEdgeFail",
    
    
    
  "usersSaveBig",
  "usersSaveFail",
  // 用户表新布局提交成功后删旧 uv 失败：留痕即可（新布局不再读这个键）
  "uvPruneFail",
  "usersCacheHit",
  "usersCacheMiss",
  "usersCacheFail",
  "usersCacheBad",
  // 冷启动起搏：一条都没探通（`seedAlive` 返回 0）与整轮抛错，两者此前都无痕迹
  "seedAliveZero",
  "warmFail",
  // 起搏探活因额度耗尽被拦下（与「探不通」分开记：混记会把没名额说成中继坏）
  "warmBudget",
  "pendFlushFail",
  "seedMarkFail",
  "seedColdFill",
  "seedColdEmpty",
  "relayKeyAmbiguous",
  "ringDoFail",
  // 用量读两次都失败（catch 里曾经零计数）：DO 抖动在面板上完全看不见
  "meterGetFail",
  "famDoFail",
  "poolAnchorFail",
  "restoreFail",
  "usageRunFail",
  "snapRunFail",
  "meterMigrateFail",
  "binaryTypeFail",
 "dlStall",
  ];
  /** 本进程累计计数（键见 cntKeys），只增不减 */
  values: Record<string, number> = {};
  /** 当前计数所属的日期分桶（跨天时清零 values） */
  day = "";
  /** 已上报给计量 DO 的计数快照（算增量用） */
  sent: Record<string, number> = {};

  constructor() {
    // 计数键初始化成 0，避免"某个键忘了写"导致 undefined
    for (const k of this.keys) {
      this.values[k] = 0;
      this.sent[k] = 0;
    }
  }

  /**
   * 跨天滚动：任何出口（view / delta）都先过这一层。
   *
   * **不能把还没上报的增量一起清零**：批量上报是分钟级的，日界前一瞬攒下的那部分会凭空消失，
   * 而且不会有任何计数变红。所以未上报的余量结转到新的一天（宁可把昨天尾巴算进今天，
   * 也不要静默丢数），`sent` 归零、重新从结转值开始累计。
   */
  private rollDay(): void {
    const d = new Date().toISOString().slice(0, 10);
    if (this.day === d) return;
    this.day = d;
    for (const key of this.keys) {
      const rest = (this.values[key] || 0) - (this.sent[key] || 0);
      this.values[key] = rest > 0 ? rest : 0;
      this.sent[key] = 0;
    }
  }

  /** 计数（跨天自动清零）；未知键只打日志不计数 */
  add(k: string, n = 1): void {
    if (!this.keys.includes(k)) {
      try { console.error("[cnt] unknown key", k); } catch (e) {}
      return;
    }
    this.rollDay();
    this.values[k] = (this.values[k] || 0) + (n === undefined ? 1 : n);
  }

  /** 当日计数快照（先滚动日界），附日期 d */
  view(): Record<string, number | string> {
    this.rollDay();
    return { ...this.values, d: this.day || new Date().toISOString().slice(0, 10) };
  }

  /** 取增量并把当前值记为已上报 */
  delta(): Record<string, number> {
    this.rollDay();
    const out: Record<string, number> = {};
    for (const k of this.keys) {
      const v = (this.values[k] || 0) - (this.sent[k] || 0);
      if (v) out[k] = v;
    }
    for (const k of this.keys) this.sent[k] = this.values[k] || 0;
    return out;
  }

  /** 批次失败时把基线退回去，下一轮重新发送 */
  unsend(delta: Record<string, number>): void {
    for (const [k, v] of Object.entries(delta)) {
      if (this.sent[k] === undefined) continue;
      this.sent[k] = Math.max(0, (this.sent[k] || 0) - v);
    }
  }
}

/** 全仓唯一的日计数持有者 */
export const COUNTER = new Counter();

/** 计数（跨天自动清零）——保留自由 API，状态归 COUNTER 所有 */
export function cnt(k: string, n = 1): void { COUNTER.add(k, n); }
/** 读当日计数快照 */
export function cntView(): Record<string, number | string> { return COUNTER.view(); }
/** 取上报增量 */
export function cntDelta(): Record<string, number> { return COUNTER.delta(); }
/** 回滚上报基线 */
export function cntUnsend(delta: Record<string, number>): void { COUNTER.unsend(delta); }
