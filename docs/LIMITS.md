# 已知限制清单（写 plan 用）

> 标注：`[实测]` 本系统量出来的　`[平台]` Cloudflare 文档口径，需以官方为准　`[设计]` 我们自己定的约束，改起来代价高

---

## A. 运行时（最硬的一层）

| # | 限制 | 影响 |
|---|---|---|
| A1 | `[平台]` Worker 是无状态 isolate，**没有跨请求的全局变量保证** | 所有“当前最优/统计”都是 per-isolate，随时可能归零 |
| A2 | `[实测]` isolate 生命周期从几十秒到几小时不等，**不可控、不可观测** | 任何“定时器驱动”的设计都不可靠 |
| A3 | `[平台]` 免费版 CPU **10 ms / 请求** | 解密大对象、大数组排序、正则大文本都会直接 1102 |
| A4 | `[实测]` 内存 128 MB/isolate，但真正的瓶颈是 A3 | 池子 308 KB 解密就曾把 CPU 打爆 |
| A5 | `[平台]` 只有 `connect()` 出站 TCP，**没有 TLS 客户端** | 无法主动打流测速；只能握手不能拉数据 |
| A6 | `[平台]` 无监听端口、无 UDP、无原生 socket 选项 | 端口/用户名做策略识别不可行 |
| A7 | `[实测]` WS 单帧有大小上限，超了要自己拆 | 现有 256 KB / 1 MB 分批逻辑 |
| A8 | `[设计]` 数据面**不得 await 持久化**，一律 `ctx.waitUntil` | 否则每连接多 100–300 ms |
| A9 | `[平台]` cron 在**独立 isolate** 里跑，且**拿不到 `request.cf.colo`** | cron 不知道自己在哪个机房 → 只能写“候选名单”，不能写统计 |

---

## B. 配额（免费额度）

| 项 | 限制 | 现状 |
|---|---|---|
| Worker 请求 | `[平台]` 100,000/天 | 连接数级别，远未到 |
| KV 读 | `[平台]` 100,000/天 | `[实测]` ~1,750/天 |
| KV 写 | `[平台]` **1,000/天** | `[实测]` ~288/天（余量 ~700） |
| KV 单值 | `[平台]` 25 MB | `[实测]` 池子 308 KB、seed ~2 KB（v6.35 只存名单） |
| KV 同键写频 | `[平台]` 1 次/秒 | 我们 30 分钟一次 |
| subrequest | `[平台]` 50/请求（免费）、1000/请求（付费） | 每次探活 = 1 个 `connect()`。cron 每轮的探活数 = `min(SCAN_MAX=400, env.scanSub(默认 SCAN_SUB=48), 4 轮覆盖全池的配额)`，并发 10；连续 3 次探活失败的候选不再占名额（`S.probeBad`，不写 KV）。实测 95% 垃圾池 8h：6400 → 1900 次探活、选路质量不变 |
| DO | `[平台]` 不止请求数：**请求 / duration(GB-s) / 存储 / SQLite rows** | 目前只管计量，未做额外对象 |
| 出站流量 | `[平台]` 不限但有公平使用 | — |

**留给 plan 的预算：新增 KV 写 ≤ 700/天，新增 DO 请求 ≈ 0。**

---

## C. 数据面

| # | 限制 |
|---|---|
| C1 | 协议是 VLESS / Trojan **over WebSocket**，首包解析目标 `host:port` |
| C2 | **直连优先**：`dial(target)` 成功就不经过任何节点 |
| C3 | 只有直连失败（CF 托管站点、被隔离网段）才走 proxyip 中转 |
| C4 | `[实测]` 因此**大多数流量不经过节点** → 节点吞吐样本天然稀疏 |
| C5 | CF 隔离 IPv4 到自家网段，需要 IPv6 或中转才能通 |
| C6 | 背压：`bufferedAmount > 4 MB` 暂停读，硬上限 64 MB / 最长等 180 s（`WS_BUFFER_LIMIT`/`WS_MAX_BUFFER`/`WS_STALL_MS`）；7.425 实测收到 16 MB 中断率不变且更慢，故维持 64 MB |
| C7 | 单连接只能近似计时（chunk 到达时间），拿不到 TCP 层信息 |
| C8 | 目标地址受策略拦截：私网/保留段 + 23 个危险端口（23/25/135/137/138/139/445/465/587/1433/1521/2049/3306/3389/5432/5900/6379/9200/11211/27017） |

---

## D. 状态模型（写 plan 时最容易踩）

| # | 事实 |
|---|---|
| D1 | `CURS{lat,tput}` / `ALIVE` / `NSTAT` / `FUNNEL` **全部 per-isolate** |
| D2 | 同一时刻不同 isolate 的“最优节点”**可以完全不同**，这是正确行为不是 bug |
| D3 | 面板 `/proxyip` 只反映**处理这次请求的那个 isolate** |
| D4 | 跨 isolate 只能靠 KV/DO，而 KV 有 B 的写额度、DO 有 duration 成本 |
| D5 | KV 没有 CAS，读-改-写**必丢更新**（多 isolate 同时写） |
| D6 | `px:seed` 单键装所有机房 → 必须分桶；v6.35 起桶里只有名字（统计不出 isolate） |

---

## E. 观测能力边界（做选路算法必须知道）

**能测：**
- TCP 建连耗时、TLS 往返、首字节（三段计时）；首字节分布进本地 EWMA 均值 + MAD（抖动），不落 KV
- 连接级观测：**按节点聚合** `{k,n,ok,p50,p95,dn}`（本 isolate 最多 400 个节点、每节点最近 64 条首字节，`/debug?cl=1`）+ DO 环形 60 条聚合记录（`&do=1`），随 `/add` 批次搭车写（`body.cl`），不新增 KV/DO 请求。40 条原始记录只能盖住 40 个节点，已淘汰
- 探活失败的原因分布（`ok` / `err` / `notTls` / `noCf`）与探测所在机房：`/proxyip.probeWhy`、`.probeColo`
- 每连接上下行字节、每连接时长
- 成功/失败（可按阶段细分）
- 主动探测：TLS 握手 + 证书链（**只能拿到几 KB**）

**测不到：**
- 端到端带宽（除非有真实流量经过该节点）
- 客户端侧速度（客户端零上报）
- 链路丢包率（只能从 TLS 往返异常间接推断）
- 未来速度
- 直连流量的节点质量（根本不经过节点）
- 某个节点在**别的机房**的表现

---

## F. 已定死的设计决策（改 = 重做）

| # | 决策 | 原因 |
|---|---|---|
| F1 | 评分单位 = **毫秒当量** | 可解释、可调 |
| F2 | 吞吐**只**在 `tput` 模式参与排序，且靠影子采样覆盖 | 否则正反馈死锁 |
| F3 | 吞吐死锁由**采样机制**打破，不由公式打破 | — |
| F4 | `lat` / `tput` **双游标**，通过 `?mode=` 选择 | 一份订阅多分组 |
| F5 | `px:seed` 按 `byColo` 分桶，桶里只存 `{k,h,p,cc}` | 一个 isolate 的最优节点可能不同，统计不外传 |
| F6 | 吞吐**不进 KV**，DO 只做计量 | 额度 |
| F7 | 部署方式：`PUT` 且 **metadata 去掉 `migrations`** | 不删脚本、不重建 DO |
| F8 | 加密 `ENC1:`（AES-256-GCM，key=SHA-256(kek)） | 明文不上 KV/DO |

---

## G. 当前实测量（基线）

```
节点         alive 8（最多见过 14）
候选池       2090 条 / 308 KB / gen 13
seed         ~2 KB（v6.35 只存候选名单）
snapshot     9.1 KB
users        198 B
cron         */30，每轮 12–400 个探活（默认 ceil(池/4)，上限 400）；?refresh=1 约 30 s
节点延迟     55 – 165 ms
沙箱直连     70 – 150 KB/s
经 Worker    150 – 850 KB/s（同一时段，波动极大）
KV 写        ~288/天
KV 读        ~1,750/天
```

---

## H. 已知缺陷（未解，写 plan 时当作输入）

1. 吞吐样本只活在承载流量的那一个 isolate 里，**跨 isolate 最长 30 分钟才可见**。
2. 样本量普遍 `n = 1~3`，LCB / 置信区间**目前用不了**。
3. 直连占大头 → 很多节点**永远没有吞吐样本**（现在靠抽样器的乐观面 + 站点画像补样本）。
4. `schedSwitch` 关掉后，冷节点可能**长期不被使用**。
5. ~~影子流量是永久成本（5%），没有"置信后停止"的机制。~~ 已验证：旧实现里降到 2%/1% 更差（§25.3）；
   单层抽样后不再有独立的影子预算——`pxShadow` 只管站点画像，探索由抽样器按 σ 摊，
   关掉它（`PXSHADOW=0`）在 16 种子下 800/2000 节点反而更快（1.24→1.22、1.54→1.18）。
6. cron 不知道自己的 colo，只能写名单，统计靠服务 isolate 自己写。
7. 没有 CV / 漂移检测，链路**慢慢变差**要几小时才反映。
8. 没有历史会话日志，**无法离线回放调参**。
9. 面板看不了别的机房；跨机房比较只能逐机房看。
10. ~~采样窗口按墙钟算，**把 stall 也算进分母**，会低估速度。~~ 已验证：stall 是同比例缩放，不影响排序；卡顿另有 `STALL×pStall` 项（§25.3）。

---

## I. 新 plan 的硬性验收条件

- 数据面不得 `await` 持久化
- 热路径不得解密 >10 KB 的对象
- 单请求 CPU 不得逼近 10 ms
- 新增 KV 写 ≤ 700/天
- 新增 DO 请求 ≈ 0（除非能证明 duration 可控）
- 部署不能删脚本（否则丢 DO 用量）
- 每一步必须可单独回滚

## J CF 托管目标（v6.45）

- x.com 这类站的 403 来自出口 IP / 机房策略，不是代码问题；Worker 不能选机房。
- 「优选 IP」池本身 ≈ CF 边缘，用它们中转到 CF 站没有收益（实测 2/6，直连 5/8），
  所以 v6.45 起命中 `isCfHost` 时直接跳过 CF 边缘中继，只保留非 CF 中继的机会。
- 真中继必须是非 CF 主机（把 `proxyip` 指向它，或把它的 host:port 填进 `nodes`）。

## K 中继能到哪些站（7.413 实测）

`[实测]` 2026-11-26，三个中继（`101.108.49.121`、`45.147.250.39`、`45.151.183.22`）各打五个站点，
经 `?node=` 硬钉到中继（客户端 → CF 边缘 → Worker → 中继 → 目标，端到端 TLS 由客户端做）：

| 目标 | 结果 |
|---|---|
| `example.com` / `cloudflare.com` / `www.baidu.com` | 有正常 HTTP 响应 |
| `github.com` / `www.google.com` / `www.gstatic.com` | **TLS 失败**（`ssl3_read_bytes:ssl/tls`）|
| `www.gstatic.com`（不钉节点）| 4/4 拿 204 |

- 三个中继表现**完全一致**，所以这不是某个中继坏了，而是中继这类出口（CF 网络里的转发点）
  **只可靠转发 CF 托管站点**。本项目用中继，本来就是为了给 CF 托管站点换一个 v4 出口
  （直连会撞 737B IPv6 403，见 J 节）。
- 直接后果：**不能把「钉住某个中继」当成「所有流量都走它」**。Clash/Mihomo 的节点延迟测试默认探
  `http://www.gstatic.com/generate_204`，无条件全量硬钉会让钉住的节点在客户端里一律显示失败，
  而且 google/github 是真的上不去。
- 7.413 起的口径（`src/proxy/fallback.ts` 的 `viaPinned`）：钉节点只在**该目标需要中继**时硬钉
  （CF 托管 / proxyip 名单 / 失败学习过 / `?px=1`），其余目标走普通拨号（直连优先），并把该节点
  写进 `conn.forceRelayIp`——真需要绕中继时还是用它，不换成别的节点。判据与 `Dialer.classify`
  同口径，走 `DIALER.isCfTarget(env, host, budget)`（30 分钟缓存 + 失败学习 + 名单）。
- `[设计]` 结论：客户端想要「固定出口」时，钉中继只对该中继能到达的站点有意义；对全网固定出口
  在免费计划里没有可用手段（中继就是 CF 网络里的转发点）。

## L. 大文件断流取证：hb=1 心跳对照（7.424）

前几版把取证做进了必经路径：连接收尾一定记 `dl close <bytes>`（7.423），异常收尾一定记
`dl end …`（7.418）。但自发中断一次都没留下记录，而客户端主动停下的那次记得清清楚楚。
两种解释在服务端看来完全一样：**平台只掐断了这条 WS（isolate 还活着）**，或者
**isolate 被资源限额回收（1102 类，catch 根本没机会跑）**。

7.424 加了 `?hb=1` 调试心跳：每 3 秒往 DO 记一条 `hb`，与数据管道无关——所以只要心跳还在写，
就说明 Worker 还在跑。用它做了一次对照实验（同一个 207 MB 文件、同一条链路）：

| 场景 | 客户端结果 | 服务端 `dl close` | 心跳相对客户端失效时刻 |
|---|---|---|---|
| 客户端主动停（`VABORT=13MB`） | `end=abort` | 记了 `dl close 19406891B` | **+8 s 起继续到 +29 s** |
| 自发中断 #1（16.97 MB） | `wsCode=1006` | **无** | 止于 **-25 s**（正好等于客户端 25 s 无进展判定） |
| 自发中断 #2（22.59 MB） | `wsCode=1006` | **无** | 止于 **-5 s** |

判据很直接：如果平台只是掐断连接、isolate 还活着，那么收尾路径应该照常跑（像对照组那样
记下 `dl close`），心跳也应该在客户端失效之后继续。两次自发中断都是**心跳先停、收尾路径一次
都没跑**，说明那一刻 Worker 的执行整体消失了——属于资源限额回收（1102 类），不是单纯的连接中断。

这也解释了为什么同期在别的端点上会看到 HTTP 503 与 `Worker exceeded resource limits`
（`/regions?format=json` 3 并发的 61 s 窗口里 167 成功 / 60 失败，26% 全部是 503）。

结论：**服务端代码无法避免这类断流**。可行的只有客户端侧——Range 分段（16–32 MB）+ 每段新连接
重试（`aria2c -x1 -s1 -k16M --max-tries=8`、`curl -L --retry 8 -C -`）、并发压到 ≤2、
换入口 IP；并且**不要加 WS 心跳**（实测空闲 240 s 不会掉线，心跳救不了 isolate 被杀）。

## L. 公共 SOCKS5 代理：唯一能「到任意站点」的外部出口

CF 网络里的 proxyip 中继只肯转发 CF 托管站点（见上一节）。要在 Worker 里访问任意站点，只能换成
**有通用出网能力的 SOCKS5 代理**：项目内置一个公共代理池（4 个公开列表源并集去重，上限 400 条，
TTL 45 分钟），抓取与验证都按需触发，不占 cron 预算。

- 抓取：`POST /<uuid>/regions` 带 `op=socks&refill=1`；只读状态在 `GET /<uuid>/regions?format=json` 的 `s5` 字段。
- 验证：每条一次真实 `connect()` + SOCKS5 握手（目标 `1.1.1.1:443` 字面量，避免把「代理侧 DNS 坏」当成不可用），
  一次最多 12 条 —— 免费计划全局只有 6 个并发 `connect()`，验证名额必须让位给数据面。
- 出口：订阅链接加 `?s5=ip:port` ⇒ 服务端 `viaSocks` 把**所有目标**经这一条代理转出（1006/1011 明确失败，不偷偷换出口）。
  与 `?node=` 的区别是后者只对 CF 托管站点有意义。
- 现实可用率：抽样实测 SOCKS5 24–36%、HTTP CONNECT 4–16%（HTTP 多为 3128 白名单代理）。所以池子要宽、
  验证要勤，且不要把「一条代理挂了」当成故障 —— 失败会推进冷却，下一轮换一条。

---

## M. 为什么鉴权读不走推送或队列（7.483 评估）

用户表（`users`）是**鉴权输入**：面板禁用/删除一个用户后，落在陈旧窗口里的 isolate 仍会放行。
7.483 因此把它唯一存在计量 DO 里，`loadUsers` 每请求直接问 `https://meter/users`。以下是「换掉这次读」的
三种方案与实测结论，留给以后不再重复讨论：

| 方案 | 为什么不行 |
|---|---|
| DO 的 `onStateChanged(state, source)`（Agents SDK state） | 它是 **DO 内部** 回调，`setState` 之后在 agent 里触发；同步对象是**连在该 DO 上的 WebSocket 客户端**（浏览器）。Worker isolate 请求结束即回收，跨请求握不住 socket ⇒ 收不到推送 |
| Cloudflare Queues + consumer | 免费版有 10 000 ops/天、24 小时保留；但 consumer 是**另一次 Worker invocation**，只能写 KV/DO，**写不进别的 isolate 的内存**；投递延迟秒级，比一次同对象 DO 读更慢，而且每条消息 3 次操作（写/读/删） |
| 定时器（cron 触发器 / DO Alarm） | 都只在**自己的执行上下文**里跑，同样无法通知 isolate；cron 还受 30 分钟粒度限制 |

数字上也没有必要：免费 DO 是 **100 000 请求/天**（另有 500 万行读/天、10 万行写/天、13 000 GB-s/天），
线上实测 ~550 Worker 请求/小时 ⇒ **~13 000 DO 请求/天 ≈ 13%**，而 `/meter/users` 只读内存字段，不额外读存储行。

**结论**：零陈旧窗口 ⇒ 必须每请求读；要省 DO 请求 ⇒ 只能接受一个陈旧窗口（1–3 秒 TTL），那需要明确拍板，
因为「面板禁用后仍被放行几秒」正是 7.483 删掉三份副本要消除的东西。`/meter/vt` 仍然捎回 `uv` 版本号，
但它现在只是契约残留 + 面板可用来判断是否需要刷新，读路径不依赖它。

## N. 中继键的两种写法（IPv6，7.494 审计确认，未修）

**事实**：节点键由 `src/px/const.ts` 的 `keyOf = (x) => x.h + ":" + x.p` 拼出，IPv6 主机**不加方括号**，
于是 `2a06:98c0::1` + 443 得到 `2a06:98c0::1:443`。而 `src/core/relay-addr.ts` 的 `splitRelay` 遇到
「末段是纯数字、前面还有冒号」时按「整串是裸 IPv6、没有端口」处理 —— 这个规则对 `2a06:98c0::1:443`
给出的主机就是**整串**。实测（`test/_bundle.mjs`）：

| 输入 | `relayIpOf()` |
|---|---|
| `2a06:98c0::1:443`（`keyOf` 的产物） | `2a06:98c0::1:443` ← 含端口，**不是 IP** |
| `[2a06:98c0::1]:443`（客户端/订阅写法） | `2a06:98c0::1` ← 正确 |

**影响面**：所有以「中继 IP」为键的表 —— `EG`（出口族/国家/网络类型）、`DEAD`、`BLK`、`VT` 的
`r:<ip>` 通道键、`RelayHealth`、`RELAY_FAMILY` —— 对 v6 中继记的都不是 IP；同一台中继若一处来自
`keyOf`、另一处来自客户端写法，会被当成两行（互不复用，也不会互相推翻）。v4 中继不受影响，
这也是它一直没被发现的原因：池子里绝大多数是 v4 优选 IP。

**为什么不能顺手用启发式修**：`relayIpOf` 无法区分「带端口的键」与「合法的裸 IPv6」——
`2a06:98c0::1` 的末段也是 1 位数字。按「末段 1–5 位数字就剥掉」会把合法 IP 截成 `2a06:98c0::`。

**正确修法（下一版，7.495 候选）**：①`keyOf` 对含冒号的主机产出 `[h]:p`；②`splitRelay` 已能读两种
写法，`relayIpOf` 随之正确；③`px:seed` / `px:pool:*` / KV 快照读入时把无括号 v6 键迁移成带括号形式
（只改内存，写回时统一）；④测试锁：同一条 v6 中继的两种写法必须得到同一个 IP、且只占一行。
迁移是这一步的真正成本 —— 存量数据在 KV 里，不能假定能一次性改写。

## O. 事实表不进 `/add` 的回滚快照（7.503 审计确认，按设计）

**事实**：`src/store/meter-state.ts` 的快照只覆盖五件「就地累加」的热账本（用量、日计数、节点快照、
错误环、连接环），回滚也只还原这五项；而 `src/store/factmerge.ts` 是**就地改写**六张事实表（出口族、
成功率、判死、封锁、DNS，以及 `/meter/vt` 写进来的判定表）。于是落盘失败时：热账本回滚、事实表不回滚，
DO 的内存会短暂领先磁盘。

**为什么不算缺陷**（三条，缺一条就要改）：

1. **事实是幂等的、而且会被重发**。合并规则是「更新的胜 + 过期丢 + 按容量淘汰」，不看次数；
   隔离侧只在这一批被 ack 之后才清待上报队列，所以落盘失败（5xx）时那份证据仍在队列里，
   下一次 flush 会重发；DO 只要成功落盘一次，内存与磁盘就重新一致。
2. **不落盘的事实不会把错结论永久钉住**。它们带着 TTL（出口族 6 小时、判死 30 分钟、封锁 90 分钟…），
   DO 被驱逐后自动消失；而能在这一小时里读到它们的，正是当初把证据推上来的那个 isolate。
3. **纳入快照的代价与它解决的风险不成比例**。要深拷六张表，等于在 `/add`（全站最热路径）上
   增加一次与表规模同阶的内存复制；而风险只是「内存领先磁盘」这段时间。

**如果将来要把「内存严格等于磁盘」当成不变量**，正确修法不是深拷，而是落盘失败时**丢弃本地事实**
（清空六张表并把 `vtLoaded` 置假，下一轮重新拉取）—— 与「宁可少用旧证据」的取向一致。

**反向约束**：有「不能丢」语义的字段不许写进事实表（它们不在回滚范围内）。目前用量、日计数、
节点快照、错误环、连接环都在快照里，新增热账本时必须同步扩 `LedgerSnapshot`。

## P. 会话级额度与平台 50 次上限的分工（7.509）

一条 WS 连接活在**同一次 invocation** 里，所以「50 次子请求/调用」对它是累计的：客户端开得越久、流的越多，累计越高。项目里有两层账：

| 位置 | 账本 | 用途 | 会不会拒绝 |
|---|---|---|---|
| 请求级 `c.budget` | `BudgetLedger("request")` | 扫描、refill、tfb、调试端点 | 会（`BudgetExhausted`） |
| 会话级 `Session.budget` | `BudgetedIO.unlimited()` | 拨号、DoH、CF 判定、中继补救 | **不会**，只计数 |

会话级故意不拒绝：拨号链是「多条腿依次试」的补救结构，中途因为额度回绝会让一次本来能成的连接失败。代价是：极端客户端（一条连接里开几十条流、每条都触发一次 DoH + 一次 CF 判定）仍可能撞到平台上限，失败形态是 1101 杀掉整次 invocation —— 与 7.508 修掉的 DNS 那条路径同一个失败形态，只是量级小得多（每次拨号最多 2 次，而 DNS 由客户端直接放大）。

- 已修：**DNS** 是唯一由客户端直接放大的子请求来源，7.508 给它单独的有限账本（`BudgetedIO.forRequest()`，`sub: 48`），超限只丢一个查询。
- 观测：会话级账本的 `snapshot()` 不进 `/health`；要看单次连接花了多少，只能看 `dnsBudget`（DNS 被拒次数）与 `?debug?budget=1`（请求级）。
- 未做：把会话级也改成有限账本。理由是它会改变拨号失败形态，而目前没有真实证据表明拨号级 2 次/流的累计能逼近 50；有证据再动。

## Q7. 断流归因的最后一刀：与 VLESS 解析无关（7.556 之后）

同一个客户端（.tmp-sim/wsclose2.mjs，手写 WS + VLESS 封包）、同一条路径，只改「服务端要不要解析协议头」与「读得多快」：

| 服务端分支 | 刷新速率 | 结果 |
|---|---|---|
| 解析协议头后灌零流（?vzeros） | ~11 MB/s（链路好） | **400 MB / 35.3 s 跑完** |
| 解析协议头后灌零流 | ~2.5 MB/s | 205.8 MB/147.7 s、327.5 MB/131.0 s、172.0 MB/76.5 s |
| 解析协议头后灌零流 | 限速 1 MB/s（PACING=1024） | **78.7 MB / 174.5 s** |
| **解析之前就分流**（完全不碰 VLESS） | 限速 1 MB/s | **81.0 MB / 150.7 s** |

结论：

1. **VLESS 解析被排除** —— 完全不解析的那次与解析的那次几乎一样（81.0 MB/150.7 s vs 78.7 MB/174.5 s）。
2. 断点既不贴字节（78 MB 与 400 MB 都出现过）也不贴时长（35 s 跑完过 400 MB），有意义的是「低吞吐 × 长连接」的组合。
3. 真实下载比这更早死（11–120 MB / 40–127 s），多出来的那段是**上游 connect() 腿**自己会断。

工程上能做的不是「让单条连接活下去」，而是「让失败变快、让续传可行」：7.549 的停滞看门狗把静默停滞变成干净的 1011 关闭，7.550 按站点记住停过、下次改走中继，客户端用 Range 分段（26/26 段实测全过）或 git clone --filter=blob:none --depth 1 + sparse-checkout。

## Q. 长连接为什么会在半路断，以及 git clone 到底能不能跑（7.549–7.552 实测）

结论先说：**单条 WS 连接活不过 40–60 秒**（字节数不固定），所以「一次请求传完」的大传输不可靠；
**分段/重试路径可用**，因此 `git clone` 对中小仓库能用、大仓库要靠 `--depth 1 --filter=blob:none` 或 tarball 分段。

### Q1. 断在哪、怎么取证

- 触发：`.tmp-sim/bigdl.mjs tput - <MB>`（VLESS+WS 直连 CF 入口，下 `storage.googleapis.com` 的 chrome 安装包）。
  同一份代码同一分钟重复跑，断点是 **77.3 MB / 40.9 s**、**120.0 MB / 62.4 s**、**98.7 MB / 39.6 s**：字节数与时间都不固定。
- 判据：断流前后 `/<uuid>/logs` 里 `hb iso=25MB` 每 3 秒照打、字节数不再增长 ⇒ isolate 活着、数据面停住；
  那几轮**没有** `dl close` / `pipe error`，说明不是我们代码主动关的。
- 同分钟配对（`.tmp-sim/direct-dl.mjs` 直连源站）：`14.4 MB / 419 s = 35 KB/s` 后超时；紧接着隧道 `26.0 MB / 282 KB/s`。
  ⇒ 本机到源站的裸链路本来就差，隧道反而快 8 倍 —— 「慢」与「断」是两件事。

### Q2. 已做的两处修复

- **7.549 / 7.552 停滞看门狗**（`src/proxy/tunnel.ts` 的 `armDl`）：下行 15 s 无增长且**已经传过 ≥8 KB** 才切断
  （`cnt("dlStall")` + `ws.close(1011, "downlink stall")`）。8 KB 这个下限是 7.552 补的：握手阶段本来就安静
  （服务端飞行发完、客户端在校验证书），那时切断会把「可能还有救」变成「一定失败」—— git 的 smart-HTTP 不能续传，
  一次切断就整次 clone 失败。
- **7.550 按站点切腿**（`src/core/traffic-memory.ts` 的 `stalledAt` / `markStall` / `preferRelay`）：某站点在直连腿停过一次，
  10 分钟内同站的下一条连接改走中继腿（`src/proxy/fallback.ts` 的 `wantPin`）。效果：默认路径 27 段里 14 段成功 → 16/16；
  整档 26 段 × 8 MB **26/26 成功**。

### Q3. git clone 实测

| 目标 | 结果 | 说明 |
|---|---|---|
| `octocat/Hello-World` | 成功 | 极小仓库，`--depth 1` |
| `nodejs/node-gyp` | **成功，3.37 MB / 15 s** | 普通仓库，`--depth 1` |
| `git/git` | **成功，65.9 MB / 60 s** | 大仓库，`--depth 1`，`Updating files: 100% (4876/4876)` |
| `denoland/deno_docs` | 卡住 | **仓库不存在**（`api.github.com/repos/…` → 404）；GitHub 对 smart-HTTP 的 refs 请求回 **401**，git 于是调用 `git-credential-manager get` 等凭据输入 ⇒ 看起来像 hang |

复现工具：`.tmp-sim/httpws.mjs` 是本地 HTTP CONNECT → WS 桥（VLESS 头 23 + len，下行首帧丢 2 字节）：

```powershell
node .tmp-sim/httpws.mjs 1093
git -c http.proxy=http://127.0.0.1:1093 -c http.version=HTTP/1.1 clone --depth 1 https://github.com/git/git .tmp-sim/ct16
```

**诊断提示**：`git clone` 「卡住」先看目标是否真的存在 —— 对不存在的仓库 GitHub 回 401 而不是 404，
git 会去问凭据管理器（非交互环境下就是无限等待）。用 `curl -x http://127.0.0.1:1093 -o NUL -w "%{http_code}" "https://github.com/<org>/<repo>.git/info/refs?service=git-upload-pack"` 一次就能分辨 200 与 401。

### Q4. 没有 tcpdump 时怎么取证：三层事件代替 TCP 头（7.553）

本机**没有** `tcpdump` / `tshark` / `dumpcap`，`pktmon` 需要管理员（实测 `PktMon.exe start` 报
「无法获取当前状态」，`filter add` 也失败），所以拿不到 TCP 头。改用「自建全手写栈」取证：

`net.connect(边缘:443)` → 外层 `tls`（servername = 入口域）→ 手写 WS 升级 → VLESS 头 →
WS 帧还原成 `Duplex` → **内层 `tls`（servername = 目标站，端到端）** → HTTP GET。
每一层都能挂事件，于是「谁先关、怎么关」等价于看 TCP 头：

| 观测点 | 含义 |
|---|---|
| `raw socket 'error'` 里 `ECONNRESET` | 对端发 RST（硬关） |
| `raw socket 'close'` 且 `hadError=false` | 收到 **FIN**（优雅关闭） |
| 内层 `tls 'end'` | 目标站发了 `close_notify` |
| 收到 WS close 帧（1000/1011） | 边缘按协议关闭 |
| 都没有、只有 `1006` | 没有 close 帧，连接凭空消失 |

实测（`.tmp-sim/wsclose2.mjs`，210 MB 目标，7.553 线上）：

```
0.3s TCP up | 0.8s outer TLS 1.3 | 1.4s ws handshake 101 | 1.9s inner TLS 1.3
… down 逐秒增长（约 150 KB/s）…
94.7s raw socket CLOSE hadError=false  down=14.4MB
```

结论三条：

1. **是 FIN，不是 RST** —— 边缘/平台正常关闭了 TCP，而不是网络设备 reset；
2. **没有 WS close 帧、没有 `close_notify`** —— 不是应用层按协议收尾；
3. **worker 侧没有对应日志** —— 同一时刻 `/<uuid>/logs` 里只有小连接的 `dl close 14643B`，
   这条 14 MB 的连接一条 `dl close` / `dl stall` 都没有 ⇒ 关闭路径**没有执行**，
   即 isolate 被直接终止（而不是我们的代码关的）。

换不同的跑法，断点分别是 40.9 s / 77.3 MB、62.4 s / 120.0 MB、92 s / 15.7 MB、94.7 s / 14.4 MB：
**时间与字节都不固定**，与「某次请求的 CPU 预算耗尽」这类资源的形态一致，而不是固定上限。

**第 4 条补充（7.553 复测，把「没日志」这件事钉死）**：断流后**立刻**读 `/<uuid>/logs`，日志环里
只有同期几条 4–14 KB 的探针 `dl close`，**没有任何一条以 MB 结尾的 `dl close`**；`n=10` 说明环也没被挤爆
（环上限 40 条、同前缀去重 8 条），所以这不是「日志被冲掉」，而是**这条连接的关闭路径从未执行**
—— 与「FIN 且无 close 帧」互相印证：**是平台把连接/isolate 收掉了，不是我们关的**。

平台侧判定（`outcome` = exceededCpu / killed）在本机拿不到，已逐个排除：

- Workers Tail API：`POST /accounts/{acc}/workers/scripts/proxyx/tails` 能建会话（返回 tail id 与
  `wss://tail.developers.workers.dev/<id>`），但本机 DNS 把 `tail.developers.workers.dev`
  解析到 `154.85.102.30`（连接 ETIMEDOUT）；钉 Cloudflare 边缘 IP + SNI 重连得到 `ECONNRESET`；
  `wrangler tail` 走同一域名，同样 ETIMEDOUT；
- 公共 DoH（`1.1.1.1` / `dns.google` / `cloudflare-dns.com`）在本机全部不可达，拿不到权威 IP；
- GraphQL 分析 API 的 `workersInvocationsAdaptive` **没有 `outcome` 维度**（实测报
  `unknown field "outcome"`），只有 requests/errors/subrequests。

结论：**没有 tcpdump（缺管理员）、也没有 Tail（DNS 污染）时，能做到的极限就是「FIN + 无 close 帧
+ 无关闭日志」这三条互相独立的证据**；剩下的「到底触发了哪条平台限额」只能靠控制变量实验
（例如把 `WS_MAX_BUFFER` 从 64 MB 降到 8 MB，看 FIN 是否消失）在下一轮收敛。

**第 5 条补充（7.553 用 `hb=1` 定案：是 isolate 被终止，不是边缘只掐了连接）**

`?hb=1` 会让 worker 每 3 秒往计量 DO 写一条 `hb iso=<isolate 累计出流 MB>`（DO 的日志跨 isolate 存活）。
一次 210 MB 目标、客户端在 **89.0 s / 25.5 MB 收到 FIN** 的运行，服务端心跳时间线是：

```
15:27:17 … 15:28:21 (27MB) 15:28:24 (28MB) 15:28:27 (28MB) 15:28:30 (29MB) 15:28:33 (30MB)   ← 到此为止
（之后 60 秒没有任何新心跳；客户端在 15:28:42 才收到 FIN）
```

判读：

- 心跳**在 isolate 累计 30 MB 时停住**，而 `hb=1` 的循环本该跑满 80 次 × 3 s = 240 秒
  ⇒ 循环被强行中止 = **isolate 被终止**；
- 客户端 FIN 比最后一跳晚约 9 秒 ⇒ 顺序是「平台杀掉 isolate → 边缘把客户端连接 FIN 掉」，
  不是「边缘只掐连接、isolate 继续跑」；
- 因此「没有 `dl close` 日志」不是日志问题，而是**关闭路径确实没有机会执行**。

剩下的开销只有「每个 WS 消息的处理成本」这一项会随连接时长累积（免费计划每次 invocation 的 CPU 只有
数十毫秒量级），而 30 MB / 90 秒、150 KB/s 的速度说明它不是被字节数或时长单独判定的 ——
**形态与「CPU 预算耗尽」一致**。下一步的控制变量实验：把每消息的处理减到最少（去掉 `toU8` 拷贝与
逐消息计数），看同样的下载能否传得更远。

**第 7 条补充（7.554 的 `?lean=1` 对照：CPU 假设不成立，且这条岔路已封）**

`?lean=1` 让下行热路径跳过 `toU8` 拷贝、`TRAFFIC_MEMORY.egressBytes` 记账和每 512 KB 的 `tick`，
只把字节推给客户端。交替配对（同一部署、同一台机器）：

| 轮次 | 通道 | 断点 | 用时 |
|---|---|---|---|
| B1 | 默认 | 12.0 MB | 86.0 s |
| L1 | `lean=1` | 6.9 MB | 7.7 s |
| B2 | 默认 | 31.1 MB | 96.2 s |
| L2 | `lean=1` | 2.4 MB | 11.6 s |
| B3 | 默认 | 挂住不关（>10 分钟无 FIN） | — |

三点结论：

1. `lean=1` 的断点全落在 **7.7–11.6 秒**，而平台侧的断点最短也有 41 秒 ⇒ 这些切断是**我们自己的
   约 8 秒计时器**（attacher 的 `FIRST_UP_MS`）干的，不是平台。因此 lean 这两行**不能**用来判断 CPU。
2. 加上更早的 `burn=2`（每 512 KB 故意多烧约 2 ms CPU → 34.7 MB / 102.1 s，同段对照 11.4 MB /
   121.5 s），两个方向都不支持「CPU 预算」：**加 CPU 反而活得更久，减 CPU 反而更早死**。
3. 默认路径的断点全集（10 次）：11.4 / 12.0 / 25.5 / 29.7 / 31.1 / 34.3 / 34.7 / 65.5 / 77.3 /
   120.0 MB，耗时 40.9–127.1 s，外加一次「完全没有关闭事件」的挂住 ⇒ **字节与时间两头都不固定**。

到此为止，`tcpdump` 这条路（本机无权限、`PktMon` 要管理员）与 Tail 这条路（本机 DNS 污染）都走不通，
能拿到的最强证据仍是「FIN + 无 close 帧 + 无关闭日志 + 心跳先停 9 秒」这四条，指向**平台终止 isolate**；
具体触发哪条限额尚无法从外部判定，工程上按「单连接不可依赖」处理 —— 大文件一律分段 + 续传
（`Range` 分段 26/26 全过，见 §Q2）。

**第 6 条补充（对照组：客户端主动正常关闭后，心跳继续跳了 25 秒）**

要确认上一条的因果（是「平台杀 isolate」而不是「连接一结束、isolate 顺手被回收」），做了一个直接对照：
让客户端在传输中途（25 s / 6.6 MB）主动发一个**正常的 WS close(1000)**，然后看心跳还在不在。

```
23:44:46  hb iso=8MB   ← 传输中
…
23:45:12  客户端发 WS close(1000)，6.6 MB
23:45:37  hb iso=13MB  ← 关闭之后又跳了 25 秒
```

结论：**连接正常结束后，`ctx.waitUntil` 里的心跳不会停**（isolate 还活着）。
所以被 FIN 那几轮里「心跳与连接在同一时刻一起消失」只能有一个解释 ——
**平台先把 isolate 杀了，连接随后被边缘 FIN 掉**；不是连接先断、isolate 跟着收尾。
这也再次说明「没有 `dl close` 日志」不是日志问题：关闭路径确实没机会执行。

## Q5. 三个对照把断流钉在「上游 connect() 那一腿」（7.554）

同一台机器、同一个 Worker，三条路各跑一次（目标都是 `storage.googleapis.com` 上的大文件）：

| 路径 | 实现 | 结果 |
|---|---|---|
| 纯 HTTP 流 | `/<uuid>/debug?zeros=400`（Streaming Zero，64 KB/块） | 跑过 **12 分钟 / ≥165 MB / 229 KB/s** 仍存活（手动中止） |
| 纯 WebSocket 流 | `/<uuid>/?wsz=400`（16 KB/块，`bufferedAmount>1MB` 让路） | **400 MB / 10.8 s（≈37 MB/s）**，`code=1000 reason=done` |
| 真实隧道 | `?mode=tput` + VLESS 帧 + 上游 `connect()` | 30–160 MB / 32–58 s 被服务端 FIN（11 次断点：11.4–120 MB、40–127 s） |

再叠加两条反证：

- `?burn=2`（每 512 KB 多烧约 2 ms）→ **34.7 MB / 102.1 s**，同段对照 **11.4 MB / 121.5 s**：加 CPU 反而更久；
- `?lean=1`（跳过 `toU8` 拷贝、不累计 `egressBytes`、不跑 `tick`）→ **55.4 MB / 38.7 s** 仍被 FIN。

⇒ 不是平台对流式响应的上限，不是 WS 写路径，也不是每消息 CPU；
**只剩隧道里的上游 `connect()` socket**（目标侧、中间路径或平台 socket 层在 30–60 s 关它）。
速率差也指向同一处：纯 WS 37 MB/s vs 隧道 2.6 MB/s。

工程对策（已验证可行）：**不依赖单连接** —— 大文件按 `Range` 分段（26/26 段全过）、
`git clone` 用 `--filter=blob:none --depth 1` 再 sparse-checkout；单连接只用于交互式浏览。

## Q6. 断流结论与工程对策（7.556 结案）

**结论**：单条 WS 隧道的断流来自**上游 `connect()` socket 的寿命**，不是平台流式上限、不是 WS 写路径、
也不是我们的每消息处理开销。三条独立证据（详见 Q4/Q5）：

1. **抓包**（dumpcap，两段共 200 MB 流量）：断开永远是服务端先发 `FIN+数据`、客户端 2 ms 后回 FIN；
   全程 **0 个 RST、0 个 TLS alert、0 个零窗口**；被切前一刻仍有 3.5–9.6 MB/s。重传约 12% 只拖慢速度。
2. **对照组**：纯 HTTP 流 12+ 分钟 / ≥165 MB 存活；纯 WS 流 400 MB / 10.8 s（≈37 MB/s）`code=1000` 跑完；
   而真实隧道在 **11.4–120 MB / 40–127 s** 之间被 FIN，断点既不贴字节也不贴时长。
3. **反证**：`?burn=2`（每 512 KB 多烧约 2 ms）→ 34.7 MB / 102.1 s，同段对照 11.4 MB / 121.5 s；
   `?lean=1`（跳过 `toU8` 拷贝、不累计出流、不跑 `tick`）→ 55.4 MB / 38.7 s 仍被 FIN。

速率差也指向同一处：隧道 2.6 MB/s vs 纯 WS 37 MB/s。

**为什么不再追查**：这条腿的对端（目标站点/中间路径/平台 socket 层）不在本仓库可控范围内；
追加的 ?wsu 取证端点三种实现（`Client.fetch`、`openConnection`、加 dial/sock-open 观测）都没能留下一条日志，
投入产出已经不划算 —— 该端点已在 7.556 移除。

**工程对策（已验证）**：

- 大文件一律**分段短连接**：`Range` 26 段 × 8 MB 全部成功（改前 27 段 14 成功）；
- `git clone` 用 `--filter=blob:none --no-checkout --depth 1` + `sparse-checkout set --cone <dirs>` + `checkout`；
- 并发 ≤2、每段独立重试（`curl -C -` / `aria2c -x1 -s1 -k16M --max-tries=8`）；
- 单连接只用于交互式浏览：可用边界取 **≤30 MB 或 ≤60 秒**（观测到的最早断点 11.4 MB / 40 s 之外仍不保证）。

### Q8. 环境底数：低于 800 KB/s 时，任何测量都没有判别力

2026-12-05 的排查里，同一份代码在几小时内给出完全矛盾的结论：先能跑完 40 MB，随后每次都在 2.5–5 MB 断。
原因是本机到 Cloudflare 的链路速度本身在 190 KB/s 与 1.1 MB/s 之间漂移，而断点位置主要由链路决定。

因此所有对外部网络的测量都必须先跑 .tmp-sim/envgate.mjs：

`
direct 4.8MB in 10.8s = 453 KB/s
GATE fail（链路太差，先不要下结论）
`

判据是直连 Cloudflare 5 MB 的速率 ≥ 800 KB/s。低于这条线时：

- 「早断在 3 MB」既可能是链路，也可能是代码，二者无法区分，禁止据此改代码；
- 隧道里 435–600 KB/s 反而比直连 453 KB/s 快，说明瓶颈在本机出口，与 Worker 无关；
- 需要对比时，先记录环境底数，再在同一次会话内交替跑两组，跨时段数据不可比。
### Q8.1 良好链路下的配对对照（2026-12-05，envgate 2435 KB/s pass）

环境底数达标后重跑同分钟配对，各 3 次、目标 40 MB：

- 默认（直连）：40MB / 5.9s、40MB / 5.2s、6MB / 1.6s `ws error`（2/3 完整）；
- 钉中继 45.147.250.39：40MB / 5.0s、40MB / 4.4s、40MB / 4.9s（3/3 完整）。

结论：链路良好时两种走法都能跑到 40 MB，钉中继更稳（3/3 vs 2/3）；偶发 6 MB 断流来自
上游/链路抖动而非固定字节阈值。这与 Q4 抓包（服务端先 FIN、0 RST/TLS alert）、Q5 三方对照、
Q6 上游腿结论一致：**断流没有固定大小门槛，是「上游腿寿命 × 链路质量 × 平台长连接回收」三者的叠加**。
代理层能修的（停滞看门狗、按站点切腿、降每字节 CPU、cf 真事实、计数准确）都已修；
平台层的长连接回收无法在免费版消除，仍靠分段续传（Range / git --filter）绕过。
### Q9. 面板计数：cntDelta 只能有一个消费点（7.566）

断流排查要靠面板上的 `?day=1`（DO 累计计数）区分「中继回空」「落回直连」「停滞看门狗」。
排查中发现 `cntDelta()` 曾被两个写入方消费：`pend.ts`（→ 计量 DO，`/meter/cnt`）与 `px:seed` 落盘
（→ KV `px:seed.cnt`）。`cntDelta()` 会推进 `sent[]` 基线，谁先跑谁拿走增量；而 `px:seed.cnt`
全仓无人读取（`gen` 只用于 seed 自身回滚）。结果 seed 先落盘时，本该进 DO 的事件被偷走，
`?day=1` 永远少一截 —— 面板上 `emptyCloseNonCf`/`pxFallbackDirect` 长期为 0 就是这么来的。

7.566 起计数增量只由 `pend.ts` 一处消费进 DO；seed 保留旧字段只读继承、不再调用 `cntDelta()`。
源码锁钉死「seed 不导入、不消费 cntDelta」。教训：任何 `delta()/ack()` 形态的增量账本，
必须证明消费点唯一；第二个消费者即使「只是顺手也写一份」，也会让第一个消费者静默丢数据。

## Q8. `&fw=` 诊断：换一条 fetch 腿能多跑多少字节（7.567 实测）

**它是什么**：`/`?ed=2560&fw=<urlencoded url>` 这个参数不走 VLESS 解析、也不建内层 TLS，而是由
`src/proxy/session.ts` 直接交给 `src/core/util.ts` 的 `streamFetchByWs(ws, url)` —— 在 Worker 里
`fetch()` 上游地址，把响应体按块写进同一条 WebSocket（1 MB 背压水位）。它只用来回答一个物理问题：
**「客户端→边缘」这一腿换成 `fetch()` 语义后，多长才被平台收走**。带上它的时候不算代理、不做协议，
订阅里也永远不会出现这个参数，它只供手动测量。

失败语义是显式的：上游非 2xx、`fetch()` 抛错、或响应体读失败，一律 `close(1011, "fw err")`，
不会伪装成「对端正常结束」。这样客户端看到的 `1011 fw err` 与正常收尾（无 close frame 的 TCP 静默消失）
可以分辨。

**怎么测**：`FW=<大文件 url> node .tmp-sim/wsclose2.mjs`（该脚本带 `FW` 时跳过内层 TLS，只数字节）。
输出每 5 秒一行 `down=`，结束时打印 `RESULT` 与 `down=/span=/silence=` 三个数。

**实测（同一晚、同一客户端、OVH 的 1 GB 静态文件）**：

| 轮次 | 吞吐 | 结束方式 |
|---|---|---|
| 1 | 51.4 MB / 71.5 s（≈0.72 MB/s） | `raw socket closed (hadError=false)` |
| 2 | 183.4 MB / 8.3 s（≈22 MB/s） | `raw socket closed (hadError=false)` |

对照 connect 腿的历史上限：150–190 MB / 32–58 s。两条结论：

1. **fetch 腿不提供额外的字节预算。** 两次分别落在 51 MB 和 183 MB，与 connect 腿的 150–190 MB
   同一个量级，说明回收发生在平台侧按资源/时长所做的判断，与「用哪种方式建立连接」无关。
2. **但吞吐高时它能在被回收前把文件跑完**（8.3 秒 183 MB）。真正的收益不是「活得更久」，
   而是「同一段时间里能搬更多字节，于是 100 MB 量级的文件在一次腿内结束」。

被切时的签名与 connect 腿完全一致：没有 WS close frame、没有 TLS alert、只是 TCP 静默消失 ——
所以「服务端提前 close」这种对策在这里没有支点，因为切断根本不是服务端发起的。

**别拿它当结论**：两轮差了 30 倍（0.72 → 22 MB/s），链路吞吐的波动远大于寿命差异。单次采样只能说明
「上限没变」，不能说明「平均活多久」。`?fw=` 留在仓库里当可复现的诊断入口，不当功能用。

**顺带记录一个不能用的源**：`speed.cloudflare.com/__down?bytes=…` 从 CF 边缘 `fetch()` 直接失败
（1.3 秒就 `1011 fw err`），量大文件请用独立主机（OVH/Hetzner 这类静态文件）而不是 CF 自家测速域。



## R. 混淆器的「轮转引导」会把 2 MB 包打成 1101；脚本级损坏的唯一出路是删建（12-13 事故复盘）

**现象**：线上整站 500，页面是 Cloudflare 的 `Error 1101 Worker threw exception`，任何路径（包括
`/nonexistent-xyz`）、包括面板与订阅，全部一样。

**不是业务代码**。二分结果（每条都是独立脚本 + 独立路由，20 秒后再探）：

| 探针内容 | 结果 |
|---|---|
| 静态 `import` 一个 2 MB 哑模块并读属性 | 200 |
| 1.5 MB、两万个小函数 | 200 |
| `import "./混淆产物.js"` **只做副作用、不碰导出** | **1101** |
| 同一套混淆配置、源只有一行字符串（产物几 KB） | 200 |

⇒ 挂在混淆产物**模块求值阶段**，体积越大越明显。真正的元凶是 javascript-obfuscator 的
`stringArrayRotate` / `stringArrayShuffle` 生成的「自校验轮转引导」：

```js
(function (a, b) { const c = a(); while (!![]) { try { /* 累加校验和 ≈ b 就 break，否则 c.push(c.shift()) */ }
                                            catch (e) { c.push(c.shift()) } } })(解码表, 票数)
```

它在模块顶层跑，本包三万余次 `a_0x()` 访问、1.5 MB 规模下在 workerd 里跑不完，启动 CPU 被吃光。
**它不在 JS 异常路径上**：`try { await import(...) } catch {}` 一层都抓不到，所以只能靠「极小包对比」定位。

**处置**：`obf/obf_mid.js` 把这两个开关改成 `false`（字符串数组仍 base64 编码、下标不偏移、不洗牌）。
`check-obf` 仍然过（`a_0x=37784 ≥ 100`、明文 `class Meter` 无、严格关键字无），产物 1,566,150 B。

**第二层坑：脚本记录本身也会坏**，与产物无关。同一份 1.5 MB 产物：
- 装进新脚本 `probe-p2`（18 个绑定）→ `/`、`/<uuid>/debug` 全 200，正常出 JSON；
- 装进老脚本 `proxyx` → **连一行 `export default { fetch() { return new Response("OK") } }` 都 1101**。

`proxyx` 换绑定、换内容、去掉 `METER`、换主机（apex / mail 两侧）都是 1101，而同主机上新脚本 200 ⇒
坏的是这个脚本的版本/DO 迁移记录。任何脚本只要 `script_name` 指向它（跨脚本 DO 绑定）也一起 1101；
但用 `namespace_id` 直接绑它那块存储反而能起来 —— 说明坏的是「脚本级 Class 导出/迁移状态」这一层。

**唯一出路是删脚本重建**（与 AGENTS §5 记的 `10074/10061/10064` 互锁一致）：
`DELETE /scripts/{name}?force=true` 会连 sqlite DO 命名空间一起删；重建时必须
`migrations: { new_tag, new_sqlite_classes: ["Meter"] }` 且**不写 `namespace_id`**，
然后重新 `PUT /accounts/{acc}/workers/domains` 绑自定义域、`PUT /scripts/{name}/schedules`
（body 必须是**顶层数组**）写 cron。12-13 按此清掉 26 个本项目脚本后，`/health` 立刻回到 200（7.567），
面板 17 494 B、Clash 23 137 B、sing-box 13 184 B 全部正常。

**代价与教训**：DO 里的 users/用量随命名空间一起没了（登录仍靠 `uuid`/`pwd`/`kek` 三个 env）。
所以「部署后 1101」要分两步判：先怀疑产物（用极小模块 + 极小混淆包对照），
再用**新脚本装同一份产物**判脚本记录 —— 后者一旦坏，改代码和改混淆参数都不会好。

## 公共 SOCKS5 与 x.com 的实测口径

7.568 之后为「能否到非 CF 站」换过一轮源（`hproxy-com` / `iplocate` / `KangProxy` / `proxy-scraper.de` +
四条老源，共 8 条），并把验证靶子从 `1.1.1.1:443` 改成 `www.example.com:80` 的**真实状态行**。
局部验证（面板 POST `op=socks&refill=1`）稳定给出「共 400 条，验证成功 7–8、能到非 CF 站 7–8 条」——
源侧的可用率就是 2% 量级，不是抓取没生效。

同一台机器、同一条线路，用 `.tmp-sim/xprobe.mjs 20 x.com` 逐条建立真实 VLESS+TLS 连接测站点可达：

| 版本 | 路径 | 200/20 |
|---|---|---|
| 7.568 | 直连 + CF 中继 | 8 |
| 7.569 | 再加「直连空关闭后走公共 SOCKS5」 | 8 |
| 7.570 | SOCKS 池跨 isolate 共享（KV `s5:pool`）+ cron 播种 | 7（冷启动首轮 3） |

结论：**公共 SOCKS5 这条腿确实跑起来了**（`/<uuid>/logs` 里能读到 `direct empty -> socks5 <ip>:1080` 与
`retry another node … from=<ip>:1080`，cron 每轮 `socks refilled: 400`），但 x.com 的 200 率没有变化。
失败形态是 TLS 握手阶段就断（`cert=OTHER`、`close 1006`），即**出口 IP 声誉**问题：免费公共代理和免费
CF 中继的出口大多在 x.com 的拒绝名单里，换协议/换源都绕不过，只能靠「找到并长期复用少数能通的出口」。
因此不要把这一项的成败记在源数量上；源数量只影响「有多少条候选可以试」。


## S. `/regions` 的 1102：冷 isolate 只有一次机会，分步剖面比猜更省事（7.571）

免费计划的 CPU 只有几十毫秒，而 `/<uuid>/regions` 的冷路径要「拉存活表 + 拉池子 + 建 1600 行 + 渲染 90 KB 页面」。
线上复现（`.tmp-sim/regs1102.mjs`，8 并发 × 3 轮）：**第 1 轮 2/8 返回 503**（p50 4190 ms），第 2、3 轮全 200（p50 891/962 ms）；
503 的响应体是 Cloudflare 的 `<title>Worker exceeded resource limits`，即 1102 族。

本地 mock 分项（`.tmp-sim/bench-panel*.mjs`，1600 行池子）：`buildPanelRows()` 冷建 **2.33 ms**、`decoratePanelRows` 40 行 0.05 ms、
`JSON.stringify` 1600 行 0.45 ms、排序 0.04 ms ⇒ **建表根本不是瓶颈**；而整路由 mock 的首屏 HTML 要 **5048 ms**，
`?page=2` 只要 6 ms。差额几乎全在 `ensureIsoCountries()` 的那次 ip-api 往返（网络墙钟，不是 CPU）。

因此 7.571 的修法是「别在首屏等网络 + 别每请求重算」：页面 HTML 加 30 s 键化缓存（键含用户/页/站点/配置摘要）、
行缓存 30 s → 90 s、国家码回填改为 `ctx.waitUntil`、`panelRow` 每行只查一次 `EG.famOf`。
另外加 `?prof=1`：它按顺序跑 alive/pool/build/decorate/render 五步并各自计时，**刻意清掉行缓存**——
不清测的就是「第二次访问」，而 1102 永远发生在第一次。以后遇到这类超限，先用它定位，不要靠猜。

### S1. 7.571 上线后 1102 并没有消失：根因是「建全表再切页」（7.572）

复测口径同上（8 并发 × 3 轮）：默认 HTML **6/24** 个 503、`?format=json` **9/24**、`?prof=1` **5/24**，
而 `?data=1&n=200` **24/24 全 503** —— 同一个请求单发却是 200 / 13904 B。结论：超限与响应大小无关，
只与「这条路径要不要一次建 1600 行」有关；而面板每条路径（HTML 分页、JSON、分段目录）**都是先建全表再 slice**。

7.572 把「排名」与「材料化」拆开：名次表只存四列（已探测/存活/等级序号/国家码），整份进 KV `panel:order`
（TTL 40 min，cron 每 30 min 用 `panelSeed()` 预建，池空不写）；名次内存缓存带签名（池子代际/行数/首个键/存活数），
池子一换就重建。上线后复测（口径同上）：默认 HTML **6/24**、`?format=json` **4/24**、`?data=1&n=200` **2/24**、
`?prof=1` **10/24** —— 数据段从 24/24 降到 2/24，说明「建全表再切页」确实是主因之一，但**默认 HTML 仍有 503**。

### S2. 剩下的那 6/24 是「为 1600 行建索引」（7.573）

`?prof=1&cold=1` 在线上拿到一次 200，打点是：`orderMs 36`（现算 1600 行名次）+ `buildMs 45`（建索引再材料化 40 行）、
`decoratedRows 40`、`renderMs 0`、`htmlBytes 91867`。**纯 JS 81 ms，而免费计划 CPU 只有 10 ms** —— 超限与响应大小无关。
根因是 `buildPanelPage` 无条件 `panelInputs(now)`：名次表命中 KV 也照样为全表建五张 Map。
7.573 改成「先切片、再只为切片建索引」(`pageInputs`)：存活表直接 `.get`，池子扫一遍只记本页命中的国家码。
同时 `?prof=1` 默认不再清缓存（冷路径要显式 `&cold=1`）—— 之前点两下 prof 自己就在制造 1102。

### S3. 真正的固定成本是「每请求读整池」（7.574）

7.573 上线后复测**更差**：默认 HTML 15/24、`?format=json` 11/24、`?data=1&n=5` 4/6 个 503。关键对照：
同窗口串行（1 并发、间隔 1 s）打 `/health` 6/6 200、`/stats` 4/4 200、`/proxyip` 3/3 200、`/cl` 3/3 200，
只有 `/regions` 全 503，且失败只用 300–400 ms（不是把 CPU 烧完的形态），响应体固定 4648 B `Worker exceeded resource limits`。
结论：超限来自 `/regions` **独有**的那几步固定 IO+CPU —— `ensurePool`（`px:pool:*` 目前 35 块密文，逐块解封 + JSON 解析）
与 `aliveList`（`px:seed`）；与渲染 90 KB、与行数、与并发都无关。
7.574 把读路径彻底改成「名次行 + 逐键事实」：`rowFromRank` 从 `PanelRank`（已有 `p`/`alive`/`rank`/`c`）拼出展示行，
其余列按键查 `QUALITY.getFor` / `EG.qualityOf` / `DEAD.rowOf`；`GET` 只在名次表为空时回退载池子一次，
`px:seed` 只在本 isolate 从未读过时读一次。池子仍服务于 POST 动作、`?geocc=1` 与 cron。

上线后同一脚本复测（8 并发 ×3 轮，`.tmp-sim/regs572.mjs`）：**默认 HTML 24/24 200**（7.573 是 15 个 503）、
`?format=json` 24/24、`?data=1&n=200` 24/24（7.571 是 24/24 全 503）、`?prof=1` 24/24；串行 1 并发 ×5
（`.tmp-sim/seq573.mjs`）也是 5/5 200、370–990 ms。**结论：1102 的固定成本就是「每请求读整池 + 为全表建索引」，
把读路径换成「名次行 + 逐键事实」后消失**。

`?prof=1` 一开始仍 13/24 个 503：它自己无条件跑 `aliveList` + `ensurePool`，测的是 GET 已经不跑的固定成本
（7.575 起默认口径与 GET 一致，冷启动那几段要 `&cold=1` 才测；复测 `?prof=1` 24/24 200）。

留待观察：KV 里的名次行带 `alive`/`p` 两列（它们是各 isolate 自己的观测），跨 isolate 读到的这份只是「cron 那次看到的」，
展示列因此有最多 10 分钟的口径滞后；要彻底分开就得让展示列一律走本地事实（`NODE_MEMORY.alive.has` / `QUALITY`），
名次行只决定顺序 —— 代价是每行多两次按键查表，等真实流量证明「列不准」成为问题时再做。


## §S4 名次表被空池毒化（7.575 面板「只剩 8 行」）

线上现象（2026-12-17）：`/<uuid>/regions?format=json&limit=0` 返回 `rows=8 total=8`，HTML 只有 8 个 `data-node`；
`/<uuid>/logs` 里 2026-12-16 09:00–16:00 每小时一条 `cron: budget exhausted: connect`，没有 `panel order` 报错。

根因（两条叠加）：
1. 7.574 起 GET 为躲 1102 不再预载整池，请求 isolate 里 `POOL_MEMORY.rows` 为空；`panelOrder` 在 KV
   `panel:order` 过期/缺失时回落 `refreshPanelOrder`，`panelInputs` 只剩 alive∪seed，把这 8 行**无条件**写进
   内存缓存与 KV（40 min），所有 isolate 从此只看到 8 行（`order.length>0` 也不会触发回退载池）。
2. `CronRound.run()` 用一个 try 包住 scanPool…siteFacts 七段：`scanPool` 在预算耗尽时抛
   `budget exhausted: connect`，`panelSeed` 永远被跳过，KV 名次表在 40 min 过期后只能由请求 isolate 用空池重建。

修法（7.576）：`full: true` 完整性标记（空池不写、读端只认带标记）；cron 七段各自 try/catch
（`stage(name, fn)`，日志前缀仍是 `cron: `）；`panelSeed` 先 `ensurePool` 再判空。测试 `[499]` 十条。

部署后验证（2026-12-17 01:31 +08，部署 01:02）：下一个 `*/30` cron（`cron:last` at=17:31:00Z）写出
`panel:order`（明文 124710 B、`full:true`、`listLen:1600`）；随后 `regions?format=json&limit=0` → `rows=1600 total=1600`、
`?format=json` 200 行、`?data=1&n=200` 200 行、HTML 40 个 `data-node`，全部 200。
注意：部署（新代码）到下一次 cron 之间最多 30 分钟仍只显示 alive∪seed 的 8 行 —— 这是「读路径不碰整池」的已知代价。

## §S5 名次表内存缓存起点错用 KV 写入时刻（7.577 面板间歇 1102）

线上现象（2026-12-18 00:20 +08，用户「现在地区界面又 1102 了」）：8 并发打 `/<uuid>/regions` 各路径，
cron（每 30 分钟 `*/30`，如 01:00:59 写出 `panel:order`）写完 10 分钟内实测全 200（`scale.mjs 8` 9 条路径 24×9 全 200，
p50 240–365 ms），**一过写后 10 分钟**（01:10:56 实测）几乎全灭：`data=1&n=1` 23/24、`n=20` 15/24、`n=40` 10/24、
`n=80` 2/24、`n=200` 3/24、`format=json&limit=1` 1/24、`limit=40` 0/24、默认 2/24、`page=1` 3/24（503 响应体均为
`Worker exceeded resource limits`）。

根因：`panelOrder()` 把 KV 条目里的 `at`（cron 写入时刻）当作内存缓存的起点：
`REGION_CACHE.order = { t: shared?.at || now, sig, list }`，而 `freshOrder(now, sig)` 要求 `now - t < PANEL_ORDER_MS`（600000）。
cron 每 30 分钟写一次、KV TTL 40 分钟 ⇒ 写后第 10 分钟起每个 isolate 的每次请求都判定内存缓存过期，
重新 `kvGet` + `unseal` 125 KB 密文（明文 JSON 93 KB、1600 行）+ `list.every(...)` 校验；并发一高就撞 10 ms CPU。

修法（7.577）：`t: now`，缓存寿命从「本 isolate 读到」起算；共享表内容与签名比对逻辑不变。测试 `[500]` 五条
（源码锁 `t: now` 且不含 `shared.at`；20 分钟前写入的 KV 条目仍可读，但 `REGION_CACHE.order.t === now`，
9 分钟后 `freshOrder` 仍命中）。

### S5 追记：7.577 部署触发 1101，脚本记录损坏须删建（12-18）

7.577 上传（17:30:30Z）后约 80 秒整站变为 500 `Error 1101 Worker threw exception`。排查排除代码与绑定：
用 deployments API 把此前正常运行的 v11 设回 100% 仍 1101；把 7.576（`9c9c425`）在干净 worktree 重建并上传仍 1101；
版本元数据、18 个绑定、KV 密封/KV 解密全正常；同账号另一 Worker 正常。
决定性判据（同 §R）：把一行 `export class Meter { … }` + `export default { fetch() { return new Response("OK-MINI") } }`
装进老脚本 `proxyx` 仍 1101 —— 坏的是脚本记录，不是产物。
处置：`DELETE /workers/scripts/proxyx?force=true` → 按备份 18 个绑定重建（DO 绑定不带 `namespace_id`，
`migrations: { new_tag: "v1", new_sqlite_classes: ["Meter"] }`）并上传重新 preflight 的 7.577 混淆包 →
`PUT /workers/domains`（nanlianqing.ccwu.cc → proxyx）、workers route `nanlianqing.ccwu.cc/*`、
`PUT /schedules`（顶层数组）→ `/health` 200（`version: 7.577`）。代价：DO 命名空间一起被删，DO 内 users/用量清零（KV 仍在）。
教训：任何「部署后 1101」先做「一行模块 → 老脚本」判据；命中就不要再改代码或混淆参数，直接删建。
另：本账号 Workers Logs / Tail 不可用（PATCH script-settings 开 observability 后 telemetry query 仍 count 0；
`tail.developers.workers.dev` 与 `*.workers.dev` 在本机网络不可达），拿不到异常栈。
