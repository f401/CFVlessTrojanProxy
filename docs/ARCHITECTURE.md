# proxyx 架构（v7）

> 一句话：**core ← 各业务域 ← routes ← 组装根**，单向依赖；每个域一个目录；热路径不许跨层回调。

## 1 分层

```
core/     util / state / budget-ledger / budgeted-io / transport
          常量、纯计算、isolate 状态、预算记账与 I/O 接口
facts/    事实表、增量账本和判定，不执行 I/O
store/    KV / Meter DO / 增量上报 / 快照 / 加密
nodes/    stat / score / metrics：节点统计、评分与站点画像
px/       pool / probe / selector / scan / regions：候选池与探测
proxy/    protocol / session / dialer / fallback / connection：数据面
route/    read-models / region-config / ops-rows 等读模型和配置规则
views/    sub / panel / stats / admin / regions 等订阅和页面渲染模块
          html 骨架、assets 样式、client 脚本在构建时组合
edge/     auth / respond / types：鉴权、安全头、上下文
routes/   HTTP 与 cron 编排、输入校验和响应
index.ts  组装根：HTTP、WebSocket、cron 分发
```

依赖门禁（`npm run arch`）会拦住：反向依赖、目录级与**文件级**循环依赖、顶层 `let`、单文件 > 560 行、以及**任何 `any`**（`src/` 与 `types/` 一并检查；边界用 `unknown` + 收窄）。
`types/*.d.ts` 里的全局 `declare` 只允许 `WebSocketPair`（Workers 真全局）；其余全局声明会掩盖漏 import，必须用显式 `import`。

依赖图当前是**严格单向**的：`core → facts → store → nodes → px → proxy → route → views → edge → routes`。`ALLOW` 表为空；`npm run arch` 会对全部层做循环检查，任何反向边都会失败。

`facts` 只持有带 TTL 的事实表、增量账本和事务边界。自 7.441 起，策略在 `src/proxy/policy.ts` 中实现，由同层的 `pxhook.ts` 直接引用 `decide()`。`route` 层负责整理展示数据和表单输入。

## 2 一次请求怎么走

```
fetch(request)
 ├─ Upgrade: websocket ──► proxy/session.handleUpgrade
 │                          ├─ protocol.detect/parse      首包鉴权
 │                          ├─ nodes.selector.pick        选节点（站点偏好 → 单层抽样 → 游标兜底）
 │                          ├─ proxy.dial                 direct / node / v6 / proxyip 三级降级
│                          │  （CF 托管目标先确认有没有非 CF 中继：优选 IP 本身就是 CF 边缘，
│                          │    拿它中转到 CF 站只会更慢，见 isCfHost）
 │                          ├─ proxy.tunnel.pipeBack      双向搬运 + 512KB tick 结算
 │                          └─ store.pendAdd               字节进内存账本
 └─ HTTP
     ├─ /health                     routes/health
     ├─ /admin                      routes/admin
     ├─ /<uuid>/{page,cl,sb,ty,...}  routes/subscription
     ├─ /<uuid>/{proxyip,debug}     routes/tools
     ├─ /<uuid>/logs                routes/health（7.438 起 logs 并入 health，同为只读诊断）
     └─ scheduled                   routes/cron（30 分钟一轮；探活默认 ceil(池/4)、上限 min(SCAN_MAX=400, SCAN_SUB=48)；死候选本地记忆后不再占名额）
```

## 3 状态归属

| 归属 | 位置 | 生命周期 |
|---|---|---|
| 节点统计 / 站点画像 | `NODE_MEMORY` / `SELECTION_MEMORY` / `HOSTS`（独立所有者） | isolate |
| 排行缓存 | `NODE_MEMORY.rankCache`（20 秒 + 大池分片） | isolate |
| 候选名单 | `px/seed` ↔ KV `px:seed` | 跨 isolate（只传名字，不传统计） |
| 用量 | `store` PEND → `Meter` DO → KV 快照 | 全局唯一 |
| 加密密钥 | `KEY_BOX`（模块级常量对象） | isolate |

**约定**：任何"写 KV / 打 DO"都必须过时间闸门（`SEED_WRITE_GAP`、`FLUSH_*`、`pendMs`），
不允许按字节触发。当前实测 KV 写 ~60/天、DO 请求 <1k/天。

## 4 构建与门禁

```
tools/tsc.js      tsc（strict:true + noUnusedLocals/Parameters，0 error 才继续）
tools/bundle.js   esbuild → dist/_worker.js（生产）/ dist/_test.js（测试出口）
tools/check-arch.js 分层 / 循环 / 顶层 let / 体积
tools/check-dead.mjs 死导出（导出函数/常量必须在全仓有真实引用）
- tools/check-indent.mjs 缩进（语句不许被顶出所在块；7.237 已补齐 stat.ts 的 305 行与 score.ts 的 176 行，白名单清空、覆盖全仓）
- tools/check-insertorder.mjs 「按插入序」判据（`Object.keys/values/entries(...).slice` 与 `Map.keys().next()` 必须显式按时间排序，或写端先 delete 再 set；允许清单 `tools/insertorder-baseline.json` 逐条写理由，7.177/7.181/7.187/7.215/7.224 五条缺陷都是这个形状）
- tools/check-names.mjs 成员命名（类字段 / 接口成员名 ≤2 字符必须进白名单并写明理由；剩余数量记在 `tools/naming-baseline.json`，只许下降）
tools/doc-audit.mjs 注释 / 类表 / 活文档引用 / 表格列数与反引号 / 文档挂在 import 上 / H6 编号连续 / 版本口径 / JSDoc 类型与签名一致
  · H6 编号必须从 1 连续到最大值（7.231 的第 188 行、7.233 的第 190 行都是漏写，表格语法合法所以没人报）
  · `AGENTS.md` 头部的仓库版本、缺陷数、「差 N 个版本」三者必须与 `src/core/util.ts` 的 `VERSION`、H6 表最大编号对齐
test/*.mjs        协议 186 / 冒烟 30 / 评分 4305 / 页面 31 / 状态 25 断言 + 8 项逐字节 golden（含数据面模拟）；`src` 与 `types` 的 any 数量均为 0
obf/*.js          预处理 + 混淆（Meter 类名保留）
scripts/deploy.sh 一条龙：arch → tsc → bundle → test → golden → obf → PUT
```

测试出口在 `src/test-surface.ts`，只存在于 `dist/_test.js`；生产包只导出 `default` 与 `Meter`。

## 5 不变量（改代码前先读）

1. `export class Meter` 名字不能变（DO 命名空间绑定），混淆器 `reservedNames: ["^Meter$"]`。
2. 18 个绑定名不能变；`env.proxyip` 在混淆阶段会被改写成计算属性。
3. 订阅输出必须逐字节稳定（`test/golden.json`）。
4. 热路径只做"加字节 + 比阈值 + 发送"，其余搬到 tick。
5. 账务只在连接收尾结算一次；`nsOk` 必须由成功连接调用（历史上漏掉过，导致节点表永远 n=0）。
6. DO 存储键 `"a"` 是单键格式，老键 `c/e/s/g` 只读兼容，不要回写。
7. `rg=xx` 是**硬要求**：只在该国节点里选，找不到/连不上就断开，禁止回落到直连或全球节点。
8. 落盘前读旧值（seed / snap / usage）必须用 `kvGetStrict`；读失败要跳过写，不能当空表覆盖。
9. cron 与手动 `?refresh=1` 互斥：`CRON_LOCK` 覆盖整轮 cron，忙时不再排队；
   否则两轮 `cronScan` 会双跑探活、双写 seed、互相覆盖 `poolIdx`。
10. 排行缓存只准用 `NodeStatsTable.invalidateRank()` 作废（它清 `NODE_MEMORY.rankCache`），
    不要手写时间戳 —— 两个模式要一起清，漏一个就会出现「失败后排行不失效」。

## 6 目录之外的约定

- 注释写"为什么"，不写"是什么"。
- 所有跨模块符号必须显式 import；禁止再引入 `ORDER` 之类的隐式顺序。
- 新增端点 = `routes/xxx.ts` 导出一个 `(c: RouteCtx) => Response`，在 `index.ts` 分发处加一行。

## 7 评分 v2（读时衰减 + 加权吞吐）

评分是纯计算：`nodes/score.ts` 的 `scoreParts(k, mode)` 同时供排序与面板使用，
`costOf()` 只是取 `.score`。四个维度各有独立语义：

| 维度 | 存什么 | 怎么用 |
|---|---|---|
| traffic | `okW` / `failW`（真实连接） | Beta 后验均值 `pFailRisk`，以及可用性门槛 |
| latency | `tcp`/`tls` EWMA、探活 `pN` | `confL = 1−e^(−(pN+okW)/4)`，向 `alive.ms` 先验收缩 |
| throughput | 加权直方图 `hist`、`sumW`、`sumW2`、`recentBytesW`、`lastSampleAt` | `confB` 由**有效窗口数** `nEff=sumW²/sumW2` 决定，不看连接数 |
| stall | `stallMs`/`runMs` | `pStall=(stall+50)/(run+1000)` |

关键点：

1. **读时衰减**：存储值是"上次写入时刻"的权重，`effView()` 按 `2^(−age/HL)` 折算出当前有效值；
   读分不修改状态，空闲节点会自己变旧。`HL=6h`。
2. **吞吐准入**：`nEff≥3`、`recentBytesW≥3MiB`、样本 ≤24h 三者同时满足才有 `confB`；
   累计 `bytesDown` 只用于展示，不能复活旧样本。
3. **权重**：每个窗口 `w=min(1,bytes/512KiB)×min(1,dt/1s)`，单连接累计封顶 4，
   一条长连接刷不出"高置信度"。
4. **seed 只是候选名单**（v6.35）：KV `px:seed` 只存 `{k,h,p,cc}`，没有任何统计；
   每个 isolate 的最优节点可能不同，跨 isolate 的传统计会把别人的体感当成本机样本。
5. **站点画像**：`hostKey(host)` 是唯一索引，读写都用它；`lat` 用 TTFB，`tput` 必须有站点级
   `bps` 样本，没有就回退全局同模式分，不允许拿 TTFB 冒充吞吐。站点画像**不出本 isolate**。
6. **门槛**：只有 `N≥8` 且 Wilson 下界 <0.4 才硬排除，其余靠 `pFailRisk` 软惩罚，
   避免小样本一两次失败就出局。
7. **风险先验**：`pMean=α/(α+β)`，α=α0+failW、β=β0+okW；溢价 `0.5·√var·(1−e^(−N/4))`
   随样本量才打开 —— **无本地样本时 pFailRisk 恰为 0.1**，不把"未知"当"坏"。
8. **延迟主信号是 ttfb**：`pSum/pSumSq` 存 ttfb 的 EWMA 均值与 **MAD**，
   与探活按 `REAL_W=8 / PROBE_W=2` 份加权；抖动 `MAD×1.4826` 乘 `JIT_W=0.5` 进 lat 分数。
   探活只负责"能不能连上"，不再单独决定延迟。用 MAD 而不是方差：一条 5 秒的怪连接
   只把 `jitMs` 抬到 ~240 ms，而不是秒级。
8b. **变点检测**：`cus`（延迟，ms 当量）与 `cusB`（吞吐，log2 倍数）两条 CUSUM。
   单条怪样本被 `CUSUM_K=30` 挡掉，连续两条 4 倍慢样本（`CUSUM_H=300`）立刻冻结 60 s；
   吞吐掉到 60% 以下才累积，越线就把直方图按 0.2 缩放并改写 `capBps`。
8c. **目标流量 S**：`?sz=i|s|b`（64 KB / 1 MiB / 16 MiB）把 S 带进 `scoreParts`。
   低延迟窄带节点赢在小请求、高延迟宽带节点赢在批量；默认 160 KB（lat）/ 10 MiB（tput）。
9. **探索**：`pxShadow`（默认 5%）只负责冷启动的第一批样本；之后的分流量由单层抽样器
   （`pickThom`）按"均值 + 排队 − 0.8×σ"决定，两者不叠加。`pxShadow=0` 视为关闭。
   **均值里的传输时间不用全局先验**（6.39）：有 `capBps` 测量就按测量算，没有则按候选表里最快的
   `capMax` 算（`TS_HIER`）—— 16 MB 场景里 40 MB/s 的节点命中率因此从 54% 升到 86%；
   失败代价也随 S 缩放（`failMs = clamp(1.6×base, 400, 20000)`），不再固定 5000 ms。
   排队项 = `S.inflight(k) × 本请求的传输时间`，单连接时为 0；候选数记录在 `S.candN`（`/health.candidates`）。
   抽样池宽度按池子分档（6.38）：`S.candN ≥ 1200` 取前 64，否则取前 32（`TS_K_SMALL`）——
   300~800 池里前 64 名含大量明显更差的节点，收窄后 800 池 1.17x→1.13x；
   2000 池前 64 只占 3%，收窄反而丢掉"可能变好"的候选（1.16x→1.20x）。
10. **排行缓存**：`alive≥24` 时 `candsFor` 用 20 秒的候选表，且**只缓存排序、不缓存可用性**——
    黑名单/冻结每次返回前都会重新过滤；`nsFail`/`freezeNode`/候选池换代会把缓存打掉。
    200 候选实测 0.98ms → 0.15ms。
    **每个模式各记一个写入时间**（`at[lat]` / `at[tput]`）：两模式共用一个 `t` 时，
    后算的那个会给另一个"续命"，20 秒的实际有效期能拖到 40 秒（6.34 修）。
    **池子 ≥1200 时分片重建**（`CAND_SLICE=128`）：每次 `pick` 只算 128 个节点、边算边维护前 224 名，
    一轮算完才换表，2000 候选的 4.1ms 重建被摊成 0.26ms/片（6.38）。
    `invalidateRank()` 只重置时间戳，**表和分片进度都留着**（否则失败密集时半张表 + 循环永远算不完）。
11. **站点吞吐中途采样**：长连接每 60 秒补一个站点级 bps 窗口（≥256KB 才记），
    这类采样只带 `bps`，不计入 `n/ok/bad`，避免把一条长连接算成多条连接样本。
12. **失败三态归因**：`node`（连不上节点）/ `site`（连上了但目标侧拒绝，只加 0.2 权重、不进冷却阶梯）/
    `client`（客户端切网、关页面、取消，完全不记失败、不冻结）。
13. **负载感知**：`S.inflight` 记录每个节点的在途连接；当前节点在途 ≥2 且存在分数 ≤1.5× 的空闲候选时溢出。
14. **采样质量**：窗口内背压时间 >50% 的吞吐样本权重 ×0.3（瓶颈在客户端，不代表节点能力）。
15. **快慢双窗口**：除 6 小时半衰期外，另有 10 分钟窗口的 `pFailFast`，评分取 `max(慢, 快)`；
    窗口内 ≥4 次且失败占比 ≥50% 视为抖动，冷却 5 分钟。
16. **站点偏好门槛**：至少 3 个节点有样本，且首选样本 ≤2 小时，才允许覆盖全局游标。

`/<uuid>/debug?diag=<host>` 与 `/proxyip?why=1` 输出的是同一份分项：
`latencyMs / jitMs / e10Ms / pFailRisk / pStall / capBps / confB / nEff / sampleAgeMs / gate`。

连接级观测：`/<uuid>/debug?cl=1`（本 isolate 按节点聚合，最多 400 个节点；p50/p95 取最近 64 条）与 `&do=1`（DO 环形 60 条聚合记录），
每条含 `t / k / ms / dn / up / ok`；落盘走现有的 `/add` 批次（`body.cl`），不新增请求。
目标流量：`?sz=i|s|b` 随连接声明 S，见 docs/history/评分机制_final.md §2.4。

## 8 代码风格

- 统一由 Prettier 格式化：`printWidth=120`、2 空格、双引号、分号；配置在 `.prettierrc.json`。
- 修改后跑 `npm run format`，再跑 `npm run arch && npm test`。
- 类型边界用 `unknown` + 收窄，仍然禁止 `any`（`npm run arch` 会拦）。
- 目录依赖方向不变：`core ← 业务域 ← routes ← index`；跨层接缝必须登记在 `check-arch.js` 的 `ALLOW` 表。
- 响应头只有 `edge/respond.ts` 一个来源：静态页用 `CSP_STATIC`（无 script-src），管理页用默认
  `SEC_HEADERS`；不要再在路由里手写 `content-type` / CSP。
- 运行参数只有 `core/env-parse.shadowRate` 一个来源：选择器、控制页、`/proxyip` 必须同值，
  未设置时默认 5%，显式 `0` 表示关闭探索。
- 出站目标只走 `checkTarget`：IPv6 必须拆成 8 个 16 位分组后按数值判断，
  不能靠字符串前缀（`0:0:0:0:0:0:0:1`、`::7f00:1` 这类写法能绕过前缀匹配）。
- 落盘前读旧值必须用 `kvGetStrict`：读失败要跳过写，不能把"读不到"当"空表"，
  否则 seed / snap / usage 快照会用空对象覆盖别的 isolate 的数据。

## 9 设计取舍：有状态服务用类，纯计算用函数

- **有状态边界用类**：`IsolateContext`（入口元数据）、`SeedStore`（信誉表）、
  `Selector`（选路策略）、`Meter`（DO 账本）、`Connection`（单连接生命周期）。
- **纯计算保持函数**：`score/hist/net/quota` 与 `views` 渲染。它们无副作用，便于单测，
  也不会在热路径上引入 `this` 和对象分配。
- **不把每个函数都塞进 class**：Workers 每个请求都可能是新 isolate，状态属于
  领域所有者/DO，而不是无状态模块实例；纯函数直接调用比服务定位器更轻。
- **选择器放 `px/`**：它需要“当前中转出口/存活池”，放在中转域后 `nodes` 不再反向依赖 `px`，
  这是 v7 拆环的关键一步。
- **route 层的读模型**：`routes/*` 只做 HTTP 形状（分页、JSON、表单），凡是要把“池子 + 存活表 +
  若干事实表”装配成展示数据的，放 `route/` 下的读模型（`read-models.ts`）。理由：路由文件曾经
  各自动手 import 4–7 层（`debug.ts` 一度 28 个 import），改一张表要动一圈；装配口径收在一处后，
  新增一张事实表只改读模型。缓存跟着读模型走，放进 `routes/` 会造成 `route → routes` 反向依赖。

## 类与职责（OOP 视图）

状态归类的原则：**有跨请求可变状态的东西才配拥有类**；纯函数（编解码、格式化、URL 拼装）保持自由函数，套一层类只是噪音。

| 类 | 文件 | 独占的可变状态 |
| --- | --- | --- |
| `Counter`（`COUNTER`） | `src/core/counter.ts` | 错误/诊断计数账本：键表、计数、当日计数、未送达数四个字段从 `S` 迁入；`cnt`/`cntView`/`cntDelta`/`cntUnsend` 是它的一行委托 |
| `NodeStatsTable` | `src/nodes/stat.ts` | 全局节点统计表，**纯静态方法**：`nsGet()` / `invalidateRank()` 与九个写入（`nsOk`/`nsProbe`/`nsProbeFail`/`nsFail`/`nsSiteFail`/`nsSpeed`/`nsStall`/`nsLatency`/`nsEmptyClose`）；7.360 起不再有模块级 `STATS` 实例 —— 状态全在 `S.nstat`，实例本身就毫无意义。类型 / 派生纯函数 / 观测三块同在一个文件 |
| `CandidateBoard`（`CANDS`） | `src/nodes/score.ts` | 候选表：排行（20 秒缓存 + 大池分片重建）、过滤、挑下一个、取最优；缓存与分片游标是它自己的字段，作废靠 `S.rankGen` 代际号（这样 `nodes/stat.ts` 不必反向 import 本文件） |
| `ScoreModel` | `src/nodes/score.ts` | 一次评分的过程对象（活一次、不跨请求）：构造时取好条目 / 存活项 / 窗口当量，延迟 / 吞吐 / 风险 / 闸门各成一个方法，`parts()` 合成总分；`scoreParts()` 只是 `new ScoreModel(...).parts()` 的一行包装 |
| `stat-view` | `src/nodes/stat.ts` | 派生视图（`effView`/`pFailOf`/`availOf` 等纯函数，同文件） |
| `stat-observe` | `src/nodes/stat.ts` | 九类观测写入（`nsOk`/`nsFail`/`nsLatency`…，同文件） |
| 密钥封装与解封（自由函数 `seal` / `unseal`） | `src/store/crypto.ts` | KV 里的值统一加密后落盘，派生密钥按 kek 指纹缓存。这里原本还有 `Store`/`STORE` 门面，7.357 已整体删除：16 个方法全是薄委托，`src/` 里一个调用点都没有（生产侧一直直接调 `PEND`、`flushSnap`、`readStats` 这些真实入口），留着只会让人以为上层还要经过它 |
| 快照读写（自由函数 `flushSnap` / `writeSnap` / `getSnap` / `usageSnapWrite`） | `src/store/snapshot.ts` | 用量快照的合并写与 TTL 缓存（无跨请求状态要独占，所以没有类）；`writeSnap` 只做编排，读快照 / 全局闸门 / 建骨架 / 合并用量 / 合并延迟 / 落盘各成一个函数；`usageSnapWrite` 同样只编排：读旧值 / 轮转切批 / 逐用户合并 / 搬旧值 / 落盘各成一个函数 |
| `PendingLedger`（`PEND`） | `src/store/pend.ts` | 待上报账本与 flush 定时器：`flush` 只编排（摘批 → 拼体 → 发 → 确认或退回 → 退避），搭车增量由 `PendCarry` 记账（`owner`/`sync`/`rows`） |
| 池子读写（自由函数 `nsOf` / `pxSet` / `flushPx` / `pxGet` / `aliveList` / `cronScan` / `ensurePool` / `commitPool`） | `src/px/pool.ts` | 候选池的读写口：`pool.ts` 只做再导出与「键 → 统计视图」的换算，存活表与探活冷却在 `alive.ts`、一轮维护在 `scan.ts`、代际提交在 `poolgen.ts`。这里原本还有个 `Pool` 类，9 个静态方法全是「转调同名模块函数」，`src/` 里**零调用点**（生产侧直接调那些函数），7.360 已删 |
| `AliveBoard`（`ScanHouse.board`） | `src/px/alive.ts` | 存活表：冷启动从种子名单铺底（四档回退）、裁「重罚」、超 `ALIVE_MAX` 按先删不在池里的再删最慢的收缩、补国家码；无字段（状态全在 `S.alive`），7.350 起由收尾执行器 `ScanHouse` 自己持有、不再有模块级 `ALIVE`，`pxGet()`/`aliveList()` 里按需现造一个 |
| `NodeSnapCache` (`NODE_SNAP`) | `src/store/stats.ts` | 跨 isolate 节点快照的 60 秒本地缓存：`fresh()` 读、`put()` 写（失败只刷新时间）、`reset()` 清；`nodeSnapGet` 仍是自由函数，只是把缓存交给这个实例 |
| `ProbeCooldown` (`COOLDOWN`) | `src/px/alive.ts` | 探活坏点表：`rows` 自己持有，`skip()` 判「暂时跳过」、`bump()` 记连续失败、`sweep()` 先删过期再按 `PROBE_BAD_MAX` 淘汰最久没更新的（现由模块实例 `COOLDOWN` 独占，不再寄存在 `S`） |
| `PoolScan` | `src/px/scan.ts` | 一轮池子维护的**编排**：取池子 → 准入复测 → 探新候选 → 头部复测 → 其余存活项环切刷新 → 裁剪与统计 → 中转实测 → 落盘；顺序只在这一处，三个执行器（`ScanProbe`/`ScanAlive`/`ScanHouse`）与批探活（`probeBatch`）都住在同一个文件里 |
| `ScanProbe` | `src/px/scan.ts` | 新候选扫描：在「还没有结论」的候选里轮转（全都有结论时退回复检没进池的）、按 `PROBE_CONC` 切成段、成功进存活表并记节点统计、同 /24 慢 3 倍以上的排进下一轮复测 |
| `RetestQueue`（`RETEST`） | `src/px/scan.ts` | 待复测队列：`ScanProbe` 写、`ScanAlive` 读、`/proxyip` 展示累计次数；键列表上限 8、每次取 4、去重，不再寄存在 `S` 里 |
| `ScanAlive` | `src/px/scan.ts` | 存活节点复测：准入复测队列（每次 4 条）→ 头部（游标 + 吞吐前 3）→ 其余环切 12 条；只有头部与环切失败记探活失败，复测只做「把延迟拉回来」 |
| `ScanHouse` | `src/px/scan.ts` | 一轮的收尾（存活表读写器由它自己持有，7.350 起不再有模块级 `ALIVE`）：裁存活表（重罚先出、再按 `ALIVE_MAX`）、补国家码、清节点统计表（6 小时无动静 + 75% 硬上限）、中转实测（每轮最多 2 站点 × 4 节点）、seed 落盘（≥55 分钟） |
| `RelayFamilyProbe`（`RELAY_FAMILY`） | `src/px/relay-family.ts` | 中继出口族的直接探测：经中继请求 `icanhazip.com`（回包就是出口地址字面量），`:` 即 v6；只探「族未知」的最多 6 条存活中继，结果写进 `EG`。存在的理由：靠页面尺寸反推 v4 需要 >2 KB 回包、反推 v6 需要历史整页对照，冷 isolate 两条都拿不到 |
| `SourceHealth`（`SOURCES`） | `src/px/probe.ts` | 池子源健康度（连续失败降权、1 小时冷却、不删源） |
| `RawProbe` | `src/px/probe.ts` | 一次原始探测的会话（建连 → 写报文 → 按预算收首段字节）：`open` 负责 sslip.io 回退、`tcpMs`/`elapsedMs` 只在建连时刻上算、`peek` 收够/到点/提前判据三选一退出、`close` 保证迟到连上的 socket 也被关（免费计划全局只有 6 个并发 `connect()`）；两个探测只保留「首段字节怎么判」 |
| `SeedStore` | `src/px/seed.ts` | 跨 isolate 的种子表（只存名字 `{k,h,p,cc}`），纯静态方法（7.360 起无模块级 `SEEDS` 实例，读失败计 `seedReadFail` 的那条路径仍在） |
| `Selector`（`SEL`） | `src/px/selector.ts` | 门面：十个方法各一行委托给三个执行器，本身不再有算法；失败记账器与换节点器都由它自己持有（7.347 起不再有模块级 `FAILS`，7.356 起不再有模块级 `ROTATION`，同一个 `rotation` 实例也交给记账器） |
| `WarmPacer`（`WARM`） | `src/px/warm.ts` | 存活表起搏时钟（`S.aliveAt` 迁入）：5 分钟节流，实例单例 |
| `PickPath`（`SEL.picker`） | `src/px/pickpath.ts` | 编排：地区硬要求（`?rg=`）与 `current` 的偏好顺序；同文件里还有下面两个类，7.345 起它们由门面自己持有（`SEL.picker.site` / `SEL.picker.paths`），模块级不再有 `SITE` / `PATHS` 两个单例 —— 画像与偏好都只在编排的调用栈里存活，拆成三个文件会让「这次为什么换了节点」分散在三处 import |
| `SitePick`（`SEL.picker.site`） | `src/px/pickpath.ts` | 站点画像这一层：`pick` 只做编排，五段各一方法 —— `syncCursor`（游标自愈）、`byProfile`（≥3 条样本、首选不超过 2 小时才覆盖全局）、`byShadow`（冷启动影子）、`bySample`（单层抽样 + 负载溢出）、`leastBad`（全池被罚时的兜底） |
| `ThompsonPicker` | `src/px/ts.ts` | 单层 Thompson 抽样：构造时一次算清「池子大小 → 抽样宽度 → 乐观面 β → 目标流量 → 探活剪枝线 → 池内最快带宽」，`arms()` 逐候选算 σ 与乐观代价，`pickOf()` 按 `TS_BAND` 剪枝后取代价最小；样本不足的臂豁免剪枝（否则「没测过 → 先验慢 → 被剪掉 → 永远没测过」锁死） |
| `PathPrefs`（`SEL.picker.paths`） | `src/px/pickpath.ts` | 偏好过滤：判定层否决、入口族偏好（非 CF 出口优先，1.5x+50ms 带内）、站点通道偏好、拨号重试的「排除已试过」重扫；只读不写（7.345 起不再是模块级单例，由 `SEL.picker` 持有；`PREFS` 那个名字仍归入口偏好） |
| `Rotation`（`SEL.rotation`） | `src/px/rotation.ts` | 什么时候换：最短驻留时间（`dwellOf`）、切走判据、扫描后的观察窗与定时复查；无字段（状态在 `S.curs`/`S.lastSwitch`），7.356 起由 `Selector` 持有并注入给 `FailBook`，模块级 `ROTATION` 已撤 |
| `FailBook`（`SEL.fails`） | `src/px/failbook.ts` | 失败怎么记：节点级失败推进快速失败窗口并重算分数，站点级失败只进站点画像；要切走时调构造注入的 `rotation.maybeSwitch`（7.356 起换节点器由门面持有并传进来，不再引模块级单例） |
| `IpQualityTable`（`QUALITY`） | `src/px/regions.ts` | 节点 IP 质量表（住宅/移动/商企/机房 + good/normal/risky + proxy/vpn 位），按节点键缓存 3 天、单源失败冷却 5 分钟；7.436 起质量探测是自由函数 `qualityOf()`（无字段，按「类拥有状态、函数做计算」不再给实例）；质量结论是客观属性，由 `SeedStore.packName` 搭 seed 便车跨 isolate 传播，`get`/`note`/`snapshot` 供选路与面板读取 |
| `ProbeCoverage`（`COVERAGE`） | `src/px/regions.ts` | 全池探测覆盖账本：记每个节点的 `lastProbeAt`/族，按最旧优先 `pick(keys, max)` 轮转以保证全池都被探过；纯本 isolate 内存，零 KV/DO 写 |
| `ConnObservation`（`CONN_OBS`） | `src/px/regions.ts` | 按机房分桶的连通性观测表（colo\|node\|site → code/rtt/family/ok/at），服务面板的「目标站点延迟」；实测值不跨 isolate，上限 2000 + TTL 6 小时 |
| `DnsCache`（`DNS_CACHE`） | `src/proxy/dial.ts` | DNS 解析缓存：`aaaa`/`v4All`/`aRecord` 三张 Map 从 `S` 迁入，TTL 与上限口径不变；三个 resolve 函数经它读写 |
| `CfHttpState`（`CF_HTTP`） | `src/proxy/cfverdict.ts` | CF 托管探测的在飞去重表（`S.cfHttpFlight` 迁入）：size>200 清空 |
| `Dialer` / `RegionPicker` | `src/proxy/dialer.ts`、`region.ts` | `Dialer.open()` 只分派三段：`classify`（CF 托管识别 + 一次 200ms 的事实预热，决定要不要绕中继）、`viaRelay`（循环骨架：`nextCand` 取候选并判四类跳过 —— 解析为空 / 内网地址 / 已试过 / 边缘中继，`attemptRelay` 只拨一次并记账冷却；名额按真实拨号次数算）、`direct`（CF 托管目标先按 A 记录拨 IPv4）；两条直连都走 `guarded` 的有限等待 |
| `SocketDialer` | `src/proxy/socket-dialer.ts` | 按预算建连，超时后关掉「迟到成功」的 socket（四处手写过的同一条规则，现在只有一份实现） |
| `MeterDiagnostics`（`MeterEndpoints.diagnostics`） | `src/store/meter-diagnostics.ts` | 计量 DO 的诊断端点（stage/tim/iter/burn/burnjs/crypto/tfb/tf）：每个端点一个方法，不落盘、不碰账目；无状态，7.352 起由端点对象自己持有，模块级 `METER_DIAGNOSTICS` 已撤 |
| `MeterState` | `src/store/meter-state.ts` | 账本本体：五件账本 + 七张事实表 + 代号；`adopt()`/`restore()` 把落盘口径逐项映射到内存字段，`parts()` 反着来，`snapshot()`/`rollback()` 供 `/add` 落盘失败时回滚 |
| `MeterAdd` | `src/store/meteradd.ts` | `/add` 的合并器：日计数、错误环、连接观测、判定表、六张事实表、中继存活度、节点快照、用量各一个私有方法，`apply()` 只负责顺序；`FactMerger` 是它的私有成员，不再需要模块级单例 |
| `MeterEndpoints` | `src/store/meter.ts` | 计量 DO 的端点实现：`/add`、`/seed`、`/set` 三个会改账本的（各自处理回滚）与 `/cl`/`/hl`/`/vt`/`/cnt` 四个只读的；诊断端点由它自己持有的 `diagnostics` 分派；`Meter` 只留串行化、落盘与生命周期 |
| `VerdictTable`（`VT`） | `src/facts/verdict.ts` | 判定表（站点 × 通道）：状态机、TTL/上限、弱证据不得冲掉强证据、通配目标拒写；公开类型与 `VT_TTL_MS` 同住这一个文件，调用方直接用 `VT.set(...)`/`VT.bad(...)`（7.300 删掉了十二个同名转发函数） |
| `Judge`（`JUDGE`） | `src/facts/judge.ts` | 判定出口：`onTraffic` 只做编排（事实 → 整页 → 小响应 → 封锁），四段各一方法；7.365 起软记忆交给自己的 `JudgeMemory`，Judge 只做「观测 → 结论」的裁决 |
| `JudgeMemory`（`JUDGE.memory`） | `src/facts/judge.ts` | 判定层软记忆：正/负倾向两张 `TimedMarks` + 整页/小响应三张有界 Map（`bigByHost`/`bigChan`/`smCnt`，7.365 从 `S` 迁入）；`bigDiff` 的 6h 门槛与裁剪口径各只有一份 |
| 运维读模型（`route/ops-rows.ts`） | `src/route/ops-rows.ts` | `/health` 的自述对象与 `/<uuid>/logs` 的三源合并：鉴权、页面键与状态码留在路由，装配口径（拿哪些表、怎么去重、同类噪声限 8 条）只在这里，因此 `routes/health.ts` 与 `routes/proxyip.ts` 都不再 import 任何事实表；后者只留鉴权、管理员动作与 JSON 外壳 |
| `Policy`（`POLICY`） | `src/proxy/policy.ts` | 单点决策与策略分级：三张按站点的内存表（`pin`/`rot`/`seq`）+ 排序链 `neg → pos → score → vAt`；CF 托管目标的分支树按代价四段各自成函数（`cfV6Choice` → `cfColdChoice` → `cfEgressChoice` → `cfEgChoice`），`decideCf` 只编排；7.363 起 `decide()` 排序前显式调 `FactRegistry.housekeep()`，`rankOf` 变纯只读；7.441 起住在 proxy 层并直接导出 `decide()`，调用方 `pxhook` 直接 import，不再有任何注入槽位 |
| `FactRegistry`（静态） | `src/facts/fact-registry.ts` | 判定/封锁表的唯一写入门面：把曾藏在 `rankOf` 里的三条自愈写动作（比例兜底 `VT.setState` / 全死 `VT.clearHost` / `BLK.sweep`）收进 `housekeep(host, relays)`，返回 `FactEffect[]` 供断言；状态仍在 VT/BLK 各自的表里，本类无字段 |
| `RelayHealth`（`HEALTH`） | `src/facts/relay-health.ts` | 中继健康表（sent/pending 语义） |
| `RelayLedger` | `src/facts/relay-ledger.ts` | 中继健康表的两张账本（已同步快照 + 待确认行）：`forget()` 是唯一删除入口，`counts()` 暴露规模以发现表外键 |
| `CronLock` | `src/core/lock.ts` | cron 闸门，纯静态方法：持有时间戳 + `SC.CRON_STALE_MS` 截止；超时接管计 `cronStale`（布尔闩卡死即永久停摆）。7.360 起无模块级 `CRONLOCK` 实例 |
| `TfbBook`（`TFB`） | `src/facts/tfbbook.ts` | 起搏记账（上次开批时间 + 本窗口批数；`sweep` 是唯一清理入口，上限与 `SC.PX_MAX` 同源） |
| `TransportRegistry`（`TRANSPORTS`） | `src/core/transport.ts` | 探测传输的注册表：业务侧只说「要一个能探测的传输」，具体实现（userland TLS / 运行时 fetch / 明文 HTTP·80）由这里决定。7.271 起 `probeTf` 不再写死 tunnelfetch |
| `TunnelFetchTransport` | `src/core/transport.ts` | 用 `tunnelfetch`（userland TLS 1.3）探测，能把 TCP 落到中继上 —— 唯一能回答「这条中继到目标行不行」的实现 |
| `GatewayFetchTransport` | `src/core/transport.ts` | 用运行时自带 `fetch` 探测，只能直连；留着做「同一目标、两条腿」的对照，与上一条并排看才能分清「目标拒绝这个出口族」与「中继不可用」 |
| `Http80Transport` | `src/core/transport.ts` | 明文 HTTP/80 探测：`connect` 到 `<relay|host>:80` 写一条 GET，只读状态行（≤2KB），返回状态码与状态行。最便宜的真实 HTTP 证据（免费计划跑不动 TLS 客户端）。7.361 前它是自由函数 `probeHttp80`（住在一个只做 80 端口探测的文件里，那个文件现在只剩地址解析、已改名 `relay-addr.ts`），与传输层各写一套「可选 relay / 必带超时 / close 要吞异常」的壳 |
| `BoundedMap` | `src/core/table.ts` | 有界「键 → 行」表（容量 + 寿命 + 淘汰顺序）；`RelPerfTable` 与 `TfbBook` 继承的淘汰规则就这一份，7.251 前四处各写一遍，于是出现过「上限判在插入之前」那种偏差 |
| `TimedMarks` | `src/core/table.ts` | 「键 → 标记时刻」的有界表：`mark()` 写一条标记，`on()` 判断还在不在寿命内；`set` 之后才裁（7.227 的单测抓到过 `alive=513`），过期的在 `on()` 里顺手删。7.359 起 `Judge` 的两张表用它，淘汰规则不再各写一遍 |
| `HostProfile`（`HOSTS`） | `src/nodes/metrics.ts` | 站点画像（站点族 × 节点的成败/字节/ttfb/bps）；`markNode()` 只按「取行 `entryOf()` → 过期减半 `decay()` → 计数 `count()` → 采样 `measure()` → 打时间」编排，两张表的上限各自一个方法（`evictHost()` 按族内最近更新淘汰、`evictNode()` 按行内时间淘汰）；`siteKey`/`hostKey`/`hostScore` 与同名薄包装同在此文件 |
| `ErrRing`（`ERRS`） | `src/nodes/errlog.ts` | 错误账本（5 秒去重、10 分钟直方图、限流丢弃计数） |
| 预算分配（自由函数 `planRound`） | `src/route/budget.ts` | 每轮预算分配（准入/复核）：判定额度这一项在 7.149 随 `round.ts` 一起删掉，现在只有 `adm` 与 `cap` |
| `CronRound` | `src/routes/cron.ts` | 一轮 cron 的全部动作（探活 / 族探测 / 热清单 / 事实快照 / 站点批 / 待上报 / seed / 用量回填 / 灾备快照）：`env` / `plan` / `gate` 是字段而不是逐层传参，因为「这一轮用哪份额度」必须只有一个来源 —— 7.567 的 `plan.sub` 就是漏传后算完即丢的 |
| `FactMerger` | `src/store/factmerge.ts` | 把 DO 车身里的五类事实并进本地表：每张表一个私有方法（族号、历史最好、判死行、`|` 键、容量淘汰各不相同），`merge()` 只负责分派 |
| `FactsStore` | `src/facts/factsstore.ts` | 事实表同步，纯静态方法：冷启动合并 → 上行增量 → ack/nack 三段生命周期；内部逐类点名五张表（7.360 起无模块级 `FACTS` 实例） |
| `EgFacts`（`EG`） | `src/facts/egfacts.ts` | 出口族事实（中继 IP → v4/v6）与族偏置，含 pending/ack；`biasFor()` 按站点×族实测放松偏置 |
| `FamFacts`（`FAM`） | `src/facts/egfacts.ts` | 本 isolate 的站点×出口族实测成功率（内存派生表，不进线协议、不跨 isolate），供 `biasFor()` 定价取代 CF v6 一刀切 ×40 |
| `DnsFacts`（`DNS`） | `src/facts/dnsfacts.ts` | 「纯 v4 站点」确证（24 小时）与 v6 出口折价 |
| PsFacts（PS） | src/facts/psfacts.ts | 站点 × 中继「能不能过」成功率表（45 分钟半衰期）：形状、先验与表本体同在此文件，待上报队列与有界化继承自 FactTable |
| `BlkFacts`（`BLK`） | `src/facts/blkfacts.ts` | 单 IP 封锁事实（键为站点 + 出口 IP、三批确认、只乘 6 倍代价、站点级自愈）；表本体 / 待上报队列 / 有界化继承自 `FactTable` |
| `FactTable`（抽象基类） | `src/facts/fact-table.ts` | 六张事实表的公共生命周期：`ack()` 只清这一批真的发出去的行、`nack()` 什么都不清、有界化只在插入路径上；子类只声明寿命 / 上限 / 批次与线格式编解码 |
| `DeadFacts` | `src/facts/deadfacts.ts` | 中继「连不上」事实（唯一允许把候选挪到队尾的事实） |
| `CapFacts` | `src/facts/capfacts.ts` | 吞吐容量表（相对池内中位数的容量比，带噪声门） |
| `FactShadow` | `src/facts/factshadow.ts` | 事实写入决策器的影子统计（% 形，不参与决策） |
| `ShadowTable`（`SHADOW_TABLE`） | `src/facts/factshadow.ts` | 影子统计表本体：`bigTyp` 从 `S` 迁入，实例单例，由 `FactShadow` 使用 |
| `VtSyncLedger`（`VT_SYNC`） | `src/facts/verdict.ts` | 判定表的跨 isolate 同步账本：pending/sent/coolUntil/flight 从 `S` 迁入，7.369 起是实例单例（放 verdict.ts 避免 verdict↔verdictsync 循环 import） |
| `SnapshotState`（`SNAP`） | `src/store/snapshot.ts` | 快照模块的本地状态：cache/written/checked/busy 从 `S` 迁入，7.369 起实例单例 |
| `QualSnapState`（`QUAL_SNAP`） | `src/store/qual-snap.ts` | 出口族+明细 KV 快照的读写闸门（每小时最多各一次）：只存族/国家/网络类型这些跨 isolate 也成立的客观事实，不存任何率统计 |
| `RelPerfTable` | `src/facts/relperf.ts` | 站点 × 中继的实测性能表（首字节 / 吞吐，只有 ≥1 MB 的样本才记吞吐） |
| `Prefs` | `src/facts/prefs.ts` | 判定表折成「能打通 / 打不通」两栏，纯静态方法 `of` / `chan` / `json`；7.349 起不再有 `prefsOf`/`chanPref`/`prefsJson` 三个转发函数，7.360 起也不再需要 `PREFS` 实例 |
| `LatObs` | `src/core/obs.ts` | 首字节 / 总耗时 / 抖动三类窗口统计器 |
| `FirstObs` | `src/core/obs.ts` | 前 N 条连接的端到端质量（只累计、不清零，用于冷启动归因） |
| `Attacher`（`ProxySession.attacher`） | `src/proxy/attacher.ts` | 上游挂载与补救链：`run()` 只装配，收尾交给 `onClose()`；中转再试一条 / IPv6 兜底 / proxyip 三段各一方法；无字段，7.354 起由 `ProxySession` 自己持有，模块级 `ATTACHER` 已撤 |
| `ConnSettle`（`Connection.settle`） | `src/proxy/conn-settle.ts` | 一条连接结束时的结算流水线：收尾采样 → pStall 占比 → 节点观测聚合 → 首眼观测（含站点画像与通道证据）→ PEND 记账；只读 `SettleView`，状态仍归 `Connection`；7.348 起由连接自己持有，模块级 `SETTLE` 已撤 |
| `SocksPool`（`SOCKS`） | `src/px/selector.ts` | 公共 SOCKS5 出口池：通用出口（能到任意站点，与只转 CF 托管站点的 proxyip 中继是两回事）。四个列表源并集去重、上限 400、TTL 45min；`verify()` 每条一次 `connect()` 真握手（名额有限，默认 12 条/轮）；`?s5=<host:port>` 走 `Router` 的 `viaSocks`；只在 isolate 内存 |
| `ByteAccumulator`（`ACC`） | `src/proxy/conn-settle.ts` | 节点级跨连接字节累加器：小页浏览（<32KB）单条不够带宽门槛，攒够 256KB / 300ms 才交一条 `nsSpeed`；独占一张按节点索引的累加表（上限 256、TTL 10min），只在 isolate 内存，绝不进 KV/seed（硬约束①） |
| `BudgetLedger` | `src/core/budget-ledger.ts` | 一次调用的额度**账本**（connect / 子请求 / DO 三类）：caps、used、refused、`snapshot()`，外加 `isBudgetExhausted()`。只有记账，不 import `cloudflare:sockets`、不碰 `S`；请求与 cron 轮各 `new` 一份随参数下传 |
| `BudgetedIO` | `src/core/budgeted-io.ts` | 花钱的**出口**：`openSocket()` 与 `fetch()` 全仓唯二，出门先向账本取号 —— 判断依据从「记得写 take」变成「绕不过这两个门」。`BudgetExhausted` 是独立类型，调用方必须认出它并上抛，别当成坏腿（`dialer`/`fallback`/`dial`/`probe` 四处 catch 都有 `isBudgetExhausted()` 判断） |
| `FirstFrame` | `src/proxy/protocol.ts` | 首帧解析器，**纯函数式**：只回答「这帧要打哪、是不是 UDP」，回 400 / 关连接 / 记账 / 设响应头都由调用方按固定顺序做（省掉 v7.187 那种「顺序错了但单测全绿」的坑） |
| `SessionRouter` | `src/proxy/fallback.ts` | 把「这一跳往哪走」从会话里独立出来：`?rg=` 硬分流 → 拨号策略 → 补救一条中继三段各一方法，失败分别记 `rgFail` / `dead` / 节点 `bumpFail` |
| `DnsLane` | `src/proxy/dns.ts` | 一条连接上的 DNS 转发通道：首包 `start(offset, trojan)` 记偏移与协议，之后 `feed(u8)` 直接转发；会话不再自己维护 `udp` / `udpTrojan` 两个标记 |
| `SessionTail` | `src/proxy/conn-settle.ts` | 收尾的四件事（释放 socket / `noPayload` / 冲账本 / 冲快照）各一方法；它是唯一「连接已不可用还要花 IO 预算」的阶段，用结构化 `TailConn` 取参而不 import `Connection` |
| `SampleWindow` | `src/proxy/connection.ts` | 一条连接的两个采样窗口边界（节点级 800ms 窗口 / 5 秒出样本间隔 / 站点级 60 秒）：窗口太短或间隔未到都不推进起点，小样本只推进起点不交样本 |
| `ClientFlow` | `src/proxy/connection.ts` | 客户端这一侧的流量控制：唯一读 `ws.bufferedAmount` 的地方，也是唯一区分「客户端自己走了」（记 `ccut`）与「真卡死」（记 `stall`）的地方 |
| `DebugSuite`（`DEBUG`） | `src/routes/debug.ts` | 调试路由四个组件的持有者（读表 / 测网 / 写操作 / 计量探测）：收成一个对象后，「这次调试动用了哪些能力」在同一处读完，也是判断「某个参数会不会真的拨号」的入口 |
| `DebugMeterProbes` | `src/routes/debug.ts` | 六个「计量 DO 诊断」端点（burn/stage/tim/iter/burnjs/crypto）：规格是数据表，派发只有一条路径（校验 → 取实例 → 带超时 fetch → 包 `{ ok, doStatus, <item> }`） |
| `DebugStream` | `src/routes/debug.ts` | 零字节取证流（`?zeros=<MB>`，上限 600 MB）：不碰 METER、不拨号、不记账，只验证「平台只切断 WS 数据面」这个假设 |
| `DebugTables` | `src/routes/debug.ts` | 十一个只读诊断分支（dd/pss/eg/rt/blk/facts/plan/vt/hl/prefs/cl）：`read()` 只按固定顺序编排，每个分支一个方法、只认自己那个参数键（`?blk=` 等自己取参数、自己拼载荷）；只读表、不拨号、不改状态，`&do=1` 时只有 `healthRows()` 与 `connRows()` 会多一次 DO 往返 |
| `ProxyipView` | `src/routes/proxyip.ts` | `/proxyip` 的六个方法：只读报表（`?day`、`?src`）、两个管理员动作（`?reset` 清表、`?refresh` 跑一轮探活）、默认视图分三段——`liveRows()` 并内存表与跨 isolate 快照并按模式排序、`explain()` 只在 `?why=1` 时算画像与分项、`poolReport()` 只拼字段 |
| `RegionsView` | `src/routes/region-panel.ts` | 地区查询、分页、JSON 缓存和 POST 操作编排；展示投影不改写共享基础行；HTML 渲染委托 views/regions.ts；冷启动会载入名单，HTML 可补国家码，不能声明全程零 I/O |
| `AdminView`（`admin` 门面） | `src/routes/admin.ts` | `/admin` 的四个分支各占一个方法：登出只清 cookie、登录做挑战-应答与限速、用户操作要读改写整份托管用户表（`cur.ok === false` 时必须拒绝，否则会把缺失用户整份删掉）、面板按用户数扇出 DO 往返并被 `ADMIN_STATS_MAX` 截断 |
| `RateLimiter`（`RATE_LIMIT`） | `src/edge/auth.ts` | 登录尝试的固定窗口限流：`take` 判「这个来源这一分钟还能不能试」、`reset` 在成功登录后清零、`size` 供诊断；表按 `RL_MAX` 有界（超限只淘汰「计数最小且最旧」的一条，绝不整体清空、绝不淘汰刚写入的来源），7.355 起由类持有而不是裸 `Map` |
| `SubscriptionRoutes`（`subscription` 门面） | `src/routes/subscription.ts` | 控制页与订阅：`page()` 读用量 + 存活表两次往返、`feed(kind)` 把 clash / sing-box / 明文链接三种格式收成一条路（差别只有渲染器与 content-type，见 `FEEDS` 表）、`stats()` 的 JSON 分支零额外往返、`statsHtml()` 才并跨 isolate 快照；页面直接调用 renderHtml / renderStatsHtml，不再创建无状态页包装 |
| `ProxySession` | `src/proxy/session.ts` | WebSocket 数据面的会话对象，7.362 起只剩「解析参数 / 起管道 101 / 帧分派」：首帧解析交给 `FirstFrame`、路由决策交给 `SessionRouter`、DNS 交给 `DnsLane`、收尾交给 `SessionTail`；`?rg=` 用的 `RegionPicker` 与额度闸门也由它持有 |
| `UploadStream` | `src/proxy/ws-in.ts` | 客户端 → 上游的上行字节流：积压计数、超限关连接（1013）、正常关闭与异常各自收尾；`wsToStream()` 只是 `new UploadStream(ws, early).stream` |
| `UserIndex` | `src/proxy/protocol.ts` | 用户表装配器：env（`uuid`/`uuids`、`trojan` 单密码与 `user:pass` 多密码）与 KV 托管用户合成一张表，维护「启用 id 集合」与「密码摘要 → 稳定 owner」；托管记录最后写，因此能覆盖 env 的启用状态 |
| `UserCache`（`USERS`） | `src/proxy/protocol.ts` | 用户表缓存：正常路径每次读 KV，内存表只在 KV 故障时兜底并返回 `ok=false`，故障后时间戳设成已过期以便下一请求立即重试 |
| `DebugNets` | `src/routes/debug-nets.ts` | 会对外拨号的诊断分支门面：七个分支在四个组件里，这里只按「只读 → 测速 → 诊断 → 探活 → 抓源 → 钉住 → 明文 HTTP → 判定批 → 真握手 → 回填 → seed → 兜底」然后按顺序派发（顺序变了，`?diag=x&refill=1` 会先花一次抓源）。7.344 起四个组件（`benchRunner`/`diagRunner`/`probeRunner`/`tfRunner`）由它自己持有，不再是模块级单例 |
| `DebugBench` | `src/routes/debug-nets.ts` | 出口测速（花 fetch 子请求，同文件） |
| `DebugDiag`（`DIAGONE`） | `src/routes/debug-nets.ts` | 站点诊断：`diag()` 只编排，六段细节各一方法（取样本 / 主动探活 / 证据选择 / CF 事实 / 本 isolate 判定 / DO 封锁环） |
| `DebugProbe` | `src/routes/debug-nets.ts` | 三个探针：原始 ClientHello / 明文 HTTP / IPv6 可达性（同文件） |
| `DebugTf` | `src/routes/debug-nets.ts` | 判定批与真握手（子请求 + DO CPU，同文件） |
| `DebugActions` | `src/routes/debug.ts` | 会改状态的诊断操作（refill/cur/restore/seed）：全部先过 `adminOnly`，都会写 KV 或 DO |
| `RouteTable` | `src/routes/table.ts` | 路径 → 处理器的分发表，纯静态方法（7.360 起无模块级 `ROUTES` 实例） |
| `SubscriptionView` / `PanelView` | `src/views/sub.ts`、`src/views/panel.ts` | 订阅与控制页分区。路由只负责请求编排，控制页、用量统计和管理页各自渲染。 |
| `RegionSubscription`（`REGION_SUB`） | `src/views/sub-common.ts` | 按用户地区配置生成 `?node=` 硬钉订阅条目：从存活表按地区+topN 挑具体节点，Good 优先 / Risky 排除 / Unknown 按 Normal，条目名带质量/族/IP/目标站延迟；无配置时回落原 `?rg=` 地区自动条目（保持 golden 字节不变） |
| `Meter` | `src/store/meter.ts` | DO 里的用量账本 |

自由函数集中在 `src/core/{util,net,hist,quota,hosts,hostmem,relay-addr,table,enums,types,facts,state,const,counter,lock,latobs,firstobs,node-snapshot,transport}.ts`（编解码 / SHA-224 / WS / 超时 / 并发 / 环境解析 / 协议名 / 错误文本都在 `util.ts` 一个文件里，7.290 起不再拆分；SHA-224 内部按「补位 `sha224Pad()` / 展开 `sha224Words()` / 压缩 `sha224Mix()`」三步各自成函数，7.338 起）、`src/proxy/protocol.ts`、`src/views/{format,panel,stats,admin,regions,sub-common,sub}.ts`（三种订阅格式与它们的共享 helper 现在都在 sub-common 里）：它们要么是纯计算，要么是字符串渲染，没有状态可装。

| `EntryMemory`（`src/core/client-memory.ts`） | `src/core/client-memory.ts` | 入口侧记忆：客户端 IP / 机房的出现次数与命中数，只活在本 isolate |
| `ErrorMemory`（`src/core/client-memory.ts`） | `src/core/client-memory.ts` | 错误环：本 isolate 最近若干条错误，快照合并时只追加不覆盖 |
| `NodeMemory`（`src/core/node-memory.ts`） | `src/core/node-memory.ts` | 节点统计表、排行缓存（20 秒 + 大池分片）、在途引用计数 |
| `RelayDemand`（`src/core/relay-demand.ts`） | `src/core/relay-demand.ts` | 中继需求登记：哪些站点/通道明确要中继，供选路与预算参考 |
| `IsolateContext`（`ISOLATE`） | `src/core/state.ts` | 入口元数据只留域名与机房码（AppState 与 `S` 已删除） |
| `TrafficMemory`（`src/core/traffic-memory.ts`） | `src/core/traffic-memory.ts` | 连接漏斗、上下行聚合与累计出流量（`egressB` 用于诊断平台限额） |
| `PoolMemory`（`src/px/pool-memory.ts`） | `src/px/pool-memory.ts` | 池子行、代际、构建时间、扫描游标、探活统计与冷却起点 |
| `SelectionMemory`（`src/px/selection-memory.ts`） | `src/px/selection-memory.ts` | 当前/上一个中继、切换时刻与切换计数、失败次数 |
| `FactSwitches` | `src/facts/factflags.ts` | `env.facts` 解析后的开关现值（`none` / `eg` / `eg,ps` / `all`） |
| `RegionPageCache`（`REGION_CACHE`） | `src/route/read-models.ts` | 地区面板的基础行与 JSON 文本缓存，装配口径也在同一文件的读模型里 |
| `KvWriteState` | `src/store/kv.ts` | KV 写计数、配额耗尽标记与冷却时刻 |
| `MeterClientState` | `src/store/meter-client.ts` | 计量 DO 的调用计数与响应缓存 |
| `UsageMemory` | `src/store/usage-memory.ts` | 尚未落盘的用量增量（`rows` / `dirtyBytes`），flush 成功后清零 |

## 页面与地区设置

- 路由在 `src/routes/` 处理请求和保存结果。`src/route/read-models.ts` 定义地区节点行和缓存，视图只消费结果。`src/route/region-config.ts` 统一管理页、自助页的配置读写，协议解析不再持有表单规则。
- `regionConfig` 为 HTML 与分段数据生成相同的配置快照。站点按查询参数、已保存配置的顺序选取，表单、行延迟和浏览器副本均使用该站点。`regionConfigList` 在保存时合并实际提交的字段，省略表示保留，空列表或空站点表示清除。固定节点按 ID 去重后最多保留 24 项。无脚本表单只隐藏跨页值，当页使用复选框。
- `src/views/format.ts` 只提供格式化、转义和模板插值。`panel.ts`、`stats.ts`、`admin.ts`、`regions.ts` 分别处理控制面板、统计、管理与地区页面。HTML 使用构建期展开的本地 CSS 和 JS，无前端运行时依赖。
- 地区页由 `region-catalog.js` 校验并整批接收分段结果，`region-rows.js` 负责行投影与展示文案，`region-actions.js` 负责异步行更新，`regions.js` 维护草稿、筛选、分页及 DOM 事件。固定项、临时勾选、地区偏好分别保存，预览和提交共用同一份配置。
- 改动后依次运行 `node tools/bundle.js`、`node test/mk_test.mjs`、`node test/ui.mjs` 和 `node test/test_score.mjs`。可选的 `node test/ui-browser.mjs` 用本地 Edge 和回环地址夹具验证六个页面、移动端布局和交互。浏览器路径可用 `EDGE_PATH` 指定，截图默认在 `.tmp-sim/regions-review/`，用 `--out` 可指定输出目录。

## 注释约定

- **函数级**：每个函数体上方必须有 `/** 功能 / @param / @returns */`，由 `tools/doc-audit.mjs --max 0` 在 preflight 里强制性把关。
- **体内**：只在「这一步在干什么」「为什么这么写」时才写，不逐行复述代码；分支、边界条件、协议字段偏移、临时绕过的原因属于必须写的。
- **HTML 模板不写体内注释**：模板字面量里的 `//` 会原样发给浏览器。`tools/body-audit.mjs` 自动跳过这类函数（body 只有一条 `return \`…\`;`）。
- 体检：`node tools/body-audit.mjs [--min 12] [--top 30]` 列出「体内零注释的长函数」，靠它维持存量不回流。

## 文档在哪

索引、阅读顺序与归档规则只在 [`docs/README.md`](README.md) 维护一处，本文件不重复列表。

## 领域状态所有权

AppState 与 `S` 已删除：入口元数据只保留域名与机房（`ISOLATE`），其余字段各自归属领域类，
由 `tools/state-owners.json` 逐字段登记（`tools/check-state-owner.mjs` 防回潮）。
每个所有者的字段含义写在类里（`tools/check-members.mjs` 保证字段有注释），本文件不再逐类复述。
