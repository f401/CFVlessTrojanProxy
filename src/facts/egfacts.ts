// 出口族事实（`eg`）：这条中继出站用的是 IPv4 还是 IPv6。
//
// 为什么值得单独一层：同一个站点对两种族的接受率差一个数量级（实测 x.com：v4 出口 6/6、
// 两边都 200 整页；v6 出口 2/16，其余是 737B 的拒绝页）。而这个差别是**中继出口地址**的属性，
// 与用户位置、与 isolate 无关 —— 所以它可以跨 isolate 共享（v8 §16.5 的共享边界）。
//
// 纪律（v8 §15 的 I2）：这里只产出**代价偏置**，永远不参与「能不能用」的判定。
// 一个 `eg=6` 的中继仍然可能在别的站点头等好使，把它从候选里删掉就是 7.57 的老路
// （通配硬封锁 → 可用池变薄 → 失败率 10%→50%）。
//
// 生命周期（有界化、分批上行、ack/nack 的纪律）全部继承自 `FactTable`：这张表原来自己也抄过
// 一份 `pend`/`sent` + `delta`/`ack`/`nack`，与 `ps`/`blk`/`dead`/`dns` 一字不差 —— 抄四遍就会
// 修两遍（7.143、7.177）。现在子类只回答「行长什么样」和「三个刻度是多少」。
import { cnt } from "../core/counter";
import { IpKind } from "../core/enums";
import { FACT_TTL, PAGE_ABS } from "../core/facts";
import { BoundedMap } from "../core/table";
import { FactTable } from "./fact-table";

/**
 * 一条出口族事实的线格式。
 *
 * 为什么一行里要放这么多东西（7.447）：这些字段全部来自**同一次探测**（`icanhazip` 给出口地址，
 * `ip-api` 按该地址给国家与网络类型），分两处存就会有两个 TTL、两份合并规则、两处可能漂移；
 * 而它们回答的是同一个问题——「这条中继出网时，对面看到的是谁」。
 */
export interface EgRow {
  /** 中继 IP（表的键，也是我们拨号用的地址） */
  i: string;
  /** 出口族：4 或 6 */
  f: number;
  /** 最后一次观测时间（流量与探测都会刷新它，只看「事实还新鲜吗」） */
  at: number;
  /** 最后一次**探测**时间：复验按它算年龄，与 `at` 分开，否则流量每次刷新会让错标永久留任 */
  pt?: number;
  /** 1 = 这条族来自直接探测（权威）；缺省/0 = 从页面尺寸反推 |
   *   为什么权威标记必须随行上云：反推会错（实测两条 v6 中继被标成 v4），错了就一直按 ×1 优先 */
  p?: number;
  /** 出口 IP（探测到的真实出网地址，可能与本行键不同：v4 入口 / v6 出口是常见的） */
  x?: string;
  /** 网络类型（`IpKind` 的档位：住宅/移动/企业/机房），供排序最后一级使用 */
  q?: number;
  /** 代理位：第三方源判定这个出口是代理/VPN（1 = 是） */
  xp?: number;
  /** 出口国家码（ISO-3166，两字母），面板与 ?rg= 用 */
  cc?: string;
}

/** 表内一行：键已经是 IP，所以行里只留族与时间 */
interface EgEntry {
  /** 出口族：4 或 6 */
  f: number;
  /** 最后一次观测时间（新鲜度） */
  at: number;
  /** 最后一次探测时间（复验年龄；缺省表示从未直接探过） */
  pt?: number;
  /** 1 = 探测结论（权威），0/缺省 = 反推 */
  p?: number;
  /** 出口 IP */
  x?: string;
  /** 网络类型档位 */
  q?: number;
  /** 代理位 */
  xp?: number;
  /** 出口国家码 */
  cc?: string;
}

/** 同一条行的重复观测合并窗口：窗口内只当「确认」，不重写、不上报 */
const EG_TOUCH_MS = 60_000;

/**
 * 一次探测顺带得到的出口明细：全部可缺省（探测失败时只写族）。
 * 字段语义与 `EgRow` 的 `x/q/xp/cc` 一一对应，单独一个类型是为了让调用方不必构造整行。
 */
export interface EgDetail {
  /** 出口 IP */
  x?: string;
  /** 网络类型档位（`IpKind`） */
  q?: number;
  /** 代理位：1 = 第三方源判定为代理/VPN */
  xp?: number;
  /** 出口国家码（两字母） */
  cc?: string;
}

/** 事实寿命：实测 1.5 小时后出口族仍一致，但中继会换线路，6 小时足够保守 */
export const EG_TTL = FACT_TTL.eg;

/** 表上限：池子 1600 条，这里只留最常出现的几百条，避免内存与上报体积失控 */
const EG_MAX = 512;

/**
 * 功能：出口族事实表 —— 持有 (中继 IP → 族) 的记忆，增量上行与合并交给基类。
 *
 * 为什么要有待上报（pending）而不是「记下就算数」：增量是搭 `/meter/add` 的车上去的，
 * 一次 POST 失败（1102、超时）如果已经把本地标记成「已发送」，这条事实就永久丢了。
 * 所以取增量时不清理，等 DO 回 200 后由 `ack()` 统一清理，失败走 `nack()` 重发。
 */
export class EgFacts extends FactTable<EgEntry, EgRow> {
  /** 寿命：出口族一条事实的有效期 */
  protected get ttlMs(): number {
    return EG_TTL;
  }

  /** 上限：超出就按观测时间淘汰最旧的 */
  protected get maxRows(): number {
    return EG_MAX;
  }

  /** 每批上限：`/meter/add` 的车身要小，一次最多交 16 行 */
  protected get batchMax(): number {
    return 16;
  }

  /**
   * 功能：把一行编成线格式（键已经是 IP）。
   * @param {string} key 中继 IP
   * @param {EgEntry} row 行
   * @returns {EgRow} 线格式
   */
  protected toWire(key: string, row: EgEntry): EgRow {
    // 可选字段只在有值时写出：老行（只有 i/f/at）上行时保持最小体积，不把 `undefined` 塞进 JSON
    const out: EgRow = { i: key, f: row.f, at: row.at };
    if (row.pt) out.pt = row.pt;
    if (row.p) out.p = row.p;
    if (row.x) out.x = row.x;
    if (row.q !== undefined) out.q = row.q;
    if (row.xp !== undefined) out.xp = row.xp;
    if (row.cc) out.cc = row.cc;
    return out;
  }

  /**
   * 功能：把线格式解码成一行（坏行返回 null）。
   * @param {EgRow} wire 线格式
   * @returns {{ key: string; row: EgEntry } | null} 键与行；族不是 4/6 或时间缺失就整条跳过
   */
  protected parseWire(wire: EgRow): { key: string; row: EgEntry } | null {
    if (!wire || typeof wire.i !== "string" || (wire.f !== 4 && wire.f !== 6)) return null;
    if (typeof wire.at !== "number") return null;
    const row: EgEntry = { f: wire.f, at: wire.at };
    // 逐字段验类型再收：远端可能来自老版本 isolate，缺字段是正常的，坏字段则整条不要
    if (typeof wire.pt === "number" && wire.pt > 0) row.pt = wire.pt;
    if (wire.p === 1) row.p = 1;
    if (typeof wire.x === "string" && wire.x) row.x = wire.x;
    if (typeof wire.q === "number") row.q = wire.q;
    if (typeof wire.xp === "number") row.xp = wire.xp;
    if (typeof wire.cc === "string" && wire.cc) row.cc = String(wire.cc).toUpperCase().slice(0, 2);
    return { key: wire.i, row };
  }

  /**
   * 功能：记一条**从流量里反推**的出口族（`p=0`）。
   * 规则（7.447）：探测结论（`p=1`）是权威的——同族只刷新新鲜度，异族一律不认并记一次分歧。
   * 为什么：反推会错（实测算到两条 v6 中继被标成 v4），而错标按 ×1 优先，比「未知」还伤。
   * @param {string} ip 中继 IP（不带端口）
   * @param {number} fam 出口族：4 或 6，其他值直接忽略
   * @param {number} at 观测时间（毫秒时间戳），默认当前时间
   * @returns {void}
   */
  note(ip: string, fam: number, at = Date.now()): void {
    if (!ip || (fam !== 4 && fam !== 6)) return;
    const cur = this.getNow(ip, at);
    // 同族且不比已知的新：本来就没有新信息（也避免每次连接都重写一行、把 delta 撑大）
    if (cur && cur.f === fam && cur.at >= at) return;
    // 一分钟内的**同族**重复观测只当「确认」；换族必须立刻覆盖（同族才谈得上「重复」）
    const touch = !!cur && cur.f === fam && at - cur.at < EG_TOUCH_MS;
    if (cur && cur.p === 1) {
      // 权威行（直接探过）：族不许被反推改写，异族只记分歧
      if (cur.f !== fam) {
        cnt("egDisagree");
        // 权威行的族不许改，at 也不许被反推续期：注释与实际一致 —— 异族反推一律直接 return，
        // 否则把探测年龄顶新会让 FAM_REVERIFY 复验永远不触发（审计 #3）。
        return;
      }
      if (touch) return;
      this.put(ip, { ...cur, at }, at);
      return;
    }
    if (touch) return;
    this.put(ip, { ...(cur || {}), f: fam, at }, at);
  }

  /**
   * 功能：记一条**直接探测**到的出口事实（`p=1`，权威），可同时写入出口 IP / 网络类型 / 国家。
   * 为什么单独一个方法：`note` 是流量热路径（每连接一次），这里是 cron 的慢路径（每轮 ≤6 条）；
   * 两者对「能不能改族」的权限完全不同，写成同一个方法就得靠调用方传布尔开关，容易传错。
   * @param {string} ip 中继 IP（不带端口）
   * @param {number} fam 出口族：4 或 6
   * @param {EgDetail} det 同一次探测顺带得到的出口明细（都可缺省）
   * @param {number} at 探测时间（毫秒时间戳），默认当前时间
   * @returns {void}
   */
  observe(ip: string, fam: number, det: EgDetail = {}, at = Date.now()): void {
    if (!ip || (fam !== 4 && fam !== 6)) return;
    const cur = this.getNow(ip, at) || ({} as EgEntry);
    const row: EgEntry = { ...cur, f: fam, at, pt: at, p: 1 };
    if (det.x) row.x = det.x;
    if (det.q !== undefined) row.q = det.q;
    if (det.xp !== undefined) row.xp = det.xp;
    if (det.cc) row.cc = String(det.cc).toUpperCase().slice(0, 2);
    this.put(ip, row, at);
  }

  /**
   * 功能：读本地那一行，不做过期删除之外的副作用（供 `note` 判「要不要重写」）。
   * @param {string} ip 中继 IP
   * @param {number} now 当前时间（默认取真实时间；单测注入固定值时才跑得可重复）
   * @returns {EgEntry | null} 仍然有效的行
   */
  private getNow(ip: string, now = Date.now()): EgEntry | null {
    return this.get(ip, now);
  }

  /**
   * 功能：取待上报的增量（不清空，等 ack），顺带记一条「这批发了多少」的计数。
   * @returns {EgRow[]} 最多 16 行：`/meter/add` 的车身要小，剩下的下一轮再发
   */
  delta(): EgRow[] {
    const out = super.delta();
    // 计数只在这里：面板上「eg 上行量」要能看出是不是每轮都在发，而不是只有失败时才有信号
    if (out.length) cnt("egSent", out.length);
    return out;
  }

  /**
   * 功能：查一条中继的出口族，过期的当「未知」。
   * @param {string} ip 中继 IP
   * @param {number} now 当前时间（便于单测注入）
   * @returns {number} 4 / 6 / 0（0 表示未知或已过期）
   */
  famOf(ip: string, now = Date.now()): number {
    const e = this.get(ip, now);
    return e ? e.f : 0;
  }

  /**
   * 功能：按出口族给代价乘数。**CF 托管站点按族分层**，其余站点只做轻微偏置。
   * 为什么分层：同一分钟的钉中继实测是 3 条 v4 全 200（9/9）、3 条 v6 全 403（0/9），族几乎完全决定能否通过；
   * 而 0.95/1.05 这种「轻微偏置」会被 relCost/psFactor 的差异淹没，等于没上线（三轮 A/B 差异都在噪声内）。
   * 为什么未知族不能压太狠：未知里也可能有 v4，压到最底会让探索永远学不到新 v4（`egUnk` 一直是 5/8）。
   * 为什么是乘数不是过滤：v8 §15 的 I1 —— `eg` 只改排序，永不剔除候选；唯一硬排除是 `dead`。
   * @param {string} ip 中继 IP
   * @param {boolean} cf 目标是否 CF 托管（只有这类站点对出口族敏感）
   * @param {number} now 当前时间
   * @returns {number} 代价乘数
   */
  bias(ip: string, cf = false, now = Date.now()): number {
    const f = this.famOf(ip, now);
    if (f === 4) return cf ? 1 : 0.95;
    if (f === 6) return cf ? 40 : 1.05;
    // 未知族在 CF 站点上只轻罚（7.513 起 ×3，原为 ×2）：本地闭环证明（`tools/exp-v8proof.mjs`）显示，
    // 把未知也压到 40 会死锁 —— 冷启动第一条连接被 `cold-pin` 钉在 v6 上，之后「没量过的 v4」与
    // 「已知是 v6」同价，探索压力消失，400 条连接全卡在 10.8%。×3 仍远小于 v6 的 40，探索保留；
    // 但比 ×2 更能让「已知 v4」排在「未验证的种子名字」前面 —— 后者线上实测 8 条里只有 2 条确知 v4。
    return cf ? 3 : 1;
  }

  /**
   * 功能：按「站点×出口族」实测成功率给代价乘数（famfacts），取代 CF 目标 v6 的一刀切 ×40。
   * 为什么：v6 出口对部分 CF 站点必拒（737B），但对另一些能出整页；一刀切会把后者也永远压掉。
   * 只用本 isolate 的真实连接样本；样本不足 2 条回退旧分层偏置，冷启动行为完全不变。
   * 纪律：只乘代价、永不剔除候选（v8 §15 I1）；只会放松 v6 罚，不会给 v4 加新罚。
   * @param host 目标站点
   * @param ip 中继 IP
   * @param cf 目标是否 CF 托管
   * @param now 当前时间
   * @returns 代价乘数
   */
  biasFor(host: string, ip: string, cf = false, now = Date.now()): number {
    const base = this.bias(ip, cf, now);
    if (!cf || !host) return base;
    const fam = this.famOf(ip, now);
    if (fam !== 4 && fam !== 6) return base; // 未知族保持探索偏置（×2），避免冷启动死锁
    const s = FAM.rate(host, fam, now);
    if (s.n < 2) return base; // 样本不足：回退旧口径，冷启动不回归
    // 实测成功率 r → 乘数 1+39*(1-r)：r=1→1（旧 v4）、r=0→40（旧 v6），中间线性放松
    return Math.max(1, Math.min(base, 1 + 39 * (1 - s.r)));
  }

  /**
   * 功能：列出已知 v4 出口，最近的在前。
   * 用途：冷 isolate 里 `NODE_MEMORY.alive` 还是空的时候，用它兜底挑一条「已验证能把页面送回来」的中继，
   * 而不是退回直连（CF→CF 直连几乎必被自家边缘拒）。
   * @param {number} now 当前时间（用于过滤过期行）
   * @returns {string[]} 中继 IP 列表
   */
  v4List(now = Date.now()): string[] {
    const out = this.entries(now)
      .filter(([, row]) => row.f === 4)
      .map(([ip, row]) => ({ ip, at: row.at }));
    out.sort((a, b) => b.at - a.at);
    return out.map((x) => x.ip);
  }

  /**
   * 功能：列出「结论已经陈旧」的出口，供直接探测复验。
   *
   * 为什么需要它：`famOf` 只回答「这条出口有没有结论」，不回答结论从哪来。从页面尺寸反推的
   * 结论可能是错的（中继换了线路、或整页其实来自非 CF 站点），而错标会一直留到 TTL 到期，
   * 期间选路把它当成 v4 优先 —— 实测 `91.215.154.80`、`185.253.117.147` 就是这样被标成 v4、
   * 实际出口是 v6（`icanhazip.com` 回 `2001:67c:…` / `2a01:8640:…`），打 x.com 全 403。
   * @param olderMs 结论年龄超过这个值才算陈旧
   * @param now 当前时间
   * @returns ip 列表（按结论时间从旧到新，越旧越该先复验）
   */
  staleList(olderMs: number, now = Date.now()): string[] {
    const out: Array<{ ip: string; at: number }> = [];
    for (const [ip, row] of this.entries(now)) {
      // 只挑「已经确定过族」的行：未知族由调用方按自己的优先级处理
      if (row.f !== 4 && row.f !== 6) continue;
      // 年龄按**探测时间**算，不能按 `at`：`at` 会被流量不停刷新，用它算年龄等于「越常用的结论越不复验」，
      // 而错标恰恰最可能出现在常用中继上（实测那两条 v6 中继就是历史上出过整页的反推结论）。
      // 没有 `pt`（老行、纯反推）视为最旧，优先复验。
      const probedAt = row.pt || 0;
      if (now - probedAt < olderMs) continue;
      out.push({ ip, at: probedAt || row.at });
    }
    out.sort((a, b) => a.at - b.at);
    return out.map((x) => x.ip);
  }

  /**
   * 功能：取一条中继的出口明细（出口 IP / 网络类型 / 国家 / 代理位），供面板与选路回退使用。
   * 为什么放在事实表里而不是另开一张：这些字段与族来自**同一次探测**，分开存就有两个 TTL 与两套合并规则；
   * 分开之后最典型的坏结果是「族还在、国家过期了」，而两者描述的是同一个出口地址。
   * @param {string} ip 中继 IP
   * @param {number} now 当前时间（过期行返回 null）
   * @returns {EgDetail | null} 明细（没有明细的行返回 null）
   */
  qualityOf(ip: string, now = Date.now()): EgDetail | null {
    const row = this.getNow(ip, now);
    if (!row) return null;
    if (row.q === undefined && row.xp === undefined && !row.cc && !row.x) return null;
    const out: EgDetail = {};
    if (row.x) out.x = row.x;
    if (row.q !== undefined) out.q = row.q;
    if (row.xp !== undefined) out.xp = row.xp;
    if (row.cc) out.cc = row.cc;
    return out;
  }

  /**
   * 功能：导出当前有效的 `eg` 行（供 `/health` 与调试口展示）。
   * @returns {EgRow[]} 出口族事实行（最近的 64 条，最新的在前）
   */
  snap(): EgRow[] {
    // 走 `toWire` 而不是手写三个字段：面板要显示探测时间、出口 IP、网络类型、国家，
    // 手写等于每次加字段都得再改一遍，漏改就静默少一列（上一版 `snap` 就是这么把新字段吃掉的）。
    const rows = this.entries(Date.now()).map(([ip, row]) => this.toWire(ip, row));
    rows.sort((a, b) => b.at - a.at);
    return rows.slice(0, 64);
  }
}

/** 进程内唯一的出口族事实表（每个 isolate 一份，读到的远端事实会在冷启动时灌进来） */
export const EG = new EgFacts();

/** 站点×出口族的一条实测样本：成功数 / 总数 / 最后观测时刻 */
interface FamRow {
  ok: number;
  n: number;
  at: number;
}

/**
 * 功能：站点×出口族的实测成功率（本 isolate 内存派生表，不进线协议）。
 * 为什么不扩线协议：七表→八表会牵动 vtShape/golden/DO/FactTables，blast 大；这张表是从真实连接
 * 派生的软定价依据，和 `eg`（中继→族、可跨 isolate 共享的客观事实）不是一类东西。
 * 有界化继承 BoundedMap：先 set 后 prune（7.227 教训），TTL 与 eg 同源。
 */
export class FamFacts {
  /** 站点 → 出口族可用性事实（v4/v6 各成功多少、何时更新） */
  private readonly rows = new BoundedMap<string, FamRow>({
    max: 512,
    ttlMs: FACT_TTL.eg,
    timeOf: (row) => row.at,
  });

  /**
   * 功能：记一条「该站点从该族出口的结果」。
   * @param host 目标站点
   * @param fam 出口族（4 或 6，其它值忽略）
   * @param ok 是否拿到整页（小页/业务 403 不算成功）
   * @param now 当前时间
   * @returns 无
   */
  note(host: string, fam: number, ok: boolean, now = Date.now()): void {
    if (!host || (fam !== 4 && fam !== 6)) return;
    const key = host + "|" + fam;
    // 过期行必须当「不存在」：`rate()` 只认 TTL 内的样本。写入端若继续在原行上累加并刷新 `at`，
    // 那条过期判据就永远不会成立 —— 一次真的 v6 回归会被历史均值按住上百次才算得出来（×40 偏置粘住）。
    const cur = this.rows.get(key);
    const row = cur && now - cur.at <= FACT_TTL.eg ? cur : { ok: 0, n: 0, at: now };
    row.n += 1;
    if (ok) row.ok += 1;
    row.at = now;
    this.rows.set(key, row);
    if (this.rows.size > this.rows.capacity()) this.rows.prune(now, false);
  }

  /**
   * 功能：读该站点该族的实测成功率与样本数。
   * @param host 目标站点
   * @param fam 出口族
   * @param now 当前时间
   * @returns 成功率 r 与样本数 n；无样本或过期时 n=0
   */
  rate(host: string, fam: number, now = Date.now()): { r: number; n: number } {
    if (!host || (fam !== 4 && fam !== 6)) return { r: 0, n: 0 };
    const row = this.rows.get(host + "|" + fam);
    if (!row || now - row.at > FACT_TTL.eg) return { r: 0, n: 0 };
    return { r: row.n > 0 ? row.ok / row.n : 0, n: row.n };
  }

  /**
   * 功能：当前样本对数（调试与测试隔离用）。
   * @returns 表内行数
   */
  size(): number {
    return this.rows.size;
  }

  /**
   * 功能：清空全部样本（测试隔离用）。
   * @returns 无
   */
  clear(): void {
    this.rows.clear();
  }
}

/** 进程内唯一的站点×出口族实测表（每个 isolate 一份，不跨 isolate 共享统计） */
export const FAM = new FamFacts();

/** 「整页」门槛：CF 托管站点对 v6 出口一律回 737B 左右的小页，能出 20KB 说明这条通道确实走了 v4 */
export const EG_BIG = PAGE_ABS.big;

/** `tiny` 上限：与 `commitfact` 的 `TINY_ABS` 同源，避免两处口径漂移 */
export const EG_TINY = PAGE_ABS.tiny;

/**
 * 网络类型的存储编码：`EgRow.q` 存的就是这个数组的下标（0 住宅 / 1 移动 / 2 商业 / 3 机房）。
 * 为什么用下标而不是字符串：一行要上云、要进 KV 快照，`"residential"` 这种字符串占 11 字节，
 * 而族、国家、出口 IP 已经在同一行里了，能用 1 个数字表达的就不该再占一截带宽。
 */
export const EG_KINDS: readonly IpKind[] = [IpKind.Residential, IpKind.Mobile, IpKind.Business, IpKind.Hosting];

/**
 * 功能：把 `IpKind` 转成存储编码；未知或无法归类一律 0（住宅档，倍率最低、最保守）。
 * @param {IpKind} kind 网络类型
 * @returns {number} 0..3 的下标
 */
export function qualityCode(kind: IpKind): number {
  const idx = EG_KINDS.indexOf(kind);
  return idx < 0 ? 0 : idx;
}

/**
 * 功能：网络类型的**保守**质量倍率（用户确认的取值）——机房 ×1.6、商业 ×1.2、移动 ×1.1、住宅 ×1.0。
 *
 * 为什么这么小：x.com 这类 CF 站点的 403 是**出口地址族**决定的（737 B `IPv6` 页），与网络类型无关；
 * 网络类型只在「族相同、其他证据都打平」时才有意义。倍率给大了会把一条实测能用的机房中继压到
 * 一条没量过的住宅中继后面，反而回到盲选。所以它只放在 `factMul` 的最后一级（最大 1.6，远小于
 * 族偏置的 2–40）。
 * @param {number} q 存储编码（`qualityCode` 的结果），可缺省
 * @returns {number} 乘数（≥1）
 */
export function qualityMul(q?: number): number {
  if (q === 3) return 1.6;
  if (q === 2) return 1.2;
  if (q === 1) return 1.1;
  return 1;
}

/** 推导 `eg` 时可用的旁证：都是「数据面已经发生的事实」，不需要任何额外探测 */
interface EgEv {
  /** 同窗口是否另有通道对本站出过 ≥20KB 整页（小页 ⇒ 族级拒绝的必要对照） */
  peerBig?: boolean;
  /** 站点「确实能出内容」的旁证（本出口 fetch 200 或同站点别的通道出过整页） */
  known?: boolean;
  /** 本站点已被 DNS 事实确证为纯 v4（有 A 无 AAAA）：此时送到页面就证明中继有 v4 出口 */
  siteV4?: boolean;
  /** 目标是否 CF 托管：只有这类站点会用「20KB 整页」区分出口族（见下面三条规则） */
  cf?: boolean;
}

/**
 * 功能：从一次真实连接的响应推导中继出口族，并写进事实表（`eg` 的**唯一**生产来源）。
 * 为什么不用主动探测：实测 `probeTf` 的自定义 `dial` 连到的是探测器自己的出口（本机返回本机公网 IP、
 * 生产 DO 返回 Cloudflare 自有网段），据此判族会把 v4 中继反向加权，比不判更差（清单 §I）。
 * 三条规则，按证据强度排：整页 ⇒ v4（硬）；`known` 成立时的小页 ⇒ v6（族级拒绝）；纯 v4 站点送页 ⇒ v4。
 * @param {string} ip 中继 IP（不带端口）
 * @param {number} down 本次下行字节数
 * @param {EgEv} ev 旁证（缺省为空对象，任一成立才可能写）
 * @param {number} now 观测时间
 * @returns {number} 本次写入的族（4 或 6），没写返回 0
 */
export function egDerive(ip: string, down: number, ev: EgEv = {}, now = Date.now()): number {
  if (!ip) return 0;
  // 「送到了真实内容 ⇒ v4」只在 CF 托管站点上成立：别的站点 v6 出口也能出整页，拿它判族会把 v6 中继标成 v4，
  // 之后打 CF 站点时按 ×1 优先选它（本地闭环证明里正是这种反向标注最伤）。
  // 门槛用 EG_TINY 而不是 EG_BIG：v6 出口在 x.com 这类 CF 站点固定回 737B 的族拒绝页，
  // 真实业务页哪怕只有 4KB（x.com 隧道首页实测 4107B）也明显更大。旧口径要 ≥EG_BIG 才算 v4，
  // 结果 x.com 的 4107B 落在 EG_TINY~EG_BIG 的灰色地带两条规则都不满足 → EG 表恒空（线上 egSent=0/egDO=0），
  // 冷 isolate 无法区分 v4/v6 中继只能随机选，8 条里 4 条是 v6 出口 → 全分组偶发 737B IPv6 403。
  if (down > EG_TINY && ev.cf) {
    EG.note(ip, 4, now);
    return 4;
  }
  // 小页 + 「站点能出内容」的旁证 ⇒ 差分成因明确：站点没拒绝所有人，是这条通道的出口被拒
  if (down > 0 && down <= EG_TINY && ev.cf && (ev.peerBig || ev.known)) {
    EG.note(ip, 6, now);
    return 6;
  }
  // 纯 v4 站点（DNS 确证无 AAAA）能送到页面 ⇒ 这条中继一定走 v4（v6-only 中继到不了它）
  if (down > 0 && ev.siteV4) {
    EG.note(ip, 4, now);
    return 4;
  }
  return 0;
}

/**
 * 功能：统计一组中继的出口族分布 —— `alive` 里到底有几条 v4 出口，是 v8 的一等预算项。
 * 为什么要它：好出口为 0 条时排序再好也只有个位数成功率（0→1 条值 82 个点），
 * 所以「有几条 v4 出口」必须能在 `/health` 上直接看到，而不是靠猜。
 * @param {string[]} ips 中继 IP 列表
 * @param {number} now 当前时间
 * @returns {{ v4: number, v6: number, unk: number }} 分布
 */
export function egCounts(ips: string[], now = Date.now()): { v4: number; v6: number; unk: number } {
  let v4 = 0;
  let v6 = 0;
  let unk = 0;
  for (const ip of ips) {
    const f = EG.famOf(ip, now);
    if (f === 4) v4 += 1;
    else if (f === 6) v6 += 1;
    else unk += 1;
  }
  return { v4, v6, unk };
}
