/**
 * 子请求门禁：`connect()` 与子请求 `fetch()` 只能经 `BudgetedIO`（AGENTS 第 5 条）。
 *
 * 为什么要有它：7.490 的 DNS 转发、7.491 的抓源与国码查询都是「功能加在额度层之前/之后，
 * 于是绕过了它」—— 平台按调用计 50 次子请求，账本却是 0，出事时（1101/1102）账本
 * 还会告诉你「很省」。逐处 review 记不住，所以把它变成机械判据：
 * 除额度出口本体外，任何裸 `fetch(` 都必须在 `tools/fetch-allow.json` 里登记，
 * 且登记必须带一句「为什么它不能走额度」。新增未登记即红，登记项失效也红。
 */
import fs from "node:fs";
import path from "node:path";

const ALLOW_FILE = "tools/fetch-allow.json";
const SELF = "src/core/budgeted-io.ts";
const ROOT = "src";

/** 统一成 POSIX 风格：允许名单里写的是 `src/core/x.ts`，Windows 上 walk 出来的是反斜杠。 */
function norm(p) {
  return p.split(path.sep).join("/");
}

/** 递归收集 .ts 文件。 */
function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else if (name.endsWith(".ts")) out.push(full);
  }
  return out;
}

/** 找出一个文件里所有裸 `fetch(` 的行号（跳过注释行，跳过 `xxx.fetch(` 这类方法调用）。 */
function bareFetchLines(src) {
  const hits = [];
  const lines = src.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const text = raw.trim();
    if (text.startsWith("//") || text.startsWith("*") || text.startsWith("/*")) continue;
    // 方法声明不是调用点：`async fetch(request: Request)` / `fetch(url: string)` 都跳过
    if (/^(async\s+)?fetch\s*\(\s*(request|req|url|input)\s*[:)]/.test(text)) continue;
    // 去掉行内注释后再判：`// 见 fetch()` 之类不该记成调用点
    const code = raw.split("//")[0];
    if (/(^|[^.\w])fetch\s*\(/.test(code)) hits.push(i + 1);
  }
  return hits;
}

const allow = JSON.parse(fs.readFileSync(ALLOW_FILE, "utf8"));
const allowKeys = new Set(allow.map((x) => `${x.file}#${x.line}`));
const problems = [];
const seen = new Set();

for (const file of walk(ROOT)) {
  const rel = norm(file);
  if (rel === SELF) continue;
  const src = fs.readFileSync(file, "utf8");
  for (const line of bareFetchLines(src)) {
    const key = `${rel}#${line}`;
    seen.add(key);
    if (!allowKeys.has(key)) problems.push(`${key} 裸 fetch( 未登记（应改走 budget.fetch，或写进 ${ALLOW_FILE} 并说明理由）`);
    else if (!String(allow.find((x) => `${x.file}#${x.line}` === key)?.why || "").trim()) {
      problems.push(`${key} 登记了但没有 why`);
    }
  }
}

for (const one of allow) {
  if (!seen.has(`${one.file}#${one.line}`)) {
    problems.push(`${one.file}#${one.line} 已登记但那一行没有裸 fetch(（代码搬走了就该删登记）`);
  }
}

if (problems.length) {
  console.error(`FAIL 子请求门禁：${problems.length} 个问题`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`子请求门禁通过：${allow.length} 处豁免（都有理由），其余全部走 BudgetedIO`);
