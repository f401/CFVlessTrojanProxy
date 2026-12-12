import * as selection from "./score/selection.mjs";
import * as views from "./score/views.mjs";
import * as store from "./score/store.mjs";
import * as policy from "./score/policy.mjs";
import * as contracts from "./score/contracts.mjs";
import * as transport from "./score/transport.mjs";
import fs from "node:fs";
import { readView, regionsSource } from "./helpers/view-source.mjs";
/**
 * 存储层四段源码拼在一起：`meter.ts`（DO 外壳）/ `meter-state.ts`（账本本体与落盘映射）/ `meteradd.ts`（`/add` 合并）/ `metershard.ts`（分片落盘）。
 * v7.218 把后两块从 `meter.ts` 拆出去（单文件 ≤560 行的硬上限），源码锁断言跟着改成「在存储层存在」，
 * 避免以后每次挪文件都要改一批断言。
 * @returns {string} 四段源码
 */
const storeSrc = () =>
  ["src/store/meter.ts", "src/store/meter-state.ts", "src/store/meteradd.ts", "src/store/metershard.ts"]
    .map((p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : ""))
    .join("\n");

/**
 * 节点统计层五段源码拼在一起：`stat.ts`（门面）、`stat-types.ts`（类型与上限）、`stat-table.ts`（表本体）、
 * `stat-view.ts`（纯派生）、`stat-observe.ts`（观测写入）。
 * v7.282 把这层一分为四，源码锁改成「在整个 stat 模块里存在」，避免以后每次挪文件都要改一批断言。
 * @returns {string} 五段源码
 */
/**
 * 节点统计这一层的源码：类型、表本体、派生视图、九类观测现在都在 `src/nodes/stat.ts` 一个文件里
 * （v7.297 把 7.282 拆出去的四段合了回来 —— 它们没有各自独立的生命周期）。
 * @returns {string} 这一层的源码
 */
const statAll = () => fs.readFileSync("src/nodes/stat.ts", "utf8");

/**
 * 诊断路由的源码拼在一起：`debug.ts`（编排 + 只读表 + 会改状态的写 + 计量 DO 诊断）/ `debug-nets.ts`（会拨号的测量）。
 * v7.283 把原来 450 行的一条 if 链按「读 / 量 / 写」拆开，源码锁改成「在整个诊断模块里存在」。
 * @returns {string} 四段源码
 */
/**
 * 指标层四段源码拼在一起：`metrics.ts`（门面）/ `rtt.ts`（入口 RTT 学习）/ `site.ts`（站点画像与族键）/ `diag.ts`（诊断结论）。
 * v7.284 把 430 行的 `metrics.ts` 拆成四块，源码锁改成「在整个指标模块里存在」。
 * @returns {string} 四段源码
 */
const metricsAll = () =>
  ["src/nodes/metrics.ts"]
    .map((p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : ""))
    .join("\n");

/**
 * 会拨号的诊断分支五段源码拼在一起：`debug-nets.ts`（门面）/ `debug-net-bench.ts`（出口测速）/
 * `debug-net-diag.ts`（站点诊断）/ `debug-net-probe.ts`（三个直接拨号的探针）/ `debug-net-tf.ts`（借 DO 跑 tunnelfetch）。
 * v7.294 把 344 行的 `debug-nets.ts` 按「花哪种预算」拆开，源码锁改成「在整个测网模块里存在」。
 * @returns {string} 五段源码
 */
/**
 * 会拨号的诊断分支：门面、测速、站点诊断、三个探针、判定批与真握手五个类现在都在
 * `src/routes/debug-nets.ts` 一个文件里（v7.297 合回）。
 * @returns {string} 这一层的源码
 */
const netsAll = () => fs.readFileSync("src/routes/debug-nets.ts", "utf8");

/**
 * 整条调试路由的源码：编排（`debug.ts`）+ 只读表 + 会拨号的测量（`debug-nets.ts`）+ 会改状态的写。
 * @returns {string} 四段源码
 */
const debugAll = () =>
  ["src/routes/debug.ts", "src/routes/debug-nets.ts", "src/route/read-models.ts"]
    .map((f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : ""))
    .join("\n");
import * as W from "./_bundle.mjs";
import { webcrypto } from "node:crypto";
import { execFileSync } from "node:child_process";

// Node 18 没有全局 crypto（Workers 有），补一个给 tlsHello() 用
if (!globalThis.crypto) globalThis.crypto = webcrypto;

let pass = 0,
  fail = 0;
/** 功能：读判定表的源码文本（合并成一个文件之后只剩这一份，源码锁读它）。 */
const verdictAll = () => fs.readFileSync("src/facts/verdict.ts", "utf8");
/** 功能：把「站点 × 中继」成功率事实的五个文件合成一段文本（源码锁读它）。 */
const psAll = () => fs.readFileSync("src/facts/psfacts.ts", "utf8");
/** 功能：把一轮池子维护的编排层与三个执行器的源码合并成一段文本（源码锁读它）。 */
const scanAll = () =>
  ["src/px/scan.ts"]
    .map((f) => fs.readFileSync(f, "utf8")).join("\n");
/** 功能：把决策本体、候选排序与 CF 分支树三份源码合并成一段文本（源码锁读它）。 */
const policyAll = () => fs.readFileSync("src/proxy/policy.ts", "utf8");

/** 功能：把挑路的源码合并成一段文本，源码锁读它（四个类现在同在一个文件里）。 */
const pickAll = () => fs.readFileSync("src/px/pickpath.ts", "utf8");
const eq = (n, a, b) => {
  // want 是 undefined / 函数，或拿到的东西是函数时，序列化比较会两边都变成 undefined，
  // 断言永远为真（v7.150 修的空断言：删掉某函数后，旧锁其实一直没在测）。
  const strict = b === undefined || typeof a === "function" || typeof b === "function";
  if (strict ? Object.is(a, b) : JSON.stringify(a) === JSON.stringify(b)) pass++;
  else {
    fail++;


    console.log(`FAIL ${n}\n  got : ${JSON.stringify(a)}\n  want: ${JSON.stringify(b)}`);
  }
};
const ok = (n, c, info = "") => {
  if (c) pass++;
  else {
    fail++;
    console.log(`FAIL ${n}  ${info}`);
  }
};

const reset = () => {
  W.NODE_MEMORY.alive.clear();
  W.NODE_MEMORY.stats.clear();
  W.HOSTS.nodes.clear();
  W.HOSTS.direct.clear();
  W.NODE_MEMORY.rankCache.clear();
  W.SELECTION_MEMORY.current = { lat: "", tput: "" };
  W.SELECTION_MEMORY.previous = { lat: "", tput: "" };
  W.SELECTION_MEMORY.switchedAt = { lat: 0, tput: 0 };
  W.SELECTION_MEMORY.switches = { lat: [], tput: [] };
  // 模拟「新 isolate」：排行表也一起清（生产里池子换代同样会清）
  W.CANDS.reset();
};
const node = (k, patch = {}) => {
  const i = k.lastIndexOf(":");
  W.NODE_MEMORY.alive.set(k, { h: k.slice(0, i), p: Number(k.slice(i + 1)) || 443, cc: "", ms: 100 });
  Object.assign(W.NodeStatsTable.nsGet(k), patch);
};

/* ---------- 1. 直方图分位 ---------- */
reset();
eq("空直方图 p50", W.pcts(W.NodeStatsTable.nsGet("x:1")).p50, 0);
eq("空直方图 p90", W.pcts(W.NodeStatsTable.nsGet("x:1")).p90, 0);

const s1 = W.NodeStatsTable.nsGet("h1:443");
s1.hist[7] = 10; // 2 MB/s 桶
const q1 = W.pcts(s1);
ok("单桶 p50 落在 2MB 附近", q1.p50 > 1.4e6 && q1.p50 < 2.9e6, q1.p50);
ok("单桶 cap ≤ p50*2.5", q1.cap <= q1.p50 * 2.5 + 1, `${q1.cap} vs ${q1.p50}`);

const s2 = W.NodeStatsTable.nsGet("h2:443");
s2.hist[4] = 9;
s2.hist[10] = 1; // 256KB ×9 + 16MB ×1
const q2 = W.pcts(s2);
ok("p90 被单次突发拉高（> p50）", q2.p90 > q2.p50, `${q2.p90} / ${q2.p50}`);
ok("cap 抑制了突发", q2.cap <= q2.p50 * 2.5 + 1);

/* ---------- 2. 打分（v2：读时衰减 + 加权吞吐） ---------- */
reset();
node("a:443", { tcp: 50, tls: 60, okW: 20 });
node("b:443", { tcp: 200, tls: 60, okW: 20 });
ok(
  "lat：低延迟更优",
  W.costOf("a:443", "lat") < W.costOf("b:443", "lat"),
  `${W.costOf("a:443", "lat")} vs ${W.costOf("b:443", "lat")}`,
);

reset();
node("good:443", { tcp: 50, tls: 60, okW: 20 });
node("bad:443", { tcp: 50, tls: 60, okW: 20, failW: 6 });
ok("失败率高更差", W.costOf("bad:443", "lat") > W.costOf("good:443", "lat"));

reset();
node("t1:443", { tcp: 50 });
ok("tput：无样本时用先验（≈5s）", W.costOf("t1:443", "tput") > 4500, W.costOf("t1:443", "tput"));

node("t2:443", { tcp: 50 });
const st2n = W.NODE_MEMORY.stats.get("t2:443");
st2n.hist[9] = 5; // 8 MB/s
st2n.sumW = 5;
st2n.sumW2 = 5;
st2n.recentBytesW = 5 * 1048576;
st2n.lastSampleAt = Date.now();
ok(
  "tput：有效样本后低于先验",
  W.costOf("t2:443", "tput") < W.costOf("t1:443", "tput") - 2000,
  `${W.costOf("t2:443", "tput")} vs ${W.costOf("t1:443", "tput")}`,
);

// 累计字节不能"复活"旧速率：没有近期权重就不该有吞吐置信度
reset();
node("cum:443", { tcp: 50 });
const sc = W.NODE_MEMORY.stats.get("cum:443");
sc.bytesDown = 200 * 1048576;
sc.hist[7] = 5;
eq("旧累计字节不通过吞吐准入", W.scoreParts("cum:443", "tput").confB, 0);

// 读时衰减：不产生新事件，旧样本自己变旧
reset();
node("age:443", { tcp: 50, okW: 10 });
const sa = W.NODE_MEMORY.stats.get("age:443");
const beforeW = W.effView(sa).okW;
sa.at = Date.now() - 6 * 3600e3;
ok("6 小时后有效权重减半", Math.abs(W.effView(sa).okW - beforeW / 2) < 0.01, `${beforeW} → ${W.effView(sa).okW}`);
ok("老化后分数变差", W.costOf("age:443", "lat") > 0);

// 吞吐置信度看"有效窗口数"，不看连接数
reset();
node("one:443", { tcp: 50 });
node("many:443", { tcp: 50 });
const sOne = W.NODE_MEMORY.stats.get("one:443");
sOne.hist[7] = 4;
sOne.sumW = 4;
sOne.sumW2 = 16;
sOne.recentBytesW = 8 * 1048576;
sOne.lastSampleAt = Date.now();
const sMany = W.NODE_MEMORY.stats.get("many:443");
sMany.hist[7] = 4;
sMany.sumW = 4;
sMany.sumW2 = 4;
sMany.recentBytesW = 8 * 1048576;
sMany.lastSampleAt = Date.now();
ok(
  "一个 4 权重样本 nEff=1",
  Math.abs(W.scoreParts("one:443", "tput").nEff - 1) < 0.01,
  String(W.scoreParts("one:443", "tput").nEff),
);
ok(
  "四个独立样本 nEff=4",
  Math.abs(W.scoreParts("many:443", "tput").nEff - 4) < 0.01,
  String(W.scoreParts("many:443", "tput").nEff),
);
ok("多样本置信度更高", W.scoreParts("many:443", "tput").confB > W.scoreParts("one:443", "tput").confB);

// 偶然一次高速不能长期占首位
reset();
node("lucky:443", { tcp: 50 });
const sL = W.NODE_MEMORY.stats.get("lucky:443");
sL.hist[11] = 1;
sL.sumW = 1;
sL.sumW2 = 1;
sL.recentBytesW = 1048576;
sL.lastSampleAt = Date.now();
node("steady:443", { tcp: 50 });
const sS = W.NODE_MEMORY.stats.get("steady:443");
sS.hist[7] = 8;
sS.sumW = 8;
sS.sumW2 = 8;
sS.recentBytesW = 12 * 1048576;
sS.lastSampleAt = Date.now();
ok(
  "偶然高速样本不算数",
  W.costOf("steady:443", "tput") < W.costOf("lucky:443", "tput"),
  `${W.costOf("steady:443", "tput")} vs ${W.costOf("lucky:443", "tput")}`,
);

// v6.35：没有"seed 先验"这回事 —— 吞吐先验是固定常量，置信度只由本地直方图决定
reset();
node("seed:443", { tcp: 50 });
eq("无本地样本时用固定先验", Math.round(W.scoreParts("seed:443", "tput").e10Ms), Math.round((10 * 1048576 / W.SC.PRIOR_BPS) * 1000));
await selection.case001({ W, ok, eq });

/* ---------- 3. 门槛与过滤 ---------- */
reset();
eq("无样本 avail = 0.5", W.availOf(W.NodeStatsTable.nsGet("z:443")), 0.5);
await selection.case002({ W, ok });
reset();
node("u:443", { okW: 2, failW: 8, tcp: 50 });
eq(
  "长期低可用被排除",
  W.CANDS.list("lat").some((x) => x.k === "u:443"),
  false,
);

reset();
node("small:443", { okW: 0, failW: 1, tcp: 50 });
ok(
  "小样本失败只软惩罚，不出局",
  W.CANDS.list("lat").some((x) => x.k === "small:443"),
  true,
);

reset();
node("e:443", { trafficOkW: 0, eCloseP: 6, tcp: 50 });
eq("中转后大量空关闭 → 可疑", W.emptyCloseSuspect("e:443"), true);
eq(
  "可疑节点被排除",
  W.CANDS.list("lat").some((x) => x.k === "e:443"),
  false,
);
// 空关闭计数必须跟着半衰期衰减，否则老账永远赖着，节点一旦攒够 5 次就被永久排除
await selection.case003({ W, ok, eq });

/* ---------- 4. Selector（地区硬要求） ---------- */
await selection.case004({ reset, node, W, eq });

/* ---------- 4b. Selector ---------- */
reset();
W.SELECTION_MEMORY.switchedAt = { lat: 0, tput: 0 };
node("cur:443", { tcp: 400, tls: 60, okW: 20 });
node("new:443", { tcp: 50, tls: 60, okW: 20 });
W.SELECTION_MEMORY.current.lat = "cur:443";
const switched = W.SEL.maybeSwitch({ pxDwellMin: 0 }, "lat");
eq("明显更优 → 切换", switched, true);
eq("切换后 CUR 指向新节点", W.SELECTION_MEMORY.current.lat, "new:443");

reset();
W.SELECTION_MEMORY.switchedAt = { lat: 0, tput: 0 };
node("c1:443", { tcp: 100, tls: 60, okW: 20 });
node("c2:443", { tcp: 105, tls: 60, okW: 20 });
W.SELECTION_MEMORY.current.lat = "c1:443";
eq("差距小于滞回 → 不切", W.SEL.maybeSwitch({ pxDwellMin: 0 }, "lat"), false);

reset();
node("d1:443", { tcp: 300, tls: 60, okW: 20 });
node("d2:443", { tcp: 50, tls: 60, okW: 20 });
W.SELECTION_MEMORY.current.lat = "d1:443";
W.SELECTION_MEMORY.switchedAt.lat = Date.now(); // 刚切过 → 驻留期内
eq("驻留期内不切", W.SEL.maybeSwitch({ pxDwellMin: 0 }, "lat"), false);

// 驻留配置必须真的生效：pxDwellMin=30 且刚切过 30 分钟 → 默认 10 分钟已过，但 30 分钟还没到
eq("dwell 默认 lat 10 分钟", W.dwellOf({}, "lat"), 10 * 60000);
eq("dwell 默认 tput 20 分钟", W.dwellOf({}, "tput"), 20 * 60000);
eq("dwell 接受正数覆盖", W.dwellOf({ pxDwellMin: "30" }, "lat"), 30 * 60000);
eq("dwell 0 回落默认", W.dwellOf({ pxDwellMin: "0" }, "lat"), 10 * 60000);
reset();
node("w1:443", { tcp: 300, tls: 60, okW: 20 });
node("w2:443", { tcp: 50, tls: 60, okW: 20 });
W.SELECTION_MEMORY.current.lat = "w1:443";
W.SELECTION_MEMORY.switchedAt.lat = Date.now() - 30 * 60000;
eq("pxDwellMin=60 覆盖默认 10 分钟", W.SEL.maybeSwitch({ pxDwellMin: "60" }, "lat"), false);
eq("未设置时按默认 10 分钟切换", W.SEL.maybeSwitch({}, "lat"), true);

reset();
node("f1:443", { tcp: 100, okW: 10 });
node("f2:443", { tcp: 200, okW: 10 });
W.SELECTION_MEMORY.current.lat = "f1:443";
W.SELECTION_MEMORY.previous.lat = "f2:443";
W.SELECTION_MEMORY.switchedAt.lat = Date.now();
W.SEL.onFail({}, "lat", "f1:443", false);
eq("切换后 60s 内失败 → 回滚", W.SELECTION_MEMORY.current.lat, "f2:443");

// 回滚目标自己已经冻结/冷却时，不能把游标送回坏节点
reset();
node("g1:443", { tcp: 100, okW: 10 });
node("g2:443", { tcp: 200, okW: 10 });
W.SELECTION_MEMORY.current.lat = "g1:443";
W.SELECTION_MEMORY.previous.lat = "g2:443";
W.SELECTION_MEMORY.switchedAt.lat = Date.now();
W.freezeNode("g2:443");
W.SEL.onFail({}, "lat", "g1:443", false);
ok("不回滚到已冻结的 prev", W.SELECTION_MEMORY.current.lat !== "g2:443", W.SELECTION_MEMORY.current.lat);

/* ---------- 5. Connection（热路径 + tick） ---------- */
reset();
const fakeWs = { bufferedAmount: 0, readyState: 1, send() {}, close() {} };
const c = new W.Connection({}, {}, "tput", "tag");
c.down += 1024;
c.onUp(10);
eq("down 累计", c.down, 1024);
eq("up 累计", c.up, 10);
eq("初始水位 = 2MB", c.mark, 2 * 1024 * 1024);

// 造一个 2 秒、2MB 的窗口
c.node = "n:443";
c.win.begin(Date.now() - 2000, 0, 0);
c.down = 2 * 1024 * 1024;
const keep = await c.tick(fakeWs);
eq("tick 返回 true（未触发背压）", keep, true);
ok("tick 后节点有吞吐样本", (W.NODE_MEMORY.stats.get("n:443").bytesDown || 0) > 0, JSON.stringify(W.NODE_MEMORY.stats.get("n:443")));
eq("tick 推进了水位", c.mark > c.down, true);

// 直连（node 为空）不应产生样本
reset();
const c2 = new W.Connection({}, {}, "lat", "");
c2.down = 2 * 1024 * 1024;
c2.win.begin(Date.now() - 2000, 0, 0);
await c2.tick(fakeWs);
eq("直连不产生吞吐样本", W.NODE_MEMORY.stats.size, 0);

// flush 在没有 id 时静默返回
c2.flush();
eq("无 id 时 flush 不改状态", c2.reportedUp, 0);

/* ---------- 6. 本轮优化的回归 ---------- */
// 鉴权成功但零字节的连接（探测/被客户端立刻取消）也要落 node/direct 计数
reset();
const c3 = new W.Connection({}, {}, "tput", "");
c3.id = "u-test";
c3.node = "n9:443";
const nBefore = W.COUNTER.values.node || 0;
c3.flush(true);
eq("零字节收尾也计入 node", W.COUNTER.values.node, nBefore + 1);

// 面板明细按需生成：只算要展示的节点
reset();
node("p1:443", { tcp: 50, okW: 5 });
node("p2:443", { tcp: 60, okW: 5 });
const only = W.nsOf(["p1:443"]);
eq("nsOf 只算传入的节点", Object.keys(only), ["p1:443"]);
ok("nsOf 带出评分", typeof only["p1:443"].lat === "number" && only["p1:443"].lat > 0);

const px = await W.pxGet({});
eq("pxGet 不再预生成全量明细", px.state.ns, undefined);
eq("pxGet 仍然给出存活列表", px.alive.length, 2);

// 错误日志去重（稳定期不该被同一条错误刷屏）
const e0 = W.ERROR_MEMORY.rows.length;
W.logErr("dup-msg-for-test");
W.logErr("dup-msg-for-test");
eq("5 秒内同一错误只记一次", W.ERROR_MEMORY.rows.length, e0 + 1);

// 成功连接要给节点记 ok/trafficOkW，否则面板永远显示 0、可用性门槛永远不生效
reset();
const c6 = new W.Connection({}, {}, "tput", "");
c6.id = "u3";
c6.node = "ok2:443";
c6.down = 2048;
c6.flush(true);
eq("成功连接记一次 ok", (W.NODE_MEMORY.stats.get("ok2:443") || {}).okW, 1);
eq("成功连接进入可用性样本", (W.NODE_MEMORY.stats.get("ok2:443") || {}).trafficOkW, 1);

// 长连接已经每 60 秒写过站点 bps，收尾不能再用"一生平均"把它拉低
reset();
node("sc:443", {});
const cBps = new W.Connection({}, {}, "tput", "");
cBps.id = "u-bps";
cBps.node = "sc:443";
cBps.host = "stream.test";
cBps.down = 2 * 1024 * 1024;
cBps.tAttach = Date.now() - 1000;
cBps.siteEmitted = 2;
cBps.flush(true);
eq("长连接收尾不覆盖站点 bps", (W.HOSTS.nodes.get("stream.test").get("sc:443") || {}).bps, undefined);

// resetFail 只清计数：成功样本由 flush 统一记一次，不能在这里重复 +1
reset();
node("rf:443", {});
W.SELECTION_MEMORY.failSeen = 1;
W.SELECTION_MEMORY.failCount = 2;
await W.SEL.resetFail({}, "rf:443");
eq("resetFail 不重复记成功", W.NodeStatsTable.nsGet("rf:443").okW, 0);
eq("resetFail 清零记忆", W.SELECTION_MEMORY.failCount, 0);

reset();
const c7 = new W.Connection({}, {}, "tput", "");
c7.id = "u4";
c7.node = "bad2:443";
c7.down = 2048;
c7.failed = true;
c7.flush(true);
eq("断流的连接不记 ok", (W.NODE_MEMORY.stats.get("bad2:443") || {}).okW || 0, 0);

/* ---------- 7. 站点诊断 ---------- */
const hn = (node, cc, n, ok, bad) => ({ node, cc, n, ok, bad, bytes: 0, ttfb: 0 });

eq("无样本 → empty", W.diagVerdict([], { ok: 0, bad: 0 }).kind, "empty");
eq("全部正常 → ok", W.diagVerdict([hn("a", "US", 2, 2, 0)], { ok: 0, bad: 0 }).kind, "ok");
eq("个别节点被拦 → ip", W.diagVerdict([hn("a", "US", 2, 2, 0), hn("b", "DE", 2, 0, 2)], { ok: 0, bad: 0 }).kind, "ip");
eq(
  "同国多节点被拦 → geo",
  W.diagVerdict([hn("a", "BG", 2, 0, 2), hn("b", "BG", 2, 0, 2), hn("c", "DE", 2, 2, 0)], { ok: 0, bad: 0 }).kind,
  "geo",
);
eq("全挂但直连正常 → pool", W.diagVerdict([hn("a", "US", 2, 0, 2)], { ok: 2, bad: 0 }).kind, "pool");
eq("全挂直连也挂 → unknown", W.diagVerdict([hn("a", "US", 2, 0, 2)], { ok: 0, bad: 2 }).kind, "unknown");

W.hostNodeMark("t.example", "n1:443", { ok: true, bad: false, bytes: 100, ttfb: 50 });
W.hostNodeMark("t.example", "n1:443", { ok: false, bad: true, bytes: 10, ttfb: 0 });
const hnStat = W.HOSTS.nodes.get("t.example").get("n1:443");
eq("画像累计 n/ok/bad", [hnStat.n, hnStat.ok, hnStat.bad], [2, 1, 1]);
ok("画像记下 ttfb", hnStat.ttfb === 50, String(hnStat.ttfb));

const hello = W.tlsHello("x.com");
eq("ClientHello 是握手记录", hello[0], 0x16);
ok("ClientHello 里带 SNI", W.toHex(hello).includes(W.toHex(new TextEncoder().encode("x.com"))));

// 长度自洽性检查：TLS 解析器对 ext_len/list_len 极敏感，写错就是 decode_error
const tlsWalk = (h) => {
  if (((h[3] << 8) | h[4]) !== h.length - 5) return "record len";
  let p = 5;
  if (h[p] !== 1) return "not client_hello";
  const hl = (h[p + 1] << 16) | (h[p + 2] << 8) | h[p + 3];
  if (hl !== h.length - p - 4) return "handshake len";
  p += 4 + 2 + 32;
  p += 1 + h[p];
  const cs = (h[p] << 8) | h[p + 1];
  p += 2 + cs;
  p += 1 + h[p];
  const extLen = (h[p] << 8) | h[p + 1];
  p += 2;
  const end = p + extLen;
  if (end !== h.length) return "ext block len";
  while (p < end) {
    const l = (h[p + 2] << 8) | h[p + 3];
    p += 4 + l;
  }
  return p === end ? "ok" : "ext overflow";
};
eq("ClientHello 长度自洽", tlsWalk(hello), "ok");
eq("长域名也自洽", tlsWalk(W.tlsHello("pbs.twimg.com")), "ok");

/* ---------- 8. Meter DO：单键存储 + 当日计数 ---------- */
const mkDO = (init) => {
  const store = new Map(init || []);
  // 真实运行时里 blockConcurrencyWhile 会挡住后续请求；这里用 gate 模拟
  let gate = Promise.resolve();
  const state = {
    blockConcurrencyWhile: (fn) => {
      gate = Promise.resolve().then(fn);
      return gate;
    },
    storage: {
      get: async (k) => store.get(k),
      put: async (k, v) => {
        store.set(k, v);
      },
      delete: async (k) => {
        store.delete(k);
      },
    },
  };
  const m = new W.Meter(state, {});
  const raw = m.fetch.bind(m);
  m.fetch = async (req) => {
    await gate;
    return raw(req);
  };
  return { store, m };
};
const do1 = mkDO();
await do1.m.fetch(
  new Request("https://m/add", { method: "POST", body: JSON.stringify({ up: 10, down: 20, conns: 1 }) }),
);
await do1.m.fetch(new Request("https://m/add", { method: "POST", body: JSON.stringify({ up: 5, down: 7, conns: 1 }) }));
const j1 = await (await do1.m.fetch(new Request("https://m/get"))).json();
eq("DO 累计", [j1.up, j1.down, j1.conns], [15, 27, 2]);
eq("DO 当前只占一个键（行写入 ÷4）", [...do1.store.keys()], ["a"]);
eq("DO 当日字节", [j1.dU, j1.dD], [15, 27]);

// 旧 isolate 带着昨天的日计数晚到：不能把全局 g 回滚到昨天
await selection.case005({ mkDO, eq });

// 节点快照不能随池子换代无限增长
await selection.case006({ mkDO, eq, ok });

// 老结构（c/e/s/g 四个键）要能读出来并迁移
const legacy = mkDO([
  ["c", JSON.stringify({ up: 100, down: 200, conns: 3, first: 1, ts: 2 })],
  ["g", JSON.stringify({ d: "2026-01-01", conn: 5 })],
  ["s", JSON.stringify({ "1.2.3.4:443": { med: 1 } })],
  ["e", JSON.stringify([{ t: 1, m: "x" }])],
]);
const lj = await (await legacy.m.fetch(new Request("https://m/get"))).json();
eq("老数据能读出来", [lj.up, lj.down, lj.conns], [100, 200, 3]);
eq("迁移后只剩新键", [...legacy.store.keys()], ["a"]);

/* ---------- 9. 站点级选路 ---------- */
reset();
node("fast:443", { tcp: 50, okW: 10 });
node("slow:443", { tcp: 400, okW: 10 });
for (let i = 0; i < 3; i++) {
  W.hostNodeMark("site.test", "fast:443", { ok: true, bad: false, bytes: 1000, ttfb: 60 });
  W.hostNodeMark("site.test", "slow:443", { ok: true, bad: false, bytes: 1000, ttfb: 500 });
}
eq("站点排行：快的在前", W.HOSTS.rank("site.test", "lat")[0].k, "fast:443");

const st1 = { host: "site.test" };
eq("按站点选节点", W.SEL.pick({ pxShadow: 0 }, "tput", st1), "fast:443");
eq("命中偏好不算试探", st1.hostTrial, false);

// 冻结的节点不能出现在站点排行里
W.freezeNode("fast:443");
eq("冻结节点被跳过", W.HOSTS.rank("site.test", "tput")[0].k, "slow:443");
W.NodeStatsTable.nsGet("fast:443").freeUntil = 0;

// 冷启动：新域名第一次一定挑一个没试过的节点
reset();
node("a:443", { tcp: 50 });
node("b:443", { tcp: 80 });
const st2 = { host: "brand-new.test" };
const rndZ = Math.random;
Math.random = () => 0; // 强制走探索分支
const p2 = W.SEL.pick({ pxShadow: 0.05 }, "tput", st2);
Math.random = rndZ;
eq("新域名挑全局最优的未试节点", p2, "a:443");
eq("标记为站点试探", st2.hostTrial, true);
eq("试探节点写回 st.node", st2.node, "a:443");

// 未试节点直接从全局排行里取：和"逐个 costOf 找最小"结果一致，但不再重算
reset();
node("u1:443", { tcp: 50 });
node("u2:443", { tcp: 80 });
node("u3:443", { tcp: 300 });
W.hostNodeMark("untried.test", "u1:443", { ok: 1, bad: 0, bytes: 10, ttfb: 50 });
eq("未试节点 = 全局最优且没在这个站出现过", W.HOSTS.untried("untried.test", "lat"), "u2:443");

// 游标指向上一代候选池的节点：pick 必须自愈，而不是继续拨死地址
reset();
node("v1:443", { tcp: 50 });
node("v2:443", { tcp: 80 });
W.SELECTION_MEMORY.current.lat = "gone:443";
const rndV = Math.random;
Math.random = () => 0.5; // 抽样器带噪声：固定随机数只验"游标自愈 + 选到分更低的"
const pv = W.SEL.pick({ pxShadow: 0 }, "lat", null);
Math.random = rndV;
eq("游标失效 → 选当前最优", pv, "v1:443");
eq("游标自愈写回", W.SELECTION_MEMORY.current.lat, "v1:443");

// 一个候选都没有：返回空，并把游标清掉（不能一直显示已经不存在的节点）
reset();
W.SELECTION_MEMORY.current.lat = "gone:443";
eq("无候选时返回空", W.SEL.pick({ pxShadow: 0 }, "lat", null), "");
eq("无候选时清空游标", W.SELECTION_MEMORY.current.lat, "");

// 两个节点各 1 次样本：有对比就该按站点选，不用等 n>=2
reset();
node("p:443", { tcp: 60 });
node("q:443", { tcp: 300 });
W.hostNodeMark("two.test", "p:443", { ok: true, bad: false, bytes: 100, ttfb: 80 });
W.hostNodeMark("two.test", "q:443", { ok: true, bad: false, bytes: 100, ttfb: 600 });
const st3 = { host: "two.test" };
// 抽样器带随机噪声：固定 Math.random 让这条只验"谁的分更低"
const rndT = Math.random;
Math.random = () => 0.5;
const p3 = W.SEL.pick({ pxShadow: 0 }, "tput", st3);
Math.random = rndT;
eq("两次样本就能比较出快慢", p3, "p:443");

/* ---------- 10. 站点族 / 保质期 / 缓存 ---------- */
eq("api.x.com → x.com", W.hostKey("api.x.com"), "x.com");
eq("img.example.com → example.com", W.hostKey("img.example.com"), "example.com");
eq("www.example.co.uk 保留三段", W.hostKey("www.example.co.uk"), "example.co.uk");
eq("a.b.example.com → example.com", W.hostKey("a.b.example.com"), "example.com");
eq("IP 原样", W.hostKey("1.2.3.4"), "1.2.3.4");

// 同族共享一张表
reset();
node("f1:443", { tcp: 50 });
node("f2:443", { tcp: 60 });
W.hostNodeMark("www.example.com", "f1:443", { ok: true, bad: false, bytes: 100, ttfb: 70 });
W.hostNodeMark("img.example.com", "f2:443", { ok: true, bad: false, bytes: 100, ttfb: 200 });
eq("同族两个域名共用一张表", W.HOSTS.nodes.get("example.com").size, 2);
eq("族内按首字节排序", W.HOSTS.rank("example.com", "lat")[0].k, "f1:443");

// 保质期：7 小时前的样本降权 300ms
reset();
node("old:443", { tcp: 50 });
node("new:443", { tcp: 50 });
W.hostNodeMark("stale.test", "old:443", { ok: true, bad: false, bytes: 1, ttfb: 100 });
W.hostNodeMark("stale.test", "new:443", { ok: true, bad: false, bytes: 1, ttfb: 300 });
W.HOSTS.nodes.get("stale.test").get("old:443").at = Date.now() - 7 * 3600e3;
W.NODE_MEMORY.rankCache.clear();
eq("过期样本被降权", W.HOSTS.rank("stale.test", "lat")[0].k, "new:443");

// 新样本要让缓存失效
W.hostNodeMark("stale.test", "old:443", { ok: true, bad: false, bytes: 1, ttfb: 50 });
eq("新样本刷新排行", W.HOSTS.rank("stale.test", "lat")[0].k, "old:443");

// 站点级 lat 与 tput 可以选出不同节点（TTFB 快 ≠ 带宽大）
reset();
node("fast-ttfb:443", { tcp: 50 });
node("fat-pipe:443", { tcp: 300 });
W.hostNodeMark("speed.test", "fast-ttfb:443", { ok: 1, bad: 0, bytes: 100, ttfb: 50, bps: 1048576 });
W.hostNodeMark("speed.test", "fat-pipe:443", { ok: 1, bad: 0, bytes: 100, ttfb: 300, bps: 8 * 1048576 });
eq("站点 lat：首字节快的优先", W.HOSTS.rank("speed.test", "lat")[0].k, "fast-ttfb:443");
eq("站点 tput：带宽大的优先", W.HOSTS.rank("speed.test", "tput")[0].k, "fat-pipe:443");

// 域名族：写入用 api.x.com，读取用 x.com 也要命中同一张表
reset();
node("g1:443", { tcp: 50 });
W.hostNodeMark("api.github.com", "g1:443", { ok: 1, bad: 0, bytes: 100, ttfb: 60 });
eq("族键读写一致", W.HOSTS.rank("github.com", "lat")[0].k, "g1:443");
const stFam = { host: "api.github.com" };
eq("别名域名按族选节点", W.SEL.pick({ pxShadow: 0 }, "lat", stFam), "g1:443");

/* ---------- 11. 跨 isolate 节点快照 ---------- */
await selection.case007({ W, eq });

// 面板渲染：KB/s 带样本数；没有样本显示"未用"
await views.case008({ W, ok });

/* ---------- 11. v2.1：风险先验 / 不跨 isolate / 自适应探索 ---------- */
reset();
eq("无样本 pFailRisk = 0.1（不加不确定性溢价）", W.pFailOf(W.NodeStatsTable.nsGet("fresh:443")), 0.1);

await selection.case009({ W, ok, eq });

await selection.case010({ W, ok });

reset();
node("e1:443", { tcp: 50 });
node("e2:443", { tcp: 60 });
W.SELECTION_MEMORY.current.tput = "e1:443";
const stE = { host: "explore.test" };
const rnd1 = Math.random;
Math.random = () => 0.07; // 7%：样本不足(10%)会探索，样本够了(5%)不探索
const picked1 = W.SEL.pick({ pxShadow: 0.05 }, "tput", stE);
const explored1 = stE.hostTrial === true;
// 单层抽样器接管探索后，独立探索分支不再按"样本不足"放大到 10%：
// 未测节点靠乐观面（score − βσ）自然被抽，不需要两层探索叠加。
ok("探索率不再按样本数放大", explored1 === false, `picked=${picked1}`);

reset();
node("f1:443", { tcp: 50 });
node("f2:443", { tcp: 60 });
const sf = W.NODE_MEMORY.stats.get("f1:443");
sf.hist[7] = 4;
sf.sumW = 4;
sf.sumW2 = 4;
sf.recentBytesW = 8 * 1048576;
sf.lastSampleAt = Date.now();
W.SELECTION_MEMORY.current.tput = "f1:443";
const stF = { host: "steady.test" };
const picked2 = W.SEL.pick({ pxShadow: 0.05 }, "tput", stF);
Math.random = rnd1;
// f1 有带宽样本（σ 小），f2 一条样本都没有：乐观面会把流量先给 f2 —— 这正是"没有探索率也能探索"
ok("单层抽样器仍会去探未测节点", picked2 === "f2:443", picked2);
eq("没有标记站点试探", stF.hostTrial === true, false);

reset();
node("c1:443", { tcp: 50 });
node("c2:443", { tcp: 60 });
W.CANDS.list("lat");
eq("候选数被记录（观测用）", W.NODE_MEMORY.candidateCount, 2);

/* ---------- 12. 排行缓存 / 站点中途采样 / latN ---------- */
reset();
for (let i = 0; i < 30; i++) node(`m${i}:443`, { tcp: 50 + i, okW: 10 });
const c30 = W.CANDS.list("lat");
eq("30 个候选全部返回", c30.length, 30);
ok("大规模下启用了排行缓存", (W.CANDS.cache.at.lat || 0) > 0);
// 排行缓存按模式各算各的：曾经两模式共用 t，tput 重算会给 lat 续命（实际有效期 40 s）
W.NodeStatsTable.invalidateRank();
eq("缓存起点：30 个候选", W.CANDS.list("lat").length, 30);
W.CANDS.cache.t = Date.now(); // 全局戳是新的……
W.CANDS.cache.at = { lat: Date.now() - 25000, tput: Date.now() }; // ……但 lat 那条是 25 秒前算的
node("pm-new:443", { tcp: 90, okW: 10 });
eq("lat 缓存过期就重算（不被 tput 续命）", W.CANDS.list("lat").length, 31);
W.CANDS.cache.at = { lat: Date.now(), tput: Date.now() - 25000 };
node("pm-new2:443", { tcp: 91, okW: 10 });
eq("lat 缓存新鲜就复用（不白算）", W.CANDS.list("lat").length, 31);

// 线上 alive 实测就是 18 个：低于 CAND_CACHE_MIN(24)，排行全程现算
reset();
for (let i = 0; i < 18; i++) node(`n18-${i}:443`, { tcp: 60 + i, okW: 10 });
W.NodeStatsTable.invalidateRank();
eq("18 个候选全部返回", W.CANDS.list("lat").length, 18);
eq("18 个节点（线上实测值）不启用排行缓存", W.CANDS.cache.at.lat || 0, 0);

/* 探活失败要分原因：err 可能是地区/线路，notTls/noCf 是节点事实 */
W.POOL_MEMORY.probeWhy = {};
W.noteProbe(null);
W.noteProbe({ bad: "not-tls" });
W.noteProbe({ bad: "no-cf-cert" });
W.noteProbe({ ms: 12, tcp: 5, tls: 7 });
eq("探活结果按原因分类", W.POOL_MEMORY.probeWhy, { err: 1, notTls: 1, noCf: 1, ok: 1 });

/* 延迟模式必须能看见带宽：同延迟下 1MB/s 的节点分数要明显更高 */
reset();
node("wide:443", { tcp: 60, okW: 10 });
node("narrow:443", { tcp: 60, okW: 10 });
W.NodeStatsTable.nsSpeed("wide:443", 20 * 1048576, 1048576, {}, 1);
W.NodeStatsTable.nsSpeed("narrow:443", 1 * 1048576, 1048576, {}, 1);
ok(
  "lat：同延迟下窄带宽节点分数更高",
  W.costOf("wide:443", "lat") + 50 < W.costOf("narrow:443", "lat"),
  `${Math.round(W.costOf("wide:443", "lat"))} vs ${Math.round(W.costOf("narrow:443", "lat"))}`,
);

/* 探活高估（420ms）要能被真实样本（80ms）纠正，否则这种节点永远翻不了身 */
reset();
node("shy2:443", { tcp: 420, okW: 10 });
W.NodeStatsTable.nsLatency("shy2:443", 80);
ok("lat：探活高估被真实样本纠正", W.scoreParts("shy2:443", "lat").latencyMs < 200, Math.round(W.scoreParts("shy2:443", "lat").latencyMs));
W.NodeStatsTable.nsGet(c30[0].k).blackUntil = Date.now() + 60000;
eq(
  "缓存之外仍会过滤黑名单",
  W.CANDS.list("lat").some((x) => x.k === c30[0].k),
  false,
);

reset();
node("bs:443", {});
W.hostNodeMark("site-bps.test", "bs:443", { ok: 1, bad: 0, ttfb: 50 });
W.hostNodeMark("site-bps.test", "bs:443", { bps: 1048576 });
const hs = W.HOSTS.nodes.get("site-bps.test").get("bs:443");
eq("中途吞吐采样不算连接样本", hs.n, 1);
ok("站点 bps 记录下来了", hs.bps > 0, String(hs.bps));
W.hostNodeMark("neutral.test", "n0:443", { ok: 0, bad: 0, bytes: 100, ttfb: 100 });
eq("0 字节 0 失败不算站点样本", W.HOSTS.nodes.get("neutral.test").get("n0:443").n, 0);

// 跨 isolate 不再共享品质结论：seed 只留候选名单（k/h/p/cc），
// 延迟/吞吐/成功率/站点偏好一律由本 isolate 自己估
reset();
node("hpb:443", { tcp: 50 });
for (let i = 0; i < 3; i++) W.hostNodeMark("site-seed.test", "hpb:443", { ok: 1, bad: 0, bytes: 1024, ttfb: 80 });
W.hostNodeMark("site-seed.test", "hpb:443", { bps: 2 * 1048576 });
await selection.case011({ W, eq });

// 跨 isolate 快照按流量挑前 16 个，而不是 Map 的前 16 个
reset();
for (let i = 0; i < 20; i++) {
  node(`sn${i}:443`, {});
  W.NodeStatsTable.nsGet(`sn${i}:443`).bytesDown = i * 1024 * 1024;
  W.NodeStatsTable.nsGet(`sn${i}:443`).trafficOkW = i + 1;
}
const snapN = W.spdSnapshot();
ok("快照包含流量最大的节点", !!snapN["sn19:443"], Object.keys(snapN).join(","));
eq("快照最多 16 个", Object.keys(snapN).length, 16);

reset();
node("ln:443", { tcp: 50, probeSamples: 4, okW: 4 });
eq("latN = 探活 + 成功连接", W.scoreParts("ln:443", "lat").latN, 8);

/* ---------- 13. 归因 / 负载 / 快速窗口 / 站点门槛 ---------- */
reset();
await selection.case012({ W, ok, eq });

reset();
node("fk:443", {});
const sfk = W.NodeStatsTable.nsGet("fk:443");
W.NodeStatsTable.nsOk("fk:443", 0, 0);
W.NodeStatsTable.nsFail("fk:443");
W.NodeStatsTable.nsFail("fk:443");
ok("10 分钟窗口内 2 次失败会抬高近期风险", W.pFailFast(sfk) > 0.15, String(W.pFailFast(sfk)));
ok("总分用 max(慢, 快)", W.scoreParts("fk:443", "lat").pFailRisk >= W.pFailFast(sfk));

reset();
await selection.case013({ W, ok });

reset();
const cIn = new W.Connection({}, {}, "tput", "");
cIn.node = "load:443";
cIn.syncInflight();
eq("attach 记在途", W.NODE_MEMORY.inflight.get("load:443"), 1);
cIn.node = "load2:443";
cIn.syncInflight();
eq("换节点迁移在途", [W.NODE_MEMORY.inflight.get("load:443") || 0, W.NODE_MEMORY.inflight.get("load2:443")], [0, 1]);
cIn.clearInflight();
eq("收尾清在途", W.NODE_MEMORY.inflight.get("load2:443") || 0, 0);

reset();
node("busy:443", { tcp: 50, okW: 10 });
node("idle:443", { tcp: 60, okW: 10 });
W.SELECTION_MEMORY.current.tput = "busy:443";
W.NODE_MEMORY.inflight.set("busy:443", 3);
const stLoad = { host: "" };
eq("当前节点过载时溢出到空闲候选", W.SEL.pick({ pxShadow: 0 }, "tput", stLoad), "idle:443");
W.NODE_MEMORY.inflight.clear();

reset();
node("g1:443", { tcp: 50, okW: 10 });
node("g2:443", { tcp: 300, okW: 10 });
node("g3:443", { tcp: 400, okW: 10 });
// 站点样本不足 3 个节点 → 退回全局（pxShadow=0 时不许再偷偷冷启动探索）
reset();
node("g1:443", { tcp: 50, okW: 10 });
node("g2:443", { tcp: 300, okW: 10 });
node("g3:443", { tcp: 400, okW: 10 });
// 只有 2 个节点有站点样本：不够 3 个，应该退回全局（g1）
W.hostNodeMark("thr.test", "g1:443", { ok: 1, bad: 0, bytes: 100, ttfb: 800 });
W.hostNodeMark("thr.test", "g2:443", { ok: 1, bad: 0, bytes: 100, ttfb: 60 });
const rndThr = Math.random;
Math.random = () => 0; // 即使掷出 0 也不能进冷启动分支
const pThr = W.SEL.pick({ pxShadow: 0 }, "lat", { host: "thr.test" });
Math.random = rndThr;
eq("站点样本不足 3 个节点 → 退回全局", pThr, "g1:443");
// 补第三个节点样本后，站点偏好生效
W.hostNodeMark("thr.test", "g3:443", { ok: 1, bad: 0, bytes: 100, ttfb: 400 });
eq("3 个节点有样本 → 站点偏好生效", W.SEL.pick({ pxShadow: 0 }, "lat", { host: "thr.test" }), "g2:443");
// 样本过期（>2h）→ 退回全局
for (const row of W.HOSTS.nodes.get("thr.test").values()) row.at = Date.now() - 3 * 3600e3;
W.NODE_MEMORY.rankCache.clear();
eq("站点样本过期 → 退回全局", W.SEL.pick({ pxShadow: 0 }, "lat", { host: "thr.test" }), "g1:443");

// rtt 老键不存在时只读一次 KV：订阅轮询不能每次都打一次
await selection.case014({ W, eq, ok });

// 全局闸门命中时不能每条连接都读一次 KV：一次检查后本地基线要推进
await selection.case015({ W, eq });

// 日计数批次失败要能退回基线，否则这批连接数永久丢
await selection.case016({ W, eq });

// 真实成功要解除冻结，否则一个 30 分钟冻结只有等它自己过期
await selection.case017({ reset, node, W, eq });

// 影子/站点试探失败只罚节点，不推进全局失败记忆
reset();
node("tr:443", { tcp: 50 });
W.SELECTION_MEMORY.failCount = 0;
W.SELECTION_MEMORY.failSeen = 0;
await W.SEL.bumpFail({}, "tput", "tr:443", true);
eq("影子失败不进全局失败记忆", W.SELECTION_MEMORY.failCount, 0);
eq("影子失败不置失败标志", W.SELECTION_MEMORY.failSeen, 0);
eq("影子失败仍记节点失败", W.NodeStatsTable.nsGet("tr:443").failW >= 1, true);
eq("影子失败冻结节点", W.isFrozen("tr:443"), true);

// 灾备快照不能用 |0：>2^31 的用量会溢出成负数/0
await selection.case018({ W, eq });

// 新失败不能把已有的长冷却缩短
reset();
await selection.case019({ W, ok });
// DO 落盘失败要回滚内存，否则 pendFlush 重发同一批会双计
await store.case020({ W, eq });

// DO 请求串行化：并发 /add 不能交错写坏内存/storage
await selection.case021({ mkDO, eq });

/* ---------- 8d. /add 收到 null / 数组 body 不能把 DO 打 500 ---------- */
await selection.case022({ mkDO, eq });

/* ---------- 8e. /seed 回填历史时也要带回当日字段 ---------- */
await selection.case023({ mkDO, eq });

/* ---------- 9. 影子概率：选择器 / 控制页 / /proxyip 同源 ---------- */
eq("pxShadow 未设置 → 5%", W.shadowRate({}), 0.05);
eq('pxShadow="0" → 关闭探索', W.shadowRate({ pxShadow: "0" }), 0);
eq("pxShadow=0.2 原样", W.shadowRate({ pxShadow: "0.2" }), 0.2);
eq("pxShadow 非法 → 回落 5%", W.shadowRate({ pxShadow: "abc" }), 0.05);
eq("pxShadow 负数 → 回落 5%", W.shadowRate({ pxShadow: "-1" }), 0.05);
eq("pxShadow 封顶 1", W.shadowRate({ pxShadow: "3" }), 1);

/* ---------- 10. 今日用量按 DO 的日期判断 ---------- */
await selection.case024({ W, eq });

/* ---------- 11. /set 恢复累计不能抹掉今日 ---------- */
await selection.case025({ mkDO, eq, ok });

/* ---------- 恢复历史：同日 dU/dD 取较大值，旧日快照不覆盖今天 ---------- */
await selection.case026({ mkDO, eq });

/* ---------- 灾备快照带当日字段，且只合并同一天 ---------- */
await selection.case027({ W, eq });

/* ---------- 12. 并发闸：不漏任务、不超上限 ---------- */
await selection.case028({ W, eq, ok });

/* ---------- 节点快照的 key 不能污染原型 ---------- */
await selection.case029({ mkDO, eq, ok });

/* ---------- 探活不能灌水面板成功率 ---------- */
await selection.case030({ W, eq });

/* ---------- 14. 评分 v2.1：滞回主项 / 地区排除 / 快失败窗口 / 站点衰减 ---------- */
// 滞回按"主项"算：250ms → 60ms 必须切得动（旧实现门槛 0.15×总分=210ms，永远切不动）
reset();
node("hz1:443", { tcp: 250, tls: 60, okW: 20, failW: 2 });
node("hz2:443", { tcp: 60, tls: 60, okW: 20, failW: 2 });
W.SELECTION_MEMORY.current.lat = "hz1:443";
eq("lat 滞回按延迟分量：250ms → 60ms 会切", W.SEL.maybeSwitch({ pxDwellMin: 0 }, "lat"), true);
// 5ms 的差异仍然不切：改的是门槛基准，不是把门槛拿掉
reset();
node("hz3:443", { tcp: 100, tls: 60, okW: 20, failW: 2 });
node("hz4:443", { tcp: 105, tls: 60, okW: 20, failW: 2 });
W.SELECTION_MEMORY.current.lat = "hz3:443";
eq("lat 滞回仍挡住 5ms 抖动", W.SEL.maybeSwitch({ pxDwellMin: 0 }, "lat"), false);

// 地区选路必须和全局候选表共用排除规则
reset();
W.NODE_MEMORY.inflight.clear();
node("rde1:443", { tcp: 60, tls: 10, okW: 5, failW: 0, trafficOkW: 5, eCloseP: 6 });
node("rde2:443", { tcp: 180, tls: 20, okW: 20, failW: 1, trafficOkW: 20, eCloseP: 0 });
W.NODE_MEMORY.alive.get("rde1:443").cc = "DE";
W.NODE_MEMORY.alive.get("rde2:443").cc = "DE";
eq("可疑节点进不了全局候选", W.CANDS.list("lat").some((x) => x.k === "rde1:443"), false);
const rOk = await W.SEL.region({}, "DE", "lat");
eq("地区选路跳过可疑节点", rOk && rOk.h + ":" + rOk.p, "rde2:443");
W.NodeStatsTable.nsFail("rde2:443"); // 冷却 → 硬排除
const rLast = await W.SEL.region({}, "DE", "lat");
eq("地区只剩可疑节点时仍返回（硬要求，不返回 null）", rLast && rLast.h + ":" + rLast.p, "rde1:443");

// 地区选路的负载感知：全国流量不能全压在第一名
reset();
W.NODE_MEMORY.inflight.clear();
node("rjp1:443", { tcp: 60, tls: 10, okW: 20, failW: 1, trafficOkW: 20 });
node("rjp2:443", { tcp: 70, tls: 10, okW: 20, failW: 1, trafficOkW: 20 });
W.NODE_MEMORY.alive.get("rjp1:443").cc = "JP";
W.NODE_MEMORY.alive.get("rjp2:443").cc = "JP";
W.NODE_MEMORY.inflight.set("rjp1:443", 4);
const rLb = await W.SEL.region({}, "JP", "lat");
eq("地区选路避开在途堆积", rLb && rLb.h + ":" + rLb.p, "rjp2:443");
W.NODE_MEMORY.inflight.clear();

// 快失败窗口：9 分钟前的 4 次成功不能把刚刚的 3 次失败稀释成"健康"
reset();
const ffx = W.NodeStatsTable.nsGet("ffx:443");
for (let i = 0; i < 4; i++) W.NodeStatsTable.nsOk("ffx:443", 50, 10);
ffx.winAt -= 9 * 60000;
ffx.at -= 9 * 60000;
for (let i = 0; i < 3; i++) W.NodeStatsTable.nsFail("ffx:443");
ok("旧成功不按次数稀释新失败", W.pFailFast(ffx) > 0.27, String(W.pFailFast(ffx)));
ok("旧成功同时被时间权重压掉", ffx.winOk < 1, String(ffx.winOk));

// 站点画像：一次封禁不是判决书
reset();
W.hostNodeMark("decay.test", "n1:443", { ok: false, bad: true, ttfb: 0 });
W.hostNodeMark("decay.test", "n1:443", { ok: false, bad: true, ttfb: 0 });
const dRec = W.HOSTS.nodes.get("decay.test").get("n1:443");
const dBefore = W.hostScore(dRec, "lat", Date.now());
dRec.at -= 7 * 3600e3;
W.hostNodeMark("decay.test", "n1:443", { ok: true, bad: false, ttfb: 100 });
eq("站点坏样本空闲 7 小时后减半", dRec.bad, 1);
ok("站点分随之回升", W.hostScore(dRec, "lat", Date.now()) < dBefore, `${Math.round(dBefore)}ms`);

// 冷启动不做 6h 轮换：否则第一条 cron 就把第 1 名换成第 2 名
reset();
node("sc1:443", { tcp: 60, okW: 20 });
node("sc2:443", { tcp: 70, okW: 20 });
W.SELECTION_MEMORY.current.lat = "sc1:443";
W.SELECTION_MEMORY.switchedAt = { lat: 0, tput: 0 };
W.SEL.sched({ pxSchedH: 6 });
eq("冷启动不轮换", W.SELECTION_MEMORY.current.lat, "sc1:443");
W.SELECTION_MEMORY.switchedAt = { lat: Date.now() - 7 * 3600e3, tput: 0 };
W.SEL.sched({ pxSchedH: 6 });
eq("6 小时没切换才轮换", W.SELECTION_MEMORY.current.lat, "sc2:443");

// 真实首字节回流：探活快、实际慢的节点不能按探活算延迟
reset();
node("liar:443", { tcp: 25, tls: 40, okW: 5 });
W.NodeStatsTable.nsLatency("liar:443", 420);
ok("真实首字节远慢于探活 → 按真实值算", W.scoreParts("liar:443", "lat").latencyMs > 300, String(W.scoreParts("liar:443", "lat").latencyMs));
reset();
node("honest:443", { tcp: 60, tls: 40, okW: 5 });
W.NodeStatsTable.nsLatency("honest:443", 130);
ok("真实首字节与探活接近 → 不触发", W.scoreParts("honest:443", "lat").latencyMs < 200, String(W.scoreParts("honest:443", "lat").latencyMs));

// —— 单层抽样：未测节点被抽到，测过且差的节点退场 ——
reset();
W.NodeStatsTable.invalidateRank();
node("k1:443", { tcp: 60, okW: 40 });
node("k2:443", { tcp: 400, okW: 40 });
node("k3:443", { tcp: 70 });
await selection.case031({ W, ok });

// —— 回归：pStall 的分母必须是"全部连接的总时长" ——
// 早先只在"这条连接卡过"时才累加 runMs：100 条 30 秒健康连接 + 1 条 5 秒连接卡 2 秒，
// 算出来 pStall=0.34（真实占比 0.0007），单次卡顿白送 800+ ms，还会踩中 +400 的重罚档。
reset();
node("ps:443", { tcp: 100 });
for (let i = 0; i < 100; i++) W.NodeStatsTable.nsStall("ps:443", 0, 30000);
W.NodeStatsTable.nsStall("ps:443", 2000, 5000);
const psV = W.scoreParts("ps:443", "lat").pStall;
ok("pStall 按连接总时长稀释", psV < 0.01, psV.toFixed(5));
ok("pStall 没被抹平（2 秒卡顿还在）", psV > 0.0001, psV.toFixed(5));

// —— 回归：延迟模式的 xferMs 要按样本新鲜度混合先验 ——
// 早先直读 s.capBps，而直方图衰减是等比缩放（分位不变）→ 一周前测到的 16MB/s 永久少算 70ms。
reset();
node("xf:443", { tcp: 100, okW: 20 });
const xf = W.NodeStatsTable.nsGet("xf:443");
xf.hist[7] = 100;
xf.sumW = 100;
xf.sumW2 = 100;
xf.capBps = 16 * 1024 * 1024;
xf.recentBytesW = 100000;
xf.lastSampleAt = Date.now() - 7 * 24 * 3600e3;
const xfOld = W.scoreParts("xf:443", "lat").xferMs;
ok("过期吞吐样本回退先验", xfOld > 70 && xfOld < 90, xfOld.toFixed(1));
xf.lastSampleAt = Date.now();
xf.recentBytesW = 4 * 1024 * 1024;
const xfNew = W.scoreParts("xf:443", "lat").xferMs;
ok("新鲜样本按实测带宽折算", xfNew < 12, xfNew.toFixed(1));

// —— 回归：延迟模式的影子采样必须可达 ——
// 早先探索排在 Thompson 之后，lat 模式只要有已测节点就 return：
// pxShadow=0.5、10 个节点、1000 次 pick 仍然 100% 打同一个节点，池子里除王者外一个样本都没有。
reset();
W.NodeStatsTable.invalidateRank();
node("ex1:443", { tcp: 60, okW: 200 });
node("ex2:443", { tcp: 70 });
node("ex3:443", { tcp: 80 });
const exHit = new Set();
for (let i = 0; i < 400; i++) {
  const k = W.SEL.pick({ pxShadow: 0.5 }, "lat", { host: "" });
  exHit.add(k);
  W.NodeStatsTable.nsOk(k, 0, 0); // 真实连接成功 → 样本 +1，乐观面随样本收缩
}
ok("延迟模式影子采样可达", exHit.size > 1, [...exHit].join(","));
ok("延迟模式大多数请求仍走王者", exHit.has("ex1:443"), [...exHit].join(","));

// —— 回归：吞吐模式也走同一套抽样，不再"粘滞游标" ——
reset();
W.NodeStatsTable.invalidateRank();
node("tp1:443", { tcp: 60, okW: 20 });
node("tp2:443", { tcp: 80, okW: 20 });
const tpHit = new Set();
for (let i = 0; i < 400; i++) tpHit.add(W.SEL.pick({ pxShadow: 0 }, "tput", { host: "" }));
ok("吞吐模式两个候选都抽得到", tpHit.size > 1, [...tpHit].join(","));


// —— CUSUM 变点：一条怪样本不动，连续两条大跳立刻冻结 ——
reset();
node("cu1:443", { tcp: 100, pSum: 100, msLocal: 100 });
W.NodeStatsTable.nsLatency("cu1:443", 400);
ok("延迟变点：单条慢样本不冻结", !W.NodeStatsTable.nsGet("cu1:443").freeUntil, String(W.NodeStatsTable.nsGet("cu1:443").freeUntil || 0));
W.NodeStatsTable.nsLatency("cu1:443", 400);
// 延迟报警写的是 coolLat（「刚刚很慢」），不是 freeUntil（「节点坏了」）：两个来源必须分开，
// 否则触发它的那条连接收尾调 nsOk 就会把它清掉（7.568 起 60 秒冻结在触发连接结束时消失）
ok("延迟变点：连续两条大跳立刻进延迟冻结", W.NodeStatsTable.nsGet("cu1:443").coolLat > Date.now(), String(W.NodeStatsTable.nsGet("cu1:443").coolLat - Date.now()));
ok("延迟冻结也要被 isFrozen 认", W.isFrozen("cu1:443"), String(W.NodeStatsTable.nsGet("cu1:443").coolLat - Date.now()));
ok("延迟冻结不写 freeUntil（不污染「坏节点」语义）", !W.NodeStatsTable.nsGet("cu1:443").freeUntil, String(W.NodeStatsTable.nsGet("cu1:443").freeUntil || 0));

// —— CUSUM 吞吐：带宽崩塌后 cap 立刻掉下来，老直方图不再拖一周 ——
reset();
node("cb1:443", { tcp: 60 });
for (let i = 0; i < 3; i++) W.NodeStatsTable.nsSpeed("cb1:443", 8 * 1048576, 512 * 1024, {});
const capBoom = W.NodeStatsTable.nsGet("cb1:443").capBps;
W.NodeStatsTable.nsSpeed("cb1:443", 512 * 1024, 512 * 1024, {});
const capBust = W.NodeStatsTable.nsGet("cb1:443").capBps;
ok("吞吐变点：崩塌样本立刻改写 capBps", capBoom > 4 * 1048576 && capBust < 1048576, `${capBoom} -> ${capBust}`);

// —— 稳健抖动：一条 5 秒的怪连接不该把抖动抬到秒级（MAD，不是方差）——
reset();
node("jt1:443", { tcp: 100 });
for (let i = 0; i < 5; i++) W.NodeStatsTable.nsLatency("jt1:443", 100);
const jit0 = W.scoreParts("jt1:443", "lat").jitMs;
W.NodeStatsTable.nsLatency("jt1:443", 5000);
const jit1 = W.scoreParts("jt1:443", "lat").jitMs;
ok("抖动对单条离群连接不敏感", jit1 < 400, `${jit0.toFixed(1)} -> ${jit1.toFixed(1)}`);

// —— S 参数化：小对象看延迟，批量看带宽 ——
reset();
W.NodeStatsTable.invalidateRank();
const now0 = Date.now();
node("za:443", { tcp: 60, pSum: 60, msLocal: 60, okW: 20, capBps: 4 * 1048576, lastSampleAt: now0 });
node("zb:443", { tcp: 120, pSum: 120, msLocal: 120, okW: 20, capBps: 20 * 1048576, lastSampleAt: now0 });
const szI = (k) => W.scoreParts(k, "lat", now0, false, W.SC.SZ_I).score;
const szB = (k) => W.scoreParts(k, "lat", now0, false, W.SC.SZ_B).score;
ok("S=64KB 时选低延迟节点", szI("za:443") < szI("zb:443"), `${szI("za:443").toFixed(0)} vs ${szI("zb:443").toFixed(0)}`);
ok("S=16MB 时选大带宽节点", szB("zb:443") < szB("za:443"), `${szB("za:443").toFixed(0)} vs ${szB("zb:443").toFixed(0)}`);
const rndSZ = Math.random;
Math.random = () => 0.5;
const envS = { pxShadow: 0 };
const pickI = W.SEL.pick(envS, "lat", { host: "", targetBytes: W.SC.SZ_I });
const pickB = W.SEL.pick(envS, "lat", { host: "", targetBytes: W.SC.SZ_B });
Math.random = rndSZ;
ok("pick 会把目标流量传进打分", pickI === "za:443" && pickB === "zb:443", `${pickI} / ${pickB}`);

// —— 兜底：全池都在冷却时也必须给出节点 ——
// 返回空串会让 session 直接 cnt("dead")，哪怕池子里还有节点只是暂时被罚
reset();
W.NodeStatsTable.invalidateRank();
node("fb1:443", { tcp: 60, okW: 20, blackUntil: Date.now() + 600000 });
node("fb2:443", { tcp: 80, okW: 20, blackUntil: Date.now() + 60000 });
const fbPick = W.SEL.pick({ pxShadow: 0 }, "lat", { host: "" });
ok("全池冷却时兜底选最早恢复的节点", fbPick === "fb2:443", fbPick);
node("fb3:443", { tcp: 70, okW: 20, freeUntil: Date.now() + 1800000 });
const fbPick2 = W.SEL.pick({ pxShadow: 0 }, "lat", { host: "" });
ok("冻结节点排在冷却节点之后", fbPick2 === "fb2:443", fbPick2);


// 失败阶梯跟池子大小走：小池子首档 10 s，大池子 60 s
reset();
for (let i = 0; i < 6; i++) node("sm" + i + ":443", { tcp: 100 });
W.NodeStatsTable.nsFail("sm0:443");
const blSmall = W.NodeStatsTable.nsGet("sm0:443").blackUntil - Date.now();
ok("小池子失败首档 ≈10 秒", blSmall > 8000 && blSmall < 12000, blSmall);
reset();
for (let i = 0; i < 20; i++) node("bg" + i + ":443", { tcp: 100 });
W.NodeStatsTable.nsFail("bg0:443");
const blBig = W.NodeStatsTable.nsGet("bg0:443").blackUntil - Date.now();
ok("大池子失败首档 ≈60 秒", blBig > 55000 && blBig < 65000, blBig);

// 连接观测按节点聚合（n/ok/p50/p95），不再是一条连接一行
reset();
W.TRAFFIC_MEMORY.aggregates.clear();
W.TRAFFIC_MEMORY.aggregates.set("x:443", { n: 3, ok: 2, dn: 4096, v: [100, 200, 300] });
const cl = W.PEND.clSnap(10);
ok("连接观测按节点聚合", cl.length === 1 && cl[0].k === "x:443" && cl[0].n === 3 && cl[0].ok === 2 && cl[0].p50 === 200, JSON.stringify(cl));
ok("聚合后的下行字节累加", cl.length === 1 && cl[0].dn === 4096, cl.length ? cl[0].dn : -1);


/* ---------- 28. 大池分片重建（2000 候选不再有 4 ms 尖峰） ---------- */
reset();
for (let i = 0; i < 1300; i++) node(`b${i}:443`, { tcp: 50 + i, okW: 10 });
W.NodeStatsTable.invalidateRank();
const br1 = W.CANDS.list("lat");
ok("大池分片：首片就能给出候选", br1.length > 0 && br1.length <= 128, String(br1.length));
eq("大池分片：每片只推进 128 个", W.CANDS.cache.step.lat.pos, 128);
ok("大池分片：首片只覆盖前 128 个", !br1.some((r) => r.k === "b200:443"), String(br1.length));
for (let i = 0; i < 12 && W.CANDS.cache.step.lat; i++) W.CANDS.list("lat");
eq("大池分片：一轮算完清掉进度", W.CANDS.cache.step.lat, undefined);
eq("大池分片：一轮之后全局最优在榜首", W.CANDS.list("lat")[0].k, "b0:443");
ok("大池分片：表里仍有 CAND_KEEP 名", W.CANDS.list("lat").length >= 224, String(W.CANDS.list("lat").length));
  /* ---------- 29. 强制中转名单（CF 托管站点首连就走 proxyip） ---------- */
  const eDef = {};
  ok("未配置名单 = 空（改由 CF 托管识别决定）", W.pxHostList(eDef).length === 0 && W.isPxHost(eDef, "x.com") === false);
  ok("手动名单仍可命中域名与子域", W.isPxHost({ pxHosts: "x.com" }, "x.com") === true && W.isPxHost({ pxHosts: "x.com" }, "api.x.com") === true);
  ok("手动名单不误伤相似域", W.isPxHost({ pxHosts: "x.com" }, "notx.com") === false && W.isPxHost({ pxHosts: "x.com" }, "x.com.evil.cn") === false);
  ok("pxHosts 为空 = 关闭名单", W.isPxHost({ pxHosts: "" }, "x.com") === false);
  ok("pxHosts=* = 全部走中转", W.isPxHost({ pxHosts: "*" }, "example.com") === true);
  ok("pxHosts 支持逗号与大小写", W.isPxHost({ pxHosts: "Foo.COM, bar.cn" }, "a.foo.com") === true && W.isPxHost({ pxHosts: "Foo.COM, bar.cn" }, "bar.cn") === true && W.isPxHost({ pxHosts: "Foo.COM, bar.cn" }, "baz.cn") === false);
  ok("以点开头的条目只匹配子域", W.isPxHost({ pxHosts: ".x.com" }, "www.x.com") === true && W.isPxHost({ pxHosts: ".x.com" }, "x.com") === false);
  ok("名单解析去空项", W.pxHostList({ pxHosts: " a.com , ,b.com, " }).length === 2);
  ok("CF 网段：104.16/13 命中", W.isCfIp("104.16.0.5") === true && W.isCfIp("104.23.255.1") === true);
  ok("CF 网段：172.64/13 命中", W.isCfIp("172.64.1.1") === true);
  ok("CF 网段：131.0.72/22 命中", W.isCfIp("131.0.72.5") === true);
  ok("CF 网段：非 CF 不命中", W.isCfIp("8.8.8.8") === false && W.isCfIp("1.1.1.1") === false && W.isCfIp("45.147.250.39") === false);
  ok("CF 网段：IPv6/非法输入不命中", W.isCfIp("2001:db8::1") === false && W.isCfIp("") === false && W.isCfIp("104.16.0.256") === false);

// 第 30 组：判定表（以 IP 为单位）
W.VT.clear();
const tg = "162.159.140.229";
const chR = { kind: "r", ip: "45.136.117.194" };
const chR2 = { kind: "r", ip: "185.253.117.147" };
eq("直连通道的键是 d", W.chanKey(W.DIRECT), "d");
eq("中继通道键带 IP", W.chanKey(chR), "r:45.136.117.194");
eq("初始是 unknown", W.VT.state(tg, "d"), 0);
W.recordTraffic({ target: tg, chan: W.DIRECT, down: 4096, ok: true });
eq("流量成功只产生弱 ok", W.VT.state(tg, "d"), 1);
W.recordTraffic({ target: tg, chan: W.DIRECT, down: 0, ok: false });
eq("流量失败不得把弱 ok 降级", W.VT.state(tg, "d"), 1);
W.VT.set(tg, "r:185.253.117.147", 403, 90, 1);
eq("probe 403 记为 blocked", W.VT.state(tg, "r:185.253.117.147"), 2);
ok("blocked 通道被判坏", W.VT.bad(tg, "r:185.253.117.147"));
W.VT.setState(tg, "r:185.253.117.147", 1, 0);
eq("弱证据不能冲掉强证据的 blocked", W.VT.state(tg, "r:185.253.117.147"), 2);
W.VT.set(tg, "r:45.136.117.194", 0, 800, 1);
eq("probe 连不上记为 dead", W.VT.state(tg, "r:45.136.117.194"), 3);
  W.VT.set("*", "r:185.253.117.147", 200, 60, 1);
  ok("通配目标不落表", W.VT.all().every((r) => r.target !== "*") && !W.VT.ok(tg, "r:185.253.117.147"));
  const cw = W.cntView();
  ok("通配写入被计数（vwild）", (cw.vwild || 0) >= 1, String(cw.vwild));
  W.VT.set("*", "r:45.136.117.194", 200, 55, 1);
  ok("没有通配回退：别的站点照旧是未知", !W.VT.ok("1.2.3.4", "r:45.136.117.194"));
eq("probe 级证据入口已删除（探测链 7.69 整体移除）", W.recordProbe, undefined);
eq("客户端回流入口已删除（订阅只有 url-test，客户端从不回传状态码）", W.recordClient, undefined);
W.VT.clear();
eq("清空后表为空", W.VT.all().length, 0);
// 第 31 组：通道策略（影子）与子请求预算
const rCtx = { host: "x.com", cfHost: true, clientV6: false, relays: ["104.16.0.5", "45.136.117.194"], legacyWantsRelay: true };
eq("cf 目标优先挑可用的中继", W.POLICY.decide(rCtx).chan.kind, "r");
eq("v6 客户端 + cf 目标只走非 CF 中继", W.POLICY.decide({ ...rCtx, clientV6: true }).chan.ip, "45.136.117.194");
eq("普通目标走直连", W.POLICY.decide({ ...rCtx, cfHost: false }).chan.kind, "d");
W.VT.clear(); W.POLICY.same = 0; W.POLICY.different = 0; W.POLICY.reasons = {};
W.POLICY.shadow(rCtx);
eq("影子模式统计一致", W.POLICY.same, 1);
W.POLICY.shadow({ ...rCtx, legacyWantsRelay: false });
eq("影子模式统计不一致", W.POLICY.different, 1);
const pl = W.planRound(1600, 8);
ok("预算不超过子请求硬上限", pl.adm <= W.SC.SCAN_SUB, JSON.stringify(pl));
ok("池子很饿时优先给准入", pl.adm >= 4, JSON.stringify(pl));
// 7.62 起策略全生效（level 2）：判定层已有 660+ 条断言与线上实测背书，
// 且「隧道直连成功证据 / 中继软降权」这些判据只有全生效时才真正影响选路。
ok("策略默认全生效（level 2）", W.SC.POLICY === 2);
ok("policyOn 在 level>=1 时为真", W.POLICY.enabled === true);
// 第 32 组：决策注入（core HOOK）与影子一致率
ok("策略实现已注册到 HOOK", typeof W.decide === "function");
W.POLICY.same = 0; W.POLICY.different = 0;
W.NODE_MEMORY.alive.set("45.136.117.194:443", { h: "45.136.117.194", p: 443, cc: "XX", ms: 80 });
const req6 = new Request("https://example.com/", { headers: { "cf-connecting-ip": "2001:db8::5" } });
const req4 = new Request("https://example.com/", { headers: { "cf-connecting-ip": "1.2.3.4" } });
eq("影子期不改变现状", W.pxDecision(req6, "x.com", true, false, false), false);
eq("生效后 v6+CF 目标走中继", W.pxDecision(req6, "x.com", true, false, true), true);
eq("生效后 v4 客户端不被硬规则改写", W.pxDecision(req4, "example.com", false, false, true), false);
ok("影子统计有累计", W.POLICY.same + W.POLICY.different >= 3, String(W.POLICY.same + W.POLICY.different));
ok("原因分布有键", Object.keys(W.POLICY.reasons).length > 0, JSON.stringify(W.POLICY.reasons));
// 第 33 组：判定表接入选路（veto）
W.VT.clear();
W.VT.set("x.com", "r:" + "45.136.117.194", 403, 70, 1);
ok("被判 blocked 的中继被 veto", W.vetoRelay("x.com", "45.136.117.194") === true);
ok("同站点未判过的中继不被 veto", W.vetoRelay("x.com", "89.22.227.132") === false);
ok("站点级判定不外溢到别的站点", W.vetoRelay("y.com", "45.136.117.194") === false);
W.VT.set("*", "r:" + "89.22.227.132", 0, 900, 1);
ok("通配判定不再生效：写不进表，也不会外溢到别的站点", W.vetoRelay("y.com", "89.22.227.132") === false);
W.VT.clear();
ok("清空后不再 veto", W.vetoRelay("x.com", "45.136.117.194") === false);
// 第 34 组：连接证据钩子（traffic，差分判据）
W.VT.clear(); W.RELAY_DEMAND.clear(); W.JUDGE.memory.smCnt.clear(); W.JUDGE.memory.bigByHost.clear();
W.JUDGE.onTraffic({ host: "x.com", via: "node", node: "45.136.117.194:443", down: 900, ok: false, life: 800, up: 0 });
eq("只有小响应时不判死（可能只是业务层 403）", W.VT.state("x.com", "r:45.136.117.194"), 0);
ok("小响应按通道记进 smCnt（不再有复核队列，这条计数是它唯一的下游）", (W.JUDGE.memory.smCnt.get("x.com|r:45.136.117.194") || 0) >= 1);
W.JUDGE.onTraffic({ host: "x.com", via: "node", node: "89.22.227.132:443", down: 90000, ok: true, life: 4000, up: 900 });
eq("同一站点别的通道能打通 → 记为 ok", W.VT.state("x.com", "r:89.22.227.132"), 1);
W.JUDGE.onTraffic({ host: "x.com", via: "node", node: "45.136.117.194:443", down: 900, ok: false, life: 800, up: 0 });
eq("有别的通道能打通 + 本通道两次小响应 → 判该通道被封", W.VT.state("x.com", "r:45.136.117.194"), 2);
ok("判被封后设 needPx（下次优先中转）", (W.RELAY_DEMAND.get("x.com") || 0) > Date.now());
W.JUDGE.onTraffic({ host: "x.com", via: "node", node: "45.136.117.194:443", down: 90000, ok: true, life: 4000, up: 900 });
eq("之后拿到大响应 → 解除误判", W.VT.state("x.com", "r:45.136.117.194"), 1);

// 第 35 组：判定表跨 isolate 同步（只同步强证据）
W.VT.clear(); W.VT_SYNC.sent.clear();
W.VT.set("x.com", "r:" + "45.136.117.194", 403, 60, 1);
const dl = W.vtDelta();
eq("强证据进增量", dl.length, 1);
eq("增量键是 target|chan", dl[0].k, "x.com|r:45.136.117.194");
eq("增量里是 blocked", dl[0].s, 2);
W.vtAck();
eq("ack 之后同一证据不重复上报", W.vtDelta().length, 0);
W.VT.clear();
eq("清空后本地为空", W.VT.all().length, 0);
W.VT.import(dl);
eq("远端强证据可导入", W.VT.state("x.com", "r:45.136.117.194"), 2);
ok("导入后 veto 生效", W.vetoRelay("x.com", "45.136.117.194") === true);
W.VT.set("y.com", "r:" + "1.1.1.1", 200, 40, 1);
ok("ok 证据不进增量", W.vtDelta().every((r) => r.k !== "y.com|r:1.1.1.1"));
W.VT.clear(); W.VT_SYNC.sent.clear();
// 第 36 组：策略分级（0 影子 / 1 只硬规则 / 2 全生效）
reset(); node("n1:443", {});
const reqV6 = new Request("https://x/", { headers: { "cf-connecting-ip": "2001:db8::1" } });
const reqV4 = new Request("https://x/", { headers: { "cf-connecting-ip": "1.2.3.4" } });
ok("level 0 只影子：不改原判断", W.pxDecision(reqV6, "x.com", true, false, 0) === false);
ok("level 1 硬规则生效：v6+CF 走中转", W.pxDecision(reqV6, "x.com", true, false, 1) === true);
ok("level 1 CF 托管目标直接走中继（不需要学习）", W.pxDecision(reqV4, "x.com", true, false, 1) === true);
ok("level 0 时 CF 托管目标也不改（只影子）", W.pxDecision(reqV4, "x.com", true, false, 0) === false);
ok("level 1 不改写「本来就要中转」的判断", W.pxDecision(reqV6, "x.com", false, true, 1) === true);
ok("level 2 全生效：v4+CF 也走判定", W.pxDecision(reqV4, "x.com", true, false, 2) === true);
ok("level 2 无候选时回落原判断", W.pxDecision(reqV4, "y.com", false, false, 2) === false);
// 第 37 组：判定侧编排已删除（7.149）
// pickHosts 只在测试里被调用、runRound 从 7.69 起就是 `void plan; return {hosts:[],swept:0}`，
// 而 cron 连它的返回值都不看 ⇒ 整条链路只剩注释与一个永远为 0 的预算字段。
eq("pickHosts 已删除", W.pickHosts, undefined);
eq("SWEEP_COST 已删除", W.SWEEP_COST, undefined);
eq("runRound 已删除", W.runRound, undefined);
W.VT.clear();

// 第 38 组：订阅侧入口条目与「按边缘实测 x」的组（客户端实测）
await selection.case032({ W, eq });

// 第 38b 组：中继组已删除（r- 节点的 IP 是假标签，交服务端 policy 动态选路）
await selection.case033({ W, eq });

// 第 39 组：节点偏好表（站点 × 通道的「能通 / 打不通」两栏）
await policy.case034({ W, eq });

// 第 40 组：拿到 403 就学（不等 probe 确认）
await policy.case035({ W, eq });
// 第 41 组：差分复核链路已删除（Worker 请求路径跑不动 userland TLS，实测 1102；DO 里单发 tunnelfetch 可以）
// 它在 7.69 删掉 subtls 时就只剩空壳：两个探测开关（PROBE_REQ / PROBE_RND）恒为 0 ⇒ 入队闸门恒假、
// 预算里 vt 份额恒为 0、runRound 立即返回 ⇒ 队列只进不出，?vtq=1 永远显示一份没人处理的积压。
ok("两个探测开关已随复核链路一起删除（7.153：零读取点的假旋钮）", W.SC.PROBE_REQ === undefined && W.SC.PROBE_RND === undefined);
eq("没有复核判定函数（封锁判定只走 tbf 的两批共识）", W.judge, undefined);
eq("没有复核队列", W.queueLen, undefined);
eq("HOOK 不再有 verify 槽位", W.HOOK, undefined);
eq("状态里不再有复核队列", W.S?.vtQ, undefined);
eq("状态里不再有「最近一次复核结果」", W.S?.vtLast, undefined);

// 第 42 组：HTTP 状态码判据接进决策（状态码级证据，1 个请求即可学会）
W.VT.clear(); W.CF_HTTP.cache.clear();
W.CF_HTTP.cache.set("x.com", { code: 403, colo: "SOF", t: Date.now() });
const d403 = W.POLICY.decide({ host: "x.com", cfHost: true, clientV6: false, relays: ["104.16.0.5"], legacyWantsRelay: false });
ok("本出口 403 → 决策绕中继", d403.chan.kind === "r" && d403.why === "http403");
W.CF_HTTP.cache.set("x.com", { code: 200, colo: "VIE", t: Date.now() });
const d200 = W.POLICY.decide({ host: "x.com", cfHost: true, clientV6: false, relays: ["104.16.0.5"], legacyWantsRelay: true });
// 本出口 fetch 的 200 只代表 CF 自己出得去，不代表隧道直连出得去（实测同一时刻 200 → 隧道 403），
// 所以只有隧道直连自己有过成功证据时才省这一跳。
eq("本出口 200 但隧道直连无证据 → 仍走已知可用中继", d200.chan.kind, "r");
W.VT.setState("x.com", "d", 1, 1);
const d200b = W.POLICY.decide({ host: "x.com", cfHost: true, clientV6: false, relays: ["104.16.0.5"], legacyWantsRelay: false });
ok("隧道直连有过成功证据 → 才省这一跳（direct-ok）", d200b.chan.kind === "d" && d200b.why === "direct-ok");
W.CF_HTTP.cache.clear();
ok("没有状态码证据时不会强行推翻池子判断", W.POLICY.decide({ host: "x.com", cfHost: true, clientV6: false, relays: [], legacyWantsRelay: false }).chan.kind === "d");
// 第 43 组：差分判据 —— 保护「正常的业务 403」
W.VT.clear();
W.RELAY_DEMAND.clear();
W.JUDGE.memory.smCnt.clear();
W.JUDGE.memory.bigByHost.clear();
W.JUDGE.memory.bigChan.clear();
// 1) 没有基线时，小响应不判死任何通道（业务 403 与封锁页在此不可区分）
W.JUDGE.onTraffic({ host: "api.biz.com", via: "node", node: "9.9.9.9:443", down: 4000, ok: false, life: 900, up: 300 });
W.JUDGE.onTraffic({ host: "api.biz.com", via: "node", node: "9.9.9.9:443", down: 4000, ok: false, life: 900, up: 300 });
eq("无基线的小响应不写判定（两次也不判）", W.VT.bad("api.biz.com", "r:9.9.9.9"), false);
ok("无基线时只学「下次优先中转」", (W.RELAY_DEMAND.get("api.biz.com") || 0) > Date.now());
// 2) A 通道拿到整页 → B 通道的小响应才判被封
W.JUDGE.onTraffic({ host: "x.com", via: "node", node: "45.136.117.194:443", down: 60000, ok: true, life: 3000, up: 900 });
eq("大响应建立基线", W.VT.state("x.com", "r:45.136.117.194"), 1);
W.JUDGE.onTraffic({ host: "x.com", via: "node", node: "185.253.117.147:443", down: 4200, ok: false, life: 900, up: 300 });
eq("差分成立 → 判该中继被封", W.VT.bad("x.com", "r:185.253.117.147"), true);
eq("拿到整页的通道不受牵连", W.VT.bad("x.com", "r:45.136.117.194"), false);
// 3) 同一通道「先整页、后小响应」不算差分（可能是站点自身行为变化）
W.VT.clear();
W.JUDGE.memory.smCnt.clear();
W.JUDGE.memory.bigByHost.clear();
W.JUDGE.memory.bigChan.clear();
W.JUDGE.onTraffic({ host: "y.com", via: "node", node: "7.7.7.7:443", down: 60000, ok: true, life: 3000, up: 900 });
W.JUDGE.onTraffic({ host: "y.com", via: "node", node: "7.7.7.7:443", down: 4000, ok: false, life: 900, up: 300 });
eq("同通道先大后小不判死", W.VT.bad("y.com", "r:7.7.7.7"), false);
// 4) 中继假 200（nginx 默认页）攒够 3 次才判
W.VT.clear();
W.JUDGE.memory.smCnt.clear();
for (let i = 0; i < 3; i++) W.JUDGE.onTraffic({ host: "z.com", via: "node", node: "6.6.6.6:443", down: 4300, ok: true, life: 900, up: 200 });
eq("假 200 攒 3 次判该中继不可用", W.VT.bad("z.com", "r:6.6.6.6"), true);
// 第 44 组：1 次请求感知 + 站点自愈（判定只改路由，永不断路）
W.VT.clear(); W.RELAY_DEMAND.clear(); W.JUDGE.memory.smCnt.clear(); W.JUDGE.memory.bigByHost.clear(); W.JUDGE.memory.bigChan.clear(); W.CF_HTTP.cache.clear();
// 1) 本出口 fetch 200 不再是判死旁证：没有另一通道整页差分，业务 403/小响应绝不判死
W.CF_HTTP.cache.set("x.com", { code: 200, colo: "VIE", t: Date.now() });
W.JUDGE.onTraffic({ host: "x.com", via: "node", node: "5.5.5.5:443", down: 4200, ok: false, life: 900, up: 300 });
eq("无整页差分时即使本出口 fetch 200 也不判死（业务 403 不误伤）", W.VT.bad("x.com", "r:5.5.5.5"), false);
// 2) 站点自愈：所有中继都被判死时，决策仍给出中继，且该站点的结论被清空
W.VT.clear();
W.CF_HTTP.cache.clear();
W.VT.setState("y.com", "r:1.1.1.1", 2, 1);
W.VT.setState("y.com", "d", 2, 1);
const dHeal = W.POLICY.decide({ host: "y.com", cfHost: true, clientV6: false, relays: ["1.1.1.1"], legacyWantsRelay: true });
eq("没有通道可走时仍然给出中继（不断路）", dHeal.chan.kind, "r");
eq("自愈后该站点的封禁结论被清掉", W.VT.bad("y.com", "r:1.1.1.1"), false);
// 3) 业务 403（站点根路径本身就不是 200）不会被单次判死
W.VT.clear();
W.JUDGE.memory.smCnt.clear();
W.CF_HTTP.cache.set("api.biz.com", { code: 403, colo: "AMS", t: Date.now() });
W.JUDGE.onTraffic({ host: "api.biz.com", via: "node", node: "8.8.8.8:443", down: 4200, ok: false, life: 900, up: 300 });
eq("业务 403 站点不被单次判死", W.VT.bad("api.biz.com", "r:8.8.8.8"), false);
// ═══ 第 45 组：中继存活度 RelayHealth + 偏好视图 Prefs（OOP 化后的 P1 改动）═══
W.HEALTH.clear();
eq("未知中继是中性 0.5，不惩罚新节点", W.HEALTH.score("9.9.9.9"), 0.5);
W.HEALTH.note("9.9.9.9:443", 0, false);
W.HEALTH.note("9.9.9.9:443", 0, false);
ok("两次零字节收尾后健康度掉到 0.3 以下", W.HEALTH.score("9.9.9.9") < 0.3, W.HEALTH.score("9.9.9.9"));
eq("排序把快死的中继放最后", W.HEALTH.rank(["9.9.9.9", "8.8.8.8"])[1], "9.9.9.9");
W.HEALTH.note("8.8.8.8:443", 30000, true);
ok("有一次整页后健康度高于中性", W.HEALTH.score("8.8.8.8") > 0.5, W.HEALTH.score("8.8.8.8"));
eq("ipOf 从 host:port 取 IP", W.ipOf("1.2.3.4:443"), "1.2.3.4");
W.HEALTH.clear();
W.HEALTH.note("7.7.7.7:443", 0, false);
W.HEALTH.note("7.7.7.7:443", 0, false);
eq("快死的中继被 veto（把 timeout 变成换道）", W.vetoRelay("x.com", "7.7.7.7"), true);
eq("未知中继不被 veto", W.vetoRelay("x.com", "6.6.6.6"), false);
W.HEALTH.clear();
W.VT.clear();
W.VT.setState("z.com", "r:5.5.5.5", 1, 1);
const pj = W.Prefs.json(10);
ok("Prefs 类能给出两栏视图", Array.isArray(pj.ok) && Array.isArray(pj.bad) && pj.n >= 1, JSON.stringify(pj));
eq("Prefs 能看到实测能打通的通道", W.Prefs.chan("5.5.5.5", "z.com"), 0);
eq("Prefs 对完全没测过的通道返回 1（未知）", W.Prefs.chan("4.4.4.4", "z.com"), 1);
// ═══ 第 46 组：中继存活度跨 isolate（P3）+ Store 门面 ═══
W.HEALTH.clear();
W.HEALTH.note("1.1.1.1:443", 30000, true);
const hd1 = W.HEALTH.delta();
eq("delta 首次带上未上报的行", hd1.length, 1);
eq("delta 行里是 IP 与整页计数", hd1[0].i + ":" + hd1[0].o, "1.1.1.1:1");
W.HEALTH.ack();
eq("ack 之后没有新证据时 delta 为空", W.HEALTH.delta().length, 0);
W.HEALTH.merge([{ i: "2.2.2.2", o: 0, b: 0, d: 3 }]);
ok("merge 进来的零字节中继被算成快死", W.HEALTH.score("2.2.2.2") < 0.3, W.HEALTH.score("2.2.2.2"));
eq("merge 的行不再重复上报", W.HEALTH.delta().filter((x) => x.i === "2.2.2.2").length, 0);
W.HEALTH.clear();
eq("主 uuid 由待上报账本给出（小写、取第一个）", W.PEND.id({ uuid: "AA,BB" }), "aa");
ok("观测快照由待上报账本给出", Array.isArray(W.PEND.clSnap(5)), "conns");
// ═══ 第 47 组：Pool 类化（P4）═══
ok("Pool 门面已退场（7.360 删掉 Pool 类），抓取/探活/准入都在模块函数上", W.Pool === undefined && typeof W.cronScan === "function" && typeof W.pxGet === "function", "POOL");
ok("准入巡检仍在模块函数上（Pool 门面已删）", typeof W.ensurePool === "function" && typeof W.commitPool === "function", "ensure/commit");
ok("读视图仍在模块函数上（Pool 门面已删）", typeof W.pxGet === "function" && typeof W.aliveList === "function", "pxGet/alive");
eq("nsOf 空列表返回空表", Object.keys(W.nsOf([], 5)).length, 0);
// ═══ 第 48 组：Dialer（P5）═══
ok("Dialer 是类实例且有 open()", typeof W.DIALER === "object" && typeof W.DIALER.open === "function", "DIALER");
ok("Dialer 与 Connection 解耦（不持有 session 状态）", typeof W.Dialer === "function", "Dialer");
// ═══ 第 49 组：RegionPicker（P5-2）═══
ok("RegionPicker 已是会话持有的组件（模块级实例 7.346 起消失）", W.REGION === undefined && typeof W.RegionPicker.prototype.open === "function", "REGION");
ok("RegionPicker 可构造", typeof W.RegionPicker === "function", "RegionPicker");
// ═══ 第 50 组：Attacher（P5-4）═══
ok("Attacher 是类实例且可 run()", typeof W.Attacher === "function" && typeof W.Attacher.prototype.run === "function" && W.ATTACHER === undefined, "ATTACHER 单例已退场（7.354）");
ok("Attacher 可构造", typeof W.Attacher === "function", "Attacher");
// ═══ 第 51 组：SubscriptionView（P6-1）═══
ok("SubscriptionView 是类实例且可 render()", typeof W.SubscriptionView === "function" && typeof W.SubscriptionView.prototype.render === "function" && W.SUBVIEW === undefined, "SUBVIEW");
ok("SubscriptionView 可构造", typeof W.SubscriptionView === "function", "SubscriptionView");
// ═══ 第 52 组：路由表（P6-2）═══
ok("RouteTable 注册了五条用户级路由", W.RouteTable.names().join(",") === "subscription,logs,proxyip,debug,regions", W.RouteTable.names().join(","));
ok("cl 命中 subscription 且需要 RTT/统计", W.RouteTable.route("cl")?.name === "subscription" && W.RouteTable.needsRtt("cl") && W.RouteTable.needsStats("cl"), "cl");
ok("裸 /<uuid> 也命中 subscription", W.RouteTable.route("")?.name === "subscription", "empty");
ok("logs 命中但不需要 RTT", W.RouteTable.route("logs")?.name === "logs" && !W.RouteTable.needsRtt("logs"), "logs");
ok("未知子路径返回 undefined（404）", W.RouteTable.route("nope") === undefined, "nope");
// ═══ 第 53 组：判死通道的复检（P6-3）═══
await policy.case036({ W, ok });
// ═══ 第 54 组：PageView（P6-3）═══
ok("面板与统计使用纯渲染入口", typeof W.renderHtml === "function" && typeof W.renderStatsHtml === "function" && W.PAGES === undefined, "无状态包装不再必要");
ok("登录页与管理页的三个渲染入口搬到 admin.ts", ["renderLogin", "renderAdmin", "renderAdminHint"].every((k) => typeof W[k] === "function"), "admin html");
ok("PageView 无状态包装已移除", W.PageView === undefined, "PageView");
// ═══ 第 55 组：整池被判死时的比例兜底（P6-4）═══
await policy.case037({ W, ok });

  // 第 56 组：IP 级封锁探测的判定收敛（cht 分支无需真实 403 现场也能验）
  ok("全 200 → ok", W.tfVerdict([{ ok: true, status: 200 }, { ok: true, status: 200 }]) === "ok");
  ok("全 403 → site（业务 403 不写封禁）", W.tfVerdict([{ ok: false, status: 403 }, { ok: false, status: 403 }]) === "site");
  ok("全 404 → site（业务 404 也不写封禁）", W.tfVerdict([{ ok: false, status: 404 }, { ok: false, status: 404 }]) === "site");
  ok("200 与 404 并存 → chan", W.tfVerdict([{ ok: true, status: 200 }, { ok: false, status: 404 }]) === "chan");
  ok("200 与 403 并存 → chan（这才是 IP 级证据）", W.tfVerdict([{ ok: true, status: 200 }, { ok: false, status: 403 }]) === "chan");
  ok("全失败 → unknown", W.tfVerdict([{ ok: false }, { ok: false }]) === "unknown");

  
  // 第 57 组：全通道 4xx 的处置 —— 业务 4xx 绝不写封禁
  ok("全通道 4xx → 只换出口，不写封禁", W.tfEscalate("site") === "rotate");
  ok("CF 托管站点全 403 → 判为出口族被封，改换一批出口（不写封禁）", W.tfEscalate("site") === "rotate");
  ok("混采仍走 chan，不会被误升级", W.tfEscalate("chan") === "none");
  ok("只有 ok 不处置", W.tfEscalate("ok") === "none");
  ok("unknown（RST/TCP 拒绝）也继续换出口，不卡死", W.tfEscalate("unknown") === "rotate");

  
  // 第 58 组：全 4xx 的细分 —— 近零字节是 IP 族拒绝，带内容体是业务拒绝
  ok("CF 族拒绝页（body 4B）→ ipfam", W.tfClass([{ ok: false, status: 403, bytes: 4 }, { ok: false, status: 403, bytes: 4 }]) === "ipfam");
  ok("业务 403（265B JSON）→ site", W.tfClass([{ ok: false, status: 403, bytes: 265 }, { ok: false, status: 403, bytes: 265 }]) === "site");
  ok("混采仍为 chan（不受字节影响）", W.tfClass([{ ok: true, status: 200, bytes: 45290 }, { ok: false, status: 403, bytes: 4 }]) === "chan");
  ok("ipfam 也只换出口、不写封禁", W.tfEscalate("ipfam") === "rotate");

  
  // 第 59 组：rotate 的消费者 —— 换出口优先挑没探过的中继
  ok("没探过的一律优先（起点按 10 分钟轮转，但要满额且不重复）", (function () { const r = W.pickFresh("pf.z", ["pa", "pb", "pc"], 2); return r.length === 2 && new Set(r).size === 2; })());
  W.VT.setState("pf.test", "r:pa", 2, 1);
  ok("探过的排到后面", W.pickFresh("pf.test", ["pa", "pb", "pc"], 2).join(",") === "pb,pc");
  ok("已探过的不会被挤出上限外时仍可用", W.pickFresh("pf.test", ["pa"], 2).join(",") === "pa");
  
  // 第 60 组：无状态码（连不上/RST）必须归 unknown，不能落到 ipfam
  ok("全失败无状态码 → unknown", W.tfClass([{ ok: false }, { ok: false }]) === "unknown");
  ok("有状态码但全 4xx 仍按字节分层", W.tfClass([{ ok: false, status: 403, bytes: 4 }]) === "ipfam");
  
  // 第 61 组：穷举各种采样组合，验证「业务 4xx 永不写封禁」这条不变量
  await selection.case038({ W, ok });
  
// ---- 第 62 组：tfClass 的标签诚实性（行为分支只看有没有 2xx，这里只校验标签） ----
ok("tfClass 字节未知 → site（不冒充 ipfam）", W.tfClass([
  { ok: false, status: 403, bytes: 0 },
  { ok: false, status: 403 },
  { ok: false, status: 403, bytes: 0 },
]) === "site");
eq("tfClass 微体 → ipfam", W.tfClass([
  { ok: false, status: 403, bytes: 4 },
  { ok: false, status: 403, bytes: 4 },
]) , "ipfam");
eq("tfClass 带内容体 → site", W.tfClass([
  { ok: false, status: 403, bytes: 265 },
  { ok: false, status: 403, bytes: 4 },
]), "site");

/* ---------- 63. 源健康度：连续失败的源被降权，成功即恢复 ---------- */
await selection.case039({ eq, W });

// 64) 错误分类直方图（/health 的 errsByKind）
console.log("\n64) 错误分类直方图");
await selection.case040({ eq, W, ok });

// 65) 子请求预算：两项之和不得超过 cap（入口那一份已随「入口偏好表」一起删除）
console.log("\n65) 子请求预算");
await selection.case041({ W, ok, eq });

// 66) 入口偏好不在服务端做：整条探测链（EDGE_AUTO / edgeScan / edge:pref）已删除，
// 订阅里的入口只来自客户端 url-test 与内置种子 IP。
console.log("\n66) 入口偏好整条服务端链路已删除");
await selection.case042({ eq, W, ok });

// 67) 探测全关时，判定扫描不占额度
console.log("\n67) 探测全关时的预算");
await selection.case043({ ok, W, eq });

// 68) 探活并发上限
console.log("\n68) 探活分段");
await selection.case044({ ok, W, eq });
// 69) 中继健康表的有界性与键解析
console.log("\n69) 中继健康表");
await selection.case045({ W, ok, eq });

// 70) 增量上报的 ack/nack 语义
console.log("\n70) 增量上报");
await policy.case046({ W, eq, ok });

// 71) 错误日志：限流与表满
console.log("\n71) 错误日志限流");
await selection.case047({ W, ok, eq });

// 72) 探活失败记录的时效
console.log("\n72) 探活失败过期");
await selection.case048({ ok, W });

console.log("\n73) 业务 4xx 不被误升级成封锁");
await policy.case049({ W, eq });

// 74) 正记忆：刚出过整页的中继优先复用
console.log("\n75) 正记忆优先复用");
await policy.case050({ W, eq });

// 第 38c 组：站点 × 中继的实测性能记忆（同一中继对不同站点快慢不同）
await policy.case051({ W, eq });

// 第 38d 组：两种模式对「快」的定义不同
await policy.case052({ W, eq });

// 第 38e 组：吞吐模式给「本站点还没量过」的中继采样机会（否则永远只有一条中继有样本）
await policy.case053({ W, eq });

console.log("\n76) 出口族事实（v8 的 eg）");
await policy.case054({ W, eq, ok });

console.log("\n77) 事实写入决策器（v8 的 commitFact）");
await policy.case055({ W, eq });

console.log("\n78) 写入决策器的影子统计");
await selection.case056({ W, eq });


console.log("\n79) 同窗口对照与 bigTypical（影子从此能算出「本会写封锁」）");
await policy.case057({ W, eq });


console.log("\n80) 站点 × 中继成功率（ps）：只折价、不剔候选");
await policy.case058({ W, eq });


console.log("\n81) 中继「连不上」（dead）：唯一允许挪到队尾的事实");
await policy.case059({ W, eq });


console.log("\n82) 冷启动口径：firstTry / firstPage / 灰带");
await selection.case060({ W, eq });


console.log("\n83) 单 IP 封锁（blk）：三批 × 每批 3 次、只折价、永不剔候选");
await policy.case061({ W, eq });

console.log("\n84) 订阅的客户端链：实测组优先、域名入口兜底");
await selection.case062({ W, eq });

console.log("\n85) 康复通道（v8 D12）");
await policy.case063({ W, eq });


console.log("\n86) commitFact 单一裁决：ps 由 judge 写入");
await policy.case064({ W, eq });


console.log("\n86b) 密集 tiny 只留一条负样本（节流在判据里，不在调用方）");
await policy.case065({ W, eq });


console.log("\n87) 延迟观测：p95all / p95ok / good3s");
await selection.case066({ W, eq });


console.log("\n88) dns 事实：确证纯 v4 才降权 v6 出口");
await policy.case067({ W, eq });


console.log("\n89) 出口族预算：几条 v4 出口决定探测名额");
await selection.case068({ W, eq });


console.log("\n90) 吞吐容量噪声门：只记比值，两次不一致就不记");
await selection.case069({ W, eq });


console.log("\n91) 活跃池目标：只作判据（加码函数已删）");
await contracts.case070({ eq, W, ok, fs });


console.log("\n92) 远端事实读取：并发只读一次 + colo 缓存命中");
await selection.case071({ W, eq });


console.log("\n93) 事实开关：五类乘数可单独回滚");
await selection.case072({ W, eq });


console.log("\n94) 五类事实门面：一次取齐增量，ack 后清空");
await policy.case073({ W, eq });


// 95) 出口族从响应推导（不再用主动探测：探测器会连到自己的出口，见清单 §I）
await selection.case074({ W, eq });

console.log("\n95) dns 事实跨 isolate");
W.DNS.clear();
W.DNS.note("a.example.com", true, 1000);
eq("note 后有增量", W.DNS.delta().length, 1);
eq("增量带确证值", W.DNS.delta()[0].v, 1);
W.DNS.ack();
eq("ack 后增量为空", W.DNS.delta().length, 0);
W.DNS.clear();
W.DNS.note("a.example.com", false, 1000);
W.DNS.ack();
eq("只认更新的观测", W.DNS.load([{ h: "a.example.com", v: 1, at: 2000 }, { h: "a.example.com", v: 0, at: 500 }]), 1);
eq("合并后取有 AAAA 的那条", W.DNS.v6Of("a.example.com", 2500), 1);
eq("FactsStore.clear 一并清 dns", (W.FactsStore.clear(), W.DNS.v6Of("a.example.com", 3000)), -1);


console.log("\n96) 事实开关真的接进选路");
eq("HOOK.facts 已注册（否则绑定只是显示）", typeof W.currentFacts, "function");
eq("HOOK.factsFor 已注册", typeof W.factOnce, "function");
eq("?fx=none 解析成空集合", W.factOnce("none").size, 0);
eq("?fx=eg 只开一类", [...W.factOnce("eg")].join(","), "eg");
W.EG.clear();
W.EG.note("203.0.113.9", 6, Date.now());
eq("开 eg 时 v6 出口被重罚", W.factMul(new Set(["eg"]), "x.com", "203.0.113.9", "tput", true) > 1, true);
eq("关 eg 时完全不罚", W.factMul(new Set(), "x.com", "203.0.113.9", "tput", true), 1);
W.EG.clear();


// 97) 事实读失败必须能重试：失败一次不该把这个 isolate 的事实层永久关掉
W.VT_SYNC.loaded = false; W.VT_SYNC.coolUntil = 0; W.VT_SYNC.flight = null;
let factsCalls = 0;
const badEnv = { uuid: "00000000-0000-0000-0000-000000000000", METER: { idFromName: () => "id", get: () => { factsCalls++; return { fetch: async () => { throw new Error("boom"); } }; } } };
await W.vtLoad(badEnv);
eq("读失败不置 vtLoaded", W.VT_SYNC.loaded, false);
eq("读失败开启 60 秒冷却", W.VT_SYNC.coolUntil > Date.now(), true);
await W.vtLoad(badEnv);
eq("冷却期内不再重试", factsCalls, 1);
W.VT_SYNC.coolUntil = 0;
await W.vtLoad(badEnv);
eq("冷却过后允许重试", factsCalls, 2);

// 98) 用量恢复必须受子请求预算约束（每次恢复 = 1 个 DO 子请求，一轮只有 50 个）
eq("用户数没超上限时全部恢复", W.restorePick(["a", "b", "c"], 12, 0).join(","), "a,b,c");
eq("超过上限时只取一批", W.restorePick(["a", "b", "c", "d"], 2, 0).length, 2);
eq("超出上限时按小时轮转起点", W.restorePick(["a", "b", "c", "d"], 2, 3600000).join(","), "b,c");
eq("轮转不产生重复", new Set(W.restorePick(Array.from({ length: 30 }, (_x, i) => "u" + i), 12, 7200000)).size, 12);
eq("空列表返回空", W.restorePick([], 12, 0).length, 0);
// 99) 候选池代际必须跨 isolate 单调：本地号落后时不能用旧号覆盖别人的池子
await selection.case075({ W, eq });


// 第 101 组：管理端 Bearer 头（前缀是用 /^Bearer\s+/ 剥的，别写成 s+）
await selection.case076({ ok, W });


/* ---------- 102. 统计读路径：flush 前后不倒退（v7.135 删掉 60 秒读缓存） ---------- */
await store.case077({ mkDO, W, eq });

/* ---------- 103. 康复闸门看「历史最好」；只写不读的 sent 表删除（v7.138） ---------- */
await policy.case078({ W, eq });


console.log("\n104) 事实门面是表驱动的：五张表都在，按站点表有上限");
await policy.case079({ W, eq });
/** 第 97 组（v7.142）：门面不再提供「永远不写」的快照入口 + 管理面板的子请求预算 */
await selection.case080({ ok, W, eq });


// 105) DO 的 /add 必须无条件吸收事实/vt/hl/blk：同一批没有连接观测（cl）时也不能丢
// 为什么专门测这个：这一段曾经被整块嵌在 if (d.cl) 里，只有带 cl 的那批才进表，
// 而发送侧不看返回值就 syncAck —— 事实增量会静默蒸发。
await selection.case081({ mkDO, eq });


// 106) 增量有上限，ack 只能清「真正发出去的那一批」
// 为什么测这个：delta() 有行数上限（eg 16 / 其余 60），而 ack() 过去一次清空整个 pending ——
// 超出上限的行既没发出去、也不会再重发，等于每条 flush 都在丢证据，且没有任何报错。
await policy.case082({ W, eq });

// 107) 站点级自愈（BLK.sweep）：覆盖率的分母必须是整池，不是过滤后的 usable
// 背景：一条中继被判「封锁」的同一刻就离开了 usable，而它的 blk2 封锁行要三批（≥3 分钟）才写成 ——
// 旧口径拿 usable 当分母时，分子恰好被同一个事件剔掉，覆盖率恒接近 0，这条自愈在生产上永不触发。
await policy.case083({ W, eq });

// 108) 落盘失败必须回滚连接观测（cl 是加法合并，重发同一批会把 n/ok/dn 加两遍）
// 背景：pendFlush 只在 DO 回 200 后才清 W.TRAFFIC_MEMORY.aggregates，save() 失败时 DO 回 500 ⇒ 下一轮回放同一批 cl。
// 旧代码只回滚 c/g/s/e 四个结构，cl 的计数留在内存里 ⇒ 被加两遍（面板的 n 与可用率因此偏移）。
await selection.case084({ mkDO, eq });
await selection.case085({ W, eq });
await selection.case086({ W, eq });



/* ---------- 111. 死字段与孤儿文档（v7.151） ---------- */
eq("Thompson 的成员表缓存字段已删除（v6.42 删采样器时留下的死字段）", W.S?.tsMem, undefined);
ok("状态表里不再有 tsMem 的键", W.S === undefined);

/* ---------- 112. 假字段与魔数（第 54–56 条） ---------- */
await contracts.case087({ eq, W, fs, ok });


// 113) 站点级自愈必须在所有早返回之前（否则 5% 复检命中时这一轮就不自愈）
// 背景：sweep 原来排在「5% 复检」与「直连被判死」两条 return 之后 ⇒ 每次请求有 5% 概率跳过自愈，
//       单测因此偶发失败（同一份代码 4 次跑 1 次红）。
await policy.case088({ W, eq });

// —— 144：状态码可见性与文档残留 ——
await contracts.case089({ fs, debugAll, ok });


// 第 145 组：活文档引用门禁（7.156）。
// 说明：这里读的是源码/文档文件本身，不是 test/_bundle.mjs —— esbuild 会把注释与文档剥掉。

const g = "活文档引用";
const audit = fs.readFileSync("tools/doc-audit.mjs", "utf8");
const arch = fs.readFileSync("docs/ARCHITECTURE.md", "utf8");
const v8 = fs.readFileSync("docs/v8.md", "utf8");

ok(`[${g}] doc-audit 有活文档引用规则（否则文档能一直给不存在的类作证）`, audit.includes("livingRefs"));
ok(`[${g}] 类表里没有指向已删读缓存的 StatsTable 行`, !arch.includes("| `StatsTable` |"));
ok(`[${g}] 预算那段写的是自由函数而不是 Budget 类`, arch.includes("自由函数 `planRound`"));
ok(`[${g}] 快照那段不再声称有 Snapshot 类`, !arch.includes("| `Snapshot` |"));
ok(`[${g}] v8 映射表用的是落地名 FactsStore.ack()`, v8.includes("`FactsStore.ack()`"));
ok(`[${g}] 设计阶段的临时名只在「更正」那句里出现`, !v8.includes("`factsAck()`"));

// 146. 连接观测的上报确认：按发出去的数量相减，而不是整表清空（v7.157）
await store.case090({ W, eq, ok });

// 147. 按站点表的内存上限：站点名是客户端给的，必须有裁剪（v7.158）
await contracts.case091({ W, eq, ok, fs });


// ---- 148. smCnt 必须有上限：键是「站点|通道」，两个维度都会涨 ----
for (let i = 0; i < 700; i += 1) {
  W.JUDGE.onTraffic({ host: "sm" + i + ".test", via: "node", node: "198.51.100.9:443", down: 737, ok: true, life: 80, up: 400, cf: false, at: 1700000000000 + i });
}
ok("700 个「站点|通道」之后 smCnt 仍被压在上限内", W.JUDGE.memory.smCnt.size <= W.SC.SM_CNT_MAX);
ok("上限就是 512", W.SC.SM_CNT_MAX === 512);
// 计数大的行必须活下来：真在刷垃圾页的通道计数会涨上去，判死要看 n>=3
W.JUDGE.memory.smCnt.clear();
W.JUDGE.memory.smCnt.set("keep.test|r:198.51.100.9", 50);
for (let i = 0; i < 700; i += 1) W.JUDGE.memory.smCnt.set("flood" + i + ".test|r:198.51.100.9", 1);
W.trimAged(W.JUDGE.memory.smCnt, W.SC.SM_CNT_MAX);
eq("裁剪后正好等于上限", W.JUDGE.memory.smCnt.size, 512);
ok("计数大的那行还在（这张表留大删小）", W.JUDGE.memory.smCnt.has("keep.test|r:198.51.100.9"));
ok("计数最小的那些先被删", !W.JUDGE.memory.smCnt.has("flood0.test|r:198.51.100.9"));
const judgeSrc = fs.readFileSync("src/facts/judge.ts", "utf8");
ok("judge 写入 smCnt 后就地裁剪（源码断言，防止被悄悄删掉）", judgeSrc.includes("trimAged(this.smCnt"));
W.JUDGE.memory.smCnt.clear();


// ---- 150. 中继存活度证据必须带时间：否则冷启动读回的行只能被当成「刚刚观测」 ----
W.HEALTH.clear();
W.HEALTH.merge([{ i: "203.0.113.7", o: 9, b: 0, d: 0, t: Date.now() - 3 * 3600 * 1000 }]);
ok("三小时前的证据按半衰期回落到中性", Math.abs(W.HEALTH.score("203.0.113.7") - 0.5) < 0.02);
W.HEALTH.clear();
W.HEALTH.merge([{ i: "203.0.113.8", o: 9, b: 0, d: 0, t: Date.now() }]);
ok("刚发生的证据照旧算数", W.HEALTH.score("203.0.113.8") > 0.9);
W.HEALTH.clear();
W.HEALTH.note("198.51.100.45:443", 45290, true);
const hlD = W.HEALTH.delta();
ok("增量行带上最后观测时间（否则接收端只能当刚发生）", hlD.length === 1 && hlD[0].t > 0);
const doHl = mkDO();
const stubHl = { fetch: (u, init) => doHl.m.fetch(typeof u === "string" ? new Request(u, init) : u) };
const hlT = Date.now() - 3 * 3600 * 1000;
await stubHl.fetch("https://meter/add", { method: "POST", body: JSON.stringify({ hl: [{ i: "203.0.113.9", o: 9, b: 0, d: 0, t: hlT }] }) });
const hlBack = (await (await stubHl.fetch("https://meter/hl")).json()).hl;
eq("DO 存下了证据时间", hlBack[0].t, hlT);
W.HEALTH.clear();
W.HEALTH.merge(hlBack);
ok("冷启动合并后仍按证据时间衰减（不是当成刚刚）", Math.abs(W.HEALTH.score("203.0.113.9") - 0.5) < 0.05);
W.HEALTH.clear();
console.log("\n-- 中继健康表的合并口径与死出口（v7.161）");
await selection.case092({ W, ok });
await selection.case093({ W, ok });
await contracts.case094({ fs, ok, W });

console.log("\n-- 判定表增量：待发项保留状态、每批严格 ≤60 行（v7.162）");
await policy.case095({ W, ok });
await policy.case096({ W, ok });
await contracts.case097({ fs, ok });

// 153. 「历史最好」必须跨 isolate 活着：只发当前均值的话，康复通道在每个新 isolate 里都要重新攒
await contracts.case098({ W, eq, mkDO, ok, fs });
// 154. DO 必须把判定表的状态一起存下来：只存到期时间的话，dead（硬排除）读回来变成 blocked（软降权）
await contracts.case099({ mkDO, eq, ok, storeSrc });
// ── 第 155 组：空关闭的门槛只该在「跨过那一条」上生效 ──
await selection.case100({ W, ok });
// 探活只累加样本数与 tcp/tls 的 EWMA，不写真实首字节的矩
await selection.case101({ W, eq, ok, statAll });
// 拨号重试必须换一条：选择器的确定性路径在同一秒内两次返回同一条
await selection.case102({ W, eq, ok });
// 拨号器把试过的键传下去，并且钉住 ?rx= 时只试一次
await contracts.case103({ fs, ok });

await contracts.case104({ W, ok, fs });
await contracts.case105({ fs, ok });
await contracts.case106({ fs, ok });
await contracts.case107({ fs, eq, ok, W });

// 第 161 组：会话层补救链的拨号超时与地区口径（v7.171）
// Dialer 抛错后那条「临时取一条中继直连」是最后一跳，漏了超时就会把客户端拖到放弃。
const ss2 = fs.readFileSync("src/proxy/session.ts", "utf8");
const at2 = fs.readFileSync("src/proxy/attacher.ts", "utf8");
ok("会话层补救链的 connect 也加了 2.5 秒上限", /withTimeout\(pk0, CONNECT_MS\)/.test(fs.readFileSync("src/proxy/fallback.ts", "utf8")));
ok("会话层不再有裸 connect（迟到成功的 socket 必须有人关）", !/await connect\(\{ hostname: px0\.host/.test(ss2));
ok("超时之后迟到成功的 socket 会被关掉", /void pk0\s*\n\s*\.then\(\(s\) => \{ try \{ s\.close\(\); \}/.test(fs.readFileSync("src/proxy/fallback.ts", "utf8")));
ok("地区钉住的补救链不再把「没别的候选」记成目标不可达", at2.includes('cnt(region ? "rgFail" : "dead")'));
eq("attacher 里只剩一处 dead（真正的目标不可达）", (at2.match(/cnt\("dead"\)/g) || []).length, 1);

// 第 162 组：DO 端点的反方向（有实现、零调用方）（v7.172）
// 前几轮只查过「调用方有、实现方没有」；这一批查反方向：能力被写下、却没有任何入口。
const mSrc = storeSrc();
const wSrc = fs.readFileSync("tools/check-wire.mjs", "utf8");
ok("两个零调用点的 DO 端点已删除（/http80 与 /reset）", !/endsWith\("\/(http80|reset)"\)/.test(mSrc));
ok("meter.ts 不再 import 探活用的 probeHttp80", !mSrc.includes("probeHttp80"));
ok("错位的回填注释回到它描述的 /seed 分支上方", /只在当前为 0 时回填[\s\S]{0,80}endsWith\("\/seed"\)/.test(mSrc));
ok("check-wire 有反向检查：实现方必须有调用方", wSrc.includes("zombieFail") && wSrc.includes("有实现但没有任何调用方"));

console.log("\n【164】池子侧的死状态");
(() => {
  const typeSrc = fs.readFileSync("types/app.d.ts", "utf8");
  const nodeEntry = (() => {
    const at = typeSrc.indexOf("interface NodeEntry {");
    const end = typeSrc.indexOf("}", at);
    return typeSrc.slice(at, end);
  })();
  ok("存活条目不再有来源字段（写三处、读零处）", !/\bsrc\?:\s*string/.test(nodeEntry));
  const poolSrc = fs.readFileSync("src/px/pool.ts", "utf8");
  const warmSrc = fs.readFileSync("src/px/warm.ts", "utf8");
  ok("四处写入都不再带来源", !/src:\s*"(pool|seed|probe)"/.test(poolSrc + warmSrc));
  ok("pxSet 不再能整体替换存活表（那条分支零调用方）", !/patch\.alive/.test(poolSrc));
  ok("pxSet 的补丁只剩 cur", /pxSet\(env: Env, patch: \{ cur\?: string \| null \}\)/.test(poolSrc));
  const wSrc = fs.readFileSync("tools/doc-audit.mjs", "utf8");
  ok("活文档体检把 LIMITS.md 也算上了", /LIVING = \[[^\]]*"docs\/LIMITS\.md"/.test(wSrc));
})();

// 灾备快照：读的人有上限，没读的人不能被从快照里抹掉
await selection.case108({ W, eq });

// 面板：没读到用量与「用量为 0」必须能看出来
await views.case109({ W, ok });

// 第 166 组：/meter/set 的恢复门槛（第 98 条）
// 旧门槛只看 up+down，导致「只建过连接、没有可计量流量」的用户整条恢复被跳过；
// 同时 conns 直接赋值会让落后几小时的快照把更大的连接数改小。
const dset = (m, body) => m.fetch(new Request("https://meter/set", { method: "POST", body: JSON.stringify(body) }));
await selection.case110({ mkDO, dset, eq });
await selection.case111({ mkDO, dset, eq });
const mSrc166 = storeSrc();
ok("恢复门槛含连接数（与 /seed 口径一致）", mSrc166.includes("wantN > curN"));
ok("conns 用 max 合并，快照落后也不回退", mSrc166.includes("Math.max(wantN, curN)"));
// 第 167 组：挂在主批次上的增量只能由那一批确认（第 99 条）
// 旧代码对每个用户批次都跑 clAck/syncAck/syncNack，而增量只挂在主 uuid 的请求体里：
// 多个用户同时成功会把连接观测重复相减，任一用户失败会把主批次刚确认的增量退回/清空。
await store.case112({ W, eq });
const pSrc167 = fs.readFileSync("src/store/pend.ts", "utf8");
ok("确认只发生在挂增量的那一批", pSrc167.includes("=== carry.owner"));
ok("挂增量时记下是哪一批", pSrc167.includes("carry.owner = String(id).toLowerCase();"));
// 168) 增量上报的批次上限与轮转
await contracts.case113({ fs, eq, W, ok });
// 169) UDP/DNS 分帧：拆在两条消息里的包不能被丢
await contracts.case114({ fs, ok, W, eq });
// ── 170. 探测路径的三个边界（7.180）────────────────────────────────────────
await contracts.case115({ W, eq, ok, fs, psAll });


/* ── 第 171 组：上限与合并口径（v7.181）────────────────────────────────────
 * 四条：判定表的上限真正生效（以前 set 只清过期行、setState/import 连调用都没有）；
 * DO 的 hl 不再把两段不同时刻的证据逐字段拼成一条；hl 裁剪留最新而不是留最旧；
 * /set 只让触发的那一维变大，另一维不再被快照写小。 */
await contracts.case116({ W, ok, mkDO, eq, verdictAll });

// 172. 站点记忆表的上限只在一条路上执行；限流表被撑爆就整体清空（v7.182）
await contracts.case117({ W, eq, ok, fs });

await contracts.case118({ W, ok, eq, fs });
// 第 174 组：事实寿命的唯一真源 + 错误分类键的上限 + 中继地址的 IPv6 拆分
await contracts.case119({ W, eq, ok, fs });

/* 175：探活 RTT 不能写进真实首字节的矩；冷却中的源要真的跳过（7.185） */
await selection.case120({ scanAll, eq, ok, W });

// 176) 预算账本与续回边界（7.186）
// 这里同时记一个「排除了的疑点」：withTimeout 超时后那一半仍在跑，它若最终 reject，
// 并不会变成未捕获的 rejection —— Promise.race 挂上去的那一刻已经给 p 同时挂了 resolve/reject
// 处理器，晚到的失败只是被丢弃（A/B 实测：退回旧版 util.ts，行为断言两边全绿）。真正会造出
// 未捕获 rejection 的是 `.then(完成分支)` 这种只挂一半的新链，dialer/region/session 那几处
// 都显式跟了 .catch。所以这里不锁「util.ts 有没有多挂一个丢弃器」，只锁账本。
console.log("\n176) 预算账本与续回边界");
await selection.case121({ W, eq, ok });
// ---- 第 177 组：出站事实切片必须按新鲜度（v7.187 D125）；诊断建连必须有超时（D126）----
await policy.case122({ W, eq, ok, storeSrc, debugAll });


/** 第 178 组（v7.188）：没有生产者的旧封锁表删净、热路径一张表只扫一遍 */
await policy.case123({ storeSrc, ok, debugAll, policyAll, eq, W });
/* ── 179. 吞吐容量表：上限与寿命必须落在插入路径上；残槽 HOOK.psNote 不该存在 ── */
await contracts.case124({ fs, eq, W, ok });

// 第 180 组：订阅参数（?ei= 入口数 / ?r=0 关中继块 / ?tu= 成员必须是中继条目）
await selection.case125({ eq, W, ok });


// 191a) 站点失败只有一条记账路径（attacher 的 if/else 两条分支曾分别调 softFail 与 bumpFail(…, "site")）
console.log("\n191a) 站点失败的记账路径");
await contracts.case126({ reset, node, W, eq, ok, fs });

// 191b) 中继健康表 merge：条数相等时较新的观测整体胜出，不把两份观测拼成一条
console.log("\n191b) 中继健康表的 merge 口径");
await selection.case127({ W, ok });

// 第 192 组：缩水守卫要比「最大已知规模」；读失败必须留证据（7.192）
await selection.case128({ W, eq, ok });

// 第 193 组：判定层与 pxDecision 闸门的口径（7.193）
// 缺陷：pxDecision 对「CF 托管目标」无条件 return true，把判定层的 direct-ok 一起盖掉。
await contracts.case129({ W, eq, ok, fs });

// ── 第 194 组：死导出与线协议类型的单一来源（7.195） ──
await contracts.case130({ verdictAll, eq, W, statAll, ok, fs });
// 第 196 组：页面尺寸判据只有一个真源；文档不再被 import 挤开
await contracts.case131({ fs, ok, eq, W });
// 第 197 组：订阅开关各管各的块（?e=0 不该把中继块一起删掉）；地区条目端口有兜底
await contracts.case132({ W, eq, ok, fs });
// 第 198 组：?p= 协议开关（v8 §7 里写的是 ?p=vless|tj|both，而代码原先只读 ?proto=，且不认 tj / both）
await contracts.case133({ W, ok, eq, fs });

// 第 199 组：env.adminHash 是只进签名的影子字段（配了也永远进不去，已删除）
await contracts.case134({ W, eq, fs });

// 第 200 组：sing-box 的本地直连口径（tun + auto_route 接管整机流量，private 网段与局域网 DNS 必须放直连）
await contracts.case135({ W, eq, fs });
// 第 201 组：tfb 起搏记账收类（原先是 cron.ts 顶层两张 Map，只被一条移除路径清）
await contracts.case136({ W, ok, eq, fs });

// 第 202 组：force 落盘必须真的落盘；信誉表类型里不许留没人写也没人读的字段
await contracts.case137({ W, eq, fs });
// —— 第 203 组：计数器账本（登记了就必须有人写）——
await contracts.case138({ fs, ok, W, eq });
// —— 第 204 组：池子锚点必须单调（本地旧池子不能把共享代际改小）——
await contracts.case139({ W, eq, fs, ok });
// 第 205 组：按站点内存表的淘汰序（7.204）

// 旧口径：`Map.set` 对已存在的键不移动位置，所以 trim 删的是「最早插进来的」——
// 而最早插进来的往往正是最热的站点（每个请求都会 set 一次），于是它第一个被删、
// 康复计数器反复归零，真正陈旧的站点反而留着。修法是写入端先 delete 再 set。
await contracts.case140({ W, eq, fs, ok });

// 第 206 组：面板数据的每个字段都必须有渲染点（7.205）

// 旧形状：`subscription.ts` 在打开控制页时 `Promise.all` 里多取了一次池子的当前中继
// （`pxGet` 是一次 KV/DO 往返），还顺手塞了 `cntView()`，而 `panel.ts` 从来没渲染这两个字段。
await views.case141({ fs, ok, eq, W });

// 第 207 组：快照读失败不能缓存成「空快照」，也不能被记成「没有旧键」（7.206）
await contracts.case142({ W, eq, fs, ok, metricsAll });

// ── 208. 绑定名必须在类型里声明（v7.207：Env 的索引签名让拼错也能编译通过）──
await contracts.case143({ fs, ok, eq, W });
/* ===== 第 209 组：直连拨号也必须有时限（7.208 D164） ===== */
await contracts.case144({ W, ok, fs });
/* ===== 第 210 组：探活的三处 connect 惰性建连必须有时限（7.209 D165） ===== */
await contracts.case145({ W, ok, fs });
// ---- 211: 数据面上游写必须有上限（黑洞中继接了连接却不读，write 永不返回） ----
console.log("");
const srcUtil211 = fs.readFileSync("src/core/util.ts", "utf8");
const srcState211 = fs.readFileSync("src/core/counter.ts", "utf8");
const srcConn211 = fs.readFileSync("src/proxy/connection.ts", "utf8");
const srcSess211 = fs.readFileSync("src/proxy/session.ts", "utf8");
const srcAtt211 = fs.readFileSync("src/proxy/attacher.ts", "utf8");
ok("上游写上限常量是 30 秒", srcUtil211.includes("export const UP_STALL_MS = 30000;"));
ok("ustall 已登记（否则计数会被静默丢掉）", srcState211.includes('"ustall",'));
// 泵（现在是 ProxySession.feed）里仍走 upWrite；chunk 类型收窄后要显式转成 Uint8Array 再交给它。
ok("泵里改调 upWrite", srcSess211.includes("st.upWrite(chunk instanceof Uint8Array ? chunk : toU8(chunk))"));
ok("泵里不再直接写 writer", srcSess211.includes("w.write(chunk)") === false);
ok("首包写也走 upWrite", srcAtt211.includes("await conn.upWrite(payload, ") && srcAtt211.includes("_MS : FIRST_UP_MS);"));
ok("补救跳的读等待比首跳短", srcAtt211.includes("if (conn.via === \"direct\") return FIRST_BYTE_MS;") && srcAtt211.includes("FIRST_BYTE_RESCUE_MS : FIRST_BYTE_RETRY_MS"));
ok("首字节上限随重试递减", srcAtt211.includes("private firstByteBudget(conn: Connection): number") && srcAtt211.includes("this.firstByteBudget(conn)") && srcAtt211.includes("(conn.pxTries || 0) >= 2 ? FIRST_BYTE_RESCUE_MS : FIRST_BYTE_RETRY_MS"));
ok("blackhole 的超时消息可辨认", srcConn211.includes("withTimeout(p, ms, \"up stall\")"));
try {
  const mkSock211 = () => { const o = { closed: 0, close() { o.closed += 1; } }; return o; };
  const mkConn211 = (node, via) => {
    const env = { STATS: { get: async () => null, put: async () => {} } };
    const c = new W.Connection(env, { waitUntil() {}, passThroughOnException() {} }, "tput", "");
    c.node = node;
    c.host = "example.com";
    if (via) c.via = via;
    return c;
  };
  // 黑洞出口：write 永不 resolve
  {
    const c = mkConn211("203.0.113.211:443", "node");
    const sock = mkSock211();
    c.sock = sock;
    c.writer = { write: () => new Promise(() => {}) };
    const before = Number(W.COUNTER.values.ustall || 0);
    const t0 = Date.now();
    await c.upWrite(new Uint8Array(16), 40);
    const ms = Date.now() - t0;
    ok("黑洞出口不会永远挂着", ms < 400, String(ms));
    eq("超时记 ustall", Number(W.COUNTER.values.ustall || 0) - before, 1);
    eq("超时关掉 socket", sock.closed, 1);
    ok("超时后不再往死连接写", c.dead === true);
    ok("超时归因到中继节点", Number(W.NodeStatsTable.nsGet("203.0.113.211:443").failW || 0) > 0);
  }
  // 直连黑洞：没有节点可罚，计数与断开照做
  {
    const c = mkConn211("203.0.113.212:443", "direct");
    const sock = mkSock211();
    c.sock = sock;
    c.writer = { write: () => new Promise(() => {}) };
    const fw = Number(W.NodeStatsTable.nsGet("203.0.113.212:443").failW || 0);
    await c.upWrite(new Uint8Array(16), 40);
    eq("直连黑洞也关 socket", sock.closed, 1);
    eq("直连黑洞不罚池子里的节点", Number(W.NodeStatsTable.nsGet("203.0.113.212:443").failW || 0), fw);
  }
  // 正常写：不计 ustall、不关 socket
  {
    const c = mkConn211("203.0.113.213:443", "node");
    const sock = mkSock211();
    c.sock = sock;
    c.writer = { write: async () => {} };
    const before = Number(W.COUNTER.values.ustall || 0);
    await c.upWrite(new Uint8Array(16), 40);
    eq("正常写不记 ustall", Number(W.COUNTER.values.ustall || 0), before);
    eq("正常写不关 socket", sock.closed, 0);
  }
  // 普通写失败：只关 socket（与改造前一致），不算黑洞
  {
    const c = mkConn211("203.0.113.214:443", "node");
    const sock = mkSock211();
    c.sock = sock;
    c.writer = { write: async () => { throw new Error("broken pipe"); } };
    const before = Number(W.COUNTER.values.ustall || 0);
    await c.upWrite(new Uint8Array(16), 40);
    eq("写失败不记 ustall", Number(W.COUNTER.values.ustall || 0), before);
    eq("写失败关 socket", sock.closed, 1);
  }
} catch (e) {
  ok("上游写上限的行为段可执行（旧代码没有 upWrite）", false, String((e && e.message) || e));
}

// 第 212 组：大池分片重建期间，W.NODE_MEMORY.candidateCount 只反映「已经扫过的那一段」——它不能被当成池子大小（7.211）
await contracts.case146({ W, eq, ok, fs });

// ---- 第 213 组：站点冷启动的影子试探（lastTry 只写不读）+ 节点统计里的僵尸字段 ----
await contracts.case147({ W, ok, eq, statAll, fs, metricsAll, pickAll });

/* ===== 第 214 组：SC 里的僵尸常量（有人声明、注释描述了一个不存在的机制、没人读） ===== */
await contracts.case148({ fs, ok, eq, W });
// ===== 第 215 组：远端事实读取失败不能被当成「没有事实」（D171） =====
await contracts.case149({ W, ok, eq, fs });
// 连接观测表的淘汰按「最近更新时间」而不是插入序（v7.215）
await contracts.case150({ mkDO, eq, ok, storeSrc, fs });

// 中继健康表出站按证据时间切片（v7.216）
await selection.case151({ mkDO, eq, ok, storeSrc });

// 远端 ps 合并：时间与「历史最好」是两件事（v7.217）
await contracts.case152({ W, ok, eq, fs });

/* ---------- 219) DO 单值上限：按体积自适应分片 ---------- */
const doFill = (n) => {
  const host = (i) => `s-${i}.example.com`;
  const ip = (i) => `198.51.${(i >> 8) & 255}.${i & 255}`;
  return {
    up: 1, down: 1, conns: 1,
    vt: Array.from({ length: n + 20 }, (_, i) => ({ k: `${host(i)}|r:${ip(i)}`, s: 2, t: Date.now() + 1800000 })),
    hl: Array.from({ length: n + 20 }, (_, i) => ({ i: ip(i), o: 9, b: 1, d: 0, t: Date.now() - 1000 })),
    eg: Array.from({ length: 600 }, (_, i) => ({ i: ip(i), f: 4, at: Date.now() - 1000 })),
    ps: Array.from({ length: 600 }, (_, i) => ({ k: `${host(i)}|${ip(i)}`, q: 200, n: 4, at: Date.now() - 1000, top: 240 })),
    dead: Array.from({ length: 300 }, (_, i) => ({ i: ip(i), n: 3, at: Date.now() - 1000 })),
    blk2: Array.from({ length: 1100 }, (_, i) => ({ k: `${host(i)}|${ip(i)}`, n: 3, at: Date.now() - 1000 })),
    dns: Array.from({ length: 600 }, (_, i) => ({ h: host(i), v: 1, at: Date.now() - 1000 })),
    cl: Array.from({ length: 60 }, (_, i) => ({ k: ip(i), n: 40, ok: 39, p50: 320, p95: 900, dn: 20480 })),
  };
};
const bigDo = mkDO();
await bigDo.m.fetch(new Request("https://m/add", { method: "POST", body: JSON.stringify(doFill(200)) }));
await bigDo.m.save();
const shardKeys = [...bigDo.store.keys()].sort();
const shardSize = (k) => String(bigDo.store.get(k)).length;
eq("表填满后按体积拆片", shardKeys.join(","), "a,f1,f2,f3");
ok("每片都在 DO 单值上限内（131072）", shardKeys.every((k) => shardSize(k) <= 131072), shardKeys.map((k) => `${k}=${shardSize(k)}`).join(" "));
const cnt7 = (led) => ["vt", "hl", "eg", "ps", "dead", "blk2", "dns"].map((t) => Object.keys(led[t] || {}).length).join(",");
const beforeCnt = cnt7(bigDo.m.ledger);
// 同一个 storage 再建一个 Meter = isolate 重启：分片里的七张表必须读回来
const bigDo2 = mkDO([...bigDo.store.entries()]);
await bigDo2.m.fetch(new Request("https://m/get"));
eq("重启后七张事实表都读回来", cnt7(bigDo2.m.ledger), beforeCnt);
ok("七张表都不是空的", beforeCnt.split(",").every((x) => Number(x) > 0), beforeCnt);
const smallDo = mkDO();
await smallDo.m.fetch(new Request("https://m/add", { method: "POST", body: JSON.stringify({ up: 10, down: 20, conns: 1 }) }));
await smallDo.m.save();
eq("小账本仍旧只写一个值", [...smallDo.store.keys()].join(","), "a");
await smallDo.store.set("f1", "stale");
await smallDo.m.save();
eq("退回单键时删掉残片", smallDo.store.has("f1"), false);
// 主机名最长的那些（253 字节级）：只按条数设上限挡不住字节，fit 必须按时间丢最旧
const longDo = mkDO();
const longName = (i) => "a".repeat(150) + "-" + i + "." + "b".repeat(60) + ".example.com";
await longDo.m.fetch(new Request("https://m/add", { method: "POST", body: JSON.stringify({ up: 1, down: 1, conns: 1, dns: Array.from({ length: 600 }, (_, i) => ({ h: longName(i), v: 1, at: Date.now() - 1000 })) }) }));
await longDo.m.save();
const longSizes = [...longDo.store.keys()].map((k) => [k, String(longDo.store.get(k)).length]);
ok("长主机名也压进单值上限", longSizes.every(([, n]) => n <= 131072), longSizes.map(([k, n]) => `${k}=${n}`).join(" "));
const meterSrc = storeSrc();
ok("单值预算常量在位", meterSrc.includes("const VALUE_MAX = 120000;"), true);
ok("分片键是三片", meterSrc.includes('const SHARD_KEYS = ["f1", "f2", "f3"] as const;'), true);
ok("装得下就单键、装不下才拆", meterSrc.includes("if (estSize(env, whole) <= VALUE_MAX) {"), true);
// 两条恢复路径都要碰分片：`a` 存在那条走 `loadShards()`（代号来自 `a`），
// `a` 整个丢失那条必须在任何 `save()` 之前走 `loadShards(-1)` 自救
// 三条：`a` 整个缺失、`a` 解不开（都按票数自救）、正常读到账本（默认 want）
ok("三条恢复路径都读分片", (meterSrc.match(/await this\.loadShards\(/g) || []).length === 3, (meterSrc.match(/await this\.loadShards\(/g) || []).length);

/* ---------- 220) 分片带代号：残留分片不能盖掉新写的单键值 ---------- */
const stampDo = mkDO();
await stampDo.m.fetch(new Request("https://m/add", { method: "POST", body: JSON.stringify(doFill(200)) }));
await stampDo.m.save();
ok("拆片后代号大于 0", Number(stampDo.m.ledger.fs) > 0, String(stampDo.m.ledger.fs));
// 留一份上一轮的分片，然后模拟「表缩小了、退回单键，但删残片失败」
const staleF2 = stampDo.store.get("f2");
for (const t of ["vt", "hl", "eg", "ps", "dead", "blk2", "dns"]) stampDo.m.ledger[t] = {};
stampDo.m.ledger.eg["1.2.3.4"] = { f: 4, at: Date.now() };
await stampDo.m.save();
eq("退回单键后代号回到 0", stampDo.m.ledger.fs, 0);
stampDo.store.set("f2", staleF2);
const stampDo2 = mkDO([...stampDo.store.entries()]);
await stampDo2.m.fetch(new Request("https://m/get"));
eq("残留分片不会盖掉新写的单键值", Object.keys(stampDo2.m.ledger.eg).join(","), "1.2.3.4");
// 同号分片必须照读（正常的分片恢复不能被代号挡住）
const stampDo3 = mkDO();
await stampDo3.m.fetch(new Request("https://m/add", { method: "POST", body: JSON.stringify(doFill(200)) }));
await stampDo3.m.save();
const stamped = stampDo3.store.get("f2");
const stampDo4 = mkDO([...stampDo3.store.entries()]);
await stampDo4.m.fetch(new Request("https://m/get"));
ok("同号分片照读", Object.keys(stampDo4.m.ledger.ps || {}).length > 0 && Object.keys(stampDo4.m.ledger.eg || {}).length > 0, JSON.stringify({ ps: Object.keys(stampDo4.m.ledger.ps || {}).length, eg: Object.keys(stampDo4.m.ledger.eg || {}).length }));
void stamped;
const msSrc220 = fs.readFileSync("src/store/metershard.ts", "utf8");
ok("账本类型里记了代号", msSrc220.includes("fs?: number;"));
ok("单键路径写 fs: 0", msSrc220.includes("await st.put(\"a\", await seal(env as Env, { ...whole, fs: 0 }));"));
ok("分片路径用同一个代号", msSrc220.includes("const fs = Date.now();") && msSrc220.includes("await st.put(\"f2\", await seal(env as Env, { fs, ...f2 }));"));
ok("读分片时比代号", msSrc220.includes("if (Number(o.fs) !== want) {") && msSrc220.includes("cnt(\"shardBad\");"));
ok("代号为 0 就不读分片", msSrc220.includes("if (!want) return out;"));
ok("save 之后记住本次代号", storeSrc().includes("this.ledger.fs = await saveState(this.env, this.state.storage, this.ledger.parts());"));
ok("恢复时把 a 里的代号读出来", storeSrc().includes("this.fs = Number((body as unknown as { fs?: number }).fs) || 0;"));
ok("loadShards 把代号传下去", storeSrc().includes("readShards(this.env, this.state.storage, want)") && storeSrc().includes("loadShards(want = this.ledger.fs)"));
// ── 第 221 组：账本解不开时不能静默从零开始（换 kek / 值损坏）
const mkMeter = (store, kek) => {
  let gate = Promise.resolve();
  const state = {
    blockConcurrencyWhile: (fn) => {
      gate = Promise.resolve().then(fn);
      return gate;
    },
    storage: {
      get: async (k) => store.get(k),
      put: async (k, v) => {
        store.set(k, v);
      },
      delete: async (k) => {
        store.delete(k);
      },
    },
  };
  const m = new W.Meter(state, { kek });
  const raw = m.fetch.bind(m);
  m.fetch = async (req) => {
    await gate;
    return raw(req);
  };
  return m;
};
const addBody = {
  method: "POST",
  body: JSON.stringify({ up: 1000, down: 2000, conns: 1 }),
  headers: { "content-type": "application/json" },
};
const KEK221 = "QESq7bKGwx8l5PMcTGhe6Z_j1HUkeBDQ";
const GARBAGE = "ENC1:AAAAAAAAAAAAAAAA:BBBBBBBBBBBBBBBBBBBBBBBBBBBB";
// 解不开的旧值：构造时记一次计数，落盘前把原文备份走
const badStore = new Map();
badStore.set("a", GARBAGE);
const before221 = W.COUNTER.values.doBad || 0;
const badM = mkMeter(badStore, KEK221);
await badM.fetch(new Request("https://m/get"));
eq("解不开的账本会计数 doBad", (W.COUNTER.values.doBad || 0) - before221, 1);
const badAdd = await badM.fetch(new Request("https://m/add", addBody));
eq("解不开也要能继续记账（不 5xx）", badAdd.status, 200);
eq("覆盖前把原文备份到 a_bak", badStore.get("a_bak"), GARBAGE);
ok("新值已写回 a", typeof badStore.get("a") === "string" && badStore.get("a") !== GARBAGE);
// 能解开的旧值：不计数、不留底（防误伤）
const goodStore = new Map();
const g1 = mkMeter(goodStore, KEK221);
await g1.fetch(new Request("https://m/add", addBody));
const before222 = W.COUNTER.values.doBad || 0;
const g2 = mkMeter(goodStore, KEK221);
await g2.fetch(new Request("https://m/get"));
eq("能解开就不计 doBad", (W.COUNTER.values.doBad || 0) - before222, 0);
ok("能解开就不留底", goodStore.get("a_bak") === undefined);
// 源码锁：这条链的三个关键点都得在
const meterSrc221 = storeSrc();
ok("配置里登记了 doBad", fs.readFileSync("src/core/counter.ts", "utf8").includes("\"doBad\","));
ok("构造函数里有 else 分支", meterSrc221.includes("cnt(\"doBad\");"));
ok("留底带着原值", meterSrc221.includes("this.ledger.keepBackup(all);"));
ok("落盘前备份 a_bak", meterSrc221.includes("const bak = this.ledger.takeBackup();") && meterSrc221.includes("await this.state.storage.put(\"a_bak\", bak);"));

// ---- 第 222 组：站点级自愈（sweep → mute）不能被别处回传的封锁事实撤销（v7.221）----
const blkSrc = () => fs.readFileSync("src/facts/blkfacts.ts", "utf8");
await contracts.case153({ W, eq, blkSrc, fs });

// ---------- 第 223 组：文档写了但代码没有的调试端点（v7.222） ----------
await contracts.case154({ debugAll, ok, W, eq, fs });
/* ---------- 第 224 组：cron 闸门要有截止时间 ---------- */
await contracts.case155({ W, ok, eq, fs });
/* ---------- 第 225 组：判定标签表的淘汰序 ---------- */
await contracts.case156({ W, eq, ok, fs });
/* ---------- 第 226 组：探活「暂时跳过」表 ---------- */
await contracts.case157({ W, eq, ok, scanAll, fs });
// ---------- 第 227 组：W.RELAY_DEMAND 的窗口只有一个真源（7.226） ----------
await contracts.case158({ fs, eq, W, ok });

// ===== 第 228 组：负面/正记忆表必须压回上限（7.227 D184）=====
await contracts.case159({ fs, ok, W });


// ===== 第 229 组：分片恢复失败不能静默（7.228 D185）=====
await contracts.case160({ fs, ok, W });


// ── 第 230 组：连接观测的分位索引（p50/p95 用 nearest-rank，不能用 floor(p*n)） ──
const clPut = (k, v) => W.TRAFFIC_MEMORY.aggregates.set(k, { n: v.length, ok: v.length, dn: 0, v });
W.TRAFFIC_MEMORY.aggregates.clear();
clPut("p230.two", [100, 900]);
clPut("p230.ten", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
clPut("p230.big", Array.from({ length: 64 }, (_, i) => (i + 1) * 10));
const clRows = W.PEND.clSnap(40);
const clBy = Object.fromEntries(clRows.map((r) => [r.k, r]));
eq("两个样本时 p50 是较小那个（不是最大值）", clBy["p230.two"].p50, 100);
eq("两个样本时 p95 才是最大值", clBy["p230.two"].p95, 900);
eq("十个样本时 p50 是第 5 小", clBy["p230.ten"].p50, 5);
eq("十个样本时 p95 是最大值", clBy["p230.ten"].p95, 10);
eq("64 个样本时 p50 是第 32 个", clBy["p230.big"].p50, 320);
W.TRAFFIC_MEMORY.aggregates.delete("p230.zero");
W.TRAFFIC_MEMORY.aggregates.set("p230.zero", { n: 0, ok: 0, dn: 0, v: [] });
eq("没有样本的行不会进快照", W.PEND.clSnap(40).some((r) => r.k === "p230.zero"), false);
W.TRAFFIC_MEMORY.aggregates.clear();
const pendSrc = fs.readFileSync("src/store/pend.ts", "utf8");
ok("分位索引用 nearest-rank", pendSrc.includes("Math.ceil(p * v.length) - 1"));
ok("分位索引不再用 floor(p*n)", !pendSrc.includes("Math.floor(p * v.length)"));
ok("索引下限夹到 0（p 很小时不能取负）", pendSrc.includes("Math.max(0, Math.ceil(p * v.length) - 1)"));


/* ---------- 第 231 组：静默表的容量（v7.230 D187） ---------- */
await contracts.case161({ fs, ok, W, eq });

/* ---------- 第 232 组：连接超时只有一个真源（v7.231 D188） ---------- */
await contracts.case162({ fs, ok, eq, W });

// ── 第 233 组：计量 DO 请求的计数收成一个入口（D189） ──
console.log("\n[233] 计量 DO 请求的计数入口");
const rd233 = (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "");
const code233 = (t) => t.split(/\r?\n/).filter((l) => { const x = l.trim(); return x && !x.startsWith("//") && !x.startsWith("*") && !x.startsWith("/*"); }).join("\n");
const mc233 = code233(rd233("src/store/meter-client.ts"));
const pd233 = code233(rd233("src/store/pend.ts"));
const st233 = code233(rd233("src/store/stats.ts"));
const sn233 = code233(rd233("src/store/snapshot.ts"));
const vs233 = code233(rd233("src/store/verdictsync.ts"));
const mkEnv233 = () => ({ METER: { idFromName: (x) => x, get: () => ({ fetch: async () => new Response(JSON.stringify({ up: 0, down: 0, conns: 0 }), { status: 200 }) }) }, uuid: "u233" });
const c233 = W.METER_CLIENT.calls | 0;
if (typeof W.doFetch === "function") {
  await W.doFetch(mkEnv233(), "u233", "x");
  eq("一次 doFetch 记一次", (W.METER_CLIENT.calls | 0) - c233, 1);
  const bad233 = { METER: { idFromName: (x) => x, get: () => ({ fetch: async () => { throw new Error("boom"); } }) } };
  let threw233 = false;
  try { await W.doFetch(bad233, "u233", "x"); } catch { threw233 = true; }
  ok("失败的 DO 请求也记（额度按发出算）", threw233 && (W.METER_CLIENT.calls | 0) - c233 === 2);
  W.METER_CLIENT.cache.clear();
  await W.meterGet(mkEnv233(), "u233");
  eq("meterGet 也走同一个入口", (W.METER_CLIENT.calls | 0) - c233, 3);
} else {
  ok("一次 doFetch 记一次", false, "doFetch 不存在");
  ok("失败的 DO 请求也记（额度按发出算）", false, "doFetch 不存在");
  ok("meterGet 也走同一个入口", false, "doFetch 不存在");
}
ok("计数点只有一处（meter-client 的 doFetch）", (mc233.split("METER_CLIENT.calls += 1;").length - 1) === 1 && (pd233.split("METER_CLIENT.calls += 1;").length - 1) === 0);
ok("pend 的用量批次改走 doFetch", pd233.includes("doFetch(env, id, \"https://meter/add\"") && !pd233.includes("idFromName(id)).fetch"));
ok("stats 的读用量与回填都走 doFetch", st233.includes("doFetch(env, PEND.id(env) || id, \"https://meter/cnt\")") && st233.includes("doFetch(env, id, \"https://meter/seed\""));
ok("snapshot 的回填走 doFetch", sn233.includes("doFetch(env, id, \"https://meter/set\""));
ok("verdictsync 的读事实走 doFetch", vs233.includes("doFetch(env, raw, \"https://meter/vt\")"));

// ── 234. /logs 读不到跨 isolate 那份时必须留痕（v7.233：fromDo:0 既可能是「没有错误」也可能是「没读到」）──
await views.case163({ W, eq, fs, ok });
// ── 第 235 组：H6 表连续性 + 版本口径一致性（两条新门禁） ──
const auditSrc = fs.readFileSync("tools/doc-audit.mjs", "utf8");
const docMd = fs.readFileSync("docs/v8实现清单.md", "utf8");
const agentsMd = fs.readFileSync("AGENTS.md", "utf8");
const utilTs = fs.readFileSync("src/core/util.ts", "utf8");
const h6Nums = docMd.split(/\r?\n/).map((l) => (l.match(/^\|\s*(\d+)\s*\|/) || [])[1]).filter(Boolean).map(Number);
const h6Max = h6Nums.length ? Math.max(...h6Nums) : 0;
const h6Set = new Set(h6Nums);
let h6Gap = 0;
for (let i = 1; i <= h6Max; i++) if (!h6Set.has(i)) h6Gap += 1;
eq("H6 表编号从 1 连续到最大值（缺号 0 个）", h6Gap, 0);
ok("H6 表行数等于最大编号", h6Nums.length === h6Max, "行数 " + h6Nums.length + " vs 最大编号 " + h6Max);
ok("doc-audit 里有 H6 缺号门禁", auditSrc.includes("H6 表缺号"), "没找到「H6 表缺号」");
ok("doc-audit 里有 H6 重号门禁", auditSrc.includes("H6 表重号"), "没找到「H6 表重号」");
ok("doc-audit 里有版本口径门禁", auditSrc.includes("版本口径不一致"), "没找到「版本口径不一致」");
const vm235 = utilTs.match(/export const VERSION = "([0-9.]+)";/);
const hm235 = agentsMd.match(/仓库 \*\*([0-9.]+)\*\*（[^）]*?共 (\d+) 个缺陷/);
ok("AGENTS 头部能解析出版本与缺陷数", Boolean(hm235), "头部格式变了");
eq("AGENTS 头部版本等于 VERSION", hm235 ? hm235[1] : "", vm235 ? vm235[1] : "");
eq("AGENTS 头部缺陷数等于 H6 最大编号", Number(hm235 ? hm235[2] : -1), h6Max);
/* ---- 第 236 组：JSDoc 里的类型必须与签名一致（7.235） ---- */
await contracts.case164({ fs, ok, eq, W });
  /* ---------- 第 237 组：缩进门禁（7.236） ---------- */
  // 判据：语句的缩进 < 所在块左花括号缩进 + 2 ⇒ 被脚本顶出了块。
  // 这类改动 tsc / 单测 / 其余门禁全绿，只有人读代码才发现，所以单独立一条。
  const walkTs = (dir, acc = []) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = dir + "/" + ent.name;
      if (ent.isDirectory()) walkTs(p, acc);
      else if (p.endsWith(".ts")) acc.push(p);
    }
    return acc;
  };
  const indentHits = (() => {
    const skip = [];
    const out = [];
    for (const f of walkTs("src")) {
      if (skip.includes(f)) continue;
      const txt = fs.readFileSync(f, "utf8");
      const lines = txt.split(/\r?\n/);
      const open = [];
      let inTpl = false;
      let prev = "";
      for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        const line = raw.trim();
        if ((raw.match(/`/g) || []).length % 2 === 1) inTpl = !inTpl;
        if (inTpl || !line) continue;
        const ind = raw.length - raw.trimStart().length;
        const cont = /(?:[,=([]|[.?:+\-*/%<>&|^!~]|&&|\|\|)$/.test(prev);
        const skipHead = /^\s*(?:[.)\]}?:+*/%|&<>=,!]|\?\.)/.test(line);
        const isStmt = !skipHead && !/^\/[/*]/.test(line) && !cont && !/^[}\]);]/.test(line);
        if (isStmt && open.length >= 2 && ind < open[open.length - 1] + 2) out.push(f + ":" + (i + 1));
        for (const ch of raw) {
          if (ch === "{") open.push(ind);
          else if (ch === "}") open.pop();
        }
        prev = line;
      }
    }
    return out;
  })();
  ok("没有语句被顶出所在块（缩进门禁的判据）", indentHits.length === 0, indentHits.slice(0, 5).join(" "));
  const gateSrc = fs.existsSync("tools/check-indent.mjs") ? fs.readFileSync("tools/check-indent.mjs", "utf8") : "";
  ok("缩进门禁脚本在位", gateSrc.length > 0);
  ok("整块偏移的白名单已清空（stat.ts / score.ts 已补齐）", /const BLOCK_SHIFTED = \[\];/.test(gateSrc));
  ok("白名单为空时不再打印「跳过」", gateSrc.includes('const skip = BLOCK_SHIFTED.length') && gateSrc.includes("const skip = BLOCK_SHIFTED.length ? "));
  ok("白名单为空 ⇒ stat.ts / score.ts 也在扫描范围内", indentHits.every((h) => !/nodes\/(stat|score)\.ts/.test(h)));
  ok("preflight 串上了缩进门禁", fs.readFileSync("tools/preflight.mjs", "utf8").includes("缩进门禁"));
  ok("package.json 有 indent 脚本", fs.readFileSync("package.json", "utf8").includes('"indent": "node tools/check-indent.mjs"'));
  const idxSrc = fs.readFileSync("src/index.ts", "utf8");
  ok("index.ts 的 ISOLATE.site 回到六个空格", idxSrc.includes("\n      ISOLATE.capture(host, cf.colo);"));
  const polSrc = fs.readFileSync("src/proxy/policy.ts", "utf8");
  ok("policy-wiring.ts 的 HOOK 注册回到四个空格", polSrc.includes("export function decide(x: DecisionIn)"));
  const tfbSrc = fs.readFileSync("src/route/tfb.ts", "utf8");
  ok("tfb.ts 的 splitRelay 行回到四个空格", tfbSrc.includes("\n    const ip = splitRelay(row.relay, 443)[0];"));
  const fmSrc = fs.readFileSync("src/store/factmerge.ts", "utf8");
  ok("factmerge 的 eg 过期判断落在 egRows 里并引用 FACT_TTL.eg", fmSrc.indexOf("private egRows(") < fmSrc.indexOf("if (r.at <= Date.now() - FACT_TTL.eg) continue;") && fmSrc.indexOf("if (r.at <= Date.now() - FACT_TTL.eg) continue;") < fmSrc.indexOf("private psRows("));
  const msSrc = fs.readFileSync("src/store/meter-state.ts", "utf8");
  ok("meter-state.ts 的代号行回到四个空格", msSrc.includes("\n    this.fs = Number((body as unknown as { fs?: number }).fs) || 0;"));

// ---- 第 239 组：一轮 cron 的 fetch 子请求账本（D193）----
// DNS 那一笔必须等于「站点数 × 解析服务数」：一个站点会依次试每个 DoH，前一个失败才换下一个。
const eps239 = W.DOH_ENDPOINTS || [];
const batch239 = W.DNS_BATCH || 0;
const fixed239 = W.SUB_FIXED || {};
eq("DoH 解析服务仍是三个", eps239.length, 3);
eq("每轮探测站点数是 2", batch239, 2);
eq("SUB_FIXED.dns = 站点数 × 解析服务数", fixed239.dns, batch239 * eps239.length);
ok("SUB_FIXED.dns 不再写死 2", fixed239.dns !== 2);
eq("固定支出合计", W.SUB_FIXED_N, W.SUB_FIXED.refill + W.SUB_FIXED.tfb + W.SUB_FIXED.dns + W.SUB_FIXED.users + W.SUB_FIXED.family);
eq("planRound 扣掉固定支出后的自由额度", W.planRound(0, 0).sub, 48 - W.SUB_FIXED_N);
ok("最坏一轮（固定 + 三批分账）仍在 48 以内", W.SUB_FIXED_N + W.planRound(0, 0).pend + W.planRound(0, 0).snap + W.planRound(0, 0).restore <= 48);
const budgetSrc239 = fs.readFileSync("src/route/budget.ts", "utf8");
const cronSrc239 = fs.readFileSync("src/routes/cron.ts", "utf8").replace(/\bthis\./g, "");
ok("budget.ts 里 dns 一笔由常量推导", budgetSrc239.includes("dns: DNS_BATCH * DOH_ENDPOINTS.length"));
ok("budget.ts 导出 DNS_BATCH", budgetSrc239.includes("export const DNS_BATCH = 2;"));
ok("cron.ts 用 DNS_BATCH 切片", cronSrc239.includes(".slice(0, DNS_BATCH);"));
ok("cron.ts 不再写死 slice(0, 2)", !cronSrc239.includes(".slice(0, 2);"));
ok("cron.ts 从 budget 引入 DNS_BATCH", cronSrc239.includes("DNS_BATCH, planRound"));

// ---- 第 240 组：池子源的条数上界与账本（D194）----
// env.poolSrc 能覆盖源列表，但一次 cron 的 fetch 子请求有硬上限 48：条数必须由常量封顶。
const cap240 = W.REFILL_MAX || 0;
eq("REFILL_MAX 是 6", cap240, 6);
eq("SUB_FIXED.refill 与常量同源", (W.SUB_FIXED || {}).refill, cap240);
const many240 = Array.from({ length: 20 }, (_, i) => "https://src" + i + ".example.com/proxy.txt");
const srcs240 = W.poolSources({ poolSrc: many240.join(",") });
ok("自定义源列表被截断到上界", srcs240.length <= cap240 && srcs240.length > 0, srcs240.length);
const realFetch240 = globalThis.fetch;
let hits240 = 0;
globalThis.fetch = async () => { hits240 += 1; return new Response("10.9.0.1\n", { status: 200 }); };
W.POOL_MEMORY.rows = [];
W.NODE_MEMORY.alive.clear();
try { await W.refillPool({ poolSrc: many240.join(",") }, 0); } finally { globalThis.fetch = realFetch240; }
ok("抓取次数等于源列表长度", hits240 === srcs240.length, hits240 + " vs " + srcs240.length);
ok("抓取次数不超过上界", hits240 <= cap240 && hits240 > 0, hits240);
const probeSrc240 = fs.readFileSync("src/px/probe.ts", "utf8");
const budgetSrc240 = fs.readFileSync("src/route/budget.ts", "utf8");
ok("probe.ts 有 REFILL_MAX 常量", probeSrc240.includes("export const REFILL_MAX = 6;"));
ok("poolSources 截断自定义列表", probeSrc240.includes("return list.length ? list.slice(0, REFILL_MAX) : POOL_SOURCES;"));
ok("budget.ts 的 refill 由常量推导", budgetSrc240.includes("refill: REFILL_MAX,"));
ok("budget.ts 不再写死 refill: 6", !budgetSrc240.includes("refill: 6,"));

// ---- 241. 一批 tfbRound 在调用方这一侧要发两次 DO 子请求（直连探针 + 中继批）
const tfbCalls241 = W.TFB_CALLS || 0;
eq("TFB_CALLS 是 2（直连探针 + 中继批）", tfbCalls241, 2);
eq("SUB_FIXED.tfb 与常量同源", (W.SUB_FIXED || {}).tfb, tfbCalls241);
eq("固定支出合计随 tfb 一笔更新", W.SUB_FIXED_N, (W.SUB_FIXED || {}).refill + (W.SUB_FIXED || {}).tfb + (W.SUB_FIXED || {}).dns + (W.SUB_FIXED || {}).users + (W.SUB_FIXED || {}).family);
eq("planRound 扣掉固定支出后的自由额度", W.planRound(0, 0).sub, W.SC.SCAN_SUB - W.SUB_FIXED_N);
ok("最坏一轮（固定 + 三批分账）仍在硬上限以内", W.SUB_FIXED_N + W.planRound(0, 0).pend + W.planRound(0, 0).snap + W.planRound(0, 0).restore <= W.SC.SCAN_SUB);
// 行为面：真跑一批，数调用方这一侧发出的 DO 子请求次数
await policy.case165({ W, eq, ok });
const budSrc241 = fs.readFileSync("src/route/budget.ts", "utf8");
const cronSrc241 = fs.readFileSync("src/routes/cron.ts", "utf8").replace(/\bthis\./g, "");
ok("budget.ts 导出 TFB_CALLS", budSrc241.includes("export const TFB_CALLS = 2;"));
ok("budget.ts 的 tfb 一笔由常量推导", budSrc241.includes("tfb: TFB_CALLS,"));
ok("budget.ts 不再写死 tfb: 1", !budSrc241.includes("tfb: 1,"));
ok("dnsRound 文档按真实服务数表述", cronSrc241.includes("每个站点最多 DOH_ENDPOINTS.length 次 DoH"));
ok("dnsRound 不再声称每个 1 次 DoH", !cronSrc241.includes("每个 1 次 DoH 子请求"));

// ===== 第 242 组：一轮 cron 的子请求账本（固定支出 + 三批「每人一次往返」的分账） =====
await contracts.case166({ W, eq, ok, fs });
// ---- 第 243 组：定时持久化的失败必须可见（7.243 / D197） ----
await contracts.case167({ W, ok, fs });
/* ---------- 244. /proxyip?day=1 的读失败不能伪装成「今天零用量」 ---------- */
await contracts.case168({ W, eq, ok, fs });

/** 245 组的连接桩：只带 pipeBack 会用到的字段 */
const mkSt245 = (W, down) => {
  const st = new W.Connection({}, "u245", "", "tput");
  st.down = down;
  st.node = "198.51.100.1:443";
  st.host = "example.com";
  st.mark = 1e9;
  st.tAttach = Date.now();
  return st;
};

/** 245 组的 socket 桩：可读流一起来就报错，模拟「连上就断」 */
const sockOf245 = (msg) => ({
  readable: new ReadableStream({
    start(c) {
      c.error(new Error(msg));
    },
  }),
  close() {},
  closed: Promise.resolve(),
  writable: { getWriter: () => ({ write: async () => {}, releaseLock() {} }) },
});

/** 245 组的 WS 桩：readyState 1 = 开着，3 = 已关 */
const wsOf245 = (state = 1) => ({ readyState: state, bufferedAmount: 0, send() {}, close() {} });
// ── 245. pipe 在「连上就断、零字节」时补记账簿（7.245 / D199）──────────────────
await contracts.case169({ W, mkSt245, sockOf245, wsOf245, eq, ok, fs });

// ── 第 246 组：DO 被重置后从快照回填用量失败，必须留下痕迹 ─────────────────────
await contracts.case170({ W, ok, eq, fs });


// ═══ 第 247 组：跳过 CF 边缘候选不等于试过一次（D201）═══
const H247 = "cfhost247.test";
W.DIALER.cfHost.set(H247, Date.now() + 1800000);
W.NODE_MEMORY.alive.set("198.51.100.9:443", { h: "198.51.100.9", p: 443, at: Date.now(), fail: 0, ok: 3, ms: 200 });
await selection.case171({ W, H247, eq, ok });
await contracts.case172({ fs, ok });
// ── 第 248 组：/debug 把 DO 的 5xx 当成成功（D202）────────────────────────────
await contracts.case173({ W, eq, ok, debugAll, fs });
// ---- 第 249 组：站点「应答了」不等于「回了 200」（D203，7.249） ----
// 探测走 redirect: "manual"（src/core/tf.ts），301/302 是正常形态；只认 200 时
// 会重定向的站点每一批都判 unknown ⇒ rotate，永久换出口、中继拿不到正证据。
await contracts.case174({ ok, W, eq, fs });

// ── 第 250 组：relperf 淘汰判据（D204）+ 判定状态改用枚举（D205）──────────
await contracts.case175({ W, ok, eq, verdictAll, fs });


// ---- 251. 命名规范与结构收口（7.251）：有界表统一实现、语义字段名、枚举成员名
await contracts.case176({ W, ok, eq, fs });

// ── 252) 命名批次二：内存字段改成语义名（v7.252） ──
// 判据：结构体的成员名必须能读出含义（AGENTS.md §6）。这里锁的是本轮改过的形状，
// 防止后续又出现 `n` / `at` / `m` 这类要靠读实现才懂的字段。
await contracts.case177({ verdictAll, ok, fs, W, eq });

// ── 253) 改名必须两端同名（本轮自伤一次，锁住它） ──
await contracts.case178({ pickAll, fs, ok });
// ── 第 254 组：统计层字段改成语义名（纯内存结构，与线协议无关） ────────────
await contracts.case179({ W, eq, ok, statAll, fs });

// ---------------------------------------------------------------- 255. 判定表迁到 BoundedMap
const t255 = new W.VerdictTable();
const now255 = Date.now();
for (let i = 0; i < 700; i++) t255.setState(`h255-${i}.test`, "d", 2, 1);
ok("700 条后仍在 600 以内", t255.size() <= 600, `size=${t255.size()}`);
ok("超限时收回容量（低水位，留出下一批的空间）", t255.size() >= 500, `size=${t255.size()}`);
const kept255 = t255.size();
t255.setState("fresh255.test", "d", 2, 1);
ok("新写入的站点一定还在（删的是最旧的）", t255.state("fresh255.test", "d") === 2);
// 过期的行必须被当成「没有证据」：直接改时间戳绕过 Date.now()
const k255 = "stale255.test|d";
t255.byKey.set(k255, { target: "stale255.test", channel: "d", state: 2, code: 403, ms: 10, observations: 1, updatedAt: now255 - W.VT_TTL_MS - 60000, src: 1 });
eq("超过 TTL 的行读出来是「没测过」", t255.state("stale255.test", "d"), 0);
if (typeof t255.byKey.prune === "function") t255.byKey.prune(Date.now());
ok("prune 顺手清掉过期行", t255.size() <= kept255 + 1, `size=${t255.size()}`);
ok("lifeMs 报的是 VT_TTL_MS", typeof t255.byKey.lifeMs === "function" && t255.byKey.lifeMs() === W.VT_TTL_MS, `lifeMs=${t255.byKey.lifeMs && t255.byKey.lifeMs()}`);
ok("capacity 报的是 600", typeof t255.byKey.capacity === "function" && t255.byKey.capacity() === 600, `cap=${t255.byKey.capacity && t255.byKey.capacity()}`);
const vSrc255 = verdictAll();
ok("判定表用 BoundedMap", vSrc255.includes("private byKey = new BoundedMap"), "");
ok("判定表不再自己写 sweep", !vSrc255.includes("private sweep"), "");
ok("trim 只在超限时动手", vSrc255.includes("if (this.byKey.size <= this.byKey.capacity()) return;"), "");
ok("fresh() 用表自身的 TTL", vSrc255.includes("this.byKey.lifeMs()"), "");
ok("relay-health 有自己的删除偏好（dead>0 先跳过），不套用通用淘汰", fs.readFileSync("src/facts/relay-health.ts", "utf8").includes("if (s.dead > 0) continue;"), "");
// ---------------------------------------------------------------- 256. 背压折扣先于单连接权重上限
const env256 = { STATS: { get: async () => null, put: async () => {}, list: async () => ({ keys: [] }) } };
const st256 = new W.Connection(env256, { waitUntil() {}, passThroughOnException() {} }, W.Mode.Throughput, "1.1.1.1");
ok("takeWeight 收折扣因子", st256.takeWeight.length >= 2 && String(st256.takeWeight).includes("factor"), "");
const w256a = st256.takeWeight(512 * 1024, 1000, 0.3);
ok("折扣直接作用在报出的权重上（1.0 × 0.3 = 0.3）", Math.abs(w256a - 0.3) < 1e-6, `got=${w256a}`);
const st256b = new W.Connection(env256, { waitUntil() {}, passThroughOnException() {} }, W.Mode.Throughput, "1.1.1.1");
let total256 = 0;
let windows256 = 0;
for (let i = 0; i < 40; i++) {
  const w = st256b.takeWeight(512 * 1024, 1000, 0.3);
  if (w <= 0) break;
  total256 += w;
  windows256++;
}
ok("一直背压的连接也能用满自己的权重额度", total256 >= W.SC.CONN_W_CAP - 0.01, `total=${total256}`);
ok("用满额度需要更多窗口（折扣真的生效了）", windows256 > W.SC.CONN_W_CAP, `windows=${windows256}`);
const st256c = new W.Connection(env256, { waitUntil() {}, passThroughOnException() {} }, W.Mode.Throughput, "1.1.1.1");
let total256c = 0;
for (let i = 0; i < 10; i++) total256c += st256c.takeWeight(512 * 1024, 1000);
ok("不打折时额度用完就不再给样本", Math.abs(total256c - W.SC.CONN_W_CAP) < 1e-6, `total=${total256c}`);
const st256d = new W.Connection(env256, { waitUntil() {}, passThroughOnException() {} }, W.Mode.Throughput, "1.1.1.1");
eq("负折扣不会让权重变成负数", st256d.takeWeight(512 * 1024, 1000, -5), 0);
const csrc256 = ["src/proxy/connection.ts", "src/proxy/conn-settle.ts"].map((f) => fs.readFileSync(f, "utf8")).join("\n");
eq("两处调用都把折扣一起传进去", csrc256.split("? 0.3 : 1)").length - 1, 2);
ok("调用点不再自己乘 0.3", !csrc256.includes("w *= 0.3"), "");
ok("封顶按报出的量计", fs.readFileSync("src/proxy/conn-settle.ts", "utf8").includes("Math.min(room, raw * clamped)"), "");
// ── 第 257 组：「按插入序」判据做成门禁（棘轮）────────────────────────────
// 这条判据背后是 7.177 / 7.181 / 7.187 / 7.215 / 7.224 五条缺陷：插入序切片切到最旧的那批，
// 或 Map.set 不移动位置导致「淘汰 = 删最热的键」。现在三处允许点都写了理由，新增一处就红。
const gate257 = "tools/check-insertorder.mjs";
const base257 = "tools/insertorder-baseline.json";
ok("插入序门禁存在", fs.existsSync(gate257));
ok("插入序基线存在", fs.existsSync(base257));
const allow257 = JSON.parse(fs.readFileSync(base257, "utf8"));
eq("基线里三处允许点", allow257.length, 3);
ok("每条允许点都写了理由", allow257.every((x) => typeof x.why === "string" && x.why.length >= 20));
ok("允许点都在 src 里", allow257.every((x) => x.file.startsWith("src/")));
const pre257 = fs.readFileSync("tools/preflight.mjs", "utf8");
ok("preflight 里接了插入序门禁", pre257.includes("tools/check-insertorder.mjs"));
const pkg257 = JSON.parse(fs.readFileSync("package.json", "utf8"));
eq("package.json 有 insertorder 别名", (pkg257.scripts || {}).insertorder, "node tools/check-insertorder.mjs");
// 行为面：干净时退出 0；塞一条违规代码就点名
let clean257 = 0;
try { execFileSync("node", [gate257], { encoding: "utf8" }); } catch (e) { clean257 = 1; }
eq("干净时门禁通过", clean257, 0);
const probe257 = "src/__probe257.ts";
fs.writeFileSync(probe257, "export const bad = Object.values({}).slice(0, 1);" + "\n");
let bad257 = 0;
let badOut257 = "";
try { badOut257 = execFileSync("node", [gate257], { encoding: "utf8" }); } catch (e) { bad257 = 1; badOut257 = String(e.stdout || "") + String(e.stderr || ""); }
if (fs.existsSync(probe257)) fs.unlinkSync(probe257);
eq("插入违规代码就红", bad257, 1);
ok("报错点名了违规文件", badOut257.includes("__probe257"));
ok("违规探针已清理", !fs.existsSync(probe257));
// ---- 第 258 组：命名约定与门禁的双向一致 ----
// 第 258 组：命名约定的「代码 → 文档」单向一致
// 只查这一个方向：文档里多写普通词不算错，代码里偷偷放行一个没解释的短名才是错。
const conv258 = "docs/命名约定.md";
const gate258 = "tools/check-names.mjs";
ok("命名约定文档存在", fs.existsSync(conv258));
const convText258 = fs.existsSync(conv258) ? fs.readFileSync(conv258, "utf8") : "";
const gateSrc258 = fs.readFileSync(gate258, "utf8");
// 从门禁源码里抽出 ALLOW 的键，避免测试自己再抄一份（抄了就会漂）
const allowKeys258 = [...gateSrc258.matchAll(/^\s*\["([a-z]+)",\s*"/gm)].map((m) => m[1]);
ok("从门禁里解析出 ALLOW 键", allowKeys258.length >= 10, `got ${allowKeys258.length}`);
const missing258 = allowKeys258.filter((k) => !convText258.includes("`" + k + "`"));
eq("每个放行的短名都在文档里有解释", missing258.join(","), "");
ok("门禁源码里有这条交叉检查", gateSrc258.includes("docs/命名约定.md") && gateSrc258.includes("没有解释"));
ok("文档写了棘轮只许往下走", convText258.includes("棘轮"));

// 行为面：干净时退出 0；把文档临时换成一个少了 `cl` 的副本就红，且点名 `cl`
let clean258 = 0;
try { execFileSync("node", [gate258], { encoding: "utf8" }); } catch (e) { clean258 = 1; }
eq("干净时命名门禁通过", clean258, 0);
const tmpDoc258 = ".tmp-sim/conv258.md";
fs.mkdirSync(".tmp-sim", { recursive: true });
fs.writeFileSync(tmpDoc258, convText258.split("`cl`").join("「连接样本表」") + "\n");
let bad258 = 0;
let badOut258 = "";
try {
  badOut258 = execFileSync("node", [gate258], { encoding: "utf8", env: { ...process.env, NAMES_DOC: tmpDoc258 } });
} catch (e) {
  bad258 = 1;
  badOut258 = String(e.stdout || "") + String(e.stderr || "");
}
eq("文档漏解释就红", bad258, 1);
ok("报错点名了漏掉的短名", badOut258.includes("cl"), badOut258.slice(0, 120));
if (fs.existsSync(tmpDoc258)) fs.unlinkSync(tmpDoc258);
ok("临时文档已清理", !fs.existsSync(tmpDoc258));

// 259. 内部参数改成语义名 + 线协议键登记（v7.259）
await contracts.case180({ fs, ok, eq });


// ── 260. 中继键的 IP 解析只准有一份（7.260）─────────────────────────────
await contracts.case181({ W, eq, pickAll, ok, fs });
// 第 261 组：中继健康表的两张账本收进 RelayLedger（行为 + 泄漏 + 源码锁）
await contracts.case182({ W, eq, ok, fs, debugAll });


// === 第 262 组：灾备快照的每轮上限要轮转，否则排在后面的用户永远停在旧水位 ===
await contracts.case183({ W, eq, ok, fs });

// ═══ 第 263 组：偏好行的字段名能读出含义（c/s/at → channel/state/updatedAt）═══
await contracts.case184({ W, eq, fs, ok });
// ── 264. 「node → IP」的解析只准有一份（v7.264） ─────────────────────────────
// 7.260 把中继健康表与选路的三处解析收口到 relayIpOf，但 judge / factshadow / connection / fallback
// 还各留着一份内联写法：方括号 IPv6（`[2a06:98c0::103]:443`）会带着方括号进键，读端按裸 IP 查永远 -1。
await contracts.case185({ eq, W, ok, fs });

﻿// 第 265 组：拆地址只准有一份实现（7.265）
// 旧包上没有这个导出时用桩，让断言红而不断（否则整组 TypeError、数不出红条数）
const px265 = typeof W.parseProxyIp === "function" ? W.parseProxyIp : () => ({ host: "<missing>", port: 0 });
const src265 = (p) => fs.readFileSync(p, "utf8");
const code265 = (p) =>
  src265(p)
    .split(/\r?\n/)
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
    .join("\n");

// splitRelay 的四种写法
eq("拆地址：ipv4:port", W.splitRelay("1.2.3.4:8443", 443).join("|"), "1.2.3.4|8443");
eq("拆地址：方括号 v6 + 端口", W.splitRelay("[2a06:98c0::103]:8443", 443).join("|"), "2a06:98c0::103|8443");
eq("拆地址：裸 v6 不切段落", W.splitRelay("2a06:98c0::103", 443).join("|"), "2a06:98c0::103|443");
eq("拆地址：裸 v4 用默认端口", W.splitRelay("1.2.3.4", 80).join("|"), "1.2.3.4|80");
eq("拆地址：空串回默认端口", W.splitRelay("", 443).join("|"), "|443");
eq("拆地址：方括号无端口", W.splitRelay("[2a06:98c0::103]", 443).join("|"), "2a06:98c0::103|443");

// 五处调用点都改走同一份实现
ok("调试探针不再内联拆地址", !netsAll().includes('lastIndexOf(":")') && netsAll().includes("const [ph, pp] = splitRelay(pr, 443);"));
ok("池子探活不再内联拆地址", !scanAll().includes('lastIndexOf(":")') && scanAll().includes("splitRelay(key, 443)"));
ok("名单打包不再内联拆地址", !code265("src/px/seed.ts").includes("k.slice(0, i)") && code265("src/px/seed.ts").includes("splitRelay(k, 443)"));
ok("订阅渲染不再内联拆地址", !code265("src/views/sub.ts").includes('lastIndexOf(":")'));

eq("配代理 IP：裸 v6 不当作「主机:端口」", px265("2a06:98c0::103").host + "|" + px265("2a06:98c0::103").port, "2a06:98c0::103|443");
eq("配代理 IP：方括号 v6 + 端口", px265("[2a06:98c0::103]:8443").host + "|" + px265("[2a06:98c0::103]:8443").port, "2a06:98c0::103|8443");
eq("配代理 IP：ipv4 + 端口", px265("1.2.3.4:8443").host + "|" + px265("1.2.3.4:8443").port, "1.2.3.4|8443");
eq("配代理 IP：主机名走默认端口", px265("px.example.com").host + "|" + px265("px.example.com").port, "px.example.com|443");
// 全仓扫描：内联拆地址只允许出现在实现与「有没有端口」的守卫里
const walk265 = (d, acc = []) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = d + "/" + f.name;
    if (f.isDirectory()) walk265(p, acc);
    else if (p.endsWith(".ts")) acc.push(p);
  }
  return acc;
};
const allow265 = ["src/core/relay-addr.ts", "src/px/seed.ts"];
const bad265 = walk265("src")
  .filter((p) => !allow265.includes(p.replace(/\\/g, "/")))
  .filter((p) => code265(p).includes('lastIndexOf(":")'));
ok("内联拆地址只剩实现与端口守卫", bad265.length === 0, bad265.join(","));

﻿// 第 266 组：体内注释从「体检」升级成硬门禁（7.266）
const body266 = fs.readFileSync("tools/body-audit.mjs", "utf8");
ok("体内注释门禁支持 --max", body266.includes('"--max"') && body266.includes("process.exitCode = 1;"));
ok("preflight 里接了体内注释门禁", fs.readFileSync("tools/preflight.mjs", "utf8").includes('["体内注释门禁", ["tools/body-audit.mjs", "--max", "0"]]'));
const pkg266 = JSON.parse(fs.readFileSync("package.json", "utf8"));
eq("package.json 有 body 别名", pkg266.scripts && pkg266.scripts.body, "node tools/body-audit.mjs --max 0");
const dead266 = fs.readFileSync("src/facts/deadfacts.ts", "utf8");
const dns266 = fs.readFileSync("src/facts/dnsfacts.ts", "utf8");
const base266 = fs.readFileSync("src/facts/fact-table.ts", "utf8");
ok("死亡事实的 load 写了体内步骤", dead266.includes("坏行整条跳过") && dead266.includes("批数夹在 1..9"));
ok("出口族事实的 load 写了体内步骤", base266.includes("三件事任一不成立就整条跳过") && base266.includes("更晚的观测胜出"));
ok("两张表都不再自己实现 load/ack/nack", !dead266.includes("  load(") && !dns266.includes("  load("));
ok("自证探针已清理", !fs.existsSync("src/__probe-body.ts"));


// ---- 第 267 组：判定状态只用枚举（消费端不再写裸数字） ----
﻿// 第 267 组：判定状态只用枚举 + 门禁在位
const ST = W.St || { Unknown: -1, Reachable: -2, Blocked: -3, Dead: -4 };
const host267 = "enum267.test";
// 行为面：prefs 的两栏与 chan() 的三态都在枚举口径下成立
W.VT.setState(host267, "r:10.9.9.1", ST.Reachable, 1);
W.VT.setState(host267, "r:10.9.9.2", ST.Blocked, 1);
const rows267 = W.Prefs.of(host267, 40);
eq("可用的那条落在 ok 栏", rows267.ok.length, 1);
eq("打不通的那条落在 bad 栏", rows267.bad.length, 1);
eq("ok 栏的 state 就是 St.Reachable", rows267.ok[0].state, ST.Reachable);
eq("bad 栏的 state 就是 St.Blocked", rows267.bad[0].state, ST.Blocked);
eq("chanPref 对可用中继回 0", W.Prefs.chan("10.9.9.1", host267), 0);
eq("chanPref 对判死中继回 2", W.Prefs.chan("10.9.9.2", host267), 2);
eq("chanPref 对没测过的中继回 1（未知不惩罚）", W.Prefs.chan("10.9.9.3", host267), 1);

// 源码锁：四个消费端都改走枚举
const srcPol267 = fs.readFileSync("src/proxy/policy.ts", "utf8");
const srcPref267 = fs.readFileSync("src/facts/prefs.ts", "utf8");
const srcVs267 = fs.readFileSync("src/store/verdictsync.ts", "utf8");
const srcDbg267 = debugAll();
ok("policy 用 St.Reachable 过滤判定行", srcPol267.includes("v.state !== St.Reachable"), "");
ok("prefs 用 St.Reachable/St.Blocked 分栏", srcPref267.includes("x.state === St.Reachable") && srcPref267.includes("x.state >= St.Blocked"), "");
ok("prefs 的 chan() 用 St.Reachable", srcPref267.includes("if (state === St.Reachable) return 0;"), "");
ok("verdictsync 用 St.Blocked", srcVs267.includes("if (v.state < St.Blocked) continue;"), "");
ok("debug 的中继封锁列表用 St.Blocked", netsAll().includes("|| v.state < St.Blocked) continue;"), "");

// 门禁在位且真会红（行为由 .tmp-sim 自证，这里锁存在性）
const gate267 = fs.readFileSync("tools/check-names.mjs", "utf8");
ok("命名门禁里有判定状态裸数字判据", gate267.includes("rawStateLiterals") && gate267.includes("判定状态用裸数字"), "");
ok("判据排除枚举文件自身", gate267.includes("src/core/enums.ts"), "");
ok("文档写明判定状态只用枚举", fs.readFileSync("docs/命名约定.md", "utf8").includes("判定状态"), "");
// 第 268 组：比例兜底「释放被判死的中继」时不能顺手抹掉正证据（D213）
await contracts.case186({ W, eq, ok, fs });

const dialerSrc269 = fs.readFileSync("src/proxy/dialer.ts", "utf8");
// ═══ 第 269 组：非法候选不该结束整条重拨链（7.269 / D214）═══
await transport.case187({ W, ok, eq, dialerSrc269 });
// ---- 第 270 组：首包写入上限比数据面短（黑洞中继早失败） ----
// 首包写不进去说明这条中继不可用：等满 30 秒会让客户端先放弃（实测 17.5 秒）。

eq("首包上限是 20 秒", W.FIRST_UP_MS, 20000);
eq("数据面仍是 30 秒", W.UP_STALL_MS, 30000);
ok("首包上限确实比数据面短", W.FIRST_UP_MS < W.UP_STALL_MS);

// 行为面：upWrite 从不 reject（约定就是「失败被吞掉」），但它必须在传入的上限内返回，
// 而且要把这次卡顿记进 ustall —— 否则首包黑洞会被当成「一切正常」。
await selection.case188({ W, ok });

// 源码锁：两处必须成对（改了常量却忘了传参，等于没改）
await contracts.case189({ fs, ok });

﻿// 第 271 组：探测传输层（7.271 起 probeTf 不再写死 tunnelfetch）
await contracts.case190({ eq, W, ok, fs });

// ===== 272. 建连预算与「迟到关闭」收敛成一个类 =====
// 四处各自写过 Promise.resolve(connect(...)) + withTimeout + 迟到关闭；漏掉后半段就会
// 让免费计划那 6 个并发 connect() 名额被死连接吃掉（7.86 的坑）。
ok("拨号器类存在", typeof W.SocketDialer === "function");
ok("默认预算就是 CONNECT_MS", new W.SocketDialer().budgetMs === W.CONNECT_MS);
ok("预算可以按需收窄（诊断路径用）", new W.SocketDialer(80).budgetMs === 80);
ok("共用实例的预算也是 CONNECT_MS", W.SOCKET_DIALER.budgetMs === W.CONNECT_MS);
ok("共用实例是单例（同一份预算）", W.SOCKET_DIALER instanceof W.SocketDialer);
const sdSrc272 = fs.readFileSync("src/proxy/socket-dialer.ts", "utf8");
ok("open() 用 this.budgetMs 兜超时", sdSrc272.includes("withTimeout(pending, this.budgetMs)"));
ok("超时后关掉迟到 socket", sdSrc272.includes("socket.close()"));
ok("注释写明了为什么必须关", sdSrc272.includes("6 个并发"));
const fbSrc272 = fs.readFileSync("src/proxy/fallback.ts", "utf8");
ok("补救链改用 SOCKET_DIALER", fbSrc272.includes("SOCKET_DIALER.open(") && !fbSrc272.includes("Promise.resolve(connect("));
const rgSrc272 = fs.readFileSync("src/proxy/region.ts", "utf8");
ok("地区分流改用 SOCKET_DIALER", rgSrc272.includes("SOCKET_DIALER.open(") && !rgSrc272.includes("Promise.resolve(connect("));
ok("地区分流与钉节点都走同一个拨号器", rgSrc272.split("SOCKET_DIALER.open(").length - 1 === 3);
// ===== 273. 诊断端点从 Meter.handle 的 if 链搬进 MeterDiagnostics =====
// 它们不落盘、不碰账目；混在账目分支里会让「哪些端点会写 DO」这件事看不出来。
ok("诊断分派器存在、模块级单例已撤", typeof W.MeterDiagnostics === "function" && W.METER_DIAGNOSTICS === undefined);
const mdSrc273 = fs.readFileSync("src/store/meter-diagnostics.ts", "utf8");
ok("每个诊断端点一个方法", ["timerProbe", "iterationProbe", "cryptoBurnProbe", "jsBurnProbe", "cryptoApiProbe", "relayBatchProbe", "relayProbe"].every((n) => mdSrc273.includes(n)));
ok("分派只认这七个端点", (mdSrc273.match(/pathname\.endsWith\(/g) || []).length === 7);
ok("诊断端点一个都不碰 storage", (mdSrc273.match(/state\.storage/g) || []).length === 0);
const meterSrc273 = fs.readFileSync("src/store/meter.ts", "utf8");
const meterCode273 = meterSrc273.split(/\r?\n/).filter((line) => !line.trim().startsWith("//")).join("\n");
ok("meter.ts 不再自己实现诊断端点", !meterCode273.includes(".endsWith(\"/burnjs\")") && !meterCode273.includes("\"pstage\"") && !meterCode273.includes(".endsWith(\"/crypto\")"));
ok("meter.ts 由端点对象自己分派诊断", meterSrc273.includes("this.diagnostics.run(p, url)") && !meterSrc273.includes("METER_DIAGNOSTICS.run("));
ok("meter.ts 不再直接 probeTf", !meterSrc273.includes("probeTf"));
// 行为面：分派器对非诊断端点返回 null，对诊断端点返回 Response
const fakeState273 = { storage: { get: async () => "probe-ok" }, blockConcurrencyWhile: async () => {} };
eq("非诊断端点交回 null", await new W.MeterDiagnostics().run("/add", new URL("https://meter/add"), fakeState273), null);
// 354：`/stage` 从来没有写入端（`pstage` 零写），恒回 null 的端点会让人以为「探过、没问题」
eq("/stage 已退场（不再是诊断端点）", await new W.MeterDiagnostics().run("/stage", new URL("https://meter/stage"), fakeState273), null);
const iterRes273 = await new W.MeterDiagnostics().run("/iter", new URL("https://meter/iter?n=1000"), fakeState273);
const iterBody273 = await iterRes273.json();
ok("/iter 夹住 n 并真的跑了", iterBody273.n === 1000 && iterBody273.ok === true);
const cryptoRes273 = await new W.MeterDiagnostics().run("/crypto", new URL("https://meter/crypto"), fakeState273);
const cryptoBody273 = await cryptoRes273.json();
ok("/crypto 逐项给出耗时", typeof cryptoBody273.digest === "number" && cryptoBody273.digestLen === 32);
/* ---------- 274. 账本字段的语义名：内存改、落盘格式不动 ---------- */
await contracts.case191({ mkDO, eq, ok, fs });

// ---- 第 275 组：六个诊断端点由 DebugMeterProbes 统一派发（7.275，用户 m39603 的 OOP 要求） ----
await contracts.case192({ W, eq, ok, debugAll, fs });

// ---- 第 276 组：账本本体从 Meter 里拆成 MeterState（落盘映射只写一处）----
await contracts.case193({ fs, ok, W, eq });


// —— 第 277 组：Attacher 的补救建连与「关客户端」各自只留一处实现 ——
await contracts.case194({ fs, eq, ok, W });

/* ---------- 第 278 组：诊断路由的 DO 读取与 v6 建连都走唯一入口 ---------- */
await contracts.case195({ debugAll, netsAll, fs, ok, W });

// ── 279. 一轮池子维护从 pool.ts 拆成 PoolScan + AliveBoard（v7.279）──
await contracts.case196({ fs, scanAll, ok, eq, W });

// ──────────────────────────────── 第 280 组：选择器一分为三（挑谁 / 什么时候换 / 失败怎么记）────────────────────────────────
await contracts.case197({ fs, ok, eq, W });

// ──────────────────────────────── 第 281 组：probe.ts 一分为四（源清单 / 原始探活 / 地理 / 失败阈值）────────────────────────────────
await contracts.case198({ fs, ok, eq, W });

// ──────────────────────────────── 第 282 组：节点统计这一层的四件事都在一个文件里（v7.297 合回）────────────────────────────────
await contracts.case199({ fs, ok, eq, W });


// —— 283：调试路由按「读 / 量 / 写」拆成三个组件（7.283） ——
await contracts.case200({ fs, netsAll, ok, eq, W });

// —— 284：指标层一分为四（7.284） ——
await contracts.case201({ fs, ok, eq, W });
console.log("\n[285] 策略直接导出决策入口，注入槽位已整体退场（7.441）");
await policy.case202({ fs, ok, W, eq });
await contracts.case203({ fs, ok, eq, W });
console.log("\n[287] 判定表只有一个文件：类型、表本体、单例都在 verdict.ts");
await contracts.case204({ fs, ok, eq, W });
// 第 288 组：评分这一层的三层（代价 / 健康度 / 候选表）都在一个文件里，且没有空壳类（7.288 拆分 → 7.297 合回）
await contracts.case205({ fs, ok, W });

// 第 289 组：「站点 × 中继」成功率事实按「形状 / 先验 / 待发队列 / 表本体 / 门面」拆开（7.289）
await contracts.case206({ fs, ok, W, eq });

// ---------------------------------------------------------------------------
// 第 290 组：core/util.ts（339 行杂物抽屉）拆成八个按用途命名的文件
// ---------------------------------------------------------------------------
await contracts.case207({ fs, ok, eq, W });

// ---------- 第 291 组：一轮池子维护按「探新 / 复测 / 收尾」拆成三个执行器（7.291） ----------
await contracts.case208({ fs, eq, W });
//
// [292] 决策本体 / 候选排序 / CF 分支树三层分开
//
await contracts.case209({ fs, ok, eq, W });
/* ---------- 第 293 组：封锁事实的形状、上报队列与状态机分家（v7.293；v7.306 起队列归基类） ---------- */
await contracts.case210({ fs, ok, W, eq });
/* ---------- 第 294 组：会拨号的诊断分支按「花哪种预算」分成五个类，但都在一个文件里（v7.297 合回） ---------- */
await contracts.case211({ fs, ok, eq, W });


/* ---------- 295. 连接把「采样窗口」与「客户端背压」拆成两个类 ---------- */
await contracts.case212({ fs, ok, W, eq });


// ---- [296] 挑路的四段生命周期收在同一个文件里：编排 / 池子就绪 / 站点画像 / 偏好过滤 ----
console.log("\n[296] 挑路的四件事在同一个文件里，四个类各自负责一段");
await contracts.case213({ fs, eq, ok, W });

// [301] 薄包装与「只为测试存在的入口」已经收掉：调用点直接调单例
await contracts.case214({ fs, ok, eq, W });

/* 302：九个写入挂在 NodeStatsTable 上，十一个同名转发全删（7.302） */
await contracts.case215({ fs, ok, eq, W });



/* ---------- 第 303 组：十三个薄包装退场，能力挂在单例上 ---------- */
await contracts.case216({ ok, W, eq, fs });

// 第 305 组：事实表的待上报队列只有一份实现（继承 FactTable），不再各抄一遍
await contracts.case217({ fs, ok, W, eq });
/* ---------- 第 306 组：五张事实表共用一个基类（v7.306） ---------- */
await contracts.case218({ fs, ok, W, eq });
// 第 308 组：三种订阅格式并到 sub-common（原来 links / singbox 各自一个文件）
await views.case219({ fs, eq, ok, W });

// ===== 309. 三个家族并回单文件：传输层 / 面板 / 调试路由 =====
// 7.271–7.308 那段「按体积把函数搬进新文件」的做法把文件数从 158 涨到 177，类只多 7 个。
// 用户的口径是「减少文件数、增加类的数量」，于是从 7.297 起改成两件事：① 同段生命周期提基类；
// ② 拆过头的同族合回去。本轮合掉三个家族，锁的是「合完之后能力还在、边界仍可分辨」。
await views.case220({ eq, fs, ok, W });

/* ---------- 310. 连接的采样窗口与背压两类住进 connection.ts ---------- */
await contracts.case221({ fs, ok, W, eq });

  // 第 311 组：三族合并（观测汇总 / 结算与换算 / 订阅视图分派）——文件更少、能力一位不少
  await contracts.case222({ fs, eq, ok, W });

// ═══ 第 312 组：源健康度自报概览、视图页壳并入面板（7.312）═══
await views.case223({ fs, ok, eq, W });

// ═══ 第 313 组：远端事实的合并规则成了一个类（7.313）═══
await contracts.case224({ fs, ok, W });


await contracts.case225({ fs, ok, eq, W });

// 第 315 组：候选表成为一个对象（缓存与分片游标不再是 S 上的全局变量）
await contracts.case226({ fs, ok, W, eq });

/* ---------- 316. /proxyip 的五个分支各占一个方法（视图对象） ---------- */
await contracts.case227({ fs, ok });

/* ---------- 317. /admin 的四个分支各占一个方法（视图对象） ---------- */
await contracts.case228({ fs, ok, W });

/* ---------- 318. 数据面会话是一个对象：握手 / 首帧解析 / 拨号 / 收尾各一个方法 ---------- */
await contracts.case229({ fs, ok, W, eq });


// [319] /add 的合并器：八段口径各一个方法，模块级单例消失
// 判据：这八件事的合并口径完全不同（有的相加、有的「一条证据整体胜出」、有的取更严格的状态），
// 以前全写在一个 145 行的函数体里；改一段必须通读八段才知道会不会动到邻居。
await contracts.case230({ fs, ok, W, eq });

/**
 * 第 320 组：计量 DO 的端点实现从 `Meter` 里拆成一个类（同一个文件里）
 *
 * 为什么这么断言：这一组要证的不是「代码搬家了」，而是「搬完之后每个人都还只干自己的事」——
 * `Meter` 只剩串行化与落盘，端点类拿的是账本 + DO 状态 + 落盘回调三样，
 * 而 `MeterEndpoints` 是同一个文件里的第二个类（用户要求「减少文件数、增加类的数量」）。
 */
await contracts.case231({ fs, ok, mkDO, eq });

/* ---------- 321. 池子报表：行视图 / 解释 / 组装 各成一法 ---------- */
await contracts.case232({ fs, ok, eq, W });

// ═══ 第 322 组：拨号器把「判定 / 中转 / 直连」拆成三段 ═══
await contracts.case233({ fs, ok, eq, W });
// ---- [323] 判定的四段：事实写入 / 整页记账 / 小响应判定各自成方法 ----
await contracts.case234({ fs, ok, W, eq });

// 第 324 组：面板页按「一个类六个分区」组织（7.324）

await views.case235({ fs, ok, readView, eq, W });

await transport.case236({ debugAll, eq, W, ok });
  // ═══ 第 326 组：Attacher 的五段各有边界（7.326）═══
  await contracts.case237({ fs, ok, eq, W });

// 327. 待上报账本的 99 行 flush 拆成「摘批 / 拼体 / 发 / 确认 / 退回 / 退避」（v7.327）
await contracts.case238({ fs, ok, W, eq });

// ── 328 用户表装配是"四张互相引用的结构 + 两条来源顺序"，收进 UserIndex ──
await contracts.case239({ fs, ok, W, eq });

// ── 329 单层抽样的七个前置量与「算臂 / 挑臂」分成方法 ──
await contracts.case240({ fs, ok, W, eq });

/* ---------- 330. 挑路的五段各成一个方法（7.330） ---------- */
await contracts.case241({ fs, ok, W, reset, node, eq });

// —— 第 331 组：快照落盘的 89 行拆成六步，用量/延迟/错误各自合并 ——
await contracts.case242({ fs, ok, W, eq });

// —— 第 332 组：用量视图的 82 行拆成「回填 / DO 视图 / KV 兜底」三块 ——
await contracts.case243({ fs, ok, eq, W });

// —— 第 333 组：控制页与订阅的 81 行 switch 变成 SubscriptionRoutes 类 ——
await views.case244({ fs, ok, eq, W });

// —— 第 334 组：用量灾备快照的 78 行拆成「读旧值 / 轮转切批 / 逐用户合并 / 搬旧值 / 落盘」——
await contracts.case245({ fs, ok, W, eq });

// ---- 第 335 组：评分过程成为 ScoreModel（一次评分一个对象，四项各成方法） ----
await contracts.case246({ fs, ok, W, eq });
/* ---------- 第 336 组：CF 分支树按代价四段各自成函数（v7.336） ---------- */
// 原来一条 70 行函数里排着四段判据：v6 客户端（零证据）、冷启动采样与钉住（写表）、
// 分类与状态码收口（零成本）、事实层兜底（读另一张表）。它们的代价差两个数量级，
// 却共用同一串局部变量，读代码时无法确认「这一行属于哪一段」。
await contracts.case247({ fs, ok, eq, W });


/**
 * 第 337 组：原始探测会话收进 RawProbe（开放反代探测与 SNI 探测只保留「首段字节怎么判」）。
 */
const srcProbe337 = fs.readFileSync("src/px/probe.ts", "utf8").replace(/\r\n/g, "\n");
const clsProbe337 = (() => {
  // 取类体：从 `export class RawProbe {` 到其收尾的整行 `}`
  const i = srcProbe337.indexOf("export class RawProbe {");
  if (i < 0) return "";
  const j = srcProbe337.indexOf("\n}\n", i);
  return j < 0 ? "" : srcProbe337.slice(i, j);
})();
const seg337 = (from, to) => {
  const i = srcProbe337.indexOf(from);
  if (i < 0) return "";
  const j = srcProbe337.indexOf(to, i);
  return j < 0 ? srcProbe337.slice(i) : srcProbe337.slice(i, j);
};
const proxySeg337 = seg337("export async function probeProxy(", "export function tlsHello(");
const sniSeg337 = seg337("export async function probeSni(", "// ---- 并入自 geo.ts ----");

ok("第337组·探测会话是导出类", srcProbe337.includes("export class RawProbe {"));
ok("第337组·五个成员齐备", ["async open(", "async send(", "async peek(", "close(): void", "get tcpMs(", "get elapsedMs("].every((x) => clsProbe337.includes(x)));
ok("第337组·建连只在会话里（含 sslip.io 回退）", clsProbe337.includes("await this.gate.openSocket(this.host, this.port)") && clsProbe337.split(".sslip.io").length - 1 === 1);
ok("第337组·写报文用 finally 释放写锁", clsProbe337.includes('.finally(() => w.releaseLock())'));
ok("第337组·收字节有上限、预算与等待下限", clsProbe337.includes("buf.length < maxBytes") && clsProbe337.includes("const deadline = Date.now() + budgetMs") && clsProbe337.includes("Math.max(waitFloorMs, deadline - Date.now())"));
ok("第337组·提前判据参与循环条件", clsProbe337.includes("!(done && done(buf))"));
ok("第337组·关闭时把引用清空", clsProbe337.includes("this.sock = null;"));
ok("第337组·反代探测改用会话且自己不再建连", proxySeg337.includes("new RawProbe(h, p, gate)") && !proxySeg337.includes("connect({"));
ok("第337组·反代探测的预算与上限只写一处", proxySeg337.includes("probe.peek(8192, 4000, 200,") && proxySeg337.includes("probe.send(PROBE_HELLO, CONNECT_MS)"));
ok("第337组·SNI 探测改用会话且自己不再建连", sniSeg337.includes("new RawProbe(nodeHost, nodePort, gate)") && !sniSeg337.includes("connect({"));
ok("第337组·SNI 探测只收 8 字节", sniSeg337.includes("probe.peek(8, ms, 150,") && sniSeg337.includes("probe.send(tlsHello(sni), ms)"));
ok("第337组·两处都只用一条关闭路径", proxySeg337.includes("probe.close();") && sniSeg337.includes("probe.close();") && !proxySeg337.includes("sock.close()") && !sniSeg337.includes("sock.close()"));
const probe337 = new W.RawProbe("probe337.example", 443);
eq("第337组·未建连时建连耗时为 0", probe337.tcpMs, 0);
ok("第337组·未建连时总耗时非负", probe337.elapsedMs >= 0);
const empty337 = await probe337.peek(8, 20, 5);
eq("第337组·未建连时收字节得到空", empty337.length, 0);
probe337.close();
probe337.close();
ok("第337组·重复关闭不抛错", true);
const denied337 = await W.probeSni("127.0.0.1", 443, "probe337.example");
eq("第337组·SNI 探测拒绝内网目标", denied337.err, "denied");
const proxyDenied337 = await W.probeProxy("127.0.0.1", 443);
eq("第337组·反代探测拒绝内网目标", proxyDenied337, null);
const proxyDenied337b = await W.probeProxy("10.1.2.3", 443);
eq("第337组·反代探测拒绝私网目标", proxyDenied337b, null);
const hello337 = W.tlsHello("probe337.example");
eq("第337组·ClientHello 仍是 handshake 记录", hello337[0], 0x16);
ok("第337组·ClientHello 带 SNI 长度且不是空记录", hello337.length > 40);


/**
 * 第 338 组：SHA-224 的补位 / 展开 / 压缩三步各自成函数（摘要是纯计算，保持自由函数）。
 */
const srcUtil338 = fs.readFileSync("src/core/util.ts", "utf8").replace(/\r\n/g, "\n");
const segUtil338 = (from, to) => {
  const i = srcUtil338.indexOf(from);
  if (i < 0) return "";
  const j = srcUtil338.indexOf(to, i + 1);
  return j < 0 ? srcUtil338.slice(i) : srcUtil338.slice(i, j);
};
const pad338 = segUtil338("export function sha224Pad(", "export function sha224Words(");
const words338 = segUtil338("export function sha224Words(", "export function sha224Mix(");
const mix338 = segUtil338("export function sha224Mix(", "export function sha224Bytes(");
const bytes338 = segUtil338("export function sha224Bytes(", "// ---- 并入自 ws.ts ----");
const bodyLines338 = (seg) => seg.split("\n").filter((l) => l.trim().length > 0).length;

ok("第338组·补位是独立导出函数", srcUtil338.includes("export function sha224Pad(") && pad338.includes("buf[len] = 0x80;"));
ok("第338组·补位写 64 位大端比特长度", pad338.includes("dv.setUint32(total - 8, Math.floor(bits / 4294967296));") && pad338.includes("dv.setUint32(total - 4, bits >>> 0);"));
ok("第338组·补位长度向上取整到 64", pad338.includes("const total = (((len + 8) >> 6) + 1) << 6;"));
ok("第338组·展开是独立导出函数", srcUtil338.includes("export function sha224Words(") && words338.includes("words[i] = view.getUint32(off + i * 4);"));
ok("第338组·展开只递推后 48 字", words338.includes("for (let i = 16; i < 64; i++)") && words338.includes("words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;"));
ok("第338组·压缩是独立导出函数", srcUtil338.includes("export function sha224Mix(") && mix338.includes("SHA_K[i] + words[i]"));
ok("第338组·压缩跑满 64 轮并按加法并入状态", mix338.includes("for (let i = 0; i < 64; i++)") && mix338.split(">>> 0;").length - 1 >= 8);
ok("第338组·入口只剩滚动与截断", bodyLines338(bytes338) <= 20 && bytes338.includes("sha224Pad(toU8(data))") && bytes338.includes("sha224Words(view, off, words);") && bytes338.includes("sha224Mix(state, words);"));
ok("第338组·状态按初值复制，不污染常量", bytes338.includes("const state = SHA_H224.slice();") && !bytes338.includes("SHA_H224["));
ok("第338组·三步按「补位 → 展开 → 压缩」顺序调用", bytes338.indexOf("sha224Pad(") < bytes338.indexOf("sha224Words(") && bytes338.indexOf("sha224Words(") < bytes338.indexOf("sha224Mix("));
const hex338 = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
eq("第338组·空串摘要与参考实现一致", hex338(W.sha224Bytes(new Uint8Array(0))), "d14a028c2a3a2bc9476102bb288234c415a2b01f828ea62ac5b3e42f");
eq("第338组·abc 摘要与参考实现一致", hex338(W.sha224Bytes(W.enc.encode("abc"))), "23097d223405d8228642a477bda255b32aadbce4bda0b3f7e36c9da7");
eq("第338组·test123 摘要与参考实现一致", hex338(W.sha224Bytes(W.enc.encode("test123"))), "4f555b1bb8bc729a665b8892df73119e2ef2eb50dffaf0d5c546cf23");
eq("第338组·1000 字节跨多块摘要一致", hex338(W.sha224Bytes(W.enc.encode("a".repeat(1000)))), "4e8f0ce90b64661a2b5e84be6d93a7d9b76871062f1814433d04a03d");
const padded338 = W.sha224Pad(W.enc.encode("abc"));
eq("第338组·补位后长度是 64 的倍数", padded338.length % 64, 0);
ok("第338组·补位尾部是 0x80 与比特长度", padded338[3] === 0x80 && padded338[padded338.length - 1] === 24);
const arrBuf338 = W.enc.encode("abc").buffer;
eq("第338组·ArrayBuffer 输入与字节数组一致", hex338(W.sha224Bytes(arrBuf338)), "23097d223405d8228642a477bda255b32aadbce4bda0b3f7e36c9da7");
const state338 = W.SHA_H224.slice();
const work338 = new Uint32Array(64);
const view338 = new DataView(new ArrayBuffer(64));
W.sha224Words(view338, 0, work338);
eq("第338组·全零块展开后首尾都是 0", work338[0] + work338[63], 0);
W.sha224Mix(state338, work338);
ok("第338组·压缩会改写状态", state338[0] !== W.SHA_H224[0] || state338[7] !== W.SHA_H224[7]);
eq("第338组·常量表没被压缩污染", W.SHA_H224[0], 0xc1059ed8);

// ---------- 第 340 组：只读诊断表按分支各成一方法（v7.340） ----------
await policy.case248({ debugAll, ok, eq, W });

// ---------- 第 341 组：站点画像的记账按失败代价拆成七段（v7.341） ----------
await contracts.case249({ fs, ok, eq, W });

// ---- 第 342 组：上行字节流是一个对象，三种收尾各自一个方法 ----
await contracts.case250({ fs, ok, W, eq });


/* ---------- 344. 诊断组件的四个模块级单例改由门面持有 ---------- */
await contracts.case251({ fs, eq, ok, W });

// ---- 第 345 组：pick 家族的三个模块级单例收成一个（门面自己持有 site / paths） ----
await contracts.case252({ fs, ok, W });
  // ═══ 第 346 组：地区挑选器由会话自己持有（7.346）═══
  await contracts.case253({ fs, ok, W, eq });
/* ---------- 第 347 组：失败记账器收进选择门面（v7.347） ---------- */
await contracts.case254({ fs, ok, W, eq });


  // ---- 第 348 组：结算流水线由连接自己持有（7.348）----
  await contracts.case255({ fs, ok, eq, W });

  // ---- 第 349 组：偏好视图的三个薄包装退场（7.349） ----
  // 判据：`prefsOf`/`chanPref`/`prefsJson` 与 7.300–7.303 删掉的那批是同一个形状 ——
  // 一行转发到 `PREFS` 的同名方法，读代码时要跳一次才知道「偏好」到底是谁在算。
  await contracts.case256({ fs, ok, eq, W });


// ──────────────────────────────── 第 350 组：存活表读写器由收尾执行器自己持有（模块级 ALIVE 退场）────────────────────────────────
await contracts.case257({ fs, eq, W, ok });

// 7.351：策略自己持有装配器 —— 模块级 WIRING 退场，槽位注册仍由 PolicyWiring 负责。
await contracts.case258({ fs, ok, W, eq });
// 7.352：诊断分派器由端点对象自己持有 —— 模块级 METER_DIAGNOSTICS 退场。
await contracts.case259({ fs, ok, eq, W });
await views.case260({ fs, ok, W });

await contracts.case261({ fs, ok, W });

await contracts.case262({ fs, ok, W });


// ---- 第 356 组：换节点判定器由门面持有并注入记账器（ROTATION 单例退场）----
await contracts.case263({ fs, ok, eq, W });

// ═══ 第 357 组：store 门面退场 ═══
await contracts.case264({ fs, ok, eq, W });
// ---------- 第 358 组：订阅渲染器由路由类自己持有（v7.358）----------
await views.case265({ fs, ok, eq, W });

// ===== 第 359 组：两张「标记时刻」表共用一份有界实现（7.359）=====
await contracts.case266({ fs, ok, W });


/* ===== 第 360 组：额度账本与花钱的出口（7.363 拆分后） ===== */
await contracts.case267({ W, eq, ok, fs });

/* ===== 第 361 组：会话变薄（7.362） ===== */
await contracts.case268({ fs, ok, W });

/* ---------- 第 363 组：事实写入注册表把 rankOf 的三条写动作收口（7.363） ---------- */
await policy.case269({ W, ok, eq });

// ===== 第 365 组：Judge 的软记忆收进 JudgeMemory，三个 S 字段迁出 AppState（7.365）=====
await contracts.case270({ fs, ok, W });

// 第 366 组（审查修复）：VT 导入不续期 + BudgetExhausted 不被吞 + 状态门禁覆盖 TS 写法
await contracts.case271({ fs, ok, W });

// ── 367 新增用户订阅：用户表不能用「只含 env 变量的 sig」做正向缓存 ──
await contracts.case272({ fs, ok, W, eq });

console.log("\n368) 审查 D2/D3：事实快照形状与上报批次不并发");
await contracts.case273({ fs, ok, W, eq });

// ---- 第 369 组：HTML 模板抽取 + 预算额度传递（审查修复）----
await contracts.case274({ W, eq, fs, ok });

// ── 370. debug ?do=1 写回判定证据后 ack/nack，pending 不重复上报 ──
await contracts.case275({ fs, ok, W });

// ── 第 371 组：地区节点质量层（枚举 / 6 源归一 / 合并 / 覆盖 / 连通性 / seed 传播）──
await views.case276({ ok, W, eq });

// 第 372 组：地区节点浏览器 /regions + ?node= 硬钉住（地区/质量重设计）
await views.case277({ W, ok, eq, fs });
// 第 373 组：订阅按用户地区配置生成 ?node= 条目（地区/质量重设计）
await views.case278({ W, fs, ok, eq });
// 第 374 组：面板用户地区配置（op=config）+ env 用户转托管
await views.case279({ fs, ok, readView, W, eq });
// 第 375 组：面板地区/连通性入口 + 连通性观测写入路径
await views.case280({ readView, fs, ok, W, eq });
// 第 376 组：HTML 模板经混淆链后必须保留真实换行，不能被压成字面 \n 文本。
const SRC = [
  "obf/pre.js",
  "src/views/html/panel.html",
  "src/views/html/stats.html",
  "src/views/html/admin.html",
  "src/views/html/login.html",
  "src/views/html/admin-hint.html",
];
const rd = (p) => fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");

// 结构：unescapeLiteral 存在且在编码前被调用
const pre = rd("obf/pre.js");
ok("[376] obf/pre.js 有 unescapeLiteral", pre.includes("function unescapeLiteral("));
ok("[376] 字符串编码前先还原转义", pre.includes("b64(unescapeLiteral(body, q))"));
ok("[376] 还原 \\n", pre.includes('c === "n"') && pre.includes('out += "\\n"'));
ok("[376] 还原 \\r", pre.includes('c === "r"'));
ok("[376] 还原 \\t", pre.includes('c === "t"'));

// 结构：所有 .html 模板文件都是 LF（不依赖 core.autocrlf 翻回 CRLF）
for (const name of ["panel", "stats", "admin", "login", "admin-hint"]) {
  const raw = fs.readFileSync(`src/views/html/${name}.html`, "utf8");
  ok(`[376] ${name}.html 无 CRLF`, !raw.includes("\r\n"));
}
ok("[376] .gitattributes 固定 *.html 为 LF", fs.readFileSync(".gitattributes", "utf8").includes("*.html text eol=lf"));

// 行为：如果 _worker_v3.mid.js 存在（混淆链已跑），解码其中所有 base64 字符串，
// 找出 HTML 模板，确认它们含真实换行而非字面 "\n" 文本。
const midPath = "_worker_v3.mid.js";
if (fs.existsSync(midPath)) {
  const s = rd(midPath);
  const cands = s.match(/[A-Za-z0-9+/]{40,}={0,2}/g) || [];
  let templates = 0;
  for (const c of cands) {
    let d;
    try { d = Buffer.from(c, "base64").toString("utf8"); } catch { continue; }
    if (!/<!doctype html>|<style>|class="badge"/.test(d)) continue;
    templates++;
    const lit = (d.match(/\\r\\n/g) || []).length + (d.match(/\\n/g) || []).length;
    ok(`[376] 混淆后模板#${templates} 无字面换行文本`, lit === 0);
    ok(`[376] 混淆后模板#${templates} 含真实换行`, d.includes("\n"));
  }
  // 混淆产物里模板能否解出、解出几个，取决于 obf 的字符串分块（带随机性），
  // 且 test_score 排在混淆步骤之前，读到的可能是上一轮遗留的 mid 包。
  // 修复正确性已由上面的结构断言（unescapeLiteral 存在 + 编码前调用 + \n\r\t 还原）证明，
  // 这里只做 best-effort 的性质检查，不把「恰好解出一个」当硬门禁，避免随机红。
  if (templates === 0) console.log("[376] 提示：本次 mid 包未解出 HTML 模板，跳过行为断言（结构断言仍生效）");
}

// 第 377 组：地区选择自助面板 —— 展示映射 / 分组 / HTML / JSON 兼容 / POST 写回
await views.case281({ readView, ok, fs, regionsSource, W, eq });

// 第 378 组：节点界面增强 —— 全量节点/已探优先分组、事实列、指定网站探测、质量重探、限流
await views.case282({ regionsSource, readView, fs, ok, eq, W });

// 第 379 组回归：/regions 冷 isolate 必须按需载入 seed（不能只读空内存）
await views.case283({ W, eq, ok });

// 7.381：架构低风险收敛——决策理由封闭类型 + 节点快照合并去重。
await contracts.case284({ fs, ok, W, eq });

// 7.382：架构第二批——cfHost 缓存收进 Dialer 实例 + seed.ts 文档乱码修复。
await contracts.case285({ fs, ok, W });

// 7.383：架构第三批——七张事实表行形状抽单一真源 FactTables（metershard.ts）。
await contracts.case286({ fs, eq, ok });


  // 384. 单例准入门禁（7.384）：命名约定.md 的清单与实际导出实例一一对应。
  await contracts.case287({ fs, ok, execFileSync, eq });

// ── 386. 首字节看门狗：黑洞出口无下行主动关 socket 启动补救链 ─────────────
await contracts.case288({ fs, ok, W, eq });


// 第 387 组：默认 url-test 探测目标改 CF 站点（?pu= 可覆盖），v6 出口通道在测速阶段即被淘汰
await contracts.case289({ W, ok, eq, fs });


  // 388. famfacts：站点×出口族实测定价（取代 CF 目标 v6 一刀切 ×40）
  await contracts.case290({ fs, ok, W, eq });


// 第 389 组：面板勾选具体节点（pinnedNodes）—— 数据层归一化 + 面板勾选框 + 订阅独立分组
await views.case291({ fs, regionsSource, ok, W, eq });


// 第 390 组：节点连通测试 —— 对指定节点测用户输入的网站，诊断连通与被 ban
await views.case292({ regionsSource, readView, ok, W, eq });

// ---- 第 391 组：地区面板 UI 优化（出站 IP 列 / 国家已知徽章 / 探测不跳转 + 探对节点） ----
await views.case293({ readView, regionsSource, ok, W });

// 第 392 组：修探测按钮 NetworkError + 探测结果文本格式（冒号粘连/悬空分隔符）
await views.case294({ regionsSource, readView, ok });

// 第 393 组：冷 isolate 事实加载与 DoH 并行修复（修偶发 IPv6 403）
// 结构锁读源码；行为验证用纯 JS 复刻 classify 的「先启动、后 await」竞态语义。


const dialSrc393 = fs.readFileSync("src/proxy/dialer.ts", "utf8");
const dial393 = dialSrc393.replace(/\r\n/g, "\n");

// 结构锁
ok("[393] DoH 在事实预热之前发出（两者并行，不是串行）",
  dial393.indexOf("const doh = needDoh ?") > 0 && dial393.indexOf("const doh = needDoh ?") < dial393.indexOf("await this.warmFacts("));
ok("[393] factLoad 吞掉加载异常", dial393.includes("vtLoad(env).catch(() => {})"));
ok("[393] DoH 后 await 已启动的 promise", dial393.includes("Promise.race([factLoad, new Promise"));
ok("[393] 不再串行重启 vtLoad", !dial393.includes("await Promise.race([HOOK.vtLoad(env)"));
ok("[393] 注释记载 403 根因", dial393.includes("v6 排前就 100% 撞 737B IPv6 403"));

// 行为：复刻 classify 的新旧两种时序，证明「并行启动」让事实在 DoH 期间就绪。
// 旧时序：先 await DoH(50ms)，再启动 factLoad(40ms) ⇒ 90ms 后事实才就绪。
// 新时序：同时启动 factLoad(40ms) 与 DoH(50ms) ⇒ 50ms 时事实已就绪。
await selection.case295({ ok });
// ── 第 394 组：管理面板 CSP 允许同源 fetch（Firefox NetworkError 根因）──
await contracts.case296({ W, ok, fs });
// ── 第 395 组：地区面板探测结果显示国家 + 已知节点按国家分组 ──
await views.case297({ regionsSource, ok, W, eq });
  // ---- 第 396 组：地区面板探测交互（重探回填 / 勾选节点探测 / 状态码+延迟） ----
  await views.case298({ fs, regionsSource, readView, ok, W });
  // ---- 第 397 组：探测结果显示节点国家码（POST 路径惰性载入 alive/seed） ----
  await views.case299({ regionsSource, ok, eq, W });

// ---- 第 398 组：地区面板表格加国家列 + 连通测试框 placeholder 不再触发混淆 ----
await views.case300({ regionsSource, readView, ok, W });


// ---- 第 399 组：真实 ISO 国家码（展示层，与选路用的 CF 机场码分开） ----
await views.case301({ regionsSource, fs, ok, W, eq });


// 第 400 组：地区面板分页 / 折叠 / 全池节点 / 延迟按探测站点
await views.case302({ regionsSource, readView, ok, W, eq });


// 402) 质量探测顺带回填国家码 + EG 门槛从 20KB 降到 EG_TINY（问题①③）
await views.case303({ W, ok, eq });

// 403) 四问题批量修复：有界表不会随操作次数无界增长 + 自选/地区节点 server 走 CF 边缘（问题②④）
await views.case304({ W, ok, fs });

// 404) 问题④：探测端口与真实拨号端口一致（relayAddr 保留显式端口，pickFresh 按裸 IP 查判定表）
await contracts.case305({ fs, ok, W });

// 405) 问题②：ISO 查询负缓存 + prune 只在超容量时调用（1102 累积效应根治）
await views.case306({ W, eq, fs, ok, regionsSource });


// 406) 问题②：rows() 结果缓存——重建 1600 行在 CF 上超 10ms CPU 即 1102；TTL 30 秒且命中只看寿命，后台 churn 不触发重建
await views.case307({ ok, W, regionsSource });
// ---- 第 407 组：探测同时判可用性 + IP 组织展示（黑洞根因修复） ----
await views.case308({ fs, regionsSource, readView, ok, W, eq });
// 第 408 组：探测必须真走中继（forceTunnel）+ Clash MATCH 指向手动组，自选节点才生效
await views.case309({ fs, ok, W });
await contracts.case310({ fs, ok, W });
// [410] 钉节点按目标分流：中继只到得了 CF 托管站点，无条件硬钉会让 google/github 全挂
await contracts.case311({ W, ok, fs });

// ---- 411) 地区分流：国家码采集 + 按目标分流（7.414）----
await contracts.case312({ W, ok, eq, fs });


// ---- 412) ?rebuild=1 强制重建候选池（7.415）----
await contracts.case313({ fs, ok });



// ---- 第 413 组：地区面板 UI 改版（搜索筛选 / 吸底保存 / 横向滚动 / 折叠 / 浮层提示） ----
await views.case314({ readView, regionsSource, ok, W });


// ---- 第 414 组：大文件断流的可观测性（safeSend 布尔 / client gone 落盘 / ?limit= / 文档同步） ----
await views.case315({ fs, regionsSource, ok, eq, W });
// ── 416. 断流证据必须挂 waitUntil（7.421）────────────────────────────────────
await contracts.case316({ W, sockOf245, wsOf245, ok, fs, eq });

// ---- [417] ?format=json 序列化结果缓存（1600 行 650 KB，重复 stringify 吃满免费版 CPU）----
await views.case317({ ok, W, regionsSource });
// ---- [418] 覆盖站点提示 + 面板可信度（本轮自举：展示 ISO 码与路由机场码分离的前提修正）----
await views.case318({ readView, regionsSource, ok });

// ===== [418] 公共 SOCKS5 出口（?s5=）：通用出口，与只转 CF 托管站点的 proxyip 中继是两回事 =====
await views.case319({ W, ok, eq, fs, regionsSource });
await views.case320({ readView, ok });
// ---- [419] 通道盖章单点 + 出口族直接探测（7.445）----
{
  // stamp 只写传入字段：`stamp(conn, { via })` 不能顺手把 classify 写好的 cf 清掉
  const fake = { via: "direct", node: "1.2.3.4:443", cf: true };
  W.stamp(fake, { via: "v6" });
  eq("stamp 只改 via", JSON.stringify(fake), JSON.stringify({ via: "v6", node: "1.2.3.4:443", cf: true }));
  W.stamp(fake, {});
  eq("空输入不改任何字段", JSON.stringify(fake), JSON.stringify({ via: "v6", node: "1.2.3.4:443", cf: true }));
  W.stamp(fake, { cf: false, node: "5.6.7.8:443" });
  eq("可同时改 cf 与 node", JSON.stringify(fake), JSON.stringify({ via: "v6", node: "5.6.7.8:443", cf: false }));

  // 回包判据：只有纯地址字面量才算结论，错误页一律留未知
  eq("v4 地址 → 4", W.familyOfText("121.204.110.186\n"), 4);
  eq("v6 地址 → 6", W.familyOfText("2a06:98c0:3600::103\n"), 6);
  eq("完整 v6 地址 → 6", W.familyOfText("2001:0db8:85a3:0000:0000:8a2e:0370:7334"), 6);
  eq("HTML 错误页 → 0", W.familyOfText("<html>blocked</html>"), 0);
  eq("空回包 → 0", W.familyOfText(""), 0);
  eq("半截地址不算结论", W.familyOfText("2a06:98c0"), 0);

  // 盖章单点的源码锁：除 channel.ts 外任何文件都不许出现通道字段赋值
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(dir + "/" + d.name) : [dir + "/" + d.name]);
  const offenders = walk("src").filter((f) => f.endsWith(".ts") && !f.endsWith("proxy/channel.ts"))
    .filter((f) => /\.(?:via|cf)\s*=\s*["']/.test(fs.readFileSync(f, "utf8")));
  eq("通道字段只由 stamp() 写", offenders.join(","), "");

  // 族探测接线：必须在 cron 的判定之前跑，否则选路读不到新事实
  const cron = fs.readFileSync("src/routes/cron.ts", "utf8").replace(/\bthis\./g, "");
  ok("cron 调 RELAY_FAMILY.round", cron.includes("RELAY_FAMILY.round(env, gate)"));
  ok("族探测排在站点判定之前", cron.indexOf("RELAY_FAMILY.round(env, gate)") < cron.indexOf("await tfbBatch();"));
  // 钉节点路径必须补 cf 事实，否则整页成功也记不进出口族
  const fb = fs.readFileSync("src/proxy/fallback.ts", "utf8");
  // 7.565：原来恒写 `cf: true`，`?px=1` 把非 CF 目标推进中继腿时会向 viaFallback 与
  // emptyCloseNonCf 谎称目标是 CF 托管站点；改成写 viaPinned 里刚算出的真实判定。
  ok("钉节点分支写真实 cf 判定", fb.includes("stamp(o.conn, { cf: cfTarget })"));
  ok("attacher 的 v6 兜底走 stamp", fs.readFileSync("src/proxy/attacher.ts", "utf8").includes('stamp(conn, { via: "v6" })'));

  // 陈旧结论必须能被挑出来复验：从页面尺寸反推的族可能写错，错标（v6 标成 v4）会按 ×1 优先，
  // 比「未知」更伤 —— 未知只是按 ×2 探索。用一个独立实例，避免污染全局事实表。
  // 7.447 起口径改成「按 pt（最后探测时间）算年龄」：只靠 `note` 写下的行从来没有被直接探过，
  // 一律视为最需要复验 —— 这正是 7.446 复验失效的修法（那时用 `at` 算，流量不停刷新 `at`，永远挑不到）。
  const famTable = new W.EgFacts();
  famTable.note("1.1.1.1", 4, 1000);
  famTable.note("2.2.2.2", 6, 5000);
  eq("从未探过的行一定复验", famTable.staleList(3000, 6000).join(","), "1.1.1.1,2.2.2.2");
  // 直接探过且很新的行不重复烧子请求
  famTable.observe("3.3.3.3", 4, {}, 5900);
  eq("刚探过的不复验", famTable.staleList(3000, 6000).includes("3.3.3.3"), false);
}

// ---- [420] 出口明细（族/国家/网络类型）+ 冷启动 KV 快照（7.447）----
{
  // 质量倍率必须**保守**：机房 ×1.6 是唯一可能改变排序的档位，其余只在平局时起作用。
  // 用户确认的取值（m82530）写在 facts/egfacts.ts 的 qualityMul 文档里，这条锁防止有人顺手调到 5 倍。
  eq("住宅档不惩罚", W.qualityMul(0), 1);
  eq("移动档 ×1.1", W.qualityMul(1), 1.1);
  eq("商业档 ×1.2", W.qualityMul(2), 1.2);
  eq("机房档 ×1.6", W.qualityMul(3), 1.6);
  eq("没有明细就是 1 倍", W.qualityMul(undefined), 1);

  // 存储编码与 IpKind 的下标必须一一对应：面板按 EG_KINDS[q] 反查类型，
  // 一旦两处顺序不一致，面板会把机房显示成住宅（7.447 之前正是这种「有数据没意义」的状态）。
  eq("住宅是 0 号", W.qualityCode("residential"), 0);
  eq("机房是 3 号", W.qualityCode("hosting"), 3);
  eq("未知按住宅档", W.qualityCode("unknown"), 0);
  eq("EG_KINDS 长度为 4", W.EG_KINDS.length, 4);

  // ISP 名推断：只在词面明确时给结论。认不出来必须返回 null（调用方据此不写 q），
  // 否则「探到明细的中继」会系统性地比没探过的更差，等于惩罚探测路径。
  eq("机房关键词", W.kindOfIsp("Hetzner Online GmbH"), "hosting");
  eq("移动关键词", W.kindOfIsp("China Mobile Cellular"), "mobile");
  eq("普通 ISP 不猜", W.kindOfIsp("China Telecom Backbone"), null);
  eq("空串不猜", W.kindOfIsp(""), null);

  // 复验年龄必须按 pt 算：这条是 7.446 复验失效的根因锁。
  // 场景：t=5000 直接探到 v6（权威），t=9000 又来一条流量反推 —— 此时 at 是新的、pt 还是 5000。
  // staleList(3000, 9000) 必须仍然挑出它，否则「越常用的中继越不复验」，错标永生。
  const stale = new W.EgFacts();
  stale.observe("9.9.9.9", 6, { cc: "DE", q: 3 }, 5000);
  stale.note("9.9.9.9", 6, 9000);
  eq("探测年龄按 pt 算", stale.staleList(3000, 9000).join(","), "9.9.9.9");
  eq("反推不改权威族", stale.famOf("9.9.9.9", 9000), 6);
  eq("明细随行保存", JSON.stringify(stale.qualityOf("9.9.9.9", 9000)), JSON.stringify({ q: 3, cc: "DE" }));

  // 反过来：刚探过的行不重复复验（避免每次 cron 都把同一条探一遍，烧子请求预算）
  const fresh = new W.EgFacts();
  fresh.observe("8.8.8.8", 4, {}, 9000);
  eq("刚探过不复验", fresh.staleList(3000, 9000).length, 0);

  // 权威行不许被流量反推改写：实测两条 v6 中继被反推成 v4 后按 ×1 优先，比「未知」更伤。
  const auth = new W.EgFacts();
  auth.observe("7.7.7.7", 6, {}, 1000);
  auth.note("7.7.7.7", 4, 200_000);
  eq("注记不能推翻探测结论", auth.famOf("7.7.7.7", 200_000), 6);

  // 冷启动快照的源码锁：只灌权威行（p===1），且必须走 observe 而不是 note
  // —— 从 KV 复述反推结论等于把别处的推测当事实，正是「错标永生」那个缺陷的翻版。
  const qs = fs.readFileSync("src/store/qual-snap.ts", "utf8");
  ok("快照只灌探测权威行", qs.includes("if (r.p !== 1) continue;"));
  ok("快照灌入走 observe", qs.includes("EG.observe(r.i, r.f, det"));
  ok("快照写空表不覆盖", qs.includes('if (!rows.length) return "empty";'));
  // 族探测必须把明细一起落库（族与明细来自同一次探测，分开存就有两个 TTL）
  ok("探测写明细", fs.readFileSync("src/px/relay-family.ts", "utf8").includes("EG.observe(ip, fam, det)"));
  // 质量倍率只能当最后一级：它乘在 factMul 的末尾，不能被提到族偏置之前
  const fm = fs.readFileSync("src/facts/fact-registry.ts", "utf8");
  ok("质量是最后一级", fm.lastIndexOf("qualityMul(") > fm.lastIndexOf('pick(on, "blk"'));

  // 手动入口：这条探测平时只在 cron 里跑，部署后不手动触发就要等最多 30 分钟才知道
  // 「探测 → 事实表 → 选路」通不通；而等来的结果还分不清「cron 没跑」和「跑了探不到」。
  const dbg = fs.readFileSync("src/routes/debug.ts", "utf8");
  ok("debug 有族探测手动入口", dbg.includes('url.searchParams.get("fam") !== "1"'));
  ok("手动入口真的跑一轮探测", dbg.includes("RELAY_FAMILY.round(c.env, c.budget)"));
  // 7.450：族探测必须借 DO 的 CPU —— Worker 请求里 userland TLS 跑不完，
  // 之前直接在 Worker 里 probeTf，六条候选烧掉六个 connect() 却写不出任何事实
  const famSrc = fs.readFileSync("src/px/relay-family.ts", "utf8");
  ok("族探测把握手放进 DO", famSrc.includes("doFetch(env, DO_PROBE_ID") && famSrc.includes("https://meter/tf?h="));
  ok("族探测不再在 Worker 里直接 probeTf", famSrc.includes("probeTf(") === false);
  // 7.466：明细（国家/网络类型）必须用**出口 IP 直连**去问，不能经中继 —— proxyip 中继只肯转发
  // CF 托管站点，`ipwho.is` 不在 CF 后面，7.465 的 12 小时计数是 famDetailFail 10 / famDetail 0。
  ok("明细不再经中继去问", famSrc.includes("probeViaDo(env, DETAIL_HOST") === false);
  ok("明细用出口 IP 直连问归属", famSrc.includes("gate.fetch(") && famSrc.includes("encodeURIComponent(ip)"));
  // 7.467：冷启动候选只许来自「存活表（种子名单 → alive）」这一个入口 —— 7.466 的池子随机片
  // 线上对照是 18 次 0 命中，而 alive 里六条是 4/6 命中，所以那条旁路必须彻底消失
  ok("族探测不再自己造冷启动候选", famSrc.includes("coldKeys") === false);
  ok("族探测冷启动走存活表入口", famSrc.includes('import { ensureAlive } from "./alive"') && famSrc.includes("await ensureAlive(env)"));
  const aliveSrc = fs.readFileSync("src/px/alive.ts", "utf8");
  // 文件是 CRLF，正则必须容忍 `\r\n`（用字面 "\n" 拼锚点会永远 miss）
  ok("存活表入口唯一", aliveSrc.includes("export async function ensureAlive(env: Env): Promise<number>") && /export async function pxGet\(env: Env\) \{\r?\n  await ensureAlive\(env\);/.test(aliveSrc));
  ok("探测链路全程带额度", dbg.includes("RELAY_FAMILY.probeOne(c.env, c.budget, one)"));
  // 7.454：补救链不能把「出口是 v6 的中继」当候选（x 这类 CF 托管站点必被拒），
  // 且补救跳的首包上限要比首跳短 —— 两跳各 8 秒就是 21 秒，正好撞上客户端耐心
  const fbSrc = fs.readFileSync("src/proxy/fallback.ts", "utf8");
  ok("补救链跳过 v6 出口的中继", fbSrc.includes("st.cf && EG.famOf(host) === 6"));
  // 7.456：补救链不能把「刚失败的那条」再拨一遍。候选键可能带 `:443` 也可能不带，
  // 7.455 线上日志 `retry another node 45.147.250.39:443 from=45.147.250.39:443`
  // 就是同一个出口被重拨（字面不等 ⇒ 旧判据 `alt === avoid` 放过）。
  ok("补救链按主机跳过刚失败的中继", fbSrc.includes('const failedHost = splitRelay(st.node || "", 443)[0];'));
  ok("同主机候选不再重拨", fbSrc.includes("if (host && host === failedHost) {"));
  const attSrc = fs.readFileSync("src/proxy/attacher.ts", "utf8");
  ok("补救跳用更短的首包上限", attSrc.includes("conn.retried ? FIRST_UP_RETRY_MS : FIRST_UP_MS"));
ok("补救跳用更短的读等待上限", attSrc.includes("this.firstByteBudget(conn)") && attSrc.includes(">= 2 ? FIRST_BYTE_RESCUE_MS"));
// 7.460：中继 0 字节返回必须落到「这个站 × 这条中继」的短负面记忆上，否则下一个请求
// 又把它挑回来 —— 7.459 线上两次失败都是 4 秒 + 4 秒打在同一个出口上。
ok("中继 0 字节返回会记短负面记忆", attSrc.includes("JUDGE.markNeg(host, relayIp, Date.now())"));
ok("读等待上限是 4 秒", W.FIRST_BYTE_RETRY_MS === 4000 && W.FIRST_BYTE_MS === 10000);
ok("第二条中继的读等待上限是 2.5 秒", W.FIRST_BYTE_RESCUE_MS === 2500 && W.FIRST_BYTE_RESCUE_MS < W.FIRST_BYTE_RETRY_MS);
// 7.457：补救链的候选来源补一层「共享名单」。存活表要靠一轮扫描才建立，冷 isolate
// 里它是空的 ⇒ `CANDS.next` 回空串、补救链直接认输（7.456 线上 4/10 的失败形状：
// `empty close -> proxyip X` 之后没有第二跳，客户端干等收尾）。
ok("补救链能从共享名单补候选", fbSrc.includes("rosterRelay(avoid, cc, !!st.cf)"));
ok("第一条中继缺失时也走共享名单", attSrc.includes('if (!key) key = rosterRelay("", null, !!conn.cf);'));
W.POOL_MEMORY.rows = [{ h: "198.51.100.7", p: 443 }, { h: "198.51.100.8", p: 8443 }];
const rosterKey = W.rosterRelay("", null, false);
ok("名单里的条目能被取到", rosterKey === "198.51.100.7:443" || rosterKey === "198.51.100.8:8443", rosterKey);
ok("按主机避开刚失败的那条", W.rosterRelay("198.51.100.7:443", null, false) === "198.51.100.8:8443");
W.POOL_MEMORY.rows = [];
ok("名单为空时回空串", W.rosterRelay("", null, false) === "");
// 7.458：补救链认输必须留下证据（7.457 线上 3/10 的失败只有一行 `empty close`，
// 分不清是没候选、被过滤器全否、还是拨号全失败），且「全被否决」时仍试最不坏的一条。
ok("补救链只有一个拨号点", (fbSrc.match(/SOCKET_DIALER\.open\(/g) || []).length === 1);
ok("补救链认输时留下盘点", fbSrc.includes("no alt relay from="));
// 7.459：扫描与拨号必须分开计数 —— 7.458 线上盘点 `seen=4 chan=0 fam6=2 dial=0`
// 说明「看四个」被过滤器吃完，一次都没拨；只看拨号上限会把过滤器当成候选耗尽。
ok("补救链的扫描与拨号分开计数", fbSrc.includes("ALT_SCAN") && fbSrc.includes("tally.failed < ALT_DIAL"));
ok("被全部判封锁时仍试最不坏的一条", fbSrc.includes('let spare = "";') && fbSrc.includes("if (spare) {"));
// 7.463：族快照写不出去时必须能看见 —— 之前读与写共用一个闸门，请求 isolate 读过快照后
// 同一 isolate 的 cron 永远写不进 KV，且 cron 的 catch 是空的，线上表现为「KV 里从没有 qual:snap」。
const qsSrc = fs.readFileSync("src/store/qual-snap.ts", "utf8");
const cronSrc = fs.readFileSync("src/routes/cron.ts", "utf8").replace(/\bthis\./g, "");
ok("快照读写的闸门分开记", qsSrc.includes("readAt = 0;") && qsSrc.includes("writeAt = 0;"));
ok("读快照只推读的时刻", qsSrc.includes("QUAL_SNAP.readAt = now;"));
ok("写快照只推写的时刻", qsSrc.includes("QUAL_SNAP.writeAt = now;"));
ok("写快照会说明为什么没写", qsSrc.includes('return "nokv";') && qsSrc.includes('return "empty";'));
ok("cron 记录族探测学到的条数", cronSrc.includes('cnt("famRound", famRound.learned)'));
ok("族探测分清试了几条与学到几条", cronSrc.includes('if (!famRound.tried) logErr("fam round 0 (alive 空或都已探过)")') && cronSrc.includes("else if (!famRound.learned) logErr(`fam round tried ${famRound.tried} learned 0`)"));
ok("cron 写快照前先把 DO 事实拉回本地", cronSrc.indexOf("await vtLoad(env)") !== -1 && cronSrc.indexOf("await vtLoad(env)") < cronSrc.indexOf("const snapResult = await qualSnapWrite(env)"));
const famSrcRound = fs.readFileSync("src/px/relay-family.ts", "utf8");
ok("一轮探测返回试了几条与学到几条", famSrcRound.includes("Promise<{ tried: number; learned: number }>") && famSrcRound.includes("return { tried: todo.length, learned };"));
const dbgFam = fs.readFileSync("src/routes/debug.ts", "utf8");
ok("手动入口分开回 tried 与 probed", dbgFam.includes("tried = famRound.tried") && dbgFam.includes("probed = famRound.learned"));
ok("手动入口不再为探测去读池子", dbgFam.includes("ensurePool(c.env)") === false);
// 7.467：cron 是唯一没有请求方的后台路径，心跳是它唯一能被外部看到的痕迹；
// 7.505 起定义搬到 core（`/health` 要读它 —— 写端独占常量会把读端绑回去）
ok(
  "cron 心跳键只有一个家",
  fs.readFileSync("src/core/const.ts", "utf8").includes('export const CRON_HEART_KEY = "cron:last";') &&
    cronSrc.includes('import { CRON_HEART_KEY } from "../core/const";') &&
    !cronSrc.includes('const CRON_HEART_KEY = "cron:last";'),
);
ok("cron 开场与收尾都写心跳", cronSrc.split("kvSet(env, CRON_HEART_KEY").length - 1 === 2);
ok("cron 失败也落心跳", cronSrc.includes('stage = "fail"') && cronSrc.includes("logErr(`cron ${stage}: ${errMsg(e)}`)"));
ok("cron 记录快照写没写成", cronSrc.includes('cnt("snapQualOk")') && cronSrc.includes('cnt("snapQualSkip")'));
ok("快照失败原因进日志", cronSrc.includes("qual snap ${snapResult}"));
// 7.483：用户表只存 DO —— 没有 KV 镜像、没有本地定时副本，每次 loadUsers 都问 DO
const usersSrc = fs.readFileSync("src/proxy/users.ts", "utf8");
const meterSrc = fs.readFileSync("src/store/meter.ts", "utf8");
ok("用户表只问 DO，不再回落 KV", usersSrc.includes("https://meter/users") && !usersSrc.includes("kvGetStrict<UserRec[]>"));
ok("读路径没有定时副本", !usersSrc.includes("USERS_TABLE") && !usersSrc.includes("usersEdgeGet"));
ok("写用户表只写 DO", usersSrc.includes("https://meter/usu") && !usersSrc.includes('kvSet(env, "users"'));
ok("DO 有用户表读写端点", meterSrc.includes('endsWith("/users")') && meterSrc.includes('endsWith("/usu")'));
ok("事实同步捎带用户表版本号", meterSrc.includes("uv: this.users.usersVersion()"));
ok("用户表没有 KV 镜像兜底", usersSrc.includes("users table needs the metering DO") && !usersSrc.includes("seedUsersDo") && !usersSrc.includes("doVirgin"));
ok("计数里没有镜像失败这一项", !W.COUNTER.keys.includes("usersMirrorFail"));
ok("DO 用户表版本号从 1 起", meterSrc.includes("Math.max(1, this.usersVer + 1)"));
const saveUsersBody = usersSrc.slice(usersSrc.indexOf("export async function saveUsers"));
ok("保存后不做废刚对齐的副本", saveUsersBody.includes("USERS.invalidate();") && !saveUsersBody.includes("invalidateUsers();"));
// 7.471：同一轮 cron 里 `usage:snap` 被读了两次（恢复用量一次、写快照又一次）——同一请求内的重复 KV 读
const snapSrc = fs.readFileSync("src/store/snapshot.ts", "utf8");
ok("cron 复用同一轮的用量快照", cronSrc.includes("usageSnapWrite(env, users.list, plan.snap, snap ?? undefined)"));
ok("快照写入不重复读 KV", snapSrc.includes("prevSnap === undefined ? await loadPrevUsageSnap(env) : prevSnap"));
ok("没读过与读过但没有要分开", snapSrc.includes("prevSnap?: UsageSnap | null"));
// 7.472：冷启动必读的三份共享文档改走机房缓存（Cache API），KV 读从「每请求一次」降到命中即零
const kvSrc = fs.readFileSync("src/store/kv.ts", "utf8");
const poolSrc = fs.readFileSync("src/px/poolgen.ts", "utf8");
const seedSrc = fs.readFileSync("src/px/seed.ts", "utf8");
ok("池子快照读走机房缓存", poolSrc.includes('kvGetStrictCached<PoolEntry[]>(env, "px:pool:" + gen, 300)'));
ok("种子表读走机房缓存", seedSrc.includes("kvGetStrictCached<Seed>(env, SEED_KEY, 300)"));
ok("快照读走机房缓存", snapSrc.includes('kvGetStrictCached<SnapDoc>(env, "snap", 60)'));
ok("写 KV 后清掉机房缓存", kvSrc.includes("await edgeDrop(key);") && kvSrc.includes("async function edgeDrop("));
ok("没有 Cache API 时回源 KV", kvSrc.includes("const cache = edgeCache();") && kvSrc.includes("raw = await env.STATS.get(key);"));
ok("缓存命中/未中/失败都有计数", kvSrc.includes('cnt("kvEdgeHit")') && kvSrc.includes('cnt("kvEdgeMiss")') && kvSrc.includes('cnt("kvEdgeFail")'));
ok("缓存键带脚本版本", kvSrc.includes('"https://kv-edge.local/" + VERSION + "/"'));
ok("缓存计数已登记", W.COUNTER.keys.includes("kvEdgeHit") && W.COUNTER.keys.includes("kvEdgeMiss") && W.COUNTER.keys.includes("kvEdgeFail"));
// 7.483：用户表既没有机房缓存、也没有本地副本 —— 每次 loadUsers 都问 DO（鉴权输入宁可多一次往返）
const usersSrc474 = fs.readFileSync("src/proxy/users.ts", "utf8");
const load474 = usersSrc474.slice(usersSrc474.indexOf("export async function loadUsers"));
ok("用户表读路径没有机房缓存", !usersSrc474.includes("usersEdgeGet") && !usersSrc474.includes("usersEdgePut"));
ok("每次 loadUsers 都问 DO", usersSrc474.includes("https://meter/users") && !load474.includes("USERS_TABLE"));
ok("保存后只作废旧表兜底", usersSrc474.includes("USERS.invalidate();"));
ok("用户表缓存计数已删除", !W.COUNTER.keys.includes("usersEdgeHit"));
// 7.475：用户表落盘「先写存储、后改内存」+ 单值上限前置拒绝（写失败不能改变行为）
const meterSrc475 = fs.readFileSync("src/store/meter.ts", "utf8");
const replace475 = meterSrc475.slice(meterSrc475.indexOf("async replaceUsers(list: UserRec[])"));
const put475 = replace475.indexOf('await this.state.storage.put("u", sealed);');
const mem475 = replace475.indexOf("this.users = next;");
ok("用户表先落盘再改内存", put475 > 0 && mem475 > put475);
ok("用户表超限前置拒绝", replace475.includes("if (sealed.length > VALUE_MAX) throw new Error("));
ok("用户表端点区分超限与写失败", meterSrc475.includes("if (tooBig) cnt(\"usersSaveBig\");") && meterSrc475.includes("status: tooBig ? 413 : 500"));
ok("用户表写失败计数已登记", W.COUNTER.keys.includes("usersSaveBig") && W.COUNTER.keys.includes("usersSaveFail"));
ok("保存失败的错误带回 DO 正文", usersSrc474.includes("body?.err || \"\""));
{
  // 行为断言：超限时既抛错又不改内存（旧代码会先改内存再看存储脸色）
  const makeState = () => {
    const store = new Map();
    return {
      store,
      state: {
        storage: {
          get: async (k) => store.get(k),
          put: async (k, v) => {
            store.set(k, v);
          },
          delete: async (k) => {
            store.delete(k);
          },
          list: async () => new Map(store),
          setAlarm: async () => {},
          deleteAlarm: async () => {},
        },
        blockConcurrencyWhile: async () => {},
      },
    };
  };
  const a = makeState();
  const mA = new W.Meter(a.state, { kek: "" });
  await mA.replaceUsers([{ id: "11111111-1111-1111-1111-111111111111", pwd: "", note: "a", enabled: true, managed: true }]);
  eq("小表写入后版本为 1", mA.usersVersion(), 1);
  const big = Array.from({ length: 4000 }, (_, i) => ({
    id: `11111111-1111-1111-1111-${String(i).padStart(12, "0")}`,
    pwd: "x".repeat(60),
    note: "y".repeat(40),
    enabled: true,
    managed: true,
  }));
  let threw = false;
  try {
    await mA.replaceUsers(big);
  } catch (e) {
    threw = String(e && e.message).startsWith("users table too large");
  }
  ok("超限写入抛错", threw);
  eq("超限后版本号不动", mA.usersVersion(), 1);
  eq("超限后表仍是旧表", mA.listUsers().length, 1);
}
// 7.476：分片落盘的提交记录最后写 —— 否则「save() 抛错 ⇒ 调用方回滚内存」这个契约不成立
const shardSrc476 = fs.readFileSync("src/store/metershard.ts", "utf8");
{
  const f1At = shardSrc476.indexOf('await st.put("f1"');
  const commitAt = shardSrc476.indexOf('await st.put("a", await seal(env as Env, { ...hot, fs }))');
  ok("分片先写、提交记录最后写", f1At > 0 && commitAt > f1At);
  ok("单键布局仍是一次 put", shardSrc476.includes('await st.put("a", await seal(env as Env, { ...whole, fs: 0 }))'));
}
// 7.483：用户表只存 DO（没有 KV 镜像），DO 拒写必须让面板看到失败
{
  const src483 = fs.readFileSync("src/proxy/users.ts", "utf8");
  const save483 = src483.slice(src483.indexOf("export async function saveUsers"));
  ok("写表只走 DO", save483.includes("https://meter/usu") && !save483.includes('kvSet(env, "users"'));
  ok("没有 DO 绑定就明确拒绝", save483.includes("users table needs the metering DO"));
  const one483 = { id: "22222222-2222-2222-2222-222222222222", pwd: "", note: "", enabled: true, managed: true };
  const env483 = (status, body) => ({
    uuid: "22222222-2222-2222-2222-222222222222",
    STATS: { get: async () => null, put: async () => 0 },
    METER: {
      idFromName: (n) => n,
      get: () => ({
        fetch: async () =>
          new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
      }),
    },
  });
  let threw483 = false;
  try {
    await W.saveUsers(env483(413, { ok: false, err: "users table too large: 200000 > 131072" }), [one483]);
  } catch (e) {
    threw483 = true;
  }
  ok("DO 拒写时面板必须看到失败", threw483 === true);
  let okThrew483 = false;
  try {
    await W.saveUsers(env483(200, { ok: true, ver: 3, count: 1 }), [one483]);
  } catch (e) {
    okThrew483 = true;
  }
  ok("DO 写成功就不抛", okThrew483 === false);
}

// 7.478：静默吞错的几处后台/入口路径改成可观测
{
  const cron478 = fs.readFileSync("src/routes/cron.ts", "utf8").replace(/\bthis\./g, "");
  ok("cron 里没有空 catch", (cron478.match(/catch \(e\) \{\}/g) || []).length === 0);
  ok("待上报刷失败有计数", cron478.includes('cnt("pendFlushFail")') && cron478.includes("pend flush:"));
  ok("用量轮失败有计数", cron478.includes('cnt("usageRunFail")') && cron478.includes("usage run:"));
  ok("快照轮失败有计数", cron478.includes('cnt("snapRunFail")') && cron478.includes("snap run:"));
  const meter478 = fs.readFileSync("src/store/meter.ts", "utf8");
  ok("老布局迁移失败有计数", meter478.includes('cnt("meterMigrateFail")'));
  const sess478 = fs.readFileSync("src/proxy/session.ts", "utf8");
  ok("二进制帧类型设不上有计数", sess478.includes('cnt("binaryTypeFail")'));
  for (const k of ["pendFlushFail", "usageRunFail", "snapRunFail", "meterMigrateFail", "binaryTypeFail"]) {
    ok(`计数键已登记 ${k}`, W.COUNTER.keys.includes(k));
  }
}
}

// [421] 7.479：落盘失败不能推进本地节流基线（否则新节点缺席 90 分钟且无痕迹）
const seedSrc479 = fs.readFileSync("src/px/seed.ts", "utf8");
const poolSrc479 = fs.readFileSync("src/px/pool.ts", "utf8");
ok("种子落盘失败后退回 60 秒", seedSrc479.includes("SEED_STORE.nodeWrittenAt = stamp - 60000;"), "markSeedDirty 必须回退节流基线");
ok("种子落盘失败有计数", seedSrc479.includes('cnt("seedMarkFail")'), "失败必须可见");
ok("回退只认自己那次占坑", seedSrc479.includes("if (SEED_STORE.nodeWrittenAt === stamp)"), "期间有成功写入时不能把基线拉回去");
ok("池子落盘失败同样回退", poolSrc479.includes("SEED_STORE.nodeWrittenAt = stamp - 60000;"), "flushPx 也要回退");
ok("池子落盘失败有计数", poolSrc479.includes('cnt("seedMarkFail")'), "flushPx 的失败必须可见");
ok("计数键已登记", W.COUNTER.keys.includes("seedMarkFail"), "check-wire 要求登记后才能写入");

// [421b] 7.566：计数增量只能由 pend→DO 消费；seed 若也调 cntDelta 会偷走同一批事件
ok("seed 不再消费计数增量", !seedSrc479.includes("const dlt = cntDelta();"), "px:seed.cnt 无人读取，偷增量会让 ?day=1 漏计");
ok("seed 未导入 cntDelta", seedSrc479.includes('import { cnt } from "../core/counter";'), "import 也必须去掉");

// [421c] 7.567：空关闭过半的中继只给 3 秒首字节，失败要快（否则白等到客户端耐心边上）
const attachSrc567 = fs.readFileSync("src/proxy/attacher.ts", "utf8");
ok("可疑中继走短首字节窗口", attachSrc567.includes("emptyCloseSuspect(conn.node)) return FIRST_BYTE_SUSPECT_MS"), "判据必须来自 emptyCloseSuspect");
ok("短窗口常量存在", W.FIRST_BYTE_SUSPECT_MS === 3000, "必须是 3 秒");

// [422] 7.480：没配 adminKey 时不能签发/认可会话令牌（空密钥等于公开令牌）
const authSrc480 = fs.readFileSync("src/edge/auth.ts", "utf8");
eq("空 adminKey 不签发会话令牌", await W.sessionToken({ adminKey: "" }), "");
const forgedExp = Date.now() + 3600000;
const forgedSig = await W.sha256Hex(`adm|${Math.floor(forgedExp)}|`);
const forgedCookie = `${Math.floor(forgedExp).toString(36)}.${forgedSig.slice(0, 40)}`;
const forgedReq = new Request("https://x.test/", { headers: { cookie: `adm=${forgedCookie}` } });
ok("空 adminKey 伪造的 cookie 过不了鉴权", (await W.adminAuthed(forgedReq, new URL("https://x.test/"), {})) === false, "空密钥下任何 cookie 都不该通过");
ok("有 adminKey 时会话令牌可用", (await W.sessionToken({ adminKey: "k".repeat(16) })).length > 20, "正常部署必须仍能签发");
ok("鉴权先看有没有密钥", authSrc480.includes("if (!env.adminKey) return false;"), "三个分支都以 adminKey 为密文");

// [423] 7.482：续回用量失败不能静默（调用方把返回值丢掉了，只能靠计数看见）
const snapSrc482 = fs.readFileSync("src/store/snapshot.ts", "utf8");
const restoreBody = snapSrc482.slice(snapSrc482.indexOf("export async function restoreUsage"), snapSrc482.indexOf("export async function flushSnap"));
eq("续回用量的两条失败出口都计数", (restoreBody.match(/cnt\("restoreFail"\)/g) || []).length, 2);
ok("计数键已登记", W.COUNTER.keys.includes("restoreFail"), "check-wire 要求登记后才能写入");

// [423] 7.484：用户表机房缓存（1 秒 TTL）与保存后立即失效
const usersSrc484 = fs.readFileSync("src/proxy/users.ts", "utf8");
ok("缓存 TTL 默认一秒", usersSrc484.includes("export const USERS_CACHE_TTL = 1;"), "默认必须是 1 秒");
ok("缓存键带脚本版本", usersSrc484.includes('"https://kv-edge.local/users/" + VERSION'), "部署换版本即换键");
ok("保存后删掉本机房缓存", usersSrc484.includes("await usersCacheDrop(env);"), "saveUsers 必须让本机房立刻失效");
ok("缓存三路计数已登记", ["usersCacheHit", "usersCacheMiss", "usersCacheFail"].every((k) => W.COUNTER.keys.includes(k)), "check-wire 要求登记后才能写");
// 行为：注入假 Cache API，两次 loadUsers 只能问一次 DO；保存后必须重新问
const cacheBox = new Map();
globalThis.caches = {
  default: {
    match: async (req) => cacheBox.get(String(req.url)),
    put: async (req, resp) => {
      cacheBox.set(String(req.url), new Response(await resp.text(), { headers: resp.headers }));
    },
    delete: async (req) => cacheBox.delete(String(req.url)),
  },
};
let doReads = 0;
const managedRow = { id: "33333333-3333-4333-8333-333333333333", pwd: "p3", note: "n3", enabled: true, managed: true };
const usersEnv = {
  uuid: "11111111-1111-4111-8111-111111111111",
  METER: {
    idFromName: () => ({}),
    get: () => ({
      fetch: async (url) => {
        // 只数「读用户表」的往返：保存走的是 /meter/usu，不该算进命中率
        if (String(url).endsWith("/users")) doReads += 1;
        return new Response(JSON.stringify({ ok: true, ver: 3, users: [managedRow] }), { status: 200 });
      },
    }),
  },
};
const firstLoad = await W.loadUsers(usersEnv);
await W.loadUsers(usersEnv);
eq("第二次读命中机房缓存", doReads, 1);
ok("缓存命中的表仍然可用", firstLoad.list.some((x) => x.id === managedRow.id), "托管用户必须在结果里");
await W.saveUsers(usersEnv, [{ ...managedRow }]);
await W.loadUsers(usersEnv);
eq("保存后必须重新问 DO", doReads, 2);
delete globalThis.caches;

// [424] 7.485：事实同步的「读过」标记必须放在解析之后（否则一次坏行会让 isolate 余生不重读）
const vtSrc485 = fs.readFileSync("src/store/verdictsync.ts", "utf8");
const idxLoaded485 = vtSrc485.indexOf("VT_SYNC.loaded = true;");
const idxParse485 = vtSrc485.indexOf("const nf = FactsStore.load(jj);");
ok("读过标记在装载事实之后", idxLoaded485 > idxParse485 && idxParse485 > 0, "顺序写反时冷却分支永远不可达");
ok("失败路径只设冷却不设读过", vtSrc485.includes("VT_SYNC.coolUntil = Date.now() + 60000;"), "失败必须留重试机会");
ok("单飞标记无条件清掉", vtSrc485.includes("VT_SYNC.flight = null;"), "否则后到者挂死在已 reject 的 Promise 上");
ok("不再宣称 uv 有读端", !vtSrc485.includes("7.469 起真正有人听"), "7.483 起用户表只在 DO 里读，注释不能继续撒谎");

// [425] 7.486：缓存里躺着解不开的值时，必须回源并把「缓存坏了」单独计数
const badBefore485 = Number(W.cntView().usersCacheBad || 0);
globalThis.caches = {
  default: {
    // 任何键都命中一段解不开的串：模拟换过 kek 之后残留的旧缓存
    match: async () => new Response("not-a-sealed-body", { headers: { "x-edged-at": String(Date.now()) } }),
    put: async () => undefined,
    delete: async () => true,
  },
};
const badLoad = await W.loadUsers(usersEnv);
eq("坏缓存仍然回源拿表", doReads, 3);
ok("坏缓存命中的表仍然可用", badLoad.list.some((x) => x.id === managedRow.id), "回源结果必须生效");
const badAfter485 = Number(W.cntView().usersCacheBad || 0);
eq("坏缓存单独计数", badAfter485 - badBefore485, 1);
delete globalThis.caches;

// [426] 7.487：冷启动起搏的节流基线写在知道结果之后（失败不能被当成做完）
const warmSrc487 = fs.readFileSync("src/px/warm.ts", "utf8");
const pickSrc487 = fs.readFileSync("src/px/pickpath.ts", "utf8");
ok("起搏节流按结果推进", warmSrc487.includes("WARM.lastProbeAt = got ? now : now - 240000;"), "探不通时只压到 1 分钟，不能按 5 分钟算");
ok("起搏不再提前占坑", !warmSrc487.includes("WARM.lastProbeAt = now;"), "占坑必须挪到知道结果之后");
ok("一条都没探通要计数", warmSrc487.includes('cnt("seedAliveZero")'), "否则「冷启动没中继」永远查不到");
// 起搏的失败现在分两种：额度耗尽（warmBudget）与真失败（warmFail），两者都要可见 ——
// 只记 warmFail 会把「没名额了」和「探不通」混成同一个数。
ok("起搏整轮抛错要计数", pickSrc487.includes('cnt("warmBudget")') && pickSrc487.includes('cnt("warmFail")'), "后台 void 的失败也要可见");
ok("起搏计数键已登记", W.COUNTER.keys.includes("seedAliveZero") && W.COUNTER.keys.includes("warmFail") && W.COUNTER.keys.includes("warmBudget"), "check-wire 要求登记后才能写入");

// [427] 7.488：cron 的名单落盘点不能吞掉失败（`write` 只回 {ok:false}，自己不计数）
const scanSrc488 = fs.readFileSync("src/px/scan.ts", "utf8");
ok("cron 落盘拿到结果", scanSrc488.includes("const r = await SEED_STORE.write(env, ISOLATE.colo ? undefined : true, true);"), "persistSeed 必须看返回值");
ok("cron 落盘失败要计数", scanSrc488.includes('cnt("seedWriteFail")'), "否则「名单停更」与「刚写过」同形");
ok("cron 落盘失败要留日志", scanSrc488.includes("seed persist ${"), "错因要能查");
ok("落盘失败计数键已登记", W.COUNTER.keys.includes("seedWriteFail"), "check-wire 要求登记后才能写入");

// [428] 7.489：判死表「康复」时要撤掉待上报的旧证据（否则别的 isolate 又把它按死）
const deadTable489 = new W.DeadFacts();
deadTable489.note("5.6.7.8", false, 1000);
deadTable489.note("5.6.7.8", false, 2000);
eq("判死证据进待上报", deadTable489.delta().length, 1);
deadTable489.note("5.6.7.8", true, 3000);
eq("康复后旧证据必须撤掉", deadTable489.delta().length, 0);
const deadSrc489 = fs.readFileSync("src/facts/deadfacts.ts", "utf8");
ok("康复路径里有 unpend", deadSrc489.includes("this.unpend(ip);"), "与 blkfacts 的纪律一致");

// [429] 7.490：隧道里的 DNS 也要走额度对象（每个 UDP/53 包是一次子请求）
const dnsSrc490 = fs.readFileSync("src/proxy/dns.ts", "utf8");
const sesSrc490 = fs.readFileSync("src/proxy/session.ts", "utf8");
ok("DNS 转发走额度对象", dnsSrc490.includes('budget.fetch("https://1.1.1.1/dns-query"'), "裸 fetch 会绕过子请求账本");
ok("DNS 转发没有裸 fetch", dnsSrc490.includes('await fetch("https://1.1.1.1') === false, "客户端想发多少 DNS 就发多少");
ok("会话给 DNS 通道一个有限账本", sesSrc490.includes("new DnsLane(this.serverWS, this.conn, BudgetedIO.forRequest())"),
  "7.508 前这里传的是 this.budget（unlimited，只计数不拒绝）⇒ dns.ts 承诺的 50 次上限从未生效");
ok("会话不再把 unlimited 账本传给 DNS", sesSrc490.includes("new DnsLane(this.serverWS, this.conn, this.budget)") === false,
  "unlimited 让平台 1101 成为唯一闸门，超限会杀掉整条隧道");
const dnsLedger = new W.BudgetLedger("request", { sub: 0 });
const dnsGate = new W.BudgetedIO(dnsLedger);
let dnsDenied = false;
try {
  await dnsGate.fetch("https://1.1.1.1/dns-query", { method: "POST", body: "x" });
} catch (e) {
  dnsDenied = W.isBudgetExhausted(e);
}
eq("额度用完时 DNS 取号被拒", dnsDenied, true);

// [430] 7.491：抓源与国码查询也要取号，并把它变成机械门禁
const selSrc491 = fs.readFileSync("src/px/selector.ts", "utf8");
const probeSrc491 = fs.readFileSync("src/px/probe.ts", "utf8");
const aliveSrc491 = fs.readFileSync("src/px/alive.ts", "utf8");
const scanSrc491 = fs.readFileSync("src/px/scan.ts", "utf8");
const panelSrc491 = fs.readFileSync("src/routes/region-panel.ts", "utf8");
const pfSrc491 = fs.readFileSync("tools/preflight.mjs", "utf8");
const fetchAllow491 = JSON.parse(fs.readFileSync("tools/fetch-allow.json", "utf8"));
ok("SOCKS 源抓取走额度", selSrc491.includes("budget.fetch(src, { signal: timeoutSignal(10000) })"), "裸 fetch 会被平台 50 次上限打穿");
ok("池子源抓取走额度", probeSrc491.includes("budget.fetch(src, {"), "refillPool 一轮最多 6 个源");
ok("国码批量查询走额度", probeSrc491.includes('budget.fetch("http://ip-api.com/batch'), "geoLabel 每轮一次也是子请求");
ok("国码查询收额度参数", aliveSrc491.includes("fillCountries(budget: BudgetedIO = BudgetedIO.unlimited())"), "调用方要把 gate 传进来");
ok("扫描轮把 gate 传给抓源", scanSrc491.includes("refillPool(this.env, POOL_MEMORY.rows.length, this.gate)"), "PoolScan 自己有账本");
ok("面板把额度传给国码与 SOCKS", panelSrc491.includes("geoLabel(need, undefined, budget)") && panelSrc491.includes("SOCKS.refill(this.c.env, this.c.budget)"), "管理端也要计账");
eq("子请求门禁进 preflight", pfSrc491.includes('["子请求门禁", ["tools/check-fetch.mjs"]]'), true);
eq("裸 fetch 豁免清单必须为空", fetchAllow491.length, 0);
ok("豁免都写了理由", fetchAllow491.every((x) => String(x.why || "").trim().length > 20), "没有理由的豁免等于没门槛");

// [431] 7.492：冷启动灌入要能区分「灌进来 0 条」与「这段没跑」（`?fam=1` 的 alive:0 才可归因）
const aliveSrc492 = fs.readFileSync("src/px/alive.ts", "utf8");
ok("冷启动记灌入条数", aliveSrc492.includes('cnt("seedColdFill"'), "seedCold 必须记填充量");
ok("冷启动记一条都没有", aliveSrc492.includes('cnt("seedColdEmpty"'), "全空要与没跑区分");
ok("填充量以调用前为基准", aliveSrc492.includes("Math.max(0, NODE_MEMORY.alive.size - before)"), "必须用 before 差值");
ok("两个计数键已登记", W.COUNTER.keys.includes("seedColdFill") && W.COUNTER.keys.includes("seedColdEmpty"), "check-wire 要求先登记");

// [432] 7.495：`relayIpOf` 对「拆不出来的形态」只观测不猜（见 docs/LIMITS.md §N）
eq("方括号 v6 键能取出 IP", W.relayIpOf("[2a06:98c0::1]:443"), "2a06:98c0::1");
eq("v4 键能取出 IP", W.relayIpOf("45.1.2.3:443"), "45.1.2.3");
eq("无方括号 v6 键原样返回（已知盲区，不猜）", W.relayIpOf("2a06:98c0::1:443"), "2a06:98c0::1:443");
ok("拆不出来的形态有计数", W.COUNTER.keys.includes("relayKeyAmbiguous"), "要能量出盲区出现的频率，才能决定迁移优先级");

// [433] 7.496：诊断环「读失败」必须与「没有数据」分开（否则面板把 DO 故障显示成空环）
const rmSrc496 = fs.readFileSync("src/route/read-models.ts", "utf8");
const mcSrc496 = fs.readFileSync("src/store/meter-client.ts", "utf8");
ok("读环有唯一出口", mcSrc496.includes("export async function meterRing<T>("), "两个读取点必须走同一封装");
ok("读环先判状态码", mcSrc496.includes('if (!r.ok) throw new Error("do " + r.status);'), "5xx 的响应体也能被解析成空环");
eq("两个读取点都走封装", (rmSrc496.match(/await meterRing</g) || []).length, 2);
eq("两个读取点都带来源标记", (rmSrc496.match(/ringSrc = got\.src;/g) || []).length, 2);
ok("读失败有计数", W.COUNTER.keys.includes("ringDoFail"), "读失败要能在日计数里看到");
const ring500 = await W.meterRing(
  { METER: { idFromName: (n) => n, get: () => ({ fetch: async () => new Response("boom", { status: 500 }) }) } },
  "u",
  "https://meter/cl",
  "cl",
);
eq("DO 5xx 记为 fail", ring500.src, "fail");
eq("DO 5xx 不返回假数据", ring500.rows.length, 0);
const ring200 = await W.meterRing(
  { METER: { idFromName: (n) => n, get: () => ({ fetch: async () => new Response(JSON.stringify({ cl: [{ a: 1 }] }), { status: 200 }) }) } },
  "u",
  "https://meter/cl",
  "cl",
);
eq("DO 正常记为 ok", ring200.src, "ok");
eq("正常时带回内容", ring200.rows.length, 1);
const ringNone = await W.meterRing({}, "u", "https://meter/cl", "cl");
eq("没绑定计量 DO 时是 none", ringNone.src, "none");

// [434] 7.497：`?diag=&do=1` 的封锁环也走 meterRing（读失败不再伪装成「没有跨 isolate 证据」）
const dnSrc497 = fs.readFileSync("src/routes/debug-nets.ts", "utf8");
ok("封锁环走统一读取出口", dnSrc497.includes('meterRing<{ k: string; n: number; at: number }>(env, PEND.id(env) || id, "https://meter/vt", "blk2")'), "读失败必须能和空环区分，且必须读主 uuid 的 DO");
ok("封锁环返回来源标记", dnSrc497.includes("return { rows: out, src: got.src };"), "调用方要拿到 ok/fail/none");
ok("诊断响应带 ringSrc", dnSrc497.includes("ringSrc: ringBlk.src,"), "面板要能看出这次是没查、查失败还是真的空");
ok("不再直接解 blk2", !dnSrc497.includes("jj.blk2"), "旧实现不判状态码");

// [435] 7.498：中继族探测的失败要分类（DO 端点坏了 ≠ 中继连不上 ≠ 握手没回包）
const famEnv498 = (respond) => ({ METER: { idFromName: (n) => n, get: () => ({ fetch: async () => respond() }) } });
const rfSrc498 = fs.readFileSync("src/px/relay-family.ts", "utf8");
ok("族探测有基础设施失败计数", W.COUNTER.keys.includes("famDoFail"), "端点坏了必须能与中继坏区分");
ok("基础设施失败不冒充中继失败", rfSrc498.includes('if (out.why === "do-fail") return 0;'), "否则 famProbeFail 会替整段探测背锅");
ok("sniff 带回失败分类", rfSrc498.includes("why: out.why"), "手动探测要能看出是哪一层坏的");
eq("DO 5xx 记 do-fail", (await W.RELAY_FAMILY.sniff(famEnv498(() => new Response("boom", { status: 500 })), "1.1.1.1:443")).why, "do-fail");
eq("中继没通记 relay-fail", (await W.RELAY_FAMILY.sniff(famEnv498(() => Response.json({ ok: false, err: "dial" })), "1.1.1.1:443")).why, "relay-fail");
eq("握手没回包记 no-answer", (await W.RELAY_FAMILY.sniff(famEnv498(() => Response.json({ ok: true, status: 200, bytes: 0 })), "1.1.1.1:443")).why, "no-answer");
const famOk498 = await W.RELAY_FAMILY.sniff(famEnv498(() => Response.json({ ok: true, status: 200, bytes: 14, head: "45.1.2.3 " })), "1.1.1.1:443");
eq("正常回包记 ok", famOk498.why, "ok");
eq("正常回包能判出族", famOk498.fam, 4);

// [436] 7.499：额度耗尽不是「DO 不接受」，不能翻倍退避（换个请求就有新配额）
const pendSrc499 = fs.readFileSync("src/store/pend.ts", "utf8");
const pend499 = new W.PendingLedger();
let threw499 = 0;
const budgetEnv499 = { uuid: "u499", METER: { idFromName: (n) => n, get: () => ({ fetch: async () => { threw499 += 1; throw new W.BudgetExhausted("sub"); } }) } };
pend499.add("other499", 1024, 2048, true);
await pend499.flush(budgetEnv499, true);
eq("额度耗尽仍把账退回账本（数据不丢）", pend499.rows.size, 1);
eq("额度耗尽不翻倍退避", pend499.intervalMs, 30000);
ok("额度耗尽确实被抛出过（桩真的生效）", threw499 > 0, "否则这条断言在证明空气");
ok("额度耗尽单独计数", pendSrc499.includes("pendBudget"), "与 pendFail 分开，否则「配额小」伪装成「DO 失败」");
ok("额度耗尽单独识别", pendSrc499.includes("isBudgetExhausted(e)"), "AGENTS 第 5 条：不能当成坏腿");
ok("额度耗尽也要回滚", pendSrc499.includes("outOfBudget += 1;"), "两种失败都要回滚，数据不丢");
// [437] 7.500：心跳与「客户端刚走」的上报都是即发即忘，失败必须留痕
const tunSrc500 = fs.readFileSync("src/proxy/tunnel.ts", "utf8");
ok("心跳失败有计数", tunSrc500.includes('cnt("hbFail")'), "hb=1 的证据链本身也要可解释");
ok("错误上报失败有计数", tunSrc500.includes('cnt("errPushFail")'), "「没有错误可报」与「报了没发出去」必须分开");
ok("两个计数键都已登记", W.COUNTER.keys.includes("hbFail") && W.COUNTER.keys.includes("errPushFail"), "未登记 check-wire 会红");
const silent500 = tunSrc500.split("\n").filter((l) => l.includes(".catch(() => {})") && !l.includes("PEND.flush"));
eq("除 PEND.flush 外没有静默吞掉的 catch", silent500.length, 0);
// [438] 7.501：Clash 配置的引用完整性（组里引用的名字必须真实存在，否则整份配置被客户端拒绝）
const clashNames = (y) => { const seg = y.slice(y.indexOf("\nproxies:"), y.indexOf("\nproxy-groups:")); return [...seg.matchAll(/^ {2}- name: "([^"]+)"$/gm)].map((m) => m[1]); };
const clashGroups = (y) => {
  const rows = y.split("\n");
  const out = [];
  for (let i = 0; i < rows.length; i += 1) {
    const head = rows[i].match(/^ {2}- name: "([^"]+)"$/);
    if (!head) continue;
    const members = [];
    for (let j = i + 1; j < rows.length && !/^ {2}- name: "/.test(rows[j]); j += 1) {
      const arr = rows[j].match(/^\s{4}proxies: \[(.*)\]$/);
      if (arr) members.push(...[...arr[1].matchAll(/"([^"]*)"/g)].map((m) => m[1]));
    }
    out.push({ name: head[1], members });
  }
  return out;
};
const clashMatrix = [
  { label: "默认", env: { uuid: "m1", nodes: "" }, q: "" },
  { label: "关入口", env: { uuid: "m2", nodes: "" }, q: "?e=0" },
  { label: "关通道实测", env: { uuid: "m3", nodes: "" }, q: "?r=0" },
  { label: "带 tu", env: { uuid: "m4", nodes: "" }, q: "?tu=" + encodeURIComponent("https://p.example/health") },
  { label: "只要 trojan", env: { uuid: "m5", nodes: "", pwd: "pw5" }, q: "?p=tj" },
  { label: "手动节点", env: { uuid: "m6", nodes: "a.example.com:443:tls:A" }, q: "" },
  { label: "三项同时关", env: { uuid: "m7", nodes: "" }, q: "?e=0&r=0" },
  { label: "入口只有 4 个", env: { uuid: "m8", nodes: "" }, q: "?ei=4" },
];
for (const cs of clashMatrix) {
  const y = W.renderClash(cs.env, new URL("https://edge.example.com/" + cs.env.uuid + cs.q), cs.env.uuid, "edge.example.com", {}, ["HK"], undefined);
  const names = clashNames(y);
  const groups = clashGroups(y);
  const known = new Set([...names, ...groups.map((g) => g.name), "DIRECT", "REJECT", "PASS"]);
  const dangling = groups.flatMap((g) => g.members.filter((m) => !known.has(m)));
  eq("[438] " + cs.label + "：组里没有悬空引用", dangling.join(","), "");
  ok("[438] " + cs.label + "：没有空成员", groups.every((g) => g.members.every((m) => m !== "")), String(groups.length));
  const match = y.match(/^ {2}- MATCH,(.+)$/m);
  ok("[438] " + cs.label + "：MATCH 指向已定义的组", !!match && known.has(match[1]), match ? match[1] : "no MATCH");
  eq("[438] " + cs.label + "：节点名不重复", names.length - new Set(names).size, 0);
}
// [439] 7.501：sing-box 配置的引用完整性（组/dns/route 引用的 tag 必须存在，否则客户端拒收整份配置）
const sbMatrix = [
  { label: "默认", env: { uuid: "s1", nodes: "" }, q: "" },
  { label: "关入口", env: { uuid: "s2", nodes: "" }, q: "?e=0" },
  { label: "带 tu", env: { uuid: "s3", nodes: "" }, q: "?tu=" + encodeURIComponent("https://p.example/health") },
  { label: "只要 trojan", env: { uuid: "s4", nodes: "", pwd: "pw4" }, q: "?p=tj" },
  { label: "手动节点", env: { uuid: "s5", nodes: "a.example.com:443:tls:A" }, q: "" },
  { label: "地区", env: { uuid: "s6", nodes: "" }, q: "" },
];
for (const cs of sbMatrix) {
  const txt = W.renderSingbox(cs.env, new URL("https://edge.example.com/" + cs.env.uuid + cs.q), cs.env.uuid, "edge.example.com", {}, ["HK"], undefined);
  let cfg = null;
  try { cfg = JSON.parse(txt); } catch (e) { cfg = null; }
  ok("[439] " + cs.label + "：是合法 JSON", !!cfg, "parse failed");
  if (!cfg) continue;
  const outTags = cfg.outbounds.map((o) => o.tag);
  const byTag = new Map(cfg.outbounds.map((o) => [o.tag, o]));
  eq("[439] " + cs.label + "：outbound tag 不重复", outTags.length - new Set(outTags).size, 0);
  const dangling = [];
  for (const o of cfg.outbounds) {
    for (const m of o.outbounds || []) if (!byTag.has(m)) dangling.push(o.tag + "→" + m);
    if (o.type === "urltest" && !(o.outbounds || []).length) dangling.push(o.tag + "→(空)");
  }
  for (const s of cfg.dns.servers) if (s.detour && !byTag.has(s.detour)) dangling.push("dns:" + s.tag + "→" + s.detour);
  const dnsTags = new Set(cfg.dns.servers.map((s) => s.tag));
  if (!dnsTags.has(cfg.dns.final)) dangling.push("dns.final→" + cfg.dns.final);
  if (!byTag.has(cfg.route.final)) dangling.push("route.final→" + cfg.route.final);
  for (const r of cfg.route.rules || []) if (r.outbound && !byTag.has(r.outbound)) dangling.push("rule→" + r.outbound);
  eq("[439] " + cs.label + "：没有悬空 tag", dangling.join(","), "");
  ok("[439] " + cs.label + "：接管流量必须放行私网", (cfg.route.rules || []).some((r) => r.ip_is_private === true && r.outbound === "direct"), JSON.stringify(cfg.route.rules));
}
// [440] 7.501：滚动发布期间旧 isolate 推来的行不带 `cc`/`q`/`x`，合并不得把本地明细抹掉
const merged = { eg: {} };
const merger = new W.FactMerger();
const nowMs = Date.now();
merger.merge(merged, { eg: [{ i: "203.0.113.7", f: 4, at: nowMs - 5000, pt: nowMs - 5000, p: 1, x: "203.0.113.7", q: 1, cc: "de" }] });
eq("[440] 旧版带明细分发后落表", merged.eg["203.0.113.7"].cc, "DE");
merger.merge(merged, { eg: [{ i: "203.0.113.7", f: 4, at: nowMs }] });
eq("[440] 更新但缺字段的行保留国家码", merged.eg["203.0.113.7"].cc, "DE");
eq("[440] 更新但缺字段的行保留网络类型", merged.eg["203.0.113.7"].q, 1);
eq("[440] 时间照常前进", merged.eg["203.0.113.7"].at, nowMs);
merger.merge(merged, { eg: [{ i: "203.0.113.7", f: 6, at: nowMs + 1000, p: 1, x: "2a06:98c0::7", q: 3, cc: "gb" }] });
eq("[440] 探测行可以改写族与明细", merged.eg["203.0.113.7"].f, 6);
eq("[440] 探测行的国家码同样规范化", merged.eg["203.0.113.7"].cc, "GB");
// [441] 7.501：CF 站点探测自己抛错时也必须落负缓存（注释承诺的 20 秒负缓存原来只覆盖「拿到 0 状态码」）
const cfSrc501 = fs.readFileSync("src/proxy/cfverdict.ts", "utf8");
ok("[441] 抛错分支落负缓存", cfSrc501.split("negative(host);").length - 1 >= 2, "then 与 catch 必须走同一个写法");
ok("[441] 抛错分支有计数", cfSrc501.includes('cnt("cfProbeFail")'), "失败必须可见");
ok("[441] 计数键已登记", W.COUNTER.keys.includes("cfProbeFail"), "check-wire 要求登记后才能写入");
const gate441 = new W.BudgetedIO(new W.BudgetLedger("request", { sub: 0 }));
const inflight441 = [];
const ctx441 = { waitUntil: (p) => { inflight441.push(p); } };
W.refreshCfHttp("cf441.example", ctx441, gate441);
await Promise.all(inflight441.map((p) => p.then(() => 0, () => 0)));
ok("[441] 探测抛错后缓存里有这个站点", W.CF_HTTP.cache.has("cf441.example"), "没有负缓存就会逐请求重试");
eq("[441] 负缓存读出来仍是未知", W.cfHttpCode("cf441.example"), 0);
eq("[441] 在途集合已清空", W.CF_HTTP.flight.has("cf441.example"), false);
const flightBefore441 = W.CF_HTTP.flight.size;
W.refreshCfHttp("cf441.example", ctx441, gate441);
eq("[441] 负缓存期内不重复探测", W.CF_HTTP.flight.size, flightBefore441);

// [442] 7.503：额度耗尽不能伪装成「站点未知」（否则上层 cfverdict 的 catch 是死分支）
const dialSrc503 = fs.readFileSync("src/proxy/dial.ts", "utf8");
const cfSrc503 = fs.readFileSync("src/proxy/cfverdict.ts", "utf8");
ok("额度耗尽时 httpProbe 抛出", dialSrc503.includes("if (isBudgetExhausted(e)) throw e;"), "额度耗尽不是站点不可达");
ok("CF 探测把额度耗尽与探不到分开计数", cfSrc503.includes('if (isBudgetExhausted(e)) cnt("cfBudget");') && cfSrc503.includes('else cnt("cfProbeFail");'), "两种失败必须可区分");
ok("配额耗尽的计数已登记", W.COUNTER.keys.includes("cfBudget"), "check-wire 要求登记后才能写入");
const zeroGate503 = new W.BudgetedIO(new W.BudgetLedger("request", { sub: 0 }));
const threw503 = await W.httpProbe("cf442.example", 500, zeroGate503).then(() => false, (e) => e instanceof W.BudgetExhausted);
ok("零额度时 httpProbe 拒绝出站", threw503 === true, "带额度参数的探测必须真抛 BudgetExhausted");
const netFail503 = await W.httpProbe("127.0.0.1", 300, W.BudgetedIO.unlimited()).then((v) => v.code, () => -1);
ok("网络失败仍算未知", netFail503 === 0, "连不上要返回 0，不能抛给调用方");
const host503 = "cf442.example";
const flight503 = W.CF_HTTP.flight.has(host503);
W.refreshCfHttp(host503, { waitUntil: (p) => void p }, zeroGate503);
await new Promise((r) => setTimeout(r, 50));
ok("额度耗尽也落负缓存", W.CF_HTTP.cache.has(host503) === true, "否则每个连接都会再探一次");
ok("负缓存对读端仍是未知", W.cfHttpCode(host503) === 0, "负缓存不能把站点标成已判定");
ok("探测结束后在途集合清空", W.CF_HTTP.flight.has(host503) === flight503, "finally 必须释放占位");

// [443] 7.504：冷启动快照读失败不能伪装成「没有快照」（否则一小时失明且无痕）
const qsSrc504 = fs.readFileSync("src/store/qual-snap.ts", "utf8");
ok("快照读取必须用严格读取", qsSrc504.includes("kvGetStrict<EgRow[]>(env, QUAL_SNAP_KEY)"), "kvGet 会把读失败吞成 null");
ok("读失败把闸门退回 60 秒前", qsSrc504.includes("QUAL_SNAP.readAt = now - QUAL_GAP_MS + 60_000;"), "别把节流基线推进一小时");
ok("读失败有计数", qsSrc504.includes('cnt("snapGetFail")'), "失败必须可见");
ok("计数键已登记", W.COUNTER.keys.includes("snapGetFail"), "check-wire 要求登记后才能写入");
const row504 = [{ i: "198.51.100.7", f: 4, at: Date.now(), pt: Date.now(), p: 1 }];
const knex504 = { kek: "k504" };
const sealed504 = await W.seal(knex504, row504);
let down504 = true;
const env504 = { kek: "k504", STATS: { get: async () => { if (down504) throw new Error("kv down 504"); return sealed504; } } };
W.QUAL_SNAP.readAt = 0;
eq("读失败返回 0 行", await W.qualSnapGet(env504), 0);
const back504 = Date.now() - W.QUAL_SNAP.readAt;
// 闸门是「距上次读满 1 小时」；读失败后把 readAt 退回 (1 小时 − 60 秒)，
// 所以剩下要等的只有 60 秒左右，而不是整小时。
const remain504 = 3_600_000 - back504;
ok("读失败后只剩约 60 秒才重试", remain504 >= 50_000 && remain504 <= 70_000, String(remain504));
down504 = false;
W.QUAL_SNAP.readAt -= 61_000;
eq("KV 恢复后不必等一小时", await W.qualSnapGet(env504), 1);

// [444] 7.505：cron 心跳必须有人读，且写失败要留痕迹（否则仪表本身在撒谎）
const constSrc505 = fs.readFileSync("src/core/const.ts", "utf8");
const cronSrc505 = fs.readFileSync("src/routes/cron.ts", "utf8").replace(/\bthis\./g, "");
const healthSrc505 = fs.readFileSync("src/routes/health.ts", "utf8");
ok("心跳键定义在 core", constSrc505.includes('export const CRON_HEART_KEY = "cron:last";'), "写端与读端要共用一个家");
ok("cron 从 core 取键", cronSrc505.includes('import { CRON_HEART_KEY } from "../core/const";'), "路由之间不该互相 import");
eq("两处心跳写失败都计数", cronSrc505.split('cnt("cronHbFail")').length - 1, 2);
ok("健康检查读心跳", healthSrc505.includes("kvGet<{ at?: number; stage?: string }>(c.env, CRON_HEART_KEY)"), "没人读就等于没有心跳");
ok("计数键已登记", W.COUNTER.keys.includes("cronHbFail"), "check-wire 要求先登记");
const hb505 = await W.seal(usersEnv, { at: Date.now() - 5000, stage: "done" });
const mkCtx505 = (get) => ({
  request: new Request("https://x.test/health"),
  env: { ...usersEnv, STATS: { get } },
  ctx: { waitUntil() {}, passThroughOnException() {} },
  url: new URL("https://x.test/health"),
  host: "x.test",
  seg: [],
  first: "",
  auth: { uuids: new Map(), trojan: new Map() },
  pageKey: "",
  keyOk: true,
  cf: { colo: "TST" },
  budget: W.BudgetedIO.unlimited(),
});
const body505 = await (await W.health(mkCtx505(async (k) => (k === "cron:last" ? hb505 : null)))).json();
eq("健康检查带出心跳阶段", body505.cron && body505.cron.stage, "done");
ok("健康检查的心跳年龄合理", body505.cron.ageMs >= 4000 && body505.cron.ageMs < 60000, `ageMs=${body505.cron.ageMs}`);
const empty505 = await (await W.health(mkCtx505(async () => null))).json();
eq("没有心跳时明确回 null", empty505.cron, null);

// [445] 7.506：事实装载失败必须留痕（否则与「这个 isolate 还没有事实」同形）
const vsSrc506 = fs.readFileSync("src/store/verdictsync.ts", "utf8");
const cronSrc506 = fs.readFileSync("src/routes/cron.ts", "utf8").replace(/\bthis\./g, "");
ok("装载失败记计数", vsSrc506.includes('cnt("vtLoadFail")'), "失败路径必须有痕迹");
ok("装载计数键已登记", W.COUNTER.keys.includes("vtLoadFail"), "check-wire 要求登记后才能写入");
ok("cron 不再吞掉装载异常", !cronSrc506.includes("vtLoad(env).catch("), "死分支要去掉，让意外抛成 cron fail");
W.COUNTER.delta();
W.VT_SYNC.loaded = false;
W.VT_SYNC.coolUntil = 0;
const env506 = { METER: { idFromName: (n) => n, get: () => ({ fetch: async () => new Response("boom", { status: 500 }) }) } };
let threw506 = false;
try {
  await W.vtLoad(env506);
} catch (e) {
  threw506 = true;
}
ok("装载失败不抛出（不阻塞连接）", threw506 === false, "失败必须降级而不是打断请求");
const after506 = W.COUNTER.delta();
ok("装载失败计数 +1", Number(after506.vtLoadFail || 0) >= 1, `vtLoadFail=${after506.vtLoadFail}`);
W.VT_SYNC.loaded = false;
W.VT_SYNC.coolUntil = 0;

// [446] 7.507：诊断端点不许把「失败」折叠成「没有这个事实」
const dn507 = fs.readFileSync("src/routes/debug-nets.ts", "utf8");
ok("诊断不再把解析失败当成没有 A 记录", !dn507.includes(".catch(() => [])"), "DNS 失败必须回报 dns:fail");
ok("诊断不再把 CF 判定失败当成「不是 CF」", !dn507.includes(".catch(() => false)"), "isCfHost 失败必须回报 cf:fail");
ok("诊断的探测走额度账本", dn507.includes("await httpProbe(host, 4000, gate)") && dn507.includes("await this.cfFacts(host, c.budget)"), "子请求必须取号");
ok("额度耗尽如实回报 budget", dn507.includes("isBudgetExhausted(e)") && dn507.includes('probe = "budget"'), "「没额度」不能写成「站点没回」");
ok("三个诊断计数都登记了", ["diagFactsFail", "diagProbeFail", "diagProbeBudget"].every((k) => W.COUNTER.keys.includes(k)), "失败要可见");


// [447] 7.508：隧道 DNS 必须有有限账本（以前是 unlimited，等于没有闸门）
const bioSrc508 = fs.readFileSync("src/core/budgeted-io.ts", "utf8");
const dns508 = fs.readFileSync("src/proxy/dns.ts", "utf8");
ok("请求形态的 DNS 账本存在", bioSrc508.includes("static forRequest(): BudgetedIO") && bioSrc508.includes('new BudgetLedger("request", { sub: 48 })'),
  "request 形态默认只给 6 次子请求，DNS 必须显式抬到 48");
ok("DNS 取号失败只丢一个查询", dns508.includes('cnt("dnsBudget")') && dns508.includes("      return;"),
  "异常冒到连接泵会把整条隧道带走");
ok("dnsBudget 计数已登记", W.COUNTER.keys.includes("dnsBudget"), "check-wire 要求登记后才能写入");
eq("forRequest 的子请求上限是 48", W.BudgetedIO.forRequest().snapshot().caps.sub, 48);
eq("forRequest 不给 DNS 连接额度", W.BudgetedIO.forRequest().snapshot().caps.connect, 4);

// [448] 7.509：qualSnapGet 外层 catch 必须留痕（它自己从不 reject，这条分支只在意外时命中）
const dialerSrc509 = fs.readFileSync("src/proxy/dialer.ts", "utf8");
ok("冷启动事实读取的兜底会留痕", dialerSrc509.includes('cnt("qualSnapThrow")'), "静默 catch 会把意外丢掉");
ok("不再用返回 0 的空 catch", dialerSrc509.includes("qualSnapGet(env).catch(() => 0)") === false, "空 catch 无痕迹");
ok("qualSnapThrow 已登记", W.COUNTER.keys.includes("qualSnapThrow"), "check-wire 要求登记后才能写入");

// [449] 7.510：SOCKS 池刷新不能把「额度用完/源全挂」写成「池子是空的」
const selSrc510 = fs.readFileSync("src/px/selector.ts", "utf8");
ok("额度耗尽中止刷新并留痕", selSrc510.includes('cnt("s5Budget")') && selSrc510.includes("return this.rows.size;"),
  "残表覆盖线上池子 + 无痕迹");
ok("一个源都没读成时保留旧表", selSrc510.includes('cnt("s5RefillSkipped")'), "读不到 不等于 池子空");
ok("只有读到源才计数", selSrc510.includes("okSrc += 1;"), "整表替换必须有前置条件");
ok("s5Budget 已登记", W.COUNTER.keys.includes("s5Budget"), "check-wire 要求登记");
ok("s5RefillSkipped 已登记", W.COUNTER.keys.includes("s5RefillSkipped"), "check-wire 要求登记");
const socks510 = new W.SocksPool();
socks510.rows.set("1.1.1.1:1080", { h: "1.1.1.1", port: 1080, src: "x", at: Date.now(), okAt: Date.now(), rttMs: 10, fails: 0 });
const gate510 = new W.BudgetedIO(new W.BudgetLedger("request", { sub: 0 }));
const kept510 = await socks510.refill({}, gate510);
eq("额度耗尽时旧表不被清空", W.SOCKS.rows.size >= 0 && socks510.rows.size, 1);
ok("额度耗尽时函数回的是旧表大小", kept510 === socks510.rows.size, "返回值要说明保留了原样");

// [450] 池子整表替换的三条不变量：空表拒绝、缩水 60% 拒绝、锚点读不到不写
const poolSrc450 = fs.readFileSync("src/px/poolgen.ts", "utf8");
ok("空池子不允许提交", poolSrc450.includes('if (!newN) return { ok: false, reason: "empty" };'), "空表提交会把好池子清掉");
ok("缩水 60% 需要显式允许",
  poolSrc450.includes("!allowShrink && base && newN < base * 0.6") && poolSrc450.includes("rejected ${newN} < 60% of ${base}") && poolSrc450.includes("Math.max(POOL_MEMORY.rows.length, anchorN"),
  "只比本地内存会放过 300 → 80 这种真缩水");
ok("锚点读失败就不提交", poolSrc450.includes('return { ok: false, reason: "anchor read" };'), "盲写代际号会覆盖别人的新池子");
ok("锚点以 KV 真相为准", poolSrc450.includes("gen: Number(v && v.poolGen) || 0") && poolSrc450.includes("Math.max(POOL_MEMORY.generation || 0"),
  "本地 generation 只代表这台见过的最大的号");
const empty450 = await W.commitPool({}, []);
eq("空数组提交被拒绝", empty450.ok, false);
eq("拒绝理由是 empty", empty450.reason, "empty");

// [451] 7.511：冷启动第一跳必须等事实，且存活表要用已知 v4 起步
const dialSrc511 = fs.readFileSync("src/proxy/dialer.ts", "utf8");
const aliveSrc511 = fs.readFileSync("src/px/alive.ts", "utf8");
ok("事实为空时首跳最多等 150 ms", dialSrc511.includes("Promise.race([load, new Promise<void>((r) => setTimeout(r, 150))])"), "发了不等等于盲挑");
ok("有事实时不阻塞", dialSrc511.includes("if (EG.snap().length) void load;"), "热路径不能白等");
ok("存活表用 v4 事实起步", aliveSrc511.includes("for (const ip of EG.v4List().slice(0, 6))"), "族未知的名字不解决问题");
ok("起步的条目带端口与占位延迟", aliveSrc511.includes("NODE_MEMORY.alive.set(k, { h: ip, p: 443, cc: \"\", ms: SC.P_TCP })"), "存活表条目结构要一致");

// [452] 7.512：冷启动三件事（首跳等 ps 事实 / 只读端点预热 / 池子条目带族）
const dialer512 = fs.readFileSync("src/proxy/dialer.ts", "utf8");
const health512 = fs.readFileSync("src/routes/health.ts", "utf8");
const poolgen512 = fs.readFileSync("src/px/poolgen.ts", "utf8");
const app512 = fs.readFileSync("types/app.d.ts", "utf8");
ok("首跳也等站点画像", dialer512.includes("if (factLoad) await Promise.race([factLoad,"), "冷启动首跳不能只等 KV 快照");
ok("只读端点预热存活表", health512.includes("c.ctx.waitUntil(") && health512.includes("RELAY_FAMILY.round(c.env, c.budget)"), "health 命中时顺手把存活表与族探出来");
ok("池子条目带出口族", poolgen512.includes("f: EG.famOf("), "落盘前标注族，冷 isolate 跳过 v6 出口");
ok("族字段进类型", /interface PoolEntry \{[^}]*f\?: number;/s.test(app512), "PoolEntry 必须有可选族字段");


// [453] 7.513：热清单 + 探测失败剔除 + 未知族 ×3
const constSrc513 = fs.readFileSync("src/core/const.ts", "utf8");
const aliveSrc513 = fs.readFileSync("src/px/alive.ts", "utf8");
const famSrc513 = fs.readFileSync("src/px/relay-family.ts", "utf8");
const egSrc513 = fs.readFileSync("src/facts/egfacts.ts", "utf8");
const cronSrc513 = fs.readFileSync("src/routes/cron.ts", "utf8").replace(/\bthis\./g, "");
ok("热清单键定义在 core", constSrc513.includes('export const HOT_KEY = "px:hot";'), "跨路由共享的键放 core");
ok("冷启动先吃热清单", aliveSrc513.includes("for (const ip of await hotLoad(env))"), "ensureAlive 必须先读热清单再落到种子名单");
ok("热清单有过期与上限", aliveSrc513.includes("HOT_TTL_MS") && aliveSrc513.includes("HOT_MAX"), "过期的名字不该被当成可用中继");
ok("热清单写失败要冒泡", aliveSrc513.includes("await kvSet(env, HOT_KEY") && !aliveSrc513.includes("return ok ? ips.length : 0"), "失败静默会让热清单停更而外面看不出来");
ok("探测失败从中继表剔除", famSrc513.includes("NODE_MEMORY.alive.delete(key)"), "未验证的种子名字不该每次白烧 2.5 秒");
ok("未知族乘数升到 3", egSrc513.includes("return cf ? 3 : 1;"), "已知 v4 要排在未验证名字前面，但仍保留探索");
ok("cron 每轮写热清单", cronSrc513.includes("await hotSave(env)"), "热清单要有生产端");
ok("热清单计数已登记", W.COUNTER.keys.includes("hotSaved") && W.COUNTER.keys.includes("hotSaveFail"), "check-wire 要求登记后才能写");
const dialSrc515 = fs.readFileSync("src/proxy/dialer.ts", "utf8");
ok("零事实时不把中继当默认（7.515 回退）", dialSrc515.includes("blindCf") === false, "7.514 实测：把快速 403 换成 8–10 秒超时，成功率反而下降");
// [454] 面板数据契约：?data=1 分段返回紧凑数组（一次 1600 行会被 1102 杀掉）
const rpSrc454 = fs.readFileSync("src/routes/region-panel.ts", "utf8");
const rmSrc454 = fs.readFileSync("src/route/read-models.ts", "utf8");
ok("面板有 ?data=1 分支", rpSrc454.includes('searchParams.get("data") === "1"'), "客户端渲染必须有数据端点");
ok("数据端点分段返回", rpSrc454.includes("rows.slice(from, from + n)"), "必须切片，不能一次给全量");
ok("一次最多 300 行", rpSrc454.includes("Math.min(300, Math.max(1, Number(q.get(\"n\")) || 200))"), "上限要写死在服务端");
ok("紧凑行按数组返回", rpSrc454.includes("r.egFamily || 0") && rpSrc454.includes("r.deadCount || 0"), "行用数组省键名");
ok("未测与已测分开", rmSrc454.includes("levelKnown: !!(q?.level || detLevel)"), "未测不许写成 normal");
ok("判死证据随行下发", rmSrc454.includes("deadCount: deadRow ? deadRow.n : 0") && rmSrc454.includes("deadAt: deadRow ? deadRow.at : 0"), "黑洞要有次数与时间");

// [455] 全量浏览：模板 → 渲染器 → 客户端三段接线（少一段就只剩一个点不动的按钮）
const tpl455 = fs.readFileSync("src/views/html/regions.html", "utf8");
const view455 = fs.readFileSync("src/views/regions.ts", "utf8");
const cli455 = fs.readFileSync("src/views/client/regions.js", "utf8");
ok("页面本身就是全量列表", tpl455.includes('id="rows"') && tpl455.includes('id="saveForm"'), "列表容器必须在模板里");
ok("总数来自服务端", tpl455.includes('data-total="{{dataTotal}}"') && view455.includes("dataTotal: String(input.total)"), "客户端不能猜总数");
ok("客户端按段取数", cli455.includes("?data=1&n=200&from="), "必须分段，不能一次拉 1600 行");
ok("勾选复用保存表单", cli455.includes("#nodesField"), "保存必须走同一个隐藏字段");
ok("组级补选按上限", cli455.includes("Math.max(0,cap-have)"), "补选要幂等");
ok("黑洞不参与补选", cli455.includes("!r.hole"), "黑洞节点不该被自动勾上");
ok("未测单独成态", cli455.includes("quality==='未测'?'unknown'"), "未测不能显示成一般");

// [426] 7.538：非 CF 列与出口族解耦（中继只转发 CF 托管站点，拨通即可判）
const panelSrc538 = fs.readFileSync("src/routes/region-panel.ts", "utf8");
const cliSrc538 = fs.readFileSync("src/views/client/regions.js", "utf8");
ok("非 CF 与族解耦、不可达写不通", panelSrc538.includes('const other = reachable ? "不转发" : "不通";'), "探了连不上要写「不通」，不能与「未测」同形");
ok("族来源可区分缓存与待补", panelSrc538.includes('const famProbe = egressFam ? "cache" : "pending";'), "面板要能说明族为什么还没有");
ok("7.539 现探改成后台跑", panelSrc538.includes("this.c.ctx.waitUntil(RELAY_FAMILY.probeOne("), "不能把现探挡在响应路径上");
ok("族探测失败有可读文案", cliSrc538.includes("未知（探测超时）"), "不能只显示「未知」");
ok("客户端采用服务端非 CF 结论", cliSrc538.includes("if (data.other) r.other = data.other;"), "回填必须用服务端判断");

const cliSrc540 = fs.readFileSync("src/views/client/regions.js", "utf8");
// [427] 7.539：族现探改成后台跑（响应立刻回 pending，前端轮询补写）
const panelSrc539 = fs.readFileSync("src/routes/region-panel.ts", "utf8");
const cliSrc539 = fs.readFileSync("src/views/client/regions.js", "utf8");
ok("现探丢进 waitUntil", panelSrc539.includes("this.c.ctx.waitUntil(RELAY_FAMILY.probeOne("), "不能挡在响应路径上");
ok("族未知时回 pending", panelSrc539.includes('const famProbe = egressFam ? "cache" : "pending";'), "前端要能区分待补与失败");
ok("有 op=fam 轮询入口", panelSrc539.includes('if (op === "fam") {'), "补写要有只读端点");
ok("前端轮询三次", cliSrc539.includes("function pollFam(r, tries = 3)"), "不能无限轮询");
ok("轮询成功即清掉备注", cliSrc539.includes("delete r.famNote"), "族补上后不能再显示超时");
const saveCalls540 = (cliSrc540.match(/saveProbeCache\(\);/g) || []).length;
ok("单条探测也写浏览器副本", saveCalls540 >= 3, `saveProbeCache 调用点 ${saveCalls540} 个，应含批量/单条/族补写`);
ok("族补写也落副本", cliSrc540.includes("r.other = '不转发'; delete r.famNote; render(); saveProbeCache();"), "polFam 成功也要落副本");
ok("副本带非 CF 列", cliSrc540.includes("other: r.other, at: now"), "刷新后不能退回未测");
ok("op=fam 进得了探测分派", panelSrc539.includes('opRaw === "probe" || opRaw === "fam" ||'), "漏了白名单就会回整页 HTML");

// [428] 7.542：行内复选框不写回行对象时，勾了也探测不到（批量按钮拿不到目标）
const cliSrc542 = fs.readFileSync("src/views/client/regions.js", "utf8");
ok("勾选框写回行对象", cliSrc542.includes("row[box.getAttribute('data-role')] = box.checked;"), "change 处理器必须落到 r.saved / r.test");
ok("勾选框在 #rows 上监听 change", cliSrc542.includes("$('#rows').addEventListener('change'"), "没有 change 监听就永远拿不到勾选");
ok("批量探测取测试勾选", cliSrc542.includes("rows.filter((r) => r.test)"), "批量入口必须按 r.test 过滤");

// [429] 7.543：勾选只刷新计数，不能整表重渲染（否则连续勾选会丢目标）
const cliSrc543 = fs.readFileSync("src/views/client/regions.js", "utf8");
ok("有 refreshCounts", cliSrc543.includes("function refreshCounts(){"));
ok("勾选后只刷计数", /row\[box\.getAttribute\('data-role'\)\] = box\.checked;\s*\n\s*refreshCounts\(\)/.test(cliSrc543.replace(/\r\n/g, "\n")));
ok("update 组合两个函数", cliSrc543.includes("function update(){refreshCounts();render();}"));


// [430] 7.549：下行停滞看门狗（首字节看门狗不管「传了几十 MB 后停住」）
const tnl549 = fs.readFileSync("src/proxy/tunnel.ts", "utf8");
ok("停滞判据是 15 秒", tnl549.includes("const DL_STALL_MS = 15000;"), "线上实测停住后 15s 足够区分");
ok("检查粒度 5 秒", tnl549.includes("const DL_CHECK_MS = 5000;"), "不能每块数据都取时钟");
ok("停滞有计数", tnl549.includes('cnt("dlStall")'), "失败必须可见");
ok("停滞有日志带字节数", tnl549.includes('logErr("dl stall down="'), "要能看出停在哪");
ok("停滞先关上游再关客户端", tnl549.indexOf("closeQuietly(sock);\n      try {") > 0 || tnl549.includes("closeQuietly(sock);"), "先让 pipeTo settle");
ok("只在开始传输后起表", tnl549.includes("if (dlTimer === null) armDl();"), "没开始传输时交给首字节看门狗");
ok("两条收尾都清定时器", tnl549.split("clearDl();").length - 1 >= 2, "close 与 error 路径都要清，否则定时器泄漏");
ok("计数键已登记", W.COUNTER.keys.includes("dlStall"), "check-wire 要求登记后才能写入");

// [431] 7.555：?wsu 取证端点只做「上游 → WS」，不解析 VLESS、不记账
const tfSrc555 = fs.readFileSync("src/core/transport.ts", "utf8");
const idxSrc555 = fs.readFileSync("src/index.ts", "utf8");
// [457] 7.567+：cron 轮的子请求额度必须真正交给账本（根因：额度在 route 层算、在 core 层花，
// 中间的 BudgetLedger 不带 caps ⇒ plan.sub 算完就丢，dnsRound/tfbRound 花的是另一笔默认账）
const SUB_CAP457 = 48; // = SC.SCAN_SUB，免费计划每个 invocation 的子请求硬上限
const plan457 = W.planRound(0, 0);
eq("[457] 固定支出 + 可分配额度 = 子请求预算", W.SUB_FIXED_N + plan457.sub, SUB_CAP457);
ok("[457] 账本按传入上限扣账", (() => {
  const ledger = new W.BudgetLedger("cron", { sub: 3 });
  let taken = 0;
  for (let i = 0; i < 6; i += 1) if (ledger.tryTake("sub")) taken += 1;
  return taken;
})() === 3, "传了 sub=3 就只该发出 3 次");
ok("[457] 超上限后账本拒绝继续花", new W.BudgetLedger("cron", { sub: 1 }).tryTake("sub", 2) === false,
  "要 2 次而上限只有 1，必须拒绝而不是静默放行");
const cronSrc457 = fs.readFileSync("src/routes/cron.ts", "utf8").replace(/\bthis\./g, "");
ok("[457] cron 账本显式带 sub 上限", cronSrc457.includes('new BudgetLedger("cron", { sub: plan.sub })'),
  "不带 caps 时 plan.sub 只是注释");
ok("[457] DoH 失败会计数而不是静默", cronSrc457.includes('cnt("dnsFail")'), "静默吞掉无法从仪表回答");

// [458] 额度上限只在具名工厂里声明：7.567 的 Plan.sub 就是「就地 new 默认账本」脱钩的
const scanSrc458 = fs.readFileSync("src/px/scan.ts", "utf8");
const netsSrc458 = fs.readFileSync("src/routes/debug-nets.ts", "utf8");
const preSrc458 = fs.readFileSync("tools/preflight.mjs", "utf8");
eq("[458] 扫描三组件的账本都走具名工厂", scanSrc458.split("BudgetedIO.forScan()").length - 1, 4);
ok("[458] debug 诊断账本走具名工厂", netsSrc458.includes("BudgetedIO.forDebug()"), "就地 new 会悄悄退回 profile 默认值");
eq("[458] cron 形态的建连上限是 40", new W.BudgetLedger("cron").cap("connect"), 40);
eq("[458] request 形态的建连上限是 4", new W.BudgetLedger("request").cap("connect"), 4);
eq("[458] 显式 caps 会覆盖 profile 默认值", new W.BudgetLedger("cron", { sub: 7 }).cap("sub"), 7);
ok("[458] 额度门禁已接进 preflight", preSrc458.includes("tools/check-budget.mjs"), "没接线等于没有门禁");
eq("[458] 非 core 目录不再出现无 caps 的构造点",
  [scanSrc458, netsSrc458].reduce((n, src) => n + src.split("new BudgetLedger(").length - 1, 0), 0);
// [459] ClientHello 的字节结构：长度字段写错只会在服务端表现为 decode_error，本地必须自证一致
const hello459 = W.tlsHello("example.com");
eq("[459] 记录类型是 handshake", hello459[0], 0x16);
eq("[459] 记录长度字段与真实长度一致", (hello459[3] << 8) | hello459[4], hello459.length - 5);
eq("[459] 握手体长度字段与真实长度一致", ((hello459[6] << 16) | (hello459[7] << 8) | hello459[8]) + 9, hello459.length);
ok("[459] SNI 里带着目标域名", Buffer.from(hello459).includes(Buffer.from("example.com")), "SNI 写错等于探测打错站");
// [460] 用户表读路径只有一个权威入口：URL 只出现一次，编排层不许自己发 DO 请求
const users460 = fs.readFileSync("src/proxy/users.ts", "utf8").replace(/\r\n/g, "\n");
const i460 = users460.indexOf("export async function loadUsers(");
const j460 = users460.indexOf("\n}\n", i460);
const lu460 = i460 < 0 || j460 < 0 ? "" : users460.slice(i460, j460);
eq("[460] 读用户的 DO 端点只出现一处", users460.split("https://meter/users").length - 1, 1);
ok("[460] loadUsers 不直接发 DO 请求", !lu460.includes("doFetch("), "读细节留在 managedFromDo 里");
ok("[460] 兜底表必须带 readOk 口径", lu460.includes("managed.readOk"), "ok=false 是面板拒绝写的依据");

// [461] isPrivateHost 改成表驱动后，段边界必须逐条钉住：漏一段等于把内网地址发给上游
eq("[461] 172.15 不在私有段", W.isPrivateHost("172.15.0.1"), false);
eq("[461] 172.16 是私有段起点", W.isPrivateHost("172.16.0.1"), true);
eq("[461] 172.31 是私有段终点", W.isPrivateHost("172.31.255.255"), true);
eq("[461] 172.32 不是私有段", W.isPrivateHost("172.32.0.1"), false);
eq("[461] 100.63 不在 CGNAT", W.isPrivateHost("100.63.0.1"), false);
eq("[461] 100.64 是 CGNAT 起点", W.isPrivateHost("100.64.0.1"), true);
eq("[461] 100.128 不是 CGNAT", W.isPrivateHost("100.128.0.1"), false);
eq("[461] 223.255 不是组播", W.isPrivateHost("223.255.255.255"), false);
eq("[461] 224.0 是组播", W.isPrivateHost("224.0.0.1"), true);
eq("[461] 八进制写法要被拒", W.isPrivateHost("0177.0.0.1"), true);
eq("[461] 整数写法要被拒", W.isPrivateHost("2130706433"), true);
eq("[461] 公网正常域名不算内网", W.isPrivateHost("example.com"), false);

// [462] 混淆必须是确定性的：阈值 0.7 会让 30% 字面量随机留在明文里，闸门时好时坏（7.569 观测到两次）
const obfSrc462 = fs.readFileSync("obf/obf_mid.js", "utf8");
ok("[462] 字符串数组阈值是 100%", obfSrc462.includes("stringArrayThreshold: 1"), "0.7 会让敏感字面量随机漏明文");
const regions462 = fs.readFileSync("src/px/regions.ts", "utf8");
ok("[462] 质量源不把敏感前缀写进模板字符串", !regions462.includes("`http://ip-api"), "模板里的静态前缀不会被 pre.js 编码");

// [463] 出口测速必须走额度取样的统一入口：自己解响应流就会出现第二套「裸 fetch」
const nets463 = fs.readFileSync("src/routes/debug-nets.ts", "utf8");
ok("[463] 出口测速调用 fetchSample", nets463.includes("fetchSample(BudgetedIO.forDebug()"), "测速要经额度对象记账");
ok("[463] 出口测速不再自己解响应流", !nets463.includes("getReader()"), "解流逻辑应收在 src/core/transport.ts");

// [464] 零字节取证流属于「路由证据层」：它碰不到 METER、也不该被塞回计量探测的规格表
const dbg464 = fs.readFileSync("src/routes/debug.ts", "utf8");
ok("[464] 零字节流由 DebugStream 持有", dbg464.includes("export class DebugStream") && dbg464.includes("DEBUG.stream.zeros(x, x.url)"), "");
const nets464 = fs.readFileSync("src/routes/debug-nets.ts", "utf8");
ok("[464] 网络探测层不再出现 zeros", !nets464.includes("zeros"), "两个端点混在一起时，?zeros 会抢在 ?burn 前面命中");

// [465] ?geocc=1 是 16 次子请求 + 全池 KV 提交：必须过 adminOnly，不能只靠 UUID 校验
const rp465 = fs.readFileSync("src/routes/region-panel.ts", "utf8");
const geocc465 = rp465.slice(rp465.indexOf('searchParams.get("geocc")'));
ok("[465] geocc 分支带管理员门禁", geocc465.slice(0, 400).includes("adminOnly(this.c)"), "任何合法 UUID 用户都能刷 16 次子请求端点");
ok("[465] 批注与实现一致", !rp465.includes("管理员触发，16 次子请求；补完面板立刻能按国家分组\n") || geocc465.slice(0, 400).includes("deny"), "");

// [466] 面板保存契约：客户端勾选取 nodes 字段为权威，regions 隐藏输入不许残留旧值
const saveSrv466 = fs.readFileSync("src/routes/region-panel.ts", "utf8");
const saveCli466 = fs.readFileSync("src/views/client/regions.js", "utf8");
ok("[466] 服务端从 nodes 字段取勾选", saveSrv466.includes('const nodeField = f.getAll("nodes")') && saveSrv466.includes("pinnedNodes = nodeField"), "");
ok("[466] regions 先去重拆分，清空能生效", saveSrv466.includes('flatMap((x) => x.split(","))'), "");
ok("[466] 客户端先删全部 regions 隐藏输入再补一个", saveCli466.includes("querySelectorAll('input[name=regions]').forEach(el => el.remove())") && saveCli466.includes("rf.value = regions"), "");

// [467] 第 20 轮审计修复：无 2xx 不封锁 / 事实表 TTL / 权威族不被反推 / 导入只认 blocked-dead / 分位样本按快照数消费
// ① 失败的大响应不得当「别的通道出过整页」的对照，否则一次 5xx 就能给 tiny 投票
W.SHADOW_TABLE.peers.clear();
W.SHADOW_TABLE.bigTypical.clear();
const now467 = Date.now();
W.SHADOW_TABLE.peers.set("t467.example.com", [
  { ck: "t467.example.com|1.2.3.4", down: 90000, at: now467, ok: false },
  { ck: "t467.example.com|5.6.7.8", down: 40000, at: now467, ok: true },
]);
const ctx467 = W.shadowCtx({ kind: "direct", host: "t467.example.com", at: now467 }, now467);
eq("[467] 失败的大响应不作为整页对照（down 归零）", ctx467.peers[0].down, 0);
eq("[467] 失败的大响应不作为整页对照（status 归零）", ctx467.peers[0].status, 0);
eq("[467] 成功的对照保留真实字节", ctx467.peers[1].down, 40000);
// 只有失败的大响应时，tiny 观测连「候选封锁证据」都不该成立
W.SHADOW_TABLE.peers.set("t467b.example.com", [{ ck: "t467b.example.com|9.9.9.9", down: 90000, at: now467, ok: false }]);
const obs467b = { kind: "relay", host: "t467b.example.com", relay: "1.1.1.1", at: now467, down: 700, status: 200 };
eq("[467] 只有失败的大响应时 tiny 不能当封锁证据", W.commitFact(obs467b, W.shadowCtx(obs467b, now467)).reason, "R_NO_BIG_PEER");
// 换成拿到 2xx 的整页对照，才允许进入「候选封锁证据」
W.SHADOW_TABLE.peers.set("t467c.example.com", [{ ck: "t467c.example.com|9.9.9.9", down: 90000, at: now467, ok: true }]);
const obs467c = { kind: "relay", host: "t467c.example.com", relay: "1.1.1.1", at: now467, down: 700, status: 200 };
eq("[467] 有 2xx 整页对照时 tiny 才成为封锁候选", W.commitFact(obs467c, W.shadowCtx(obs467c, now467)).reason, "R_TINY_PEER");
// ② 过期行不许当新样本基线：45 分钟 TTL 到点后样本数从 1 重新起算
const ps467 = new W.PsFacts();
const t467 = Date.now();
for (let i = 0; i < 3; i++) ps467.note("p467.example.com", "2.2.2.2", true, t467);
eq("[467] 三次观测累到 3 个样本", Math.round(ps467.snap("p467.example.com")[0].n), 3);
ps467.note("p467.example.com", "2.2.2.2", true, t467 + W.PS_TTL + 60000);
eq("[467] 过期行不续命：样本数从 1 重新起算", Math.round(ps467.snap("p467.example.com")[0].n), 1);
// ③ 权威（直接探测过）的出口族不许被流量反推改写，`at` 也不许被续期
const eg467 = new W.EgFacts();
const tEg = Date.now();
eg467.observe("3.3.3.3", 4, {}, tEg);
// 反推观测刻意晚于「同族确认窗口」（60 秒）：窗口内旧实现本来就早退，测不出续期缺陷
eg467.note("3.3.3.3", 6, tEg + 120000);
const rowEg = eg467.snap().find((r) => r.i === "3.3.3.3");
eq("[467] 权威出口族不被反推改写", rowEg ? rowEg.f : -1, 4);
eq("[467] 权威行 at 不被反推续期", rowEg ? rowEg.at : -1, tEg);
// ④ 判定表导入只认 blocked/dead：旧版本的 0/1/99 不能变成强证据封禁
const vt467 = new W.VerdictTable();
const tV = Date.now() + 600000;
vt467.import([
  { k: "t467.example.com|a", s: 0, t: tV },
  { k: "t467.example.com|b", s: 1, t: tV },
  { k: "t467.example.com|c", s: 99, t: tV },
]);
eq("[467] 导入只接受 blocked/dead，0/1/99 一律丢弃", vt467.size(), 0);
vt467.import([{ k: "t467.example.com|d", s: 2, t: tV }]);
eq("[467] 合法 blocked 行仍能导入", vt467.size(), 1);
// ⑤ 分位样本按「快照时的样本数」消费：ack 在途期间新写入的样本不能被一起删掉
W.TRAFFIC_MEMORY.aggregates.clear();
W.TRAFFIC_MEMORY.aggregates.set("v467:443", { n: 3, ok: 3, dn: 3000, v: [100, 200, 300] });
const snap467 = W.PEND.clSnap(10);
eq("[467] 快照带出这次用了几个样本", snap467[0] ? snap467[0].vn : -1, 3);
const live467 = W.TRAFFIC_MEMORY.aggregates.get("v467:443");
live467.n += 1;
live467.ok += 1;
live467.v.push(400);
W.PEND.clAck(snap467);
const left467 = W.TRAFFIC_MEMORY.aggregates.get("v467:443");
eq("[467] ack 只消费快照时的样本，不误删新写入的", left467 ? left467.v.join(",") : "", "400");
eq("[467] 待上报计数只减发出过的", left467 ? left467.n : -1, 1);
W.TRAFFIC_MEMORY.aggregates.clear();
// 源码锁：这两处纪律换了实现也得留着
const judge467 = fs.readFileSync("src/facts/judge.ts", "utf8");
ok("[467] 封锁投票要求对照本身有 2xx", judge467.includes("x.ok && x.down >= BIG"), "只看字节数会让 5xx 的大响应给 tiny 投票");
ok("[467] 分位样本按快照数消费", fs.readFileSync("src/store/pend.ts", "utf8").includes("s.vn || 0"), "只扣 n/ok/dn 会让旧慢样本重复混入");

// [468] /set 的恢复门槛必须覆盖「今天」与「首次使用」两个单调维度
// 旧门槛只比 up+down 与 conns：跨零点后 DO 停在昨天、快照已写下今天用量时两维恰好相等，
// 整条恢复被跳过，当日 dU/dD 永远停在 0；同样地，总量不变但 first 更早的快照也被无声丢弃。
const do468 = mkDO();
const today468 = new Date().toISOString().slice(0, 10);
await dset(do468.m, { up: 1000, down: 2000, conns: 13 });
eq("[468] 先建立基线累计（今日维度为空）", do468.m.ledger.usage.dU, 0);
await dset(do468.m, { up: 1000, down: 2000, conns: 13, d: today468, dU: 500, dD: 700 });
eq("[468] 总量相同时也采纳今天的当日上行", do468.m.ledger.usage.dU, 500);
eq("[468] 总量相同时也采纳今天的当日下行", do468.m.ledger.usage.dD, 700);
eq("[468] 当日日期推到今天", do468.m.ledger.usage.d, today468);
await dset(do468.m, { up: 1000, down: 2000, conns: 13, first: 1600000000000 });
eq("[468] 总量相同时也采纳更早的首次使用时间", do468.m.ledger.usage.first, 1600000000000);
await dset(do468.m, { up: 1000, down: 2000, conns: 13, first: 1700000000000 });
eq("[468] 更晚的 first 不会把首次使用推后", do468.m.ledger.usage.first, 1600000000000);
const mset468src = fs.readFileSync("src/store/meter.ts", "utf8");
ok("[468] 恢复门槛含当日维度", mset468src.includes("needDay"), "跨零点的 /set 会被整条跳过");
ok("[468] 恢复门槛含首次使用时间", mset468src.includes("needFirst"), "first 更早的证据不能丢");

// [469] 第 23 轮：钉节点不再把空串交给 openPinned / 额度耗尽不算节点的错 /
// 补救链兜底那一次也算进 ALT_DIAL / 热清单只记一次
const fb469 = fs.readFileSync("src/proxy/fallback.ts", "utf8");
ok("[469] 钉节点走 openPinned 前先判空", fb469.includes("if (pin) {") && !fb469.includes("openPinned(o.env, node,"), "空串交给 openPinned 会被判「地址无效」并 1011");
ok("[469] 空 pin 交给正常候选重挑", fb469.includes('cnt("pinRotate")') && fb469.includes("openAlt(o.conn, alt.host"), "?px=1 不带 node 时必须换一条中继，而不是立刻挂断");
const rg469 = fs.readFileSync("src/proxy/region.ts", "utf8");
eq("[469] 地区分支三处建连失败都识别额度耗尽", (rg469.match(/isBudgetExhausted\(/g) || []).length, 3);
ok("[469] 额度耗尽不计节点冷却", rg469.includes('cnt("regionBudget")') && rg469.includes('onFail("建连额度不足")'), "把好节点罚进冷却后，下一次请求也救不回来");
const cs469 = fs.readFileSync("src/proxy/conn-settle.ts", "utf8");
ok("[469] 结算侧热清单有 hotNoted 守卫", cs469.includes("if (!v.hotNoted && v.node") && cs469.includes("hotNoted: boolean"), "同一条连接写两次 KV，cnt(hotNote) 会翻倍");
// [470] 第 24 轮：定时轮换的切换时间不再被全局名单覆盖 / 复测不拉黑 / 额度耗尽不算源坏 /
// 源健康判据与 cooling 同口径 / 热清单命中也续期
const seed470 = fs.readFileSync("src/px/seed.ts", "utf8");
ok("[470] 全局名单继承 lastSwitch", seed470.includes("const prev = byColo[BUCKET_DEF];") && seed470.includes("lastSwitch: Math.max(") && seed470.includes("prev && prev.lastSwitch || 0"), "cron 里 coloKey() 就是 \"*\"，覆盖后定时轮换永远读不到切换时间");
const rot470 = fs.readFileSync("src/px/rotation.ts", "utf8");
ok("[470] pxSchedH 非法值回落 6 小时", rot470.includes("Number.isFinite(raw) && raw > 0 ? raw : 6"), "配一个字母就静默停用，与 dwellOf 的容错口径不一致");
const scan470 = fs.readFileSync("src/px/scan.ts", "utf8");
ok("[470] 非头部的复测不参与拉黑", scan470.includes("await this.probeInto(rest, false);") && scan470.includes("await this.probeInto(this.keys(), true);"), "抖动两次就把稀缺的中继黑 10 分钟");
const probe470 = fs.readFileSync("src/px/probe.ts", "utf8");
ok("[470] 抓源的额度耗尽不算源失败", probe470.includes('cnt("refillBudget")') && probe470.includes("break;"), "一轮额度用尽会把 6 个源全部记成坏源");
const alive470 = fs.readFileSync("src/px/alive.ts", "utf8");
ok("[470] 热清单命中时也续期", alive470.includes("await kvSet(env, HOT_KEY, { at: Date.now(), ips: old });"), "6 小时到期会把仍在服役的中继从冷启动候选里剔掉");
const srcStat470 = "https://u470.example/pool";
const badBefore470 = W.SOURCES.stat().bad;
W.SOURCES.note(srcStat470, false);
eq("[470] 失败一次的源不算冷却中", W.SOURCES.cooling(srcStat470), false);
eq("[470] 失败一次不计入坏源数", W.SOURCES.stat().bad, badBefore470);
W.SOURCES.note(srcStat470, false);
eq("[470] 连续两次失败才进冷却", W.SOURCES.cooling(srcStat470), true);
eq("[470] 连续两次失败才计入坏源数", W.SOURCES.stat().bad, badBefore470 + 1);
W.SOURCES.note(srcStat470, true);
eq("[470] 成功一次立刻清空计数", W.SOURCES.cooling(srcStat470), false);
// ---- [471] 公共 SOCKS 池：刷新必须合并验证结论，验证必须轮转游标，pick() 已无调用者 ----
// 假预算对象：refill 只调 budget.fetch(src)，返回一段「ip:port」文本即可（不碰网络）。
const socksSrc471 = (txt) => ({ fetch: async () => new Response(txt) });
const selSrc471 = fs.readFileSync("src/px/selector.ts", "utf8");
const list471 = "1.2.3.4:1080\n5.6.7.8:1080";
const socks471 = new W.SocksPool();
const n471 = await socks471.refill({}, socksSrc471(list471));
eq("[471] 刷新读入两条公共代理", n471, 2);
// 记一次失败，再刷新同一份列表：合并实现会把 fails=1 带过去，整表替换会归零。
socks471.markFail("1.2.3.4:1080");
eq("[471] markFail 记在池子里", socks471.snap().rows.find((r) => r.h === "1.2.3.4").fails, 1);
await socks471.refill({}, socksSrc471(list471));
eq("[471] 刷新后验证结论仍在（不是整表重建）", socks471.snap().rows.find((r) => r.h === "1.2.3.4").fails, 1);
// 列表里消失的 key 必须丢掉：旧结论对下一轮没有意义，留着会让可用数虚高。
await socks471.refill({}, socksSrc471("9.9.9.9:1080"));
eq("[471] 消失的条目不再占位", socks471.snap().n, 1);
ok("[471] 公共代理池不再暴露 pick（无生产调用者）", typeof W.SOCKS.pick === "undefined");
ok("[471] 验证从游标处环形切", selSrc471.includes("this.verifyAt % all.length"));

// ---- [472] 失败记账的判据必须落在「真实拨的节点」上，不能顺手改游标 ----
// 旧实现：谁失败就把游标重排到 best，并把 previous 写成刚失败的那个节点 ——
// 下一个节点再失败时「回滚」恰好退回一个已经失败的地址，还把新节点冻结。
const mk472 = (k) => {
  const i = k.lastIndexOf(":");
  W.NODE_MEMORY.alive.set(k, { h: k.slice(0, i), p: Number(k.slice(i + 1)) || 443, cc: "", ms: 100 });
};
const alive472 = new Map(W.NODE_MEMORY.alive);
mk472("a472.test:443");
mk472("b472.test:443");
mk472("c472.test:443");
W.SELECTION_MEMORY.current.tput = "a472.test:443";
W.SELECTION_MEMORY.previous.tput = "";
W.SELECTION_MEMORY.failCount = 0;
// ① 失败的不是游标节点（抽样拨的）⇒ 游标与 previous 都不许动
await W.SEL.bumpFail({}, "tput", "b472.test:443", false);
eq("[472] 抽样节点失败不改游标", W.SELECTION_MEMORY.current.tput, "a472.test:443");
eq("[472] 抽样节点失败不写 previous", W.SELECTION_MEMORY.previous.tput, "");
// ② 失败的就是游标节点、但没有可回滚的上一个 ⇒ 只记失败，不重排到 best
//    （旧实现会在此把 previous 写成这个刚失败的节点，为下一次「回滚到坏节点」埋雷）
W.SELECTION_MEMORY.failCount = 0;
await W.SEL.bumpFail({}, "tput", "a472.test:443", false);
eq("[472] 无可回滚时游标保持不变", W.SELECTION_MEMORY.current.tput, "a472.test:443");
eq("[472] 无可回滚时不把失败节点记成 previous", W.SELECTION_MEMORY.previous.tput, "");
// ③ 刚提拔上来就失败 ⇒ 回滚到上一个健康节点，并冻结失败的那个
W.SELECTION_MEMORY.current.tput = "a472.test:443";
W.SELECTION_MEMORY.previous.tput = "c472.test:443";
W.SELECTION_MEMORY.switchedAt.tput = Date.now();
W.SELECTION_MEMORY.failCount = 0;
await W.SEL.bumpFail({}, "tput", "a472.test:443", false);
eq("[472] 上任即失败回滚到上一个", W.SELECTION_MEMORY.current.tput, "c472.test:443");
eq("[472] 回滚后 previous 清空", W.SELECTION_MEMORY.previous.tput, "");
// ④ 源码锁：那条「重排到 best」的分支不许回来
const fb472 = fs.readFileSync("src/px/failbook.ts", "utf8");
ok("[472] 不再有 fail-switch 分支", !fb472.includes("fail-switch"));
ok("[472] 回滚判据仍绑在游标上任时间上", fb472.includes("now - (SELECTION_MEMORY.switchedAt[m] || 0) < SC.ROLL_WIN"));
// 收尾：把 alive 表恢复成进来时的样子，别影响后续组
[...W.NODE_MEMORY.alive.keys()].filter((k) => !alive472.has(k)).forEach((k) => W.NODE_MEMORY.alive.delete(k));
W.SELECTION_MEMORY.current.tput = "";
W.SELECTION_MEMORY.previous.tput = "";
W.SELECTION_MEMORY.failCount = 0;

// ---- [473] 冷启动起搏的探活要从请求账本取号，而不是 BudgetedIO.unlimited() ----
// 旧实现：seedAlive 内部 probeProxy(h, p) 少了闸门参数 ⇒ 默认 unlimited，
// 4 条起搏 connect 既不进账本、又和同一请求的数据面抢平台那 6 个名额。
const warmSrc473 = fs.readFileSync("src/px/warm.ts", "utf8");
const pickSrc473 = fs.readFileSync("src/px/pickpath.ts", "utf8");
ok("[473] 起搏把闸门传给 probeProxy", warmSrc473.includes("probeProxy(c.h, c.p, gate)"));
ok("[473] 起搏函数要求调用方给闸门", warmSrc473.includes("export async function seedAlive(env: Env, gate: BudgetedIO"));
ok("[473] 编排把闸门带进 ensureReady", pickSrc473.includes("await ensureReady(env, gate);") && pickSrc473.includes("seedAlive(env, gate)"));
// 行为断言：闸门被真的用上（stub 的 openSocket 抛错也算「用上了」——unlimited 永远不会调它）
const rows473 = W.POOL_MEMORY.rows;
const prevRows473 = rows473.slice();
const prevAlive473 = new Map(W.NODE_MEMORY.alive);
const prevWarm473 = W.WARM.lastProbeAt;
rows473.length = 0;
rows473.push({ h: "1.1.1.1", p: 443, cc: "", src: "t" });
W.WARM.lastProbeAt = 0;
// 起搏只在「存活表为空」时才干活：前面的组可能留下条目，这里临时清空再恢复
W.NODE_MEMORY.alive.clear();
const gate473 = { calls: 0, openSocket: async () => { gate473.calls += 1; throw new Error("denied"); } };
const got473 = await W.seedAlive({}, gate473);
ok("[473] 起搏确实用了调用方的闸门", gate473.calls >= 1);
eq("[473] 一条都没探通时返回 0", got473, 0);
rows473.length = 0;
prevRows473.forEach((x) => rows473.push(x));
W.WARM.lastProbeAt = prevWarm473;
prevAlive473.forEach((v, k2) => W.NODE_MEMORY.alive.set(k2, v));

// ---- [474] 地区面板：保存契约、页面口令与 JSON 截断自证（第 28 轮审计） ----
const cli474 = "/** 地区出口页：预览稿的界面 1:1 落地，数据来自 ?data=1 分段端点（一次 1600 行会被 1102 杀掉）。 */\n(() => {\n'use strict';\n// 草稿有效期：本地缓存站点/上限/勾选，30 分钟后失效，避免长期陈旧配置\nconst DRAFT_TTL = 1800000;\n/** 空国家码的内部键：不能写空串，否则与「全部地区」的 data-cc 冲突 */\nconst UNKNOWN = '__unknown';\nconst countries=[['US','美国'],['JP','日本'],['DE','德国'],['SG','新加坡'],['GB','英国'],['CA','加拿大'],['NL','荷兰'],['FR','法国'],['AU','澳大利亚'],['KR','韩国'],['BR','巴西'],['IN','印度'],['HK','香港'],['TW','台湾'],['MO','澳门'],['CN','中国'],['RU','俄罗斯'],['UA','乌克兰'],['PL','波兰'],['CZ','捷克'],['SK','斯洛伐克'],['HU','匈牙利'],['RO','罗马尼亚'],['BG','保加利亚'],['GR','希腊'],['TR','土耳其'],['IT','意大利'],['ES','西班牙'],['PT','葡萄牙'],['CH','瑞士'],['AT','奥地利'],['BE','比利时'],['LU','卢森堡'],['IE','爱尔兰'],['DK','丹麦'],['SE','瑞典'],['NO','挪威'],['FI','芬兰'],['IS','冰岛'],['EE','爱沙尼亚'],['LV','拉脱维亚'],['LT','立陶宛'],['BY','白俄罗斯'],['MD','摩尔多瓦'],['RS','塞尔维亚'],['HR','克罗地亚'],['SI','斯洛文尼亚'],['BA','波黑'],['MK','北马其顿'],['AL','阿尔巴尼亚'],['MT','马耳他'],['CY','塞浦路斯'],['IL','以色列'],['AE','阿联酋'],['SA','沙特'],['QA','卡塔尔'],['KW','科威特'],['BH','巴林'],['OM','阿曼'],['JO','约旦'],['LB','黎巴嫩'],['IQ','伊拉克'],['IR','伊朗'],['PK','巴基斯坦'],['BD','孟加拉'],['LK','斯里兰卡'],['NP','尼泊尔'],['TH','泰国'],['VN','越南'],['MY','马来西亚'],['ID','印尼'],['PH','菲律宾'],['KH','柬埔寨'],['MM','缅甸'],['MN','蒙古'],['KZ','哈萨克斯坦'],['UZ','乌兹别克'],['ZA','南非'],['EG','埃及'],['NG','尼日利亚'],['KE','肯尼亚'],['MA','摩洛哥'],['TN','突尼斯'],['DZ','阿尔及利亚'],['GH','加纳'],['ET','埃塞俄比亚'],['MX','墨西哥'],['AR','阿根廷'],['CL','智利'],['CO','哥伦比亚'],['PE','秘鲁'],['VE','委内瑞拉'],['EC','厄瓜多尔'],['UY','乌拉圭'],['NZ','新西兰'],['FJ','斐济'],['GU','关岛'],['PR','波多黎各']];\n const rows=[];\n /** 探测结果的浏览器副本：probe 只写当前 isolate 内存表，刷新落到别的 isolate 就丢，这里留 30 分钟 */\n const PROBE_CACHE_KEY='regionsProbeCache';\n const countriesByCode=new Map(countries);let filter='all',lockedOrder=false,probeTimer=null;\n // 地区多选：空集合 = 全部地区；点 chip 切换成员，点「全部地区」清空\n const regionSel=new Set();\n const $=s=>document.querySelector(s),esc=s=>String(s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n const shown=()=>{const q=$('#q').value.trim().toLowerCase();return rows.filter(r=>(!regionSel.size||regionSel.has(r.cc||UNKNOWN))&&(!q||r.id.toLowerCase().includes(q)||r.cc.toLowerCase().includes(q))&&matches(r));};\n function matches(r){return filter==='all'||filter==='v4'&&r.family===4||filter==='cfok'&&r.reach==='可访问'||filter==='otherUnknown'&&r.other==='未测'||filter==='otherDead'&&r.other==='不通'||filter==='hole'&&r.hole||filter==='unprobed'&&r.quality==='未测'||filter==='saved'&&r.saved;}\n function counts(list){const probed=list.filter(r=>r.quality!=='未测').length;return `${list.length} 节点　·　v4 ${list.filter(r=>r.family===4).length}　·　已探测 ${probed}　·　黑洞 ${list.filter(r=>r.hole).length}　·　已保存 ${list.filter(r=>r.saved).length}`;}\n function render(){const list=shown(),by=new Map();for(const r of list){const key=r.cc||UNKNOWN;if(!by.has(key))by.set(key,[]);by.get(key).push(r);}const host=$('#rows');if(!list.length){host.innerHTML='<div class=\"empty\">没有符合条件的节点<br><small>试试清除搜索词或筛选条件</small></div>';$('#resultText').textContent='筛选后无结果';$('#visibleText').textContent='0 条';return;}\n  host.innerHTML=[...by].map(([cc,items])=>{const country=items[0].country;const itemHtml=items.map(r=>`<div class=\"row\" data-id=\"${r.id}\"><div><div class=\"hostline\"><span class=\"host\" title=\"${r.id}\">${r.id}</span><span class=\"tags\">${r.proxy?'<i class=\"tag proxy\">代理</i>':''}${r.vpn?'<i class=\"tag vpn\">VPN</i>':''}${r.hole?'<i class=\"tag\" style=\"color:#a8423b;background:#fff0ee\">黑洞</i>':''}</span></div>${r.hole?`<div class=\"hole\"><small>连续失败 ${r.fail} 次 · ${r.judged}</small></div>`:''}</div><div class=\"family\">${r.family===4?'IPv4':r.family===6?'IPv6':(r.famNote||'未知')}</div><div class=\"kind\">${r.kind}</div><div class=\"quality ${r.quality==='未测'?'unknown':''}\">${r.quality}</div><div class=\"fact ${r.reach==='可访问'?'ok':r.reach==='被拒 403'?'bad':r.reach==='超时'?'timeout':'neutral'}\"><i class=\"dot\"></i>${r.reach}</div><div class=\"fact ${r.other==='可访问'?'ok':r.other==='不转发'||r.other==='不通'?'bad':'neutral'}\"><i class=\"dot\"></i>${r.other}</div><div class=\"latency\">${r.ms===null?'—':r.ms+' ms'}</div><label class=\"checkcell\" title=\"勾选为保存节点\"><input aria-label=\"保存节点 ${r.id}\" type=\"checkbox\" data-role=\"saved\" ${r.saved?'checked':''}></label><label class=\"checkcell testcell\" title=\"勾选为测试节点\"><input aria-label=\"测试节点 ${r.id}\" type=\"checkbox\" data-role=\"test\" ${r.test?'checked':''}></label><button type=\"button\" class=\"probe\" data-probe=\"${r.id}\" ${r.hole?'disabled title=\"黑洞节点不参与探测\"':''}>探测</button></div>`).join('');const noCc=!items[0].cc;return `<section class=\"group\" data-group=\"${cc}\"><div class=\"ghead\"><span class=\"flag\">${noCc?\"—\":cc}</span><span class=\"gtitle\">${noCc?\"未定位 · \"+cc:esc(country)+\" · \"+cc}</span><span class=\"agg\">${counts(items)}</span><div class=\"gactions\"><button type=\"button\" data-pick=\"\"${cc}\">补选本区至每区上限</button><button type=\"button\" data-cancel=\"${cc}\">取消本区保存勾选</button></div></div><div class=\"tablehead\"><span>节点 / 标记</span><span>出口族</span><span>网络类型</span><span>网络质量</span><span>CF · ${esc($('#cfHost').value||'未设置')}</span><span>非 CF · ${esc($('#otherHost').value||'未设置')}</span><span>延迟</span><span>保存节点</span><span>测试节点</span><span>单测</span></div>${itemHtml}</section>`;}).join('');\n  $('#resultText').innerHTML=`当前结果 <strong>${list.length.toLocaleString()}</strong> 条　·　保存 <strong>${rows.filter(r=>r.saved).length}</strong>　·　测试 <strong>${rows.filter(r=>r.test).length}</strong>`;$('#visibleText').textContent=`${[...by.keys()].length} 个地区组`;\n }\n // 只刷新计数与会话读数：勾选期间不能整表重渲染（重建行会让连续勾选丢目标，滚动位置也会跳）\nfunction refreshCounts(){\n  const saved=rows.filter(r=>r.saved),test=rows.filter(r=>r.test);$('#sSaved').textContent=saved.length;$('#sTest').textContent=test.length;$('#sRegions').textContent=new Set(saved.map(r=>r.cc)).size;$('#saveCount').textContent=`${saved.length} 个`;$('#testCount').textContent=`${test.length} 个`;\n  // 这里不能用 render() 里的局部 list：refreshCounts 在勾选时也会被调用，\n // 作用域里没有 list 会抛 ReferenceError，整个 update() 连同 render() 一起中断（页面卡在「正在载入节点」）\n $('#resultText').innerHTML = `当前结果 <strong>${rows.length.toLocaleString()}</strong> 条　·　保存 <strong>${rows.filter((r) => r.saved).length}</strong>　·　测试 <strong>${rows.filter((r) => r.test).length}</strong>`;\n}\nfunction update(){refreshCounts();render();}\n function toast(s){const el=$('#toast');/* 服务端返回的 badge 带 <span class=\"b n\"> 这类标签，用 textContent 会把标签当文字显示 */\n  if(String(s).indexOf('<')>=0) el.innerHTML=s; else el.textContent=s;\n  el.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>el.classList.remove('show'),3500);}\n /** 把浏览器留住的探测结果合并回行（只补「服务端这条 isolate 不知道」的事实列）。 */\n function applyProbeCache(){\n  try {\n   const cache = JSON.parse(localStorage.getItem(PROBE_CACHE_KEY) || '{}');\n   const now = Date.now();\n   for (const r of rows) {\n    const e = cache[r.id];\n    if (!e || now - (e.at || 0) > DRAFT_TTL) continue;\n    if (r.quality === '未测' && e.quality && e.quality !== '未测') { r.quality = e.quality; r.family = e.family || r.family; }\n    if (r.ms === null && typeof e.ms === 'number') r.ms = e.ms;\n    if (r.reach === '未测' && e.reach && e.reach !== '未测') r.reach = e.reach;\n    if (r.other === '未测' && e.other && e.other !== '未测') r.other = e.other;\n   }\n  } catch (e) { /* 本地缓存坏掉不影响页面 */ }\n }\n /** 把这一轮已知的事实列写进浏览器副本（30 分钟过期，和草稿同一个寿命）。 */\n function saveProbeCache(){\n  try {\n   const cache = JSON.parse(localStorage.getItem(PROBE_CACHE_KEY) || '{}');\n   const now = Date.now();\n   for (const r of rows) {\n    if (r.quality === '未测' && r.ms === null && r.reach === '未测') continue;\n    cache[r.id] = { quality: r.quality, family: r.family, ms: r.ms, reach: r.reach, other: r.other, at: now };\n   }\n   localStorage.setItem(PROBE_CACHE_KEY, JSON.stringify(cache));\n  } catch (e) { /* 配额满/隐私模式：只能少一份副本 */ }\n }\n function redrawCountries(){\n  const countsBy=new Map(countries.map(([cc])=>[cc,rows.filter(r=>(r.cc||UNKNOWN)===cc).length]));\n  const unknownCount=rows.filter(r=>!r.cc).length;\n  // 只把「当前结果里真有节点」的国家放进框：没有节点的国家点进去必然是空表，等于给用户挖坑\n  const visible=countries.filter(([cc])=>countsBy.get(cc)>0);\n  // 空国家码（实测占绝大多数）单独一格，否则整批节点挤进一个假分组\n  if(unknownCount){countsBy.set(UNKNOWN,unknownCount);visible.push([UNKNOWN,'未知地区']);}\n  $('#ccbar').innerHTML=`<button class=\"country ${!regionSel.size?'active':''}\" data-cc=\"\">全部地区</button>`+visible.map(([cc,name])=>`<button class=\"country ${regionSel.has(cc)?'active':''}\" data-cc=\"${cc}\">${name} ${countsBy.get(cc)}</button>`).join('');\n}\n redrawCountries();update();\n function escSafe(v){return esc(v == null ? '' : v);}\n // 紧凑行 → 工作台行：与 ?data=1 的数组顺序一一对应（改顺序必须同步 region-panel.ts 的 dataView）\n const F = {id:0, cc:1, fam:2, level:3, kind:4, probed:5, dead:6, deadCount:7, deadAt:8, rtt:9, reach:10, blk:11, proxy:12, vpn:13, alive:14};\n const KIND_TEXT = {residential:'住宅', mobile:'移动', business:'企业', hosting:'机房'};\n const ALIVE_TEXT = {ok:'可访问', '403':'被拒 403', timeout:'超时', none:'未测', no:'不转发'};\n let loadedTotal = 0, loading = false;\n // 页面口令：配了 pageKey 的部署上，任何不带 ?k= 的请求都会被 403（表单 action 已由服务端带 k，\n // 但客户端自己发的 fetch/POST 过去只拿 location.pathname，于是整页「加载失败 + 空表」）\n const KQ = (() => { const m = location.search.match(/[?&]k=([^&]*)/); return m ? '&k=' + m[1] : ''; })();\n const api = (qs) => location.pathname + qs + KQ;\n // 已保存的节点：无 JS 时的隐藏域只覆盖当前页，?data=1 的 cfg.pinned 才是全量权威\n let pinSeed = new Set();\n// 行对象上的族值：只有 4/6 才算有结论，0 与 undefined 都当未知\nfunction famNumOf(r){ const f = Number(r && r.family); return f === 4 || f === 6 ? f : 0; }\n\n function rowOf(a){\n  // 两种来源：服务端 ?data=1 给紧凑数组；预览稿的合成数据给对象。字段名与编码在这里统一。\n  const at = (i, key) => (Array.isArray(a) ? a[i] : a[key]);\n  const kindRaw = String(at(F.kind, 'kind') || '');\n  const lvl = String(at(F.level, 'level') || '');\n  const fam = Number(at(F.fam, 'family') || 0);\n  const reachRaw = Number(at(F.reach, 'reach'));\n  const rtt = Number(at(F.rtt, 'ms'));\n  const id = String(at(F.id, 'id') || '');\n  return {\n   id,\n   cc: String(at(F.cc, 'cc') || ''),\n   country: (countriesByCode.get(String(at(F.cc, 'cc') || '')) || (String(at(F.cc, 'cc') || '') || '未知地区')),\n   bucket: (id.split(':')[0].split('.').slice(0, 2).join('.') || 'unknown') + '.x',\n   family: fam,\n   kind: KIND_TEXT[kindRaw] || (kindRaw === 'unknown' || !kindRaw ? '未知' : kindRaw),\n   quality: lvl === 'good' ? '良好' : lvl === 'normal' ? '一般' : lvl === 'bad' ? '风险' : '未测',\n   proxy: Number(at(F.proxy, 'proxy') || 0) === 1,\n   vpn: Number(at(F.vpn, 'vpn') || 0) === 1,\n   // 服务端把结论压成一个数：1 = 可用、-1 = 不通、0 = 未测（见 region-panel.ts 的 dataView 注释）\n   reach: reachRaw === 1 ? '可访问' : reachRaw === -1 ? '不通' : '未测',\n   // 中继只转发 CF 托管站点：族已知（v4）就说明它是「中继」，非 CF 站点一律不转发；族未知时不敢下结论\n   // 与 region-panel.ts 的 probeQuality 同口径：探过且连不上是「不通」，不是「未测」\n   other: reachRaw === -1 ? '不通' : fam === 4 ? '不转发' : '未测',\n   // 延迟列：没有样本必须是 null（渲染判 null 才画「—」），0 与 undefined 都不行\n   ms: rtt > 0 ? rtt : null,\n   hole: Number(at(F.dead, 'hole') || 0) === 1,\n   fail: Number(at(F.deadCount, 'fail') || 0),\n   judged: Number(at(F.deadAt, 'judged') || 0) > 0 ? new Date(Number(at(F.deadAt, 'judged'))).toLocaleString() : '',\n   saved: pinSeed.has(id), test: false,\n  };\n }\n /* 后台现探的补写：每 2 秒问一次 op=fam，最多 3 次；仍无结论就标「未知（探测超时）」 */\nfunction pollFam(r, tries = 3){\n  if (tries <= 0) { r.famNote = '未知（探测超时）'; render(); return; }\n  setTimeout(async () => {\n    try {\n      const body = new URLSearchParams({ op: 'fam', key: r.id });\n      const resp = await fetch(api(''), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });\n      const data = await resp.json();\n      const fam = Number(data.fam || 0);\n      if (fam === 4 || fam === 6) { r.family = fam; r.other = '不转发'; delete r.famNote; render(); saveProbeCache(); return; }\n    } catch (e) { /* 后台探测还没写完，下一轮再问 */ }\n    pollFam(r, tries - 1);\n  }, 2000);\n}\nasync function loadAll(){\n  if (loading) return;\n  loading = true;\n  const base = api('?data=1&n=200&from=');\n  // 隐藏域兜底：服务端为已存节点发了一个 pinnedFallback 输入（JS 未加载时就是靠它提交）\n  if (!pinSeed.size) pinSeed = new Set([...document.querySelectorAll('input[name=\"pinnedFallback\"]')].map((el) => el.value).filter(Boolean));\n  let from = 0, all = [];\n  try {\n   for (;;) {\n    const resp = await fetch(base + from, { credentials: 'same-origin' });\n    if (!resp.ok) throw new Error('HTTP ' + resp.status);\n    const part = await resp.json();\n    loadedTotal = Number(part.total || 0);\n    // cfg.pinned 是这次请求里用户配置的权威副本：不打它，页面永远显示「已保存 0 个」，\n    // 而保存按钮又会按「已勾选」重算 regions/nodes ⇒ 点一次保存就把已存配置清空\n    if (part.cfg && Array.isArray(part.cfg.pinned)) pinSeed = new Set(part.cfg.pinned);\n    if (part.cfg && part.cfg.targetHost && !$('#targetHost').value) $('#targetHost').value = String(part.cfg.targetHost);\n    // 池子里同一 ip:port 可能重复出现：按 id 只留第一条，否则表格里同一节点刷屏\n   const seen = new Set(all.map((r) => r.id));\n   for (const a of part.rows || []) {\n    const row = rowOf(a);\n    if (seen.has(row.id)) continue;\n    seen.add(row.id);\n    all.push(row);\n   }\n    from += 200;\n    if (from >= loadedTotal || !part.rows || !part.rows.length) break;\n   }\n   rows.length = 0;\n   rows.push(...all);\n   applyProbeCache();\n   update();\n   redrawCountries();\n   toast('已加载 ' + rows.length + ' 个节点');\n  } catch (e) {\n   toast('加载失败，请检查网络后重试（' + (e && e.message ? e.message : e) + '）');\n  } finally {\n   loading = false;\n  }\n }\n // 保存：把勾选写进表单再提交（服务端 op=save 的逻辑与分页视图完全一致）\n $('#save').onclick = () => {\n  // 一行都没加载到就别提交：此时「已勾选」是空集，提交等于把已存地区与节点全清空\n  if (!rows.length) { toast('还没加载到节点，已取消保存（避免清空已存配置）'); return; }\n  const saved = rows.filter(r => r.saved);\n  const regions = [...new Set(saved.map(r => r.cc))].join(',');\n  $('#nodesField').value = saved.map(r => r.id).join(',');\n  // 服务端为每个已存地区发一个隐藏 input；querySelector 只改第一个，清空或改名都会残留旧值。\n  // 先全删再补一个（空串也补），让本次勾选成为唯一权威。\n  document.querySelectorAll('input[name=regions]').forEach(el => el.remove());\n  const rf = document.createElement('input');\n  rf.type = 'hidden'; rf.name = 'regions'; rf.value = regions;\n  $('#saveForm').appendChild(rf);\n  $('#saveForm').submit();\n };\n // 探测：一次最多 12 条，串行提交，结束后重新加载事实（事实列只由服务端写）\n probeTimer = null;\n function runProbe(targets){\n  if (probeTimer) { toast('已有探测任务进行中'); return; }\n  const list = (targets || []).filter(r => !r.hole);\n  if (!list.length) { toast('没有可探测的非黑洞节点'); return; }\n  const site = $('#targetHost').value || location.search.replace(/^.*site=([^&]*).*$/, '$1') || '';\n  const before = new Map(list.map(r => [r.id, [r.saved, r.test]]));\n  let done = 0;\n  $('#probeProgress').textContent = '探测中 0 / ' + list.length;\n  // 逐节点走 requality：一个子请求换一条真实结论，比「一次 12 个的 TLS 批」快两个数量级\n  (async () => {\n   for (let i = 0; i < list.length; i += 1) {\n    const r = list[i];\n    try {\n     const body = new URLSearchParams({ op: 'requality', key: r.id, json: '1' });\n     const resp = await fetch(api(''), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });\n     const out = await resp.json();\n     // 质量/可达/延迟就地写回：探测过的行立刻从「未测」变成结论\n     if (out && out.ok) {\n      r.quality = out.level === 'good' ? '良好' : out.level === 'normal' ? '一般' : out.level === 'bad' ? '风险' : r.quality;\n      r.reach = out.reachable ? '可访问' : '不通';\n      // 「非 CF」列同样要写回：服务端已经给出 other（可达=不转发 / 不可达=未测），批量路径此前把它丢了\n      if (typeof out.reachMs === 'number' && out.reachMs > 0) r.ms = out.reachMs;\n      if (out.family === 4 || out.family === 6) r.family = out.family;\n      // 网络类型与出口族同样要写回：批量探测此前只写质量/可达，面板一直显示「未测 / 未知」\n      if (out.kind && typeof out.kind === 'string') r.kind = out.kind;\n      if (out.other) r.other = out.other;\n      if (!famNumOf(r) && out.famProbe === 'pending') pollFam(r);\n     }\n    } catch (e) {\n     toast('第 ' + (i + 1) + ' 个探测失败：' + (e && e.message ? e.message : e));\n     break;\n    }\n    $('#probeProgress').textContent = '已探测 ' + (i + 1) + ' / ' + list.length;\n    update();\n   }\n   saveProbeCache();\n   toast('探测完成：' + list.length + ' 个');\n  })();\n }\n // 单条探测走 nodecheck 端点，结果写进该行（不动勾选）\n async function probeOne(r){\n  if (r.hole) return;\n  try {\n   const body = new URLSearchParams({ op: 'requality', key: r.id, json: '1' });\n   const resp = await fetch(api(''), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });\n   const data = resp.ok ? await resp.json().catch(() => null) : null;\n   // 把服务端结论写回这一行：只弹 toast 的话，质量列会一直停在「未测」（7.534）\n   if (data) {\n    if (data.level) r.quality = data.level === 'good' ? '良好' : data.level === 'normal' ? '一般' : data.level === 'bad' ? '风险' : '未测';\n    if (data.kind) r.kind = KIND_TEXT[data.kind] || r.kind;\n    if (typeof data.reachable === 'boolean') r.reach = data.reachable ? '可访问' : '不通';\n    const famNum = Number(data.family || data.fam || 0);\n    /* 中继只转发 Cloudflare 托管站点：族一旦有结论，非 CF 列就确定是「不转发」，不再停在未测 */\n    if (famNum === 4 || famNum === 6) { r.family = famNum; delete r.famNote; }\n    /* 非 CF 列不依赖族：只要这条中继拨得通，它就是「不转发」（中继只转发 CF 托管站点） */\n    if (data.other) r.other = data.other;\n    if (!famNum && data.famProbe === 'pending') pollFam(r);\n    else if (!famNum && data.famProbe === 'fail') r.famNote = '未知（探测超时）';\n    if (Number(data.reachMs) > 0) r.ms = Number(data.reachMs);\n    /* 情报源也会重新判定「是不是代理/VPN」，探完把标记写回，不然它们永远停在旧值 */\n    if (typeof data.proxy === 'boolean') r.proxy = data.proxy;\n    if (typeof data.vpn === 'boolean') r.vpn = data.vpn;\n    update();\n    /* 单条探测结论只在当前 isolate 内存里，刷新落到别的 isolate 就没了 —— 立刻存浏览器副本 */\n    saveProbeCache();\n   }\n   toast(data && data.badge ? '已探测 ' + r.id + '：' + data.badge : resp.ok ? '已提交单条探测：' + r.id : '单条探测失败：HTTP ' + resp.status);\n  } catch (e) {\n   toast('单条探测失败：' + (e && e.message ? e.message : e));\n  }\n }\n // 行内复选框：勾选必须写回行对象，否则 update() 重渲染会把状态抹掉，批量按钮也拿不到目标\n $('#rows').addEventListener('change', e => {\n  const box = e.target.closest('input[data-role]');\n  if (!box) return;\n  const rowEl = box.closest('.row');\n  const id = rowEl && rowEl.getAttribute('data-id');\n  const row = id ? rows.find((r) => r.id === id) : null;\n  if (!row) return;\n  row[box.getAttribute('data-role')] = box.checked;\n  refreshCounts();\n });\n $('#rows').addEventListener('click', e => {\n   const p = e.target.closest('[data-probe]');\n   if (!p) return;\n   const r = rows.find(x => x.id === p.dataset.probe);\n   if (r) probeOne(r);\n });\n $('#refresh').onclick = () => loadAll();\n // 指定网站：开始探测 = 对已选（没有就前 12 条）跑 probe；测连通 = 只对当前站点问一次\n async function postProbe(extra){\n  const body = new URLSearchParams(Object.assign({ op: 'probe' }, extra));\n  try {\n   const resp = await fetch(api(''), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });\n   toast(resp.ok ? '已提交探测' : '探测失败：HTTP ' + resp.status);\n   return resp.ok;\n  } catch (e) {\n   toast('探测失败，请检查网络后重试（' + (e && e.message ? e.message : e) + '）');\n   return false;\n  }\n }\n /** 「测连通」= 问一次「这个站点现在能不能打开 / 是不是被 ban」，不是批量探测。 */\n async function checkSiteNow(site){\n  if (!site) { toast('请先在「指定网站探测」里填站点'); return; }\n  const body = new URLSearchParams({ op: 'sitecheck', site });\n  try {\n   const resp = await fetch(api(''), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });\n   const text = (await resp.text()).trim();\n   const first = text.split('\\n')[0] || ('HTTP ' + resp.status);\n   toast(resp.ok ? first : '检查失败：' + first);\n  } catch (e) {\n   toast('检查失败，请检查网络后重试（' + (e && e.message ? e.message : e) + '）');\n  }\n }\n /** 补选本区：补到「每区上限」，跳过黑洞与已选（重复点击幂等）。 */\n function pickGroup(cc){const cap=Math.max(0,Number($('#topN').value)||0);const group=rows.filter(r=>(r.cc||UNKNOWN)===cc&&!r.hole);const have=group.filter(r=>r.saved).length;let room=Math.max(0,cap-have);for(const r of group){if(!room)break;if(r.saved)continue;r.saved=true;room--;}update();}\n /** 取消本区保存勾选。 */\n function cancelGroup(cc){for(const r of rows){if((r.cc||UNKNOWN)===cc&&r.saved)r.saved=false;}update();}\n document.addEventListener('click', e => {\n  // 地区多选：点 chip 切换成员；「全部地区」清空。7.519 换新界面时漏了这个处理器\n  const chip = e.target.closest('[data-cc]');\n  if (chip) {\n   const cc = chip.dataset.cc || '';\n   if (!cc) regionSel.clear();\n   else if (regionSel.has(cc)) regionSel.delete(cc);\n   else regionSel.add(cc);\n   redrawCountries(); render(); return;\n  }\n  const g = e.target.closest('[data-pick],[data-cancel]');\n  if (g) { if (g.dataset.pick) pickGroup(g.dataset.pick); else cancelGroup(g.dataset.cancel); return; }\n  // 分段筛选：模板里的 chip 只有 data-f，7.520 之前没人接这个点击 ⇒ 筛选一度是装饰品\n  const f = e.target.closest('[data-f]');\n  if (f) {\n   filter = f.dataset.f || 'all';\n   for (const el of document.querySelectorAll('[data-f]')) el.classList.toggle('active', el === f);\n   render();\n   return;\n  }\n  const b = e.target.closest('[data-act]');\n  if (!b) return;\n  const site = ($('#probeSite') && $('#probeSite').value.trim()) || $('#targetHost').value.trim();\n  if (b.dataset.act === 'site-probe') {\n   const picked = rows.filter(r => r.saved && !r.hole).slice(0, 12);\n   const nodes = (picked.length ? picked : rows.filter(r => !r.hole).slice(0, 12)).map(r => r.id).join(',');\n   postProbe({ site, nodes });\n  } else if (b.dataset.act === 'check-site') {\n   // 先认「连通性检查」自己的框，再退回「指定网站探测」：两个框语义不同，不能互相顶替\n   checkSiteNow((($('#checkSite') && $('#checkSite').value.trim()) || site));\n  }\n });\n $('#jsonBtn').onclick = () => {\n   $('#jsonContent').textContent = JSON.stringify({ total: loadedTotal, nodes: rows, config: { cfHost: $('#cfHost').value, otherHost: $('#otherHost').value, targetHost: $('#targetHost').value, regionTopN: Number($('#topN').value) || 0 } }, null, 2);\n   $('#jsonDialog').showModal();\n };\n // 站点/上限：改了就记住（草稿），并同步到隐藏字段，避免保存时丢配置\n for (const id of ['cfHost', 'otherHost', 'topN', 'targetHost']) {\n   const el = $('#' + id);\n   try { const v = localStorage.getItem('rg:' + id); if (v) el.value = v; } catch (ignore) {}\n   el.addEventListener('change', () => { try { localStorage.setItem('rg:' + id, el.value); } catch (ignore) {} render(); });\n }\n try { const at = Number(localStorage.getItem('rg:draftAt') || 0); if (at && Date.now() - at > DRAFT_TTL) localStorage.removeItem('rg:draftAt'); } catch (ignore) {}\n /** 批量动作：探测已勾选的“测试节点”，以及五类清空（7.541 之前这六个按钮一个都没绑定）。 */\n function wireBulk(){\n  const on = (id, fn) => { const el = $('#' + id); if (el) el.addEventListener('click', fn); };\n  // 探测只认“测试节点”勾选：批量入口过去只能对当前结果集跑，勾了也不生效\n  on('probeTest', () => {\n   const picked = rows.filter((r) => r.test);\n   if (!picked.length) { toast('先勾选“测试节点”再点探测'); return; }\n   runProbe(picked);\n  });\n  // 清空分三档：本页可见 / 当前地区筛选 / 全部；测试勾选只有本页与全部两档\n  const clearFlag = (role, scope) => {\n   const pick = scope === 'all' ? rows : scope === 'page' ? shown() : rows.filter((r) => regionSel.has(r.cc || UNKNOWN));\n   if (!pick.length) { toast('当前范围内没有可取消的勾选'); return; }\n   for (const r of pick) r[role] = false;\n   update();\n  };\n  on('clearCurrent', () => clearFlag('saved', 'page'));\n  on('clearRegion', () => clearFlag('saved', 'region'));\n  on('clearSaved', () => clearFlag('saved', 'all'));\n  on('clearCurrentTest', () => clearFlag('test', 'page'));\n  on('clearTest', () => clearFlag('test', 'all'));\n }\n wireBulk();\n loadAll();\n window.review = { get rows() { return rows; }, visible: shown, get region() { return region; }, get filter() { return filter; } };\n})();\n";
const pan474 = "/**\r\n * 地区节点面板：控制器（渲染 / 分页 / 探测动作 / 自助写回）与它的展示缓存。\r\n * 从 `routes/tools.ts` 抽出来的原因：那个文件同时挂着 proxyip 与 debug 的再导出，\r\n * 面板逻辑占了大半篇幅，改动时看不出「这一改会影响谁」。\r\n */\r\nimport { RELAY_FAMILY } from \"../px/relay-family\";\r\nimport { EG } from \"../facts/egfacts\";\r\nimport { REGION_CACHE, buildPanelRows, decoratePanelRows } from \"../route/read-models\";\r\nimport { POOL_MEMORY } from \"../px/pool-memory\";\r\nimport { ISOLATE } from \"../core/state\";\r\nimport { SEED_STORE } from \"../px/seed\";\r\nimport { NODE_MEMORY } from \"../core/node-memory\";\r\nimport { IpFamily, IpKind } from \"../core/enums\";\r\nimport { QUALITY, qualityOf, COVERAGE, CONN_OBS } from \"../px/regions\";\r\nimport { aliveList, ensurePool, nsOf } from \"../px/pool\";\r\nimport { ScanHouse } from \"../px/scan\";\r\nimport { SOCKS } from \"../px/selector\";\r\nimport { geoLabel, probeSni } from \"../px/probe\";\r\nimport { html } from \"../edge/respond\";\r\nimport { adminOnly } from \"../edge/auth\";\r\nimport { splitRelay, relayIpOf } from \"../core/relay-addr\";\r\nimport { CONNECT_MS } from \"../core/util\";\r\nimport { BudgetedIO } from \"../core/budgeted-io\";\r\nimport type { UserCtx } from \"../edge/respond\";\r\nimport { renderRegionsPage, levelBadge, kindLabel, ccTag } from \"../views/regions\";\r\nimport type { RegionNodeRow } from \"../views/regions\";\r\nimport { regionConfigList, saveUsers } from \"../proxy/protocol\";\r\nimport { runTfb } from \"../route/tfb\";\r\n\r\n\r\n/**\r\n * 功能：根据单节点探测的状态码与响应字节，得出「连通 / 被 ban」的诊断结论。\r\n* @param status HTTP 状态码（0 = 无应答）\r\n* @param bytes 响应字节数\r\n* @returns 中文结论\r\n */\r\nexport function nodeCheckConclusion(status: number, bytes: number): string {\r\n  if (status >= 200 && status < 400) return \"连通正常\";\r\n  if (status === 403 && bytes > 0 && bytes <= 2048) return \"疑似被 ban（小响应 403，族拒绝）\";\r\n  if (status >= 400) return \"HTTP \" + status + \"（可能被拒绝或业务 403）\";\r\n  return \"无应答（连不上或超时）\";\r\n}\r\n\r\n/** 功能：从存活表/seed 名单里查一个通道（IP / host:port / direct）的国家码，给探测结果标注出口国家。；@param relay 通道名：\"direct\" / 纯 IP / host:port；@returns 两位大写国家码；查不到返回空串 */\r\nexport function countryOf(relay: string): string {\r\n  if (relay === \"direct\") return String(ISOLATE.colo || \"\").toUpperCase();\r\n  const [host] = splitRelay(relay, 443);\r\n  // 展示优先真实 ISO 码：alive.cc / seed 桶键是机场码，不能当出口国家\r\n  const iso = QUALITY.getIso(host);\r\n  if (iso) return iso;\r\n  // 先按完整 key 命中，再按 host 扫存活表（探测结果可能只带 IP 不带端口）\r\n  const exact = NODE_MEMORY.alive.get(relay) || NODE_MEMORY.alive.get(host + \":443\");\r\n  if (exact?.cc) return String(exact.cc).toUpperCase();\r\n  for (const node of NODE_MEMORY.alive.values()) {\r\n    if (node.h === host && node.cc) return String(node.cc).toUpperCase();\r\n  }\r\n  const byColo = (SEED_STORE.document && SEED_STORE.document.byColo) || {};\r\n  for (const [cc, bucket] of Object.entries(byColo)) {\r\n    for (const n of bucket?.nodes || []) {\r\n      if ((n.h === host || n.k === relay) && (n.cc || cc)) return String(n.cc || cc).toUpperCase();\r\n    }\r\n  }\r\n  return \"\";\r\n}\r\n/** RFC 5737 文档地址段：不浪费子请求查、也避免测试假 IP 污染展示缓存 */\r\nfunction isDocIp(h: string): boolean {\r\n  return /^(192\\.0\\.2|198\\.51\\.100|203\\.0\\.113)\\./.test(h);\r\n}\r\n\r\n/** 给展示层补真实 ISO 国家码：alive.cc/seed 存的是 CF 机场码，按出口 IP 批量查真实码回填 */\r\nasync function ensureIsoCountries(budget: BudgetedIO = BudgetedIO.unlimited()): Promise<number> {\r\n  // 只查 IPv4 出口（v6 字面量含冒号，第三方源对它的字段不稳定），alive ∪ seed 去重\r\n  const hosts = new Set<string>();\r\n  for (const n of NODE_MEMORY.alive.values()) if (n.h && !n.h.includes(\":\")) hosts.add(n.h);\r\n  const byColo = (SEED_STORE.document && SEED_STORE.document.byColo) || {};\r\n  for (const bucket of Object.values(byColo)) {\r\n    for (const n of bucket?.nodes || []) if (n.h && !n.h.includes(\":\")) hosts.add(n.h);\r\n  }\r\n  // 已缓存/负缓存内的都不重查（否则每 GET 重发 ip-api，1102 累积源）；geoLabel 单次≤100 IP，超出下轮补。\r\n  const need = [...hosts].filter((h) => QUALITY.isoNeeded(h) && !isDocIp(h)).slice(0, 100);\r\n  if (!need.length) return 0;\r\n  for (const h of need) QUALITY.markIsoTried(h);\r\n  const iso = await geoLabel(need, undefined, budget);\r\n  let n = 0;\r\n  // 结果写进展示专用表，绝不碰选路用的 alive.cc（那边存的是 CF 机场码）\r\n  for (const [h, cc] of Object.entries(iso)) { QUALITY.noteIso(h, cc); n++; }\r\n  return n;\r\n}\r\n\r\n/**\r\n * 功能：地区节点浏览器 —— 列出 alive ∪ seed 的全部已知节点及其质量/族/覆盖/目标延迟。\r\n */\r\nexport class RegionsView {\r\n  /** 用户上下文（url 取 site 参数、auth 取当前用户配置） */\r\n  private readonly c: UserCtx;\r\n  /** 构造时保存上下文，不做任何 I/O */\r\n  constructor(c: UserCtx) {\r\n    this.c = c;\r\n  }\r\n\r\n\r\n  /**\r\n   * 功能：JSON 输出（?format=json 显式请求，?limit= 可收窄）。\r\n   * @param rows 本次要输出的行（可能是截断后的一段）\r\n   * @param target 站点\r\n   * @param total 截断前的总行数（响应里要如实带上，否则调用方以为拿到了全池）\r\n   * @returns JSON 响应\r\n   */\r\n  private jsonView(rows: RegionNodeRow[], target: string, total: number): Response {\r\n    const keys = rows.map((r) => r.key);\r\n    const text = JSON.stringify({ // 紧凑序列化：带缩进的 650 KB 光 stringify 就吃满免费版 CPU\r\n      nodes: rows,\r\n      // 截断必须自证：`?format=json` 默认只回 200 行，没有这两个字段时调用方会把 12% 当全量\r\n      total,\r\n      limitedTo: rows.length,\r\n      truncated: rows.length < total,\r\n      coverage: COVERAGE.stats(keys),\r\n      target,\r\n      sample: Object.keys(nsOf(keys.slice(0, 32), 32)).length, // 只算前 32 个（nsOf 会算分，整池太贵）\r\n      s5: SOCKS.snap(), // 通用出口（公共 SOCKS5）：能到任意站点，与 CF 中继是两回事\r\n    });\r\n    return new Response(text, { headers: { \"content-type\": \"application/json;charset=utf-8\" } });\r\n  }\r\n\r\n  /** 功能：渲染自助面板 HTML；@param rows 展示行；@param target 站点；@returns HTML 响应 */\r\n  private htmlView(rows: RegionNodeRow[], target: string, page: number, pages: number, total: number): Response {\r\n    // 查询编排只组装当前用户的只读数据；HTML 与安全转义由视图层负责。\r\n    const me = this.c.auth.list.find((x) => x.id === this.c.id);\r\n    const cov = COVERAGE.stats(rows.map((r) => r.key));\r\n    const socks = SOCKS.snap();\r\n    // 没有 ?site= 时回填用户存过的 targetHost：不回填就是「换个浏览器打开 → 输入框空 → 保存即抹掉」\r\n    const shown = target || String(me?.targetHost || \"\");\r\n    return html(renderRegionsPage({ rows, target: shown, page, pages, total, userId: this.c.id,\r\n      pageKey: this.c.pageKey || \"\", regions: me?.regions || [], pinnedNodes: me?.pinnedNodes || [],\r\n      topN: me?.regionTopN || 3, coveredCount: cov.probed, socksCount: socks.n, socksOk: socks.ok }));\r\n  }\r\n\r\n  /**\r\n   * 功能：`?data=1&from=&n=` —— 面板的紧凑数据段（客户端渲染用）。\r\n   *\r\n   * 为什么必须分段：`?format=json` 全量 1600 行序列化约 400 KB，3 并发实测 98% 被 1102 杀掉；\r\n   * 而一次只回 200 行（约 15 KB）既能把「浏览到最后一个节点」交给客户端连续加载，\r\n   * 又不会让单次调用突破 CPU 上限。字段用数组而不是对象：键名在 1600 行上要重复 15 次。\r\n   *\r\n   * 每行顺序：`[id, cc, fam, level, kind, probed, dead, dn, dat, rtt, reach, blk, proxy, vpn, alive]`\r\n   * - `fam` 取出口族事实（4/6/0），不是地址字面量推断的结果；\r\n   * - `level` 只有 `probed` 为真时才有意义，`0` 表示未测（页面必须显示「未测」）；\r\n   * - `reach` 1=可用 / -1=不通 / 0=未测；`blk` >1 表示封锁代价倍数。\r\n   *\r\n   * @param rows 全量展示行（已按可用度排好序）\r\n   * @param target 当前目标站（补延迟/成功率用）\r\n   * @returns 紧凑 JSON 段\r\n   */\r\n  private dataView(rows: RegionNodeRow[], target: string): Response {\r\n    const q = this.c.url.searchParams;\r\n    const from = Math.max(0, Number(q.get(\"from\")) || 0);\r\n    const n = Math.min(300, Math.max(1, Number(q.get(\"n\")) || 200));\r\n    const slice = decoratePanelRows(rows.slice(from, from + n), target);\r\n    // 用户配置：面板首次加载据此回填输入框与每区上限（与 htmlView 同一个来源）\r\n    const me = this.c.auth.list.find((x) => x.id === this.c.id);\r\n    const cfg = {\r\n      targetHost: String(me?.targetHost || target || \"\"),\r\n      topN: Number(me?.regionTopN || 3),\r\n      // 已保存的节点：面板按它回填勾选。不带这一项时客户端只能显示「已保存 0 个」，\r\n      // 而保存按钮按勾选重算 nodes/regions ⇒ 点一次保存就把已存配置清空\r\n      pinned: (me?.pinnedNodes || []).slice(0, 24),\r\n    };\r\n    const body = slice.map((r) => [\r\n      r.key,\r\n      r.country,\r\n      r.egFamily || 0,\r\n      r.levelKnown ? r.level : \"unknown\",\r\n      String(r.kind),\r\n      r.probed ? 1 : 0,\r\n      r.dead ? 1 : 0,\r\n      r.deadCount || 0,\r\n      r.deadAt || 0,\r\n      r.rtt == null ? -1 : Math.round(r.rtt),\r\n      r.reach > 0 ? 1 : r.reach < 0 ? -1 : 0,\r\n      r.blkPenalty > 1 ? Math.round(r.blkPenalty * 10) / 10 : 1,\r\n      r.proxy ? 1 : 0,\r\n      r.vpn ? 1 : 0,\r\n      r.alive ? 1 : 0,\r\n    ]);\r\n    return Response.json({ total: rows.length, from, n: slice.length, cfg, rows: body });\r\n  }\r\n\r\n  /** 功能：POST 手动探测，指定网站走 runTfb、逐节点走质量重探；@returns 结果文本或等待提示 */\r\n  private async probe(f: FormData): Promise<Response> {\r\n    const op = String(f.get(\"op\") || \"\");\r\n    // 先把三张表补齐：POST 可能落在没 GET 过的 isolate，否则分派出去的方法会看到半张表\r\n    await this.loadPanels();\r\n    if (op === \"socks\") {\r\n      return this.probeSocks(f);\r\n    }\r\n    if (op === \"sitecheck\") {\r\n      return this.probeSite(f);\r\n    }\r\n    if (op === \"probe\") {\r\n      return this.probeBatch(f);\r\n    }\r\n    if (op === \"requality\") {\r\n      return this.probeQuality(f);\r\n    }\r\n    if (op === \"fam\") {\r\n      return this.probeEgress(f);\r\n    }\r\n    if (op.startsWith(\"nodecheck:\")) return this.probeNode(f);\r\n    return new Response(\"未知操作\", { status: 400 });\r\n  }\r\n\r\n  /**\r\n   * 功能：懒载入面板三张表 —— POST 可能落到没 GET 过的 isolate，不载就只有半张表。\r\n   * @returns 无\r\n   */\r\n  private async loadPanels(): Promise<void> {\r\n    // aliveList 带 30 分钟缓存；`byColo` 为空说明 seed 从未读过\r\n    if (this.c.env && !NODE_MEMORY.alive.size && !(SEED_STORE.document.byColo && Object.keys(SEED_STORE.document.byColo).length)) {\r\n      await aliveList(this.c.env);\r\n    }\r\n    // 冷 isolate 池空则载入，否则「列全池」只剩 alive\r\n    if (this.c.env && !POOL_MEMORY.rows.length) await ensurePool(this.c.env);\r\n    await ensureIsoCountries(this.c.budget);\r\n  }\r\n\r\n  /**\r\n   * 功能：公共 SOCKS5 池 —— refill=1 先抓列表，再实测验证若干条（每条一次 connect）。\r\n   * @param f 表单体\r\n   * @returns 文本结果\r\n   */\r\n  private async probeSocks(f: FormData): Promise<Response> {\r\n    if (String(f.get(\"refill\") || \"\") === \"1\") await SOCKS.refill(this.c.env, this.c.budget);\r\n    if (!SOCKS.snap().n) return new Response(\"公共代理池为空：请先抓取列表\");\r\n    const r = await SOCKS.verify(this.c.budget);\r\n    return new Response(`公共代理：共 ${SOCKS.snap().n} 条，本轮验证成功 ${r.ok}、失败 ${r.bad}`);\r\n  }\r\n\r\n  /**\r\n   * 功能：「测连通」——只回答「这个站点现在能不能打开、是不是被 ban」，不做批量探测。\r\n   * @param f 表单体（site）\r\n   * @returns 文本结果\r\n   */\r\n  private async probeSite(f: FormData): Promise<Response> {\r\n    const site = String(f.get(\"site\") || \"\").trim().slice(0, 256);\r\n    if (!site) return new Response(\"请先填写要检查的网站\", { status: 400 });\r\n    const resp = await runTfb({ env: this.c.env }, site, 1, \"\", 3);\r\n    const out = (await resp.json().catch(() => ({}))) as {\r\n      verdict?: string;\r\n      probed?: number;\r\n      okN?: number;\r\n      rows?: Array<{ relay: string; ok?: boolean; status?: number; err?: string }>;\r\n    };\r\n    const rows = (out.rows || []).slice(0, 4).map((r) => `${r.relay === \"direct\" ? \"直连\" : r.relay}：${r.ok ? \"HTTP \" + r.status : r.err || \"失败\"}`);\r\n    return new Response(`检查 ${site}：${out.verdict || \"?\"} ${out.okN ?? 0}/${out.probed ?? 0}\\n` + rows.join(\"\\n\"));\r\n  }\r\n\r\n  /**\r\n   * 功能：指定网站批量探测 —— 复用 `/debug?tfb` 的同一实现，结果行写进 CONN_OBS 供面板显示延迟。\r\n   * @param f 表单体（site、nodes）\r\n   * @returns 文本结果\r\n   */\r\n  private async probeBatch(f: FormData): Promise<Response> {\r\n    const site = String(f.get(\"site\") || \"\").trim().slice(0, 256);\r\n    if (!site) return new Response(\"请先填写要探测的网站\", { status: 400 });\r\n    // 勾选节点批量探测：nodes 是逗号分隔的 host:port；没勾就回退全池自动挑（原行为）。最多 12 条守 DO 预算\r\n    const picked = f.getAll(\"nodes\").map(String).flatMap((x) => x.split(\",\")).map((x) => x.trim()).filter(Boolean).slice(0, 12);\r\n    const list = picked.join(\",\");\r\n    const n = picked.length || 2;\r\n    const ck = \"s:\" + site + (list ? \"|\" + list : \"\");\r\n    if (!QUALITY.recheckReady(ck, 60_000)) return new Response(\"该站点 1 分钟内已探测过，请稍候再试\");\r\n    QUALITY.recheckMark(ck);\r\n    const resp = await runTfb({ env: this.c.env }, site, n, list, Math.min(12, Math.max(3, n)));\r\n    const out = (await resp.json().catch(() => ({}))) as { verdict?: string; probed?: number; okN?: number; rows?: Array<{ relay: string; status?: number; ms?: number }> };\r\n    // 只去 IPv6 的方括号，不能把 host:port 的冒号也删掉（否则出现 45.136.117.194443 这种粘连）；\r\n    // 每行前置出口国家码（从存活表/seed 查，零子请求），让「探测完显示国家」在结果里可见\r\n    const rows = (out.rows || []).slice(0, 8).map((r) => {\r\n      const relay = String(r.relay);\r\n      const cc = ccTag(countryOf(relay));\r\n      return `${cc}${relay.replace(/[[\\]]/g, \"\")}:${r.status ?? \"?\"}/${r.ms ?? \"?\"}ms`;\r\n    });\r\n    return new Response(`探测 ${site}：${out.verdict || \"?\"} ${out.okN ?? 0}/${out.probed ?? 0} 成功\\n` + rows.join(\"\\n\"));\r\n  }\r\n\r\n  /**\r\n   * 功能：逐节点质量重探 —— 复用 QualityProbe.qualityOf（6 源合并），缓存 3 天，手动可强制刷新。\r\n   * @param f 表单体（key、json）\r\n   * @returns 结构化 JSON 或文本结果\r\n   */\r\n  private async probeQuality(f: FormData): Promise<Response> {\r\n    const key = String(f.get(\"key\") || \"\").trim().slice(0, 256);\r\n    if (!key) return new Response(\"缺少节点\", { status: 400 });\r\n    const qk = \"q:\" + key;\r\n    if (!QUALITY.recheckReady(qk, 60_000)) return new Response(\"该节点 1 分钟内已重探过，请稍候再试\");\r\n    QUALITY.recheckMark(qk);\r\n    const [h] = splitRelay(key, 443);\r\n    const fam = h.includes(\":\") ? IpFamily.IPv6 : IpFamily.IPv4;\r\n    const q = await qualityOf(key, h, this.c.budget, fam);\r\n    // 质量只查 IP 情报不拨节点；补一次拨号（扣 connect 不占 sub），黑洞节点当场暴露\r\n    const [rh, rp] = splitRelay(key, 443);\r\n    const sn = await probeSni(rh, rp, \"www.cloudflare.com\", CONNECT_MS, this.c.budget);\r\n    const reachable = !!sn.hs && !sn.err;\r\n    CONN_OBS.note(ISOLATE.colo || \"??\", key, \"@reach\", reachable ? 200 : 0, sn.hs || 0, fam, Date.now());\r\n    const tags = [String(q.level), String(q.kind), q.proxy ? \"代理\" : \"\", q.vpn ? \"VPN\" : \"\"].filter(Boolean);\r\n    const cc = ccTag(countryOf(key));\r\n    // 出口族（中继自己从哪个地址族出网）：跨 isolate 的客观事实，面板「出口族」列直接用它\r\n    // 族未知就顺手探一次：面板点「探测」时用户期待当场看到出口族，而族事实只由 cron 慢速积累\r\n    const egressFam = EG.famOf(h);\r\n    // 族未知时不再让用户干等：现探丢进后台（waitUntil），响应立刻回 pending，\r\n    // 前端隔 2 秒问一次 op=fam —— 探测本身要经 DO 走一次 userland TLS，几秒起步\r\n    if (!egressFam) this.c.ctx.waitUntil(RELAY_FAMILY.probeOne(this.c.env, this.c.budget, key).catch(() => 0));\r\n    // 「非 CF」列与族解耦：中继只转发 Cloudflare 托管站点（非 CF 站点一律不转发），\r\n    // 所以只要这次拨号证明中继可用，非 CF 一栏就已经有结论 —— 不必等族探出来再判\r\n    // 「不通」与「未测」必须分开：未测 = 还没探过（族与可达都未知），不通 = 探了、连不上\r\n    const other = reachable ? \"不转发\" : \"不通\";\r\n    const famProbe = egressFam ? \"cache\" : \"pending\";\r\n    // 面板按钮带 json=1：返回结构化结果供前端回填表格对应行，不跳转；文本路径保持不变（兼容旧测试/脚本）\r\n    if (String(f.get(\"json\") || \"\") === \"1\") {\r\n      return Response.json({ ok: true, key, cc, fam: egressFam, famProbe, other, org: q.org || \"\", reachable, reachMs: sn.hs || 0, level: String(q.level), kind: String(q.kind), proxy: !!q.proxy, vpn: !!q.vpn, label: tags.join(\" / \"), badge: levelBadge(String(q.level)), kindHtml: kindLabel(q.kind as IpKind) });\r\n    }\r\n    return new Response(`重探 ${cc}${key}：${tags.join(\" / \")}`);\r\n  }\r\n\r\n  /**\r\n   * 功能：前端轮询出口族 —— 后台现探写进 EG 之后就能读到（不占 connect，只读事实表）。\r\n   * @param f 表单体（key）\r\n   * @returns `{ ok, key, fam }`\r\n   */\r\n  private async probeEgress(f: FormData): Promise<Response> {\r\n    const key = String(f.get(\"key\") || \"\").trim().slice(0, 256);\r\n    const [h] = splitRelay(key, 443);\r\n    return Response.json({ ok: true, key, fam: EG.famOf(h) });\r\n  }\r\n\r\n  /**\r\n   * 功能：对指定节点测用户输入的网站 —— 钉一条中继跑 runTfb 看连通与被 ban（只诊断展示）。\r\n   * @param f 表单体（op 里带节点、checkSite）\r\n   * @returns 文本结果\r\n   */\r\n  private async probeNode(f: FormData): Promise<Response> {\r\n    const key = String(f.get(\"op\") || \"\").slice(\"nodecheck:\".length).trim().slice(0, 256);\r\n    const site = String(f.get(\"checkSite\") || \"\").trim().slice(0, 256);\r\n    if (!key || !site) return new Response(\"缺少节点或网站\", { status: 400 });\r\n    const ck = \"nc:\" + key + \":\" + site;\r\n    if (!QUALITY.recheckReady(ck, 60_000)) return new Response(\"该节点对该站 1 分钟内已测过，请稍候再试\");\r\n    QUALITY.recheckMark(ck);\r\n    // runTfb 内部仍按「两批共识 + 有 2xx」写判定\r\n    const resp = await runTfb({ env: this.c.env }, site, 1, key);\r\n    const out = (await resp.json().catch(() => ({}))) as {\r\n      verdict?: string;\r\n      rows?: Array<{ relay: string; ok: boolean; status?: number; bytes?: number; ms?: number }>;\r\n    };\r\n    const ip = relayIpOf(key);\r\n    const row = (out.rows || []).find((r) => relayIpOf(String(r.relay)) === ip);\r\n    const status = row?.status || 0;\r\n    const bytes = row?.bytes || 0;\r\n    // 737B「IPv6」这类族拒绝是小响应 403；业务 403 通常是整页，靠 body 大小只做诊断标签\r\n    const conclusion = nodeCheckConclusion(status, bytes);\r\n    const cc = ccTag(countryOf(key));\r\n    return new Response(\"节点 \" + cc + key + \" → \" + site + \"\\n结论：\" + conclusion + \"\\n状态码：\" + (status || \"无\") + \" 字节：\" + (bytes || \"无\") + \" 耗时：\" + (row?.ms ?? \"无\") + \"ms\\n判定：\" + (out.verdict || \"?\"));\r\n  }\r\n\r\n  /**\r\n   * 功能：POST 自助写回 —— 只改当前用户的地区配置，写进该用户的托管记录。\r\n   * @returns 303 回到面板；用户表读失败或用户不存在时给对应状态码\r\n   */\r\n  private async post(): Promise<Response> {\r\n    const f = await this.c.request.formData();\r\n    // 探测类 POST 不改用户配置，也不依赖用户表可读性；单独分派\r\n    const opRaw = String(f.get(\"op\") || \"\");\r\n    if (opRaw === \"probe\" || opRaw === \"fam\" || opRaw === \"requality\" || opRaw === \"socks\" || opRaw === \"sitecheck\" || opRaw.startsWith(\"nodecheck:\")) return this.probe(f);\r\n    const cur = this.c.auth;\r\n    if (cur.ok === false) return new Response(\"用户表暂时读不到（KV 故障），请稍后重试\", { status: 503 });\r\n    // 客户勾选写进 nodes（逗号分隔）才是本次权威；pinnedNodes 隐藏输入只是无 JS 时的旧值兜底。\r\n    // 若照旧读隐藏输入，新勾的节点永远存不上（勾 3 个，存进去的还是上一次的旧值）。\r\n    const nodeField = f.getAll(\"nodes\").map(String).join(\",\");\r\n    // 同一地区可能被多个隐藏输入重复提交，先去重去空：清空全部勾选必须真的清空\r\n    const regions = [...new Set(f.getAll(\"regions\").map(String).flatMap((x) => x.split(\",\")).map((x) => x.trim()).filter(Boolean))];\r\n    const topN = Number(f.get(\"topN\")) || 3;\r\n    // 表单没带目标站（换了浏览器 / 清过草稿 / JS 未加载）时保留已存值：\r\n    // 空串无条件覆盖会让「地区节点名带目标站延迟」这个功能静默失效\r\n    const typed = String(f.get(\"targetHost\") || \"\").trim();\r\n    const targetHost = typed || String(this.c.auth.list.find((x) => x.id === this.c.id)?.targetHost || \"\");\r\n    const pinnedNodes = nodeField\r\n      ? [...new Set(nodeField.split(\",\").map((x) => x.trim()).filter(Boolean))].slice(0, 400)\r\n      : f.getAll(\"pinnedNodes\").map(String);\r\n    const chosen = regionConfigList(cur, this.c.id, regions, topN, targetHost, pinnedNodes);\r\n    if (!chosen.ok) return new Response(chosen.err, { status: 404 });\r\n    await saveUsers(this.c.env, chosen.list);\r\n    // 保存后的跳转仍需页面口令，否则配置成功却落到 403；保留无口令部署的原地址。\r\n    const suffix = this.c.pageKey ? \"?k=\" + encodeURIComponent(this.c.pageKey) : \"\";\r\n    return new Response(null, { status: 303, headers: { location: \"/\" + encodeURIComponent(this.c.id) + \"/regions\" + suffix } });\r\n  }\r\n\r\n  /**\r\n   * 功能：响应 /<uuid>/regions —— POST 写回，默认 HTML，?format=json 兼容旧输出。\r\n   * @returns 响应\r\n   */\r\n  async run(): Promise<Response> {\r\n    // 有些只读探针只给 url/id、不带 request；缺 request 一律按 GET 处理\r\n    if (this.c.request && this.c.request.method === \"POST\") {\r\n      // 不在 POST 入口清整表缓存：重建 1600 行会累积触发 1102；四个站点相关列本就渲染时补算，节点列表/静态列靠 30 秒 TTL 自然过期。\r\n      return this.post();\r\n    }\r\n    // 冷 isolate 先载名单再渲染，否则面板恒空；aliveList 自带 30 分钟缓存，暖 isolate 几乎零成本\r\n    if (this.c.env && !NODE_MEMORY.alive.size && !(SEED_STORE.document.byColo && Object.keys(SEED_STORE.document.byColo).length)) {\r\n      await aliveList(this.c.env);\r\n    }\r\n    if (this.c.env && !POOL_MEMORY.rows.length) await ensurePool(this.c.env); // 冷 isolate 池空则载入，否则「列全池」只剩 alive\r\n    // JSON 只回原始行、不带补码出来的国家名：冷 isolate 上这张表要发一次 ip-api 子请求（实测 3 并发 42% 吃 503）\r\n    const wantJson = this.c.url.searchParams.get(\"format\") === \"json\";\r\n    if (!wantJson) await ensureIsoCountries(this.c.budget);\r\n    const target = (this.c.url.searchParams.get(\"site\") || \"\").slice(0, 256);\r\n    const rows = buildPanelRows(); // 建表与排序；站点相关列交给 decorate() 只补切片\r\n    // 面板走这条：分段取回紧凑数组，客户端自己分组/筛选/渲染（一次给 1600 行实测被 1102 杀掉，见下）\r\n    if (this.c.url.searchParams.get(\"geocc\") === \"1\") {\r\n      // 16 次子请求 + 一次全池 KV 提交：不是普通用户点一下面板该付的代价\r\n      // （注释与文档都写「管理员触发」，早期却只校验了 UUID —— 任何用户都能刷这个端点）\r\n      const deny = await adminOnly(this.c);\r\n      if (deny) return deny;\r\n      // 一次性补国家码：管理员触发，16 次子请求；补完面板立刻能按国家分组\r\n      const house = new ScanHouse();\r\n      let filled = 0;\r\n      // 8 轮 ×2 批 = 16 次子请求：一次把 1600 行的国家码补齐（常规路径是 cron 每轮 200 个）\r\n      for (let i = 0; i < 8; i++) {\r\n        const got = await house.poolCountries(this.c.env);\r\n        if (!got) break;\r\n        filled += got;\r\n      }\r\n      return Response.json({ ok: true, filled });\r\n    }\r\n    if (this.c.url.searchParams.get(\"data\") === \"1\") return this.dataView(rows, target);\r\n    if (this.c.url.searchParams.get(\"format\") === \"json\") {\r\n      // 默认只回前 200 行：全量 1600 行序列化后仍近 400KB，3 并发实测 98% 被 1102 杀掉；\r\n      // 需要全量的调用方显式写 ?limit=0，面板走 HTML 分页不受影响。\r\n      const rawLimit = this.c.url.searchParams.get(\"limit\");\r\n      const limit = rawLimit === null ? 200 : Math.max(0, Number(rawLimit) || 0);\r\n      const jkey = target + \"|\" + limit + \"|\" + rows.length;\r\n      const nowJson = Date.now();\r\n      const hitJson = REGION_CACHE.freshJson(jkey, nowJson);\r\n      // 序列化结果同样缓存 30 秒：行缓存省掉了重建，但 650 KB 的 stringify 与覆盖率统计每次都要重算\r\n      if (hitJson !== null) {\r\n        return new Response(hitJson, { headers: { \"content-type\": \"application/json;charset=utf-8\" } });\r\n      }\r\n      const respJson = this.jsonView(decoratePanelRows(limit > 0 ? rows.slice(0, limit) : rows, target), target, rows.length);\r\n      const bodyJson = await respJson.text();\r\n      REGION_CACHE.json = { t: nowJson, key: jkey, text: bodyJson };\r\n      return new Response(bodyJson, { headers: respJson.headers });\r\n    }\r\n    // 全池可达 1600 条：服务端分页，避免一次性渲染数 MB HTML；JSON 默认 200 行（见上面的 limit），\r\n    // 全量要显式 `?limit=0` —— 响应里的 total/limitedTo/truncated 就是给调用方看的截断证据\r\n    const size = 40, pages = Math.max(1, Math.ceil(rows.length / size));\r\n    const page = Math.min(pages, Math.max(1, Number(this.c.url.searchParams.get(\"page\")) || 1));\r\n    return this.htmlView(decoratePanelRows(rows.slice((page - 1) * size, page * size), target), target, page, pages, rows.length);\r\n  }\r\n}\r\n\r\n/**\r\n * 功能：`/<uuid>/regions` 的路由入口 —— 装配在 `RegionsView`，这里只 new 一次并跑。\r\n * @param {UserCtx} c 用户上下文（url 取站点参数、auth 取当前用户配置）\r\n * @returns {Promise<Response>} 面板 HTML 或 JSON\r\n */\r\nexport function regions(c: UserCtx): Promise<Response> {\r\n  return new RegionsView(c).run();\r\n}\r\n";
ok("[474] 客户端请求带页面口令", cli474.includes("const KQ = (() => { const m = location.search.match") && cli474.includes("const api = (qs) => location.pathname + qs + KQ;"), "配了 pageKey 的部署上不带 ?k= 一律 403");
ok("[474] 加载与五类 POST 都走 api()", (cli474.split("fetch(api(").length - 1) >= 5, "还有裸 location.pathname 的 fetch");
ok("[474] 已保存勾选由服务端 cfg.pinned 回填", cli474.includes("part.cfg && Array.isArray(part.cfg.pinned)") && cli474.includes("saved: pinSeed.has(id)"), "不回填就等于每次保存都清空已存配置");
ok("[474] 一行没加载到时不提交保存", cli474.includes("if (!rows.length) { toast('还没加载到节点，已取消保存"), "空集提交会清空 regions/nodes");
ok("[474] 连通性检查用自己的框", cli474.includes("$('#checkSite') && $('#checkSite').value.trim()"), "#checkSite 此前从未被读取");
ok("[474] 未知地区组的批量按钮口径一致", cli474.includes("rows.filter(r=>(r.cc||UNKNOWN)===cc&&!r.hole)") && cli474.includes("if((r.cc||UNKNOWN)===cc&&r.saved)r.saved=false;"), "多问一个恒真的 bucket 会让这一组永远匹配 0 行");
ok("[474] 非 CF 列区分「不通」与「未测」", cli474.includes("reachRaw === -1 ? '不通'"), "服务端说「不通」而页面显示「未测」");
ok("[474] ?data=1 带回已保存节点", pan474.includes("pinned: (me?.pinnedNodes || []).slice(0, 24),"), "客户端没有别的来源");
ok("[474] 目标站空串不覆盖已存值", pan474.includes("const targetHost = typed || String(this.c.auth.list.find"), "空串无条件覆盖会让地区节点名丢目标站延迟");
ok("[474] 无 ?site= 时回填用户 targetHost", pan474.includes("const shown = target || String(me?.targetHost || \"\");"), "换浏览器打开就不会丢");
ok("[474] JSON 截断自证", pan474.includes("truncated: rows.length < total") && pan474.includes("limitedTo: rows.length"), "默认只回 200 行却没标 truncated，调用方会把 12% 当全量");
// ---- [475] 存储层：坏体不再 200、快照读取留痕、首用时间取更早、日计数校验格式（第 28 轮审计） ----
const meter475 = fs.readFileSync("src/store/meter.ts", "utf8");
const snap475 = fs.readFileSync("src/store/snapshot.ts", "utf8");
const add475 = fs.readFileSync("src/store/meteradd.ts", "utf8");
ok("[475] 坏体回 4xx 而不是静默 200", (meter475.split('if (!d) return Response.json({ ok: false, err: "bad body" }, { status: 400 });').length - 1) === 3, "三个写入口（add/seed/set）都要拦住坏体");
ok("[475] 空体仍当没有增量", meter475.includes('if (!text.trim()) return {};'), "没增量的心跳不能被判成坏体");
ok("[475] 快照读取走严格版并留痕", snap475.includes('kvGetStrict<UsageSnap>(env, USAGE_SNAP_KEY)') && (snap475.split('cnt("snapReadFail")').length - 1) === 2, "解密失败静默返回 null 会让用量恢复整条链路失效");
ok("[475] 首用时间取更早的非零值", snap475.includes("function earlierOf(a: unknown, b: unknown): number") && snap475.includes("first: earlierOf(v && v.first, old && old.first)"), "用 || 会把真正的首用时间覆盖成 DO 重建那天");
ok("[475] 日计数校验日期格式", add475.includes('const d0 = /^\\d{4}-\\d{2}-\\d{2}$/.test(rawDay) ? rawDay : todayText;'), "畸形日期串会把握手体整表换掉并让日计数永久停写");
const do475 = mkDO();
// DO 的 fetch 要 Request 对象：传字符串时 `req.url` 是 undefined，会在 new URL 处抛
const bad475 = await do475.m.fetch(new Request("https://meter/add", { method: "POST", body: "{oops" }));
eq("[475] 坏 JSON 的 /add 返回 400", bad475.status, 400);
const empty475 = await do475.m.fetch(new Request("https://meter/add", { method: "POST", body: "" }));
eq("[475] 空体的 /add 仍返回 200", empty475.status, 200);

// ---------------------------------------------------------------- [476] 分片写盘：原子性、孤儿自救、健康度地板
/** 只实现 put/delete/get 的 DO storage 桩：failOn 这个键的第 failTimes 次 put 抛错 */
function mini476(seed = {}, failOn = "", failTimes = 0) {
  const kv = new Map(Object.entries(seed));
  let left = failTimes;
  return {
    kv,
    put: async (k, v) => {
      if (k === failOn && left > 0) {
        left -= 1;
        throw new Error("storage write failed: " + k);
      }
      kv.set(k, v);
      return undefined;
    },
    delete: async (k) => {
      kv.delete(k);
      return undefined;
    },
    get: async (k) => kv.get(k),
  };
}

// ① 削体积必须作用在副本上：第 2 片写失败时，活表里的旧行不能跟着消失
// 要真的走到分片分支：900 行 × 300 字节 ≈ 270 KB，超过单值上限（128 KB）才会拆三片
const big476 = "x".repeat(300);
const rows476 = 900;
const vtLive476 = {};
for (let i476 = 0; i476 < rows476; i476 += 1) vtLive476["k" + i476] = { at: i476 + 1, t: big476 };
const stBad476 = mini476({}, "f2", 1);
let threw476 = "";
try {
  await W.saveState(null, stBad476, {
    c: { d: "2026-12-06" }, g: {}, s: {}, e: [], cl: [],
    vt: vtLive476, hl: {}, eg: {}, ps: {}, dead: {}, blk2: {}, dns: {},
  });
} catch (err) {
  threw476 = String((err && err.message) || err);
}
ok("[476] 分片写失败会抛错让调用方回滚", threw476.includes("f2"), "真实抛出：" + threw476);
eq("[476] 写失败后活表一行不少（没被就地削掉）", Object.keys(vtLive476).length, rows476);
const stOk476 = mini476({}, "", 0);
await W.saveState(null, stOk476, {
  c: { d: "2026-12-06" }, g: {}, s: {}, e: [], cl: [],
  vt: vtLive476, hl: {}, eg: {}, ps: {}, dead: {}, blk2: {}, dns: {},
});
ok("[476] 全部落盘后活表被削到与磁盘一致", Object.keys(vtLive476).length < rows476, "削后条数：" + Object.keys(vtLive476).length);

// ② 孤儿分片：a 丢了但 f1/f2/f3 还在时，按票数最多的代号自救
const orphan476 = mini476({
  f1: { vt: { k1: { at: 5 } }, hl: { "1.1.1.1": { ok: 1, bad: 0, dead: 0, at: 5 } }, fs: 777 },
  f2: { eg: { "1.1.1.1": { f: 4, at: 5 } }, ps: {}, dead: {}, fs: 777 },
  f3: { blk2: {}, dns: {}, fs: 777 },
});
const rec476 = await W.readShards(null, orphan476, -1);
eq("[476] 孤儿分片按代号自救读到 vt", Object.keys(rec476.vt || {}).join(","), "k1");
eq("[476] 孤儿分片自救把 dns 表也带走（空表也要在）", JSON.stringify(rec476.dns || null), "{}");
const plain476 = await W.readShards(null, orphan476, 0);
eq("[476] 代号 0 时仍把分片当残留（不读）", Object.keys(plain476).length, 0);
const mixed476 = mini476({
  f1: { vt: { old: { at: 1 } }, fs: 111 },
  f2: { eg: { x: { f: 4, at: 1 } }, fs: 111 },
  f3: { dns: { y: { at: 1 } }, fs: 222 },
});
const pick476 = await W.readShards(null, mixed476, -1);
eq("[476] 孤儿自救取票数多的代号（2:1）", Object.keys(pick476.vt || {}).join(","), "old");
eq("[476] 票少的那片不并进来", JSON.stringify(pick476.dns || null), "null");

// ③ 健康度地板：纯 bad 证据永远进不到 0.3 以下，所以本地否决线只对 dead 生效
const hp476 = new W.RelayHealth();
// note(node, down, ok)：down>0 但没整页 = bad（连上了、只拿到小响应）；down=0 = dead
for (let i = 0; i < 60; i += 1) hp476.note("9.9.9.9:443", 1000, false);
const sc476 = hp476.score("9.9.9.9");
ok("[476] 60 次只有小响应的中继分数仍高于 0.3", sc476 > 0.3 && sc476 < 0.35, "实际：" + sc476.toFixed(3));
// vetoRelay 读的是全局单例 HEALTH，所以这里用只在本组出现过的 IP 往单例里喂证据
for (let i = 0; i < 60; i += 1) W.HEALTH.note("9.9.9.31:443", 1000, false);
eq("[476] 这种中继不会被本地健康度否决", W.vetoRelay("", "9.9.9.31"), false);
const hp476b = new W.RelayHealth();
for (let i = 0; i < 60; i += 1) hp476b.note("8.8.8.8:443", 0, true);
ok("[476] 60 次零字节收尾的中继落到 0.3 以下", hp476b.score("8.8.8.8") < 0.3, "实际：" + hp476b.score("8.8.8.8").toFixed(3));
for (let i = 0; i < 60; i += 1) W.HEALTH.note("8.8.8.31:443", 0, false);
eq("[476] 零字节的中继被否决", W.vetoRelay("", "8.8.8.31"), true);


// ---------------------------------------------------------------- [477] 写入闸门的规则集与顺序（顺序就是语义）
const cf477 = fs.readFileSync("src/facts/commitfact.ts", "utf8");
ok("[477] 写入闸门只写 dead 与 ps（eg/blk 各有唯一写入口）", cf477.includes('type FactKind = "dead" | "ps";'), "同一份观测有两个写入口就会互相覆盖");
// 判「代码里不再读它」，不判「全文不含这个词」——注释里必须留着这段历史，否则下一个人会重新加回来
ok("[477] 已删掉没有生产者的 echoFam 分支", !cf477.includes("o.echoFam"), "7.107 起 eg 只由响应自证推导");
ok("[477] 规则注释里的序号与实际分支一致", cf477.indexOf("// 1) 中继自身坏了") < cf477.indexOf("// 4) tiny 响应"), "注释顺序与代码顺序必须同源");
// 顺序类的行为锚：这些组合同时满足两条规则，只有先命中的那条能写事实
const T477 = 1700000000000;
const P477 = (x) => ({ kind: "relay", host: "x.com", relay: "45.136.117.194", at: T477, ...x });
const D477 = (x) => ({ kind: "direct", host: "x.com", at: T477, ...x });
const big477 = [D477({ down: 45290, status: 200 })];
eq("[477] 中继证书错 + tiny 同时成立 → 写 dead 不写封锁证据", W.commitFact(P477({ err: "x509", down: 737, status: 403 }), { bigTypical: 45000, peers: big477 }).write.kind, "dead");
eq("[477] 429 + tiny 同时成立 → 退避（两类事实都不写）", W.commitFact(P477({ down: 737, status: 429 }), { bigTypical: 45000, peers: big477 }).reason, "R_429_BACKOFF");
eq("[477] 4xx + tiny + 无对照 → 站点级优先", W.commitFact(P477({ down: 737, status: 403 }), { bigTypical: 45000 }).reason, "R_SITE_LEVEL");
eq("[477] 5xx 有字节 → ps 成功（腿通、站坏）", W.commitFact(P477({ down: 5000, status: 502 }), { bigTypical: 45000 }).write.kind, "ps");
eq("[477] 零字节永远是 R_NO_BYTES", W.commitFact(P477({ down: 0 }), {}).reason, "R_NO_BYTES");


// ---------------------------------------------------------------- [478] 事实键的维度与站点画像表的边界
const src478 = fs.readFileSync("src/facts/factshadow.ts", "utf8").replace(/\r\n/g, "\n");
ok("[478] 键函数只剩一条（不再有并行的 chanKey）", !src478.includes("function chanKey(o: FactObs)"), "两个必须同构的键函数迟早会分叉");
ok("[478] 站点画像的上限只有一个字面量", (src478.match(/512/g) || []).length === 1 && src478.includes("const SHADOW_MAX = 512;"), "上限抄三处就是三处会分叉");
ok("[478] 裁剪判据用表的容量而不是字面量", src478.includes("if (SHADOW_TABLE.peers.size > SHADOW_TABLE.peers.capacity())"), "改上限时漏改一处就停在 cap+1（7.250）");
ok("[478] 旧文档里「eg / blk 也在 would 里」的说法已删", !src478.includes("eg / dead / blk / ps / none"), "would 现在只可能是 dead/ps/none");
const K478 = { kind: "direct", host: "a.example", relay: "", at: 1, down: 45290, status: 200 };
eq("[478] 直连腿的事实键按站点分开", W.factKey(K478), "a.example|d");
eq("[478] 没有站点的直连退回全局键", W.factKey({ ...K478, host: "" }), "d");
eq("[478] 中继腿的键仍是 站点|中继", W.factKey({ kind: "relay", host: "a.example", relay: "45.1.2.3", at: 1, down: 1 }), "a.example|45.1.2.3");
eq("[478] 同一个站点|通道 60 秒内的第二次裁决被节流", W.commitFact(K478, { now: 1000, bigTypical: 45000, lastWrite: { "a.example|d": 900 } }).reason, "R_THROTTLED");
// 取「写什么」或「为什么没写」：直接读 `.write.kind` 在旧代码上会抛（write 是 undefined），
// 那样 A/B 会整片中止而不是逐条报红。
const out478b = W.commitFact({ ...K478, host: "b.example" }, { now: 1000, bigTypical: 45000, lastWrite: { "a.example|d": 900 } });
eq("[478] 另一个站点的直连不被这把闸挡住", out478b.write ? out478b.write.kind : out478b.reason, "ps");
const out478d = W.commitFact(K478, { now: 1000, bigTypical: 45000, lastWrite: { d: 900 } });
eq("[478] 旧的全站共享键 d 不再生效", out478d.write ? out478d.write.kind : out478d.reason, "ps");
// 端到端：两个站点的直连在同一个 60 秒窗口里都要留下一条 ps（曾经只有先到的那个能写）
W.FACT.clear();
W.SHADOW_TABLE.peers.clear();
W.SHADOW_TABLE.bigTypical.clear();
W.SHADOW_TABLE.bigTypical.set("a.example", 45000);
W.SHADOW_TABLE.bigTypical.set("b.example", 45000);
const ev478 = (host) => ({ host, via: "direct", node: "", down: 45290, ok: true, life: 300, up: 500 });
const r478a = W.FACT.decide(ev478("a.example"), 5000000);
const r478b = W.FACT.decide(ev478("b.example"), 5000000);
const r478c = W.FACT.decide(ev478("a.example"), 5000001);
eq("[478] 第一个站点的直连写出 ps", r478a.write && r478a.write.kind, "ps");
eq("[478] 同一窗口里第二个站点的直连也写出 ps", r478b.write && r478b.write.kind, "ps");
eq("[478] 同一站点同一秒的重复观测仍是 R_THROTTLED", r478c.reason, "R_THROTTLED");
W.FACT.clear();
W.SHADOW_TABLE.peers.clear();
W.SHADOW_TABLE.bigTypical.clear();

// ---- [479] 吞吐变点重建 / 延迟冻结独立成字段 / 子请求固定支出补全 / cron 闩令牌 ----
const st479 = W.NodeStatsTable.nsGet("h1:443");
for (let i = 0; i < 5; i++) W.NodeStatsTable.nsSpeed("h1:443", 4 * 1024 * 1024, 8 * 1024 * 1024);
ok("[479] 高速样本先建立高容量", st479.capBps > 1024 * 1024, String(st479.capBps));
// 变点越线：旧实现把直方图整表乘 0.2，而 pcts() 先按总和归一 —— 形状不变，分位一个都不动。
W.NodeStatsTable.nsSpeed("h1:443", 200 * 1024, 1024 * 1024);
ok("[479] 塌陷样本触发变点后容量立刻落下", st479.capBps < 1024 * 1024, String(st479.capBps));
W.NodeStatsTable.nsSpeed("h1:443", 180 * 1024, 1024 * 1024);
ok("[479] 下一条样本也不会把旧的高速证据捡回来", st479.capBps < 1024 * 1024, String(st479.capBps));

W.NodeStatsTable.nsLatency("h2:443", 100);
W.NodeStatsTable.nsLatency("h2:443", 400);
W.NodeStatsTable.nsLatency("h2:443", 400);
ok("[479] CUSUM 报警写 coolLat", W.NodeStatsTable.nsGet("h2:443").coolLat > Date.now(), String(W.NodeStatsTable.nsGet("h2:443").coolLat - Date.now()));
ok("[479] 报警不写 freeUntil（不污染坏节点语义）", !W.NodeStatsTable.nsGet("h2:443").freeUntil, String(W.NodeStatsTable.nsGet("h2:443").freeUntil || 0));
W.NodeStatsTable.nsOk("h2:443", 0, 0);
ok("[479] 成功不清 coolLat（触发它的那条连接收尾就在这里）", W.NodeStatsTable.nsGet("h2:443").coolLat > Date.now(), String(W.NodeStatsTable.nsGet("h2:443").coolLat - Date.now()));
ok("[479] isFrozen 认 coolLat", W.isFrozen("h2:443"));
// 对照：回滚冻结（「坏节点」语义）仍然可以被成功解除 —— 两种冻结分开存，行为各按语义走
W.freezeNode("h3:443");
ok("[479] 回滚冻结写 freeUntil", W.NodeStatsTable.nsGet("h3:443").freeUntil > Date.now(), String(W.NodeStatsTable.nsGet("h3:443").freeUntil - Date.now()));
W.NodeStatsTable.nsOk("h3:443", 0, 0);
ok("[479] 成功可以解除「坏节点」冻结（行为不变）", !W.NodeStatsTable.nsGet("h3:443").freeUntil, String(W.NodeStatsTable.nsGet("h3:443").freeUntil || 0));

eq("[479] 固定支出含用户表 DO 往返", W.SUB_FIXED.users, W.USERS_CALLS);
eq("[479] 固定支出含族探测 DO 往返", W.SUB_FIXED.family, W.FAM_BATCH);
eq("[479] 用户表一轮只算一次（第二次走缓存）", W.USERS_CALLS, 1);
const plan479 = W.planRound(0, 0);
eq("[479] 自由额度 = 48 - 固定支出", plan479.sub, W.SC.SCAN_SUB - W.SUB_FIXED_N);
ok("[479] 固定 + 三批仍在 48 以内", W.SUB_FIXED_N + plan479.pend + plan479.snap + plan479.restore <= W.SC.SCAN_SUB, String(W.SUB_FIXED_N + plan479.pend + plan479.snap + plan479.restore));

const lock479 = new W.CronLock();
ok("[479] 第一次 claim 成功", lock479.claim(1000) === true);
const token479 = lock479.heldAt;
ok("[479] 未超时不可重复 claim", lock479.claim(2000) === false);
ok("[479] 超过 CRON_STALE_MS 可以接管", lock479.claim(1000 + W.SC.CRON_STALE_MS + 1) === true);
lock479.release(token479);
ok("[479] 被接管后前任的 release 不能清掉新持有者", lock479.heldAt > 0, String(lock479.heldAt));
lock479.release(lock479.heldAt);
eq("[479] 自己那一轮 release 正常生效", lock479.heldAt, 0);

// ---- [480] 日界结转未上报增量 / 额度类别只剩两类 ----
W.cntDelta();   // 先把基线推平，下面的差值才只属于本组
W.cnt("dlStall");
W.cnt("dlStall");
W.COUNTER.day = "1999-01-01";   // 伪造「上一次滚动在很久以前」
const d480 = W.cntDelta();
eq("[480] 跨天时未上报的增量被结转而不是丢弃", d480.dlStall, 2);
ok("[480] 滚动后日期是今天", W.COUNTER.day !== "1999-01-01", String(W.COUNTER.day));
eq("[480] 结转后基线归零（下次增量从 0 起算）", W.COUNTER.sent.dlStall, 2);
eq("[480] 额度类别只剩两类", W.BUDGET_KINDS.length, 2);
eq("[480] 快照键也只有两类", Object.keys(new W.BudgetLedger("cron").snapshot().used).join(","), "connect,sub");
eq("[480] 请求形态仍是 4 条腿 + 6 次子请求", [new W.BudgetLedger("request").cap("connect"), new W.BudgetLedger("request").cap("sub")], [4, 6]);
eq("[480] 不限额账本两个类别都是 MAX_SAFE_INTEGER", [W.BudgetLedger.unlimited().cap("connect"), W.BudgetLedger.unlimited().cap("sub")], [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER]);

// ---- [481] 无中继的隧道探测必须走直连实现（子请求要进账本） ----
const tunnelSrc481 = fs.readFileSync("src/core/transport.ts", "utf8");
ok("[481] 无中继时委派给 GatewayFetchTransport", tunnelSrc481.includes("if (!relay) return new GatewayFetchTransport().probe(host, \"\", path, timeoutMs, gate);"), "隧道实现对空中继仍然自己 new Client");
ok("[481] 委派发生在拆地址之前（不再构造无人接管的 dial）", tunnelSrc481.indexOf("if (!relay) return new GatewayFetchTransport()") < tunnelSrc481.indexOf("const dial = () => gate.openSocket(relayHost, relayPort);"), "两段顺序不对");
ok("[481] 走到 Client 时 forceTunnel 恒为真", tunnelSrc481.includes("forceTunnel: true") && !tunnelSrc481.includes("forceTunnel: !!relay"), "仍以 relay 真假决定是否强制隧道");
// 行为：给一个会抛哨兵的假闸门，直连腿必须走到 gate.fetch（旧实现会退回原生 fetch，拿不到这个 err）
const gate481 = { calls: 0, fetch: async () => { gate481.calls += 1; throw new Error("gate stub481"); } };
const out481 = await new W.TunnelFetchTransport().probe("example.com", "", "/", 120, gate481);
eq("[481] 空中继也记了一笔子请求", gate481.calls, 1);
ok("[481] 错误来自闸门而不是超时", String(out481.err || "").includes("gate stub481"), String(out481.err || "(none)"));

// ---- [482] 抖动必须有值：首笔偏差不能被丢弃，折算用平均绝对偏差的系数 ----
const statSrc482 = fs.readFileSync("src/nodes/stat.ts", "utf8");
const scoreSrc482 = fs.readFileSync("src/nodes/score.ts", "utf8");
ok("[482] 抖动是纯 EWMA（0 不再是「未初始化」）", statSrc482.includes("s.pSumSq = s.pSumSq * 0.6 + devMs * 0.4;"), "仍带「0 视为未初始化」的三角，抖动永远起不来");
ok("[482] 折算系数是 1.2533 且有名字", scoreSrc482.includes("const MAD_TO_SIGMA = 1.2533;") && scoreSrc482.includes("s.pSumSq * MAD_TO_SIGMA"), "仍用 1.4826 裸数字");
reset();
node("jf2:443", { tcp: 100 });
W.NodeStatsTable.nsLatency("jf2:443", 100);
W.NodeStatsTable.nsLatency("jf2:443", 100);
eq("[482] 平稳样本抖动为 0", Math.round(W.scoreParts("jf2:443", "lat").jitMs), 0);
W.NodeStatsTable.nsLatency("jf2:443", 300);
const jitA482 = W.scoreParts("jf2:443", "lat").jitMs;
ok("[482] 一次 3 倍延迟就让抖动起来（且只吃 0.4 权重）", jitA482 > 20 && jitA482 < 160, jitA482.toFixed(1));
W.NodeStatsTable.nsLatency("jf2:443", 200);
const jitB482 = W.scoreParts("jf2:443", "lat").jitMs;
ok("[482] 抖动随新样本回落（EWMA 会收敛，不是单调累积）", jitB482 > 0 && jitB482 < jitA482, `${jitA482.toFixed(1)} -> ${jitB482.toFixed(1)}`);

// ---- [483] 过期行不许复活 / 仪表不许把过期当新鲜 / DO 环读对实例 ----
W.FAM.clear();
const ft483 = 1_000_000;
W.FAM.note("fam.t", 6, false, ft483);
W.FAM.note("fam.t", 6, false, ft483 + 1);
eq("[483] TTL 内继续累加", W.FAM.rate("fam.t", 6, ft483 + 2).n, 2);
W.FAM.note("fam.t", 6, true, ft483 + W.EG_TTL + 10);
eq("[483] 过期后的第一条样本从头计数", W.FAM.rate("fam.t", 6, ft483 + W.EG_TTL + 11).n, 1);
eq("[483] 过期后的第一条样本计入成功率", W.FAM.rate("fam.t", 6, ft483 + W.EG_TTL + 11).r, 1);

W.PS.clear();
W.PS.note("snap.t", "203.0.113.9", true, Date.now() - W.PS_TTL - 60000);
eq("[483] 过期行不进 snap", W.PS.snap("snap.t").length, 0);

W.CAP.clear();
const ct483 = 2_000_000;
for (let i = 1; i <= 20; i += 1) W.CAP.note("198.18.9." + i, 100, ct483);
W.CAP.note("203.0.113.77", 5000, ct483);
W.CAP.note("203.0.113.77", 5000, ct483);
eq("[483] 两次一致取样确认上限", W.CAP.capOf("203.0.113.77", ct483), 2);
W.CAP.note("203.0.113.77", 900000, ct483 + W.CAP_TTL - 1000);
eq("[483] 确认过的上限按确认时刻过期", W.CAP.capOf("203.0.113.77", ct483 + W.CAP_TTL + 1), 1);

const rm483 = fs.readFileSync("src/route/read-models.ts", "utf8");
ok("[483] 连接环读主 uuid 的 DO", rm483.includes("meterRing<ClRec>(env, PEND.id(env) || id"), "仍用路径里的 uuid 读环，多 uuid 部署下永远是空表");
const dn483 = fs.readFileSync("src/routes/debug-nets.ts", "utf8");
ok("[483] 批数表读主 uuid 的 DO", dn483.includes("(env, PEND.id(env) || id, \"https://meter/vt\""), "同上");
const pi483 = fs.readFileSync("src/routes/proxyip.ts", "utf8");
const rb483 = pi483.slice(pi483.indexOf("private async rebuildPool"), pi483.indexOf("private async refreshPool"));
ok("[483] ?rebuild=1 先鉴权再清零", rb483.includes("adminOnly") && rb483.indexOf("adminOnly") < rb483.indexOf("POOL_MEMORY.builtAt = 0;"), "未授权请求能触发一轮重建");
ok("[483] 手动刷新节流是跨请求状态", pi483.includes("POOL_MEMORY.manualAt") && !pi483.includes("this.lastManualAt"), "节流挂在每请求新建的实例上，判据恒成立");
const rp483 = fs.readFileSync("src/routes/region-panel.ts", "utf8");
const sc483 = rp483.slice(rp483.indexOf("private async probeSite"), rp483.indexOf("private async probeBatch"));
ok("[483] sitecheck 也走 60 秒节流", sc483.includes("QUALITY.recheckReady(ck, 60_000)"), "sitecheck 漏了节流，可无限触发 DO 往返与中继拨号");
const ops483 = fs.readFileSync("src/route/ops-rows.ts", "utf8");
eq("[483] 两个 DO 读点都判状态码", (ops483.match(/if \(!r\.ok\) throw new Error\("meter cnt "/g) || []).length, 2);
const ftab483 = fs.readFileSync("src/facts/fact-table.ts", "utf8");
ok("[483] 基类注释指向 load 合并判据", ftab483.includes("各自覆盖 `load()` 的合并判据"), "注释仍说 accept()");
const pss483 = fs.readFileSync("src/facts/psfacts.ts", "utf8");
ok("[483] PS_BATCH 注释不再声称与子请求预算有关", pss483.includes("一次 POST 的车身上限"), "量纲错");

/* [484] 第 40 轮：轮转与口径 */
{
  const cn484 = fs.readFileSync("src/routes/cron.ts", "utf8");
  const dns484 = cn484.slice(cn484.indexOf("const all = [...RELAY_DEMAND.entries()]"), cn484.indexOf("for (const h of hosts)"));
  ok("[484] dns 批按 30 分钟桶轮转起点", dns484.includes("Math.floor(now / 1_800_000) % all.length"), "固定取插入序前 2 个，查不出 AAAA 的站点会长期占槽");
  ok("[484] 轮转后仍只探 DNS_BATCH 个", dns484.includes(".slice(start).concat(all.slice(0, start)).slice(0, DNS_BATCH)"), "轮转不能放大每轮预算");
  ok("[484] 没答上来要计数", cn484.includes('else cnt("dnsNoAnswer")'), "答不上来与还没探过在仪表上是同一件事");
  W.cntDelta();
  W.cnt("dnsNoAnswer", 2);
  eq("[484] dnsNoAnswer 已登记进计数器", W.cntDelta().dnsNoAnswer, 2);

  const three484 = [
    { id: "u-484-a", pwd: "p", note: "a", enabled: true, managed: true },
    { id: "u-484-b", pwd: "p", note: "b", enabled: true, managed: true },
    { id: "u-484-c", pwd: "p", note: "c", enabled: true, managed: true },
  ];
  const stat484 = { up: 1, down: 2, todayUp: 0, todayDown: 0 };
  const admCut484 = W.renderAdmin(new URL("https://edge.example.com/admin"), { list: three484 }, { "u-484-a": stat484 }, "", 1);
  ok("[484] 截断的人数不算读失败", admCut484.includes("另有 2 个用户本次未取用量") && !admCut484.includes("没读到用量"), "把刻意跳过的人算成读取故障，这个数字永远非零、真故障反而看不出来");
  const admAll484 = W.renderAdmin(new URL("https://edge.example.com/admin"), { list: three484 }, {}, "");
  ok("[484] 真没读到仍报读失败", admAll484.includes("3 个用户这次没读到用量"), "缺省参数要保留旧口径");

  const rp484 = fs.readFileSync("src/routes/region-panel.ts", "utf8");
  ok("[484] ?site= 与首屏同一优先级", rp484.includes('targetHost: String(target || me?.targetHost || "")'), "data 视图按存值回填、首屏按 ?site= 显示，保存下去与屏幕不一致");

  const dn484 = fs.readFileSync("src/routes/debug-nets.ts", "utf8");
  const rb484 = dn484.slice(dn484.indexOf("private relayBlocked"), dn484.indexOf("out.sort((a, b) => b.left - a.left)"));
  ok("[484] 封锁中继不凭空补端口", rb484.includes("node: v.channel.slice(2),") && !rb484.includes('+ ":443"'), "通道键里没有端口，拼出来的地址既不是真实端口也无法从键反推");
}

/* [485] 第 41 轮：失败的回填不许写进用量缓存 */
{
  const dbg485 = fs.readFileSync("src/routes/debug.ts", "utf8");
  ok("[485] 只在 DO 回成功时刷新缓存", dbg485.includes("if (seedOk) METER_CLIENT.cache.set(id, { v: seeded"), "DO 回 500 时错误体会被当用量缓存 15 秒，读数显示成 0");
  ok("[485] 响应里说明有没有刷新缓存", dbg485.includes("cached: seedOk"), "调用方分不清「缓存已刷新」与「这次只拿到错误体」");
  const unguarded485 = dbg485.split("METER_CLIENT.cache.set(").length - 1;
  eq("[485] 这条路径只有一处缓存写入", unguarded485, 1);
}

/* [486] 第 41 轮：事实明细跨 isolate、用量读失败、补救链的两条硬边界、SOCKS5 迟到 socket */
{
  // 349：eg 行必须带着明细跨 isolate（只听 i/f/at 会让「探测结论权威」标记消失）
  const now486 = 1_700_000_000_000;
  const out486 = W.factsOut(
    {
      vt: {},
      hl: {},
      eg: { "45.1.2.3": { f: 4, at: now486, pt: 500, p: 1, x: "node", q: 2, xp: 3, cc: "hk" } },
      ps: {},
      dead: {},
      blk2: {},
      dns: {},
    },
    now486,
  );
  const eg486 = out486.eg[0] || {};
  eq(
    "[486] eg 明细跟着行一起跨 isolate",
    [eg486.pt, eg486.p, eg486.x, eg486.q, eg486.xp, eg486.cc].join(","),
    "500,1,node,2,3,hk",
  );

  // 355：快照键名必须等于表的 kind（读 snap().blk 的代码永远拿到 undefined）
  ok("[486] 快照键名与真实表名一致", Object.keys(W.FactsStore.snap()).includes("blk2"), "写 blk 会让读 snap().blk 的代码永远拿到 undefined");
  const fss486 = fs.readFileSync("src/facts/factsstore.ts", "utf8");
  ok("[486] SnapView 不再声明 blk", !fss486.includes("blk: unknown") && fss486.includes("blk2: unknown"), "类型撒谎比缺字段更难查");

  // 350：读失败不许把过期旧值重新盖上时间戳
  const failEnv486 = {
    METER: { idFromName: (n486) => n486, get: () => ({ fetch: async () => new Response("{}", { status: 500 }) }) },
  };
  W.METER_CLIENT.cache.clear();
  W.METER_CLIENT.cache.set("u486", { v: { ok: 7 }, t: Date.now() - 60_000 });
  const got486 = await W.meterGet(failEnv486, "u486");
  eq("[486] 读失败仍把旧读数交出去显示", got486 && got486.ok, 7);
  const cached486 = W.METER_CLIENT.cache.get("u486");
  eq("[486] 读失败不把旧值重新盖上时间戳", cached486 ? cached486.v : "missing", null);
  ok("[486] 读失败要能看见", (W.COUNTER.values.meterGetFail || 0) > 0, "catch 里零计数时 DO 抖动在面板上完全看不见");

  // 351：补救链不能越过「非 CF 不转发」与「点名出口不换」两条边界
  const at486 = fs.readFileSync("src/proxy/attacher.ts", "utf8");
  ok("[486] 挂载器知道本次点名了出口", at486.includes("pinOnly?: boolean;"), "没有这个字段，补救链无从判断能不能换出口");
  ok("[486] 非 CF 与点名出口都不换中继", at486.includes("const noRetry = !conn.cf || !!o.pinOnly;"), "一次 0 字节关闭会继续花 2~3 个 connect 去试必败路径，还会静默换掉用户点名的出口");
  ok("[486] 非 CF 跳过换中继要计数", at486.includes('if (!conn.cf) cnt("noRelayNonCf");'), "否则面板上看不出补偿链在赔 connect 名额");
  const sess486 = fs.readFileSync("src/proxy/session.ts", "utf8");
  ok("[486] 会话把点名状态传下去", sess486.includes("pinOnly: !!(this.pinnedNode || this.socksNode)"), "?node= / ?s5= 之外一律允许换中继");

  // 352：SOCKS5 建连超时后必须关掉迟到的 socket（并发名额全局只有 6 个）
  const bio486 = fs.readFileSync("src/core/budgeted-io.ts", "utf8");
  ok("[486] SOCKS5 建连保留 pending 句柄", bio486.includes("const pending = gate.openSocket("), "withTimeout 只是不再等，迟到 connect 连上后会一直占着名额");
  ok("[486] 超时后关掉迟到 socket", bio486.includes(".then((late) => {"), "全仓另外四处建连点都关了，只有 ?s5= 这条漏了");

  // 353：DNS 侧要分清「额度用尽」与「DoH 自己失败」
  const dns486 = fs.readFileSync("src/proxy/dns.ts", "utf8");
  ok(
    "[486] DNS 失败按原因分别计数",
    dns486.includes('if (isBudgetExhausted(e)) cnt("dnsBudget");') && dns486.includes('else cnt("dnsFail");'),
    "把 5 秒 DoH 超时也记成额度用尽，等于把真实故障藏进「省着用」的仪表里",
  );

  // 354：从未有写入端的 /stage 端点退场
  const md486 = fs.readFileSync("src/store/meter-diagnostics.ts", "utf8");
  ok("[486] 没有写入端的诊断端点退场", !md486.includes("pstage") && !md486.includes("/stage"), "恒回 null 的端点会让人以为「探过、没问题」");
  ok("[486] 分派器不再要 DO 状态", md486.includes("async run(pathname: string, url: URL): Promise<Response | null>"), "唯一消费者走了之后这个形参就是死参数");

  // 347：账本解不开时也要按票数自救读回分片（否则一次 save 就把七张事实表清零）
  const met486 = fs.readFileSync("src/store/meter.ts", "utf8");
  eq("[486] 两条读取路径都走自救", met486.split("await this.loadShards(-1);").length - 1, 2);

  // 348：首份用量快照必须先建出骨架，否则「键不存在 ⇒ 不写 ⇒ 键永远不存在」自锁
  const cron486 = fs.readFileSync("src/routes/cron.ts", "utf8");
  ok("[486] 快照读取交给下游分辨缺失与失败", cron486.includes("this.plan.snap, snap ?? undefined)"), "null 同时表示「还没有」与「读失败」时，首份快照永远建不出来");
}
/* [487] 第 42 轮：CF 目标不再对同一批 A 记录拨两遍；conn.node 与 via/cf 一样只经 stamp() 写 */
{
  const dialSrc487 = fs.readFileSync("src/proxy/dial.ts", "utf8");
  const dialerSrc487 = fs.readFileSync("src/proxy/dialer.ts", "utf8");
  ok("[487] dial 有 v4Done 形参", dialSrc487.includes("export async function dial(host: string, port: number, quota: BudgetedIO, v4Done = false)"), "没有这个开关，CF 目标的 IPv4 会被拨两遍");
  ok("[487] v4Done 跳过重复的 dial4", dialSrc487.includes("if (!v4Done && port === 443"), "同一批 A 记录连两次白吃 2~3 个并发 connect 名额");
  ok("[487] 直连兜底把 cfHost 传下去", dialerSrc487.includes("dial(host, port, o.budget, cfHost)"), "dialer 已拨过 dial4 却没告诉 dial，开关等于没有");

  // D358：proxy 层不许直接写 conn.node（与 via/cf 同一个盖章点）
  const region487 = fs.readFileSync("src/proxy/region.ts", "utf8");
  const fallback487 = fs.readFileSync("src/proxy/fallback.ts", "utf8");
  const arch487 = fs.readFileSync("tools/check-arch.js", "utf8");
  eq("[487] region 不再直写 node", region487.split(/\.node\s*=(?!=)/g).length - 1, 0);
  eq("[487] fallback 不再直写 node", fallback487.split(/\.node\s*=(?!=)/g).length - 1, 0);
  ok("[487] stamp 承担 node 写入", region487.includes("stamp(conn, { node:") && fallback487.includes("stamp(st, { node:"), "散落的写入点正是上次漏写 cf 的根因");
  ok("[487] 门禁覆盖 node 字段", arch487.includes("const nodeWrite = src.match(/\\.node\\s*=(?!=)/m)"), "没有门禁时新的直写点会悄悄回来");
}
/* [488] 第 43 轮：tfb 连通观测按 host:port 写（面板/订阅读同形）；缓存注释口径；首帧僵尸字段退场 */
{
  const tfb488 = fs.readFileSync("src/route/tfb.ts", "utf8");
  const rm488 = fs.readFileSync("src/route/read-models.ts", "utf8");
  const sub488 = fs.readFileSync("src/views/sub-common.ts", "utf8");
  const proto488 = fs.readFileSync("src/proxy/protocol.ts", "utf8");
  const sess488 = fs.readFileSync("src/proxy/session.ts", "utf8");
  // D359：写端必须用 row.relay（host:port），判定的裸 ip 不能混进观测键
  ok("[488] tfb 观测按 host:port 写", tfb488.includes("CONN_OBS.note(ISOLATE.colo, row.relay, host,"), "裸 ip 写入会让面板/订阅的 r.key 永远命中不了");
  ok("[488] tfb 判定仍按裸 ip", tfb488.includes("VT.setState(host, ip === \"direct\" ? \"d\" : \"r:\" + ip, 2, 1)"), "判定键是 r:<ip>，不能跟着改成 host:port");
  ok("[488] 面板按 r.key(host:port) 读", rm488.includes("CONN_OBS.get(coloNow, r.key, \"@reach\", now)") && rm488.includes("CONN_OBS.rttOf(coloNow, r.key, target, now)"), "读写同形才看得见 tfb 结果");
  ok("[488] 订阅也按 host:port 读", sub488.includes("CONN_OBS.rttOf(ISOLATE.colo || \"\", `${n.h}:${n.p}`"), "这是写端必须带端口的反证");
  // D360：注释寿命与实现一致
  ok("[488] 缓存注释写 30 秒", rm488.includes("JSON 文本缓存（30 秒") && !rm488.includes("JSON 文本缓存（5 秒"), "注释写 5 秒、实现 30000ms 会误导维护");
  // D361：FirstFrame.bad 僵尸字段退场（src 内零消费），注释改为实情
  eq("[488] FrameResult 失败分支不再声明 bad", proto488.split("bad: boolean").length - 1, 0);
  eq("[488] FirstFrame.read 不再赋 bad", proto488.split("bad: true").length - 1, 0);
  ok("[488] 注释写明失败一律 400", proto488.includes("失败一律由调用方回 400 并记 noAuth"), "协议错与鉴权失败不做分流，别再留假契约");
  ok("[488] parseHead 不读 bad", !sess488.includes("r.bad"), "会话层从没消费过这个字段");
}
/* [489] 第 45 轮：康复撤 pending / 用户表单键提交 / 删残片失败不双计 / VT 重发封顶 */
{
  // D362：行被容量淘汰后 forget() 为 false，但 pending 仍必须撤掉
  const deadSrc489 = fs.readFileSync("src/facts/deadfacts.ts", "utf8");
  const note489 = deadSrc489.slice(deadSrc489.indexOf("note(ip: string"));
  ok("[489] 康复无条件 unpend", note489.indexOf("this.unpend(ip)") < note489.indexOf("if (this.forget(ip))"), "先 forget 再 unpend 会在容量淘汰后漏撤证据");
  W.DEAD.clear();
  const t489 = Date.now();
  for (let i = 0; i < 260; i++) {
    const ip = "10.0." + Math.floor(i / 256) + "." + (i % 256);
    W.DEAD.note(ip, false, t489);
    W.DEAD.note(ip, false, t489);
  }
  const evicted489 = "10.0.0.0";
  ok("[489] 首行已被容量淘汰", W.DEAD.size() <= 256);
  W.DEAD.note(evicted489, true, t489);
  const delta489 = W.DEAD.delta().map((r) => r.i);
  eq("[489] 康复行不再上报", delta489.includes(evicted489), false, "旧代码 forget 返回 false 就跳过 unpend，作废证据仍会同步出去");
  W.DEAD.clear();

  // D363：表与版本同值提交，重启读回一致；老布局 u+uv 仍可读
  const store489 = new Map();
  let restore489;
  const state489 = {
    storage: {
      get: async (k) => store489.get(k),
      put: async (k, v) => { store489.set(k, v); },
      delete: async (k) => { store489.delete(k); },
      list: async () => new Map(store489),
      setAlarm: async () => {},
      deleteAlarm: async () => {},
    },
    blockConcurrencyWhile: (fn) => { restore489 = fn(); },
  };
  const m489 = new W.Meter(state489, { kek: "" });
  await restore489;
  await m489.replaceUsers([{ id: "11111111-1111-1111-1111-111111111111", pwd: "", note: "a", enabled: true, managed: true }]);
  const rec489 = JSON.parse(store489.get("u"));
  eq("[489] 用户表单键带版本", rec489.ver, 1);
  eq("[489] 用户表单键带表", rec489.list.length, 1);
  eq("[489] 旧 uv 键已清理", store489.has("uv"), false);
  restore489 = undefined;
  const m2_489 = new W.Meter(state489, { kek: "" });
  await restore489;
  eq("[489] 重启后表一致", m2_489.listUsers().length, 1);
  eq("[489] 重启后版本一致", m2_489.usersVersion(), 1);
  store489.clear();
  store489.set("u", JSON.stringify([{ id: "22222222-2222-2222-2222-222222222222", pwd: "", note: "b", enabled: true, managed: true }]));
  store489.set("uv", 7);
  restore489 = undefined;
  const m3_489 = new W.Meter(state489, { kek: "" });
  await restore489;
  eq("[489] 老布局表可读", m3_489.listUsers().length, 1);
  eq("[489] 老布局版本可读", m3_489.usersVersion(), 7);

  // D364：单键已落盘后删残片失败不能让调用方判成写失败（否则 pend 重发 ⇒ 双计）
  const st489 = {
    put: async () => {},
    delete: async (k) => { if (k.startsWith("f")) throw new Error("prune failed"); },
  };
  let threw489 = false;
  let fs489 = -1;
  try {
    fs489 = await W.saveState(null, st489, { c: {}, g: {}, s: {}, e: [], cl: [] });
  } catch (e) {
    threw489 = true;
  }
  eq("[489] 删残片失败不抛", threw489, false);
  eq("[489] 删残片失败仍返回单键", fs489, 0);
  ok("[489] 删残片失败有计数", (W.COUNTER.values.shardPruneFail || 0) > 0);

  // D365：pending 异常膨胀时重发也要受 60 行上限
  W.VT_SYNC.pending.clear();
  W.VT_SYNC.sent.clear();
  for (let i = 0; i < 61; i++) W.VT_SYNC.pending.set("s" + i + ".com|r:1.1.1.1", { s: 2, t: Date.now() + 100000 });
  eq("[489] pending 重发封顶 60", W.vtDelta().length, 60);
  W.VT_SYNC.pending.clear();
  W.VT_SYNC.sent.clear();
}
// —— [490] 第 46 轮：扫描游标 / seed 质量 / switchTo / IPv6 入口 / 排行缓存作废 ——
{
  // D366：大池回绕时环形取批，开头节点不能被系统性跳过（结构锁，避开真实 connect）
  const scan = fs.readFileSync('src/px/scan.ts', 'utf8');
  ok('[490] 扫描游标按环形下标取批', scan.includes('src[(idx + i) % src.length]'));
  ok('[490] 游标按实际取到的条数推进', scan.includes('POOL_MEMORY.cursor = (idx + batch.length)'));
  ok('[490] 不再用截断的 slice 取批', !scan.includes('src.slice(idx, idx + scanN)'));
  // D367：批量补码搭车写纯 IP 质量，seed 打包必须按 host:port → host 回落读
  const seedStore = new W.SeedStore();
  W.QUALITY.note('366.example', { level: 2, at: Date.now() });
  const packed366 = seedStore.packName('366.example:443');
  eq('[490] seed 携带纯 IP 键质量', packed366.q && packed366.q.level, 2);
  W.QUALITY.rows.delete('366.example');
  // D368：自愈换游标必须走 switchTo（previous / switchedAt 同步更新）
  const pick366 = new W.SitePick();
  W.NODE_MEMORY.alive.clear(); W.CANDS.reset();
  W.SELECTION_MEMORY.current = { lat: 'dead:443', tput: '' };
  W.SELECTION_MEMORY.previous = { lat: 'older:443', tput: '' };
  W.SELECTION_MEMORY.switchedAt = { lat: 1, tput: 0 };
  node('live490:443', { ok: 5 });
  const cursor366 = pick366.syncCursor('lat');
  eq('[490] 自愈后的游标', cursor366, 'live490:443');
  eq('[490] 自愈写入 previous', W.SELECTION_MEMORY.previous.lat, 'dead:443');
  ok('[490] 自愈刷新 switchedAt', W.SELECTION_MEMORY.switchedAt.lat > 1);
  // D369：IPv6 字面量不再被 split(':') 拆坏（IPv4 旧输入保持逐字不变，golden 已锁）
  const n369 = W.loadNodes({ nodes: '[2606:4700::1111]:443:tls:cf' }, 'h.example');
  eq('[490] 方括号 IPv6 主机', n369[0].host, '2606:4700::1111');
  eq('[490] 方括号 IPv6 端口', n369[0].port, 443);
  ok('[490] 方括号 IPv6 tls', n369[0].tls === true);
  const n369b = W.loadNodes({ nodes: '2606:4700:4700::1111' }, 'h.example');
  eq('[490] 裸 IPv6 主机', n369b[0].host, '2606:4700:4700::1111');
  // D370：CUSUM 冻结/解冻必须同时清站点排行缓存（代际号挡不住 30 秒时间戳缓存）
  const stat = fs.readFileSync('src/nodes/stat.ts', 'utf8');
  ok('[490] CUSUM 分支清排行缓存', /cusumSum > SC\.CUSUM_H[\s\S]{0,220}NODE_MEMORY\.rankCache\.clear\(\)/.test(stat));
  ok('[490] 解冻分支清排行缓存', /if \(wasCool\) \{[\s\S]{0,120}NODE_MEMORY\.rankCache\.clear\(\)/.test(stat));
  reset();
  node('hz490:443', { tcp: 100, pSum: 100, msLocal: 100 });
  W.NODE_MEMORY.rankCache.set('x.com|lat', { t: Date.now(), v: [] });
  W.NodeStatsTable.nsLatency('hz490:443', 400);
  W.NodeStatsTable.nsLatency('hz490:443', 400);
  eq('[490] CUSUM 冻结清掉站点排行缓存', W.NODE_MEMORY.rankCache.has('x.com|lat'), false);
  // D371：族探测摘除存活节点时同步清排行缓存
  const fam = fs.readFileSync('src/px/relay-family.ts', 'utf8');
  ok('[490] 族探测摘除清排行缓存', /alive\.delete\(key\);[\s\S]{0,220}rankCache\.clear\(\)/.test(fam));
}
{
  // D372–D385：Round47 批量修复，源码锁保证退化会被立刻发现（行为路径见各自 UI/路由契约组）
  const cli491 = fs.readFileSync('src/views/client/regions.js', 'utf8');
  const pan491 = fs.readFileSync('src/routes/region-panel.ts', 'utf8');
  const adm491 = fs.readFileSync('src/routes/admin.ts', 'utf8');
  const seed491 = fs.readFileSync('src/px/seed.ts', 'utf8');
  const probe491 = fs.readFileSync('src/px/probe.ts', 'utf8');
  const fam491 = fs.readFileSync('src/px/relay-family.ts', 'utf8');
  const score491 = fs.readFileSync('src/nodes/score.ts', 'utf8');
  const budget491 = fs.readFileSync('src/route/budget.ts', 'utf8');
  // D372：补选按钮 dataset.pick 必须带 cc（多一个引号时点击发成 cancel）
  ok('[491] data-pick 带 cc', cli491.includes('data-pick="${cc}"'));
  // D373/D374：risky 必须与 bad 一样显示「风险」，批量/行渲染/单条三处都要认
  eq('[491] risky 映射三处', (cli491.match(/lvl === 'bad' \|\| lvl === 'risky'|out\.level === 'bad' \|\| out\.level === 'risky'|data\.level === 'bad' \|\| data\.level === 'risky'/g) || []).length, 3);
  // D375：批量路径的族结论同时接受 family 与 fam（旧代码只认 family）
  ok('[491] 批量族兼容 fam', cli491.includes('Number(out.family || out.fam || 0)'));
  // D376：保存时删掉旧隐藏 pinnedNodes，否则勾选清空会被服务端回退成旧值
  ok('[491] JS 保存清掉旧 pinnedNodes', cli491.includes("document.querySelectorAll('input[name=pinnedNodes]').forEach(el => el.remove())"));
  // D377：probeTimer 必须真正接住 async IIFE，重入守护才有效
  ok('[491] probeTimer 接住探测 IIFE', cli491.includes('probeTimer = (async () => {') && cli491.includes('finally { probeTimer = null; }'));
  // D378：调试访问器暴露真实存在的 regionSel（旧代码读不存在的 region 会抛 ReferenceError）
  ok('[491] review.region 暴露 regionSel', cli491.includes('get region() { return regionSel; }'));
  // D379/D380：面板已保存节点上限与持久化上限统一到 24
  eq('[491] pinned 上限 24 两处', (pan491.match(/slice\(0, 24\)/g) || []).length, 2);
  // D381：requality 响应同时发 family，批量客户端才能回填族结论
  ok('[491] requality 带 family', pan491.includes('fam: egressFam, family: egressFam,'));
  // D382：未知 op 返回 400，绝不静默 saveUsers
  ok('[491] admin 未知 op 拒绝写', adm491.includes('return new Response("未知操作", { status: 400 });'));
  // D383：全局桶 lastSwitch 取新旧最大值，旧值不再永久压制定时轮换
  ok('[491] seed lastSwitch 取最大', /lastSwitch: Math\.max\([\s\S]{0,260}prev && prev\.lastSwitch \|\| 0/.test(seed491));
  // D384：全局桶 nodes 带 q，冷 isolate 能继承 IP 质量
  ok('[491] seed 全局桶带 q', seed491.includes('cc: n.cc || "", q: n.q }'));
  // D385：builtin 插入也受 POOL_MAX 限制
  ok('[491] builtin 池上限', probe491.includes('if (seen.size >= POOL_MAX) break;'));
  // D386：族探测摘除节点时按 generation 使排行失效
  ok('[491] 族探测失效排行', /alive\.delete\(key\);[\s\S]{0,220}invalidateRanks\(\)/.test(fam491));
  ok('[491] 族探测 90 分钟注释', fam491.includes('90 分钟复验期（FAM_REVERIFY）'));
  // D387/D388：注释漂移（抖动折算系数、探活并发数）与真值保持一致
  ok('[491] MAD 注释 1.2533', score491.includes('MAD×1.2533') && !/MAD×1\.4826/.test(score491));
  ok('[491] PROBE_CONC 注释 4', budget491.includes('SC.PROBE_CONC = 4'));
}
console.log(`\n评分/选择单测：通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
