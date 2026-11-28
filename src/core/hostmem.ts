import { SC } from "./const";

/**
 * 功能：把「值是最早使用时间」的按站点表压回上限，防止客户端可控的站点名把内存撑大。
 *
 * 为什么需要：`JUDGE.memory.bigByHost/bigChan`、`DIALER.cfHost`、`VT_SYNC.sent` 的键都是客户端
 * 请求里的目标站点名（`CONNECT`/ClientHello 带过来的），不是有限集合。一个长期
 * 存活的 isolate 见够几万个不同站点就会一直涨，而且没有任何一条读路径会因此报错，
 * 只有内存水位慢慢上去。`Policy.pin/seq` 在 7.140 已经这样处理过，这里把同一套
 * 规则抽出来给其余几张表复用。
 * @param m 目标表（值越小 = 越旧 / 越早过期）
 * @param cap 最多保留几行，默认 `SC.HOST_MEM_MAX`
 * @returns 无
 */
export function trimAged<K>(m: Map<K, number>, cap: number = SC.HOST_MEM_MAX): void {
  const over = m.size - cap;
  if (over <= 0) return;
  // 值升序 = 最旧在前：按顺序删掉超出的那几条，剩下的就是最近活跃的
  const byAge = [...m.entries()].sort((a, b) => a[1] - b[1]);
  for (let i = 0; i < over && i < byAge.length; i++) m.delete(byAge[i][0]);
}

/**
 * 功能：删掉「值是过期时刻」的表里已经过期的键。
 *
 * 与 `trimAged` 的区别：那种表的值是**过去**的时间戳（越大越新），这种表的值是
 * **未来**的时间戳（越小越早过期）；判断过期必须 `<= now`，不能按大小排序混用。
 * @param m 目标表（值 = 过期时刻的毫秒时间戳）
 * @param now 当前时间，默认 `Date.now()`
 * @returns 删掉的行数
 */
export function dropExpired<K>(m: Map<K, number>, now: number = Date.now()): number {
  let n = 0;
  for (const [k, exp] of m) {
    if (exp <= now) {
      m.delete(k);
      n += 1;
    }
  }
  return n;
}

// 目标站 → 走不走 proxyip 的策略。
//
// 背景：Cloudflare 托管的站点（x.com / twitter.com 等）从 Worker 里直连会被自家边缘
// 当成回环，典型表现是「首个 TLS 记录被静默丢弃（0 字节关闭）」或「偶发 403」。
// 这类站点的正确做法是**一开始就走 proxyip**，不要先赌一次直连：
//   · 赌输的代价是用户看到的第一屏白等 0.3~1s 甚至超时；
//   · 而 proxyip 这一跳本身对 CF 托管站是等效的（SNI 由客户端 TLS 携带）。
//
// 策略（v6.45 起不再写死域名）：
//   ① 通用判据：目标解析到 Cloudflare 网段 → 一开始就走中转（isCfHost，见 proxy/dial.ts）；
//   ② 失败学习：直连 0 字节关闭过的站点，6 小时内直接走中转（RELAY_DEMAND）；
//   ③ 手动覆盖：pxHosts 名单 / "*" 全开 / 空串只用 ① ②；
//   ④ 调试参数：?px=1 强制中转，?px=0 强制直连。


/**
 * 解析生效的中转名单。
 * @param {object} env Worker 环境
 * @returns {string[]} 域名数组（已小写、去空项）
 */
export function pxHostList(env: Env): string[] {
  const raw = env.pxHosts;
  // 未配置 → 空名单：是否走中转由「目标是否 CF 托管」和失败学习决定
  if (raw === undefined || raw === null) return [];
  const out: string[] = [];
  for (const part of String(raw).split(",")) {
    const h = part.trim().toLowerCase().replace(/\.$/, "");
    if (h) out.push(h);
  }
  return out;
}

/**
 * 这个目标是否属于「必须先走中转」。
 * @param {object} env Worker 环境
 * @param {string} host 目标域名/IP
 * @returns {boolean} 命中名单返回 true
 */
export function isPxHost(env: Env, host: string): boolean {
  if (!host) return false;
  const h = host.toLowerCase().replace(/\.$/, "");
  for (const d of pxHostList(env)) {
    if (d === "*") return true;
    if (d.startsWith(".")) {
      // 只匹配子域：.x.com 命中 www.x.com，不命中 x.com
      if (h.endsWith(d)) return true;
      continue;
    }
    // 普通条目：既匹配自身，也匹配它的子域（x.com 命中 x.com / www.x.com）
    if (h === d || h.endsWith("." + d)) return true;
  }
  return false;
}

