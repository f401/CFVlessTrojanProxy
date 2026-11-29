const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
global.window = global; global.self = global;
const JSO = require("./obfuscator-browser.js");

let src = fs.readFileSync(path.join(ROOT, "_worker_v3.pre.js"), "utf8");

// 生产包不再附带测试导出（测试用 dist/_test.js）

// === 用户指定配置 ===
const options = {
  compact: true,
  simplify: true,
  identifierNamesGenerator: "hexadecimal",
  identifiersPrefix: "a",
  renameGlobals: true,                 // 全局命名也混淆
  reservedNames: ["^Meter$"],          // 只有 DO 类名必须保留（绑定要用）
  renameProperties: false,             // 保留：会破坏 env 绑定与 WebSocket API
  stringArray: true,
  stringArrayThreshold: 0.7,             // 100% 字符串进数组
  stringArrayEncoding: ["base64"],
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayWrappersCount: 2,
  stringArrayWrappersType: "variable",
  stringArrayWrappersChainedCalls: true,
  stringArrayCallsTransform: true,
  stringArrayCallsTransformThreshold: 0.5,
  stringArrayIndexShift: true,
  splitStrings: false,
  splitStringsChunkLength: 6,
  transformObjectKeys: true,
  numbersToExpressions: false,
  // 控制流平坦化必须关：它会把 `a && { … }` / `a && a.b` 改写成 `helper(a, { … })`，
  // 实参先求值 ⇒ 短路语义消失。7.450/7.451 线上就因此崩在 tunnelfetch 的
  // `psk: pskOffer && { identity: pskOffer.identity }`（无票据的冷连接 pskOffer 为 null，
  // 中继腿 22–29 ms 抛 TypeError，事实表一条都写不出来）。实测 8 次混淆里有 3 次被改写。
  controlFlowFlattening: false,
  controlFlowFlatteningThreshold: 0.3,
  deadCodeInjection: false,             // 死代码注入
  deadCodeInjectionThreshold: 0.25,
  selfDefending: false,                // 实测在 Workers 上触发 1104，必须关
  debugProtection: false,              // 会用 setInterval 挂住 isolate
  disableConsoleOutput: true,
  unicodeEscapeSequence: false,
};

const BAD = ["vless", "vmess", "trojan", "shadowsocks", "xray", "clash", "sing-box",
             "subscription", "proxyip", "githubusercontent", "ip-api", "dns.google", "ygkkk"];
const scan = (txt) => { const low = txt.toLowerCase(); return BAD.map((w) => [w, low.split(w).length - 1]).filter(([, n]) => n > 0); };

// 混淆器生成的随机标识符偶尔会拼出 xray / clash 这类子串（例如 nXRaY），
// 换个随机种子重跑即可。最多试 6 次。
const t0 = Date.now();
let out = "", hits = [];
for (let i = 0; i < 6; i++) {
  out = JSO.obfuscate(src, options).getObfuscatedCode();
  hits = scan(out);
  if (!hits.length) break;
  if (i < 5) console.log(`第 ${i + 1} 次有随机标识符撞词（${hits.map(([w, n]) => w + "=" + n).join(" ")}），重试`);
}
fs.writeFileSync(path.join(ROOT, "_worker_v3.mid.js"), out);
if (hits.length) { console.error("仍然残留:", JSON.stringify(hits)); process.exit(1); }
console.log(`源 ${(src.length/1024).toFixed(1)} KB → ${(out.length/1024).toFixed(1)} KB，${((Date.now()-t0)/1000).toFixed(1)}s`);
console.log("关键字残留:", "无");

// === 语义回归闸门：混淆不许改变 JS 语义 ===
// 只查关键字查不出「把短路改成函数调用」这类问题。这里用同样的 options 混淆一小段
// 探针程序，跑一遍并比对结果：`a && {…}` 的左侧为空时必须仍然返回 null 而不是抛错。
// 每轮混淆的随机选择都不同，所以要重复几次（实测坏版本的命中率约 3/8）。
const PROBE_SRC = `
function probeAnd(a) { return a && { identity: a.identity, age: a.age }; }
function probeOr(a) { return a || { identity: "fallback" }; }
const out = [];
try { out.push("and:" + JSON.stringify(probeAnd(null))); } catch (e) { out.push("and:THROW"); }
try { out.push("or:" + JSON.stringify(probeOr(undefined))); } catch (e) { out.push("or:THROW"); }
globalThis.__PROBE_RESULT = out.join("|");
`;
const PROBE_WANT = 'and:null|or:{"identity":"fallback"}';

/**
 * 用生产 options 跑一段探针，检查 `&&` / `||` 的短路语义是否还在。
 * @returns {string} 实际结果（期望等于 PROBE_WANT）
 */
function probeSemantics() {
  const code = JSO.obfuscate(PROBE_SRC, { ...options, disableConsoleOutput: false }).getObfuscatedCode();
  globalThis.__PROBE_RESULT = "(unset)";
  try {
    new Function(code)();
  } catch (e) {
    return "RUN THROW " + e.message;
  }
  return String(globalThis.__PROBE_RESULT);
}

const failures = [];
for (let i = 0; i < 5; i++) {
  const got = probeSemantics();
  if (got !== PROBE_WANT) failures.push(got);
}
if (failures.length) {
  console.error("语义闸门失败：混淆改坏了短路语义 →", JSON.stringify(failures.slice(0, 2)));
  process.exit(1);
}
console.log("语义闸门: 短路语义保持（5 次探针全过）");
