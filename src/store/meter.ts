import { factsOut } from "./factout";
import { unseal } from "./index";
import { seal } from "./crypto";
import { MeterAdd } from "./meteradd";
import { cnt } from "../core/counter";
import { MeterDiagnostics } from "./meter-diagnostics";
import { readShards, saveState, VALUE_MAX } from "./metershard";
import { MeterState } from "./meter-state";

/**
 * 用量账本（Durable Object，全局唯一）：一个用户一个实例，只有它能回答「已用多少字节」。
 *
 * 为什么必须是 DO：KV 最终一致、无法原子累加，多个 isolate 并发上报同一用户时只有单实例
 * 能把增量串行合并；配额判断与快照回写也在这一次串行里完成。
 * 与 `PendingLedger` 的分工：isolate 侧只攒增量、失败回滚；DO 侧落账、判额度、维护内存快照。
 * 账本本体与落盘映射在 `MeterState`（`src/store/meter-state.ts`），这里只管 DO 生命周期与端点。
 */
export class Meter {
  /** DO 的运行状态（storage / alarm），账本落盘用它 */
  state: DurableObjectState;
  /** DO 的环境绑定（KV / 密钥）：构造时注入 */
  env: Env;
  /** 账本本体：五件账本 + 七张事实表 + 落盘形状（见 `MeterState`） */
  ledger: MeterState;
  /** 请求串行队列：/add 与 /set 交错会让内存和 storage 的顺序不一致 */
  q: Promise<unknown> = Promise.resolve();
  /**
   * 托管用户表的权威副本（7.468 起住在这里）。
   *
   * 为什么搬进来：`loadUsers` 曾经每个请求都读一次 KV `users`，24 小时实测 32 546 次读（免费额度
   * 10 万/天，已用 32%）—— 流量再翻三倍就撞额度。DO 是单实例、本来就持有跨 isolate 的权威状态，
   * 用户表放这里之后，Worker 侧只在「版本号变了」或「缓存过期」时才来取一次。
   */
  users: UserRec[] = [];
  /** 用户表版本号：每次写入 +1，Worker 侧靠它判断本地副本是否过期 */
  usersVer = 0;
  /** 端点分发器：`/add`、`/seed`、`/set` 与四个只读端点的实现都在同一个文件的 `MeterEndpoints` 里 */
  private readonly endpoints: MeterEndpoints;
  /**
   * 构造：从 storage 恢复累计值；blockConcurrencyWhile 保证恢复完成前不处理请求。
   * @param {DurableObjectState} state DO 状态对象（storage / blockConcurrencyWhile）
   * @param {Env} env 环境（KV / 密钥材料 / 计量实例名）
   */
  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
    this.ledger = new MeterState();
    // 端点拿到的是「账本本体 + DO 状态 + 落盘回调」三样，不持有 Meter 本身：
    // 否则回滚/落盘都要绕回外壳，端点的失败语义就说不清。
    this.endpoints = new MeterEndpoints(this.ledger, () => this.save(), this);
    this.state.blockConcurrencyWhile(async () => {
      // 用户表单独存 `u`（与按体积拆片的 `a` 隔离）。7.567 起表与版本在同一个值里，
      // 一次 put 就是一次提交；老布局 `u`=数组 + `uv`=版本号仍按原样读，平滑升级。
      const ub = await this.state.storage.get("u");
      if (ub) {
        const rec = await unseal<UserRec[] | { list: UserRec[]; ver: number }>(env, ub);
        if (Array.isArray(rec)) {
          // 老布局：表与版本分两个键；第二步失败过时版本可能落后，这是历史数据的固有口径
          this.users = rec;
          const oldVer = await this.state.storage.get("uv");
          if (typeof oldVer === "number") this.usersVer = oldVer;
        } else if (rec && typeof rec === "object" && Array.isArray(rec.list) && Number.isFinite(rec.ver)) {
          // 新布局：版本随表一起解出来，绝不再看可能残留的旧 `uv`（两个真源只认一个）
          this.users = rec.list;
          this.usersVer = rec.ver;
        }
      } else {
        const uv = await this.state.storage.get("uv");
        if (typeof uv === "number") this.usersVer = uv;
      }
      // 单键存储：每次 /add 只写 1 行。
      // 以前是 c/g/s/e 四个键 = 4 行，SQLite DO 的「行写入」额度（免费 10 万/天）
      // 会被吃掉 4 倍；一个持续活跃的 isolate 就要 3.4 万行/天。
      const all = await this.state.storage.get("a");
      if (all) {
        const o = await unseal<MeterBody>(env, all);
        if (o && typeof o === "object") {
          this.ledger.adopt(o);
        } else {
          // 换过 kek、或值被写坏：这份账本解不开。**不能当成「没有账本」静默从零开始** ——
          // 下一次 /add 就会把零值覆盖回去，历史用量与配额永久消失。这里只留底与计数，
          // 真正的写入让 save() 先把原文备份到 `a_bak`（人工可抢救）。
          cnt("doBad");
          this.ledger.keepBackup(all);
          // 账本解不开时 ledger.fs 还是初值 0，而 loadShards() 把 0 当成「事实已经都在 `a` 里、
          // 分片全是残片」⇒ 一张分片都不读；接着任意一次 save() 走单键分支会删掉全部分片，
          // 七张事实表永久清零。所以这里必须走和「`a` 整个缺失」同一条自救路径（-1 = 按票数自救）。
          await this.loadShards(-1);
          return;
        }
        // 分片要在 `a` 之后再读：装不下时事实表搬去了 f1/f2/f3，只读 `a` 会看到空表
        await this.loadShards();
        return;
      }
      // `a` 整个键都没了，但分片可能还在（「先写分片、后写 a」的最后一步被杀）。必须在
      // 任何一次 `save()` 之前把它们抢回来：否则下面的迁移 `save()` 会拿空事实表覆盖分片
      // 再删掉它们，七张表永久清零。`-1` 表示「按分片里票数最多的代号自救」。
      await this.loadShards(-1);
      // 老结构（c/e/s/g 四个键）：读出来顺手迁到新键，再删掉旧的
      let migrated = false;
      const v = await this.state.storage.get("c");
      if (v) {
        const obj = await unseal<Record<string, number>>(env, v); // 兼容老的明文对象
        if (obj) {
          this.ledger.adoptUsage(obj);
          migrated = true;
        }
      }
      const ev = await this.state.storage.get("e");
      if (ev) {
        const o4 = await unseal<ErrItem[]>(env, ev);
        if (Array.isArray(o4)) {
          this.ledger.adoptErrors(o4);
          migrated = true;
        }
      }
      const sv = await this.state.storage.get("s");
      if (sv) {
        const o3 = await unseal<Record<string, NodeSnap>>(env, sv);
        if (o3 && typeof o3 === "object") {
          this.ledger.adoptSnapshots(o3);
          migrated = true;
        }
      }
      const gv = await this.state.storage.get("g");
      if (gv) {
        const obj2 = await unseal<Record<string, number>>(env, gv);
        if (obj2 && typeof obj2 === "object") {
          this.ledger.adoptDayCounter(obj2);
          migrated = true;
        }
      }
      if (migrated) {
        try {
          await this.save();
          for (const k of ["c", "e", "s", "g"]) await this.state.storage.delete(k);
        } catch (e) {
          // 迁移写失败：老键还在（删除在同一段里、只有 save 成功才会执行），下次启动会再试；
          // 但必须留痕，否则「用量在迁移后回到 0」看起来像账本错了而不是迁移没成（7.478）
          cnt("meterMigrateFail");
        }
      }
    });
  }

  /**
   * 功能：取托管用户表的快照（`/meter/users` 用）。
   * @returns {UserRec[]} 当前用户表（与内部同引用，调用方不得就地修改）
   */
  listUsers(): UserRec[] {
    return this.users;
  }

  /**
   * 功能：取用户表版本号（Worker 侧拿它决定要不要重拉）。
   * @returns {number} 单调递增的版本号，0 表示从未写过
   */
  usersVersion(): number {
    return this.usersVer;
  }

  /**
   * 功能：整体替换托管用户表并落盘（`/meter/usu` 用）。
   *
   * 用「整体替换」而不是增删改三条路径：面板本来就整表提交，多几条路径只多几种
   * 「两条路径算出不同表」的可能。DO storage 没有事务，所以表和版本号放进同一个值，
   * 一次 put 原子提交；分写两个键时第二步失败会留下「新表配旧版本」，Worker 缓存
   * 据此认为副本仍新，永远拉不到修正后的表。
   *
   * 顺序是「先落盘、后改内存」：落盘可能失败（Durable Object 单值上限 128 KB，
   * 而用户表随 `pinnedNodes` / `regions` 增长没有天然上界）。7.474 之前是先改内存
   * 再落盘 —— 落盘一失败，这个实例就带着**没持久化的新表**继续回答 `/meter/users`，
   * 别的 isolate 会把这张幽灵表当成权威并缓存，而重启后又悄悄回到旧表；管理员看到的
   * 却是 500。这就是「写失败但行为已改变」，比直接报错难查得多。
   * @param {UserRec[]} list 新的托管用户表
   * @returns {Promise<number>} 新版本号
   */
  async replaceUsers(list: UserRec[]): Promise<number> {
    const next = Array.isArray(list) ? list : [];
    // 版本号从 1 起：0 留给「这份 DO 从来没写过用户表」，读取方据此区分
    // 「权威表是空的」与「权威表还没初始化」—— 后者必须回落 KV 镜像，否则
    // 脚本重建（522 恢复的常规手段）之后所有托管用户会一起消失。
    const nextVer = Math.max(1, this.usersVer + 1);
    const sealed = await seal(this.env, { list: next, ver: nextVer });
    // 超限就直接拒绝：让存储自己抛错的话，报错发生在某个不可预期的 PUT 里，
    // 调用方只知道「500」，不知道是表太大还是存储坏了。
    if (sealed.length > VALUE_MAX) throw new Error(`users table too large: ${sealed.length} > ${VALUE_MAX}`);
    await this.state.storage.put("u", sealed);
    // 老键 `uv` 留着也不影响读（新布局只认 `u` 里的 ver），清理失败不能把一次
    // 已成功提交反过来判成写失败 —— 那会让内存回滚到旧表，重启却又读到新表。
    try {
      await this.state.storage.delete("uv");
    } catch (e) {
      cnt("uvPruneFail");
    }
    // 落盘成功之后才认账：失败时内存仍是旧表，读端看到的与存储一致
    this.users = next;
    this.usersVer = nextVer;
    return nextVer;
  }

  /**
   * 把分片里的七张事实表读回内存（只在 `saveState()` 曾因体积拆过片时存在）。
   * 为什么单独一个方法：恢复有两条路径（新布局 `a`、老布局 `c/e/s/g`），分片对两条都适用，
   * 塞在任一条里都会让另一条漏读 —— 表现为「重启后事实全空」。
   * @returns {Promise<void>}
   */
  private async loadShards(want = this.ledger.fs): Promise<void> {
    const parts = await readShards(this.env, this.state.storage, want);
    // 存储键与内存字段名不同（存储格式一经写入就不能改，否则老数据读不回来），
    // 逐项映射在 `MeterState.restore()` 里：改名时只改那一处。
    this.ledger.restore(parts);
  }

  /**
   * 把当前账本加密后写进 DO storage（装得下就单键 `a`，装不下按体积拆 `f1`/`f2`/`f3`）。
   * 体积预算与分片布局都在 `src/store/metershard.ts` 的 `saveState()` 里。
   * @returns {Promise<void>}
   */
  async save() {
    // 解不开的旧值只备份一次：`a_bak` 只给人工抢救用，不进任何读路径
    const bak = this.ledger.takeBackup();
    if (bak !== null) await this.state.storage.put("a_bak", bak);
    // 代号写回内存：下一次启动靠它判断「磁盘上的分片是不是上一轮的残留」
    this.ledger.fs = await saveState(this.env, this.state.storage, this.ledger.parts());
  }

  /**
   * DO 的请求入口：所有端点都交给 `MeterEndpoints`，这里只做串行化。
   * @param {Request} req 请求（`/add` 与 `/set` 的 body 为 JSON）
   * @returns {Promise<Response>} 端点响应
   */
  async fetch(req: Request): Promise<Response> {
    // DO 的异步存储操作会让多个请求在 await 处交错；这里按到达顺序串行化
    const run = this.q.then(() => this.endpoints.handle(req));
    this.q = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

/**
 * 端点访问用户表的窄接口：只暴露「读快照 / 读版本 / 整体替换」三件事。
 *
 * 为什么不用 Meter 本体当参数：端点只需要这三个动作，传整个外壳会让「端点能不能改账本」
 * 这种问题重新变得靠自觉。
 */
export interface UserTableHost {
  /** 当前用户表（只读语义） */
  listUsers(): UserRec[];
  /** 当前版本号（0 = 从未写过） */
  usersVersion(): number;
  /** 整体替换并返回新版本号 */
  replaceUsers(list: UserRec[]): Promise<number>;
}

/**
 * 端点分发器：每次请求由 `Meter.fetch()` 在串行队列里调用一次。
 *
 * 顺序是契约的一部分：`/add` 必须排在诊断端点之前（诊断端点永远不落盘，
 * 而 `/add` 是唯一会改账本的），只读端点排在最后，兜底 `/get` 返回累计值。
 */
export class MeterEndpoints {
  /** `/add` 的合并器：八段口径各一个方法（见 `src/store/meteradd.ts`） */
  private readonly adder = new MeterAdd();
  /**
   * 诊断端点分派器（tim/iter/burn/burnjs/crypto/tfb/tf）。
   *
   * 无状态，本来是个模块级单例；7.352 起由端点对象自己持有 —— 它分派的是「这个 DO 的
   * 诊断端点」，和 `adder`、`ledger` 一样属于本对象，读代码时不必再跳到模块尾部找实例。
   */
  private readonly diagnostics = new MeterDiagnostics();

  /**
   * 构造：只保存账本、落盘回调与用户表宿主，不做 I/O。
   * @param {MeterState} ledger 账本本体（`Meter` 持有并负责恢复）
   * @param {() => Promise<void>} persist 落盘回调（`Meter.save`）
   * @param {UserTableHost} users 用户表宿主（`/users` 与 `/usu` 两个端点用）
   */
  constructor(
    private readonly ledger: MeterState,
    private readonly persist: () => Promise<void>,
    private readonly users: UserTableHost,
  ) {}

  /**
   * 功能：按路径分派端点。
   * @param {Request} req 请求
   * @returns {Promise<Response>} 响应
   */
  async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname;

    // `/add` 是唯一会改账本的端点，必须最先处理
    if (p.endsWith("/add")) return this.add(req);

    // 只读诊断端点（tim/iter/burn/burnjs/crypto/tfb/tf）整体交给 MeterDiagnostics：
    // 它们不落盘、不碰账目，挤在这里只会把真正管账的那段埋掉。
    // 它们也不消费请求体，所以放在读账本之前不影响 `/seed`、`/set` 的 body。
    const diagnostic = await this.diagnostics.run(p, url);
    if (diagnostic) return diagnostic;

    const read = this.read(p);
    if (read) return read;

    // 用户表：读快照与整体替换。两者都不碰账本，所以放在读账本之前，
    // 免得一次面板保存要和 /add 排队（面板是低频路径，但它不该等账本落盘）。
    if (p.endsWith("/users")) {
      return Response.json({ ok: true, ver: this.users.usersVersion(), users: this.users.listUsers() });
    }
    if (p.endsWith("/usu")) return this.replaceUsers(req);

    // 灾备回填：只在当前为 0 时回填（天然幂等，重建 DO 后能自动恢复历史用量）
    if (p.endsWith("/seed")) return this.seed(req);
    if (p.endsWith("/set")) return this.set(req);

    // 兜底 `/get`：返回当前累计值
    return this.json();
  }

  /**
   * 功能：`/usu` —— 整体替换托管用户表。
   * @param {Request} req 请求（body 为 `{ users: UserRec[] }`）
   * @returns {Promise<Response>} `{ ok, ver, count }`；body 不合法时 400，表太大时 413
   */
  private async replaceUsers(req: Request): Promise<Response> {
    const d = (await req.json().catch(() => null)) as { users?: UserRec[] } | null;
    // 只认数组：整表替换的语义是「这张表就是全部」，缺字段时报错比默默清空安全得多
    if (!d || !Array.isArray(d.users)) return Response.json({ ok: false, err: "users required" }, { status: 400 });
    try {
      const ver = await this.users.replaceUsers(d.users);
      return Response.json({ ok: true, ver, count: d.users.length });
    } catch (e) {
      // 落盘失败必须让调用方看见并区分原因：`saveUsers` 见到非 2xx 就会抛错，
      // 于是「面板这次没保存」是确定的，而不是「不知道存没存」
      const msg = String((e as Error)?.message || e);
      const tooBig = msg.startsWith("users table too large");
      // 计数写成两条字面量分支：`check-wire` 只认 `cnt("键")` 字面量，三元里的键名扫不到
      if (tooBig) cnt("usersSaveBig");
      else cnt("usersSaveFail");
      return Response.json({ ok: false, err: msg }, { status: tooBig ? 413 : 500 });
    }
  }

  /**
   * 功能：`/add` —— 把隔离侧攒的增量并进账本、落盘，失败回滚。
   * @param {Request} req 请求（body 为 `MeterBody`）
   * @returns {Promise<Response>} 当前累计值
   */
  private async add(req: Request): Promise<Response> {
    const d = await this.readBody(req);
    // 坏体一律 4xx：调用方靠状态码决定 ack 还是回滚，回 200 会把「没送到」当成「已入库」
    if (!d) return Response.json({ ok: false, err: "bad body" }, { status: 400 });
    // 快照只覆盖「就地累加」的字段：事实表按时间戳幂等、用量/日计数/节点快照整体替换，
    // 连接观测是加法合并（行在表里就地累加）—— 所以 `cl` 必须深拷，否则回滚回不去。
    const snap = this.ledger.snapshot();
    this.adder.apply(this.ledger, d);
    // 每次都落盘：DO 随时可能被驱逐，靠内存攒着会在驱逐时全丢；
    // 落盘失败必须回滚内存，否则 pendFlush 重发同一批会把用量算两遍。
    try {
      await this.persist();
    } catch (e) {
      this.ledger.rollback(snap);
      throw e;
    }
    return this.json();
  }

  /**
   * 功能：`/seed` —— 只在账本完全为空时回填（天然幂等，重建脚本后能自动恢复历史用量）。
   * @param {Request} req 请求（body 为 `MeterBody`）
   * @returns {Promise<Response>} 当前累计值
   */
  private async seed(req: Request): Promise<Response> {
    const d = await this.readBody(req);
    // 坏体一律 4xx：调用方靠状态码决定 ack 还是回滚，回 200 会把「没送到」当成「已入库」
    if (!d) return Response.json({ ok: false, err: "bad body" }, { status: 400 });
    const usage = this.ledger.usage;
    // 三个维度都为 0 才算「空」：只看字节会让「只建过连接」的用户永远回填不上
    if ((usage.up || 0) + (usage.down || 0) + (usage.conns || 0) !== 0) return this.json();
    const oldC = { ...usage };
    const today = new Date().toISOString().slice(0, 10);
    const restoreDay = String(d.d || "") === today;
    usage.up = Number(d.up) || 0;
    usage.down = Number(d.down) || 0;
    usage.conns = Number(d.conns) || 0;
    usage.first = Number(d.first) || Date.now();
    usage.ts = Date.now();
    // 灾备快照里的当日字段：DO 被重建后"今日"不该从 0 开始；
    // 快照不是今天的，就保留本地值（不把昨天的当日量当成今天的）
    usage.d = restoreDay ? today : usage.d || "";
    usage.dU = restoreDay ? Number(d.dU) || 0 : usage.dU || 0;
    usage.dD = restoreDay ? Number(d.dD) || 0 : usage.dD || 0;
    try {
      await this.persist();
    } catch (e) {
      this.ledger.usage = oldC;
      throw e;
    }
    return this.json();
  }

  /**
   * 功能：`/set` —— 恢复历史累计，只在传入值更大时覆盖（幂等）。
   * @param {Request} req 请求（body 为 `MeterBody`）
   * @returns {Promise<Response>} 当前累计值
   */
  private async set(req: Request): Promise<Response> {
    const d = await this.readBody(req);
    // 坏体一律 4xx：调用方靠状态码决定 ack 还是回滚，回 200 会把「没送到」当成「已入库」
    if (!d) return Response.json({ ok: false, err: "bad body" }, { status: 400 });
    const usage = this.ledger.usage;
    const cur = (usage.up || 0) + (usage.down || 0);
    const want = (Number(d.up) || 0) + (Number(d.down) || 0);
    // 连接数也是单调量：只看字节会让「只建过连接、没有可计量流量」的用户恢复不到
    // conns/first；`/seed` 的门槛是 up+down+conns，两条恢复路径的口径必须一致
    const curN = usage.conns || 0;
    const wantN = Number(d.conns) || 0;
    // 「今天」这一维同样要进门槛：跨零点后 DO 还停在昨天、快照已经写下今天的用量时，
    // up/down/conns 可能恰好相等，只判这两维就整条跳过 —— 当日用量会永远停在 0。
    const today = new Date().toISOString().slice(0, 10);
    const restoreDay = String(d.d || "") === today;
    const sameDay = usage.d === today;
    const wantDU = Number(d.dU) || 0;
    const wantDD = Number(d.dD) || 0;
    const needDay = restoreDay && (!sameDay || wantDU > (usage.dU || 0) || wantDD > (usage.dD || 0));
    // `first` 也是单调量（只会更早）：快照里的首次使用时间更早时必须采纳，
    // 否则重建后「首次使用」被推后，面板与用量窗口的起点都跟着漂。
    const wantFirst = Number(d.first) || 0;
    const needFirst = wantFirst > 0 && (!usage.first || wantFirst < usage.first);
    // 任一维度需要恢复才写：只看字节会让「只建过连接、没有可计量流量」的用户恢复不到，
    // 只看字节与连接数又会让「同总量但更早的 first / 今天的 dU,dD」被无声丢掉。
    if (!(want > cur || wantN > curN || needDay || needFirst)) return this.json();

    const oldC = { ...usage };
    // 恢复历史累计不能把"今日"一起抹掉；只有快照的 d 是今天才采纳 dU/dD
    const dU = restoreDay
      ? Math.max(Number(d.dU) || 0, sameDay ? usage.dU || 0 : 0)
      : sameDay
        ? usage.dU || 0
        : 0;
    const dD = restoreDay
      ? Math.max(Number(d.dD) || 0, sameDay ? usage.dD || 0 : 0)
      : sameDay
        ? usage.dD || 0
        : 0;
    this.ledger.usage = {
      // 两维各自取大（v7.181）：以前无条件写成快照值，只看 conns 变大就会把
      // up/down 换成快照里的旧数（快照可能落后几小时）——面板与订阅头的累计用量倒退。
      up: Math.max(Number(d.up) || 0, usage.up || 0),
      down: Math.max(Number(d.down) || 0, usage.down || 0),
      // conns 取两者更大：快照可能比 DO 落后几小时，直接赋值会让面板的连接数变小
      conns: Math.max(wantN, curN),
      // first 取更早的非零值：重建后不能把「首次使用时间」推后
      first: this.earlierFirst(Number(d.first) || 0, usage.first || 0),
      ts: Date.now(),
      d: restoreDay || sameDay ? today : usage.d || "",
      dU,
      dD,
    };
    try {
      await this.persist();
    } catch (e) {
      this.ledger.usage = oldC;
      throw e;
    }
    return this.json();
  }

  /**
   * 功能：`first` 的两个候选里取更早的非零值（都为 0 时用当前时间）。
   * @param {number} fromSnap 快照里的首次使用时间
   * @param {number} local 账本里的首次使用时间
   * @returns {number} 更早的那个非零值
   */
  private earlierFirst(fromSnap: number, local: number): number {
    if (fromSnap > 0 && local > 0) return Math.min(fromSnap, local);
    return fromSnap || local || Date.now();
  }

  /**
   * 功能：四个只读端点的出站形状（`/cl`、`/hl`、`/vt`、`/cnt`）。
   * @param {string} p 请求路径
   * @returns {Response | null} 命中就返回响应，没命中返回 null
   */
  private read(p: string): Response | null {
    if (p.endsWith("/cl")) return Response.json({ cl: this.ledger.connRing });
    if (p.endsWith("/hl")) {
      const rows = Object.entries(this.ledger.hl).map(([i, x]) => ({
        i,
        o: x.o,
        b: x.b,
        d: x.d,
        t: Number(x.t) || 0,
      }));
      // 按证据时间降序出站（v7.216）：以前按「坏证据条数」排，于是表里超过 120 条中继时，
      // 只有一两条新证据的中继永远排在最后、一条都发不出去 —— 而「这条中继刚刚成功过」
      // 正是最该扩散给别的 isolate 的那条证据（30 分钟半衰期，还没等它排上队就过期了）。
      // 存储侧本来就只留最新的 200 条（同一条判据），出站再按新鲜度切才自洽；
      // 条数只当并列时的次序，避免同一毫秒写入的行顺序抖动。
      rows.sort((a, b) => b.t - a.t || b.d + b.b - (a.d + a.b));
      return Response.json({ hl: rows.slice(0, 120) });
    }
    // 七张表的出站形状与切片顺序都在 src/store/factout.ts（v7.187）
    if (p.endsWith("/vt")) return Response.json({ ...factsOut(this.ledger), uv: this.users.usersVersion() });
    if (p.endsWith("/cnt")) {
      return Response.json({
        g: this.ledger.dayCounter,
        c: this.ledger.usage,
        s: this.ledger.nodeSnapshots,
        e: this.ledger.errors,
      });
    }
    return null;
  }

  /**
   * 功能：读 JSON 请求体；不是对象就当空体（三条改账本的端点共用这一段容错）。
   * @param {Request} req 请求
   * @returns {Promise<MeterBody>} 解析结果，非法时为空对象
   */
  private async readBody(req: Request): Promise<MeterBody | null> {
    let text = "";
    try {
      text = await req.text();
    } catch (e) {
      // 读体本身失败（连接断了）：这时候连「有没有增量」都不知道，只能让调用方重发
      return null;
    }
    // 空体是合法的「没有任何增量」：没有增量的心跳也会发一次，不能当错误
    if (!text.trim()) return {};
    try {
      const j = JSON.parse(text);
      if (j && typeof j === "object" && !Array.isArray(j)) return j as MeterBody;
      // 合法但不是对象（`null` / 数组 / 裸数字）当「没有增量」：这是历史契约，
      // 有单测钉着；只有**解析失败**（截断、坏字节）才算没送到
      return {};
    } catch (e) {
      // 坏 JSON 必须报错：以前返回 {} 再回 200，调用方（pend.flush）会 ack 掉这一批，
      // 用量与事实就永久少一块，且账面上没有任何失败痕迹
    }
    return null;
  }

  /**
   * 功能：把当前累计值序列化成 JSON 响应。
   * @returns {Response} 200 + {up, down, conns, first, ts}
   */
  private json(): Response {
    return Response.json(this.ledger.usage);
  }
}
