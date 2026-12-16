import { NODE_MEMORY } from "../core/node-memory";
import { POOL_MEMORY } from "../px/pool-memory";
import { RELAY_DEMAND } from "../core/relay-demand";
import { eachLimit, errMsg } from "../core/util";
import { CRON_HEART_KEY } from "../core/const";

import { logErr } from "../nodes/metrics";
import { BudgetLedger } from "../core/budget-ledger";
import { BudgetedIO } from "../core/budgeted-io";
import { cnt } from "../core/counter";
import { CRON_LOCK } from "../core/lock";
import { cronScan, ensurePool, flushPx } from "../px/pool";
import { RELAY_FAMILY } from "../px/relay-family";
import { hotSave } from "../px/alive";
import { DNS_BATCH, planRound } from "../route/budget";
import { refreshPanelOrder } from "../route/read-models";
import type { Plan } from "../route/budget";
import { runTfb } from "../route/tfb";
import { TFB } from "../facts/tfbbook";
import { DNS } from "../facts/dnsfacts";
import { probeFam } from "../proxy/dial";
import { SEL, SOCKS } from "../px/selector";
import { flushSnap, kvSet, PEND, qualSnapWrite, restorePick, restoreUsage, usageSnapGet, usageSnapWrite } from "../store/index";
import { loadUsers } from "../proxy/protocol";
import { vtLoad } from "../store/verdictsync";

/**
 * 定时任务（每 30 分钟）：探活候选池 → 推计量 → 落 seed → 续回并写用量快照。
 * 每轮每类最多写一次 KV，避免额度被定时任务吃掉。
 * cronBusy：Cron Triggers 偶发重投递（同事件 30 分钟里可能来两次），或者手动
 * refresh=1 和 cron 撞车；两轮 cronScan 同时跑会双写 seed、双跑探活。
 * @param env 环境变量
 * @param ctx 执行上下文（整轮挂在 `waitUntil` 上，不阻塞响应）
 * @returns 无
 */
export async function runCron(env: Env, ctx: ExecutionContext): Promise<void> {
  // 闸门检查在 waitUntil 之前：忙时连任务都不排，而不是排一个立即返回的空任务。
  // 同一 isolate 内 JS 单线程，check + set 之间不会被打断。
  // 闸门是「持有时间戳 + 截止时间」：上一轮超过 CRON_STALE_MS 还没收尾就允许接管，
  // 否则一次卡死的 DO 子请求会让这个 isolate 的 cron 永久停摆（连手动 refresh 也被挡）。
  if (!CRON_LOCK.claim()) return;
  // 持有令牌：接管者把 heldAt 换成自己的时刻后，本轮收尾的 release 不该清掉它
  const cronHeld = CRON_LOCK.heldAt;
  ctx.waitUntil(
    (async () => {
      // 心跳：cron 是唯一没有请求方的后台路径，产出只有 KV 写入。没有这一行时，
      // 「调度没触发」与「跑挂了」与「跑完但没得做」在外面完全一样（7.467 就是靠它才可能定论 ——
      // 当时 `qual:snap` 始终不存在，而调度确实存在）。两次写/30 分钟，额度可忽略。
      await kvSet(env, CRON_HEART_KEY, { at: Date.now(), stage: "start" }).catch(() => cnt("cronHbFail"));
      let stage = "once";
      try {
        await new CronRound(env).run();
        stage = "done";
      } catch (e) {
        // 失败也要落心跳：只在日志里留一行的话，部署后 isolate 一换就再也看不到
        stage = "fail";
        logErr(`cron ${stage}: ${errMsg(e)}`);
      } finally {
        CRON_LOCK.release(cronHeld);
        await kvSet(env, CRON_HEART_KEY, { at: Date.now(), stage }).catch(() => cnt("cronHbFail"));
      }
    })(),
  );
}

/**
 * 一轮 cron 的全部动作。
 *
 * 为什么是一个类而不是一串自由函数：`env` / `plan`（本轮额度分账）/ `gate`（子请求账本）
 * 这三个值要被八段动作共享，而它们**必须来自同一个 plan** —— 以前靠参数逐个往下传，
 * 任何一段漏传就会静默跑在别的账本上（7.567 的 `plan.sub` 就是这样算完就丢的）。
 * 收成字段后，「这一轮用哪份额度」只有一个来源，构造时就固定下来。
 */
export class CronRound {
  /** 本轮环境（KV / DO / 变量绑定）。 */
  private readonly env: Env;
  /** 本轮额度分账：准入次数、可分配子请求额度、三批「每人一次 DO」的人数上限。 */
  private readonly plan: Plan;
  /** 本轮子请求账本：上限直接取 `plan.sub`，不再是另一套默认值。 */
  private readonly gate: BudgetedIO;

  /**
   * 功能：开一轮 cron，先把额度算清再动手。
   * @param env 环境变量
   */
  constructor(env: Env) {
    this.env = env;
    // 一轮 cron 的额度先算清：探活次数（connect 账）与剩余 fetch 额度（子请求账）。
    this.plan = planRound(POOL_MEMORY.rows.length, NODE_MEMORY.alive.size);
    // 一轮 cron = 一份额度：池子扫描、站点判定、DoH 探测都从这里取号（7.362）
    // `plan.sub` 必须真的交给账本：不带 caps 时它是注释，谁都能在 dnsBatch 里多发几次而没人拦
    this.gate = new BudgetedIO(new BudgetLedger("cron", { sub: this.plan.sub }));
  }

  /**
   * 功能：跑完整一轮。
   * @returns 无
   */
  async run(): Promise<void> {
    // 前四段（探活 / 族探测 / 热清单 / 事实快照）共用一份 gate，但每段各自隔离异常：
    // 曾经这里是一个大 try —— scanPool 在预算耗尽时抛 BudgetExhausted，后面的 socksSeed /
    // panelSeed / qualSnapshot / siteFacts 全被跳过。线上日志每小时一条 `cron: budget exhausted: connect`，
    // 名次表因此永远没有被 cron 刷新过（7.575 面板「只剩 8 行」的另一半根因）。
    // 一段失败只记日志，下一段照跑；持久化的三段（待上报 / seed / 用量快照）仍必须照跑。
    await this.stage("scanPool", () => this.scanPool());
    await this.stage("familyFacts", () => this.familyFacts());
    await this.stage("hotList", () => this.hotList());
    await this.stage("socksSeed", () => this.socksSeed());
    await this.stage("panelSeed", () => this.panelSeed());
    await this.stage("qualSnapshot", () => this.qualSnapshot());
    await this.stage("siteFacts", () => this.siteFacts());
    await this.flushPending();
    await this.seedBackfill();
    await this.usageBackfill();
    await this.flushSnapshot();
  }

  /**
   * 功能：跑一段 cron 子任务，异常只记一行日志，不影响后面的段。
   * @param name 段名（写进日志 tag，便于定位是哪一段失败）
   * @param fn 要跑的子任务
   * @returns 无
   */
  private async stage(name: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      // 保留原来的日志前缀 `cron: `，既有日志检索与线上证据口径不变
      logErr(`cron: ${errMsg(e)}`, name);
    }
  }

  /**
   * 功能：在 cron 里预建面板名次表，让冷 isolate 读到 KV 里的现成名次。
   *
   * 为什么要在 cron 做：`/regions` 的 1102 来自「冷 isolate 现算 1600 行名次」——
   * 请求侧已经改成只材料化本页，但名次本身仍要算一次；把这唯一贵的一步挪到 cron，
   * 用户请求就只剩读表和 40 行材料化。池子为空时**不刷新**：那会写出近乎空的名次表，
   * 比旧表更糟（页面会突然只剩存活节点）。
   * @returns 无
   */
  private async panelSeed(): Promise<void> {
    // scanPool 可能在前一段就因预算耗尽退出（POOL_MEMORY 没载入），所以这里自己确保池子已读：
    // ensurePool 只读 KV 里的 px:pool:<gen>，不建连、不吃 connect 额度
    if (!POOL_MEMORY.rows.length) await ensurePool(this.env);
    if (!POOL_MEMORY.rows.length) return;
    try {
      const list = await refreshPanelOrder(this.env);
      cnt("panelOrderCron", list.length);
    } catch (e) {
      // 名次表刷新失败不算故障：请求侧会自己补算，只是那一轮要多吃一次 CPU
      logErr(`panel order: ${errMsg(e)}`);
    }
  }

  /**
   * 功能：候选池准入探活（吃 connect 账，不吃 fetch 子请求）。
   * @returns 无
   */
  private async scanPool(): Promise<void> {
    // 准入吃满本轮预算即可：加码函数 alivePlan 在 7.179 删除（它永远是恒等变换，见 ALIVE_TARGET 的文档）
    await cronScan(this.env, this.plan.adm);
  }

  /**
   * 功能：把「族未知」的中继问到答案（选路完全依赖这条事实）。
   * @returns 无
   */
  private async familyFacts(): Promise<void> {
    // 必须放在判定之前 —— 选路依赖这条事实（未知族按 ×2 探索、v6 被压后）
    try {
      const famRound = await RELAY_FAMILY.round(this.env, this.gate);
      cnt("famRound", famRound.learned);
      // 两种「学到 0」要分开记：`tried:0` 是没得探（存活表空或都已有结论，属正常），
      // `tried>0` 才是白烧 —— 混成一条日志会把「正常的空轮」看成故障（7.467）。
      if (!famRound.tried) logErr("fam round 0 (alive 空或都已探过)");
      else if (!famRound.learned) logErr(`fam round tried ${famRound.tried} learned 0`);
    } catch (e) {
      logErr(`fam probe: ${errMsg(e)}`);
    }
  }

  /**
   * 功能：给公共 SOCKS5 池播种 —— 抓一次列表写进 KV 共享清单（`s5:pool`）。
   *
   * 为什么必须由 cron 做：池子按 isolate 存内存，而每个 WS 连接几乎都落在自己的 isolate 上，
   * 「等某条失败连接顺手预热」实测永远等不到（7.570 前线上 `socks5` 日志一行都没有）。
   * cron 每 30 分钟最多 8 个子请求，抓到的地址写回 KV 后，任何 isolate 一次读就有货。
   * @returns 无
   */
  private async socksSeed(): Promise<void> {
    try {
      cnt("s5Seed", await SOCKS.ensure(this.env, this.gate));
    } catch (e) {
      // 播种失败不影响本轮其它动作：下一轮还会再试，冷却也由 `ensure` 自己压住
      logErr(`socks seed: ${errMsg(e)}`);
    }
  }

  /**
   * 功能：把「已验证 v4 中继」写成小热清单，供冷 isolate 起步时先读。
   * @returns 无
   */
  private async hotList(): Promise<void> {
    // 不到 1 KB，比等 `px:pool` 那个几十 KB 的大值或等探测便宜得多；cron 每轮最多一次 KV 写（48 次/天）
    try {
      const hotN = await hotSave(this.env);
      if (hotN) cnt("hotSaved", hotN);
    } catch (e) {
      cnt("hotSaveFail");
      logErr(`hot save: ${errMsg(e)}`);
    }
  }

  /**
   * 功能：把「族 + 国家 + 网络类型」写进 KV 快照，给冷 isolate 的第一次请求用。
   * @returns 无
   */
  private async qualSnapshot(): Promise<void> {
    // 每天最多 24 次写（KV 免费额度 1000 写/天），所以放在 cron 里而不是每个请求里
    try {
      // 先把计量 DO 已汇总的事实拉回本地：cron 每轮都是新 isolate，本内存里往往一行都没有，
      // 于是快照永远是空的（7.463 上线后线上仍是 0 行就是这个原因）。快照要发布的是
      // 「系统已知的客观事实」，不是「这一轮自己探到的」。
      // `vtLoad` 内部已经吞掉失败并记 `vtLoadFail`（7.506），这里不再挂 `.catch(() => 0)` ——
      // 那只吞得掉「vtLoad 自己抛出来的意外」，而那种情况应该让本轮 cron 判成 fail
      // （心跳 `cron.stage` 会显示），而不是悄悄少掉半份快照。
      await vtLoad(this.env);
      const snapResult = await qualSnapWrite(this.env);
      // 只有 ok 才算真写了：其余三种都要在日志里看得见（7.463 之前这里是静默 catch）。
      // 计数必须写成两条字面量调用 —— 三元表达式里的键名 check-wire 扫不到（7.445 踩过）。
      if (snapResult === "ok") cnt("snapQualOk");
      else cnt("snapQualSkip");
      if (snapResult !== "ok" && snapResult !== "gap") logErr(`qual snap ${snapResult}`);
    } catch (e) {
      logErr(`qual snap: ${errMsg(e)}`);
    }
  }

  /**
   * 功能：站点侧两件事 —— 中继判定批（tfb）与「有没有 AAAA」确证（DoH），再让选路收尾。
   * @returns 无
   */
  private async siteFacts(): Promise<void> {
    await this.tfbBatch();
    await this.dnsBatch();
    SEL.afterScan(this.env);
  }

  /**
   * 功能：为一处待验站点跑一批 tfb（每站点 30 分钟最多 3 批，不写 KV）。
   * @returns 无
   */
  private async tfbBatch(): Promise<void> {
    const now = Date.now();
    // 站点过期就把「上一批判定」一起清；起搏记账由 TFB.sweep 按 keep 清理 ——
    // 它同时覆盖「被 trimAged 从 needPx 挤掉」的站点，旧版只清过期那一类，剩下的是永久留行
    for (const [h, t] of RELAY_DEMAND) if (t <= now) { RELAY_DEMAND.delete(h); TFB.verdicts.delete(h); }
    TFB.sweep(RELAY_DEMAND, now);
    for (const [host, until] of RELAY_DEMAND) {
      if (until <= now) continue;
      // due() 里含三道坎：10 分钟间隔、30 分钟窗口归零、每窗口最多 3 批
      if (!TFB.due(host, now)) continue;
      TFB.take(host, now);
      cnt("tfb");
      await runTfb({ env: this.env } as unknown as Parameters<typeof runTfb>[0], host, 2);
      return;
    }
  }

  /**
   * 功能：为待决策站点确证「有没有 AAAA」—— 纯 v4 站点在 v6 出口上结构性过不去，
   * 提前知道就能少发一条注定失败的请求、也少浪费一次探索预算。
   * 只处理 `needPx` 里尚未过期的站点、每轮最多 DNS_BATCH 个（每个站点最多 DOH_ENDPOINTS.length 次 DoH）。
   * @returns 无
   */
  private async dnsBatch(): Promise<void> {
    try {
      const now = Date.now();
      const all = [...RELAY_DEMAND.entries()]
        .filter(([, until]) => until > now)
        .map(([h]) => h)
        .filter((h) => DNS.v6Of(h, now) < 0);
      // 轮转起点按 30 分钟桶推进：`RELAY_DEMAND` 是插入序，固定取前 2 个会让一个查不出 AAAA 的
      // 站点每轮都占住一个槽（DNS_BATCH 就是全部预算），后面的站点一次也探不到。
      const start = all.length ? Math.floor(now / 1_800_000) % all.length : 0;
      const hosts = all.slice(start).concat(all.slice(0, start)).slice(0, DNS_BATCH);
      for (const h of hosts) {
        const probe = await probeFam(h, this.gate);
        if (probe.answered) DNS.note(h, probe.v6, now);
        // 探了但没答上来（超时/网络错误/NXDOMAIN）必须留痕：此前只有成功才 `note`，
        // 于是「答不上来」与「还没探过」在仪表上是同一件事，死站永远占着槽而看不见。
        else cnt("dnsNoAnswer");
      }
      if (hosts.length) cnt("dnsProbe", hosts.length);
    } catch {
      // DoH 失败不影响其它环节，但必须留痕：静默吞掉会让「一轮探测有没有生效」无法从仪表回答
      cnt("dnsFail");
    }
  }

  /**
   * 功能：把内存里攒着的增量推给计量 DO（定时持久化的唯一入口，每轮最多一次）。
   * @returns 无
   */
  private async flushPending(): Promise<void> {
    try {
      await PEND.flush(this.env, true, this.plan.pend);
    } catch (e) {
      // 待上报账本刷不出去 = 用量/事实一直堆在内存里等下一轮，静默吞掉就没人知道它卡了（7.478）
      cnt("pendFlushFail");
      logErr(`pend flush: ${errMsg(e)}`);
    }
  }

  /**
   * 功能：补写脏的 seed（cronScan 内部已落过一次并自带 55 分钟节流）。
   * @returns 无
   */
  private async seedBackfill(): Promise<void> {
    try {
      if (NODE_MEMORY.statisticsDirty) {
        // flushPx 不抛错，只用返回值报告失败（seed 读失败、KV 写失败都在里面）：
        // 以前直接把返回值丢掉，于是「池子代际没前进」在别处表现为「选路慢慢变差」，查不到源头
        const fx = await flushPx(this.env);
        if (!fx.ok) {
          cnt("seedWriteFail");
          logErr(`seed write: ${fx.err || "unknown"}`);
        }
      }
    } catch (e) {
      // flushPx 本身只用返回值报错；能走到这里说明是异常（例如 seed 文档结构损坏）
      cnt("seedWriteFail");
      logErr(`seed flush: ${errMsg(e)}`);
    }
  }

  /**
   * 功能：先把用量快照续回 DO（重建脚本后不会从 0 开始），再写新快照。
   * @returns 无
   */
  private async usageBackfill(): Promise<void> {
    try {
      // 用户一多时 50 个 /set 同时飞出去会把 cron 的 CPU 拉满，限 8 并发
      const snap = await usageSnapGet(this.env);
      if (snap && snap.users) {
        // 每次恢复 = 1 个 DO 子请求：不限量时用户一多就会撞 50 个子请求上限，
        // 而这里的 catch 会吞掉异常、顺带跳过下面的快照写 —— 表现为「用量越用越不记」。
        const allIds = Object.keys(snap.users);
        // 一轮能续回多少个用户，由剩余额度决定（plan.restore）：以前写死 12，
        // 与 48 的硬上限没有任何数量关系，加到第 5 个消费者时就会静默撞线（7.186）。
        const pick = restorePick(allIds, this.plan.restore);
        cnt("restore", pick.length);
        if (allIds.length > pick.length) cnt("restoreSkip", allIds.length - pick.length);
        await eachLimit(pick, 8, (id) => restoreUsage(this.env, id, snap).then(() => undefined));
      }
      const users = await loadUsers(this.env);
      // 读 KV 失败且没有完整缓存时 list 可能缺托管用户：此时写快照会把
      // 这些用户的历史用量整份抹掉，宁可这一轮不写
      // `snap === null` 同时表示「KV 里还没有快照」与「读失败」：两种都交给 usageSnapWrite
      // 自己再读一次 —— 真失败会在 loadPrevUsageSnap 里计数并跳过，而「还没有」必须先建出
      // 骨架，否则首份快照永远写不出来（键不存在 ⇒ 不写 ⇒ 键永远不存在，自锁）。
      if (users.ok !== false) await usageSnapWrite(this.env, users.list, this.plan.snap, snap ?? undefined);
      else cnt("snapUsersFail"); // 用户表读失败 → 这轮不写快照（防抹掉用量），但要能看见
    } catch (e) {
      // 这一块是「续回用量 + 写灾备快照」：抛错时快照与恢复都停了，必须留痕（7.478）
      cnt("usageRunFail");
      logErr(`usage run: ${errMsg(e)}`);
    }
  }

  /**
   * 功能：按「1h/2h + 全局 45 分钟闸门」的节奏写灾备快照。
   * @returns 无
   */
  private async flushSnapshot(): Promise<void> {
    // 不传 force：让 flushSnap 走自己的节奏
    try {
      await flushSnap(this.env);
    } catch (e) {
      // commitSnap 内部已按写失败计过数；能抛到这里的多是读快照/解封失败，同样不能静默
      cnt("snapRunFail");
      logErr(`snap run: ${errMsg(e)}`);
    }
  }
}
