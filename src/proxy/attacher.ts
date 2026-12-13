import { RELAY_DEMAND } from "../core/relay-demand";
import type { Socket } from "cloudflare:sockets";
import type { Connection } from "./connection";
import { SC } from "../core/const";
import { trimAged } from "../core/hostmem";
import { cnt } from "../core/counter";
import {
  FIRST_BYTE_MS,
  FIRST_BYTE_RETRY_MS,
  FIRST_UP_MS,
  FIRST_UP_RETRY_MS,
  FIRST_BYTE_RESCUE_MS,
  FIRST_BYTE_SUSPECT_MS,
  closeQuietly,
  errMsg,
  releaseAll,
  WS_OPEN,
} from "../core/util";
import { logErr, rttMark } from "../nodes/metrics";
import { JUDGE } from "../facts/judge";
import { splitRelay } from "../core/relay-addr";
import { stamp } from "./channel";
import { NodeStatsTable } from "../nodes/stat";
import { SEL, SOCKS } from "../px/selector";
import { rosterRelay } from "../px/pool";
import { kickFlush } from "../store/pend";
import { checkTarget, expandV6, isV6Literal, parseProxyIp } from "./dial";
import { dialAnother } from "./fallback";
import { emptyCloseSuspect } from "../nodes/score";
import { SOCKET_DIALER } from "./socket-dialer";
import { isBudgetExhausted } from "../core/budget-ledger";
import { socks5Open } from "../core/budgeted-io";
import type { BudgetedIO } from "../core/budgeted-io";
import { pipeBack } from "./tunnel";

export interface AttachOpts {
  env: Env;
  clientSocket: WebSocketLike;
  conn: Connection;
  mode: Mode;
  host: string;
  port: number;
  /** ?rg=xx 地区（硬约束）；为空表示普通分流 */
  region: string | null;
  /** 客户端首个载荷（TLS ClientHello 含 SNI）：每接一条新上游都要重发 */
  payload: Uint8Array;
  /** 本次请求的额度：补救链的每一次建连都从这里取号 */
  budget: BudgetedIO;
  /** `?node=` / `?s5=` 点名了出口：补救链不许偷偷换成随机中继（点名 = 只走这一条） */
  pinOnly?: boolean;
}

/**
 * 上游挂载器（P5-4）：把「首包写入 + 双向搬运 + 0 字节关闭的补救链」收成一个对象。
 * 补救链（7.568 起的顺序）：中继回空 → 补一次直连 → 直连也回空则 IPv6（可选）→
 * 非 CF 目标走公共 SOCKS5 → proxyip（仅 CF 目标）→ 放弃。
 */
export class Attacher {
  /**
   * 功能：关掉客户端 WS，并吞掉「已经关了」的异常。
   *
   * 为什么要收成一处：补救链上有五个放弃点（首包回完 / 换节点也不通 / 直连无候选 /
   * proxyip 被策略拦 / proxyip 连不上），每一处在关客户端时都要区分关闭码与原因。
   * 以前每处各写一个 `try { close } catch (e) {}`，改原因字符串时容易只改一半。
   * @param {WebSocketLike} clientSocket 客户端连接
   * @param {number} code 关闭码（1000 正常结束 / 1011 上游不可用）
   * @param {string} reason 关闭原因（会出现在 `/logs` 里，用来区分是哪一跳放弃的）
   * @returns {void}
   */
  private endClient(clientSocket: WebSocketLike, code: number, reason: string): void {
    // close() 在已经关闭的连接上会抛：这是唯一该吞掉的异常，其他错误要显形
    try {
      clientSocket.close(code, reason);
    } catch {
      /* 客户端已经走了 */
    }
  }

  /**
   * 功能：算这一跳的「首字节看门狗」上限（按通道与重试次数递减）。
   *
   * 为什么要有这条规则：看门狗是「这条腿还值不值得等」的唯一判据，而它必须跟客户端已经
   * 等过的时间成反比 —— 第一跳给满 10 秒（含冷 DNS 与 TLS 握手），补救的第一条中继给 4 秒，
   * 到第二条中继只剩 2.5 秒；否则组合起来必然撞上客户端耐心（7.460 实测：客户端 9.8 秒放弃，
   * 而服务端 13.5 秒才等到第二条中继的首字节）。
   * @param {Connection} conn 当前连接状态（读 `retried` 与 `pxTries`）
   * @returns {number} 首字节上限，单位毫秒
   */
  private firstByteBudget(conn: Connection): number {
    // 直连腿（via 仍是默认的 direct）才给满 10 秒：它要自己做完 DNS 与 TLS 握手；
    // 中继腿与 v6 腿都已经有一跳在客户端侧完成探路了，主机名在首包里，4 秒写不出下行就是黑洞。
    // 例外是「中继回空之后补的直连」（`directAfterRelay`，7.568）：那条腿开始时客户端已经等过
    // 一两跳，再给 10 秒必然撞上它的耐心，所以只给补救窗口（2.5 秒，实测成功请求中位数 1.7 秒）。
    if (conn.via === "direct") return conn.directAfterRelay ? FIRST_BYTE_RESCUE_MS : FIRST_BYTE_MS;
    // 这条中继已被证明「接了连接就回空」（≥5 次尝试、空关闭过半）：不要再给它满窗口，
    // 失败得快一点，客户端才能尽快重连（7.567）。判据与面板共用 `emptyCloseSuspect`。
    if (conn.node && emptyCloseSuspect(conn.node)) return FIRST_BYTE_SUSPECT_MS;
    // pxTries 在每条 proxyip 候选被真正拨号前自增，所以 >= 2 就是「已经在第二条中继上」
    return (conn.pxTries || 0) >= 2 ? FIRST_BYTE_RESCUE_MS : FIRST_BYTE_RETRY_MS;
  }
  /**
   * 把已建立的 `sock` 挂到客户端 WS 上；0 字节关闭时按补救链继续，直到成功或放弃。
   */
  async run(o: AttachOpts, sock: Socket): Promise<void> {
    const { conn, payload } = o;
    // 递归重试时上一跳的 socket 与写锁必须显式释放：下面几行会把字段覆盖掉，
    // 不关就等于每重试一次漏一个 socket（免费计划的并发 connect 名额全局只有 6 个）。
    if (conn.sock && conn.sock !== sock) releaseAll(conn);
    conn.syncInflight();
    conn.sock = sock;
    conn.writer = sock.writable.getWriter();
    conn.headerSent = false;
    conn.tAttach = Date.now(); // 首字节耗时从这里起算
    conn.ttfb = 0;
    // notified 是「本跳已收尾、防 close/catch 双调」的单跳标志，多跳补救链复用同一个
    // conn：不重置的话第一跳置 true 后，第二跳黑洞即使看门狗触发也被 !notified 挡住，
    // onClose 不再调 → 换中继断链，客户端干等到 30s 定时器（实测 10759ms ws error）。
    // 重置只影响这一跳的 pipeBack，仍在同一跳内防双调，不改 7.270 的补救顺序。
    conn.notified = false;
    // 首包写也要有上限：黑洞中继接了连接却不读，write 永不返回，而客户端已经等在首字节上。
    // 补救链的这一跳用更短的上限：走到这里客户端已经等了好几秒，再给它 8 秒就是 20 秒以上。
    if (payload.length) await conn.upWrite(payload, conn.retried ? FIRST_UP_RETRY_MS : FIRST_UP_MS);

    // 之后所有收尾都交给 onClose：这里只负责把这一跳接上，不再关心它怎么结束。
    // 看门狗上限跟着跳数走（补救跳 4 秒，理由见 FIRST_BYTE_RETRY_MS）。
    pipeBack(sock, o.clientSocket, conn, async (gotData) => { await this.onClose(o, gotData); }, this.firstByteBudget(conn));
  }

  /**
   * 功能：一跳链路结束时的分派 —— 先判「客户端还在不在」「这一跳拿到数据了吗」，
   * 再决定是正常收尾、走中转失败、还是直连 0 字节关闭后的两条兜底。
   *
   * 为什么单独成方法：这三件事的判据互相依赖（`gotData` 决定要不要重置失败记忆，
   * `conn.retried` 决定走哪条兜底链），但它们的**代价**差别极大 —— 正常收尾零成本，
   * 中转失败可能要再拨一次，直连空关闭可能要试 IPv6 与 proxyip 两条外部路径。
   * 挤在一个函数体里读不出「这次到底会不会再发请求」。
   * @param {AttachOpts} o 本跳的选项（含 env / clientSocket / conn / host / port）
   * @param {boolean} gotData 这一跳是否交出过上行数据
   * @returns {Promise<void>} 收尾完成后 resolve
   */
  private async onClose(o: AttachOpts, gotData: boolean): Promise<void> {
    const { env, clientSocket, conn } = o;
    // 客户端已经走了（取消下载 / 切网 / 切节点）：别再替它开新中转
    if (clientSocket.readyState !== WS_OPEN) {
      closeQuietly(conn.sock);
      return;
    }
    if (gotData) SEL.resetFail(env, conn.node); // 能通就说明链路健康，别乱切
    // 第一次 0 字节关闭才记一次 RTT 失败：同一条连接反复关闭不该累加惩罚
    if (!gotData && !conn.markedFail) {
      conn.markedFail = true;
      rttMark(conn.id, conn.ipTag, false);
    }
    if (gotData) {
      // 拿到过数据就是正常结束：不惩罚任何一方
      this.endClient(clientSocket, 1000, "done");
      return;
    }
    // 这一跳本来就是中转（第 ④ 支标记过 retried）：中转失败有独立的记账与重试规则
    if (conn.retried) return this.viaRelayFailed(o);
    // 剩下的都是直连 0 字节关闭：先试 IPv6，再试 proxyip（两条都是外部兜底）
    return this.directEmpty(o);
  }

  /**
   * 功能：中转这一跳 0 字节关闭的收尾 —— 记账、必要时换一条中继重试、否则判这个目标走不了中转。
   * @param {AttachOpts} o 本跳的选项
   * @returns {Promise<void>} 收尾完成后 resolve
   */
  private async viaRelayFailed(o: AttachOpts): Promise<void> {
    const { env, clientSocket, conn, host, region } = o;
    // 已经走中转还是 0 字节关闭 → 这次中转失败，必须计数（否则面板上看不出中转在失败）
    cnt("eCloseP");
    // 非 CF 托管目标结构上走不了中继（中继只可靠转发 CF 托管站点）：这类回空是**预期**结果，
    // 与「中继本身坏了」分开计数，否则面板上的 eCloseP 会把两种事混成一件事。
    if (!conn.cf) cnt("emptyCloseNonCf");
    NodeStatsTable.nsEmptyClose(conn.node, true);
    // 经中继 0 字节返回 ⇒ 给「这个站 × 这条中继」记十分钟的短负面记忆。
    // 不记的后果在 7.459 线上看得很清楚：两次失败都是 4 秒 + 4 秒打在同一条出口上，
    // 下一个请求又把它挑回来。这里只影响这条站点的排序，不写封禁 ——
    // 0 字节既可能是目标拒，也可能是中继侧丢包，够不上「同窗口一通道通一通道不通」的封禁证据。
    const relayIp = splitRelay(conn.node || "", 443)[0];
    if (relayIp) JUDGE.markNeg(host, relayIp, Date.now());
    // 换中继重试有两条硬边界（补救链原来一条都没守）：非 CF 托管目标结构上转发不了
    // （一次 0 字节关闭会再花 2~3 个 connect 去试代码自己写清楚的必败路径），
    // 以及 `?node=` / `?s5=` 点名的出口不许被静默换掉（出口 IP 一变用户看不出来）。
    if (!conn.cf) cnt("noRelayNonCf");
    const noRetry = !conn.cf || !!o.pinOnly;
    // 中继回空之后先补一次直连（7.568）。依据：线上连续 4 轮 x.com 实测里约一半请求死在
    // 「中继回空」，而同一时段直连是 30/30 通（7.121 配对也是直连 30/30 vs 中继 26/30）；
    // 而且直连不需要再多一跳，比换第二条中继便宜，所以排在换中继之前。
    // 两条硬边界：一个连接只补一次（`directAfterRelay`，否则直连再回空会和中继来回换腿），
    // 以及点名出口（`?s5=` / `?node=`）的连接不许被偷换成直连 —— 出口 IP 一变用户看不出来。
    if (!conn.directAfterRelay && !o.pinOnly) {
      conn.directAfterRelay = true;
      cnt("pxBackDirect");
      try {
        const sd = await SOCKET_DIALER.open(o.host, o.port, o.budget);
        // 直连腿必须把中继名清掉：`node` 留着会让用量记成「中继流量」、热清单也会记错键
        stamp(conn, { node: "", via: "direct" });
        // 这一跳现在算直连：再回空要走 directEmpty 派生的兜底链，不是再回本函数
        conn.retried = false;
        logErr("relay empty close -> back to direct", o.host);
        await this.run(o, sd);
        return;
      } catch (e) {
        // 额度耗尽时 connect 根本没发出，不能当「直连不通」，也不能继续往下试
        if (isBudgetExhausted(e)) {
          this.endClient(o.clientSocket, 1011, "budget exhausted");
          return;
        }
        logErr("back to direct failed: " + errMsg(e), o.host);
      }
    }
    // 同一跳最多换一条中继：换第三跳解决不了「这个站经中转走不通」这件事
    if (!noRetry && (conn.pxTries || 1) < 2) {
      const s2 = await dialAnother(env, conn, o.mode, o.budget, host, region || undefined);
      if (s2) {
        // 递归回来时 run 会接管新 socket，旧的已在 run 开头释放
        await this.run(o, s2);
        return;
      }
    }
    // 地区钉住的连接失败不等价于「目标不可达」：这里可能只是该地区没别的候选了。
    // 混记进 dead 会让面板上的 dead 同时代表两件事（v7.170 在 session.ts 里分开计，
    // v7.171 把补救链这一处也一起分开）。
    // 中继换不动了（日志里的 `no alt relay`）：通用出口还没试过就给它一次机会（7.569）。
    // 放在这里而不是更前面，是因为它和换中继都要花 connect 名额，而中继在 CF 站点上更省一跳。
    if (await this.trySocks(o)) return;
    cnt(region ? "rgFail" : "dead");
    kickFlush(env, conn.id); // 换节点也不通 → 这个目标走不了中转
    conn.failed = true;
    conn.siteFail = true;
    // 站点级试探与普通站点失败在这里是同一件事：只轻记节点（nsSiteFail），
    // 不动全局失败记忆、也不冻结。原来那个 if/else 的两条分支调的其实是同一个函数。
    await SEL.softFail(conn.node);
    this.endClient(clientSocket, 1000, "done");
  }

  /**
   * 功能：直连这一跳 0 字节关闭后的兜底链 —— 先试 IPv6（可选），再试 proxyip（最后兜底）。
   * @param {AttachOpts} o 本跳的选项
   * @returns {Promise<void>} 收尾完成后 resolve
   */
  private async directEmpty(o: AttachOpts): Promise<void> {
    const { conn } = o;
    // 直连这一跳 0 字节关闭：记成「直连不通」，用来和节点做对照
    conn.directFail = true;
    // 第一条兜底成功接手就直接返回：它内部会递归回 run，这里不需要再做别的
    if (await this.tryV6(o)) return;
    // 公共 SOCKS5 是通用出口，CF 托管站点照样能到 —— 7.568 只让它服务非 CF 目标，等于把
    // 「直连空关闭 + 中继回空」那一半 CF 站点请求直接判死（线上 x.com 实测：两腿都空关闭时
    // 没有任何第三条路）。7.569 起不分叉，任何目标在直连不通后都给它一次机会。
    if (await this.trySocks(o)) return;
    await this.tryProxyip(o);
  }

  /**
   * 功能：IPv6 兜底 —— 用 `env.cfIpv6` 里的地址重试一次（`?rg=` 钉住地区时不启用）。
   *
   * 实测对 CF 托管站点无效（那类目标只认 IPv4 出口），所以默认关闭，
   * 只有显式配了 `env.cfIpv6` 才启用；一次连接只试一次（`conn.triedV6`）。
   * @param {AttachOpts} o 本跳的选项
   * @returns {Promise<boolean>} 是否已经由 IPv6 重试接手（接手后调用方不再走 proxyip）
   */
  private async tryV6(o: AttachOpts): Promise<boolean> {
    const { env, conn, host, port, region } = o;
    // 地区钉住时不能用别的地址族冒充：那会让 `?rg=` 的语义失真
    if (region || conn.triedV6 || !env.cfIpv6 || isV6Literal(host)) return false;
    conn.triedV6 = true;
    for (const raw of String(env.cfIpv6).split(",")) {
      const v6 = raw.trim();
      if (!v6) continue;
      // 建连预算与「迟到关闭」都交给拨号器：这两条补救建连以前和主路径各写一遍，
      // 谁漏掉后半段都不会有门禁变红，只会静默吃掉并发名额（7.86）。
      try {
        logErr(`empty close -> retry via IPv6 ${v6}`, host);
        const s6 = await SOCKET_DIALER.open(expandV6(v6), port, o.budget);
        stamp(conn, { via: "v6" });
        await this.run(o, s6);
        return true;
      } catch (e) {
        // 额度耗尽时 connect 根本没发出：别再空转剩余 v6 地址（F1.4）
        if (isBudgetExhausted(e)) return false;
        // 这条候选不通就换下一个：迟到成功的 socket 已经由拨号器关掉了
      }
    }
    return false;
  }

  /**
   * 功能：proxyip 兜底（第三方中转，直连与 IPv6 都不通时的最后一跳）。
   *
   * 成功接手时不返回任何东西（递归回 `run`）；失败时只关客户端、不再往上抛，
   * 因为此时已经没有任何可试的路径了。
   * @param {AttachOpts} o 本跳的选项
   * @returns {Promise<void>} 收尾完成后 resolve
   */
  private async tryProxyip(o: AttachOpts): Promise<void> {
    const { env, clientSocket, conn, host } = o;
    // 非 CF 托管目标 + 自动选路不该在这里再撞一次必败的中继（7.568）：CF 中继按 SNI 只转发
    // CF 托管站点（实测 github/gstatic 一律 `SSL alert number 40`），这条兜底以前照样挑一条
    // 中继去拨，每次白烧一个 connect 名额与 2–3 秒。但手动配了 `proxyip` 时这是用户的明确
    // 指令（`isCfHost` 对非 auto 配置直接回假），必须照旧走；两种情况共用下面的收尾。
    // 存活表是「本 isolate 扫过一轮」才有的，冷 isolate / 刚部署完时是空的 ——
    // 那时 `SEL.current` 回空串，以前直接判「没有候选」把连接关掉。共享名单里还有名字
    // （只有名字与端口，不传统计），补一条比直接放弃强：直连已经空关闭了，这是唯一的出路。
    // 传请求级额度：冷启动起搏要探活（真实 connect），必须和本次请求共用一套名额
    const manualIp = env.proxyip !== "auto";
    let key = "";
    if (conn.cf || manualIp) {
      key = await SEL.current(env, o.mode, conn, host, conn.cf, null, o.budget);
      // 手动 proxyip 下 conn.cf 必为假，这里沿用「按 CF 与否决定名单筛选」的原有入参
      if (!key) key = rosterRelay("", null, !!conn.cf);
    } else {
      cnt("noRelayNonCf");
    }
    const px = parseProxyIp(key);
    // 这里只判「没有候选」：conn.retried 为真时 onClose 已经走了 viaRelayFailed，
    // 以前写成 `!px || conn.retried` 的那半截条件永远不生效（7.169 删掉）。
    if (!px) {
      cnt("dead");
      kickFlush(env, conn.id);
      cnt("eCloseD"); // 直连空关闭：目标站的问题，不算节点
      NodeStatsTable.nsEmptyClose(conn.node, false);
      // 非 CF 目标走到这里，说明「直连空关闭 + 池里没有能到非 CF 站的公共出口」：中继按
      // SNI 结构上就转不过去，跟 CF 目标的「done」不是同一件事，理由要分开（7.568）。
      this.endClient(clientSocket, conn.cf ? 1000 : 1011, conn.cf ? "done" : "non-cf unreachable");
      return;
    }
    conn.retried = true;
    conn.pxTries = 1;
    // 记住"这个站必须走中转"：6 小时覆盖一次浏览会话，真变回可直连也只是多走一跳。
    // 窗口读 SC.PX_LEARN —— 7.226 之前这里内联 6 * 3600e3，judge 里另有一份 21_600_000。
    // 上限用 SC.PX_MAX：以前这里手写一段「先清过期、再删最旧一条」，而 judge 写
    // 同一张表的两条路径完全绕过了它（7.182 统一成 trimAged，按最早过期先删）。
    RELAY_DEMAND.set(host, Date.now() + SC.PX_LEARN);
    trimAged(RELAY_DEMAND, SC.PX_MAX);
    logErr(`empty close -> proxyip ${px.host}`, host);
    if (checkTarget(px.host, px.port)) {
      this.endClient(clientSocket, 1011, "proxyip blocked");
      return;
    }
    try {
      const s3 = await SOCKET_DIALER.open(px.host, px.port, o.budget);
      stamp(conn, { node: px.host + ":" + px.port, via: "node" });
      await this.run(o, s3);
    } catch (e) {
      // 额度耗尽时 connect 根本没发出，不能把健康中继记成不可达（F1.1）
      if (isBudgetExhausted(e)) {
        this.endClient(clientSocket, 1011, "budget exhausted");
        return;
      }
      // 池子里能解析、但连不上：必须给这条中继记账，否则选择器会一直把它挑回来
      NodeStatsTable.nsFail(px.host + ":" + px.port);
      this.endClient(clientSocket, 1011, "proxyip failed");
    }
  }

  /**
   * 功能：非 CF 目标直连不通时的「通用出口」兜底 —— 从公共 SOCKS5 池里挑一条实测能到非 CF 站的代理。
   *
   * 为什么需要它：CF 中继只按 SNI 转发 CF 托管站点，非 CF 目标在直连被拒之后原本没有任何
   * 第二条路（唯一兜底 `tryProxyip` 对它是必败路径）。公共 SOCKS5 是通用出口，能把任意
   * 站点转出去。挑谁由 `SocksPool.best()` 决定：只有 `verify` 用非 CF 靶子
   * （`www.example.com:80` 的 HTTP 状态行）验过、且没到 TTL 的条目才算数 ——
   * 否则就是拿「能连上代理」冒充「能到目标站」，这正是 7.567 之前池子里 `ok` 恒等于 0 的原因。
   * @param {AttachOpts} o 本跳的选项
   * @returns {Promise<boolean>} true = 已经由 SOCKS5 接手（或已判死关连接），调用方不要再兜底
   */
  private async trySocks(o: AttachOpts): Promise<boolean> {
    const { env, conn, clientSocket, host, port, budget } = o;
    // 点名出口（`?s5=` / `?node=`）的连接不许被换成池子里的随机代理：出口 IP 变了用户看不出来
    if (o.pinOnly) return false;
    // 一条连接只试一次：直连腿和中继腿都走这里，重复试同一条代理只是白烧 connect 名额
    if (conn.socksTried) return false;
    conn.socksTried = true;
    // 池子在 isolate 里可能是空的：生产路径此前没有任何一处抓列表（只有面板 ?refill=1），
    // 所以第一次用到时「点火」预热 —— 但只挂 waitUntil、不 await：抓一轮是 8 个子请求、
    // 最慢 1–2 s，挡在用户请求前面会把补救链拖到十几秒。`ensure` 自带 10 分钟冷却，
    // 所以同一个 isolate 里后续连接会直接挑到条目，不会每条失败连接都点火一次。
    const row = SOCKS.candidate();
    if (!row) {
      if (!conn.socksWarm) {
        conn.socksWarm = true;
        conn.ctx.waitUntil(SOCKS.ensure(env, budget));
      }
      cnt("s5AutoNone"); // 池子空/没验出可用条目：不是这条连接的问题，单独记一笔好让面板看得出来
      return false;
    }
    const key = row.h + ":" + row.port;
    const t0 = Date.now();
    try {
      const s = await socks5Open(budget, { host: row.h, port: row.port }, { host, port });
      // 这次请求本身就是这条代理的验证：成功就把它记成「能到非 CF 站」，下一轮直接进 best()
      SOCKS.markOk(key, Date.now() - t0);
      cnt("s5Auto");
      stamp(conn, { node: key, via: "s5" });
      // 标成「补救跳的出口腿」：它回空时走 viaRelayFailed（换腿失败那一套记账），
      // 而不是再回 directEmpty —— 后者会重新挑同一条代理，形成回路。
      conn.retried = true;
      logErr(`direct empty -> socks5 ${key}`, host);
      await this.run(o, s);
      return true;
    } catch (e) {
      // 失败要推进冷却（`markFail` 加 fails）：公共代理存活以小时计，同一条十分钟内不该再被试
      SOCKS.markFail(key);
      cnt("s5AutoFail");
      logErr(`socks5 auto fail ${key}: ` + errMsg(e), host);
      // 额度耗尽时 connect 根本没发出：继续兜底也只是空转，直接判死
      if (isBudgetExhausted(e)) {
        this.endClient(clientSocket, 1011, "budget exhausted");
        return true;
      }
      return false;
    }
  }

}

