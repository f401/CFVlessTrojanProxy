// proxy 侧的决策入口：策略同层（`./policy`），不需要任何注入槽位。
import { decide as decidePolicy, HARD_DECISION_WHY } from "./policy";
import { currentFacts, factOnce } from "../facts/factflags";

/** 判定层的通道结论：要不要走中继，以及**走哪一条**。 */
export interface PxRoute {
  /** 这一条连接要不要走中继 */
  relay: boolean;
  /** 判定层挑中的中继 IP（`relay` 为假时是空串） */
  ip: string;
}

/**
 * 功能：问判定层「这条连接走哪条通道」。
 *
 * 为什么要把 IP 带出来（7.449）：7.441 之后判定层一直在算「该用哪条中继」——
 * 它按族的倍率（v4 ×1 / 未知 ×2 / v6 ×40）、站点证据、康复名额排序，
 * 但出口只回了一个布尔值，真正的拨号又交给 `SEL.current()` 的抽样器重挑一遍。
 * 于是**事实层与判定层对「挑哪条」的影响全部丢失**：`eg` 表里明明记着某条中继是 v6
 * 出口，抽样器照样按节点分数把它排前面（这就是 7.444–7.448 里
 * 「事实修好了、x.com 成功率不动」的真因：钉住 `?rx=` 能 6/6，自动挑就是 0/10）。
 *
 * @param request 原始请求（读 `cf-connecting-ip` 与 `?fx=` 事实开关）
 * @param host 目标站点名
 * @param cfHost 目标是否 CF 托管
 * @param wantPx 现状口径：这次要不要绕中继（session 的 `wantPx`）
 * @param level 策略生效级别：0 只影子统计、1 只硬规则、2 全生效
 * @param mode 传输模式（`tput` / `lat`）
 * @param directBlocked 本站点直连近期真的失败过（`RELAY_DEMAND` 学过）
 * @returns 通道结论（`relay` + 挑中的中继 IP）
 */
export function pxRoute(
  request: Request,
  host: string,
  cfHost: boolean,
  wantPx: boolean,
  level: number,
  mode = "tput",
  directBlocked = false
): PxRoute {
  const cip = request.headers.get("cf-connecting-ip") || "";
  // ?fx=none|all|eg,ps —— 只改这一条连接的事实开关，用来在同一条命令内交替做配对测量
  const fx = new URL(request.url).searchParams.get("fx");
  const facts = fx !== null ? factOnce(fx) : currentFacts();
  const out = decidePolicy({
    host,
    cfHost,
    clientV6: cip.includes(":"),
    legacyWantsRelay: wantPx,
    mode,
    facts,
    directBlocked,
  });
  const hard = HARD_DECISION_WHY.has(out.why);
  // CF 托管目标（x.com 这类）：直连与 CF 中继都是 CF→CF，客户端出口原样透传，
  // 只有非 CF 主机能改判。**只在判定层自己选了中继时**才把它硬生效：
  // 无条件的 `return true` 会把判定层的 `direct-ok` 一起盖掉 —— 那条分支要的证据是
  // 「隧道直连 5 分钟内真出过整页」（`VT.ok(host,"d")` + `vAt`），比任何静态规则都硬，
  // 而本地配对实测中继比直连差 4 个百分点（直连 30/30 vs 中继 26/30）。
  // 同一条件也放过 `http200` 与 `v6-cf-none`（没有中继候选可挑时直连是唯一的出口），
  // 但它们本来就不在 `hard` 里，所以只在 level === 2 时生效（level 1 只改硬规则）。
  if (cfHost && level >= 1 && out.via === "r") {
    return { relay: true, ip: String(out.ip || "") };
  }
  const on = level >= 2 || (level >= 1 && hard);
  const relay = on ? out.via === "r" : wantPx;
  // 判定层没被采信时它挑的 IP 也不能用：`relay` 为假时下游不该拿它当候选
  return { relay, ip: relay ? String(out.ip || "") : "" };
}

/**
 * 功能：只要布尔口径的旧调用点（测试与闸门断言）——「这条连接要不要走中继」。
 * @param request 原始请求
 * @param host 目标站点名
 * @param cfHost 目标是否 CF 托管
 * @param wantPx 现状口径：这次要不要绕中继
 * @param level 策略生效级别
 * @param mode 传输模式
 * @param directBlocked 本站点直连近期真的失败过
 * @returns 是否走中继（挑哪条由 `pxRoute` 给出）
 */
export function pxDecision(
  request: Request,
  host: string,
  cfHost: boolean,
  wantPx: boolean,
  level: number,
  mode = "tput",
  directBlocked = false
): boolean {
  return pxRoute(request, host, cfHost, wantPx, level, mode, directBlocked).relay;
}
