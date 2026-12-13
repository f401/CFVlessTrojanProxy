/**
 * route 层的读模型：把「写在哪里」与「怎么摊给前端」分开。
 *
 * 调试端点（`routes/debug.ts`）的只读表在这里：判定表、事实表、健康度、连接记录 → 可直接序列化的对象。
 * 地区面板那半（建表、名次、分页材料化、缓存）在 7.572 搬到 `route/panel-rows.ts`，
 * 这里 `export *` 转出去，调用方的 import 路径不用跟着改。
 */

import { NODE_MEMORY } from "../core/node-memory";
import { BLK } from "../facts/blkfacts";
import { BLK_TTL } from "../facts/commitfact";
import { DEAD } from "../facts/deadfacts";
import { cntView } from "../core/counter";
import { EG } from "../facts/egfacts";
import { FactsStore } from "../facts/factsstore";
import { Prefs } from "../facts/prefs";
import { PS } from "../facts/psfacts";
import { HEALTH } from "../facts/relay-health";
import { REL_SAMPLE_TTL, RELPERF } from "../facts/relperf";
import { VT } from "../facts/verdict";
import { POOL_MEMORY } from "../px/pool-memory";
import { meterRing, PEND } from "../store/index";
import { planView } from "./budget";
import { POLICY } from "../proxy/policy";

export * from "./panel-rows";

/** 调试端点的响应体：各分支各写各的字段，这里只约束「可 JSON 序列化」 */
type Payload = Record<string, unknown>;

/**
 * 只读诊断表：把内存里的判定、事实、健康度直接摊开。
 *
 * 为什么单独成类：这十一个分支全是「读一张表、包成对象」，不写任何状态，
 * 唯一的例外是 &do=1 时把 DO 环形缓冲也取回来（doFetch 会记一次子请求计数）。
 * 和测量类（要拨号）、写操作类（要管理员校验并改 KV）混在一个函数里时，
 * 「这次请求到底会不会改变服务端状态」看不出来。
 */
export class DebugTables {
  /**
   * 依次尝试十一个只读分支。
   * @param c 路由上下文（含 `env` / `id`）
   * @param url 请求 URL
   * @returns 命中的分支响应；没有任何只读参数时返回 `null`，交给后面的测量/写操作分支
   */
  async read(env: Env, id: string, url: URL): Promise<Payload | null> {
    const q = url.searchParams;
    // 前八个分支只读内存表：短路顺序就是响应顺序，与原实现逐行一致
    const hit =
      this.deadRows(q) ??
      this.siteFacts(q) ??
      this.egRows(q) ??
      this.relayRows(q) ??
      this.blockRows(q) ??
      this.factsAll(q) ??
      this.planRows(q) ??
      this.verdictRows(q);
    if (hit) return hit;
    // 下面三个分支里有两个可能打 DO：`&do=1` 才多一次子请求，所以排在纯读分支之后
    const heal = await this.healthRows(env, q);
    if (heal) return heal;
    const prefs = this.prefsRows(q);
    if (prefs) return prefs;
    return this.connRows(env, id, q);
  }

  /**
   * 功能：`?dd=1` —— 被判死的节点（30 分钟后自动复活）。
   * @param q 查询参数
   * @returns 命中时的响应，否则 `null`
   */
  private deadRows(q: URLSearchParams): Payload | null {
    // 判死的会挪到队尾，30 分钟复活
    if (!q.get("dd")) return null;
    return { rows: DEAD.snap() };
  }

  /**
   * 功能：`?pss=<host>` —— 站点 × 中继的成功率事实（本 isolate）。
   * @param q 查询参数
   * @returns 命中时的响应，否则 `null`
   */
  private siteFacts(q: URLSearchParams): Payload | null {
    const raw = q.get("pss");
    if (!raw) return null;
    const host = String(raw).slice(0, 80);
    return { host, rows: PS.snap(host) };
  }

  /**
   * 功能：`?eg=1` —— 出口地址族事实表。
   * @param q 查询参数
   * @returns 命中时的响应，否则 `null`
   */
  private egRows(q: URLSearchParams): Payload | null {
    if (!q.get("eg")) return null;
    return { rows: EG.snap() };
  }

  /**
   * 功能：`?rt=<host>` —— 站点 × 中继的实测样本（含存活表规模与 TTL）。
   * @param q 查询参数
   * @returns 命中时的响应，否则 `null`
   */
  private relayRows(q: URLSearchParams): Payload | null {
    if (!q.get("rt")) return null;
    // 站点名是客户端可控的，截断到 80 字符再进表，避免拿它当无界键
    const host = String(q.get("rt") || "").slice(0, 80);
    return { host, rows: RELPERF.snap(host), alive: NODE_MEMORY.alive.size, ttl: REL_SAMPLE_TTL };
  }

  /**
   * 功能：`?blk=<host>` —— 站点 × 中继的封锁行（只读内存表）。
   * @param q 查询参数
   * @returns 命中时的响应，否则 `null`
   */
  private blockRows(q: URLSearchParams): Payload | null {
    if (!q.get("blk")) return null;
    // 文档里从 v8 起就写着 `?blk=<host>`；只读内存表，要看别处 isolate 回传的行得配 `?do=1`
    const host = String(q.get("blk") || "").slice(0, 80);
    const rows = BLK.snap().filter((r) => r.k === host || r.k.startsWith(host + "|"));
    return { host, muted: BLK.muted(host), rows: rows.slice(0, 60), ttl: BLK_TTL };
  }

  /**
   * 功能：`?facts=1` —— 事实层五张表的容量与条数一次看全。
   * @param q 查询参数
   * @returns 命中时的响应，否则 `null`
   */
  private factsAll(q: URLSearchParams): Payload | null {
    if (q.get("facts") !== "1") return null;
    return { tables: FactsStore.snap(), counters: cntView() };
  }

  /**
   * 功能：`?plan=1` —— 本轮预算分配（与 `?vt=<host>` 分支同一口径）。
   * @param q 查询参数
   * @returns 命中时的响应，否则 `null`
   */
  private planRows(q: URLSearchParams): Payload | null {
    if (q.get("plan") !== "1") return null;
    return { plan: planView(POOL_MEMORY.rows.length, NODE_MEMORY.alive.size), counters: cntView() };
  }

  /**
   * 功能：`?vt=<host>` —— 判定表全文 + 策略命中原因 + 预算。
   * @param q 查询参数
   * @returns 命中时的响应，否则 `null`
   */
  private verdictRows(q: URLSearchParams): Payload | null {
    const host = String(q.get("vt") || "").slice(0, 80);
    if (!host) return null;
    // 这里曾经还回三个恒空字段（ips / nodes / rows），它们来自已删除的扫描器，
    // 于是「扫描结果为空」和「根本没有扫描」在响应里长得一模一样（v7.154 删掉）
    const plan = planView(POOL_MEMORY.rows.length, NODE_MEMORY.alive.size);
    const pol = { same: POLICY.same, diff: POLICY.different, why: POLICY.reasons };
    return { host, table: VT.all(), pol, plan, counters: cntView() };
  }

  /**
   * 功能：`?hl=1` —— 拼路健康度（本地表 + 可选 DO 环形缓冲）。
   * @param c 路由上下文（要 `env`）
   * @param q 查询参数
   * @returns 命中时的响应，否则 `null`
   */
  private async healthRows(env: Env, q: URLSearchParams): Promise<Payload | null> {
    if (q.get("hl") !== "1") return null;
    // 环形缓冲要跨 isolate 才有意义，所以只有显式 `&do=1` 才多花一次子请求。
    // 7.496 起读失败不再伪装成空环：`ringSrc` 区分 none（没绑定）/ fail（DO 读失败）/ ok。
    let ring: unknown = [];
    let ringSrc: "ok" | "fail" | "none" = "none";
    if (q.get("do") === "1") {
      const raw = String(env.uuid || env.uuids).split(",")[0].trim().toLowerCase();
      const got = await meterRing<unknown>(env, raw, "https://meter/hl", "hl");
      ring = got.rows;
      ringSrc = got.src;
    }
    return { local: HEALTH.json(20), sizes: HEALTH.counts(), ring, ringSrc };
  }

  /**
   * 功能：`?prefs=1` —— 站点偏好表与策略命中原因。
   * @param q 查询参数
   * @returns 命中时的响应，否则 `null`
   */
  private prefsRows(q: URLSearchParams): Payload | null {
    if (q.get("prefs") !== "1") return null;
    return { prefs: Prefs.json(60), pol: { same: POLICY.same, diff: POLICY.different, why: POLICY.reasons } };
  }

  /**
   * 功能：`?cl=1` —— 连接观测（本地快照 + 可选 DO 环形缓冲）。
   * @param c 路由上下文（要 `env` 与 `id`）
   * @param q 查询参数
   * @returns 命中时的响应，否则 `null`
   */
  private async connRows(env: Env, id: string, q: URLSearchParams): Promise<Payload | null> {
    if (q.get("cl") !== "1") return null;
    const local = PEND.clSnap(40);
    let ring: ClRec[] = [];
    let ringSrc: "ok" | "fail" | "none" = "none";
    if (q.get("do") === "1") {
      // 连接环只挂在主 uuid 的 DO 上（`PEND.flush` 的 carry 只搭主 uuid 的车）：
      // 用路径里的 uuid 去读，多 uuid 部署下永远是空表，还会被标成 `src:"ok"`（问错了实例却像「真的没有」）。
      const got = await meterRing<ClRec>(env, PEND.id(env) || id, "https://meter/cl", "cl");
      ring = got.rows;
      ringSrc = got.src;
    }
    return { local, ring, ringSrc, now: Date.now() };
  }
}
