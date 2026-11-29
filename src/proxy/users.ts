/**
 * 用户表：权威副本在计量 DO（7.468 起），KV 只是镜像。
 *
 * 为什么单独一个文件：这里回答的是「表从哪来、怎么和 env 合并、怎么写回」，
 * 与 `protocol.ts` 的「线上字节格式怎么解析」是两件事；混在一起时 protocol.ts 会撞 560 行上限。
 */
import { kvGetStrict, kvSet } from "../store/index";
import { doFetch } from "../store/meter-client";
import { USERS_TABLE } from "../store/users-table";
import { VERSION, secretPwd, enc, sha224Bytes, toHex } from "../core/util";
import { cnt } from "../core/counter";

/**
 * 用户表的机房缓存 URL。
 *
 * 为什么要它（7.474）：`loadUsers` 每个请求都要问一次权威表，而线上几乎每个请求都落在
 * 新 isolate 上（30 秒本地副本命中不了）⇒ 每请求一次 DO 往返。DO 是单实例、单线程，
 * 这类「每请求一次」的往返既吃 CPU 也吃它的队列。用户表变化极慢（只有面板增删改），
 * 放在机房缓存里：同机房 30 秒内只问一次 DO，语义与本地副本一致（TTL 同样是 30 秒）。
 * 键里带 `VERSION`，部署即整体失效；`saveUsers` 写完 DO 后主动删掉本机房这份。
 * @returns 缓存键 URL
 */
function usersEdgeUrl(): string {
  return "https://kv-edge.local/users/" + VERSION;
}

/** Cache API 的最小接口（Node 测试环境没有，直接回源）。 */
interface UsersEdgeCache {
  /**
   * 功能：查缓存。
   * @param req 缓存键
   * @returns 命中的响应，未命中是 undefined
   */
  match(req: Request): Promise<Response | undefined>;
  /**
   * 功能：写缓存。
   * @param req 缓存键
   * @param resp 要缓存的响应
   * @returns 无
   */
  put(req: Request, resp: Response): Promise<void>;
}

/**
 * 功能：取 `caches.default`，没有就返回 null。
 * @returns 可用的机房缓存或 null
 */
function usersEdge(): UsersEdgeCache | null {
  const holder = globalThis as unknown as { caches?: { default?: UsersEdgeCache } };
  const c = holder.caches?.default;
  return c && typeof c.match === "function" && typeof c.put === "function" ? c : null;
}

/**
 * 功能：读机房缓存里的用户表。
 * @returns 命中时返回表与版本号；未命中/过期/解析失败返回 null
 */
async function usersEdgeGet(): Promise<{ users: UserRec[]; ver: number } | null> {
  // 测试环境（Node）没有 Cache API：直接当未命中，走后面的 DO / KV 路径
  const cache = usersEdge();
  if (!cache) return null;
  try {
    const hit = await cache.match(new Request(usersEdgeUrl()));
    if (!hit) {
      cnt("usersEdgeMiss");
      return null;
    }
    // 命中只说明「机房里有这一份」，是否够新要看自己写的时间头：
    // Cache API 的 age 头在 Workers 上不可靠，而且同机房多 isolate 共享同一份
    const at = Number(hit.headers.get("x-edged-at") || 0);
    if (!at || Date.now() - at > USERS_FRESH_MS) {
      cnt("usersEdgeMiss");
      return null;
    }
    const body = (await hit.json()) as { users?: UserRec[]; ver?: number };
    // 结构不对就当没有：宁可回去问 DO，也不要把半份表交给鉴权
    if (!body || !Array.isArray(body.users)) {
      cnt("usersEdgeFail");
      return null;
    }
    cnt("usersEdgeHit");
    return { users: body.users, ver: Number(body.ver) || 0 };
  } catch (e) {
    // 缓存本身出错不该影响可用性：记一笔然后回源
    cnt("usersEdgeFail");
    return null;
  }
}

/**
 * 功能：把 DO 回的表写进机房缓存（写失败不影响本次结果）。
 * @param users 托管用户表
 * @param ver DO 的版本号
 * @returns 无
 */
async function usersEdgePut(users: UserRec[], ver: number): Promise<void> {
  const cache = usersEdge();
  if (!cache) return;
  try {
    // 时间头自己写：读的时候按它判新鲜度（见 usersEdgeGet）
    await cache.put(
      new Request(usersEdgeUrl()),
      new Response(JSON.stringify({ users, ver }), {
        headers: { "x-edged-at": String(Date.now()), "cache-control": "max-age=30" },
      }),
    );
  } catch (e) {
    // 写缓存失败只影响下次命中率，不影响本次请求
    cnt("usersEdgeFail");
  }
}

/**
 * 功能：让本机房的用户表缓存失效（面板增删改之后必须调用，否则同机房 30 秒内继续用旧表）。
 * @returns 无
 */
export async function usersEdgeDrop(): Promise<void> {
  const cache = usersEdge();
  if (!cache) return;
  try {
    const holder = cache as unknown as { delete?: (r: Request) => Promise<boolean> };
    if (typeof holder.delete === "function") await holder.delete(new Request(usersEdgeUrl()));
  } catch (e) {
    cnt("usersEdgeFail");
  }
}

export const USERS_FRESH_MS = 30_000;

/**
 * KV 读失败后的重试冷却基准（5 分钟量级）：`UserCache.stale()` 把时间戳打成「已过期」，
 * 下一个请求立刻再试，不会因 TTL 未到而长期停在旧表。
 */
export const USERS_TTL = 300000;

/**
 * 「用 KV 镜像写穿 DO」的重试间隔（60 秒）。
 *
 * 这条写发生在**读路径**上：DO 写失败时若每个请求都重试，一个已经吃力的计量 DO 会收到
 * 与业务请求同量级的额外写入 —— 「把重试放在热路径且只在一处执行」这一族缺陷的典型形态。
 */
export const SEED_DO_GAP_MS = 60_000;

export const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * 功能：用户表装配器：把 env 里的 `uuid`/`trojan` 与 KV 托管用户合并成一张表。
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
 * 功能：加载用户表：把 env 里的 uuid/trojan（secret）与 KV 托管用户合并，结果缓存 5 分钟。
 * @param env Worker 环境（读 uuid / uuids / trojan / STATS）
 * @returns 用户表与两套鉴权索引
 */
export async function loadUsers(env: Env): Promise<Auth> {
  const sig = `${env.uuids || env.uuid || ""}|${secretPwd(env)}`;
  const prevSig = USERS.swapSig(sig);

  let managed: Partial<UserRec>[] = [];
  let readOk = true;
  const cached = USERS_TABLE.fresh(sig, USERS_FRESH_MS);
  if (cached) {
    // 快路径：权威表就在计量 DO 里，本 isolate 30 秒内取过、签名也没变 ⇒ 一个 I/O 都不做。
    // 这就是「每请求读一次 KV」的替代：线上 24 小时实测那 32 546 次读几乎全来自这个函数。
    managed = cached;
  } else {
    // 慢路径：机房缓存 → DO（权威副本 + 版本号）→ KV 镜像。三级顺序是刻意的：
    // 机房缓存让「同机房的其它 isolate」不必各问一次 DO（7.474），
    // DO 给出权威版本号，KV 镜像只在 DO 不可达时兜底。
    const edge = await usersEdgeGet();
    let fromDo: UserRec[] | null = null;
    // DO 可达、但这张表**从没被写过**（版本号 0）：那不是「权威表是空的」，
    // 而是「权威表还没初始化」。脚本重建（522 的常规恢复手段）之后就是这个状态，
    // 若把它当权威空表，所有托管用户会在升级瞬间一起消失。
    let doVirgin = false;
    if (edge) {
      managed = edge.users;
      USERS_TABLE.take(edge.users, edge.ver, sig);
    } else if (env.METER) {
      try {
        const resp = await doFetch(env, "users", "https://meter/users");
        const body = (await resp.json()) as { ok?: boolean; ver?: number; users?: UserRec[] };
        if (resp.ok && body && body.ok && Array.isArray(body.users)) {
          const ver = Number(body.ver) || 0;
          if (ver >= 1) {
            fromDo = body.users;
            USERS_TABLE.take(body.users, ver, sig);
            // 写进机房缓存：同一机房的后续 isolate 就不必再问 DO 了
            await usersEdgePut(body.users, ver);
          } else {
            doVirgin = true;
          }
        }
      } catch (e) {
        // DO 抖动不等于"没有用户"：下面还有 KV 镜像，再不行才用旧表兜底
      }
    }
    if (fromDo) {
      managed = fromDo;
    } else if (!edge) {
      try {
        // KV 只是镜像（saveUsers 每次写、冷启动/DO 故障时用）：
        // 拿「只含 env 变量的 sig」当正向缓存键的老 bug 在这里已经不可能复现 ——
        // 托管用户的变化由 DO 的版本号与 30 秒闸门共同保证，签名不参与命中判断。
        managed = (await kvGetStrict<UserRec[]>(env, "users")) || [];
        // 迁移写穿：权威表还没初始化而镜像里有托管用户 ⇒ 用镜像把它初始化一次。
        // 这样老部署升级上来、或 DO 被重建之后，第一个读到镜像的 isolate 就把表搬回去了。
        if (doVirgin && managed.length) await seedUsersDo(env, managed, sig);
      } catch (e) {
        // KV 抖动不等于"没有用户"：有旧缓存就继续用，别让所有托管用户被踢下线
        readOk = false;
      }
    }
  }
  if (!readOk && USERS.v && prevSig === sig) {
    // 读失败且上一份缓存还是同一套 env：继续用旧表，并保持"过期"时间戳，
    // 让下一个请求立刻再试 KV（不再因 TTL 未到而长期停在旧表）。
    // 关键：兜表必须标 ok=false —— 面板 usersOp 靠它拒绝增删改。旧表可能
    // 缺别的 isolate 刚加的用户，若当完整表写回 KV 会把新用户整份删掉。
    const stale = USERS.stale();
    if (stale) return stale;
  }

  // 装配顺序是口径：env 先、托管后（托管记录必须能覆盖 env 的启用状态）
  const index = new UserIndex();
  index.fromEnv(env);
  index.fromManaged(managed);
  const out = index.result(readOk);
  // 只保留最近一次成功读到的表，供 KV 故障时兜底（正常路径不会命中它）
  USERS.remember(out, readOk);
  return out;
}

/**
 * 清空用户表缓存，使下一次 loadUsers 重新读 KV（面板改完立刻生效）。
 * @returns {void}
 */
export function invalidateUsers() {
  USERS.invalidate();
  USERS_TABLE.invalidate();
}

/**
 * 功能：把 KV 镜像里的托管用户写进计量 DO，完成「权威表初始化」。
 *
 * 为什么读路径也要写：7.468 把用户表搬进 DO 之后，DO 里的表是空的（版本号 0），
 * 而 worker 侧却把「空表」当权威 ⇒ 升级/重建后的第一次读会把托管用户判成不存在。
 * 这一条写穿只在「DO 从未写过」时发生，成功后版本号 ≥ 1，下一次读就走权威路径。
 * @param env Worker 环境
 * @param rows KV 镜像里的托管用户
 * @param sig 当前 env 签名（写成功后本地副本立刻可用）
 * @returns {Promise<void>} 失败静默：下一次请求还会看到版本号 0，再试一遍
 */
async function seedUsersDo(env: Env, rows: Partial<UserRec>[], sig: string): Promise<void> {
  if (!env.METER) return;
  // 读路径上的写必须节流：DO 一直在拒写时，每分钟一次而不是每个请求一次（见 `SEED_DO_GAP_MS`）
  if (!USERS_TABLE.seedDue(Date.now(), SEED_DO_GAP_MS)) return;
  try {
    const resp = await doFetch(env, "users", "https://meter/usu", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ users: rows }),
    });
    if (!resp.ok) return;
    const body = (await resp.json().catch(() => null)) as { ok?: boolean; ver?: number } | null;
    // 只有 DO 真的收下了才让本地副本生效：否则副本会替一个「没写成的表」做担保
    if (body && body.ok) USERS_TABLE.take(rows, Number(body.ver) || 1, sig);
  } catch (e) {
    // 写穿失败不影响本次读取（已按镜像装配好），只是下次还要再试
  }
}

/**
 * 把托管用户列表写回 KV（只序列化 managed=true 的用户）。
 * @param {object} env Worker 环境
 * @param {Array<object>} list 完整用户列表
 * @returns {Promise<void>}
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
  // 先写权威副本（DO），再写 KV 镜像：镜像只给「冷启动 + DO 不可达」用，
  // 因此它的失败不能挡住面板保存 —— 但 DO 写失败必须挡住（否则面板显示成功、别处读不到）。
  if (env.METER) {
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
    // 顺手把本地副本对齐到新版本：面板保存完的同一 isolate 立即拿到新表
    USERS_TABLE.take(clean, Number(body.ver) || 0, `${env.uuids || env.uuid || ""}|${secretPwd(env)}`);
    // 机房缓存也必须失效：同机房别的 isolate 30 秒内仍会命中旧表（面板刚改完却看不到变化）
    await usersEdgeDrop();
  }
  // 镜像写失败不能让面板看到「保存失败」：权威表已经在 DO 里生效（上面几行才是真结果），
  // 这里失败只影响「冷启动 / DO 不可达」时的兜底 —— 与 7.475 修的那条同族（写失败
  // 却被当成整体失败，于是调用方的会话语义与真实状态不一致）：计一笔、记进错误环，继续。
  try {
    await kvSet(env, "users", clean);
  } catch (e) {
    cnt("usersMirrorFail");
  }
  // 只作废「旧表兜底缓存」：`USERS_TABLE` 刚刚被对齐到 DO 的新版本，再作废它就是让下一个
  // 请求白跑一次 DO 往返（保存后的第一个请求仍然要重新问 DO 才能确认没别的 isolate 改过）
  USERS.invalidate();
}
