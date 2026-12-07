import { dec, uuidFromBytes } from "../core/util";

// 用户表相关（7.468 起实现在 ./users）：这里再导出一次，调用方的 import 路径保持不变
export { USERS, USERS_TTL, UserCache, UserIndex, RE_UUID, invalidateUsers, loadUsers, saveUsers } from "./users";

/**
 * 功能：把用户在地区面板勾选的配置写回托管用户表 —— admin 的 op=config 与用户自助面板共用。
 *
 * 为什么要抽出来：这两处做的是同一件事（校验用户 → 归一化地区/节点数/目标站 →
 * 复制成托管记录 → 覆盖写回）。以前只有 admin 里一份，自助面板若照抄，两边对
 * 「env 用户转托管」「字段缺省」「非法地区码」的处理迟早漂移。这里是纯函数：
 * 只算新的用户列表、不碰 KV，写回由调用方 saveUsers 完成 —— 单测不必桩 KV。
 * @param cur 当前用户表（loadUsers 的结果）
 * @param target 要改的用户 id
 * @param regions 勾选的地区码（原始，函数内归一化）
 * @param topN 每区节点数（原始，函数内夹到 1–8）
  * @param targetHost 目标站（原始，函数内截断到 253）
  * @param pinnedNodes 面板勾选的具体节点（可选，不传保留原值；host:port 格式）
 * @returns 成功时返回新的托管用户列表；用户不存在时返回错误
 */
export function regionConfigList(
  cur: Auth,
  target: string,
  regions: string[],
  topN: number,
  targetHost: string,
  pinnedNodes?: string[],
): { ok: true; list: UserRec[] } | { ok: false; err: string } {
  const id = String(target || "").toLowerCase();
  const src = cur.list.find((x) => x.id === id);
  if (!src) return { ok: false, err: "用户不存在" };
  // 地区码：大写 + 字母数字 2–8 位，最多 32 个；空数组=清除选择（saveUsers 会落空字段）
  const rawRegions = regions
    .map((x) => String(x).trim().toUpperCase())
    .filter((x) => /^[A-Z0-9]{2,8}$/.test(x))
    .slice(0, 32);
  const count = Math.max(1, Math.min(8, Number(topN) || 3));
  const host = String(targetHost || "").slice(0, 253);
  // 只回写托管用户：env 静态用户不该被整份覆盖；本用户是例外（改成托管写回 KV）
  let list = cur.list.filter((x) => x.managed).map((x) => ({ ...x }));
  const prev = list.find((x) => x.id === id);
  const row: UserRec = {
    id: src.id,
    pwd: prev ? prev.pwd : src.pwd,
    note: prev ? prev.note : src.note,
    enabled: prev ? prev.enabled : src.enabled,
    managed: true,
    ts: Date.now(),
    regions: rawRegions,
    regionTopN: count,
    targetHost: host,
    // 面板勾选的具体节点：传了就归一化写回（空=清空），没传（admin 旧表单）则保留原值
    pinnedNodes: pinnedNodes === undefined
      ? (prev?.pinnedNodes || [])
      : pinnedNodes.map((x) => String(x).trim().slice(0, 128)).filter((x) => /^[^\s]+:\d+$/.test(x)).slice(0, 24),
  };
  list = list.filter((x) => x.id !== id);
  list.push(row);
  return { ok: true, list };
}

/* ==================================================================
 * §4  协议侦测与解析
 * ================================================================== */



/**
 * 把两种协议里含义不同的地址类型字节归一化成 VLESS 语义。
 * @param {'vless'|'trojan'} proto 协议名
 * @param {number} atyp 原始地址类型字节
 * @returns {string|null} v4 / dom / v6 三个标签之一；识别不了回 null
 * （返回的不是数字 atyp：数字是线协议里的字节，标签是给人读的）
 */
export function normAtyp(proto: string, atyp: number): string | null {
  if (proto === "vless") {
    return atyp === 1 ? "v4" : atyp === 2 ? "dom" : atyp === 3 ? "v6" : null;
  }
  return atyp === 1 ? "v4" : atyp === 3 ? "dom" : atyp === 4 ? "v6" : null;
}

/**
 * 从首包中解析目标地址（IPv4 / 域名 / IPv6）。
 * @param {Uint8Array} u8 首包
 * @param {number} off 地址字段起始偏移
 * @param {string} kind normAtyp 归一化后的标签（v4 / dom / v6）
 * @returns {{host: string, next: number}|{err: string}} 成功给地址与下一字段偏移，失败给错误文案
 * （端口不在这里读：VLESS 的端口在地址之前、Trojan 的在之后，各自解析器按自己的顺序取）
 */
export function readAddr(u8: Uint8Array, off: number, kind: string): AddrOk | AddrErr {
  // 三种 atyp：v4 定长 4 字节、域名 1 字节长度 + n 字节、v6 定长 16 字节；
  // 任何越界都只回「地址截断」，上层据此直接拒掉，不做部分解析
  if (kind === "v4") {
    if (u8.length < off + 4) return { err: "地址截断" };
    return {
      host: `${u8[off]}.${u8[off + 1]}.${u8[off + 2]}.${u8[off + 3]}`,
      next: off + 4,
    };
  }
  if (kind === "dom") {
    if (u8.length < off + 1) return { err: "地址截断" };
    const n = u8[off];
    if (u8.length < off + 1 + n) return { err: "地址截断" };
    return { host: dec.decode(u8.subarray(off + 1, off + 1 + n)), next: off + 1 + n };
  }
  if (kind === "v6") {
    if (u8.length < off + 16) return { err: "地址截断" };
    // v6 展开成 8 组十六进制（不压缩 ::）：下游只把它当字符串键/SNI 用，不需要标准写法
    const p = [];
    for (let i = 0; i < 8; i++) p.push(((u8[off + i * 2] << 8) | u8[off + i * 2 + 1]).toString(16));
    return { host: p.join(":"), next: off + 16 };
  }
  return { err: "不支持的地址类型" };
}

/**
 * 解析 VLESS 请求头并校验 UUID。
 * @param {Uint8Array} u8 客户端首包
 * @param {object} auth loadUsers 的返回值
 * @returns {{ok: boolean, id?: string, host?: string, port?: number, udp?: boolean, offset?: number, ver?: number, err?: string}} 解析结果
 */
export function parseVLESS(u8: Uint8Array, auth: Auth): ParseResult {
  if (u8.length < 24) return { ok: false, err: "VLESS 头部过短" };

  const ver = u8[0];
  // 头部布局：1 字节版本 + 16 字节 UUID + 1 字节选项长度 + 选项，之后才是命令/端口/地址
  const uuid = uuidFromBytes(u8.subarray(1, 17));
  if (!auth.uuids.has(uuid)) return { ok: false, err: "鉴权失败", id: uuid };

  // 选项区只按长度跳过：里面是 flow/encryption 之类的协商字段，本代理不解释
  const optLen = u8[17];
  let off = 18 + optLen;
  if (u8.length < off + 1) return { ok: false, err: "VLESS 选项截断" };

  // 命令 1=TCP、2=UDP；随后 2 字节大端端口 + 1 字节 atyp
  const cmd = u8[off++];
  if (u8.length < off + 3) return { ok: false, err: "VLESS 头部不完整" };

  const port = (u8[off] << 8) | u8[off + 1];
  off += 2;
  const atyp = u8[off++];

  // atyp 先归一化再解析：VLESS 与 Trojan 对同一含义用了不同的数字（尤其域名是 2/3），交给 normAtyp 统一
  const kind = normAtyp("vless", atyp);
  if (!kind) return { ok: false, err: "不支持的地址类型" };
  const a = readAddr(u8, off, kind);
  if (a.err !== undefined) return { ok: false, err: a.err };

  const udp = cmd === 2;
  if (cmd !== 1 && cmd !== 2) return { ok: false, err: "不支持的命令" };

  return {
    ok: true,
    proto: "vless",
    id: uuid,
    udp,
    host: a.host,
    port,
    offset: a.next,
    ver,
  };
}

/**
 * 解析 Trojan 请求头并用 SHA-224(密码) 校验。
 * @param {Uint8Array} u8 客户端首包
 * @param {object} auth loadUsers 的返回值
 * @returns {{ok: boolean, id?: string, host?: string, port?: number, udp?: boolean, offset?: number, err?: string}} 解析结果
 */
export function parseTrojan(u8: Uint8Array, auth: Auth): ParseResult {
  if (u8.length < 61) return { ok: false, err: "Trojan 头部过短" };

  // 头部布局：56 字节密码摘要（SHA-224 的十六进制）+ CRLF，之后是命令/地址/端口/CRLF
  const hash = dec.decode(u8.subarray(0, 56)).toLowerCase();
  const id = auth.trojan.get(hash);
  if (!id) return { ok: false, err: "鉴权失败" };

  // 58 = 56 字节摘要 + 2 字节 CRLF；从这里开始读命令字节
  let off = 58;
  const cmd = u8[off++];
  const atyp = u8[off++];

  const kind = normAtyp("trojan", atyp);
  if (!kind) return { ok: false, err: "不支持的地址类型" };
  const a = readAddr(u8, off, kind);
  if (a.err !== undefined) return { ok: false, err: a.err };
  off = a.next;

  if (u8.length < off + 2) return { ok: false, err: "Trojan 头部不完整" };
  const port = (u8[off] << 8) | u8[off + 1];
  off += 2;

  // Trojan 用尾部 CRLF 标记头部结束；缺了说明客户端协议不对，直接拒，别把后面的数据当头部继续读
  if (u8.length < off + 2 || u8[off] !== 0x0d || u8[off + 1] !== 0x0a) {
    return { ok: false, err: "Trojan 缺少结尾 CRLF" };
  }
  off += 2;

  // 命令：1=CONNECT(TCP)、3=UDP ASSOCIATE
  const udp = cmd === 3;
  if (cmd !== 1 && cmd !== 3) return { ok: false, err: "不支持的命令" };

  return { ok: true, proto: "trojan", id, udp, host: a.host, port, offset: off };
}

/* ==================================================================
 * §5  出口策略与拨号
 * ================================================================== */

// 危险端口：邮件滥发、数据库、远程桌面、SMB 等


/** 首帧解析的结构化结果：成功给出目标与偏移，失败只给出原因（一律由调用方回 400 并记 noAuth） */
export type FrameResult =
  | { ok: true; id: string; host: string; port: number; proto: string; ver?: number; udp: boolean; udpTrojan: boolean; offset: number }
  | { ok: false; err: string };

/**
 * 功能：把首帧（VLESS / Trojan 头）解析成目标或失败原因 —— **纯函数式**，不做 I/O、不动账本、不关连接。
 *
 * 为什么单独成类：会话原先把「选协议、解析、回 400、记 noAuth、写 st.id/st.host、statBump、rttLearn、
 * checkTarget、设置 VLESS 响应头」全部塞在一个 parseHead 里，任何一条顺序错了都要靠通读才能发现（v7.187
 * 那种「先记统计后判目标」的错就是这样漏进去的）。这里只回答「这帧是什么」，副作用留给调用方按顺序做。
 */
export class FirstFrame {
  /**
   * 功能：判这一帧属于哪套协议（不解析目标）。
   *
   * 为什么单独给一个：诊断与单测要先知道「这一帧该按哪套规则解」，而 `read()`
   * 在鉴别之前就要求用户表齐全、失败还要区分 400 与 1011，拿它做分类太重。
   * @param u8 首帧内容
   * @returns `vless` 或 `trojan`
   */
  kindOf(u8: Uint8Array): "vless" | "trojan" {
    // Trojan 的指纹是「56 个十六进制字符 + CRLF」；VLESS 的版本号在实践中是 0，
    // 所以不能用首字节判（第一版就是这么写的，把真实 VLESS 全判成了 Trojan）
    if (u8.length < 58 || u8[56] !== 0x0d || u8[57] !== 0x0a) return "vless";
    for (let i = 0; i < 56; i++) {
      const c = u8[i];
      const hex = (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
      if (!hex) return "vless";
    }
    return "trojan";
  }

  /**
   * 功能：解析首帧。
   * @param u8 首帧内容
   * @param users 用户表（鉴权与 Trojan 密码摘要都在里面）
   * @returns 目标或失败原因；失败一律由调用方回 400 并记 noAuth —— 协议错与鉴权失败不做分流，
   * 因为两者对客户端都只能回同一个 400，硬分流只会制造一座假仪表（parseHead 里读不到 bad）。
   */
  read(u8: Uint8Array, users: Auth): FrameResult {
    // 与 `kindOf()` 用同一判据：只有「56 hex + CRLF」才是 Trojan
    const hard = this.kindOf(u8) === "vless" ? parseVLESS(u8, users) : parseTrojan(u8, users);
    if (hard.ok === false) return { ok: false, err: hard.err };
    return {
      ok: true,
      id: hard.id,
      host: hard.host,
      port: hard.port,
      proto: hard.proto,
      ver: hard.ver,
      udp: !!hard.udp,
      udpTrojan: hard.proto === "trojan",
      offset: hard.offset,
    };
  }
}

