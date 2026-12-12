// 中继地址解析：`host:port` / `[v6]:port` / 裸 IPv6 一律由这里拆。
import { cnt } from "./counter";
//
// 7.361 之前这个文件叫 `http80.ts`，因为它还装着「明文 HTTP/80 探测」那份实现；那份实现
// 本质就是一种探测传输，已并入 `src/core/transport.ts` 的 `Http80Transport`（注册名
// `http80`），于是本文件只剩地址解析 —— 名字与内容对不上，改叫 `relay-addr.ts`。

/**
 * 功能：把 `host:port` 拆成主机与端口，认裸 IPv6 与 `[v6]:port` 两种写法。
 *
 * 为什么不能 `split(":")`：IPv6 字面量本身就带冒号，`2a06:98c0::1:443` 会被拆成
 * host=`2a06`、port=`98c0`（→ 80），探测打到完全不相干的主机上。中继列表里的地址
 * 来自客户端与公开源，不能假定是 IPv4。
 * @param raw `host:port` / `[v6]:port` / 裸 host
 * @param defPort 没写端口时的默认端口
 * @returns 主机与端口
 */
export function splitRelay(raw: string, defPort: number): [string, number] {
  const s = String(raw || "").trim();
  if (!s) return ["", defPort];
  // 方括号写法：[v6]:port
  if (s.startsWith("[")) {
    const br = s.lastIndexOf("]");
    if (br > 0) {
      const port = Number(s.slice(br + 1).replace(/^:/, ""));
      return [s.slice(1, br), port > 0 ? port : defPort];
    }
  }
  const i = s.lastIndexOf(":");
  if (i < 0) return [s, defPort];
  const head = s.slice(0, i);
  const tail = s.slice(i + 1);
  // 冒号后不是纯数字 = 没有端口；冒号前还有冒号 = 裸 IPv6（整串是主机）
  if (!/^\d{1,5}$/.test(tail) || head.includes(":")) return [s, defPort];
  const port = Number(tail);
  return [head, port > 0 ? port : defPort];
}

/**
 * 功能：从 `host:port` / `[v6]:port` / 裸 host 里取出 IP 部分（中继表的键）。
 *
 * 为什么要有它：`ipOf` 这类解析在中继健康表与选路里各写过一份，一份带 `i > 0` 守卫、
 * 一份写成 `slice(0, lastIndexOf(":"))`（键没有冒号时会吃掉最后一个字符），
 * 于是同一张判定表的键在两处对不上；方括号 IPv6 也只有这里统一去掉方括号。
 * @param node 节点或中继地址
 * @returns 不含方括号与端口的 IP；空串原样返回
 */
export function relayIpOf(node: string): string {
  const raw = String(node || "").trim();
  const [host] = splitRelay(raw, 443);
  // 观测「拆不出来的形态」而不是猜：`keyOf` 对 IPv6 主机产出的是无方括号键（`2a06:98c0::1:443`），
  // 而 `[2a06:98c0::1]:443` 与裸 `2a06:98c0::1` 在 splitRelay 眼里都是「整串是主机」。
  // 前者是要修的键写法，后两者本来就该原样返回 —— 三者在字符串上无法可靠区分，
  // 所以这里只记次数（`relayKeyAmbiguous`），留证据给键规范化的那一版（docs/LIMITS.md §N）。
  if (host === raw && raw.includes(":")) cnt("relayKeyAmbiguous");
  return host;
}

/**
 * 功能：解析一条 `env.nodes` 记录（host:port[:tls[:name]] / [v6]:port... / 裸 IPv6）。
 *
 * 为什么不能统一 split(":")：IPv6 字面量含多个冒号，拆开后 host 会变成第一段、
 * 端口变成十六进制片段，入口被静默改成错误地址。方括号写法先按 `]` 切开地址与尾段；
 * 裸 IPv6 用「含 :: 或段数 > 4」识别，只认末尾可选 :tls[:name]，端口用默认值。
 * @param raw 一条配置记录
 * @param defPort 没写端口时的默认值
 * @returns 入口节点；坏行返回 null 由调用方回落默认端口
 */
export function parseNodeLine(raw: string, defPort: number): { host: string; port: number; tls: boolean; name: string } | null {
  // 空行直接拒绝，调用方会把整批坏行回落到默认端口。
  const text = String(raw || "").trim();
  if (!text) return null;
  // 方括号写法：地址在 ] 前，端口/tls/name 在 ] 后。
  if (text.startsWith("[")) {
    const br = text.lastIndexOf("]");
    if (br > 0) {
      // 尾段第一个若是纯数字就是端口，否则 entry 形如 [v6]:tls:name。
      const tail = text.slice(br + 1).replace(/^:/, "").split(":");
      const withPort = /^\d+$/.test(tail[0] || "");
      const addr = withPort ? text.slice(0, br + 1) + ":" + tail[0] : text.slice(0, br + 1);
      const [host, port] = splitRelay(addr, defPort);
      const shift = withPort ? 1 : 0;
      const tls = /^(tls|1|true)$/i.test(tail[shift] || "");
      const name = tail[shift + 1] || host;
      return host && port ? { host, port, tls, name } : null;
    }
  }
  const p = text.split(":");
  // 含 :: 或超过 4 段 = 裸 IPv6；末段数字可能是地址本身，不能当端口。
  if (text.includes("::") || p.length > 4) {
    // 默认整串是主机；只有末尾确实写着 tls/1/true 才剥掉尾部字段。
    let host = text;
    let tls = false;
    let name = text;
    if (/^(tls|1|true)$/i.test(p[p.length - 1] || "")) {
      host = p.slice(0, -1).join(":"); tls = true; name = host;
    } else if (p.length > 2 && /^(tls|1|true)$/i.test(p[p.length - 2] || "")) {
      host = p.slice(0, -2).join(":"); tls = true; name = p[p.length - 1];
    }
    return host ? { host, port: defPort, tls, name } : null;
  }
  // IPv4 域名/字面量：端口必须是正数，tls/name 都是可选尾段。
  const host = p[0];
  const port = Number(p[1]);
  const tls = /^(tls|1|true)$/i.test(p[2] || "");
  const name = p[3] || host;
  return host && port ? { host, port, tls, name } : null;
}
