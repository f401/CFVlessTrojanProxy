// 测试专用出口：只在 dist/_test.js 里存在，生产包不含此文件
// `core/util.ts` 在 7.299 合回单个文件：字节编解码、SHA-224、WS 常量、三个超时预算、
// 并发闸、环境解析、协议名与错误文本都还在原处，只是不再各占一个文件。
export {
  P_T,
  P_V,
  SHADOW_DEFAULT,
  VERSION,
  WS_MAX_BUFFER,
  eachLimit,
  errMsg,
  secretPwd,
  sha224Bytes,
  sha224Mix,
  sha224Pad,
  sha224Words,
  SHA_H224,
  enc,
  shadowRate,
  toHex,
  toU8,
  uuidFromBytes,
  withTimeout,
} from "./core/util";
export { trimAged, dropExpired } from "./core/hostmem";
export { aesKey, b64d, b64e, seal, unseal } from "./store/crypto";
export { factsOut, freshTop } from "./store/factout";
export { MeterState } from "./store/meter-state";
export { MeterEndpoints } from "./store/meter";
export { FirstFrame, parseVLESS, parseTrojan, loadUsers, saveUsers, normAtyp, readAddr, UserIndex, UserCache, USERS } from "./proxy/protocol";
export { regionConfig, regionConfigList } from "./route/region-config";
// 用户表副本（7.469）：单测要能直接验证「听到更大的版本号就让副本失效」
export { DOH_ENDPOINTS, DNS as DNS_CACHE, DnsCache, checkTarget, isPrivateHost, isV4Literal, nat64FromV4 } from "./proxy/dial";
export { isPxHost, pxHostList } from "./core/hostmem";
export { isCfIp } from "./core/net";
export { httpProbe, isCfHost } from "./proxy/dial";
export {
  renderClash,
  renderSingbox,
  renderLinks,
  orderNodes,
  nodeLabel,
  tagOf,
  loadNodes,
  COLO_CITY,
  trojanPasswordOf,
  edgeCount,
} from "./views/sub";
export { regionEntries, REGION_SUB, RegionSubscription } from "./views/sub-common";
export { probeUrlOf } from "./core/util";
export { SubscriptionView } from "./views/sub";
export { RouteTable } from "./routes/table";
export { loadRtt, rttLearn, rttMark } from "./nodes/metrics";
export { HOSTS, HostProfile, siteKey } from "./nodes/metrics";
export { subHeaders, effectiveQuota } from "./core/lock";
export { ISOLATE, IsolateContext } from "./core/state";
export { NODE_MEMORY, NodeMemory } from "./core/node-memory";
export { ENTRY_MEMORY, EntryMemory, ERROR_MEMORY, ErrorMemory } from "./core/client-memory";
export { TRAFFIC_MEMORY, TrafficMemory } from "./core/traffic-memory";
export { RELAY_DEMAND, RelayDemand } from "./core/relay-demand";
export { POOL_MEMORY, PoolMemory } from "./px/pool-memory";
export { SELECTION_MEMORY, SelectionMemory } from "./px/selection-memory";
export { USAGE_MEMORY, UsageMemory } from "./store/usage-memory";
export { METER_CLIENT, MeterClientState } from "./store/meter-client";
export { KV_WRITES, KvWriteState } from "./store/kv";
export { FACT_SWITCHES, FactSwitches } from "./facts/factflags";
export { REGION_CACHE, RegionPageCache, DebugTables, buildPanelRows, decoratePanelRows } from "./route/read-models";
// 7.572 名次表与分页材料化：单测要能直接验「只材料化本页」与「签名不符就重建」
export { PANEL_ORDER_KEY, PANEL_ORDER_MS, PANEL_ORDER_TTL_S, buildPanelPage, panelOrder, refreshPanelOrder } from "./route/panel-rows";
export { EMPTY_CLOSE_BAD, NodeStatsTable, TEN_MB, ZERO_STAT } from "./nodes/stat";
export { SC } from "./core/const";
export { SEL, Selector } from "./px/selector";
export { FailBook } from "./px/failbook";
export { Rotation, dwellOf } from "./px/selector";
export { PickPath } from "./px/pickpath";
export { ThompsonPicker } from "./px/ts";
export { SitePick, PathPrefs } from "./px/pickpath";
export { SeedStore, SEED_STORE } from "./px/seed";
export { Connection } from "./proxy/connection";
export { stamp } from "./proxy/channel";
export { CAGG_MAX, ConnSettle, type SettleView } from "./proxy/conn-settle";
export { FLOW_TICK_MS, NODE_EMIT_GAP_MS, NODE_WIN_MS, SITE_WIN_MS, SampleWindow, ClientFlow } from "./proxy/connection";
export { ACC, ACC_MAX, ACC_MIN_BYTES, ACC_TTL_MS, ByteAccumulator, EMIT_BYTES, EMIT_WALL_MS } from "./proxy/conn-settle";
export { SAMPLE_MIN_BYTES, SAMPLE_STD_BYTES, SITE_MIN_BYTES, TRANSFER_ENOUGH, kbsOf, sampleWeight, stalledWindow } from "./proxy/conn-settle";
export {
  pFailFast,
  pcts,
  p90Of,
  capOf,
  costOf,
  scoreParts,
  effView,
  ageFactor,
  availOf,
  pFailOf,
  emptyCloseSuspect,
  freezeNode,
  isFrozen,
  usable,
  CANDS,
  CandidateBoard,
  ScoreModel,
} from "./nodes/score";
export { commitPool, ensurePool, nsOf, pxGet, flushPx, noteProbe, bumpProbeBad, rosterRelay } from "./px/pool";
export { ALIVE_MAX, AliveBoard, ProbeCooldown, COOLDOWN, PoolScan, SEED_COLD_N, aliveList, cronScan } from "./px/pool";
export { ScanAlive, ScanHouse, ScanProbe, probeBatch, probeOne, RetestQueue, RETEST } from "./px/scan";
export type { ProbeHit } from "./px/scan";
export { DIALER, Dialer } from "./proxy/dialer";
export { familyOfText, RELAY_FAMILY, kindOfIsp, FAM_BATCH } from "./px/relay-family";
export { SOCKET_DIALER, SocketDialer } from "./proxy/socket-dialer";
export { MeterDiagnostics } from "./store/meter-diagnostics";
export { Attacher } from "./proxy/attacher";
export { RegionPicker } from "./proxy/region";
export { cnt, cntDelta, cntUnsend, cntView, COUNTER, Counter } from "./core/counter";
export { CronLock, CRON_LOCK } from "./core/lock";
export {
  logErr,
  hostNodeMark,
  hostDirectMark,
  diagVerdict,
  hostScore,
  hostKey,
  HN_MAX_HOSTS,
  HN_MAX_NODES,
  errKind,
  errCount,
} from "./nodes/metrics";
export { ERRS } from "./nodes/errlog";
export { BUDGET_CAPS, BUDGET_KINDS, BudgetExhausted, BudgetLedger, isBudgetExhausted } from "./core/budget-ledger";
export { BudgetedIO } from "./core/budgeted-io";
export { REFILL_MAX, tlsHello, probeProxy, probeSni, refillPool, chunks, poolSources, POOL_SOURCES, POOL_ENOUGH, SOURCES, pxPolicy, RawProbe, takePoolLine } from "./px/probe";
export { WarmPacer, WARM, seedAlive } from "./px/warm";
export { SOCKS, SocksPool, SOCKS_SOURCES, SOCKS_MAX, SOCKS_VERIFY_MAX } from "./px/selector";
export { socksConnectReq, socks5Open } from "./core/budgeted-io";
export { regionListAsync, QUALITY_SOURCES, qualityFromIpApi, mergeQuality, IpQualityTable, QUALITY, qualityOf, ProbeCoverage, COVERAGE, ConnObservation, CONN_OBS } from "./px/regions";
export { PEND, PendingLedger, RESTORE_MAX, getSnap, kvGetStrict, nodeSnapGet, mergeNodeSnap, NODE_SNAP, NodeSnapCache, flushSnap, usageSnapWrite, readStats, restorePick } from "./store/index";
export { SnapshotState, SNAP } from "./store/snapshot";
export { doFetch, meterGet, meterRing } from "./store/meter-client";
export { runCron } from "./routes/cron";
export { health } from "./routes/health";
export { ProxyipView, proxyip } from "./routes/proxyip";
export { AdminView, admin } from "./routes/admin";
export { SubscriptionRoutes, subscription } from "./routes/subscription";
export { debug, DEBUG, DebugActions, DebugMeterProbes, DebugSuite } from "./routes/debug";
export { regions, RegionsView, nodeCheckConclusion, countryOf } from "./routes/region-panel";
export { levelBadge, kindLabel, familyLabel, ccTag, flagLabel, egLabel, psLabel, dnsLabel, groupRows } from "./views/regions";
export {
  DebugBench,
  DebugDiag,
  DebugNets,
  DebugProbe,
  DebugTf,
} from "./routes/debug-nets";
export { renderStatsHtml } from "./views/stats";
export { PanelView, renderHtml } from "./views/panel";
export { fmtBytes, escapeHtml, renderTemplate } from "./views/format";
export { statsNodeRows } from "./nodes/stats-rows";
export { randomPwd } from "./edge/auth";

export { renderAdmin, renderAdminHint, renderLogin } from "./views/admin";
export { RATE_LIMIT, RateLimiter, adminAuthed, sha256Hex, sessionToken } from "./edge/auth";
export { html, CSP_STATIC, SEC_HEADERS } from "./edge/respond";
export { UploadStream, WS_UP_QUEUE_MAX, wsToStream } from "./proxy/ws-in";
export { pipeBack } from "./proxy/tunnel";
export { VT_TTL_MS } from "./facts/verdict";
export { vtDelta, vtLoad, vtAck, vtNack } from "./store/verdictsync";
export { syncAckAll, syncNackAll } from "./store/verdictsync";
export { recordTraffic } from "./facts/observe";
export { DIRECT, chanKey, nodeKeyOf } from "./facts/channel";
export { pxDecision } from "./proxy/pxhook";
export { DECISION_WHY, HARD_DECISION_WHY } from "./proxy/policy";
export { DNS_BATCH, SHARE_PEND, SHARE_SNAP, TFB_CALLS, SUB_FIXED, SUB_FIXED_N, USERS_CALLS, planRound, planView } from "./route/budget";
export { Prefs } from "./facts/prefs";
export { vetoRelay, relayProbeNote } from "./facts/relay-health";
export { HEALTH, RelayHealth, ipOf } from "./facts/relay-health";
export { RelayLedger } from "./facts/relay-ledger";
export { VT, VT_SYNC, VerdictTable } from "./facts/verdict";
export { vtPrefer, vtWin } from "./facts/verdict";
export { Judge, JudgeMemory, JUDGE, CF_NEG } from "./facts/judge";
export { currentFacts, factOnce } from "./facts/factflags";
export { decide, POLICY, Policy } from "./proxy/policy";
export { decideCf } from "./proxy/policy";
export { rankOf } from "./proxy/policy";
export { FactRegistry, type FactEffect } from "./facts/fact-registry";
export { recordBlock, recordPass } from "./facts/observe";
export { runTfb, tfVerdict, tfClass, tfEscalate, tfBlockOk, tfRemember, pickFresh } from "./route/tfb";
export { TFB, TfbBook } from "./facts/tfbbook";
export { RELPERF, REL_SAMPLE_TTL, RelPerfTable, relCostFor, relCostOf, relNote } from "./facts/relperf";
export { Mode, St, IpKind, IpLevel, IpFamily } from "./core/enums";
export { BoundedMap, TimedMarks } from "./core/table";
export { EG, EG_BIG, EG_TINY, EG_TTL, EgFacts, egCounts, egDerive, FamFacts, FAM, EG_KINDS, qualityCode, qualityMul } from "./facts/egfacts";
export { CAP, CAP_MAX, CAP_TTL, CapFacts } from "./facts/capfacts";
export { ALIVE_TARGET } from "./core/const";
export { FACT_ALL, factList, factOn, factParse } from "./facts/factflags";
export { factMul } from "./facts/fact-registry";
export { PS, PS_BATCH, PS_TTL, PsFacts, psPrior } from "./facts/psfacts";
export { DEAD, DEAD_N, DeadFacts } from "./facts/deadfacts";
export { FO, FirstObs, FO_GRAY, FO_LIMIT, FO_PAGE, LAT, LatObs, spdSnapshot } from "./core/obs";
export { DNS, DnsFacts, DNS_TTL } from "./facts/dnsfacts";
export { BLK, BLK_BATCH, BLK_DELTA_MAX, BLK_GAP, BLK_MIN, BLK_PEN, BlkFacts } from "./facts/blkfacts";
export { FACT_TTL, PAGE_ABS, mergeAt, mergeBlk } from "./core/facts";
export { MeterAdd } from "./store/meteradd";
export { FactMerger } from "./store/factmerge";
export type { FactTables } from "./store/metershard";
export { readShards, saveState } from "./store/metershard";
export type { FactMergeTarget } from "./store/factmerge";
export { BLK_TTL, BIG_PEER, BIG_WIN, DEAD_TTL, TINY_ABS, WRITE_GAP, commitFact, factKey, isTiny } from "./facts/commitfact";
export { ShadowTable, SHADOW_TABLE, FACT, FactShadow, shadowCtx, shadowObs } from "./facts/factshadow";
/** 四类事实的门面（OOP 收口后唯一的上行/合并入口） */
export { FactsStore } from "./facts/factsstore";
/** 探测传输层：抽象与三个实现（userland TLS / 运行时 fetch / 明文 HTTP·80）同住 `core/transport.ts` */
export {
  GATEWAY_TRANSPORT,
  GatewayFetchTransport,
  HTTP80_TRANSPORT,
  Http80Transport,
  TRANSPORTS,
  TUNNEL_TRANSPORT,
  TransportRegistry,
  TunnelFetchTransport,
  probeTf,
} from "./core/transport";
export { relayIpOf, splitRelay } from "./core/relay-addr";
export { parseProxyIp } from "./proxy/dial";
export { CF_HTTP, CfHttpState, cfHttpCode, refreshCfHttp } from "./proxy/cfverdict";

export { handleDns, trojanUdpFrame } from "./proxy/dns";
export { ProxySession, handleUpgrade } from "./proxy/session";



export { CONNECT_MS, FIRST_BYTE_MS, FIRST_BYTE_RESCUE_MS, FIRST_BYTE_RETRY_MS, FIRST_BYTE_SUSPECT_MS, FIRST_UP_MS, UP_STALL_MS } from "./core/util";
export { safeSend } from "./core/util";
export { QUAL_SNAP, QUAL_SNAP_KEY, QualSnapState, qualSnapGet, qualSnapWrite } from "./store/qual-snap";
