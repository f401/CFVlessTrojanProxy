import { POOL_MEMORY } from "../px/pool-memory";
import { TRAFFIC_MEMORY } from "../core/traffic-memory";
import { SELECTION_MEMORY } from "../px/selection-memory";
import { NODE_MEMORY } from "../core/node-memory";
import { errMsg } from "../core/util";

import { json } from "../edge/respond";
import { dayRows, poolReport as poolRows, sourceRows } from "../route/ops-rows";
import { HOSTS, logErr } from "../nodes/metrics";
import { NodeStatsTable } from "../nodes/score";
import { cronScan } from "../px/pool";
import { SEL } from "../px/selector";
import { CRON_LOCK } from "../core/lock";
import { adminOnly } from "../edge/auth";

import type { RouteCtx } from "../edge/respond";

type UserCtx = RouteCtx & { id: string };

/**
 * 功能：/<uuid>/proxyip 的视图对象 —— 两个只读报表（用量、源健康）、两个管理员动作（清空、刷新）
 *   与默认的池子快照各占一个方法。
 * 为什么是一个类而不是一个 227 行的函数：这五个分支的前置条件完全不同（前两个只读、
 *   后两个要管理员并会改内存、最后一个要等 `pxGet` 与 DO 快照），挤在一个函数体里时
 *   「哪一行会拨号 / 会清表」只能靠通读全文才知道。
 */
export class ProxyipView {
  // 手动刷新的 5 秒节流状态放在 `POOL_MEMORY.manualAt`：本类每个请求都新建一个实例，
  // 字段放这里恒为 0 —— 判据 `now - 0 > 5000` 恒成立，节流从来没生效过。
  /** 路由上下文（`env`/`url`/`id` 都从它取） */
  private readonly c: UserCtx;
  /** 绑定与配置 */
  private readonly env: RouteCtx["env"];
  /** 本次请求的查询串 */
  private readonly url: URL;
  /** 用户 id（用于取该用户的用量快照与 PEND 账本名） */
  private readonly id: string;

  /**
   * 功能：保存一次请求的上下文（成员全只读，实例只服务一次请求）。
   * @param {UserCtx} c 路由上下文
   */
  constructor(c: UserCtx) {
    this.c = c;
    this.env = c.env;
    this.url = c.url;
    this.id = c.id;
  }

  /**
   * 功能：按查询参数分派到具体分支；都不匹配时给出池子快照。
   * @returns {Promise<Response>} JSON 响应
   */
  async run(): Promise<Response> {
    // 顺序与原来的 if 链一致：只读的两个在前，管理员动作在后，最后是默认视图
    if (this.url.searchParams.get("day") === "1") return this.dayReport();
    if (this.url.searchParams.get("src") === "1") return this.sourceReport();
    if (this.url.searchParams.get("reset") === "1") return this.resetPool();
    // ?rebuild=1 —— 强制下一轮扫描重建候选池。池子本身有 24 小时 TTL，而国家码是
    // 重建时从池子源解析出来的；想让新解析器立刻生效（比如刚补上 #CC 采集），只能重建。
    if (this.url.searchParams.get("rebuild") === "1") {
      const deny = await this.rebuildPool();
      if (deny) return deny;
    }
    if (this.url.searchParams.get("refresh") === "1") {
      const deny = await this.refreshPool();
      if (deny) return deny;
    }
    return this.poolReport();
  }

  /**
   * 功能：?day=1 —— 全局日计数（装配在 route/ops-rows，这里只做 JSON 外壳）。
   * @returns {Promise<Response>} 日计数与本地计数
   */
  private async dayReport(): Promise<Response> {
    return json(await dayRows(this.env, this.id));
  }

  /**
   * 功能：?src=1 —— 源健康度（鉴权在路由，装配在 route/ops-rows）。
   * @returns {Promise<Response>} 源顺序与健康快照
   */
  private async sourceReport(): Promise<Response> {
    const deny = await adminOnly(this.c);
    if (deny) return deny;
    return json(sourceRows(this.env));
  }

  /**
   * 功能：默认视图 —— 中转池现状（装配在 route/ops-rows，这里只解析查询串）。
   * @returns {Promise<Response>} 池子快照
   */
  private async poolReport(): Promise<Response> {
    const mode: "lat" | "tput" = this.url.searchParams.get("mode") === "lat" ? "lat" : "tput";
    return json(await poolRows(this.env, this.id, mode, this.url.searchParams.get("why") === "1"));
  }
  /**
   * 功能：?reset=1 —— 清空 alive 与站点画像，让下一轮扫描重新挑（用于洗掉早期误判进来的节点）。
   * @returns {Promise<Response>} 清空后的游标
   */
  private async resetPool(): Promise<Response> {
    const deny = await adminOnly(this.c);
    if (deny) return deny;
    NODE_MEMORY.alive = new Map();
    NODE_MEMORY.stats = new Map();
    SELECTION_MEMORY.current = { lat: "", tput: "" };
    SELECTION_MEMORY.previous = { lat: "", tput: "" };
    SELECTION_MEMORY.switchedAt = { lat: 0, tput: 0 };
    SELECTION_MEMORY.switches = { lat: [], tput: [] };
    POOL_MEMORY.manualAt = 0;
    TRAFFIC_MEMORY.funnel = { direct: 0, node: 0, v6: 0 };
    // 站点画像/排行缓存也必须一起清：否则 reset 后 pick 还会推荐已经不存在的节点
    HOSTS.nodes.clear();
    HOSTS.direct.clear();
    NODE_MEMORY.rankCache.clear();
    NodeStatsTable.invalidateRank();
    NODE_MEMORY.candidateCount = 0;
    return json({ ok: true, alive: 0, curs: SELECTION_MEMORY.current });
  }

  /**
   * 功能：?rebuild=1 —— 把池子的构建时间清零并立刻跑一轮扫描，让候选池按当前源重建。
   * @returns {Promise<Response | null>} 与 `?refresh=1` 相同：被 cron 占用时返回拒绝响应，否则 null
   */
  private async rebuildPool(): Promise<Response | null> {
    // 先鉴权再改状态：此前 `builtAt = 0` 写在鉴权之前，任何持合法 uuid 的请求都能把它清零
    // （随后回 403），而下一轮真的扫描按 `scan.ts` 的 TTL 判据必然重抓全池 —— 未授权请求能触发一轮重建。
    const deny = await adminOnly(this.c);
    if (deny) return deny;
    // poolBuilt 是「上次重建时间」；清零后 scan 里的 TTL 判断必然成立，于是重新抓源
    POOL_MEMORY.builtAt = 0;
    return this.refreshPool(true);
  }

  /**
   * 功能：?refresh=1 —— 立刻跑一轮 cronScan（与 cron 互斥、5 秒节流）。
   * @returns {Promise<Response | null>} 被 cron 占用时返回拒绝响应，否则 null 表示继续走默认视图
   */
  private async refreshPool(authed = false): Promise<Response | null> {
    // 5 秒节流排在鉴权之前：连点不该每次都算一次 sha256；节流状态必须是跨请求的
    if (Date.now() - POOL_MEMORY.manualAt <= 5000) {
      // 5 秒节流窗口内不动手：也不必占住闸门
      return null;
    }
    const deny = authed ? null : await adminOnly(this.c);
    if (deny) return deny;
    // 与 cron 互斥：两轮 cronScan 并发会双跑探活、双写 seed、poolIdx 相互覆盖
    // 与 cron 共用同一个闸门（claim 带截止时间：卡死的一轮会被接管，手动 refresh 不再是死路）
    if (!CRON_LOCK.claim()) {
      return json({ ok: false, error: "cron in progress", heldMs: CRON_LOCK.age() });
    }
    // 持有令牌：手动扫描与 cron 共用同一个闩，释放时只能释放自己这一次
    const manualHeld = CRON_LOCK.heldAt;
    POOL_MEMORY.manualAt = Date.now();
    // 扫描条数只在真的拿到闸门之后才改：被拒的请求不该留下副作用
    const sn = Number(this.url.searchParams.get("scan"));
    POOL_MEMORY.scanCount = Number.isFinite(sn) && sn > 12 ? sn : 12;
    try {
      await cronScan(this.env).catch((e) => logErr("cron: " + errMsg(e)));
      SEL.afterScan(this.env);
    } finally {
      CRON_LOCK.release(manualHeld);
    }
    return null;
  }

}

/**
 * 功能：/<uuid>/proxyip 的入口（视图对象只服务一次请求，创建与执行在这里）。
 * @param {UserCtx} c 路由上下文
 * @returns {Promise<Response>} JSON 响应
 */
export async function proxyip(c: UserCtx): Promise<Response> {
  return new ProxyipView(c).run();
}
