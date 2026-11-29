import { ISOLATE } from "../core/state";
import { cnt } from "../core/counter";
import { SELECTION_MEMORY } from "./selection-memory";
import { NODE_MEMORY } from "../core/node-memory";
// 候选池的对外门面：KV 快照、游标、面板明细与落盘节流。
// 「谁能用」（存活表 / 探活冷却）搬去 ./alive，一轮维护搬去 ./scan —— 这个文件只剩读写口。

import { commitPool, ensurePool } from "./poolgen";

import { SEED_WRITE_GAP } from "../core/const";
import { isBlack, isFrozen, capOf, p90Of, pFailOf, pStallOf, pctOf, scoreParts } from "../nodes/score";
import { SEED_STORE } from "./seed";
import { pxGet } from "./alive";
import { POOL_MEMORY } from "./pool-memory";
import { splitRelay } from "../core/relay-addr";
import { isCfIp } from "../core/net";
import { EG } from "../facts/egfacts";

// 池子的代际读写搬去 ./poolgen（提交规则较长，混在本文件会顶到 560 行上限）；
// 存活表与探活冷却搬去 ./alive；一轮维护搬去 ./scan。这里全部原样再导出，
// 让 `../px/pool` 依旧是候选池的唯一入口（调用点与单测零改动）。
export { commitPool, ensurePool };
export { ALIVE_MAX, AliveBoard, ProbeCooldown, COOLDOWN, SEED_COLD_N, aliveList, bumpProbeBad, noteProbe, pxGet } from "./alive";
export { PoolScan, cronScan } from "./scan";

/* 代理节点：状态 / 信誉分桶 / 选择 / cron */

/**
 * 按需生成节点面板明细（只算传入的节点，避免为整张 nstat 白算分）。
 * @param {Iterable<string>} keys "host:port" 列表
 * @param {number} [limit] 最多算多少条（默认 64；整页节点列表要传实际条数）
 * @returns {object} "host:port" → 统计明细
 */
export function nsOf(keys: string[], limit = 64) {
  const m: Record<string, Record<string, number | string>> = {};
  let i = 0;
  for (const k of keys) {
    if (++i > limit) break;
    const s = NODE_MEMORY.stats.get(k);
    if (!s) continue;
    // 有效样本数用衰减后的权重和，不是原始计数——面板上要跟「还有多少信息量」对齐
    const n = (s.okW || 0) + (s.failW || 0);
    // 两种模式各算一次分：面板把「同一节点在延迟/吞吐下分别值多少分」并排摆出来
    const lat = scoreParts(k, "lat"),
      tp = scoreParts(k, "tput");
    m[k] = {
      ok: s.ok || 0,
      fail: s.fail || 0,
      at: s.at || 0,
      // bps 取 p90（乐观上界，抽样剪枝靠它），bpsMed 取中位（人看着更像实际）
      bps: Math.round(p90Of(s) || 0),
      bpsMed: Math.round(pctOf(s, 0.5) || 0),
      bpsCap: Math.round(capOf(s) || 0),
      n: Math.round(n),
      bytes: Math.round(s.bytesDown || 0),
      pFail: Math.round(pFailOf(s) * 1000) / 1000,
      pStall: Math.round(pStallOf(s) * 1000) / 1000,
      lat: Math.round(lat.score),
      tput: Math.round(tp.score),
      e10: Math.round(tp.e10Ms),
      confB: Math.round(tp.confB * 1000) / 1000,
      nEff: Math.round(tp.nEff * 10) / 10,
      latN: Math.round(lat.latN * 10) / 10,
      gate: tp.gate,
    };
  }
  return m;
}

/**
 * 改内存里的当前节点（不落盘）。
 *
 * 曾经还带一个 `alive` 参数、可以把整个 `NODE_MEMORY.alive` 换掉 —— 全仓唯一调用者是
 * `/<uuid>/debug?cur=`，只传 `cur`，那条分支从来没被走过（7.173 删掉）。
 * 换池子要走 `commitPool`：它管代际号、锚点与缩水守卫，直接替换内存会跟 KV 脱节。
 * @param env Worker 环境
 * @param patch 只认 `cur`
 * @returns 改完之后的状态快照
 */
export async function pxSet(env: Env, patch: { cur?: string | null }) {
  if (!patch) return pxGet(env);
  if (typeof patch.cur === "string") {
    SELECTION_MEMORY.current.tput = patch.cur;
    SELECTION_MEMORY.current.lat = patch.cur;
  }
  return pxGet(env);
}

/**
 * 功能：落盘：只写信誉表（池子走 `commitPool`），cron 每轮一次。
 * @param env Worker 环境
 * @param force 跳过节流立即写
 * @returns 写入结果（`skipped` 表示这次不需要写）
 */
export async function flushPx(env: Env, force?: boolean) {
  if (!env || !env.STATS) return { ok: true, skipped: true };
  if (!force && !NODE_MEMORY.statisticsDirty) return { ok: true, skipped: true };
  if (!force) {
    const last = Math.max(SEED_STORE.document.ts || 0);
    // 两次落盘至少隔 SEED_WRITE_GAP：KV 写额度是硬指标，脏数据可以等下一轮
    if (Date.now() - last < SEED_WRITE_GAP) return { ok: true, skipped: true };
  }
  // 7.479：写失败要把本地节流基线退回去 —— 否则 markSeedDirty 会以为刚写过，
  // 新探到的节点在下一个 SEED_WRITE_GAP（90 分钟）里进不了共享名单。
  // 回退 60 秒而不是清零：不让一次抖动变成每连接一次重试。
  const stamp = Date.now();
  SEED_STORE.nodeWrittenAt = stamp;
  const res = await SEED_STORE.write(env, ISOLATE.colo ? undefined : true, !!force);
  if (!res || !res.ok) {
    if (SEED_STORE.nodeWrittenAt === stamp) SEED_STORE.nodeWrittenAt = stamp - 60000;
    cnt("seedMarkFail");
  }
  return res;
}

/**
 * 功能：从共享名单里补一条中继候选（补救链专用）。
 *
 * 为什么需要它：候选表（`CANDS`）只承认**本 isolate 已验证的存活中继**，而存活表要靠
 * 一轮扫描才建立起来。冷 isolate、刚部署完、或只跑了几次请求的场合它是空的 ——
 * 于是「直连空关闭 → 换一条中继」这条补救链根本没有候选，客户端只能干等收尾。
 * 7.456 线上 4/10 的失败全是这个形状：`empty close -> proxyip X` 之后没有第二跳。
 *
 * 共享名单里只有名字、端口与国家码，按硬约束①不传播任何统计，拿它补候选不越界；
 * 代价是这些候选没有本 isolate 的实测分数，失败会由调用方记进冷却与失败账本。
 * @param avoidKey 刚失败的那条（`host:port`；按主机比较，空串表示没有）
 * @param cc 地区偏好（大小写不敏感，空值不限定）
 * @param cfHost 目标是否 CF 托管（是则优先只挑出口族已确定为 v4 的候选）
 * @returns `host:port`；名单里没有合适候选时返回空串
 */
export function rosterRelay(avoidKey: string, cc?: string | null, cfHost = false): string {
  const rows = POOL_MEMORY.rows;
  if (!rows.length) return "";
  const avoidHost = splitRelay(avoidKey || "", 443)[0];
  const want = String(cc || "").toUpperCase();
  // 两遍扫：CF 托管站点第一遍只认「族已确定是 v4」的候选（v6 出口必被 X 拒），
  // 一遍下来没有再把未知族的放进来 —— 未知不等于坏，只是排在已知 v4 之后。
  for (let pass = 0; pass < 2; pass++) {
    const n = rows.length;
    // 随机起点：同一份名单每轮都从第一条开始，补救链会一直撞同一条坏中继。
    const start = n > 1 ? Math.floor(Math.random() * n) : 0;
    for (let i = 0; i < n; i++) {
      const row = rows[(start + i) % n];
      if (!row || !row.h) continue;
      if (avoidHost && row.h === avoidHost) continue;
      if (want && String(row.cc || "").toUpperCase() !== want) continue;
      // CF 边缘 IP 不能当中继：它只会把连接绕回 CF 自己的网络（7.85 起的硬规则）
      if (isCfIp(row.h)) continue;
      const key = row.h + ":" + (row.p || 443);
      if (isBlack(key) || isFrozen(key)) continue;
      const fam = EG.famOf(row.h);
      if (cfHost && fam === 6) continue;
      if (pass === 0 && cfHost && fam !== 4) continue;
      return key;
    }
  }
  return "";
}
