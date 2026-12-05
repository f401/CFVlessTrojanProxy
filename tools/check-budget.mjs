#!/usr/bin/env node
/**
 * 功能：额度账本的构造点门禁。
 *
 * 为什么需要它：`BudgetLedger` 的形态默认值（`BUDGET_CAPS[cron]` 40 建连 / 48 子请求）
 * 会悄悄替调用方决定上限。7.567 的缺陷就是这么来的 —— route 层算出 `plan.sub`，
 * cron 轮却 `new BudgetLedger("cron")` 用默认值，两套额度并行了大半年没人发现。
 * 所以这条门禁只认两种写法：①在 `src/core/` 内（具名工厂 `forRequest/forScan/forDebug`
 * 统一声明上限）；②调用方显式传 caps 对象（例如 `new BudgetLedger("cron", { sub: plan.sub })`）。
 * 任何「就地 new 一本默认账本」的写法都会被判红。
 */
import fs from "node:fs";
import path from "node:path";

/** 扫描根目录 */
const ROOT = "src";
/** 允许构造账本的目录（上限声明集中在这里） */
const CORE_DIR = path.join("src", "core");
/** 构造点正则：抓到 new BudgetLedger( 及其同行是否带 caps 对象 */
const CTOR = /new BudgetLedger\(/;

/**
 * 功能：递归收集 .ts 文件。
 * @param dir 目录
 * @param out 结果数组
 * @returns 文件路径列表
 */
function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else if (name.endsWith(".ts")) out.push(full);
  }
  return out;
}

/** 违规项：文件:行号 + 该行文本 */
const bad = [];
/** 合法构造点计数，用于「门禁没瞎」的自检 */
let allowed = 0;

for (const file of walk(ROOT)) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.forEach((line, idx) => {
    if (!CTOR.test(line)) return;
    // 注释行不算构造点（文档里写示例是允许的）
    if (/^\s*(\*|\/\/)/.test(line)) return;
    const inCore = path.dirname(file) === CORE_DIR;
    // 显式 caps：同一行里出现 `{ ... }` 作为第二个实参
    const explicitCaps = /new BudgetLedger\(\s*"[a-zA-Z]+"\s*,\s*\{/.test(line);
    if (inCore || explicitCaps) allowed += 1;
    else bad.push(`${file}:${idx + 1} ${line.trim()}`);
  });
}

if (allowed === 0) {
  console.log("额度门禁失败：一个构造点都没扫到，判据可能已失效");
  process.exit(1);
}

if (bad.length) {
  console.log("额度门禁失败：以下构造点既不具名也不显式传上限");
  for (const item of bad) console.log("  " + item);
  process.exit(1);
}

console.log(`额度门禁通过：${allowed} 处构造点全部具名或显式声明上限`);
