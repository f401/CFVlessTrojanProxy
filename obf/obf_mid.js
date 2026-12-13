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
  stringArrayThreshold: 1,               // 100% 字符串进数组：0.7 会让 30% 的字面量随机留在明文里
  stringArrayEncoding: ["base64"],
  // 12-13 线上事故（1101 Worker threw exception）：这两个开关会生成「自校验轮转引导」——
  //   (function(a,b){const c=a();while(!![]){try{ ... if (校验和===b) break; else c.push(c.shift()) } catch(e){ c.push(c.shift()) }} })(解码表, 票数)
  // 它在**模块求值阶段**运行：包越大（本包 1.3–2.0 MB、三万余次 a_0x 访问）这个循环在
  // workerd 里跑不完，启动 CPU 被吃光，运行时直接判 1101（不是 JS 异常 ⇒ 任何 try/catch 都抓不到，
  // 只有「只 import 不调用」的探针也照样 1101）。实测：同配置只关这两项 → 200。
  // 关掉后字符串数组仍然 base64 编码、下标不偏移、不洗牌，check-obf 的 a_0x 计数仍远大于 100。
  stringArrayRotate: false,
  stringArrayShuffle: false,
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

// 7.473：`OBF_FAST=1` 换一套「解析/运行更便宜」的字符串数组配置。
//
// 动机：线上 P50 CPU 15 ms 里，模块初始化占大头，而这四个开关的作用是——
// 把**每一次字符串字面量访问**都改成一次（甚至两次）包装函数调用：
// `stringArrayWrappersCount: 2` 包两层、`…ChainedCalls` 让两层互调、
// `stringArrayCallsTransform` 再把调用再包一层、`stringArrayIndexShift` 给每次下标加偏移。
// 请求路径上字符串访问极其密集（头部名、JSON 键、URL 片段），这笔开销是**运行时**的，
// 不是一次性的；包体也更大（1.6 MB vs 1.28 MB ⇒ 每个冷 isolate 都要多解析 32 万字节）。
//
// 保留的是真正影响「看得懂」的部分：标识符重命名（`renameGlobals`）、字符串进数组并 base64
// 编码（`stringArray` + `stringArrayEncoding` + 轮转/洗牌）、对象键转换。`check-obf` 的硬闸
//（严格关键字 0、`a_0x >= 100`、无明文 `class Meter`）在两种配置下都必须过。
const FAST = process.env.OBF_FAST === "1";
if (FAST) {
  options.stringArrayWrappersCount = 0;
  options.stringArrayWrappersChainedCalls = false;
  options.stringArrayCallsTransform = false;
  options.stringArrayIndexShift = false;
}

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
console.log("字符串数组配置:", FAST ? "fast（无包装调用）" : "default（两层包装 + 调用变换 + 下标偏移）");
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
