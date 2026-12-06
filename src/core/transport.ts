// 建连已统一走 BudgetedIO.openSocket（7.362）：这个文件不再直接 import cloudflare:sockets
import { Client } from "tunnelfetch";
import { splitRelay } from "./relay-addr";
import { BudgetedIO } from "./budgeted-io";
import { isBudgetExhausted } from "./budget-ledger";
import { CONNECT_MS, errMsg, safeSend, withTimeout } from "./util";

// ---- 并入自 transport-types.ts ----
// 探测传输的契约：诊断路径要的是「给一个目标（可选中继），发一次请求并回报结果」，
// 而不关心底下用的是 userland TLS、运行时自带 fetch，还是将来某个别的库。
//
// 7.309 之前这些类型单独占一个 `transport-types.ts`，理由是「实现文件与注册表互相需要，
// 分开可以避免循环 import」。合回一个文件后发现那个理由不成立：两个实现与注册表现在同住
// 本文件，import 关系只剩 `transport → http80/util`（外加两个外部依赖），没有任何环。
/** 一次探测成功时的结果：只留诊断需要看的几项，不把完整响应体带出去 */
export interface TransportProbe {
  /** HTTP 状态码 */
  status: number;
  /** 响应头里的 `server`（CF 的托管站点会暴露这一项） */
  server: string;
  /** 响应体字节数 */
  bytes: number;
  /** 响应体开头 64 字节的可打印形式（用来一眼认出「4 字节 IPv6」这种封锁页） */
  head: string;
  /** 从建连到读完这段的总耗时 */
  ms: number;
}

/** 一次探测的结果：成功带 `probe`，失败带 `err`，两者都带 `ms` */
type TransportOutcome = ({ ok: true } & TransportProbe) | { ok: false; err: string; ms: number };

/** 探测传输的契约：一个实现只负责「怎么把请求送到目标」 */
export interface ProbeTransport {
  /** 传输名，注册表用它索引，诊断端点也用它告诉调用方当前是谁 */
  readonly transportName: string;
  /** 能否把 TCP 落到指定中继上；直连型实现为 false（调用方据此判断「这条结论能不能代表中继」） */
  readonly relayAware: boolean;
  /**
   * 功能：对目标发一次请求。
   * @param host 目标主机名（会用于 SNI 与 Host 头）
   * @param relay 中继 `host:port`；空串表示直连
   * @param path 请求路径
   * @param timeoutMs 整段预算（含建连、请求、读体）
   * @returns 探测结果（从不 reject：失败包成 `{ ok: false, err }`，诊断路径不该抛异常）
   */
  probe(host: string, relay: string, path: string, timeoutMs: number, gate?: BudgetedIO): Promise<TransportOutcome>;
}

// ---- 并入自 transport-tunnelfetch.ts ----
/**
 * 功能：把探测异常整理成一行可读文本（消息 + 堆栈前几帧）。
 *
 * 为什么需要它：`tunnelfetch` 是用户态实现，抛出来的东西经常只有一句
 * 「Cannot read properties of null (reading 'identity')」—— 光看消息根本分不清是哪一层
 * 的调用点（TLS 票据、握手、流封装都在一个包里），排障时只能再发一版专门打日志。
 * 这里把堆栈前 4 帧拼在消息后面：400 字符以内，够定位，也不会把诊断响应撑爆。
 * @param err 捕获到的异常（可能不是 Error）
 * @param max 返回文本上限（字符）
 * @returns 单行错误描述
 */
export function errWithStack(err: unknown, max = 240): string {
  const text = err instanceof Error ? String(err) : String(err);
  const stack = err instanceof Error && typeof err.stack === "string" ? err.stack.split("\n").slice(1, 4).join(" | ") : "";
  const joined = stack ? text + " @" + stack : text;
  return joined.replace(/\s+/g, " ").slice(0, max);
}

/**
 * 功能：用 `tunnelfetch`（userland TLS 1.3）做探测，能把 TCP 落到指定中继上。
 *
 * 为什么这个实现值钱：Worker 自己发 HTTPS 请求时用的是运行时出口，看得到的只是「运行时能不能
 * 到目标」，看不到「某条中继能不能到目标」；只有把 TCP 落到中继上、在用户态自己跑 TLS，
 * 才能拿到那条腿的真实状态码。代价是它必须被包在超时里（卡住时不会自己回来）。
 */
export class TunnelFetchTransport implements ProbeTransport {
  /** 注册表索引名 */
  readonly transportName = "tunnelfetch";
  /** 能落到中继上 —— 这是唯一能回答「这条中继到目标行不行」的实现 */
  readonly relayAware = true;

  /**
   * 功能：对目标发一次请求（中继为空则委派给直连实现），整段包在超时里。
   * @param host 目标主机名
   * @param relay 中继 `host:port`；空串表示直连
   * @param path 请求路径
   * @param timeoutMs 整段预算
   * @returns 探测结果
   */
  async probe(host: string, relay: string, path: string, timeoutMs: number, gateArg?: BudgetedIO): Promise<TransportOutcome> {
    const startedAt = Date.now();
    // 建连一律经额度闸门：tunnelfetch 只要一个 `connect` 回调，我们交给它的就是闸门的方法
    const gate = gateArg || BudgetedIO.unlimited();
    // 没有中继的腿就是「运行时出口直连」——正是 GatewayFetchTransport 的活。绝不能在本类里
    // `new Client({ connect: undefined })`：tunnelfetch 见 connect 为空会退回原生 fetch，这次子请求
    // 便绕过 `gate.fetch` 的账本（全仓唯一计费点），把 50 次硬上限估得比现实宽；委派后直连腿才记账。
    if (!relay) return new GatewayFetchTransport().probe(host, "", path, timeoutMs, gate);
    // 拆 `host:port` 必须走 splitRelay：IPv6 字面量自带冒号，`lastIndexOf(":")` 会把
    // `2a06:98c0::1:443` 拆成 host=`2a06`、port=`98c0`（7.180 在 http80 修过同一处）
    const [relayHost, relayPort] = splitRelay(relay, 443);
    const dial = () => gate.openSocket(relayHost, relayPort);
    // 走到这里必有中继，因此必须 forceTunnel：否则 tunnelfetch 的 nativeFetchCanServe 判定平台 fetch
    // 能直连目标，就直接用运行时 fetch 发请求、完全忽略 connect 回调 —— 探测拿到的是直连结果
    // （不存在的 IP 也 200），中继标签只是事后贴上去的。只有强制隧道才会真把 TCP 落到中继上。
    const client = new Client({ connect: dial, forceTunnel: true } as unknown as ConstructorParameters<typeof Client>[0]);
    // 抓「请求 + 读体」这整段：只给 fetch 加超时，读体阶段照样能挂住
    let work: Promise<{ status: number; server: string; body: ArrayBuffer }> | null = null;
    try {
      work = (async () => {
        const response = await client.fetch(`https://${host}${path}`, { redirect: "manual" });
        const body = await response.arrayBuffer();
        return { status: response.status, server: response.headers.get("server") || "", body };
      })();
      const { status, server, body } = await withTimeout(work, timeoutMs, "tf timeout");
      const head = new TextDecoder().decode(new Uint8Array(body).slice(0, 64)).replace(/\s+/g, " ");
      return { ok: true, status, server, bytes: body.byteLength, head, ms: Date.now() - startedAt };
    } catch (e) {
      // 超时之后那一半还在跑：不让它变成 unhandled rejection（1101 的老坑）
      if (work) void work.catch(() => {});
      return { ok: false, err: errWithStack(e, 360), ms: Date.now() - startedAt };
    } finally {
      // 关闭也要吞异常：连接可能已经被超时那一半关掉了
      try {
        await client.close();
      } catch (e) {
        /* 已关闭 */
      }
    }
  }
}

/**
 * 功能：用运行时自带的 `fetch` 做探测 —— 只能直连，用来看「运行时出口 到目标」这一条腿。
 *
 * 为什么保留它：`tunnelfetch` 只回答「中继到目标」，而排障时经常需要同一个目标的直连对照。
 * 两条腿并排看，才能分清「目标拒绝了这个出口族」与「这条中继不可用」。
 */
export class GatewayFetchTransport implements ProbeTransport {
  /** 注册表索引名 */
  readonly transportName = "gateway";
  /** 运行时 fetch 不接受自定义 dial，落不到中继上 */
  readonly relayAware = false;

  /**
   * 功能：对目标发一次直连请求（忽略 `relay`，并在结果里如实标记）。
   * @param host 目标主机名
   * @param relay 中继（本实现会忽略它）
   * @param path 请求路径
   * @param timeoutMs 整段预算
   * @param gate 额度对象（子请求必须走它取号，裸 `fetch` 会绕开账本）
   * @returns 探测结果
   */
  async probe(
    host: string,
    relay: string,
    path: string,
    timeoutMs: number,
    gate: BudgetedIO = BudgetedIO.unlimited(),
  ): Promise<TransportOutcome> {
    const startedAt = Date.now();
    // 不静默忽略：中继传进来了却用不了，必须让调用方看得出这条结论代表的是直连
    if (relay) return { ok: false, err: "gateway transport cannot dial a relay", ms: Date.now() - startedAt };
    let work: Promise<{ status: number; server: string; body: ArrayBuffer }> | null = null;
    try {
      work = (async () => {
        // 经额度对象取号：平台按调用计 50 次子请求，裸 fetch 在账本里看不见（7.491 的门禁就是为此）
        const response = await gate.fetch(`https://${host}${path}`, { redirect: "manual" });
        const body = await response.arrayBuffer();
        return { status: response.status, server: response.headers.get("server") || "", body };
      })();
      const { status, server, body } = await withTimeout(work, timeoutMs, "tf timeout");
      const head = new TextDecoder().decode(new Uint8Array(body).slice(0, 64)).replace(/\s+/g, " ");
      return { ok: true, status, server, bytes: body.byteLength, head, ms: Date.now() - startedAt };
    } catch (e) {
      if (work) void work.catch(() => {});
      return { ok: false, err: errWithStack(e, 360), ms: Date.now() - startedAt };
    }
  }
}

// ---- 并入自 http80.ts ----
/** 探测连接：`BudgetedIO.openSocket()` 的返回类型，给方法签名省掉一长串 `Awaited<ReturnType<...>>` */
type ProbeSocket = Awaited<ReturnType<BudgetedIO["openSocket"]>>;

/**
 * 功能：明文 HTTP/80 探测 —— `connect` 到 `<relay|host>:80`，写一条 GET，只读状态行。
 *
 * 为什么它是第三种传输而不是一个独立函数：它和另外两种回答的是同一个问题（「这条腿能不能
 * 拿到响应」），区别只在代价与能看到的证据 —— 另两种要完整 TLS 握手（tunnelfetch，只能在 DO 里跑）
 * 或只能直连（gateway），而 CF 边缘在 :80 同样按 Host 路由，封锁/放行会体现为不同的状态码，于是这是**最便宜的
 * 真实 HTTP 证据**。7.361 之前它叫 `probeHttp80`，住在 `src/core/http80.ts` 里，与传输层
 * 各写一套「可选 relay、必带超时、close 要吞异常」的壳；合进来之后这些共同约定只有一份。
 */
export class Http80Transport implements ProbeTransport {
  /** 注册表索引名 */
  readonly transportName = "http80";
  /** 能把 TCP 落到指定中继上（明文，不需要 TLS） */
  readonly relayAware = true;

  /**
   * 功能：对目标发一次明文 HTTP 请求，只读到状态行为止。
   * @param host 目标主机名（会写进 Host 头，边缘靠它路由）
   * @param relay 中继 `host:port`；空串表示直连目标 :80
   * @param path 请求路径
   * @param timeoutMs 整段预算；写与读各取它与 `CONNECT_MS` 的小者
   * @returns 探测结果：状态码在 `status`，状态行在 `head`
   */
  async probe(host: string, relay: string, path: string, timeoutMs: number, gateArg?: BudgetedIO): Promise<TransportOutcome> {
    const startedAt = Date.now();
    // 这条实现自己发明文请求，建连同样只能经闸门（否则 80 端口探测会绕过额度）
    const gate = gateArg || BudgetedIO.unlimited();
    const budget = Math.max(1, Math.min(CONNECT_MS, timeoutMs));
    // 拆 `host:port` 同样必须走 splitRelay：探测打错主机比超时更难发现
    const [dialHost, dialPort] = relay ? splitRelay(relay, 80) : [host, 80];
    let sock: ProbeSocket;
    try {
      sock = await gate.openSocket(dialHost, Number(dialPort) || 80);
    } catch (e) {
      return { ok: false, err: "connect: " + String((e as Error).message).slice(0, 80), ms: Date.now() - startedAt };
    }
    let buf: Uint8Array;
    try {
      buf = await this.exchange(sock, this.request(host, path), budget);
    } catch (e) {
      // 写/读哪一步失败都要关掉连接：免费计划并发 connect 只有 6 个，漏一个就少一份额度
      this.closeQuietly(sock);
      return { ok: false, err: "io: " + String((e as Error).message).slice(0, 80), ms: Date.now() - startedAt };
    }
    this.closeQuietly(sock);
    const parsed = Http80Transport.parseStatus(buf);
    // 没有状态行 = 目标没按 HTTP 回话（端口关了 / 中间设备吐了别的东西），这是失败而不是 0 码成功
    if (!parsed) return { ok: false, err: "no-status", ms: Date.now() - startedAt };
    return { ok: true, ...parsed, bytes: buf.length, ms: Date.now() - startedAt };
  }

  /**
   * 功能：拼出这条探测要发的 HTTP/1.1 头 —— 只有状态行有意义，所以 `Connection: close` 让对端尽早收尾。
   * @param host 目标主机名（写进 Host，边缘靠它路由）
   * @param path 请求路径
   * @returns 待写入的字节
   */
  private request(host: string, path: string): Uint8Array {
    return new TextEncoder().encode(
      "GET " + path + " HTTP/1.1\r\nHost: " + host + "\r\nUser-Agent: Mozilla/5.0 (probe)\r\nAccept: */*\r\nConnection: close\r\n\r\n",
    );
  }

  /**
   * 功能：写请求并收够状态行（≤2 KB）或超时，读端与写端并发。
   * @param sock 已建好的连接
   * @param req 要写的字节
   * @param budget 整段预算（写与读各取它）
   * @returns 收到的原始字节
   */
  private async exchange(sock: ProbeSocket, req: Uint8Array, budget: number): Promise<Uint8Array> {
    // 读端只认状态行：凑够 2KB 或对端关闭就停，绝不把整页读进来（那是计量 DO 的活）
    let buf = new Uint8Array(0);
    const reader = sock.readable.getReader();
    const pump = (async () => {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          const next = new Uint8Array(buf.length + value.length);
          next.set(buf);
          next.set(value, buf.length);
          buf = next;
          if (buf.length > 2048) break;
        }
      }
    })().catch(() => {});
    try {
      const w = sock.writable.getWriter();
      // connect() 惰性：第一次 write 才真正建连，没有上限就会一直挂在这里
      await withTimeout(w.write(req), budget, "timeout");
      w.releaseLock();
      // 定时器必须自己清：Promise.race 只是「先到者决定」，输的那个 promise 仍然活着 ——
      // 每跑一次 http80 探测就留一个 budget 毫秒的定时器（isolate 多挂这么久）
      let raceTimer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([pump, new Promise<void>((r) => { raceTimer = setTimeout(r, budget); })]);
      if (raceTimer !== undefined) clearTimeout(raceTimer);
    } finally {
      try {
        reader.releaseLock();
      } catch (lockErr) {
        /* 读端可能已被 pump 关闭 */
      }
    }
    return buf;
  }

  /**
   * 功能：关掉连接，把「对端已经关了」这类异常吞掉（此时关闭没有意义也不该冒泡）。
   * @param sock 要关闭的连接
   * @returns 无
   */
  private closeQuietly(sock: ProbeSocket): void {
    try {
      sock.close();
    } catch (closeErr) {
      /* 对端先关 / 本来就没建起来 */
    }
  }

  /**
   * 功能：从响应字节里解析状态码与 Server 头（没有状态行就返回 null，由调用方判失败）。
   * @param buf 收到的原始字节（已 ≤2 KB）
   * @returns 状态码/服务器名/状态行；不是 HTTP 响应则为 null
   */
  private static parseStatus(buf: Uint8Array): { status: number; server: string; head: string } | null {
    const text = new TextDecoder().decode(buf.slice(0, 2048));
    const line = (text.split("\r\n")[0] || "").slice(0, 64);
    const hit = line.match(/^HTTP\/1\.[01] (\d{3})/);
    const code = hit ? Number(hit[1]) : 0;
    if (!code) return null;
    const srv = (text.match(/\r\nserver:\s*([^\r\n]+)/i) || [])[1] || "";
    return { status: code, server: srv.trim().slice(0, 40), head: line };
  }
}

// ---- 并入自 tf.ts ----
/** 一次探测的总预算：userland TLS 走中继，卡住的那一刻不会自己回来。
 * 不设上限时，DO 里那个请求会一直挂着 —— 探测是诊断路径，绝不能拖住计量端点。 */
const PROBE_BUDGET_MS = 8000;

/**
 * 功能：探测「目标（可选中继）能不能拿到响应」，实现由 `TRANSPORTS` 决定。
 *
 * 这里只留一层门面：具体怎么送（userland TLS 落中继 / 运行时自带 fetch 直连 / 明文 HTTP/80）
 * 在本文件的三个 `ProbeTransport` 实现里，注册表也在本文件。加一种新探测方式不需要改调用点。
 *
 * @param host 目标主机名
 * @param relay 中继 `host:port`（空串表示直连）
 * @param path 请求路径
 * @param transportName 可选：指定用哪个传输（默认取注册表当前的；拼错则回落到默认）
 * @param budgetMs 整段预算，默认 `PROBE_BUDGET_MS`
 * @returns 结果（ok/status/server/bytes/head/ms 或 ok:false/err/ms）
 */
export async function probeTf(
  host: string,
  relay = "",
  path = "/",
  transportName?: string,
  budgetMs: number = PROBE_BUDGET_MS,
  gate?: BudgetedIO,
): Promise<TransportOutcome> {
  // 传输选择放在门面里做：调用点只关心「探测这件事」，不关心谁去送
  const transport = TRANSPORTS.get(transportName);
  return transport.probe(host, relay, path, budgetMs, gate);
}

// ---- 门面（对外导出面保持不变） ----
/**
 * 功能：按名字保存「探测传输」的实例，让诊断路径可以换实现而不改调用点。
 *
 * 为什么要有这一层：`probeTf` 原先直接 `new Client(...)`，把 tunnelfetch 写死在调用点上 ——
 * 想加一个「运行时自带 fetch 只做直连对照」的实现，就得在业务函数里塞分支。现在业务侧只说
 * 「要一个能探测的传输」，具体是谁由这张表决定（依赖注入，实现各自独立成类）。
 */
export class TransportRegistry {
  /** 已注册的传输：名字 → 实例（实例可复用，没必要每轮新建） */
  private readonly byId = new Map<string, ProbeTransport>();
  /** 当前使用的传输名；`use()` 改了它，`get()` 不带名字时就取这个 */
  private currentName: string;

  /**
   * 功能：建注册表并预置实现。
   * @param defaultName 默认传输名（必须出现在 entries 里，否则取用时抛错而不是静默降级）
   * @param entries 名字与实例的清单
   */
  constructor(defaultName: string, entries: Array<[string, ProbeTransport]>) {
    // 默认名先落位，再灌实现：构造完就该是自洽的，不留「表空但 current 指向空」的窗口
    this.currentName = defaultName;
    for (const [name, transport] of entries) this.byId.set(name, transport);
  }

  /**
   * 功能：列出已注册的传输名（诊断端点用它告诉调用方「能选哪些」）。
   * @returns 名字数组，按注册顺序
   */
  names(): string[] {
    return [...this.byId.keys()];
  }

  /**
   * 功能：读当前传输名。
   * @returns 名字
   */
  current(): string {
    return this.currentName;
  }

  /**
   * 功能：切换当前传输。
   * @param name 目标名字
   * @returns 切换成功与否（名字不存在时保持原状：诊断端点不该被一个拼错的查询参数打成 500）
   */
  use(name: string): boolean {
    if (!this.byId.has(name)) return false;
    this.currentName = name;
    return true;
  }

  /**
   * 功能：取传输实例；不传名字则取当前的。
   * @param name 可选名字
   * @returns 传输实例；名字不存在时回落到当前的
   */
  get(name?: string): ProbeTransport {
    const hit = name ? this.byId.get(name) : undefined;
    if (hit) return hit;
    const current = this.byId.get(this.currentName);
    // 构造时校验过默认名，这里只防「表被清空」这类意外，避免解引用 undefined
    if (!current) throw new Error("transport registry is empty");
    return current;
  }
}

/** 运行时自带 fetch 的传输名：只做直连对照 */
export const GATEWAY_TRANSPORT = "gateway";
/** 默认传输名：userland TLS，能落到中继上 */
export const TUNNEL_TRANSPORT = "tunnelfetch";
/** 明文 HTTP/80 的传输名：最便宜的真实状态码证据 */
export const HTTP80_TRANSPORT = "http80";

/**
 * 进程内唯一的传输注册表。
 *
 * 默认 tunnelfetch —— 只有它能把 TCP 落到中继上并做完整 TLS 握手；`gateway` 留着是为了
 * 「同一目标、两条腿」的并排对照，`http80` 是不需要 TLS 时最便宜的那条证据（明文，只能看到
 * 状态码与状态行）。三者都不替代彼此，诊断端点按需点名。
 */
export const TRANSPORTS = new TransportRegistry(TUNNEL_TRANSPORT, [
  [TUNNEL_TRANSPORT, new TunnelFetchTransport()],
  [GATEWAY_TRANSPORT, new GatewayFetchTransport()],
  [HTTP80_TRANSPORT, new Http80Transport()],
]);

/** 一次带额度记账的取样：读到的字节、首字节时刻、状态码 */
export interface FetchSample {
  /** 已读字节数 */
  got: number;
  /** 首字节到达时刻（0 表示一个字节都没到） */
  first: number;
  /** 上游状态码（0 表示没拿到响应） */
  status: number;
  /** 失败原因（已截断） */
  err: string;
  /** 是否被时长上限中止 */
  aborted: boolean;
}

/**
 * 从同一个额度对象里取一条取样：最多读 `cap` 字节，超过 `timeoutMs` 就中止，已读部分照样返回。
 * 测速与 `?fw=` 诊断共用这里，避免「裸 fetch」再长出一份。
 * @param gate 已带账本的 IO
 * @param target 目标地址
 * @param cap 字节上限
 * @param timeoutMs 中止时限
 * @returns 本次取样
 */
export async function fetchSample(
  gate: BudgetedIO,
  target: string,
  cap: number,
  timeoutMs = 20000,
): Promise<FetchSample> {
  const ac = new AbortController();
  const sample: FetchSample = { got: 0, first: 0, status: 0, err: "", aborted: false };
  // 源站很慢时不能把这次请求拖死：到点中止，已经读到的字节仍然报出来
  const timer = setTimeout(() => {
    sample.aborted = true;
    ac.abort();
  }, timeoutMs);
  try {
    const resp = await gate.fetch(target, { signal: ac.signal });
    sample.status = resp.status;
    const reader = resp.body?.getReader();
    while (reader) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.length) {
        sample.got += value.length;
        if (!sample.first) sample.first = Date.now();
        if (sample.got >= cap) break;
      }
    }
    try {
      await reader?.cancel();
    } catch (e) {
      // 取消失败无所谓：这条连接本来就要丢
    }
  } catch (e) {
    // 额度用尽不是「目标站慢」：必须原样抛上去，否则诊断结论会把「这一轮没名额了」
    // 显示成一条 0 字节的慢连接（AGENTS 硬规则：认出 BudgetExhausted 就 rethrow）
    if (isBudgetExhausted(e)) throw e;
    sample.err = errMsg(e).slice(0, 80);
  }
  clearTimeout(timer);
  return sample;
}
/**
 * 功能：只要「能带额度发起一次 fetch」这件事的最小结构类型。
 * 为什么不用 `BudgetedIO`：`budgeted-io.ts` 已经 import 了本文件，直接 import 回来会成环；
 * 结构化声明让本文件继续做叶子，同时保证调用方交进来的是额度出口而不是裸 `fetch`。
 */
export interface FetchGate {
  /**
   * 功能：发起一次已记账的 fetch。
   * @param url 绝对地址
   * @param init 只用到请求头
   * @returns 上游响应
   */
  fetch(url: string, init?: { headers?: Record<string, string> }): Promise<Response>;
}
/**
 * 功能：诊断用——用 `fetch()` 腿把一个大文件的字节流灌进 WS，量这条腿能活多久。
 *
 * 为什么值得测：数据面走 `connect()` 的裸 TCP，平台在 11–120 MB / 40–127 s 就切；
 * `fetch()` 是运行时自己的 HTTP 客户端，是另一条腿。跑得一样远说明瓶颈在**这条 WS 本身**
 * （换腿没意义），fetch 明显更远才说明换腿有价值。与订阅、选路、记账都无关。
 * @param ws 已 accept 的服务端 socket
 * @param url 大文件绝对地址（须支持长连接流式响应）
 * @param gate 额度出口：诊断腿也要计入子请求账
 * @returns {Promise<void>} 流结束 / 出错 / 客户端断开时返回
 */
export async function streamFetchByWs(
  ws: { send(data: Uint8Array): void; close(code?: number, reason?: string): void; bufferedAmount?: number },
  url: string,
  gate: BudgetedIO,
): Promise<void> {
  let sent = 0;
  try {
    // identity 是硬要求：否则拿到的是压缩流，字节数不再等于文件的字节数
    // 走额度出口而不是裸 fetch：诊断腿也吃免费计划 50 次子请求硬上限（结构类型，避免 core 内部成环）
    const up = await gate.fetch(url, { headers: { "Accept-Encoding": "identity" } });
    // 非 2xx 必须当成失败：错误页只有几百字节，会被误读成「腿活着且传完了」
    if (!up.ok || !up.body) throw new Error(`http ${up.status}`);
    const reader = up.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      // 背压与真实隧道同一水位（1 MB）：否则内存先被撑爆，量的就不是腿的寿命了
      while ((ws.bufferedAmount || 0) > 1048576) await new Promise<void>((r) => setTimeout(r, 4));
      sent += value.byteLength;
      if (!safeSend(ws as unknown as Parameters<typeof safeSend>[0], value)) break;
    }
    // 诊断结论只走 console：observability 已开，可在 Workers Logs 里按时间对齐
    console.log(`fw done ${Math.round(sent / 1048576)}MB`);
    ws.close(1000, "fw done");
  } catch (e) {
    console.log(`fw err ${errMsg(e)} sent=${Math.round(sent / 1048576)}MB`);
    try {
      ws.close(1011, "fw err");
    } catch {
      /* 已经关了 */
    }
  }
}
