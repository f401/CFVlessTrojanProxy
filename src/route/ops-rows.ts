/**
 * 运维只读端点的读模型：`/health` 的自述与 `/<uuid>/logs` 的三处错误合并。
 *
 * 为什么不在 `routes/` 里就地装配：那两个文件原先各自 import 8 张事实表 / 5 个 store 单例，
 * 路由层于是同时承担「HTTP 形状」与「装配口径」两件事 —— 新增一张事实表要改路由，
 * 而路由改一次就得重跑一整轮门禁。把装配口径收到这里之后：
 * - `routes/health.ts` 只剩鉴权 + `json(...)`；
 * - `route → routes` 的反向依赖不会出现（读模型消费的单例都在它下面）。
 *
 * 鉴权、页面键、状态码这些 HTTP 语义仍然留在路由里：读模型只回答「有哪些数字」。
 */

import { NODE_MEMORY } from "../core/node-memory";
import { ENTRY_MEMORY, ERROR_MEMORY } from "../core/client-memory";
import { USAGE_MEMORY } from "../store/usage-memory";
import { P_T } from "../core/util";
import { ERRS, HOSTS } from "../nodes/metrics";
import { cntView, cnt } from "../core/counter";
import { FACT } from "../facts/factshadow";
import { PS } from "../facts/psfacts";
import { EG, egCounts } from "../facts/egfacts";
import { DEAD } from "../facts/deadfacts";
import { FO, LAT } from "../core/obs";
import { DNS } from "../facts/dnsfacts";
import { SOURCES } from "../px/probe";
import { CAP } from "../facts/capfacts";
import { ALIVE_TARGET } from "../core/const";
import { factList } from "../facts/factflags";
import { BLK } from "../facts/blkfacts";
import { getSnap } from "../store/index";
import { logErr } from "../nodes/errlog";
import { KV_WRITES } from "../store/kv";
import { METER_CLIENT } from "../store/meter-client";
import { PEND } from "../store/pend";
import { spdSnapshot } from "../core/obs";
import { POOL_SOURCES } from "../px/probe";
import { nsOf, pxGet } from "../px/pool";
import { mergeNodeSnap, nodeSnapGet } from "../store/index";
import { costOf, scoreParts } from "../nodes/score";
import { SELECTION_MEMORY } from "../px/selection-memory";
import { POOL_MEMORY } from "../px/pool-memory";
import { RETEST } from "../px/scan";
import { SC } from "../core/const";
import { shadowRate } from "../core/util";
import { regionListAsync } from "../px/regions";

/** `/health` 读模型需要的上下文：鉴权与页面键留在路由，这里只要数字 */
export interface HealthRowsIn {
    /** 运行环境：事实开关与 isolate 计数都从它读 */
    env: Env;
    /** 已配置的用户数（uuid 条数） */
    uuids: number;
    /** 已配置的 trojan 密码条数 */
    trojan: number;
    /** 当前边缘机房码（拿不到时空串） */
    colo: string;
}

/**
 * 功能：`/health` 的自述对象 —— 只报计数与版本，不回显任何凭据。
 * @param {HealthRowsIn} i 环境与三个外部传入的标量
 * @returns {Record<string, unknown>} 可直接序列化进响应的对象
 */
export function healthRows(i: HealthRowsIn): Record<string, unknown> {
    // 这些数字就是线上排障的全部入口：缺一个就得靠猜，所以宁可长
    return {
        ok: true,
        ts: Date.now(),
        uuids: i.uuids,
        [P_T]: i.trojan,
        statEntries: USAGE_MEMORY.rows.size,
        rttBuckets: ENTRY_MEMORY.rows.size,
        hostPrefs: HOSTS.nodes.size,
        candidates: NODE_MEMORY.candidateCount,
        errors: ERROR_MEMORY.rows.length,
        errsByKind: ERRS.hist(),
        errsDup: ERRS.dropped(),
        cf: FACT.snap(),
        eg: EG.snap(),
        ps: PS.snap(),
        dead: DEAD.snap(),
        first: FO.snap(),
        lat: LAT.snap(),
        dns: DNS.snap(),
        cap: CAP.snap(),
        src: SOURCES.stat(),
        facts: factList(i.env),
        // short 是唯一的「池子够不够」判据：低于目标时 cron 那套扫描已经在满预算跑（7.179）
        relays: (() => {
            const ips = [...NODE_MEMORY.alive.values()].map((x) => String(x.h || "")).filter(Boolean);
            const counts = egCounts(ips);
            return { alive: ips.length, target: ALIVE_TARGET, short: ips.length < ALIVE_TARGET, eg4: counts.v4, eg6: counts.v6, egUnk: counts.unk };
        })(),
        blk: BLK.snap(),
        colo: i.colo,
        cnt: cntView(),
        kvWrites: KV_WRITES.writes,
        doCalls: METER_CLIENT.calls,
        pendSize: PEND.rows.size,
        pendMs: PEND.intervalMs,
        kvLastWrite: KV_WRITES.status,
    };
}

/**
 * 功能：读 KV 快照里的错误列表。
 * 为什么失败不抛：KV 只是三份来源之一，读不到时另外两份仍然有效；但必须留痕，
 * 否则「错误列表突然只剩几十条」查不出原因（ErrRing 自己 5 秒去重，不会刷屏）。
 * @param env 运行环境
 * @returns 快照里的错误行；失败返回空数组
 */
async function snapErrs(env: Env): Promise<ErrItem[]> {
    try {
        const snap = await getSnap(env);
        return snap.errs || [];
    } catch (e) {
        logErr("logs snap read failed", "kv");
        return [];
    }
}

/**
 * 功能：读 DO 错误环，并如实报告「读到了没有」。
 * 为什么返回 `src`：`rows.length === 0` 同时能是「DO 里没有错误」和「这次压根没读到」，
 * 两者对排障的含义完全相反（7.188 的 `ringBlk` 就是这么把「空表」当成了「没被封锁」）。
 * @param env 运行环境
 * @param id 用户 id（DO 环只挂在主 uuid 上，用别人的 id 读永远为空）
 * @returns 错误行与来源状态
 */
async function doErrs(env: Env, id: string): Promise<{ rows: ErrItem[]; src: "ok" | "fail" | "none" }> {
    if (!env.METER) return { rows: [], src: "none" };
    try {
        const stub = env.METER.get(env.METER.idFromName(PEND.id(env) || id));
        const r = await stub.fetch("https://meter/cnt");
        // 非 2xx 时 json() 可能照样解析出一份错误体：先按状态码判失败，别让「DO 报错」伪装成「没有错误」
        if (!r.ok) throw new Error("meter cnt " + r.status);
        const j = await r.json();
        return { rows: (j && j.e) || [], src: "ok" };
    } catch (e) {
        cnt("logsDoFail");
        logErr("logs do read failed", "kv");
        return { rows: [], src: "fail" };
    }
}

/**
 * 功能：把多份来源合成一条按时间升序的列表。
 * 去重键是「时间 + 内容 + 标签」：只按时间去重会把 DO/KV/本地三份里的同一条保留成三条；
 * 超过 48 小时的残留（旧版本留下的噪声）不再回放。
 * @param sources 各份来源（顺序不影响结果）
 * @returns 去重、过滤、按时间升序的行
 */
function mergeErrs(sources: ErrItem[][]): ErrItem[] {
    const MAX_AGE = 48 * 3600_000;
    const now0 = Date.now();
    const seen = new Set<string>();
    const all: ErrItem[] = [];
    for (const x of sources.flat()) {
        // 空行与没有时间戳的行进不了时间轴，排序时也只会被当成「最旧」
        if (!x || !x.t) continue;
        // 48 小时之前的多半是旧版本留下的噪声：留着会把当前故障挤出 50 条环
        if (now0 - x.t > MAX_AGE) continue;
        const k = x.t + "|" + x.m + "|" + (x.tag || "");
        if (seen.has(k)) continue;
        seen.add(k);
        all.push(x);
    }
    all.sort((a2, b2) => a2.t - b2.t);
    return all;
}

/**
 * 功能：同类噪声限量 —— 同一前缀最多保留 `cap` 条，且保留最新的那几条。
 * 为什么需要：一批出口 IP 的日志会把真正的错误挤出 50 条环，而它们的开头两个词完全一样。
 * @param rows 按时间升序的行
 * @param cap 每个前缀的上限
 * @returns 升序的行（被裁掉的都是更旧的那一端）
 */
function capByPrefix(rows: ErrItem[], cap: number): ErrItem[] {
    const byPrefix = new Map<string, number>();
    const kept: ErrItem[] = [];
    // 从最新一条往前数：同一前缀的前 `cap` 条才是要留的，更旧的整条丢弃
    for (let i = rows.length - 1; i >= 0; i--) {
        const x = rows[i];
        // 前缀取消息的前两个词（如 "forced _Rd" / "tfb example.com"），足以把同批噪声归到一起
        const pre = String(x.m).split(/\s+/).slice(0, 2).join(" ");
        const n = byPrefix.get(pre) || 0;
        if (n >= cap) continue;
        byPrefix.set(pre, n + 1);
        kept.push(x);
    }
    // 倒着收集的结果要翻回来，调用方按「时间升序」消费（面板从上往下由旧到新）
    kept.reverse();
    return kept;
}

/**
 * 功能：`/<uuid>/logs` 的合并结果 —— KV 快照 + DO 环 + 本 isolate 三处错误按时间去重。
 * @param {Env} env 运行环境（DO 绑定与 KV 都从这里取）
 * @param {string} id 用户 id（DO 环只挂在主 uuid 上）
 * @returns {Promise<Record<string, unknown>>} `{count, persisted, fromDo, doSrc, items}`
 */
export async function logsRows(env: Env, id: string): Promise<Record<string, unknown>> {
    // 三份来源各自独立失败，任何一份读不到都不该让整页 500
    const stored = await snapErrs(env);
    const doPart = await doErrs(env, id);
    // 顺序：DO（跨 isolate）在前，KV 快照次之，本地内存最后 —— 去重后先到者胜
    const all = mergeErrs([doPart.rows, stored, ERROR_MEMORY.rows]);
    // 面板只回最近 50 条：更早的留在来源里，供 `?day=1` 之类的日视图使用
    const out = capByPrefix(all, 8).slice(-50);
    return { count: out.length, persisted: stored.length, fromDo: doPart.rows.length, doSrc: doPart.src, items: out };
}


/**
 * 功能：?day=1 的日计数装配（从 DO 快照读，最多 1 小时延迟）。
 * @param {Env} env 运行时绑定
 * @param {string} id 用户 uuid（DO 名取 PEND.id 或它自己）
 * @returns {Promise<Record<string, unknown>>} 可直接 json 的对象
 */
export async function dayRows(env: Env, id: string): Promise<Record<string, unknown>> {
  let g = null;
  let nodesSnap = {};
  // 读不到与「今天还没用量」在面板上是同一个样子（7.233 的 /logs 修过同一形状），
  // 所以这里必须带一个显式的来源标记：none = 没绑定、ok = 读通了、fail = 读失败。
  let doSrc: "ok" | "fail" | "none" = env.METER ? "ok" : "none";
  if (env.METER) {
    try {
      const stub = env.METER.get(env.METER.idFromName(PEND.id(env) || id));
      const r = await stub.fetch("https://meter/cnt");
      // 非 2xx 时 json() 可能照样解析出一份错误体（7.214 的 vtFetch 就是这么把 5xx 当成空表的），
      // 所以先按状态码判失败，别让「DO 报错」伪装成「今天零用量」。
      if (!r.ok) throw new Error("meter cnt " + r.status);
      const j = await r.json();
      g = j && j.g;
      nodesSnap = (j && j.s) || {};
    } catch (e) {
      doSrc = "fail";
      cnt("dayDoFail");
      logErr("day count read failed", "kv");
    }
  }
  return {
    date: (g && g.d) || "",
    cnt: g || {},
    nodes: nodesSnap,
    doSrc,
    local: cntView(),
    localSpd: spdSnapshot(),
    now: Date.now(),
  };
}

/**
 * 功能：?src=1 的源健康度装配（每个源的连续失败次数、冷却截止与本轮抓取顺序）。
 * @param {Env} env 运行时绑定
 * @returns {Record<string, unknown>} 源顺序与健康快照
 */
export function sourceRows(env: Env): Record<string, unknown> {
  // 取一次绑定别名：下面的报表里 `env` 出现三次以上，比 `env` 更好读
  const rank = SOURCES.rank(env);
  return {
    order: rank.map((x, i) => ({ i, src: x })),
    health: SOURCES.snap(),
    total: POOL_SOURCES.length,
    custom: Boolean(env.poolSrc),
    now: Date.now(),
  };
}

/**
 * 功能：把内存存活表与 DO 里的跨 isolate 快照并成每一行的视图，并按当前模式排序。
 * @param {Awaited<ReturnType<typeof pxGet>>} px `pxGet` 的返回值（存活表与池子状态）
 * @returns {{ rows: Array<{ node: string; n: number; bytes: number }>; modeQ: "lat" | "tput"; blacklist: string[] }} 排好序的行、模式与当时处在冷却期的键
 */
async function liveRows(env: Env, id: string,
  px: Awaited<ReturnType<typeof pxGet>>, mode: "lat" | "tput",
): Promise<{
  rows: Array<{ node: string; n: number; bytes: number }>;
  modeQ: "lat" | "tput";
  blacklist: string[];
}> {
  
  const alive = px.alive || [];
  const aliveKeys = alive.map((x) => x.h + ":" + x.p);
  const nsMap = nsOf(aliveKeys, aliveKeys.length);
  // 并上 DO 里的跨 isolate 快照：否则换一个 isolate 看就是一片 kbps=0
  const snapS = await nodeSnapGet(env, id);
  mergeNodeSnap(nsMap, snapS);
  const modeQ: "lat" | "tput" = mode === "lat" ? "lat" : "tput";
  const blacklist = [...NODE_MEMORY.stats.entries()].filter(([, s]) => s.blackUntil > Date.now()).map(([k]) => k);
  // 黑名单一律建 Set：alive×blacklist 的 includes 是 O(n²)，满池时 64 万次字符串比较，足以单独吃满 CPU 预算
  const blackSet = new Set(blacklist);
  const rows = alive
    .map((x) => {
      const k = x.h + ":" + x.p;
      const ns: Record<string, number> = (nsMap as Record<string, Record<string, number>>)[k] || {};
      return {
        node: k,
        ms: x.ms,
        cc: x.cc || "",
        score: Math.round(costOf(k, "lat") * 10) / 10,
        lat: Math.round(costOf(k, "lat")),
        tput: Math.round(costOf(k, "tput")),
        kbps: ns.bps ? Math.round(ns.bps / 1024) : 0,
        kbpsMed: ns.bpsMed ? Math.round(ns.bpsMed / 1024) : 0,
        n: ns.n || 0,
        bytes: ns.bytes || 0,
        pFail: ns.pFail || 0,
        pStall: ns.pStall || 0,
        ok: ns.ok || 0,
        fail: ns.fail || 0,
        black: blackSet.has(k),
      };
    })
    .sort((a, b) => (modeQ === "lat" ? a.lat - b.lat : a.tput - b.tput))
    .map((r) => ({ ...r, cur: SELECTION_MEMORY.current.lat === r.node || SELECTION_MEMORY.current.tput === r.node }));
  return { rows, modeQ, blacklist };
}

/**
 * 功能：?why=1 的解释块 —— 站点级偏好（最多 12 条）与前 8 行的分项。
 *   只在诊断时算：每个站点要做一次画像排序，每条行要重算一次 `scoreParts`。
 * @param {"lat" | "tput"} modeQ 查询模式
 * @param {Array<{ node: string; n: number; bytes: number }>} rows 已排好序的行
 * @returns {Record<string, unknown>} 可直接并进响应的两个字段
 */
function explain(
  modeQ: "lat" | "tput",
  rows: Array<{ node: string; n: number; bytes: number }>,
): Record<string, unknown> {
  // 站点级偏好：哪些站被钉在了哪个节点上（最多 12 条，按样本数排）
  const hostPref = [...HOSTS.nodes.entries()]
    .map(([h, m]) => {
      let n = 0,
        ok = 0,
        bad = 0,
        ttfb = 0;
      for (const s of m.values()) {
        n += s.n;
        ok += s.ok;
        bad += s.bad;
        if (s.ttfb && (!ttfb || s.ttfb < ttfb)) ttfb = s.ttfb;
      }
      const rank = HOSTS.rank(h, modeQ);
      return {
        host: h,
        nodes: m.size,
        n,
        ok,
        bad,
        bestTtfb: ttfb,
        pick: rank.length ? rank[0].k : "",
        pickV: rank.length ? Math.round(rank[0].v) : 0,
      };
    })
    .sort((a, b) => b.n - a.n)
    .slice(0, 12);
  const explain = rows.slice(0, 8).map((r) => {
    const sp = scoreParts(r.node, modeQ);
    return {
      k: r.node,
      v: Math.round(sp.score),
      chosen: SELECTION_MEMORY.current[modeQ] === r.node,
      // 与排序用的是同一份分项，不再另写一套诊断公式
      parts: {
        latencyMs: Math.round(sp.latencyMs),
        e10Ms: Math.round(sp.e10Ms),
        pFailRisk: Math.round(sp.pFailRisk * 1000) / 1000,
        pStall: Math.round(sp.pStall * 1000) / 1000,
        capBps: Math.round(sp.capBps),
        confB: Math.round(sp.confB * 1000) / 1000,
        nEff: Math.round(sp.nEff * 10) / 10,
        latN: Math.round(sp.latN * 10) / 10,
        sampleAgeMs: sp.sampleAgeMs < 0 ? -1 : Math.round(sp.sampleAgeMs),
        gate: sp.gate,
      },
      n: r.n,
      bytes: r.bytes,
    };
  });
  return { hostPref, explain };
}

/**
 * 功能：默认视图 —— 中转池现状（每条的代价、吞吐、失败率与是否在冷却），`?why=1` 附带选择原因。
 * @returns {Promise<Response>} 池子快照
 */
export async function poolReport(env: Env, id: string, mode: "lat" | "tput", why: boolean): Promise<Record<string, unknown>> {
  
  const px = await pxGet(env);
  const stat: Record<string, unknown> = px.state || {};
  const { rows, modeQ, blacklist } = await liveRows(env, id, px, mode);
  const out: Record<string, unknown> = {
    mode: "manual",
    colo: stat.colo || "??",
    cnt: cntView(),
    current: SELECTION_MEMORY.current.tput || SELECTION_MEMORY.current.lat || "",
    curs: { ...SELECTION_MEMORY.current },
    failCount: SELECTION_MEMORY.failCount,
    probeWhy: POOL_MEMORY.probeWhy,
    probeColo: POOL_MEMORY.probeColo,
    reProbeN: RETEST.count,
    funnel: stat.funnel || { direct: 0, node: 0, v6: 0 },
    rotatePolicy: {
      minDwellSec: Math.round(SC.DWELL / 1000),
      budgetPerHour: SC.BUDGET,
      shadow: shadowRate(env),
    },
    alive: rows,
    regions: await regionListAsync(env),
    blacklist,
    pool: {
      size: Number(stat.poolN) || 0,
      gen: Number(stat.gen) || 0,
      poolKey: stat.poolKey || "",
      builtAt: Number(stat.builtAt) || 0,
      memOnly: true,
    },
    stat: stat || {},
  };
  // 手动/自动的判据只影响面板上的一个标签，放在组装之后算，别打断上面那段纯字段拼接
  if (
    String(env.proxyip || "")
      .trim()
      .toLowerCase() === "auto"
  ) {
    out.mode = "auto";
  }
  if (why) Object.assign(out, explain(modeQ, rows));
  return out;
}
