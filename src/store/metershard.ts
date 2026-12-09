import { seal, unseal } from "./index";
import { cnt } from "../core/counter";

/**
 * 单个 DO 存储值的字节预算。平台硬上限是 128 KiB（131072），这里留 8 KiB 余量。
 *
 * 为什么必须有这个预算（v7.218）：`seal()` 是 AES-GCM + base64，密文串比明文 JSON 大约
 * 4/3；七张事实表按各自上限填满时明文 JSON 就有 193.6 KB，封出来 258.2 KB —— 而 `put`
 * 的单值上限是 131072 字节。超限时 `put` 抛错 ⇒ `/add` 回滚并 5xx ⇒ `pendFlush` 永远重试，
 * 用量、配额、事实证据一起停摆，且**表越满越修不好**（自锁）。
 */
export const VALUE_MAX = 120000;

/**
 * 事实表的三个分片键。热状态（用量 / 日计数 / 节点快照 / 错误环 / 连接环）永远在 `a`，
 * 七张事实表装不进一个值时拆成三片；装得下时仍旧单键（见 `saveState()`），不多花行写入。
 */
export const SHARD_KEYS = ["f1", "f2", "f3"] as const;

/**
 * 七张跨 isolate 事实表的行形状（单一真源）。
 *
 * 为什么抽出来：这张形状原先在 `factout.ts` / `meteradd.ts` / `meter-state.ts` / 这里
 * 各抄一遍。行类型是线协议的一部分（`s/t`、`f/at`、`q/n/top` 一个都不能改），
 * 一处改了别处没跟，tsc 不会报 —— 它们在结构上是各自独立的 interface。
 * 现在由这里统一声明，另外三处 `extends` / `implements` / 索引取型，改一次全仓跟着变。
 */
export interface FactTables {
  /** 判定表：`站点|通道` → 到期时间（裸数字）或 `{ s: 状态, t: 到期 }` */
  vt: Record<string, number | { s: number; t: number }>;
  /** 中继存活度：ip → 好/坏/死计数 + 最后观测时间 */
  hl: Record<string, { o: number; b: number; d: number; t?: number }>;
  /** 出口族：ip → `{ f: 4|6, at, pt?, p?, x?, q?, xp?, cc? }`（探测明细与族同存一行，见 `EgRow`） */
  eg: Record<string, { f: number; at: number; pt?: number; p?: number; x?: string; q?: number; xp?: number; cc?: string }>;
  /** 站点×中继成功率：`站点|ip` → `{ q, n, at, top? }` */
  ps: Record<string, { q: number; n: number; at: number; top?: number }>;
  /** 连不上：ip → `{ n, at }` */
  dead: Record<string, { n: number; at: number }>;
  /** 单 IP 封锁：`站点|ip` → `{ n, at }` */
  blk2: Record<string, { n: number; at: number }>;
  /** 站点 DNS：站点 → `{ v, at }` */
  dns: Record<string, { v: number; at: number }>;
}

/** 从 storage 解出来的账本形状（老布局把全部字段塞在 `a` 里，新布局按体积拆片） */
export interface MeterStore extends Partial<FactTables> {
  /** 事实表代号：分片与 `a` 必须同号才认（见 saveState() 的注释） */
  fs?: number;
  c?: UsageMeter;
  g?: CounterDoc;
  s?: Record<string, NodeSnap>;
  e?: ErrItem[];
  cl?: ClRec[];
}

/**
 * 估算一个值落进 storage 后的字节数（加密后）。
 *
 * 为什么要估而不是量：`put` 一旦超限就抛错，而抛错时内存已经改过 —— 只能提前算。
 * `seal()` 的开销是「明文 JSON × 4/3 + 固定头」，没有 kek 时按明文长度算（测试与本地桩）。
 * @param {Env | null} env 绑定环境（取 `kek` 判断是否加密）
 * @param {unknown} obj 待封对象
 * @returns {number} 预计字节数
 */
export function estSize(env: Env | null, obj: unknown): number {
  const text = JSON.stringify(obj) || "";
  if (!env || !env.kek) return text.length;
  return Math.ceil((text.length * 4) / 3) + 40;
}

/**
 * 把一个分片里的表按「最旧先丢」削到预算内（就地修改）。
 *
 * 为什么要这么做：`dns`/`blk2` 的条数上限（512/1024）是按行数定的，而主机名最长 253 字节 ——
 * 条数没超、字节却超了。这里按 `at`/`t` 升序（裸数字行按数值本身）每轮丢四分之一，直到装下；
 * 一行都丢不掉时立刻退出，避免死循环。
 * @param {Env | null} env 绑定环境
 * @param {Record<string, Record<string, unknown>>} bag 一个分片里的表集合
 * @returns {void}
 */
export function fitBag(env: Env | null, bag: Record<string, Record<string, unknown>>): void {
  let guard = 0;
  while (estSize(env, bag) > VALUE_MAX && guard < 24) {
    guard += 1;
    let dropped = 0;
    for (const name of Object.keys(bag)) {
      const tbl = bag[name];
      const keys = Object.keys(tbl);
      if (keys.length <= 1) continue;
      // 行可能是对象（`at`/`t`），也可能是老格式的裸数字（判定表只存到期时间）
      const atOf = (k: string): number => {
        const row = tbl[k];
        if (typeof row === "number") return row;
        const o = row as { at?: number; t?: number } | null;
        return Number((o && (o.at ?? o.t)) || 0) || 0;
      };
      keys.sort((a, b) => atOf(a) - atOf(b));
      const cut = Math.max(1, Math.floor(keys.length / 4));
      for (const k of keys.slice(0, cut)) {
        delete tbl[k];
        dropped += 1;
      }
    }
    if (!dropped) break;
  }
}

/** 一次写盘需要的最小接口：只要 `put`/`delete`，不依赖整个 `DurableObjectState` */
interface MiniStore {
  put: (k: string, v: unknown) => Promise<unknown>;
  delete: (k: string) => Promise<unknown>;
}

/**
 * 功能：把一份解不开的分片原文留到 `s_bak`（一次性，人工可抢救）。
 *
 * 为什么只留第一份：`s_bak` 是一个值，多次覆盖会把最早那份（最可能被人需要的那份）冲掉。
 * 为什么不进读路径：可疑数据只做取证，绝不参与恢复 —— 覆盖内存等于拿坏数据顶掉好数据。
 * @param {MiniStore} st DO storage
 * @param {unknown} raw 解不开的原文
 * @returns {Promise<void>}
 */
async function backUpShard(st: MiniStore & { get: (k: string) => Promise<unknown> }, raw: unknown): Promise<void> {
  const seen = await st.get("s_bak");
  if (seen) return;
  await st.put("s_bak", raw as never);
}

/**
 * 把账本写进 DO storage（装得下就单键，装不下按体积拆片）。
 *
 * 布局：热状态（`c/g/s/e/cl`）永远一个值 `a`；七张事实表装得下就并进 `a`，装不下才拆
 * `f1={vt,hl}` / `f2={eg,ps,dead}` / `f3={blk2,dns}`。退回单键时会删残片 —— 否则下次恢复
 * 会读到两份互相覆盖的旧表。
 * @param {Env | null} env 绑定环境
 * @param {MiniStore} st DO storage（只用到 `put`/`delete`）
 * @param {MeterStore} parts 当前全部账本字段
 * @returns {Promise<void>}
 */
export async function saveState(env: Env | null, st: MiniStore, parts: MeterStore): Promise<number> {
  const hot = { c: parts.c, g: parts.g, s: parts.s, e: parts.e, cl: parts.cl };
  const whole = { ...hot, vt: parts.vt, hl: parts.hl, eg: parts.eg, ps: parts.ps, dead: parts.dead, blk2: parts.blk2, dns: parts.dns };
  if (estSize(env, whole) <= VALUE_MAX) {
    // `fs: 0` = 事实就在这个值里（没有分片）。删残片失败时靠这个 0 把残留分片判成过期的
    await st.put("a", await seal(env as Env, { ...whole, fs: 0 }));
    for (const k of SHARD_KEYS) {
      try {
        await st.delete(k);
      } catch (e) {
        // `fs: 0` 已经让旧分片在恢复时判成残片，删不掉也不会被读回；若把异常往上抛，
        // /add 会回滚内存并让 pend 重发同一批增量，而 `a` 早已落盘 ⇒ 用量双计
        cnt("shardPruneFail");
      }
    }
    return 0;
  }
  // 削体积必须作用在**副本**上：`fitBag` 是就地删除，如果直接削活表，下面任一片 `put` 失败、
  // `save()` 抛错让调用方回滚内存时，被削掉的那些行在内存里也不存在了 —— 回滚只能还原
  // 「刚加的增量」，还原不了「被削掉的旧证据」，于是封锁判定会静默退回「未判定」。
  const f1: Record<string, Record<string, unknown>> = { vt: { ...(parts.vt as unknown as Record<string, unknown>) }, hl: { ...(parts.hl as unknown as Record<string, unknown>) } };
  const f2: Record<string, Record<string, unknown>> = {
    eg: { ...(parts.eg as unknown as Record<string, unknown>) },
    ps: { ...(parts.ps as unknown as Record<string, unknown>) },
    dead: { ...(parts.dead as unknown as Record<string, unknown>) },
  };
  const f3: Record<string, Record<string, unknown>> = {
    blk2: { ...(parts.blk2 as unknown as Record<string, unknown>) },
    dns: { ...(parts.dns as unknown as Record<string, unknown>) },
  };
  fitBag(env, f1);
  fitBag(env, f2);
  fitBag(env, f3);
  // 每片与 `a` 必须同号：删残片失败、或写完 `a` 就被杀，靠代号把上一轮的分片判成过期
  const fs = Date.now();
  // 顺序：先分片、后 `a`。`a` 里的 `fs` 就是这次写入的提交记录 —— `readShards()` 只认
  // 代号等于 `a.fs` 的分片，所以「写完分片但还没写 `a`」被杀时，恢复看到的仍是上一份
  // 热状态（用量没变），不会出现「用量已经加上了、事实却丢了」。7.475 之前反着写：
  // `a` 先落盘，后面任一片失败，`save()` 抛错让调用方回滚内存 —— 但 `a` 已经在磁盘上
  // 加了用量，`pendFlush` 重发同一批就把用量算两遍。
  await st.put("f1", await seal(env as Env, { fs, ...f1 }));
  await st.put("f2", await seal(env as Env, { fs, ...f2 }));
  await st.put("f3", await seal(env as Env, { fs, ...f3 }));
  await st.put("a", await seal(env as Env, { ...hot, fs }));
  // 三片与 `a` 全部落盘之后，才把活表削到与磁盘一致：内存与存储不能各说一套，
  // 否则下一秒 `delta()` 会把已经不在磁盘上的行当成新证据再发一遍。
  pruneLike(parts.vt as unknown as Record<string, unknown>, f1.vt);
  pruneLike(parts.hl as unknown as Record<string, unknown>, f1.hl);
  pruneLike(parts.eg as unknown as Record<string, unknown>, f2.eg);
  pruneLike(parts.ps as unknown as Record<string, unknown>, f2.ps);
  pruneLike(parts.dead as unknown as Record<string, unknown>, f2.dead);
  pruneLike(parts.blk2 as unknown as Record<string, unknown>, f3.blk2);
  pruneLike(parts.dns as unknown as Record<string, unknown>, f3.dns);
  return fs;
}

/**
 * 把活表削成与刚写进磁盘的那份一致（删掉磁盘上没有的键）。
 *
 * 只删不加：磁盘上是这份表的子集，所以这里不需要（也不能）写回任何值 ——
 * 写回会让活表里那些「刚被别的路径改过」的字段被旧副本盖掉。
 * @param {Record<string, unknown>} live 内存里的活表
 * @param {Record<string, unknown>} saved 刚写进磁盘的副本
 * @returns {void}
 */
function pruneLike(live: Record<string, unknown>, saved: Record<string, unknown>): void {
  for (const key of Object.keys(live)) {
    if (!(key in saved)) delete live[key];
  }
}

/**
 * 读出分片里的事实表（只在 `saveState()` 曾因体积拆过片时存在）。
 *
 * 为什么要单独一个函数：`blockConcurrencyWhile` 里的恢复有两条路径（新布局 `a`、老布局
 * `c/e/s/g`），分片对两条都适用，塞在任一条里都会让另一条漏读 —— 表现为「重启后事实全空」。
 * @param {Env | null} env 绑定环境
 * @param {MiniStore & { get: (k: string) => Promise<unknown> }} st DO storage
 * @returns {Promise<MeterStore>} 只含实际读到的表，缺的字段保持 `undefined`
 */
export async function readShards(
  env: Env | null,
  st: MiniStore & { get: (k: string) => Promise<unknown> },
  want: number,
): Promise<MeterStore> {
  const out: MeterStore = {};
  // `want < 0` = `a` 整个键都不见了（不是「事实在 a 里」）。这种情况只可能由「先写分片、
  // 后写 a」的最后一步失败造成：`a` 没了，分片还在，而 `want = 0` 会把它们全判成残留、
  // 下一次 `save()` 走单键分支时再删掉 —— 七张事实表就这么静默清零。这里改成按分片里
  // 出现最多的代号自救（同一个代号写三片，最后一轮写入的代号票数最多）。
  if (want < 0) {
    const held: Array<{ o: MeterStore; fs: number }> = [];
    for (const key of SHARD_KEYS) {
      const raw = await st.get(key);
      if (!raw) continue;
      const o = await unseal<MeterStore>(env as Env, raw as never);
      if (!o || typeof o !== "object") continue;
      held.push({ o, fs: Number(o.fs) || 0 });
    }
    if (!held.length) return out;
    const votes = new Map<number, number>();
    for (const h of held) votes.set(h.fs, (votes.get(h.fs) || 0) + 1);
    let best = 0;
    let bestN = -1;
    for (const [fs, n] of votes) {
      if (n > bestN || (n === bestN && fs > best)) {
        best = fs;
        bestN = n;
      }
    }
    cnt("shardOrphan");
    for (const h of held) {
      if (h.fs !== best) continue;
      adoptShard(out, h.o);
    }
    return out;
  }
  // `want` 是 `a` 里的代号：0（或缺失）说明事实已经在 `a` 里，任何分片都是上一轮的残留
  if (!want) return out;
  // 恢复失败必须留证据（7.228）：以前三种情况都只是 `continue`，于是「七张事实表全空」
  // 与「本来就没有事实」在外部完全一样 —— 下一次 `save()` 还会把空表写回去。
  // 这里只计数 + 把第一份坏分片的原文留到 `s_bak`（一次性、不进任何读路径），
  // 不改变恢复结果：宁可少用旧证据，也不拿可疑的分片覆盖内存。
  for (const key of SHARD_KEYS) {
    const raw = await st.get(key);
    if (!raw) {
      cnt("shardBad");
      continue;
    }
    const o = await unseal<MeterStore>(env as Env, raw as never);
    if (!o || typeof o !== "object") {
      cnt("shardBad");
      await backUpShard(st, raw);
      continue;
    }
    // 代号不同的分片是「删残片失败」留下的：用它覆盖 `a` 会让旧事实复活、新事实被顶掉
    if (Number(o.fs) !== want) {
      cnt("shardBad");
      continue;
    }
    adoptShard(out, o);
  }
  return out;

}

/**
 * 把一份解出来的分片里的七张表并进结果（只填有的字段）。
 *
 * 为什么单独一个函数：正常路径与「`a` 丢失」的自救路径必须用同一套字段映射，
 * 两处各写一遍就有第二次漏字段的机会（历史上漏过 `dns`）。
 * @param {MeterStore} out 结果
 * @param {MeterStore} o 分片原文
 * @returns {void}
 */
function adoptShard(out: MeterStore, o: MeterStore): void {
  if (o.vt) out.vt = o.vt;
  if (o.hl) out.hl = o.hl;
  if (o.eg) out.eg = o.eg;
  if (o.ps) out.ps = o.ps;
  if (o.dead) out.dead = o.dead;
  if (o.blk2) out.blk2 = o.blk2;
  if (o.dns) out.dns = o.dns;
}
