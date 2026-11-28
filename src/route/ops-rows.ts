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
 * 功能：`/<uuid>/logs` 的合并结果 —— KV 快照 + DO 环 + 本 isolate 三处错误按时间去重。
 * @param {Env} env 运行环境（DO 绑定与 KV 都从这里取）
 * @param {string} id 用户 id（DO 环只挂在主 uuid 上）
 * @returns {Promise<Record<string, unknown>>} `{count, persisted, fromDo, doSrc, items}`
 */
export async function logsRows(env: Env, id: string): Promise<Record<string, unknown>> {
    let stored: ErrItem[] = [];
    try {
        const snap = await getSnap(env);
        stored = snap.errs || [];
    } catch (e) {
        // 快照读失败只是少一份来源（DO 与本 isolate 仍会并进来），但必须留痕：
        // 否则「错误列表突然只剩几十条」查不出原因（ErrRing 自己 5 秒去重，不会刷屏）
        logErr("logs snap read failed", "kv");
    }
    let fromDo: ErrItem[] = [];
    // 跨 isolate 那份到底读没读到，必须让外部看得出：`fromDo: 0` 同时能是
    // 「DO 里没有错误」和「这次压根没读到」，两者对排障的含义完全相反
    // （7.188 的 `ringBlk` 就是这么把「空表」当成了「没被封锁」）。
    let doSrc: "ok" | "fail" | "none" = env.METER ? "ok" : "none";
    if (env.METER) {
        try {
            // 错误环形只挂在主 uuid 的 DO 上：用别人的 id 读永远为空
            const stub = env.METER.get(env.METER.idFromName(PEND.id(env) || id));
            const r = await stub.fetch("https://meter/cnt");
            const j = await r.json();
            fromDo = (j && j.e) || [];
        } catch (e) {
            // 与上面那条快照失败同一个口径：少一份来源必须留痕，否则错误列表
            // 突然变短时查不出原因（ErrRing 自己 5 秒去重，不会刷屏）。
            doSrc = "fail";
            cnt("logsDoFail");
            logErr("logs do read failed", "kv");
        }
    }
    // 去重按「时间 + 内容 + 标签」：只按时间去重会把 DO/KV/本地三份里的同一条保留成三条；
    // 超过 48 小时的残留（旧版本留下的噪声）不再回放。
    const MAX_AGE = 48 * 3600_000;
    const now0 = Date.now();
    const seen = new Set<string>();
    const all: ErrItem[] = [];
    for (const x of [...fromDo, ...stored, ...ERROR_MEMORY.rows]) {
        if (!x || !x.t) continue;
        if (now0 - x.t > MAX_AGE) continue;
        const k = x.t + "|" + x.m + "|" + (x.tag || "");
        if (seen.has(k)) continue;
        seen.add(k);
        all.push(x);
    }
    all.sort((a2, b2) => a2.t - b2.t);
    // 同类噪声限量：同一前缀（前两个词，如 "forced _Rd" / "tfb x.com"）最多保留 8 条，
    // 否则一批出口 IP 的日志会把真正的错误挤出 50 条环。
    const PREFIX_CAP = 8;
    const byPrefix = new Map<string, number>();
    const kept: ErrItem[] = [];
    for (let i = all.length - 1; i >= 0; i--) {
        const x = all[i];
        const pre = String(x.m).split(/\s+/).slice(0, 2).join(" ");
        const n = byPrefix.get(pre) || 0;
        if (n >= PREFIX_CAP) continue;
        byPrefix.set(pre, n + 1);
        kept.push(x);
    }
    kept.reverse();
    const out = kept.slice(-50);
    return { count: out.length, persisted: stored.length, fromDo: fromDo.length, doSrc, items: out };
}
