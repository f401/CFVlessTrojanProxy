import { cnt } from "../core/counter";
import { VERSION, errMsg } from "../core/util";

/** KV 写入观测与额度冷却；只记录本 isolate 的写请求结果。 */
export class KvWriteState {
  /** 累计 KV 写次数（诊断：免费计划每天有额度） */
  writes = 0;
  /** 最近一次写的结果：ok=null 表示还没写过；quota=true 表示配额耗尽（`quotaAt` 起冷却） */
  status: { ok: boolean | null; key: string; at: number; err?: string; quota?: boolean; quotaAt?: number } = { ok: null, key: "", at: 0 };
}

/** KV 写入状态所有者。 */
export const KV_WRITES = new KvWriteState();
import { seal, unseal } from "./crypto";

/* KV 读写：所有 KV 访问的唯一入口 */

export async function kvGet<T = unknown>(env: Env, key: string): Promise<T | null> {
  if (!env || !env.STATS) return null;
  let raw = null;
  try {
    raw = await env.STATS.get(key);
  } catch (e) {
    return null;
  }
  return (await unseal(env, raw)) as T | null;
}

/**
 * 严格读取：KV 读失败时抛错，而不是伪装成"空值"。
 * 落盘前必须先读旧值（seed / snap）：读失败就当空对象再写，会把别的
 * isolate 的数据整份覆盖掉，所以这两处必须能区分"空"和"读不到"。
 */
export async function kvGetStrict<T = unknown>(env: Env, key: string): Promise<T | null> {
  if (!env || !env.STATS) return null;
  const raw = await env.STATS.get(key);
  if (raw == null) return null;
  const val = (await unseal(env, raw)) as T | null;
  // 有原始值却解不出来（损坏 / KEK 变了）：当成读失败，别让调用方拿空表覆盖
  if (val == null) throw new Error("kv unseal failed: " + key);
  return val;
}

/**
 * 严格读取 + 机房级缓存：冷启动读放大的解药。
 *
 * 为什么要多这一层（7.472）：线上每小时约 550 个请求、约 535 次 KV 读 —— 折算下来
 * 几乎「每个请求都是一次冷启动」（`px:seed`、`px:pool:<gen>`、`snap` 各读一次）。
 * 这些值都是「大家共享、变化很慢」的文档，用 Cache API 放在机房级别，isolate 被
 * 回收也不丢：命中时省掉一次 KV 读（免费计划每天 10 万次读额度），也省掉 KV 的往返延迟。
 *
 * 语义与 `kvGetStrict` 一致：读不到返回 null，读到但解不开（损坏 / KEK 变了）抛错，
 * 绝不能把「解不开」当成「空表」让调用方去覆盖别人写的数据。
 * @param env Worker 环境
 * @param key KV 键
 * @param maxAgeSec 机房缓存的有效秒数（超过就回源）
 * @returns 反序列化后的值；键不存在返回 null；解不开抛错
 */
export async function kvGetStrictCached<T = unknown>(env: Env, key: string, maxAgeSec: number): Promise<T | null> {
  if (!env || !env.STATS) return null;
  const url = edgeUrl(key);
  const cache = edgeCache();
  let raw: string | null = null;
  if (cache) {
    try {
      const hit = await cache.match(new Request(url));
      // 自己记缓存时刻：Cache API 的 `age` 头在 Workers 里不可靠，过期判断按写入时的戳
      const at = hit ? Number(hit.headers.get("x-edged-at") || 0) : 0;
      if (hit && at && Date.now() - at < maxAgeSec * 1000) {
        raw = await hit.text();
        cnt("kvEdgeHit");
      } else cnt("kvEdgeMiss");
    } catch (e) {
      // 缓存读失败不致命：下面照样回源 KV
      cnt("kvEdgeFail");
    }
  }
  if (raw == null) {
    raw = await env.STATS.get(key);
    if (raw != null && cache) {
      try {
        await cache.put(
          new Request(url),
          new Response(raw, { headers: { "x-edged-at": String(Date.now()), "cache-control": `max-age=${maxAgeSec}` } }),
        );
      } catch (e) {
        cnt("kvEdgeFail");
      }
    }
  }
  if (raw == null) return null;
  const val = (await unseal(env, raw)) as T | null;
  // 有原始值却解不出来（损坏 / KEK 变了）：当成读失败，别让调用方拿空表覆盖
  if (val == null) throw new Error("kv unseal failed: " + key);
  return val;
}

/**
 * 功能：把 KV 键拼成缓存 URL（带脚本版本，部署换版本即整体失效）。
 * @param key KV 键
 * @returns 缓存 URL
 */
function edgeUrl(key: string): string {
  return "https://kv-edge.local/" + VERSION + "/" + encodeURIComponent(key);
}

/** Cache API 的最小接口（Node 里没有，测试直接走回源）。 */
interface EdgeCacheLike {
  /**
   * 功能：查缓存。
   * @param req 缓存键对应的请求
   * @returns 命中的响应，未命中是 undefined
   */
  match(req: Request): Promise<Response | undefined>;
  /**
   * 功能：写缓存。
   * @param req 缓存键对应的请求
   * @param resp 要缓存的响应
   * @returns 无
   */
  put(req: Request, resp: Response): Promise<void>;
}

/**
 * 功能：取 Cache API 的 `caches.default`，环境没有就返回 null。
 * @returns 可用的机房缓存，或 null
 */
function edgeCache(): EdgeCacheLike | null {
  const holder = globalThis as unknown as { caches?: { default?: EdgeCacheLike } };
  const c = holder.caches?.default;
  return c && typeof c.match === "function" && typeof c.put === "function" ? c : null;
}

/**
 * 功能：写 KV 后清掉机房缓存里的同一键（下一个冷 isolate 不会读到旧值）。
 * @param key KV 键
 * @returns 无
 */
async function edgeDrop(key: string): Promise<void> {
  const cache = edgeCache();
  if (!cache) return;
  try {
    const req = new Request(edgeUrl(key));
    const holder = cache as unknown as { delete?: (r: Request) => Promise<boolean> };
    if (typeof holder.delete === "function") await holder.delete(req);
  } catch (e) {
    cnt("kvEdgeFail");
  }
}

/** 功能：kvSet 是薄包装，直接委托 kvPut。@param env Env。@param key string。@param obj unknown。@param opts? { expirationTtl?: number }。@returns 转发 kvPut 的返回值（Promise<void>） */
export async function kvSet(env: Env, key: string, obj: unknown, opts?: { expirationTtl?: number }): Promise<void> {
  const ok = await kvPut(env.STATS, key, await seal(env, obj), opts);
  // 写成功就必须让缓存失效，否则同一个机房会继续用旧值读到 TTL 到期
  await edgeDrop(key);
  return ok;
}

/**
 * 功能：写 KV（吞掉异常，KV 故障不能让请求失败）。
 * @param kv KV 绑定
 * @param key 键
 * @param val 字符串值
 * @param opts 可选 TTL
 * @returns 无
 */
export async function kvPut(kv: KVNamespace, key: string, val: string, opts?: { expirationTtl?: number }) {
  // 10048 = 当日写额度耗尽。既然写不进去，10 分钟内别再试，
  // 免得每个连接都白跑一次 KV 调用并刷日志。
  // 注意：熔断期必须"抛错"而不是静默返回 —— 调用方（flushSnap 等）
  // 是靠 catch 判断写失败的，静默返回会让它以为写成功，直接把内存里的
  // 统计清空，配额耗尽期间的数据就真丢了。
  if (KV_WRITES.status && KV_WRITES.status.quota && Date.now() - (KV_WRITES.status.quotaAt || 0) < 10 * 60000) {
    const e = new Error("kv quota breaker: " + key);
    (e as Error & { breaker?: boolean }).breaker = true;
    throw e;
  }
  KV_WRITES.writes += 1;
  try {
    await kv.put(key, val, opts);
    KV_WRITES.status = { ok: true, key, at: Date.now() };
  } catch (e) {
    // 10048 = 当日写入额度耗尽；此时所有改动只在内存里生效，必须让调用方知道
    const emsg = String(errMsg(e));
    KV_WRITES.status = {
      ok: false,
      key,
      at: Date.now(),
      err: emsg.slice(0, 100),
      quota: /10048|quota|limit/i.test(emsg),
      quotaAt: Date.now(),
    };
    throw e;
  }
}

