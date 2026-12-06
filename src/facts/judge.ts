import { RELAY_DEMAND } from "../core/relay-demand";
import { ISOLATE } from "../core/state";
// 行为判定（OOP 版）：把「连接收尾的观测」变成判定表结论。
// 只有这里会因流量写判定：probe 级证据（7.69 删除）与客户端回流（从来没接）都不存在。
// 设计目标：① IP 级封锁 1 次请求就能感知；② 业务层 403 绝不被「拦截」——
// 判定只影响「走哪条通道」，永不断开连接；某站点一条通道都不剩时自愈（VerdictTable.clearHost）。
import { PAGE_ABS } from "../core/facts";
import { SC } from "../core/const";
import { trimAged } from "../core/hostmem";
import { TimedMarks } from "../core/table";
/** 一条连接结束后回填给判定层的事件（proxy 产生、判定层消费）。 */
export interface TrafficEvt {
  /** 目标是 CF 托管站点（这类站点直连被自家边缘按 IP 族拒的概率极高） */
  cf?: boolean;
  host: string;
  via: "node" | "direct" | "v6";
  node: string; // 节点键 host:port（直连时为空）
  down: number;
  ok: boolean;
  /** 连接存活毫秒：小响应 + 短寿命 = 大概率是被拒（403/风控） */
  life: number;
  /** 客户端上传字节：上传得多说明是真实业务请求，别按「被拒」处理 */
  up: number;
  /** 事件时间（毫秒）。缺省按处理时刻算；回放/聚合时必须显式传，否则三批会被压成一批 */
  at?: number;
}
import { Chan, DIRECT, chanKey } from "./channel";
import { VT } from "./verdict";
import { recordBlock, recordPass, recordTraffic } from "./observe";
import { cnt } from "../core/counter";
import { HEALTH } from "./relay-health";
import { FACT, SHADOW_TABLE } from "./factshadow";
import type { FactOut } from "./commitfact";
import { PS } from "./psfacts";
import { DNS } from "./dnsfacts";
import { egDerive, EG, FAM } from "./egfacts";
import { BLK } from "./blkfacts";
import { relayIpOf } from "../core/relay-addr";

const BIG = PAGE_ABS.big; // 整页（含握手）的下限
const SMALL_MAX = 12000; // 小响应上限：再大就不当封锁证据
const JUNK_MAX = 6000; // 中继自家默认页的量级
const BASE_TTL = 6 * 3600_000; // 「站点能出整页」的记忆
const NEG_TTL = 600_000; // 短负面记忆：10 分钟后自动失效（只降权，不写封禁）
/** 正记忆：刚出过整页的中继在 10 分钟内优先复用；冷 isolate 的「每连接盲选」是主要残差来源 */
const POS_TTL = 600_000;
// 「这条中继出口对 CF 托管站点不友好」的通用键：只用在本 isolate 的软降权里，
// 不进判定表、不跨 isolate 共享 —— 它是一条统计倾向，不是封锁事实。
export const CF_NEG = "*cf";

/** 判定层的软记忆：逐连接的「倾向」，会过期、会淘汰，但绝不写判定表。 */
export class JudgeMemory {
  /** 短负面记忆：键 `站点|通道`，值 = 到期时间戳。 */
  readonly neg = new TimedMarks({ max: SC.HOST_MEM_MAX, ttlMs: NEG_TTL });
  /** 正记忆：`站点|r:ip` → 到期时间戳（有界，见 markPos） */
  readonly pos = new TimedMarks({ max: SC.HOST_MEM_MAX, ttlMs: POS_TTL });
  /** 站点最近一次「大响应」时间（跨通道差分判封锁） */
  readonly bigByHost = new Map<string, number>();
  /** 最近一次大响应来自哪条通道 */
  readonly bigChan = new Map<string, string>();
  /** 每「站点|通道」的小响应连击数 */
  readonly smCnt = new Map<string, number>();

  /** 记一次短负面倾向：某中继对某站点刚失败过（只软降权，不落硬封锁）
   * @param host 站点名
   * @param ip 中继出口 IP
   * @param now 当前时间
   * @returns 无
   */
  markNeg(host: string, ip: string, now: number): void {
    if (!host || !ip) return;
    // 有界与寿命都在 `TimedMarks` 里：这里只负责「键怎么拼、TTL 取哪个」
    this.neg.mark(host + "|r:" + ip, now);
  }
  /** 查询某中继对某站点是否还在负面记忆期内
   * @param host 站点名
   * @param ip 中继出口 IP
   * @param now 当前时间
   * @returns 是否命中负面记忆
   */
  negOn(host: string, ip: string, now = Date.now()): boolean {
    return this.neg.on(host + "|r:" + ip, now);
  }
  /** 记一次正倾向：某中继刚给本站出过整页，10 分钟内优先复用
   * @param host 站点名
   * @param ip 中继出口 IP
   * @param now 当前时间
   * @returns 无
   */
  markPos(host: string, ip: string, now: number): void {
    if (!host || !ip) return;
    // 与 neg 同一个实现、只是 TTL 与键相同：两处口径不会再各自演化
    this.pos.mark(host + "|r:" + ip, now);
  }
  /** 查询某中继对某站点是否还在正面记忆期内
   * @param host 站点名
   * @param ip 中继出口 IP
   * @param now 当前时间
   * @returns 是否命中正面记忆
   */
  posOn(host: string, ip: string, now = Date.now()): boolean {
    return this.pos.on(host + "|r:" + ip, now);
  }
  /** 记一次整页命中：两张表必须同步裁剪，否则 bigDiff 会读到别站点的通道 */
  noteBig(host: string, ck: string, now: number): void {
    this.bigByHost.set(host, now);
    this.bigChan.set(host, ck);
    if (this.bigByHost.size > SC.HOST_MEM_MAX) {
      trimAged(this.bigByHost);
      for (const h of this.bigChan.keys()) if (!this.bigByHost.has(h)) this.bigChan.delete(h);
    }
  }
  /** 清掉某通道的小响应连击数（整页命中后调：此前的小响应不再算数）
   * @param ck 通道键 `站点|通道`
   * @returns 无
   */
  clearSmall(ck: string): void {
    this.smCnt.delete(ck);
  }
  /** 累加某通道的小响应连击数，超上限按最旧淘汰
   * @param ck 通道键 `站点|通道`
   * @returns 累加后的连击数
   */
  bumpSmall(ck: string): number {
    const n = (this.smCnt.get(ck) || 0) + 1;
    this.smCnt.set(ck, n);
    // 键是「站点|通道」，两个维度都会涨；这里删「计数最小」的：真在刷垃圾页的通道
    // 计数会涨上去（判死看 n>=3），留大删小正是想要的语义。
    if (this.smCnt.size > SC.SM_CNT_MAX) trimAged(this.smCnt, SC.SM_CNT_MAX);
    return n;
  }

  /** 别的通道在 6 小时内是否出过整页（差分判封锁的旁证） */
  bigDiff(host: string, ck: string, now: number): boolean {
    return (this.bigByHost.get(host) || 0) > now - BASE_TTL && this.bigChan.get(host) !== ck;
  }
}

/**
 * 判定器：唯一写「流量证据」的地方，纯内存、无 IO。
 * 7.365 起只做「观测 → 结论」的裁决；软记忆（正负倾向、整页/小响应记忆）交给自己的
 * `JudgeMemory`，与 `VT`/`BLK` 的硬结论分层。
 */
export class Judge {
  /** 本 isolate 的软记忆：不跨 isolate 共享，也不写判定表 */
  readonly memory = new JudgeMemory();

  /** 短负面记忆：委托给 JudgeMemory（保留门面方法，调用点不变） */
  markNeg(host: string, ip: string, now: number): void { this.memory.markNeg(host, ip, now); }
  /** 查询负面记忆 */
  negOn(host: string, ip: string, now = Date.now()): boolean { return this.memory.negOn(host, ip, now); }
  /** 记正记忆 */
  markPos(host: string, ip: string, now: number): void { this.memory.markPos(host, ip, now); }
  /** 查询正记忆 */
  posOn(host: string, ip: string, now = Date.now()): boolean { return this.memory.posOn(host, ip, now); }

  /** 连接收尾的观测 */
  onTraffic(e: TrafficEvt): void {
    if (e.host === ISOLATE.site) return; // 探自己域名必 522（CF 自环），不构成任何通道证据
    // 事件自己的时间戳：回放/聚合的事件必须按发生时间归批，否则三批会被压成一批
    const ty = (e as { at?: number }).at ?? Date.now();
    this.facts(e, ty);
    const chan = this.chanOf(e);
    const ck = e.host + "|" + chanKey(chan);
    // 整页：出口族的硬证据已经在上面的 facts 里提取过，这里只记账
    if (e.ok && e.down >= BIG) {
      this.pageHit(e, chan, ck, ty);
      return;
    }
    // 剩下的判据只针对「一次可疑的小响应」：大响应是正常流量、超时与零字节不是证据
    if (e.down <= 0 || e.down >= SMALL_MAX || e.life > 8000 || e.up > 16384) return;
    this.small(e, chan, ck, ty);
  }

  /**
   * 功能：写入这条观测能撑得起的事实（中继存活度、成功率、封锁投票、出口族推导）。
   * 这一段要碰五张事实表，且生产与影子共用同一次裁决 —— 所以必须在任何判定分支之前跑。
   * @param e 流量事件
   * @param ty 事件自己的时间戳（回放/聚合的事件按发生时间归批）
   * @returns 无
   */
  private facts(e: TrafficEvt, ty: number): void {
    HEALTH.note(e.node, e.down, e.ok); // 中继存活度：与站点无关的那一半证据
    // v8 的写入裁决：`commitFact` 决定「这条观测最多能写一条什么事实」。
    // 生产与影子**共用同一次裁决**（`FACT.decide`）：以前影子先算、生产再算一次，而影子算完就会
    // 推进批次/节流时钟 —— 生产读到的是「刚刚」，于是密集 tiny 流里生产侧永远看到 `R_SINGLE_BATCH`。
    // 分工要写清，否则很容易以为「这里就是唯一的写入口」：
    //   · `ps`（站点×中继的成功率）由这里消费，是唯一的写者；
    //   · `blk`（封锁）不在这里落库 —— 它需要「三批独立确认」的跨事件状态，纯函数持不了，
    //     真正的写者是下面 `BLK.note` 的批次投票，`commitFact` 的 `blk` 裁决只是逐观测的建议；
    //   · `dead` 同理，由拨号器/探活的 `deadNote` 写。
    let out: FactOut = { reason: "" };
    try {
      out = FACT.decide(e, ty);
    } catch {
      /* 影子统计绝不影响真实判定 */
    }
    if (e.via === "node" && e.node && e.host) {
      const pip = relayIpOf(e.node);
      if (pip) {
        // famfacts：站点×出口族的实测成功率（本 isolate 软定价，取代 CF v6 一刀切）。
        // 只记确定族；ok 以「拿到整页」为准（小页/业务 403 不算成功）。
        const pipFam = EG.famOf(pip, ty);
        if (pipFam === 4 || pipFam === 6) FAM.note(e.host, pipFam, e.down >= BIG, ty);
        // 只有「拿到完整响应」才记成功率；tiny 的负样本由 blk 的批次投票负责（§5.1 D14）
        if (out.write && out.write.kind === "ps" && out.write.j.ok) PS.note(e.host, pip, true, ty);
        // B 级负样本：`tiny` + 同窗口有 ≥20KB 对照，但批次还不够三批（A 级），此时不写 `blk`，
        // 但必须让 `ps` 记住这次失败 —— 否则 `ps` 只能因为成功而变便宜（`factor = prior/p` 恒 ≤1），
        // 「这条中继对这个站点不行」这个信息一条也进不去（本地对照里 `ps` 边际为 0 的主因之一）。
        else if (out.reason === "R_TINY_PEER") PS.note(e.host, pip, false, ty);
      }
    }
    // 事件自己的时间戳：回放/聚合的事件必须按发生时间归批，否则三批会被压成一批
    // v8 的 blk：只有「本通道 tiny + 同窗口另一通道出过整页」才投票（三批独立确认后才写行）。
    // 这里只喂证据，不决定顺序 —— 后果是代价 ×6（policy 里乘），候选永远不会被移出。
    if (e.via === "node" && e.node && e.host) {
      const nip = relayIpOf(e.node);
      const row = SHADOW_TABLE.peers.get(e.host);
      // 用事件时间 `ty` 而不是 `Date.now()`：回放/聚合的事件按发生时间判窗口，
      // 否则「同一批事件」在回放时永远看不到对照（与上面归批时钟是同一个坑）。
      // 对照必须来自真正拿到 2xx/3xx 的大响应：失败/5xx 的大响应（down 大但 ok=false）
      // 不是「别的通道能出整页」的证据，拿它投票会让没有 2xx 的证据写进 blk（违背硬约束）。
      const peerBig = !!row && row.some((x) => x.ok && x.down >= BIG && ty - x.at <= PAGE_ABS.win);
      if (nip && e.down > 0 && e.down <= PAGE_ABS.tiny && peerBig) BLK.note({ host: e.host, ip: nip, down: e.down, peerBig: true, at: ty });
      else if (nip && e.down >= BIG) BLK.contra(e.host, nip);
    }

    // 整页是出口族的硬证据，必须在下面「整页直接 return」之前提取，否则永远走不到那条分支。
    if (e.via === "node" && e.node) egDerive(relayIpOf(e.node), e.down, { siteV4: DNS.v6Of(e.host) === 0, cf: !!e.cf }, ty);
  }

  /**
   * 功能：整页响应的记账（站点确实能出内容，本通道恢复正常）。
   * @param e 流量事件
   * @param chan 通道
   * @param ck 通道键（判定表键）
   * @param now 事件时间戳
   * @returns 无
   */
  private pageHit(e: TrafficEvt, chan: Chan, ck: string, now: number): void {
    cnt("trHit");
    // 两张表同步写+裁剪、并清掉该通道的小响应连击：都收在 JudgeMemory 里
    this.memory.noteBig(e.host, ck, now);
    this.memory.clearSmall(ck);
    recordTraffic({ target: e.host, chan, down: e.down, ok: true });
    recordPass({ target: e.host, chan, down: e.down, ok: true });
    // 正记忆：这条中继刚给本站出过整页 —— 10 分钟内优先复用它。
    // 依据只有本 isolate 的观测，不跨 isolate 共享（各 isolate 的出口质量不同）。
    if (e.via === "node" && e.node) this.memory.markPos(e.host, relayIpOf(e.node), now);
    return;
  }

  /**
   * 功能：小响应的判定（本站点能出内容与否，决定「软降权」「提醒中转」还是「落封锁」）。
   * @param e 流量事件
   * @param chan 通道
   * @param ck 通道键（判定表键）
   * @param now 事件时间戳
   * @returns 无
   */
  private small(e: TrafficEvt, chan: Chan, ck: string, now: number): void {
    cnt("trSmall");
    if (e.cf) {
      if (e.down < 900) cnt("sz1");
      else if (e.down < 1500) cnt("sz2");
      else if (e.down < 3000) cnt("sz3");
      else cnt("sz4");
      // 归因：小响应是「直连出口被拒」还是「中继出口被拒」——调参前必须知道钱花在哪条路上
      cnt(e.via === "node" ? "smN" : "smD");
    }
    const n = this.memory.bumpSmall(ck);

    // 中继把自家默认页（nginx）当响应回：这个中继对任何站点都是废的，攒 3 次判死
    if (e.ok && e.via === "node" && e.down < JUNK_MAX && n >= 3) {
      this.markBlocked(e, chan, ck, now);
      return;
    }
    // 「这条通道被拒」的唯一旁证：同站点**另一条**通道 6 小时内出过整页（差分成因明确）。
    // 本出口 fetch 的 200 只说明 CF 自己出得去，不能当旁证——实测同一时刻 fetch 200 → 隧道 403；
    // 小响应（tiny 量级）只是诊断标签，业务 403 与 v6 拒绝页在此不可区分，绝不能据此判死。
    const bigDiff = this.memory.bigDiff(e.host, ck, now);
    const known = bigDiff;
    // 短负面记忆：只要「站点确实能出整页」的旁证成立，就把这条通道对该站点软降权 10 分钟。
    // 它是选路层的排序依据，不是封锁结论 —— 突发负载下一条连接就会换别的通道。
    if (known && e.via === "node") {
      const nip = e.node ? relayIpOf(e.node) : "";
      // 只做本 isolate 的软降权（10 分钟），**不写通配封锁**：
      // 曾经试过用 `*|r:<中继>` 把「这条中继出口走 v6」共享给其他 isolate，实测副作用更大 ——
      // 通配行 30 分钟才过期，几轮突发就能把大半中继标死，可用池变薄后连接反而更差（失败率 10→20%）。
      // 结论：出口地址族确实可以共享，但必须走「带节点名的软标记 + 有界表」，不能复用硬封锁通道。
      if (nip) this.memory.markNeg(e.host, nip, now);
      // 同一份证据再记一份「这条中继对 CF 托管站点不友好」：出口地址族这类毛病与具体站点无关，
      // 学一次就能惠及所有 CF 托管目标（仍只在本 isolate 生效、10 分钟过期）。
      if (nip && e.cf) this.memory.markNeg(CF_NEG, nip, now);
    }
    // 出口族只能从「这次真拿到了什么」反推：整页 ⇒ v4；同类小页且有整页对照 ⇒ v6。
    if (e.via === "node" && e.node) egDerive(relayIpOf(e.node), e.down, { peerBig: bigDiff, known, siteV4: DNS.v6Of(e.host) === 0, cf: !!e.cf }, now);
    if (!known) {
      if (n >= 2 || e.cf) {
        // 只提醒「下次优先中转」，不下判定
        RELAY_DEMAND.set(e.host, now + SC.PX_LEARN);
        // 键是客户端带来的站点名，不是有限集合：以前只有 attacher 那条路封顶，
        // 这里两条路都能写，过期行又只有 cron 会清 —— 统一按 SC.PX_MAX 压回去。
        trimAged(RELAY_DEMAND, SC.PX_MAX);
      }
      return;
    }
    this.markBlocked(e, chan, ck, now);
  }

  /** 选路用：该通道是否被判死 */
  blocked(host: string, ip: string): boolean {
    return VT.bad(host, "r:" + ip);
  }

  /**
   * 功能：私有：落一条封锁结论（强证据，覆盖流量弱证据），并写一条日志。
   * @param e 流量事件（目标、上行/下行字节）
   * @param chan 通道
   * @param ck 通道键（判定表键）
   * @param now 当前时间戳
   * @returns 无
   */
  private markBlocked(e: TrafficEvt, chan: Chan, ck: string, now: number): void {
    this.memory.smCnt.delete(ck);
    recordBlock({ target: e.host, chan, down: e.down, ok: false });
    RELAY_DEMAND.set(e.host, now + SC.PX_LEARN);
    trimAged(RELAY_DEMAND, SC.PX_MAX);
  }

  /**
   * 功能：私有：由流量事件构造通道对象（经中转带 IP，否则直连）。
   * @param e 流量事件
   * @returns 通道对象
   */
  private chanOf(e: TrafficEvt): Chan {
    const ip = e.node ? relayIpOf(e.node) : "";
    return e.via === "node" && ip ? { kind: "r", ip } : DIRECT;
  }
}

/** 进程内唯一判定器 */
export const JUDGE = new Judge();

