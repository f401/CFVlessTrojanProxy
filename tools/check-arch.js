// 架构门禁：分层方向、循环依赖、顶层可变状态、单文件体积
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "src");
const TYPES = path.join(ROOT, "types");

const LAYERS = ["core", "facts", "store", "nodes", "px", "proxy", "route", "views", "edge", "routes"];
const RANK = Object.fromEntries(LAYERS.map((l, i) => [l, i]));
// 当前没有允许的反向依赖；新增必须是显式的架构决策
const ALLOW = new Set();

function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

const files = walk(SRC);
const layerOf = (f) => {
  const rel = path.relative(SRC, f).split(path.sep);
  return rel.length > 1 ? rel[0] : "entry";
};

const problems = [];
const layerGraph = new Map();

for (const f of files) {
  // 类型导入在编译后消失，不算分层依赖
  const src = fs.readFileSync(f, "utf8").split("\n").map((l) => l.startsWith("import type") ? "" : l).join("\n");
  const rel = path.relative(ROOT, f);
  const lines = src.split("\n").length;
  if (lines > 560) problems.push(`${rel}: ${lines} 行，超过 560 行上限`);

  // 禁止 any：边界用 unknown + 收窄，别把类型系统关掉
  if (/(:\s*any\b|as any\b|<any>|any\[\]|Record<[^>]*\bany\b)/.test(src)) {
    problems.push(`${rel}: 出现 any（请用 unknown / 具体类型）`);
  }

  // 顶层 let / var：只允许 const
  const topLet = src.match(/^(?:export\s+)?(?:let|var)\s+[A-Za-z_$]/m);
  if (topLet) problems.push(`${rel}: 顶层可变绑定 ${topLet[0].trim()}`);

  // 顶层 const 容器同样是跨请求可变状态：只允许 src/core/state.ts 持有（S 之外的记账表一律收类）
  const topMut = src.match(/^const\s+[A-Za-z_$][\w$]*\s*(?::[^=\n]+)?=\s*new\s+(?:Map|Set|WeakMap|WeakSet)\s*\(/m);
  if (topMut && rel !== path.join("src", "core", "state.ts")) {
    problems.push(`${rel}: 顶层可变容器 ${topMut[0].trim()}（状态请放进 S 或收类）`);
  }

  // 通道事实（conn.via / conn.cf）只有一个写入点：src/proxy/channel.ts 的 stamp()。
  // 为什么：这几个字段散在 7 处各自赋值时，「钉节点」那条路径漏写 cf，出口地址族学习静默失效了一整版。
  if (rel !== path.join("src", "proxy", "channel.ts")) {
    const stamped = src.match(/\.(?:via|cf)\s*=(?!=)/m);
    if (stamped) problems.push(`${rel}: 通道字段 ${stamped[0].trim()} 只能经 channel.ts 的 stamp() 写`);
  }

  // 连接字段 `conn.node` 也只能经 stamp() 写：px 层的 `PickState.node` 是选路游标（src/px/），不在此列。
  if (rel.startsWith(path.join("src", "proxy")) && rel !== path.join("src", "proxy", "channel.ts")) {
    const nodeWrite = src.match(/\.node\s*=(?!=)/m);
    if (nodeWrite) problems.push(`${rel}: 连接字段 ${nodeWrite[0].trim()} 只能经 channel.ts 的 stamp() 写`);
  }

  // 通道盖章单点：`conn.via` / `conn.cf` 只能由 src/proxy/channel.ts 的 stamp() 写。
  // 为什么做成门禁：钉节点分支漏写一次 cf，出口族学习就静默失效一整个版本，且没有测试会变红。
  const stampRel = path.join("src", "proxy", "channel.ts");
  if (rel !== stampRel && /\.(?:via|cf)\s*=\s*["']/.test(src)) {
    problems.push(`${rel}: 直接改通道字段（请用 src/proxy/channel.ts 的 stamp()）`);
  }

  const from = layerOf(f);
  const deps = new Set();
  for (const m of src.matchAll(/from\s+"(\.[^"]+)"/g)) {
    const target = path.resolve(path.dirname(f), m[1]);
    const to = layerOf(target + ".ts");
    deps.add(to);
    if (from === to) continue;
    // core 的合法层级是 0，不能用真假值判断，否则 core 的反向依赖会绕过门禁。
    if (RANK[from] === undefined || RANK[to] === undefined) continue; // entry / test 文件不参与方向校验
    if (RANK[to] > RANK[from] && !ALLOW.has(`${from}->${to}`)) {
      problems.push(`${rel}: 反向依赖 ${from} -> ${to}`);
    }
    // 循环检查只看未登记的反向边；ALLOW 里的接缝是显式允许的
    if (!ALLOW.has(`${from}->${to}`)) {
      if (!layerGraph.has(from)) layerGraph.set(from, new Set());
      layerGraph.get(from).add(to);
    }
  }
}

// 循环依赖（按目录粒度）：对全部层跑 DFS，而不是只从第一个文件跑一次
const seen = new Set(), stack = new Set();
function dfs(layer, pathArr) {
  if (stack.has(layer)) {
    const cyc = pathArr.slice(pathArr.indexOf(layer)).concat(layer).join(" → ");
    problems.push(`循环依赖：${cyc}`);
    return;
  }
  if (seen.has(layer)) return;
  stack.add(layer);
  for (const d of layerGraph.get(layer) || []) dfs(d, pathArr.concat(layer));
  stack.delete(layer);
  seen.add(layer);
}
for (const layer of LAYERS) dfs(layer, []);

// 文件级循环：目录级 DFS 看不到同层互引，拆文件后很容易踩到（store/views 都拆过）
const fileGraph = new Map();
for (const f of files) {
  const src = fs.readFileSync(f, "utf8").split("\n").map((l) => (l.startsWith("import type") ? "" : l)).join("\n");
  const deps = [];
  for (const m of src.matchAll(/from\s+"(\.[^"]+)"/g)) {
    const base = path.resolve(path.dirname(f), m[1]);
    const cand = [base, base + ".ts", path.join(base, "index.ts")].find((x) => fs.existsSync(x) && x.endsWith(".ts"));
    if (cand) deps.push(cand);
  }
  fileGraph.set(f, deps);
}
const fSeen = new Set(), fStack = new Set();
function dfsFile(n, pathArr) {
  if (fStack.has(n)) {
    const i = pathArr.indexOf(n);
    problems.push(`文件级循环：${pathArr.slice(i).concat(n).map((x) => path.relative(ROOT, x)).join(" → ")}`);
    return;
  }
  if (fSeen.has(n)) return;
  fStack.add(n);
  for (const d of fileGraph.get(n) || []) dfsFile(d, pathArr.concat(n));
  fStack.delete(n);
  fSeen.add(n);
}
for (const f of files) dfsFile(f, []);

// types/*.d.ts 里的全局 declare 会掩盖漏 import（connect 就这么躲过一次 tsc）。
// 只允许 Workers 真正的运行时全局；其余必须 import。
for (const f of walk(TYPES)) {
  const src = fs.readFileSync(f, "utf8");
  for (const m of src.matchAll(/^\s*declare\s+(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm)) {
    if (m[1] !== "WebSocketPair") {
      problems.push(`${path.relative(ROOT, f)}: 全局声明 ${m[1]} 会掩盖漏 import（只允许 WebSocketPair）`);
    }
  }
}

// 行尾卫生：`\r\r\n`（双 CR）是「按行切开再 join("\r\n") 写回」留下的畸形行尾。
// 它不报错，但会让 git 把每一行都算成改动；而只数 `\r\n` 的检查抓不到它
// （`\r\r\n` 里本来就含一个 `\r\n`）—— 7.163 的文档脚本就这么把 AGENTS.md 与
// src/core/util.ts 各写坏了 300 多行。
const eolTargets = [...files, path.join(ROOT, "AGENTS.md")];
const DOCS = path.join(ROOT, "docs");
if (fs.existsSync(DOCS)) {
  for (const e of fs.readdirSync(DOCS, { withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith(".md")) eolTargets.push(path.join(DOCS, e.name));
  }
}
for (const f of eolTargets) {
  const t = fs.readFileSync(f, "utf8");
  const n = (t.match(/\r\r\n/g) || []).length;
  if (n) problems.push(`${path.relative(ROOT, f)}: ${n} 处 \\r\\r\\n（双 CR 行尾），应为单一 CRLF`);
}

const uniq = [...new Set(problems)];
if (uniq.length) {
  console.log("架构门禁失败：");
  for (const p of uniq) console.log("  ✗", p);
  process.exit(1);
}
console.log(`架构门禁通过：${files.length} 个文件，分层方向 / 目录与文件级循环 / 顶层状态 / 体积 全部 OK`);
