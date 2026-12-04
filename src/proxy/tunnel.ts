import { NODE_MEMORY } from "../core/node-memory";
import { ERROR_MEMORY } from "../core/client-memory";
import { TRAFFIC_MEMORY } from "../core/traffic-memory";
import type { Socket } from "cloudflare:sockets";
import { FIRST_BYTE_MS, WS_OPEN, closeQuietly, errMsg, safeSend, toU8 } from "../core/util";
import { logErr, rttMark } from "../nodes/metrics";
import { nsDecay, NodeStatsTable } from "../nodes/score";
import { cnt } from "../core/counter";
import { PEND, pendAdd } from "../store/pend";
import { doFetch } from "../store/meter-client";
import { relayIpOf } from "../core/relay-addr";
import { hotNote } from "../px/alive";
import type { Connection } from "./connection";

// 传输停滞判据：已开始下行后连续这么久没有新字节，就认定这一跳停住了（线上实测 15 s 足以区分）
/**
 * 功能：下行越过 64 KB 且这条连接走的是中继时，把中继记进热清单（每个连接一次）。
 *
 * 为什么记在这里：结算阶段 `conn.node` 可能已被清空（7.560 首版 `hotNote` 计数一直是 0），
 * 而 `write()` 是唯一确定还拿得到 `st.node` 的地方；只在首次越过 64 KB 时写一次，避免每块都打 KV。
 * @param st 连接状态。
 * @returns 无
 */
function noteHot(st: Connection): void {
  if (st.hotNoted || st.down < 65536) return;
  logErr(`hot dbg via=${st.via} node=${st.node || "-"} force=${st.forceRelayIp || "-"}`, st.host);
  st.hotNoted = true;
  const ip = relayIpOf(st.node);
  if (!ip) return;
  void hotNote(st.env, ip)
    .then(() => {
      cnt("hotNote");
      logErr(`hot note ${ip}`, st.host);
    })
    .catch(() => cnt("hotNoteFail"));
}
const DL_STALL_MS = 15000;
// 停滞检查粒度：5 s 一次，避免每块数据都取时钟
const DL_CHECK_MS = 5000;

/**
 * 功能：把上游数据流写回 WS（下游方向），流结束或出错时收尾。
 * @param ws 客户端 WS
 * @param reader 上游数据流
 * @returns 无
 */
export function pipeBack(
  sock: Socket,
  ws: WebSocketLike,
  st: Connection,
  onClose?: (gotData: boolean) => void | Promise<void>,
  firstByteMs: number = FIRST_BYTE_MS,
): void {
  // 首字节看门狗：黑洞出口会「连上但一个下游字节都不给」，pipeTo 的流一直挂着，
  // close/error 永不触发 ⇒ 补救链（换中继/直连兜底）不启动，客户端干等到 30s 定时器。
  // 10s 无下行就主动关 socket，让 close/catch 走 onClose(false) 启动补救。
  // firstByteMs 可注入，测试用极短值模拟；正常连接收到首字节或流结束立即撤销。
  let wd: ReturnType<typeof setTimeout> | null = null;
  let wdFired = false; // 本 hop 局部变量：递归重试挂新 socket 时会开新的 pipeBack 闭包，互不干扰
  const clearWd = (): void => {
    if (wd !== null) {
      clearTimeout(wd);
      wd = null;
    }
  };
  const armWd = (): void => {
    // 不看 notified：换路后 notified 仍是上一跳设的 true，但新 hop 仍需要看门狗。
    // 流一旦结束 close() 会 clearWd，所以正常收尾不会与看门狗竞态。
    if (!onClose || st.down > 0 || wdFired) return;
    const elapsed = st.tAttach ? Date.now() - st.tAttach : 0;
    wd = setTimeout(() => {
      wd = null;
      if (st.down > 0 || wdFired) return;
      wdFired = true;
      cnt("fbwd");
      // 关 socket 让 pipeTo 立即 settle：close()/catch() 会带着 down===0 走到 onClose(false)
      closeQuietly(sock);
    }, Math.max(0, firstByteMs - elapsed));
  };
  armWd();
  // 传输停滞看门狗（7.549）：首字节看门狗只覆盖「一个字节都没到」。已经传了几十 MB 之后
  // 上游不再吐数据时（线上 80MB/210MB 两轮分别停 77.3MB、120.0MB，`hb iso=` 卡在同一个值
  // 而心跳继续跑），pipeTo 挂在 flow control 上既不 close 也不 error ⇒ 客户端只看到 1006。
  // 这里在「已开始传输」后每 5 s 检查一次：连续 15 s 没有新字节就记一条证据并主动断开，
  // 让客户端的断点续传/重试立刻接手，而不是干等到平台超时（客户端侧只会看到「莫名断流」）。
  let dlAt = 0;
  let dlSeen = 0;
  let dlTimer: ReturnType<typeof setInterval> | null = null;
  const clearDl = (): void => {
    if (dlTimer !== null) {
      clearInterval(dlTimer);
      dlTimer = null;
    }
  };
  const armDl = (): void => {
    dlAt = Date.now();
    dlSeen = st.down;
    if (dlTimer !== null) return;
    dlTimer = setInterval(() => {
      // 有进展就重置基线；用 `!==` 而不是 `<`：字节数只增，看到相等才是真停了
      if (st.down !== dlSeen) {
        dlSeen = st.down;
        dlAt = Date.now();
        return;
      }
      if (Date.now() - dlAt < DL_STALL_MS) return;
      // 下行还不到 8 KB 就停住：这多半停在 TLS 握手/首个响应头（git 这类客户端会一直等
      // 服务端后续字节，而服务端以为已经发完）。这时关连接会把「还有救」变成「一定失败」，
      // 而且客户端自己就有超时；只有「已经传过大块数据又停住」才值得我们动手切断。
      if (st.down < 8192) return;
      clearDl();
      cnt("dlStall");
      // 把这一站记成「直连腿停过」：本次连接已经救不回来了，但下一次同站连接会改走中继腿
      TRAFFIC_MEMORY.markStall(st.host);
      logErr("dl stall down=" + Math.round(st.down / 1048576) + "MB", st.node || "");
      // 先关上游 socket 让 pipeTo 立刻 settle（close 会带 down>0 走 onClose(true)），
      // 再关客户端 WS：避免补救链在这个已经死掉的上游上继续挂着。
      closeQuietly(sock);
      try {
        ws.close(1011, "downlink stall");
      } catch (e) {
        void e;
      }
    }, DL_CHECK_MS);
  };
  // 调试心跳（hb=1）：每 3 秒往 DO 记一条空增量 + 一条 hb 证据。
  // 这是判定「断流到底是 isolate 被杀，还是平台只掐断了连接」的唯一办法：
  // 前者心跳与连接同时停在那一刻；后者心跳会在连接断掉之后继续往下走。
  // 只在显式 hb=1 时启用，正常流量零额外 DO 往返。
  if (st && st.debugBeat && st.env && st.id) {
    const hbEnv = st.env;
    const hbId = st.id;
    const loop = (async (): Promise<void> => {
      for (let i = 0; i < 80; i += 1) {
        await new Promise((r) => setTimeout(r, 3000));
        await doFetch(hbEnv, hbId, "https://meter/add", {
          method: "POST",
          body: JSON.stringify({ up: 0, down: 0, conns: 0, e: [{ t: Date.now(), m: `hb iso=${Math.round(TRAFFIC_MEMORY.egressBytes / 1048576)}MB`, tag: "hb" }] }),
          // 心跳失败本身不该影响连接，但「心跳停了」与「连接被掐」正是这个调试开关要区分的两件事：
          // 静默吞掉等于把 `hb=1` 的证据链也变成不可解释（7.500）。
        }).catch(() => cnt("hbFail"));
      }
    })();
    try {
      st.ctx.waitUntil(loop);
    } catch (e) {
      void loop;
    }
  }

  sock.readable
    .pipeTo(
      new WritableStream({
        async write(chunk) {
          // 取证分支（?lean=1）：不走任何记账与拷贝，只把字节原样推给客户端。
          // 与默认路径对比「断点字节数」，就能判断杀连接的是不是每消息的 CPU 开销。
          // 大响应自动走这条路（7.557）：平台按 CPU 结算，传过 4 MB 之后每字节的记账/拷贝
          // 都在花同一份预算（线上 exceededResources 的 CPU 恰好顶在 2.02 s）。
          if (st.debugLean) {
            const raw = chunk instanceof Uint8Array ? chunk : toU8(chunk);
            st.down += raw.length;
            noteHot(st);
            // 首字节看门狗必须撤销，否则 10 秒后它会把正在下载的连接掐掉（第一次 lean 对照
            // 就是被它杀在 8.9 秒 / 6.9 MB，与平台断流无关）；两个调用都是幂等的
            clearWd();
            if (dlTimer === null) armDl();
            // 首块仍要拼协议头（CONNECT 的 200 应答），否则客户端看到的第一段不是 TLS 记录
            if (st.header && !st.headerSent) {
              const merged = new Uint8Array(st.header.length + raw.length);
              merged.set(st.header, 0);
              merged.set(raw, st.header.length);
              if (!safeSend(ws, merged)) throw new Error("client gone");
              st.headerSent = true;
            } else if (!safeSend(ws, raw)) {
              throw new Error("client gone");
            }
            return;
          }
          const u8 = toU8(chunk);
          // 热路径：加字节 → 比阈值 → 发送。其余全在 tick 里（每 512 KB）
          st.down += u8.length;
          noteHot(st);
          // 第一次收到下行就启动停滞看门狗：此后每 5 s 检查一次有没有新字节
          TRAFFIC_MEMORY.egressBytes += u8.length; // 累计到 isolate 级：断点按连接看是随机的，按 isolate 看可能撞同一个数
          // 取证开关（?burn=MS）：每 512 KB 同步空转 MS 毫秒。若断点随 CPU 消耗等比提前，
          // 说明杀连接的是 CPU 限额；若断点（按字节）基本不变，说明与 CPU 无关。
          if (st.debugBurn > 0 && st.down - st.burnAt >= 524288) {
            st.burnAt = st.down;
            // 不能用 Date.now() 判时：Workers 在同步段里时钟是冻结的，while 判时会变成死循环
            // （7.426 实测：burn=1/2/8 全都在 512 KB 处被同一个死循环杀掉）。改成按迭代次数烧：
            // burn=1 约 20 万次简单循环，量级约 1 ms。
            let left = st.debugBurn * 200000;
            while (left > 0) {
              left -= 1;
            }
          }
          if (st.down > 0) {
            clearWd(); // 首字节到了：链路不是黑洞，撤销首字节看门狗
            if (dlTimer === null) armDl();
          }
          if (!st.ttfb && st.tAttach) st.ttfb = Date.now() - st.tAttach;
          if (st.down >= st.mark) {
            if (!(await st.tick(ws))) return;
          }
          if (st.header && !st.headerSent) {
            const merged = new Uint8Array(st.header.length + u8.length);
            merged.set(st.header, 0);
            merged.set(u8, st.header.length);
            // 发不出去就是客户端已经走了：立刻抛错让 pipeTo 收尾，
            // 别继续从上游搬数据（那是纯浪费，还会掩盖真实断点）
            if (!safeSend(ws, merged)) throw new Error("client gone");
            st.headerSent = true;
          } else if (!safeSend(ws, u8)) {
            throw new Error("client gone");
          }
          if (!st.markedOk) {
            st.markedOk = true;
            rttMark(st.id, st.ipTag, true);
          }
        },
        close() {
          clearWd(); // 流已结束：看门狗不再需要
          clearDl(); // 停滞看门狗同理：正常收尾不该再触发
          if (onClose && !st.notified) {
            // 只通知一次：pipe 的 error 路径也会走到同一个 onClose（见下面的 catch）
            st.notified = true;
            // onClose 是 async（可能再拨号 / attach）：这里必须接住 rejection，
            // 否则会在事件回调里变成 unhandled rejection，Workers 直接记 1101。
            try {
              Promise.resolve(onClose(st.down > 0)).catch((e) => {
                logErr("pipe close: " + errMsg(e), st.node || "");
              });
            } catch (e) {
              logErr("pipe close: " + errMsg(e), st.node || "");
            }
          } else {
            try {
              ws.close(1000, "done");
            } catch (e) {}
          }
        },
        abort() {
          closeQuietly(sock);
        },
      }),
    )
    .catch(async (err) => {
      // 每条异常收尾都留一条「搬到多少 / 多久 / WS 状态 / 是否已通知」的证据，并立刻推 DO：
      // 大文件断流到底是边缘或客户端先走（这条能落盘）还是 isolate 被资源限额杀掉
      // （catch 根本不执行 ⇒ 这条不会出现），只有这两者之差能区分。
      const endMs = st && st.tAttach ? Date.now() - st.tAttach : 0;
      logErr(
        `dl end ${st ? st.down : 0}B/${endMs}ms iso=${Math.round(TRAFFIC_MEMORY.egressBytes / 1048576)}MB rs=${ws ? ws.readyState : -1} n=${st && st.notified ? 1 : 0} e=${errMsg(err)}`,
        st && st.node ? st.node : "",
      );
      // 直接 await 一次强制上报，而不是 kickFlush：kick 走 setTimeout(0)，
      // 客户端已经走了以后这个 isolate 很可能等不到定时器就被回收，证据永远进不了 DO。
      // 而且必须先往账本登记一行 —— flush 的入口是「账本为空就早退」，
      // 没有这行 pending，错误环根本不会被拼进请求体（body.e）。
      if (st && st.env && st.id) {
        pendAdd(st.id, 0, 0);
        const sid = st.id;
        const senv = st.env;
        const push = (async () => {
          // 最可靠的一条先发：直接 POST 一次 /add，不经账本（单飞 / setTimeout / 早退都绕开）。
          // 7.420、7.421 两次 terminate 对照都没留下记录，说明账本那条路在「客户端刚走」时走不通。
          await doFetch(senv, sid, "https://meter/add", {
            method: "POST",
            body: JSON.stringify({ up: 0, down: 0, conns: 0, e: ERROR_MEMORY.rows.slice(-8) }),
            // 这条是「客户端刚走」时唯一可靠的上报路径（7.420/7.421 两次 terminate 对照都靠它）；
            // 失败必须留下痕迹，否则「没有错误可报」与「报了但没发出去」又变成同一件事（7.500）。
          }).catch(() => cnt("errPushFail"));
          await PEND.flush(senv, true, 1).catch(() => {});
          // 单飞期间这次会直接返回（只记 forceSkipped，补排又是 setTimeout）：
          // 再补一次，确保这一行真的发出去了。
          if (PEND.rows.size) await PEND.flush(senv, true, 1).catch(() => {});
        })();
        // 还要挂 waitUntil：客户端断开后这次请求随时可能结束，裸 await 拿不到执行机会
        // （7.420 线上 3 次 terminate 对照仍然 0 条记录，就是这一步缺的）。
        try {
          st.ctx.waitUntil(push);
        } catch (e) {
          await push;
        }
      }
      closeQuietly(sock);
      const clientGone = !ws || ws.readyState !== WS_OPEN;
      if (st && !st.notified) {
        if (clientGone) {
          // 客户端自己走了（切网 / 关标签 / 取消）：不是节点的问题，不记失败、不冻结。
          // 但必须留下「走到多少字节、跑了多久」的证据：大文件断流到底是边缘丢连接
          // 还是 isolate 被资源限额杀掉，只有这条记录能区分（后者连 catch 都不执行）。
          st.notified = true;
          cnt("ccut");
          const goneMs = st.tAttach ? Date.now() - st.tAttach : 0;
          logErr(`client gone ${st.down}B/${goneMs}ms iso=${Math.round(TRAFFIC_MEMORY.egressBytes / 1048576)}MB`, st.node || "");
          // 立刻推一次 DO：isolate 被回收时内存里的错误环会一起消失，只有落盘的才算证据
          if (st.env && st.id) {
            pendAdd(st.id, 0, 0);
            const push = (async () => {
              await PEND.flush(st.env, true, 1).catch(() => {});
              if (PEND.rows.size) await PEND.flush(st.env, true, 1).catch(() => {});
            })();
            try {
              st.ctx.waitUntil(push);
            } catch (e) {
              await push;
            }
          }
        } else if (st.down === 0 && onClose) {
          // 连上了却一个下行字节都没给就报错：与「上游正常关闭、零字节」（close 路径）
          // 是同一种可观察事实，必须走同一本账 —— attacher 的 onClose 会记 eCloseP、
          // 给 nsEmptyClose 降权、并换一条中继重试。7.245 之前这里什么都不做，于是
          // 「接受连接后立刻 RST」的节点既不计数也不降权，客户端只收到 1011。
          st.notified = true;
          Promise.resolve(onClose(false)).catch((e) => {
            logErr("pipe close: " + errMsg(e), st.node || "");
          });
        } else if (st.down > 0) {
          st.notified = true;
          st.failed = true;
          cnt("cut");
          if (st.node) {
            if (st.siteFail) {
              NodeStatsTable.nsSiteFail(st.node); // 站点侧：只轻记
            } else {
              // 中途断流是节点问题：只记 trafficFailW 的话 pFail/可用性完全看不到，
              // 节点过了 60 秒冻结又原样回到候选表。加 0.5 次失败权重（不走阶梯）。
              const sn = NodeStatsTable.nsGet(st.node),
                now = Date.now();
              nsDecay(sn, now);
              sn.failW = (sn.failW || 0) + 0.5;
              sn.fail = (sn.fail || 0) + 0.5;
              sn.trafficFailW = (sn.trafficFailW || 0) + 0.5;
              // 中途断流的节点先凉 60 秒；站点级试探不冻结（可能只是对这个站不行）
              if (!st.hostTrial) {
                sn.freeUntil = Math.max(sn.freeUntil || 0, now + 60000);
                NODE_MEMORY.rankCache.clear(); // 站点排行不能继续推荐刚断流的节点
                NodeStatsTable.invalidateRank();
              }
              sn.at = now;
            }
          }
        }
      }
      // 看门狗触发的黑洞：onClose(false) 已启动补救链，它会递归接新 socket 并复用同一个
      // clientSocket；此时若关掉客户端 WS，换到的新链路就无处回传，补救全白做。
      // 非看门狗场景保持原行为（真正的 pipe error 才关客户端）。
      clearDl(); // 流已 settle：无论走哪条收尾路径都要停掉停滞检查
      if (!clientGone && !wdFired) {
        try {
          // 握手尺寸（<8 KB）就报错的连接，多半是这条出口被目标站重置（CF 出站 v4/v6 混用），
          // 记成「这一站该走中继腿」，下一次同一站点换腿再试（下载场景由 7.550 负责补这一刀）。
          if (st.down < 8192) TRAFFIC_MEMORY.markStall(st.host);
          ws.close(1011, "pipe error");
        } catch (e) {}
      }
    });
}
