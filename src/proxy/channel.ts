// 通道盖章：`conn.via` / `conn.node` / `conn.cf` 三个字段的唯一写入点。
// 为什么要有这个文件：这三件事以前散在 7 处各自赋值（attacher ×2、fallback ×3、dialer ×1、region ×3），
// 结果「钉节点」那条路径没人写 `cf`，出口族学习静默失效了整整一版。结构上允许漏写，就一定会再漏。
// 现在只允许这里赋值，`tools/check-arch.js` 有对应门禁（除本文件外出现 `.via =` / `.cf =` 即失败）。
export interface Stampable {
    /** 这一跳走的是什么：直连 / CF 中继（node）/ IPv6 兜底（`Connection` 里是宽类型字符串，这里跟随） */
    via: string;
    /** 中继键 `ip:port`，直连与 v6 时为空串 */
    node: string;
    /** 目标是否 CF 托管（决定出口族事实能不能落库） */
    cf: boolean;
}

/** 要盖的章：只写传入的字段，其余保持原样（避免把 classify 的结果清掉） */
export interface StampInput {
    /**
     * 通道类型。
     * `s5` 是 7.568 新增的第四条腿：非 CF 目标直连被拒后改走公共 SOCKS5 通用出口。
     */
    via?: "node" | "v6" | "direct" | "s5";
    /** 中继键 */
    node?: string;
    /** 目标是否 CF 托管 */
    cf?: boolean;
}

/**
 * 功能：把「这一跳走的是哪条通道」写到连接上，值本身由调用方从决策里抄。
 * @param conn 目标连接（只要有三个字段即可，做成结构类型以免与 `Connection` 循环依赖）
 * @param d 要写的字段；未传的保持原值
 * @returns 无
 */
export function stamp(conn: Stampable, d: StampInput): void {
    if (d.via !== undefined) conn.via = d.via;
    if (d.node !== undefined) conn.node = d.node;
    if (d.cf !== undefined) conn.cf = d.cf;
}
