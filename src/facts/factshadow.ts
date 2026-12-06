import { BoundedMap } from "../core/table";
// 写入决策器的落地层：`commitFact` 的全部输入（同站点对照、整页尺度、节流时钟）都在这里备齐。
//
// 曾经是「只算不写」的影子（v8 §3.2 的接线第 1 步），后来**变成了生产唯一写入路径**：
// `src/facts/judge.ts` 的 `facts()` 把 `FACT.decide` 的裁决直接消费成 `PS.note`，
// 所以这个文件里的表不再只是统计，它们决定「这条观测能写哪条事实」。改这里的任何一行
// 都会改变线上判定，不能再用「影子不写」来判断影响面。
//
// 剩下属于「统计」的只有 `would`/`why` 两张分布（`/health` 的 `cf` 字段）：
// `would` 只可能是 `ps`/`dead`/`none` —— `eg` 由 `src/facts/egfacts.ts` 从响应自证推导，
// `blk` 由 `BLK.note` 的三批投票写，两者都不经过 `commitFact`（它的 `FactKind` 就是这么收窄的）。
// 表驱动向量（22 条）在 `test/score/policy.mjs` 的 `case055`。
//
// 本模块同时补上影子成立的前提：v8 需要两样 v7 没有的输入 ——
// · `peers`：同站点 120 秒内**其他通道**的观测（判断「有没有一条通道拿到整页」）；
// · `bigTypical`：本站点见过的最大响应字节数（tiny 的相对判据要用）。
// 两者都只在本 isolate 内存里（跨 isolate 不共享统计，见 AGENTS.md 硬约束 1）。
import { cnt } from "../core/counter";
import type { TrafficEvt } from "./judge";
import { BIG_WIN, commitFact, factKey, type FactCtx, type FactObs, type FactOut } from "./commitfact";
import type { SampleCount } from "../core/types";
import { relayIpOf } from "../core/relay-addr";

/** 影子统计的一次快照 */
export interface FactShadowSnap {
  /** 观测总数 */
  samples: SampleCount;
  /** 「本会写」的分布：只有 dead / ps / none（eg 与 blk 不走 `commitFact`） */
  would: Record<string, number>;
  /** 拒绝理由码分布（`ok` 表示会写） */
  why: Record<string, number>;
}

/**
 * 功能：把一条真实连接的收尾事件翻译成 `commitFact` 的观测。
 *
 * 已知失真（报告里必须说明，不能当成等价）：
 * · `TrafficEvt` 没有 HTTP 状态码，这里用 `ok` 合成（200 / 0）——所以 `429` 与 4xx 的区分
 *   在生产路径上是缺失的，`R_429_BACKOFF` 命中不了；站点级 4xx 那条规则也同理。
 * · `peers` 与 `bigTypical` 两项输入由 `notePeer` 就地补齐（它们决定 tiny 与对照判据）。
 * @param {TrafficEvt} e 连接收尾事件
 * @param {number} now 当前时间
 * @returns {FactObs} 观测
 */
export function shadowObs(e: TrafficEvt, now: number): FactObs {
  const relay = e.node ? relayIpOf(e.node) : "";
  return {
    kind: e.via === "node" ? "relay" : "direct",
    host: e.host,
    relay,
    at: now,
    down: e.down > 0 ? e.down : 0,
    // 只有一个布尔：成功当 200，其余当「没有状态行」
    status: e.ok ? 200 : 0,
  };
}

/** 站点画像表的上限：超出后按最近活跃收低水位（`BoundedMap` 自己再收 1/8） */
const SHADOW_MAX = 512;

/** 每个站点保留几条通道观测（同通道的旧条目会被新观测覆盖，所以这是「通道数」的上限） */
const PEER_KEEP = 8;

/** 站点画像观察表：7.369 起从 AppState 下放，大响应只增不减（tiny 判据的尺度） */
export class ShadowTable {
  /** 同站点最近窗口的通道观测，每站点最多八条；`ok` 决定它能不能当「整页对照」（无 2xx 不封锁）。 */
  peers = new BoundedMap<string, Array<{ ck: string; down: number; at: number; ok: boolean }>>({ max: SHADOW_MAX, timeOf: (rows) => rows[rows.length - 1]?.at || 0 });
  /** 站点「整页」的典型字节数（判断某个响应算不算小响应） */
  bigTypical = new Map<string, number>();
}

/** 影子站点画像表的进程内唯一实例 */
export const SHADOW_TABLE = new ShadowTable();

/**
 * 功能：把一条观测压进本站点的对照环形（同通道的旧观测会被覆盖）。
 * @param {FactObs} o 观测
 * @param {number} now 当前时间
 * @returns {void}
 */
export function notePeer(o: FactObs, now: number): void {
  const ck = factKey(o);
  const cur = SHADOW_TABLE.peers.get(o.host) || [];
  const next = cur.filter((x) => x.ck !== ck && now - x.at <= BIG_WIN);
  // 只把真正拿到 2xx/3xx 的大响应登记为对照：`down` 大但请求失败（5xx/握手后断）不算
  // 「别的通道能出整页」，否则一次失败的大响应就能给 tiny 投票，违背「无 2xx 不封锁」。
  next.push({ ck, down: o.down || 0, at: now, ok: (o.status || 0) > 0 && (o.status || 0) < 400 });
  SHADOW_TABLE.peers.set(o.host, next.slice(-PEER_KEEP));
  if (SHADOW_TABLE.peers.size > SHADOW_TABLE.peers.capacity()) SHADOW_TABLE.peers.prune(now);
  // bigTypical：只增不减地记录见过的最大响应（宁可把 tiny 判严，也别冤枉业务页）
  const typ = SHADOW_TABLE.bigTypical.get(o.host) || 0;
  if ((o.down || 0) > typ) SHADOW_TABLE.bigTypical.set(o.host, o.down || 0);
  if (SHADOW_TABLE.bigTypical.size > SHADOW_MAX) {
    // 尺度表随最近活跃站点裁剪，不能让一次溢出重置所有站点的相对判据。
    // 收敛性依赖上面那次裁剪：`peers` 的低水位只到 7/8，剩下的槽位永远比 `bigTypical`
    // 的条目数少，所以这里至少能删掉一条（不会出现「全是活跃站点、一条也删不掉」的自锁）。
    for (const host of SHADOW_TABLE.bigTypical.keys()) if (!SHADOW_TABLE.peers.has(host)) SHADOW_TABLE.bigTypical.delete(host);
  }
}

/**
 * 功能：影子上下文 —— 从本 isolate 已有的状态拼出 `commitFact` 需要的上下文。
 * @param {FactObs} o 当前观测
 * @param {number} now 当前时间
 * @param {number} lastWriteAt 该事实键上一次做出裁决的时间（0 = 没有记录，交给 `WRITE_GAP` 判）
 * @returns {FactCtx} 上下文
 */
export function shadowCtx(o: FactObs, now: number, lastWriteAt = 0): FactCtx {
  const ck = factKey(o);
  const peers: FactObs[] = (SHADOW_TABLE.peers.get(o.host) || [])
    .filter((x) => x.ck !== ck && now - x.at <= BIG_WIN)
    .map((x) => ({
      kind: "relay" as const,
      host: o.host,
      // 键的形态是 `host|relay`（直连是 `host|d`）：按第一个 `|` 切开。
      // 不能按最后一个 `:` —— IPv4 中继名里没有冒号，`lastIndexOf(":")` 返回 -1，
      // 会把整个 `host|ip` 当成中继名（当前只有 `down` 被用到，属于潜伏缺陷）。
      relay: x.ck.slice(x.ck.indexOf("|") + 1),
      at: x.at,
      // 失败的大响应（down 大但没拿到 2xx/3xx）不得当「别的通道出过整页」的对照：
      // 把 down 归零，commitFact 的 bigPeer 就看不到它，从源头守住「无 2xx 不封锁」，
      // 而不是把 2xx 语义塞进纯函数（那会让手工构造 peer 的单测契约失真）。
      down: x.ok ? x.down : 0,
      status: x.ok ? 200 : 0,
    }));
  // 只带两样：这个站点见过的最大响应（判 tiny 的尺度）与同窗口的其他观测（当对照）。
  // 「批次时钟」与「同站点整页时间」已经不进上下文：前者随「两批 → 写 blk」分支一起删除
  // （那条分支在生产路径上不可达），后者的反向证据检查在 `BLK.note` 里自己做。
  const ctx: FactCtx = {
    now,
    bigTypical: SHADOW_TABLE.bigTypical.get(o.host) || 0,
    peers,
  };
  // 节流时钟：`commitFact` 用 `factKey` 查（中继腿是 `站点|中继`，直连腿是 `站点|d`），
  // 这里就按同一个键填一行。不填它 `R_THROTTLED` 永远命中不了 —— 那意味着
  // `WRITE_GAP`（同一个键 60 秒内只写一条事实）在整条生产链路上从未生效过。
  if (lastWriteAt > 0) ctx.lastWrite = { [ck]: lastWriteAt };
  return ctx;
}

/**
 * 功能：事实写入器 —— 生产路径上唯一的 `commitFact` 调用点，附带两张决策分布表。
 *
 * `would`/`why` 是只增不减的计数器（每个 isolate 一份，随 isolate 消失）：它们的用途是看
 * 「写入规则在真实流量下的形状」（`/health` 的 `cf` 字段），而不是精确账目。
 * 表本身（`peers`/`bigTypical`）不是统计，它们决定 tiny 与对照判据 —— 改它们就是改判定。
 */
export class FactShadow {
  /** 裁决过的事件数 */
  private samples = 0;
  /** 裁决结论的分布（只有 `dead`/`ps`/`none`） */
  private would = new Map<string, number>();
  /** 弃权理由码的分布（`ok` 表示会写） */
  private why = new Map<string, number>();
  /**
   * 每个事实键上一次「做出裁决」的时间（键与 `factKey` 同源：`站点|中继` 或 `站点|d`）。
   *
   * 为什么需要它：`commitFact` 的第 0 条规则是节流 —— 同一个键 60 秒内只写一条事实
   * （`WRITE_GAP`）。这条规则要靠 `ctx.lastWrite` 才成立，而之前没有任何调用方填过它，
   * 于是 `R_THROTTLED` 在生产路径上永远命中不了：一次突发里每条 tiny 响应都会给
   * `ps` 记一个负样本（`PsFacts.note` 自己没有节流），45 分钟内把该通道的成功率压到
   * 下界、代价乘以 2。事实是「事实」，不是日志 —— 一条通道一分钟内的二十次失败
   * 说的是同一件事。
   */
  private wrote = new BoundedMap<string, number>({ max: 2048, timeOf: (at) => at });

  /**
   * 功能：对一条观测做出**唯一一次**裁决，并顺带推进节流时钟。
   *
   * 为什么必须只算一次：以前是「影子先算一次、生产再算一次」，而影子算完就会推进节流时钟 ——
   * 生产读到的是「刚刚」，于是同一条观测在两侧得到不同结论（生产侧永远是 `R_THROTTLED`，
   * 它写的事实一条也进不去，而账面上写着「已裁决」）。一份输入只能有一个结论。
   * @param {TrafficEvt} e 连接收尾事件
   * @param {number} now 事件时间
   * @returns {FactOut} 裁决（写什么 / 为什么什么都不写）
   */
  decide(e: TrafficEvt, now = Date.now()): FactOut {
    const o = shadowObs(e, now);
    const r = commitFact(o, shadowCtx(o, now, this.wrote.get(factKey(o)) || 0));
    // 统计（「如果切到 v8 会写出什么」的分布，`/health` 上的 `would`/`why` 就是它）
    this.samples += 1;
    const kind = r.write ? r.write.kind : "none";
    this.would.set(kind, (this.would.get(kind) || 0) + 1);
    this.why.set(r.reason, (this.why.get(r.reason) || 0) + 1);
    cnt("cfObs");
    // 时钟二：节流。真的落了库（`ps`）或裁决为「该写 blk / 该记负样本」才算做过一次裁决；
    // 只有 `R_THROTTLED` 本身不推进，否则一条被节流的观测会把下一个 60 秒也锁上。
    if (r.write || r.reason === "ok" || r.reason === "R_TINY_PEER") {
      this.wrote.set(factKey(o), now);
      if (this.wrote.size > 2048) this.wrote.prune(now);
    }
    notePeer(o, now);
    return r;
  }

  /**
   * 功能：观察一条连接收尾事件，只返回裁决理由码（单测与 `/health` 的旧入口）。
   * @param {TrafficEvt} e 连接收尾事件
   * @param {number} now 当前时间（默认取系统时间）
   * @returns {string} 决策理由码（`ok` 表示会写）
   */
  observe(e: TrafficEvt, now = Date.now()): string {
    return this.decide(e, now).reason;
  }

  /**
   * 功能：导出快照（给 `/health` 与单测）。
   * @returns {FactShadowSnap} 观测数 + 两类分布
   */
  snap(): FactShadowSnap {
    return { samples: this.samples, would: mapToObj(this.would), why: mapToObj(this.why) };
  }

  /** 功能：清零（单测用）。@returns {void} */
  clear(): void {
    this.samples = 0;
    this.would.clear();
    this.why.clear();
    this.wrote.clear();
  }
}

/**
 * 功能：Map → 普通对象（`/health` 要能 JSON 序列化）。
 * @param {Map<string, number>} m 计数表
 * @returns {Record<string, number>} 普通对象
 */
function mapToObj(m: Map<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of m) out[k] = v;
  return out;
}

/** 进程内唯一的影子统计器 */
export const FACT = new FactShadow();
