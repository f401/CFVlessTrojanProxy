import { secretPwd, enc, sha224Bytes, toHex } from "../core/util";
/**
 * 用户表：**唯一权威副本在计量 DO 里**（7.483 起没有任何 KV 副本）。
 *
 * 为什么单独一个文件：这里回答的是「表从哪来、怎么和 env 合并、怎么写回」，
 * 与 `protocol.ts` 的「线上字节格式怎么解析」是两件事；混在一起时 protocol.ts 会撞 560 行上限。
 */
import { doFetch } from "../store/meter-client";


/**
 * KV 读失败后的重试冷却基准（5 分钟量级）：`UserCache.stale()` 把时间戳打成「已过期」，
 * 下一个请求立刻再试，不会因 TTL 未到而长期停在旧表。
 */
export const USERS_TTL = 300000;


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
 * 功能：加载用户表：把 env 里的 uuid/trojan（secret）与 KV 托管用户合并，结果缓存 5 分钟。
 * @param env Worker 环境（读 uuid / uuids / trojan / STATS）
 * @returns 用户表与两套鉴权索引
 */
export async function loadUsers(env: Env): Promise<Auth> {
  const sig = `${env.uuids || env.uuid || ""}|${secretPwd(env)}`;
  const prevSig = USERS.swapSig(sig);

  let managed: Partial<UserRec>[] = [];
  let readOk = true;
  // 只有一处权威：计量 DO。没有 KV 镜像、没有本地定时副本 —— 少一份副本就少一处不一致。
  if (!env.METER) {
    // 没有 DO 绑定（本地测试桩 / 老部署）：托管表视为不可读，env 用户仍然可用
    readOk = false;
  } else {
    try {
      const resp = await doFetch(env, "users", "https://meter/users");
      const body = (await resp.json()) as { ok?: boolean; ver?: number; users?: UserRec[] };
      if (resp.ok && body && body.ok && Array.isArray(body.users)) managed = body.users;
      else readOk = false;
    } catch (e) {
      // DO 抖动不等于「没有用户」：标 readOk=false，下面用上一份表兜底，面板据此拒绝写
      readOk = false;
    }
  }
  if (!readOk && USERS.v && prevSig === sig) {
    // 读失败且上一份缓存还是同一套 env：继续用旧表，并保持「已过期」时间戳，
    // 让下一个请求立刻再试（不因 TTL 未到而长期停在旧表）。
    // 关键：兜表必须标 ok=false —— 面板 usersOp 靠它拒绝增删改。
    const stale = USERS.stale();
    if (stale) return stale;
  }

  // 装配顺序是口径：env 先、托管后（托管记录必须能覆盖 env 的启用状态）
  const index = new UserIndex();
  index.fromEnv(env);
  index.fromManaged(managed);
  const out = index.result(readOk);
  // 只保留最近一次成功读到的表，供 DO 抖动时兜底（正常路径不会命中它）
  USERS.remember(out, readOk);
  return out;
}

/**
 * 清空用户表缓存，使下一次 loadUsers 重新读 KV（面板改完立刻生效）。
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
}
