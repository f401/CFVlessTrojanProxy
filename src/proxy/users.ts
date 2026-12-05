import { secretPwd, enc, sha224Bytes, toHex, VERSION } from "../core/util";
/**
 * 用户表：**唯一权威副本在计量 DO 里**（7.483 起没有任何 KV 副本）。
 *
 * 为什么单独一个文件：这里回答的是「表从哪来、怎么和 env 合并、怎么写回」，
 * 与 `protocol.ts` 的「线上字节格式怎么解析」是两件事；混在一起时 protocol.ts 会撞 560 行上限。
 */
import { cnt } from "../core/counter";
import { doFetch } from "../store/meter-client";
import { seal, unseal } from "../store/crypto";


/**
 * KV 读失败后的重试冷却基准（5 分钟量级）：`UserCache.stale()` 把时间戳打成「已过期」，
 * 下一个请求立刻再试，不会因 TTL 未到而长期停在旧表。
 */
export const USERS_TTL = 300000;

/**
 * 用户表在**机房缓存**里的存活时间（秒）。
 *
 * 为什么要有它：`loadUsers` 是每条代理连接都要走的鉴权输入，线上约 1.3 万次 DO 读/天全部来自这里。
 * 机房缓存（Cache API）是机房级的，isolate 被回收也不丢，同一机房内的并发连接可以共用一次读。
 * 1 秒的陈旧窗口对「面板增删用户」这种人工操作等价于立刻生效，且 `saveUsers` 之后会主动删掉本机房那份。
 * 想要零窗口：把环境变量 `usersTtl` 设成 `0`，此时一次缓存都不查（回到每连接一次 DO 读）。
 */
export const USERS_CACHE_TTL = 1;

/** Cache API 的最小接口：Node 测试环境没有 `caches`，一律回源 DO */
interface UsersCacheLike {
  /**
   * 功能：按键取缓存响应。
   * @param req 缓存键（由 `usersCacheUrl` 包成 Request）
   * @returns 命中的响应；未命中为 `undefined`
   */
  match(req: Request): Promise<Response | undefined>;
  /**
   * 功能：写入缓存响应。
   * @param req 缓存键
   * @param resp 要缓存的响应（正文是密封串）
   * @returns 无
   */
  put(req: Request, resp: Response): Promise<void>;
  /**
   * 功能：删掉一个键（保存后立刻失效用）。
   * @param req 缓存键
   * @returns 是否删掉了
   */
  delete?(req: Request): Promise<boolean>;
}

/**
 * 功能：缓存键（带脚本版本，部署换版本即整体换键，不需要逐个删）。
 * @returns {string} 形如 `https://kv-edge.local/users/7.484` 的键
 */
function usersCacheUrl(): string {
  // 用 https 形态是为了能包成 Request：Cache API 只认 URL/Request 作为键
  return "https://kv-edge.local/users/" + VERSION;
}

/**
 * 功能：取机房缓存句柄；运行时没有 Cache API 时返回 null（调用方一律回源）。
 * @returns {object | null} 缓存句柄或 null
 */
function usersCache(): UsersCacheLike | null {
  // `caches.default` 只在 Worker 运行时存在；Node 单测里是 undefined
  const box = (globalThis as unknown as { caches?: { default?: UsersCacheLike } }).caches;
  const cache = box && box.default;
  if (!cache || typeof cache.match !== "function" || typeof cache.put !== "function") return null;
  return cache;
}

/**
 * 功能：这一次读要不要用缓存、多久算新鲜。
 * @param env Worker 环境
 * @returns {number} 秒数；`0` 表示关闭缓存（零陈旧窗口）
 */
function usersCacheTtl(env: Env): number {
  // `usersTtl=0` 是「零窗口」开关：面板改完必须立刻生效时用它，代价是恢复每连接一次 DO 读
  const raw = String(env.usersTtl ?? "").trim();
  if (!raw) return USERS_CACHE_TTL;
  const sec = Number(raw);
  // 非法值一律按默认处理：配置写错不该让鉴权路径报错
  if (!Number.isFinite(sec) || sec < 0) return USERS_CACHE_TTL;
  return sec;
}

/**
 * 功能：从机房缓存取用户表（存的是密封串，解不开就当没命中）。
 * @param env Worker 环境
 * @param cache 缓存句柄
 * @param ttl 新鲜秒数
 * @returns 命中的表与版本号；未命中/已过期返回 null
 */
async function usersCached(env: Env, cache: UsersCacheLike, ttl: number): Promise<{ ver: number; users: UserRec[] } | null> {
  const hit = await cache.match(new Request(usersCacheUrl()));
  if (!hit) return null;
  // 年龄自己判：Cache API 会按 s-maxage 淘汰，但我们要的是「比 TTL 更旧就别用」
  const at = Number(hit.headers.get("x-edged-at") || 0);
  if (!at || Date.now() - at > ttl * 1000) return null;
  try {
    // `unseal` 对没加密的串会直接 JSON.parse，所以有 kek / 没 kek 两种存法都能读回同一个对象
    const body = await unseal<{ ver?: number; users?: UserRec[] }>(env, await hit.text());
    // 结构不对宁可回源：缓存里的东西不可能是权威，读坏了不该让整条鉴权路径失败
    if (!body || !Array.isArray(body.users)) {
      // 单独计数：命中了却解不开，说明缓存里躺的是坏值（换过 kek、版本错位、被人写脏），
      // 与「这首请求本来就没缓存」是两件事 —— 混进 miss 里就永远看不出缓存坏了
      cnt("usersCacheBad");
      return null;
    }
    return { ver: Number(body.ver) || 1, users: body.users };
  } catch {
    // 解不开（换过 kek / 结构变了）：当作没命中，下一次直接回源
    cnt("usersCacheBad");
    return null;
  }
}

/**
 * 功能：把刚读到的用户表写进机房缓存（先密封，缓存里不落明文密码）。
 * @param env Worker 环境
 * @param cache 缓存句柄
 * @param body DO 回的表与版本号
 * @returns {Promise<void>} 无
 */
async function usersCachedStore(env: Env, cache: UsersCacheLike, body: { ver: number; users: UserRec[] }): Promise<void> {
  const sealed = await seal(env, JSON.stringify({ ver: body.ver, users: body.users }));
  // `x-edged-at` 是我们自己的年龄标记：Cache API 的 `age` 头在 Workers 里不可靠
  const resp = new Response(sealed, { headers: { "content-type": "text/plain", "x-edged-at": String(Date.now()) } });
  await cache.put(new Request(usersCacheUrl()), resp);
}

/**
 * 功能：删掉本机房的用户表缓存（保存成功后立刻生效；跨机房最坏等一个 TTL）。
 * @param env Worker 环境
 * @returns {Promise<void>} 无
 */
export async function usersCacheDrop(env: Env): Promise<void> {
  const cache = usersCache();
  if (!cache || !cache.delete) return;
  // `usersTtl=0` 时缓存从来没写过，不必删
  if (usersCacheTtl(env) <= 0) return;
  try {
    await cache.delete(new Request(usersCacheUrl()));
  } catch {
    // 删不掉只会让本机房多陈旧 ≤ttl 秒，不影响正确性，但要留下痕迹
    cnt("usersCacheFail");
  }
}



export const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * 功能：用户表装配器：把 env 里的 `uuid`/`trojan` 与 DO 托管用户合并成一张表。
 *
 * 为什么值得成类：装配过程要同时维护四张互相引用的结构（按 id 索引、启用集合、
 * 密码摘要 → owner、输出顺序表），而「共享密码归谁」与「托管记录能否覆盖 env 的启用状态」
 * 这两条口径完全由加入顺序决定。散在一条 102 行函数里，任何人想改其中一条都要通读全部。
 */
export class UserIndex {
  /** 按 id 索引：同一 id 后写覆盖前写的 note / enabled / managed */
  private readonly byId = new Map<string, UserRec>();
  /** 启用用户的 id 集合：鉴权第一道门，登出/禁用要立刻从这里消失 */
  private readonly enabledIds = new Set<string>();
  /** 密码摘要 → 该密码的稳定 owner（共享密码只认一个） */
  private readonly owners = new Map<string, string>();
  /** 装配结果：按加入顺序，面板与订阅都依赖这个顺序 */
  readonly list: UserRec[] = [];

  /**
   * 功能：算密码摘要（共享密码的索引键，不是口令本身）。
   * @param pwd 明文密码
   * @returns sha224 的十六进制串
   */
  private hash(pwd: string): string {
    return toHex(sha224Bytes(enc.encode(pwd)));
  }

  /**
   * 功能：登记一个密码的 owner；共享密码只保留一个稳定 owner。
   *
   * 为什么不让后加载的顶掉前面的：env 里两位用户贴了同一个密码时，
   * 谁后写谁就成了 owner，面板与订阅会随加载顺序抖动。
   * @param id 用户 id
   * @param pwd 明文密码
   * @returns 无
   */
  private setOwner(id: string, pwd: string): void {
    const h = this.hash(pwd);
    const cur = this.owners.get(h);
    if (!cur || cur === id) {
      this.owners.set(h, id);
      return;
    }
    // 已有 owner 且它还启用着 ⇒ 保留它；否则转给当前这个
    const owner = this.byId.get(cur);
    if (!owner || !owner.enabled) this.owners.set(h, id);
  }

  /**
   * 功能：撤销某个 id 自己的密码映射；共享密码要转给另一个启用用户。
   * @param id 用户 id
   * @returns 无
   */
  private dropOwner(id: string): void {
    for (const [h, uid] of this.owners) {
      if (uid !== id) continue;
      // 共享密码：先找到另一个启用且密码摘要相同的用户接过去
      const other = this.list.find((x) => x.id !== id && x.enabled && x.pwd && this.hash(x.pwd) === h);
      if (other) this.owners.set(h, other.id);
      else this.owners.delete(h);
    }
  }

  /**
   * 功能：把一个用户并进表里（env 与托管两条来源都走这里）。
   * @param id 用户 id（必须是 UUID，否则忽略）
   * @param pwd 明文密码
   * @param note 备注
   * @param enabled 是否启用
   * @param managed 是否来自面板托管
   * @returns 无
   */
  add(id: string, pwd?: string, note?: string, enabled?: boolean, managed?: boolean, cfg?: Partial<UserRec>): void {
    if (!RE_UUID.test(id)) return;
    let rec = this.byId.get(id);
    if (!rec) {
      rec = { id, pwd: "", note: note || "", enabled: enabled !== false, managed: !!managed };
      this.list.push(rec);
      this.byId.set(id, rec);
    }
    // 订阅地区配置（regions/topN/目标站）从 KV 托管记录带进来；env 用户没有就不动。
    // 放在合并段之前，确保托管记录覆盖 env 的同名字段。
    if (cfg) {
      if (Array.isArray(cfg.regions)) rec.regions = cfg.regions.slice(0, 32);
      if (cfg.regionTopN) rec.regionTopN = cfg.regionTopN;
      if (cfg.targetHost) rec.targetHost = cfg.targetHost;
      if (Array.isArray(cfg.pinnedNodes)) rec.pinnedNodes = cfg.pinnedNodes.slice(0, 24).map((x) => String(x).slice(0, 128));
    }
    if (note && !rec.note) rec.note = note;
    if (managed) rec.managed = true;
    rec.enabled = enabled !== false; // 托管记录最后写，必须能覆盖 env 的启用状态
    // 换密码要先撤销旧映射，否则旧摘要会一直指向这个用户
    if (pwd) {
      if (rec.pwd && rec.pwd !== pwd) this.dropOwner(id);
      rec.pwd = pwd;
    }
    if (rec.enabled) {
      this.enabledIds.add(id);
      if (rec.pwd) this.setOwner(id, rec.pwd);
    } else {
      this.enabledIds.delete(id);
      this.dropOwner(id);
    }
  }

  /**
   * 功能：并进环境变量里的用户（`uuid`/`uuids` 与 `trojan` 的单密码/多密码两种写法）。
   * @param env Worker 环境
   * @returns 无
   */
  fromEnv(env: Env): void {
    const rawIds = String(env.uuids || env.uuid || "");
    rawIds.split(",").forEach((x) => this.add(x.trim().toLowerCase(), "", "env", true, false));
    const rawTrojan = secretPwd(env);
    if (rawTrojan && !rawTrojan.includes(":")) {
      // 单密码模式：一个公共密码，给所有 env 用户用
      rawIds.split(",").forEach((x) => this.add(x.trim().toLowerCase(), rawTrojan, "env", true, false));
      return;
    }
    // 多密码模式：user_uuid:password,user_uuid:password（没有冒号的项忽略）
    rawTrojan.split(",").forEach((pair) => {
      const i = pair.indexOf(":");
      if (i < 0) return;
      this.add(pair.slice(0, i).trim().toLowerCase(), pair.slice(i + 1).trim(), "env", true, false);
    });
  }

  /**
   * 功能：并进面板托管的用户（最后写，因此能覆盖 env 的启用状态）。
   * @param rows KV 里的托管用户
   * @returns 无
   */
  fromManaged(rows: Partial<UserRec>[]): void {
    for (const m of rows) {
      if (!m || !m.id) continue;
      this.add(String(m.id).toLowerCase(), m.pwd, m.note || "", m.enabled !== false, true, m);
    }
  }

  /**
   * 功能：导出鉴权表（用户列表 + 启用 id 集合 + 密码 owner 表）。
   * @param readOk 这次 KV 读成功了吗（false 时上层会把缓存缩短到 1 分钟）
   * @returns 用户表与两套鉴权索引
   */
  result(readOk: boolean): Auth {
    return { uuids: this.enabledIds, trojan: this.owners, list: this.list, ok: readOk };
  }
}

/**
 * 用户表缓存：只在 KV 读失败时兜底；正常路径每次都读 KV。
 */
export class UserCache {
  /** 最近一次读到的用户表（KV 故障兜底用） */
  v: Auth | null = null;
  /** 当前 env 的用户表签名，用于判断旧表是否仍属于同一套 env */
  sig = "";
  /** 缓存写入时间（故障兜底时设成已过期，让下一请求立刻重试 KV） */
  t = 0;

  /**
   * 功能：记下当前 env 签名，返回上一份签名用于比较。
   * @param sig 当前 env 用户表签名
   * @returns 上一次的签名
   */
  swapSig(sig: string): string {
    const prevSig = this.sig;
    this.sig = sig;
    return prevSig;
  }

  /**
   * 功能：KV 读失败时取旧表兜底，并把时间戳设成已过期。
   * @returns 带 ok=false 的旧表；无旧表时返回 null
   */
  stale(): Auth | null {
    if (!this.v) return null;
    this.t = Date.now() - USERS_TTL;
    return { ...this.v, ok: false };
  }

  /**
   * 功能：记录最近一次读到的用户表；故障兜底表直接标成已过期。
   * @param auth 用户表
   * @param readOk 这次 KV 读是否成功
   * @returns 无
   */
  remember(auth: Auth, readOk: boolean): void {
    this.v = auth;
    this.t = readOk ? Date.now() : Date.now() - USERS_TTL;
  }

  /**
   * 功能：清空缓存，使下一次 loadUsers 重新读 KV。
   * @returns 无
   */
  invalidate(): void {
    this.v = null;
    this.t = 0;
  }
}

/** 用户表缓存的进程内实例：loadUsers / invalidateUsers 共用 */
export const USERS = new UserCache();

/**
 * 功能：读托管用户表 —— 先试本机房缓存，未命中再问计量 DO（唯一权威）。
 * @param env Worker 环境（需要 METER 绑定）
 * @returns `users` 是托管记录，`readOk` 表示这次是否真读到了权威表
 */
async function readManaged(env: Env): Promise<{ users: Partial<UserRec>[]; readOk: boolean }> {
  // 没有 DO 绑定（本地测试桩 / 老部署）：托管表视为不可读，env 用户仍然可用
  if (!env.METER) return { users: [], readOk: false };
  const cache = usersCache();
  const ttl = usersCacheTtl(env);
  const usable = cache && ttl > 0 ? cache : null;
  // `usersTtl=0` 是刻意关掉缓存：那就没有「命中」这回事，直接问 DO
  if (usable) {
    const hit = await managedFromCache(env, usable, ttl);
    if (hit) return { users: hit, readOk: true };
  }
  return managedFromDo(env, usable, ttl);
}

/**
 * 功能：从 Cache API 取本机房的用户表副本。
 * @param env Worker 环境
 * @param cache 已有的 Cache API 句柄（非 null）
 * @param ttl 允许的最大年龄
 * @returns 命中返回用户数组，未命中返回 null（未命中/异常都会计入计数）
 */
async function managedFromCache(env: Env, cache: UsersCacheLike, ttl: number): Promise<UserRec[] | null> {
  try {
    const cached = await usersCached(env, cache, ttl);
    if (cached) {
      // 命中：本机房刚才已经问过 DO，省掉这次往返（TTL 决定最多差几秒）
      cnt("usersCacheHit");
      return cached.users;
    }
  } catch {
    // 缓存读异常不影响权威路径：记一笔，当作没命中继续问 DO
    cnt("usersCacheFail");
  }
  cnt("usersCacheMiss");
  return null;
}

/**
 * 功能：问计量 DO 要权威用户表，成功后回填本机房缓存。
 * @param env Worker 环境
 * @param cache 可用于回填的缓存句柄（null 表示本轮不缓存）
 * @param ttl 缓存体的年龄上限
 * @returns 托管记录与「这次读成功了吗」
 */
async function managedFromDo(
  env: Env,
  cache: UsersCacheLike | null,
  ttl: number,
): Promise<{ users: Partial<UserRec>[]; readOk: boolean }> {
  try {
    // 只有一处权威：计量 DO。没有 KV 镜像、没有本地定时副本 —— 少一份副本就少一处不一致。
    const resp = await doFetch(env, "users", "https://meter/users");
    const body = (await resp.json()) as { ok?: boolean; ver?: number; users?: UserRec[] };
    // 形状与 `ok` 都要查：5xx 也可能回一段形状合法的 JSON
    if (!resp.ok || !body || !body.ok || !Array.isArray(body.users)) return { users: [], readOk: false };
    if (cache && ttl > 0) {
      try {
        await usersCachedStore(env, cache, { ver: Number(body.ver) || 1, users: body.users });
      } catch {
        // 回填失败只影响命中率，不影响这次读的结果
        cnt("usersCacheFail");
      }
    }
    return { users: body.users, readOk: true };
  } catch {
    // DO 抖动不等于「没有用户」：标 readOk=false，调用方用上一份表兜底，面板据此拒绝写
    return { users: [], readOk: false };
  }
}

/**
 * 功能：加载用户表：把 env 里的 uuid/trojan（secret）与 KV 托管用户合并，结果缓存 5 分钟。
 * @param env Worker 环境（读 uuid / uuids / trojan / STATS）
 * @returns 用户表与两套鉴权索引
 */
export async function loadUsers(env: Env): Promise<Auth> {
  // 只有 env 换了才作废旧兜底：否则同一个 DO 抖动会一直拿错表
  const sig = `${env.uuids || env.uuid || ""}|${secretPwd(env)}`;
  const prevSig = USERS.swapSig(sig);

  const managed = await readManaged(env);
  if (!managed.readOk && USERS.v && prevSig === sig) {
    // 读失败且上一份缓存还是同一套 env：继续用旧表，并保持「已过期」时间戳，
    // 让下一个请求立刻再试（不因 TTL 未到而长期停在旧表）。
    // 关键：兜表必须标 ok=false —— 面板 usersOp 靠它拒绝增删改。
    const stale = USERS.stale();
    if (stale) return stale;
  }

  // 装配顺序是口径：env 先、托管后（托管记录必须能覆盖 env 的启用状态）
  const index = new UserIndex();
  index.fromEnv(env);
  index.fromManaged(managed.users);
  const out = index.result(managed.readOk);
  // 只保留最近一次成功读到的表，供 DO 抖动时兜底（正常路径不会命中它）
  USERS.remember(out, managed.readOk);
  return out;
}

/**
 * 清空用户表的兜底缓存，使下一次 loadUsers 重新问 DO（面板改完立刻生效）。
 * @returns {void}
 */
export function invalidateUsers() {
  USERS.invalidate();
}

/**
 * 把托管用户列表写回计量 DO（**唯一权威副本**；7.483 起不再写 KV）。
 * @param {object} env Worker 环境
 * @param {Array<object>} list 完整用户列表
 * @returns {Promise<void>} DO 拒写/不可达时抛出（面板必须看到失败）
 */
export async function saveUsers(env: Env, list: UserRec[]) {
  const clean = list
    .filter((x) => x.managed)
    .map((x) => ({
      id: x.id,
      pwd: x.pwd || "",
      note: x.note || "",
      enabled: x.enabled !== false,
      ts: x.ts || 0,
      // 订阅地区配置：必须和 id/pwd 一起落盘，否则面板选的地区/节点数/目标站
      // 在下次 loadUsers 时被这里剥掉，用户永远看到的是未配置状态
      ...(x.regions && x.regions.length ? { regions: x.regions } : {}),
      ...(x.regionTopN ? { regionTopN: x.regionTopN } : {}),
      ...(x.targetHost ? { targetHost: x.targetHost } : {}),
      ...(x.pinnedNodes && x.pinnedNodes.length ? { pinnedNodes: x.pinnedNodes } : {}),
    }));
  // 只写权威副本（DO）。7.483 起不再有 KV 镜像：一份表放在两个地方就会出现
  // 「到底哪份是权威」的分歧，而不一致时没有任何一方能自称权威（7.475 的超限拒写、
  // 7.477 的镜像写失败降级，都是这份分歧的副产品）。
  if (!env.METER) throw new Error("users table needs the metering DO (no METER binding)");
  const resp = await doFetch(env, "users", "https://meter/usu", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ users: clean }),
  });
  // 先读 body 再判状态：DO 的 413/500 正文里写着原因（例如「表太大」），
  // 只抛状态码会让面板管理员看不出该删用户还是该重试
  const body = (await resp.json().catch(() => null)) as { ok?: boolean; ver?: number; err?: string } | null;
  if (!resp.ok) throw new Error(`users DO write failed: ${resp.status} ${body?.err || ""}`.trim());
  if (!body || !body.ok) throw new Error("users DO write rejected");
  // 请求白跑一次 DO 往返（保存后的第一个请求仍然要重新问 DO 才能确认没别的 isolate 改过）
  USERS.invalidate();
  // 机房缓存也要立刻删：否则本机房其余 isolate 在 TTL 内仍会用旧表鉴权
  await usersCacheDrop(env);
}
