// 公共 SOCKS5 出口池：抓公共列表 → 验证「能不能到非 CF 站」→ 数据面把失败连接的流量从它兜出去。
// 从 `./selector.ts` 拆出来只是因为那个文件撞了 560 行上限，两块逻辑本来就互不相干
// （一个是 CF 中继选路，一个是通用出口）。

import { BoundedMap } from "../core/table";
import { logErr } from "../nodes/metrics";
import { closeQuietly, timeoutSignal } from "../core/util";
import { checkTarget } from "../core/net";
import { BudgetedIO, socks5Open } from "../core/budgeted-io";
import { isBudgetExhausted } from "../core/budget-ledger";
import { cnt } from "../core/counter";
import { kvGet, kvPut } from "../store/kv";

/**
 * 公共 SOCKS5 池的来源：都是 `ip:port` 纯文本，当日更新。
 *
 * 入选标准只有一条：**实测「SOCKS5 握手 + CONNECT 到非 CF 站」成功率**（7.568 用
 * `.tmp-sim/sockscan.mjs` 在本机直连网络、每个源随机抽 25–80 条测得）。行数是负指标：
 * `hookzof`/`proxifly` 那份 6477 行的大表实测 2.5% 存活，`MuRongPIG` 10 万行且仓库已
 * 冻结 16 个月 —— 抓它们只是白烧子请求与解析 CPU。
 *
 * 为什么必须多源：单源成功率 20–45%，而一轮 `verify` 只有 12 个名额（`SOCKS_VERIFY_MAX`），
 * 源太少池子永远是空的。每多一个源只花一次子请求（`plan.sub` 27–48 够用）。
 */
export const SOCKS_SOURCES = [
  // 45%（36/80）：纯 ip:port，444 行，当日推送，jsDelivr 是 CF 自有 CDN，Worker 取它最省
  "https://cdn.jsdelivr.net/gh/hproxy-com/free-proxy-list@main/socks5.txt",
  // 35%（28/80）
  "https://cdn.jsdelivr.net/gh/iplocate/free-proxy-list@main/protocols/socks5.txt",
  // 30%（9/30）：与上两份重合度最低，新料最多
  "https://cdn.jsdelivr.net/gh/officialputuid/KangProxy@main/socks5/socks5.txt",
  // 23%（7/30）：唯一非 GitHub 的源（自建站），前三个集体挂掉时它是活路
  "https://proxy-scraper.de/socks5.txt",
  // 下面四条是老牌源，保留作兜底：实测成功率低于上面四个，但运维历史长、不容易整站消失
  "https://raw.githubusercontent.com/proxy-free/free-proxy-list/main/socks5.txt",
  "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt",
  "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt",
  "https://raw.githubusercontent.com/r00tee/Proxy-List/main/Socks5.txt",
];

/** 池子硬上限：公共代理可用率只有十几个百分点，收太多只是把验证名额摊薄 */
export const SOCKS_MAX = 400;

/** 一次刷新最多验证几条：每条都是一次真实 `connect()`，要把免费计划的 6 个并发名额留给数据面 */
export const SOCKS_VERIFY_MAX = 12;

/** 验证失败后的冷却时间：失败过的代理不要每轮都重试 */
export const SOCKS_COOL_MS = 30 * 60e3;

/** 条目寿命：公共代理存活时间以小时计，过期就当从没见过 */
export const SOCKS_TTL_MS = 45 * 60e3;

/** 连不上几次以后进入冷却 */
const SOCKS_MAX_FAIL = 3;

/** 共享清单的 KV 键：只存「地址 + 端口」，不存延迟/成功率（那些是 per-isolate 统计） */
export const SOCKS_KV_KEY = "s5:pool";

/** 共享清单的寿命（秒）：公共代理按小时存活，6 小时前的地址基本都死了 */
export const SOCKS_KV_TTL_S = 6 * 3600;

/** 按需刷新的最短间隔：抓一轮要 8 个子请求，不能每条失败连接都触发一次 */
export const SOCKS_REFILL_MS = 10 * 60e3;


/**
 * 验证时连的目标：一个**非 CF 托管**的明文 HTTP 站。
 *
 * 7.567 之前这里钉的是 `1.1.1.1:443` —— 那是 Cloudflare 自己的 IP，只能证明
 * 「代理肯回一个 CONNECT 成功」，证明不了它能到任意站点（很多公共代理只放行白名单、
 * 或者干脆 accept 之后立刻关）。用户报的「大部分非 CF 站不可通」正是被这条假证据盖住的。
 * 改成 80 端口的 example.com：明文 HTTP 不需要 TLS 握手（DO CPU 只有几十毫秒），
 * 读到状态行就同时证明了「代理活着」+「能到非 CF 站点」两件事。
 */
const VERIFY_TARGET = { host: "www.example.com", port: 80 };

/** 验证用的最小请求：只写到能让对方回状态行的程度 */
const VERIFY_GET = new TextEncoder().encode(
  "GET / HTTP/1.1\r\nHost: www.example.com\r\nUser-Agent: curl/8\r\nAccept: */*\r\nConnection: close\r\n\r\n",
);

/** 读到状态行的上限：超过就判这条代理是「CONNECT 成功但不转发」的黑洞 */
const VERIFY_READ_MS = 5000;

/**
 * 功能：往一条已 CONNECT 成功的代理 socket 上写最小 GET，并读回首行状态行。
 *
 * 为什么必须双向：只把字节写进去只能证明「代理收下了」，读到 `HTTP/1.` 才证明它真的
 * 把目标站的响应当成数据转回来了 —— 公共代理里最常见的就是 accept 之后立刻 close。
 * @param sock 已完成 SOCKS5 握手、连着 example.com:80 的 socket
 * @returns {Promise<string>} 状态行（超时 / 空响应 / 异常一律返回空串，由调用方判失败）
 */
async function readStatusLine(sock: Awaited<ReturnType<typeof socks5Open>>): Promise<string> {
  try {
    const w = sock.writable.getWriter();
    await w.write(VERIFY_GET);
    w.releaseLock();
  } catch {
    return "";
  }
  const reader = sock.readable.getReader();
  try {
    // 读与超时赛跑：没有上限的话一条黑洞代理能把整轮验证拖到客户端超时
    const got = await Promise.race([
      reader.read(),
      new Promise<null>((r) => setTimeout(() => r(null), VERIFY_READ_MS)),
    ]);
    if (!got || got.done) return "";
    const text = new TextDecoder().decode(got.value as Uint8Array);
    return text.split("\r\n")[0] || "";
  } catch {
    return "";
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* 已经释放过（读结束） */
    }
  }
}

/** 一条公共代理 */
export interface SocksRow {
  /** 主机（IPv4 字面量） */
  h: string;
  /** 端口 */
  port: number;
  /** 来源 URL */
  src: string;
  /** 入库时间 */
  at: number;
  /** 最近一次验证成功的时间（0 表示从未验证成功） */
  okAt: number;
  /** 最近一次验证的握手耗时（毫秒，0 表示没有成功记录） */
  rttMs: number;
  /** 连续失败次数 */
  fails: number;
  /**
   * 是否实测能到非 CF 站点（`verify` 读到 HTTP 状态行才置 true）。
   *
   * 为什么单独存一列：CF 中继只肯转发 CF 托管站点，所以「能不能到非 CF 站」是这张表里
   * 唯一决定它有没有用的属性 —— 只记 okAt 会把「accept 后立刻关」的假代理当成可用出口。
   */
  nonCf: boolean;
}

/**
 * 功能：公共 SOCKS5 代理池 —— 抓列表、实测握手、给面板与手动钉住提供可用出口。
 *
 * 为什么独立于 `POOL_MEMORY.rows`：那是 CF 网络里的 proxyip 中继，只肯转发 CF 托管站点；
 * 这里是通用出口（能到任意站点），拨号要先做 SOCKS5 握手，两者不能混在一张表里。
 * 状态放 isolate 内存：这些是「这台机器此刻的实测结果」，按硬约束不写 KV/seed。
 *
 * **本池是「非 CF 目标的最后一条腿」**（7.568 起）：`?s5=<ip:port>` 仍可手动钉住一个出口
 * （`SOCKS.markFail` 记一次失败、`socks5Open` 直连那条代理），同时非 CF 目标直连空关闭后，
 * `Attacher.trySocks` 会用 `best()` 从这里自动挑一条 —— 因为 CF 中继结构上只能转发 CF 托管
 * 站点，非 CF 站被拒之后没有第二条路。CF 托管站点的链路完全不变（不走这张表）。
 */
export class SocksPool {
  /** 已验证可用的公共 SOCKS5 代理（key = host:port） */
  private readonly rows = new BoundedMap<string, SocksRow>({
    max: SOCKS_MAX,
    ttlMs: SOCKS_TTL_MS,
    timeOf: (r) => r.at,
  });

  /** 最近一次抓取的时间与各源行数（面板展示用） */
  private lastAt = 0;
  /** 每个来源最近一次被取用的时刻（来源轮转用） */
  private lastSrc: Record<string, number> = Object.create(null);
  /** 验证游标：每次从上一轮的下一格开始挑，避免永远是插入序前几条被验、后面的永不见天日 */
  private verifyAt = 0;
  /** 最近一次按需刷新的时刻（0 = 还没试过）：冷却用它压住「每条失败连接都去抓列表」 */
  private ensureAt = 0;

  /**
   * 功能：抓全部来源并合并去重（不做验证，验证是 `verify` 的事）。
   * @param env 环境变量（当前不读配置，留作后续自定义源）
   * @param budget 额度对象（每源一次子请求，必须取号；缺省不限额，供单测与离线脚本）
   * @returns {Promise<number>} 本次池子里的条目数
   */
  async refill(env: Env, budget: BudgetedIO = BudgetedIO.unlimited()): Promise<number> {
    void env;
    const seen = new Map<string, SocksRow>();
    const now = Date.now();
    const stat: Record<string, number> = Object.create(null);
    // 7.510：整表替换只在「至少一个源真的读成了」时发生。以前只要循环跑完就 `clear()` +
    // 覆盖：额度在第三个源耗尽时，`seen` 只剩前两个源的部分行，面板一刷新就把上一轮验证过的
    // 池子换成半张残表，而 `lastSrc` 里还看不出是「额度用完了」—— 与 7.503/7.508 同一族。
    let okSrc = 0;
    for (const src of SOCKS_SOURCES) {
      let n = 0;
      try {
        const r = await budget.fetch(src, { signal: timeoutSignal(10000) });
        if (!r.ok) {
          stat[src] = -r.status;
          continue;
        }
        okSrc += 1;
        // 有的列表能到几万行：只读前 2MB，够用了，也防异常响应把 CPU 打满
        const txt = (await r.text()).slice(0, 2 * 1024 * 1024);
        for (const line of txt.split("\n")) {
          const m = /(\d{1,3}(?:\.\d{1,3}){3})[:\s](\d{1,5})/.exec(line);
          if (!m) continue;
          const port = Number(m[2]);
          if (!(port >= 1 && port <= 65535)) continue;
          // 内网/保留地址直接丢：这类条目在公共列表里很常见，连上去只会白烧一个 connect 名额
          if (checkTarget(m[1], port)) continue;
          const key = m[1] + ":" + port;
          if (seen.has(key)) continue;
          // 没验证过的先记 okAt=0：面板据此显示「未验证」，也不许被选作出口
          seen.set(key, { h: m[1], port, src, at: now, okAt: 0, rttMs: 0, fails: 0, nonCf: false });
          n += 1;
          if (seen.size >= SOCKS_MAX) break;
        }
      } catch (e) {
        // 额度耗尽不是「这个源坏了」：它是「这次刷新没配额了」。继续跑只会让后面每个源都
        // 抛同样一个错，而且会把残表覆盖到线上池子上 —— 直接保留旧表退出。
        if (isBudgetExhausted(e)) {
          cnt("s5Budget");
          return this.rows.size;
        }
        stat[src] = -1;
        continue;
      }
      stat[src] = n;
      if (seen.size >= SOCKS_MAX) break;
    }
    // 一个源都没读成（网络全挂 / 全 404）：保留旧表，别把「读不到」清成「池子是空的」
    if (!okSrc) {
      cnt("s5RefillSkipped");
      return this.rows.size;
    }
    // 按 key 合并而不是整表替换：新列表里还在的代理必须继承验证结论（okAt/rttMs/fails），
    // 否则每轮刷新都把「哪些代理真的能握手」清零，面板永远显示 0 条可用、verify 每轮白验一遍。
    // 已经不出现的 key 照旧丢弃 —— 它们的验证结论对下一轮没有意义。
    const prev = new Map(this.rows);
    this.rows.clear();
    for (const [k, v] of seen) {
      const old = prev.get(k);
      this.rows.set(k, old ? { ...v, okAt: old.okAt, rttMs: old.rttMs, fails: old.fails, nonCf: old.nonCf } : v);
    }
    this.lastAt = now;
    this.lastSrc = stat;
    cnt("s5Refill", seen.size);
    logErr("socks refilled: " + seen.size, "");
    return seen.size;
  }

  /**
   * 功能：按需把池子填起来（数据面唯一的抓取入口）。
   *
   * 为什么需要它：`refill` 原本只有面板 `?refill=1` 会调，生产路径上一次都没有 ⇒
   * `best()` 恒为 null、通用出口形同不存在（7.569 之前线上 `s5Refill` 恒为 0）。
   * 两个冷却：池子里还有条目且没过 `SOCKS_REFILL_MS` 就不抓（一轮要 8 个子请求）；
   * 上一次抓取一个源都没读成时，同样等一个间隔再试，别把坏网络当成「池子空了」。
   * @param env 环境变量
   * @param budget 额度对象（每个源一次子请求）
   * @returns {Promise<number>} 动作之后池子里的条目数
   */
  async ensure(env: Env, budget: BudgetedIO = BudgetedIO.unlimited()): Promise<number> {
    const now = Date.now();
    if (this.rows.size) return this.rows.size;
    if (this.ensureAt && now - this.ensureAt < SOCKS_REFILL_MS) return this.rows.size;
    this.ensureAt = now;
    // 先读共享清单：任何 isolate 抓到的地址都写回 KV（`s5:pool`），冷 isolate 一次读就有候选。
    // 线上实测过「只用 per-isolate 的 waitUntil 预热」：每个 WS 连接基本落在自己的 isolate 上，
    // 预热抓完的那张表再也没有第二个请求来用它 ⇒ `socks5` 日志一行都没有（7.569 → 7.570）。
    const shared = await kvGet<{ rows?: Array<[string, number]> }>(env, SOCKS_KV_KEY);
    if (shared && Array.isArray(shared.rows) && shared.rows.length) {
      for (const pair of shared.rows.slice(0, SOCKS_MAX)) {
        const h = String(pair?.[0] || "");
        const port = Number(pair?.[1] || 0);
        if (!h || !(port >= 1 && port <= 65535)) continue;
        // `okAt: 0` = 本 isolate 还没验过：能不能用由这条连接自己试出来（`candidate`）
        this.rows.set(h + ":" + port, { h, port, src: "kv", at: now, okAt: 0, rttMs: 0, fails: 0, nonCf: false });
      }
      if (this.rows.size) {
        this.lastAt = now;
        cnt("s5KvHit", this.rows.size);
        return this.rows.size;
      }
    }
    const n = await this.refill(env, budget);
    // 抓到了就写回共享清单（`ensureAt` 冷却保证一个 isolate 十分钟最多写一次）
    if (n) await this.persist(env, now);
    return n;
  }

  /**
   * 功能：把当前池子的地址表写进 KV 共享清单（`s5:pool`），供别的 isolate 一次读就用。
   *
   * 只写 `[h, port]`：延迟、成功率、`nonCf` 全是 per-isolate 的事实，不跨 isolate 共享
   * （AGENTS 规则 1）。手动抓取（面板 `op=socks&refill=1`）也走这一条写路径，
   * 否则「面板抓过一次」对生产路径毫无帮助 —— 7.569 线上就是这样白抓了 400 条。
   * @param env 环境变量（取 KV 绑定）
   * @param now 写入时刻（缺省当前时间，便于单测固定时钟）
   * @returns {Promise<void>} 写完或记一笔失败计数
   */
  async persist(env: Env, now = Date.now()): Promise<void> {
    if (!this.rows.size) return;
    const rows = [...this.rows.values()].map((r): [string, number] => [r.h, r.port]);
    await kvPut(env.STATS, SOCKS_KV_KEY, JSON.stringify({ at: now, rows }), {
      expirationTtl: SOCKS_KV_TTL_S,
    }).catch(() => cnt("s5KvFail"));
  }

  /**
   * 功能：从池子里挑最多 n 条「没验证过或该重验」的候选，实测能不能到**非 CF 站点**。
   *
   * 判据是两段：① SOCKS5 握手 + CONNECT 到 example.com:80 成功；② 真的读到 `HTTP/1.` 状态行。
   * 只要 ① 不要 ② 等于把「accept 后立刻 close」的假代理记成可用 —— 这正是 7.567 之前
   * 拿 1.1.1.1 当靶子留下的坑：面板上「验证成功 N 条」与真实可用率从来对不上。
   * @param gate 额度闸门（每条都占一次 `connect()`）
   * @param n 本次最多验证几条
   * @returns {Promise<{ ok: number; bad: number }>} 成功（能到非 CF）与失败的条数
   */
  async verify(gate: BudgetedIO, n = SOCKS_VERIFY_MAX): Promise<{ ok: number; bad: number }> {
    const now = Date.now();
    const all = [...this.rows.values()];
    // 从游标处环形切：以前总是从插入序第一条开始筛，前 12 条之外的代理永远轮不到验证，
    // 而列表每轮都在变，等于永远只验同一小撮。
    const start = all.length ? this.verifyAt % all.length : 0;
    const ring = [...all.slice(start), ...all.slice(0, start)];
    const cand: SocksRow[] = [];
    for (const r of ring) {
      // 冷却中的跳过：连续失败过的代理这一轮别再花名额
      if (r.fails >= SOCKS_MAX_FAIL && now - r.at < SOCKS_COOL_MS) continue;
      if (r.okAt > 0 && now - r.okAt < SOCKS_COOL_MS) continue; // 刚验过的不用重验
      cand.push(r);
      if (cand.length >= n) break;
    }
    // 游标推进「本轮看过多少格」，而不是「验证成功几条」：全是冷却中也要往前走，
    // 否则池子里一旦出现一批持续失败的条目，游标会卡在同一格上。
    if (all.length) this.verifyAt = (start + Math.min(cand.length + 1, all.length)) % all.length;
    let ok = 0;
    let bad = 0;
    for (const r of cand) {
      const t0 = Date.now();
      let sock: Awaited<ReturnType<typeof socks5Open>> | null = null;
      try {
        // 目标用域名：能解析 example.com 本身就是「通用出口」的一部分证据
        sock = await socks5Open(gate, { host: r.h, port: r.port }, VERIFY_TARGET);
        // 握手成功还不够：必须让对端真的把 example.com 的响应当成字节吐回来
        const line = await readStatusLine(sock);
        if (!/^HTTP\/1\.[01]/.test(line)) throw new Error("no http line");
        r.okAt = Date.now();
        r.rttMs = r.okAt - t0;
        r.fails = 0;
        r.nonCf = true;
        ok += 1;
      } catch {
        // 两种失败（连不上 / 连上了但不转发）对数据面是同一件事：不能当出口。
        // 所以共用一套计数器，靠 fails 推进冷却，不额外区分「假阳性」这种内部细节。
        r.fails += 1;
        r.nonCf = false;
        bad += 1;
      } finally {
        // 握手失败的 socket 也必须显式关：免费计划全局只有 6 个并发 connect 名额
        if (sock) closeQuietly(sock);
      }
    }
    cnt("s5Ok", ok);
    cnt("s5Bad", bad);
    return { ok, bad };
  }

  /**
   * 功能：给数据面挑一条「已验证能到非 CF 站点」的代理（按握手耗时最短）。
   *
   * 为什么必须有这个入口：CF 中继结构上只能转发 CF 托管站点，非 CF 目标直连被拒之后
   * 就没有第二条路了；公共 SOCKS5 是唯一通用出口，所以它需要一个「谁最可能通」的答案。
   * @returns {SocksRow | null} 最佳代理；池子里没有实测过非 CF 可达的条目时返回 null
   */
  best(): SocksRow | null {
    const now = Date.now();
    let pick: SocksRow | null = null;
    for (const r of this.rows.values()) {
      // okAt 过期（超过 TTL）的条目等于从没见过：公共代理存活时间以小时计
      if (!r.nonCf || r.okAt <= 0 || now - r.okAt > SOCKS_TTL_MS) continue;
      if (r.fails >= SOCKS_MAX_FAIL) continue;
      if (!pick || r.rttMs < pick.rttMs) pick = r;
    }
    return pick;
  }

  /**
   * 功能：面板/JSON 用的快照（不含内部 Map 结构）。
   * @returns {object} 池子规模、可用条数、能到非 CF 站的条数、最近抓取时间、每源行数、条目列表
   */
  snap(): { n: number; ok: number; nonCf: number; at: number; src: Record<string, number>; rows: SocksRow[] } {
    const rows = [...this.rows.values()].sort((a, b) => (a.rttMs || 1e9) - (b.rttMs || 1e9));
    return {
      n: rows.length,
      // ok 与 nonCf 现在是同一件事，分开给是因为面板要同时显示「验过」与「能到非 CF」：
      // 只有 ok 的时代（7.567 之前）这两列永远相等，正是靶子选错的表现。
      ok: rows.filter((r) => r.okAt > 0).length,
      nonCf: rows.filter((r) => r.nonCf && r.okAt > 0).length,
      at: this.lastAt,
      src: this.lastSrc,
      rows,
    };
  }

  /**
   * 功能：给数据面挑一条可试的代理 —— 优先「已验证能到非 CF 站」，其次「还没验过的候选」。
   *
   * 为什么允许未验证条目上场：公共代理存活率只有三成左右，而「先验 4 条再用」要在用户请求
   * 的关键路径上花掉 4 个 `connect()` 名额（免费计划总共 6 个）。改成让这次请求自己当验证：
   * 成功就 `markOk`（记 `okAt`/`rttMs`/`nonCf`），失败就 `markFail` 推进冷却 —— 成本一样，
   * 但第一次请求就有三成机会直接成功，而不是必然零。
   * @returns {SocksRow | null} 优先已验证条目；一个都没有时返回一条未验证、未冷却的候选
   */
  candidate(): SocksRow | null {
    const verified = this.best();
    if (verified) return verified;
    const now = Date.now();
    for (const r of this.rows.values()) {
      // 冷却中的不要：连不上几次的代理这一轮别再花 connect 名额
      if (r.fails >= SOCKS_MAX_FAIL && now - r.at < SOCKS_COOL_MS) continue;
      // 刚验过却不在 best 里 ⇒ 它到不了非 CF 站（`nonCf: false`），别再挑它
      if (r.okAt > 0 && now - r.okAt < SOCKS_COOL_MS) continue;
      return r;
    }
    return null;
  }

  /**
   * 功能：记录一次数据面成功（这条代理刚刚真的把流量转到了目标站）。
   * @param key `ip:port`
   * @param rttMs 从拨号到开始转发的耗时（毫秒），用于 `best()` 挑最快的一条
   * @returns {void}
   */
  markOk(key: string, rttMs: number): void {
    const r = this.rows.get(key);
    if (!r) return;
    r.okAt = Date.now();
    r.rttMs = rttMs;
    r.fails = 0;
    r.nonCf = true;
  }

  /**
   * 功能：记录一条代理的连接失败（数据面用），用于把它推进冷却。
   * @param key `ip:port`
   * @returns {void}
   */
  markFail(key: string): void {
    const r = this.rows.get(key);
    if (r) r.fails += 1;
  }
}

/** 全局单例：整个 isolate 共用一份（这些是客观事实，不是跨 isolate 的统计） */
export const SOCKS = new SocksPool();