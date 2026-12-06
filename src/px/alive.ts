import { TRAFFIC_MEMORY } from "../core/traffic-memory";
import { ISOLATE } from "../core/state";
import { SELECTION_MEMORY } from "./selection-memory";
import { POOL_MEMORY } from "./pool-memory";
import { NODE_MEMORY } from "../core/node-memory";
// alive 存活表 + 探活冷却表 + 探活结果分类：池子侧「谁能用」的三件事都收在这里，
// 免得 cronScan 与 warm 各自去摸 `NODE_MEMORY.alive` / `COOLDOWN.rows` 的字段。

import { SC } from "../core/const";
import { HOT_KEY } from "../core/const";
import { cnt } from "../core/counter";
import { kvGet, kvSet } from "../store/kv";
import { splitRelay } from "../core/relay-addr";
import { BudgetedIO } from "../core/budgeted-io";
import { CANDS } from "../nodes/score";
import { geoLabel } from "./probe";
import { QUALITY, qualityFromIpApi } from "./regions";
import { EG } from "../facts/egfacts";
import { BUCKET_DEF, SEED_STORE } from "./seed";
import { MODES } from "./const";

/** 冷启动灌进 alive 的节点数：名单里只取前这么多，剩下的靠本机房探活补 */
export const SEED_COLD_N = 48;

/** 长期运行的 alive 上限：池子换代不会永久累积（800 节点 ≈ 1 MB 统计 + candsFor 0.9ms） */
export const ALIVE_MAX = 800;

/**
 * 功能：探活结果分类计数（`ok` / `err` / `notTls` / `noCf`）。
 * @param r 探活结果；`null` 有两种可能（连不上、握手途中异常），它们都只说明「这条可能不行」
 * @returns 无（写进 `POOL_MEMORY.probeWhy`）
 */
export function noteProbe(r: { bad?: string } | null): void {
  // 连不上与握手异常都归到 err：这两类靠重试才能区分，先不细分
  const k = !r ? "err" : r.bad === "not-tls" ? "notTls" : r.bad === "no-cf-cert" ? "noCf" : "ok";
  POOL_MEMORY.probeWhy[k] = (POOL_MEMORY.probeWhy[k] || 0) + 1;
}

/**
 * 「暂时不占探活名额」表。公开池里失败的绝大多数是临时抖动（限流、被墙、机房负载），
 * 所以计数必须带时间戳：以前只记次数、永不衰减，一个节点冷启动时被拒 3 次就永远排在候选之外。
 */
export class ProbeCooldown {
  /** 候选键 → 连续失败次数 + 最后一次失败时间（带时间戳，超时自动作废） */
  readonly rows = new Map<string, { n: number; at: number }>();

  /**
   * 功能：这个候选是否还在冷却期。
   * @param key 候选键（`host:port`）
   * @param now 当前时间（毫秒）
   * @returns 连续失败次数达标且未过 TTL 时为 true
   */
  skip(key: string, now: number = Date.now()): boolean {
    const entry = this.rows.get(key);
    if (!entry || entry.n < SC.SCAN_BAD_MAX) return false;
    // 过期的行按「没冷却」处理：清理留给 sweep()，读路径不顺手删（同一行会被高频读）
    return now - entry.at <= SC.PROBE_BAD_TTL;
  }

  /**
   * 功能：记一次探活结果（成功清掉自己的行，失败累加）。
   * @param key 候选键（`host:port`）
   * @param ok 探活是否通过
   * @param now 当前时间（毫秒）
   * @returns 无
   */
  bump(key: string, ok: boolean, now: number = Date.now()): void {
    if (ok) {
      this.rows.delete(key);
      return;
    }
    const cur = this.rows.get(key);
    // 跨过 TTL 就重新从 1 开始数，否则「上个月失败三次」会一直压着它
    const n = cur && now - cur.at <= SC.PROBE_BAD_TTL ? cur.n + 1 : 1;
    this.rows.set(key, { n: Math.min(9, n), at: now });
  }

  /**
   * 功能：清理冷却表 —— 先删过期的（对 `skip` 已无意义），再按上限淘汰最久没更新的。
   *
   * 为什么要主动扫：键是候选地址，公开池每天换一批，而写入路径只有「失败时新增」与
   * 「成功时删自己那一条」——长命 isolate 见过几万个失败候选后表就一直涨，
   * 且没有任何读路径会因此报错（`skip` 只是每行比较一次）。
   * @param now 当前时间（毫秒）
   * @returns 这一次删掉的行数
   */
  sweep(now: number = Date.now()): number {
    let gone = 0;
    // ① 过期即无用：判据与 skip() 用同一个 TTL，避免两处口径漂移
    for (const [key, entry] of this.rows) {
      if (now - entry.at > SC.PROBE_BAD_TTL) {
        this.rows.delete(key);
        gone += 1;
      }
    }
    // ② 还在 TTL 内但表已经太大：按最久没更新淘汰（值就是时间戳，不必额外维护淘汰序）
    if (this.rows.size > SC.PROBE_BAD_MAX) {
      const oldest = [...this.rows.entries()].sort((a, b) => a[1].at - b[1].at);
      let over = this.rows.size - SC.PROBE_BAD_MAX;
      for (const [key] of oldest) {
        if (over <= 0) break;
        this.rows.delete(key);
        over -= 1;
        gone += 1;
      }
    }
    return gone;
  }
}

/** 探活冷却实例：只有本模块 / scan / warm 通过它读写 */
export const COOLDOWN = new ProbeCooldown();

/**
 * 功能：记一次探活失败/成功（委托 `COOLDOWN.bump`，cronScan 与测试共用，保证「过期重置」只写一遍）。
 * @param key 候选键（`host:port`）
 * @param ok 探活是否通过
 * @param now 当前时间（毫秒）
 * @returns 无
 */
export function bumpProbeBad(key: string, ok: boolean, now: number = Date.now()): void {
  COOLDOWN.bump(key, ok, now);
}

/**
 * 存活表 `NODE_MEMORY.alive` 的owner：冷启动起点、按惩罚裁剪、按延迟裁剪、国家码补全。
 * 这些规则以前散在 `cronScan` 的四个编号段落里，读的人只能靠行号回忆顺序。
 */
export class AliveBoard {
  /**
   * 功能：本机房的存活节点列表（数量与顺序就是 `NODE_MEMORY.alive` 的插入序）。
   * @returns 存活条目数组
   */
  list(): NodeEntry[] {
    return [...NODE_MEMORY.alive.values()];
  }

  /**
   * 功能：冷启动灌入起点：本机房名单 → 名单桶 → 任意机房名单 → 候选池头部 32 条。
   *
   * 每一档都只写「名字 + 先验延迟」：延迟/带宽/成功率全部留在本 isolate，
   * 由本机房的探活与失败学习决定留谁（跨 isolate 共用统计会让选路持续选错）。
   * @returns 无
   */
  seedCold(): void {
    // 四档都空时 alive 仍然是 0 —— 对外表现就是 `?fam=1` 的 `alive:0`，与「还没调到这里」
    // 完全同形（7.233/7.239/7.251/7.258 都是这一族）。所以把「灌进来几条」与「一条都没有」
    // 分别记下来：`seedColdFill=0` 与 `seedColdEmpty>0` 说明名单和池子都空，不是代码没跑。
    const before = NODE_MEMORY.alive.size;
    // 7.511：先用「跨 isolate 的客观事实」起步 —— `EG` 里的 v4 中继（7.449 起由 cron 实名探测，
    // 7.472 起还经 `qual:snap` 进 KV）。它们比种子名单里的名字值钱：族已确定，选路按 ×1 而不是
    // 「未知 ×2 探索」，而冷启动盲挑是成功率只有 0–2/10 的主因（钉住一条 v4 中继是 4/4）。
    for (const ip of EG.v4List().slice(0, 6)) {
      const k = ip + ":443";
      if (!NODE_MEMORY.alive.has(k)) NODE_MEMORY.alive.set(k, { h: ip, p: 443, cc: "", ms: SC.P_TCP });
    }
    let src: SeedNode[] = SEED_STORE.bucket().nodes || [];
    if (!src.length) {
      // 本机房还没数据：借名单桶（cron 写的全局候选），只取名字
      src = ((SEED_STORE.document.byColo || {})[BUCKET_DEF] || {}).nodes || [];
    }
    if (!src.length) {
      // 连名单桶都没有：借用任意一个有数据的机房，同样只取名字
      const hit = (Object.values(SEED_STORE.document.byColo || {}) as SeedBucket[]).find((b) => (b.nodes || []).length);
      if (hit) src = hit.nodes || [];
    }
    if (!src.length && POOL_MEMORY.rows.length) {
      // 没有任何名单可用时，用候选池头部当起步：池子是 CF 优选 IP，对非 CF 目标才有中转价值
      for (const c of POOL_MEMORY.rows.slice(0, 32)) {
        const k = c.h + ":" + c.p;
        if (!NODE_MEMORY.alive.has(k)) NODE_MEMORY.alive.set(k, { h: c.h, p: c.p, cc: c.cc || "", ms: SC.P_TCP });
      }
    }
    for (const n of src.slice(0, SEED_COLD_N)) {
      if (!n || !n.k) continue;
      const [host0, port0] = splitRelay(n.k, 443);
      // 名单只有「连得上」，没有延迟：统一按先验起步，由本 isolate 自己的样本收敛
      NODE_MEMORY.alive.set(n.k, { h: n.h || host0, p: n.p || port0, cc: n.cc || "", ms: SC.P_TCP });
    }
    // 记「这一轮灌进来几条」：0 且 alive 仍为空 ⇒ 名单与池子都空（不是这段没跑）
    cnt("seedColdFill", Math.max(0, NODE_MEMORY.alive.size - before));
    if (!NODE_MEMORY.alive.size) cnt("seedColdEmpty");
  }

  /**
   * 功能：把「被重罚」的节点移出存活表 —— 只裁冷却剩余超过 30 分钟的。
   *
   * 以前只要 `isBlack` 就删，一次 1 分钟的小冷却也会把好节点踢出池子，
   * 要等下一轮扫描（最长 8 小时）才回来。两个游标永远保留。
   * @param now 当前时间（毫秒）
   * @returns 是否真的删了（删了要清站点排行缓存）
   */
  pruneOverPunished(now: number = Date.now()): boolean {
    let pruned = false;
    for (const key of [...NODE_MEMORY.alive.keys()]) {
      const s = NODE_MEMORY.stats.get(key);
      const ban = s ? (s.blackUntil || 0) - now : 0;
      if (ban > 30 * 60000 && key !== SELECTION_MEMORY.current.tput && key !== SELECTION_MEMORY.current.lat) {
        NODE_MEMORY.alive.delete(key);
        pruned = true;
      }
    }
    return pruned;
  }

  /**
   * 功能：存活表超过上限时按「先删不在当前池里的、同档先删最慢的」裁到上限。
   *
   * 不能用探活 ms 裁：探活测的是 TLS 握手，和首字节差一大截（仿真里按探活裁 800 个反而更差）。
   * @param pool 当前候选池（用来判断「还在池里」）
   * @param max 存活上限（默认 `ALIVE_MAX`）
   * @returns 是否真的裁了（裁了要清站点排行缓存）
   */
  trimToMax(pool: PoolEntry[], max: number = ALIVE_MAX): boolean {
    if (NODE_MEMORY.alive.size <= max) return false;
    const inPool = new Set(pool.map((x) => x.h + ":" + x.p));
    const keep = new Set([SELECTION_MEMORY.current.tput, SELECTION_MEMORY.current.lat]);
    const latOf = (key: string, entry: { ms?: number }) => {
      const s = NODE_MEMORY.stats.get(key);
      // 优先用实测首字节（pSum），没有才退回探活 ms，最后才是 9999 兜底
      return (s && s.pSum ? s.pSum : 0) || entry.ms || 9999;
    };
    const rows = [...NODE_MEMORY.alive.entries()].filter(([key]) => !keep.has(key));
    rows.sort((a, b) => {
      const ap = inPool.has(a[0]) ? 0 : 1;
      const bp = inPool.has(b[0]) ? 0 : 1;
      if (ap !== bp) return bp - ap; // 先删不在当前池里的
      return latOf(b[0], b[1]) - latOf(a[0], a[1]); // 同一档先删最慢的
    });
    for (const [key] of rows) {
      if (NODE_MEMORY.alive.size <= max) break;
      NODE_MEMORY.alive.delete(key);
    }
    return true;
  }

  /**
   * 功能：给还没有国家码的节点补国家码（一次批量查询，查不到就留空等下一轮）。
   * @returns 无
   */
  async fillCountries(budget: BudgetedIO = BudgetedIO.unlimited()): Promise<void> {
    const need = this.missingCountryHosts();
    if (!need.length) return;
    const now = Date.now();
    // 同一批响应里顺手 harvest 质量（零新增请求）：ip-api 一次给出国家码 + ISP/hosting/proxy
    const geo = await geoLabel(need, (ip, row) => {
      const q = qualityFromIpApi(row as unknown as Record<string, unknown>, now);
      // 纯 IP 作键；选路/订阅读时按 getFor(host, port) 回落到它
      if (q && !QUALITY.getFor(ip, undefined, now)) QUALITY.note(ip, q);
    }, budget);
    // 只填还空着的那几条：这一批查询期间可能已经有节点被别的路径填过
    for (const x of NODE_MEMORY.alive.values()) if (!x.cc && geo[x.h]) x.cc = geo[x.h];
  }

  /**
   * 功能：列出还没有国家码的节点地址（国家码补全的输入）。
   * @returns 需要补国家码的地址数组
   */
  missingCountryHosts(): string[] {
    return [...NODE_MEMORY.alive.values()].filter((x) => !x.cc).map((x) => x.h);
  }
}


/**
 * 功能：确保存活表非空 —— 「冷启动起步」的唯一入口。
 *
 * 为什么要收成一个函数：7.466 之前有两个模块各自解决冷启动候选（池子轮换的 `seedCold`
 * 与族探测的 `coldKeys`），后者拿池子随机片当候选 —— 线上 18 次探测 0 命中，而走这条
 * 正规路径的六条中继是 4/6 命中。冷启动只该有一个答案：种子名单里的名字（不含任何统计）。
 * @param env Worker 环境
 * @returns {Promise<number>} 补齐后的存活表条数（0 = 连种子名单都没有）
 */
export async function ensureAlive(env: Env): Promise<number> {
  await SEED_STORE.read(env);
  if (!NODE_MEMORY.alive.size) {
    // 7.513：先吃「热清单」—— cron 上一轮实名探测确认为 v4 的中继。它比存活表里
    // 那批族未知的名字值钱（选路按 ×1 而不是 ×3 探索），而且只是一个不到 1 KB 的 KV 值，
    // 冷启动读它比等 `px:pool` 那个几十 KB 的大值或等探测便宜得多。
    for (const ip of await hotLoad(env)) {
      const k = ip + ":443";
      if (!NODE_MEMORY.alive.has(k)) NODE_MEMORY.alive.set(k, { h: ip, p: 443, cc: "", ms: SC.P_TCP });
    }
    new AliveBoard().seedCold();
  }
  return NODE_MEMORY.alive.size;
}

/** 热清单最多存几条：比一轮探测（6 条）多一点，留出「上一轮探到、这轮没轮到」的余量 */
const HOT_MAX = 8;
/** 热清单最多信多久：超过 6 小时的中继可能已经下线，宁可回落到种子名单 */
const HOT_TTL_MS = 6 * 3600_000;

/**
 * 功能：从 KV 读「已验证 v4 中继」热清单。
 *
 * 读不到、格式不对、或整体过期都返回空数组 —— 这不是「失败」而是「没有热清单」，
 * 调用方接着走原有的种子名单逻辑即可（冷启动本来就有兜底）。
 * @param env Worker 环境
 * @returns {Promise<string[]>} 中继 IP 列表（最近的在前）
 */
export async function hotLoad(env: Env): Promise<string[]> {
  const v = (await kvGet<{ at?: number; ips?: unknown }>(env, HOT_KEY)) as { at?: number; ips?: unknown } | null;
  if (!v || !Array.isArray(v.ips)) return [];
  if (Date.now() - Number(v.at || 0) > HOT_TTL_MS) return [];
  return v.ips.filter((x) => typeof x === "string" && x.includes(".")).slice(0, HOT_MAX) as string[];
}

/**
 * 功能：把「已验证 v4 中继」写进 KV 热清单（cron 每轮一次）。
 *
 * 为什么是 KV 而不是 DO 事实表：这是一个可以被任意 isolate 直接使用的**客观事实**
 * （这条中继的出口是 v4），没有统计成分；而且 cron 每 30 分钟才写一次，
 * 免费计划每天 1000 次 KV 写完全够用（48 次/天）。
 * 空表不写：宁可留上一份，也不要拿空清单覆盖掉还能用的旧值。
 * @param env Worker 环境
 * @returns {Promise<number>} 写进去的条数（0 = 没有可写的事实）
 */
export async function hotSave(env: Env): Promise<number> {
  const ips = EG.v4List().slice(0, HOT_MAX);
  if (!ips.length) return 0;
  // 写失败让异常冒到调用方（cron 记 `hotSaveFail` + 日志）：这里吞掉就会变成
  // 「热清单一直没更新」而外面看不出来 —— 7.479/7.504 都栽在同一类「失败静默」上。
  await kvSet(env, HOT_KEY, { at: Date.now(), ips });
  return ips.length;
}

/**
 * 功能：把「一条真的传过数据的中继」补进 KV 热清单。
 *
 * 为什么需要它：`hotSave` 只认 `EG.v4List()`，而族事实要探活成功才有；线上只要本机链路
 * 慢到探活整轮超时（8.559 那段实测 alive 0 / eg4 0 / 面板 1600 行全 `probed:0`），热清单
 * 就一直是空的，冷启动直接进入「盲选」——挑到死中继就是几 MB 后的 `empty close`。
 * 而「这条中继刚才真的把 ≥64 KB 数据送到了客户端」本身就是最硬的可用证据，不该被浪费。
 * @param env Worker 环境
 * @param ip 中继地址（不带端口）
 * @returns {Promise<boolean>} 是否已在清单里（含本来就在）
 */
export async function hotNote(env: Env, ip: string): Promise<boolean> {
  const host = String(ip || "").trim();
  if (!host) return false;
  // 读失败就当空清单：这一条证据还是要写下去，否则下次冷启动依旧没有候选
  const old = await hotLoad(env).catch(() => [] as string[]);
  if (old.includes(host)) {
    // 命中也要刷新 `at`：这条中继刚又被 ≥64 KB 真实流量证明了一次。
    // 不续期的话 HOT_TTL_MS 到期会把仍在服役的中继从冷启动候选里剔掉。
    await kvSet(env, HOT_KEY, { at: Date.now(), ips: old });
    return true;
  }
  // 新证据放最前面：`hotLoad` 只取前 `HOT_MAX` 条，最近的才最可能还活着
  const ips = [host, ...old].slice(0, HOT_MAX);
  await kvSet(env, HOT_KEY, { at: Date.now(), ips });
  return true;
}

/**
 * 功能：取轮换模块的对外快照。冷启动只继承「本机房」的信誉（名单只有名字）。
 * @param env Worker 环境
 * @returns 当前游标、存活条目与面板状态
 */
export async function pxGet(env: Env) {
  await ensureAlive(env);
  for (const m of MODES) {
    if (!SELECTION_MEMORY.current[m]) {
      const c = CANDS.list(m);
      if (c.length) SELECTION_MEMORY.current[m] = c[0].k;
    }
  }
  return {
    cur: SELECTION_MEMORY.current.tput || SELECTION_MEMORY.current.lat || "",
    curs: { ...SELECTION_MEMORY.current },
    alive: [...NODE_MEMORY.alive.values()],
    state: {
      gen: POOL_MEMORY.generation || SEED_STORE.document.poolGen || 0,
      poolKey: POOL_MEMORY.generation || SEED_STORE.document.poolGen ? "px:pool:" + (POOL_MEMORY.generation || SEED_STORE.document.poolGen) : "",
      poolN: POOL_MEMORY.rows.length || SEED_STORE.document.poolN || 0,
      builtAt: POOL_MEMORY.builtAt,
      idx: POOL_MEMORY.cursor,
      probes: POOL_MEMORY.probes,
      hits: POOL_MEMORY.hits,
      colo: ISOLATE.colo || "??",
      funnel: { ...TRAFFIC_MEMORY.funnel },
      curs: { ...SELECTION_MEMORY.current },
      // 这里不再预先遍历整张 nstat 生成面板明细：nstat 会随扫描变长（实测 2000+），
      // 而每次订阅/面板请求都会走 pxGet —— 2000 条 × 2 次 costOf 纯属白烧 CPU。
      // 需要明细的地方用 nsOf(keys) 按需生成（只算真正要展示的那几个节点）。
    },
  };
}

/**
 * 功能：对外：本机房的存活节点列表（冷启动会先载入名单与游标）。
 * @param env Worker 环境
 * @returns 存活条目数组
 */
export async function aliveList(env: Env): Promise<NodeEntry[]> {
  await pxGet(env);
  return new AliveBoard().list();
}
