// 中继出口族的「直接探明」：让中继自己说「我是 v4 还是 v6」，而不是等页面尺寸去反推。
//
// 为什么需要它（7.445）：判定层反推 v4 的条件是「经中继拿到 >2 KB 页面」（`egDerive`），
// 而池子里约一半出口是 v6 ⇒ 成功率只有约 1/8，`eg4` 永远长不起来；反推 v6 又要求
// 「同一站点历史上出过整页对照」，冷 isolate 里根本不存在 —— 于是选路只能盲挑。
// 这里换一个信息源：中继到 `icanhazip.com`（CF 托管、TLS 1.3、回包就是一个地址字面量）
// 请求一次，回包里有 ':' 就是 v6 出口。一次 `connect()` 换一条确定的族事实。
import { cnt } from "../core/counter";
import { NODE_MEMORY } from "../core/node-memory";
import { splitRelay } from "../core/relay-addr";
import { eachLimit } from "../core/util";
import type { BudgetedIO } from "../core/budgeted-io";
import { EG, qualityCode } from "../facts/egfacts";
import type { EgDetail } from "../facts/egfacts";
import { IpKind } from "../core/enums";
import { doFetch } from "../store/meter-client";
import { ensureAlive } from "./alive";

/** 回包就是出口地址本身，所以这个主机名既是目标也是「族的答案」 */
const FAM_HOST = "icanhazip.com";
/** 一轮最多探 6 条：免费计划全局同时只有 6 个 `connect()`，探活已经吃掉大部分名额 */
export const FAM_BATCH = 6;
/** 并发 2：这个探测只是「补事实」，不该和探活/站点判定抢并发 */
const FAM_CONC = 2;
/** 结论年龄超过这个值就复验：反推出来的族可能是错的，错标会一直骗选路到 TTL 到期 */
const FAM_REVERIFY = 90 * 60_000;
/**
 * 真握手一律借计量 DO 的 CPU 走：Worker 请求里 userland TLS 跑不完（免费版 CPU 只有几十毫秒），
 * 这也是 `?tf=` / `?tfb=` 一开始就把握手放进 DO 的原因（7.450 前这里在 Worker 里直接
 * `probeTf`，六条候选烧掉六个 `connect()` 却一条事实都写不出来）。
 */
const DO_PROBE_ID = "fam-probe";

/** 只认纯地址字面量：中继把回包换成了错误页时宁可留「未知」，也不要写错族 */
const V4_RE = /^\d{1,3}(?:\.\d{1,3}){3}\s*$/;
const V6_RE = /^[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}\s*$/i;

/** 出口明细来源：`ipwho.is` 免费、无需密钥、走 HTTPS（`ip-api.com` 免费版只支持 HTTP，过不了这里的 TLS 中继） */
const DETAIL_HOST = "ipwho.is";

/**
 * ISP/组织名里的机房关键词（小写匹配）。只收「看到就一定是机房」的词：
 * 命中不了就留未知（倍率 1.0），绝不用「猜」的方式填 `q` —— 猜错会按 ×1.6 压后一条实测能用的中继。
 */
const HOSTING_WORDS = [
  "cloudflare", "amazon", "aws", "google", "microsoft", "azure", "digitalocean", "linode",
  "vultr", "hetzner", "ovh", "contabo", "leaseweb", "oracle", "alibaba", "tencent", "choopa",
  "m247", "datacamp", "hostinger", "server", "data center", "datacenter", "hosting", "cloud",
];

/** 移动网络关键词：运营商名里带这些词的基本就是蜂窝出口 */
const MOBILE_WORDS = ["mobile", "cellular", "wireless", "gsm", "lte"];

/**
 * 功能：从 ISP/组织名推断网络类型（只在词面明确时给结论）。
 * @param text ISP 或组织名（来自 `ipwho.is` 的 `connection.isp` / `connection.org`）
 * @returns {IpKind | null} 网络类型（认不出来返回 null，由调用方决定是否落库）
 */
export function kindOfIsp(text: string): IpKind | null {
  const t = String(text || "").toLowerCase();
  if (!t) return null;
  for (const w of HOSTING_WORDS) if (t.includes(w)) return IpKind.Hosting;
  for (const w of MOBILE_WORDS) if (t.includes(w)) return IpKind.Mobile;
  // 认不出来就留「住宅/未知」（倍率 1.0）：这里**不能**默认成商业或住宅再给个非 1 的倍率，
  // 否则「探到明细的中继」会系统性地比「没探过的中继」更差，等于惩罚认真探测的那条路径。
  return null;
}

/**
 * 功能：把「我的出口地址」这段回包翻译成族号。
 * @param text 回包正文（取开头那段可打印文本）
 * @returns 6 / 4 / 0（0 = 不是纯地址字面量，宁可留未知也别写错）
 */
export function familyOfText(text: string): number {
    const t = String(text || "").trim();
    return V6_RE.test(t) ? 6 : V4_RE.test(t) ? 4 : 0;
}

/**
 * 中继出口族探测器：把「这条中继的出口是 v4 还是 v6」写进出口族事实表。
 */
export class RelayFamilyProbe {
    /**
     * 功能：一轮补事实 —— 先补「族未知」的存活中继，再用剩余名额复验「结论陈旧」的。
     * @param env 环境变量（探测要借计量 DO 的 CPU 做真握手）
     * @param gate 本轮额度（每条探到族的中继还要发一次直连子请求问明细）
     * @returns {Promise<{ tried: number; learned: number }>} 试了几条、真正学到几条
     *   （7.464 前只回「试了几条」，于是 6 条候选全失败时调用方以为「探了 6 条」，快照却一行都写不出来）
     */
    async round(env: Env, gate: BudgetedIO): Promise<{ tried: number; learned: number }> {
        // 冷 isolate 的存活表是空的：先走唯一入口补齐（种子名单 → alive，只搬名字）。
        // 必须放在取候选之前 —— 否则第一轮永远没候选，`?fam=1` 会一直回 tried:0。
        if (!NODE_MEMORY.alive.size) await ensureAlive(env);
        // 存活表里 key 是 `host:port`，事实表的键是 IP：先把两者对上，复验时才能按 IP 反查 key
        const alive = new Map<string, string>();
        for (const key of NODE_MEMORY.alive.keys()) {
            const ip = splitRelay(key, 443)[0];
            if (ip) alive.set(ip, key);
        }
        const todo: string[] = [];
        for (const [ip, key] of alive) {
            // 已知族的跳过：事实有 90 分钟复验期（FAM_REVERIFY），重复探只会白烧 connect 名额
            if (EG.famOf(ip) !== 0) continue;
            todo.push(key);
            if (todo.length >= FAM_BATCH) break;
        }
        // 名额还有剩就复验陈旧结论：反推的族写错过（v6 出口被标成 v4），错标比未知更伤 ——
        // 未知只是按 ×2 探索，错标会按 ×1 优先，于是每几次请求就撞一次 403。
        if (todo.length < FAM_BATCH) {
            const picked = new Set(todo.map((key) => splitRelay(key, 443)[0]));
            for (const ip of EG.staleList(FAM_REVERIFY)) {
                if (picked.has(ip)) continue;
                const key = alive.get(ip);
                // 已经不在存活表里的不探：为一条连不上的中继烧 connect 名额是纯亏
                if (!key) continue;
                todo.push(key);
                if (todo.length >= FAM_BATCH) break;
            }
        }
        if (!todo.length && !alive.size) {
            // 连种子名单都没有：这一轮没得探，也不再自己造候选（7.466 的池子随机片是 0/18）。
            // 留着这条分支是为了让「一轮什么都没做」与「探了但全失败」在日志里分开。
            return { tried: 0, learned: 0 };
        }
        if (!todo.length) return { tried: 0, learned: 0 };
        cnt("famProbe", todo.length);
        // 只有 probeOne 返回了族号才算「学到」：池子里相当一部分中继已经死了，
        // 试 6 条只成功 1 条是常态（线上 12 小时统计：famProbe 48 / famProbeFail 44）。
        let learned = 0;
        await eachLimit(todo, FAM_CONC, async (key) => {
            const fam = await this.probeOne(env, gate, key);
            if (fam) learned += 1;
        });
        return { tried: todo.length, learned };
    }

    /**
     * 功能：问一条中继「你的出口是 v4 还是 v6」，成功就把答案（含国家/网络类型）写进事实表。
     * @param env 环境变量（真正握手的 DO 在这里）
     * @param gate 本轮额度（出口明细那一步要发一次直连子请求）
     * @param key 中继键 `host:port`
     * @returns 4 / 6 / 0（0 = 没探到，事实保持未知）
     */
    async probeOne(env: Env, gate: BudgetedIO, key: string): Promise<number> {
        const ip = splitRelay(key, 443)[0];
        if (!ip) return 0;
        const out = await this.probeViaDo(env, FAM_HOST, key);
        // 基础设施失败已经在自己那一层记过 `famDoFail`：这里不再记 `famProbeFail`，
        // 否则「探测这条链断了」会被算成「这批中继都是坏的」，排障会查错方向
        if (out.why === "do-fail") return 0;
        if (out.status !== 200 || out.bytes <= 0) {
            // 探不到不算结论：可能是中继只肯转发 CF 托管站点、也可能是握手失败，两种都不该写成任何族
            cnt("famProbeFail");
            // 7.513：连不上的中继从存活表里摘掉。它们多是 `seedCold` 按先验乐观塞进来的名字
            // （族未知、没验过），留在表里会让每条新连接都白烧一次 2.5 秒超时；
            // 摘掉不影响判定表：真正死掉的中继由 `DEAD` 独立记录，下一轮扫描还能重新发现它。
            NODE_MEMORY.alive.delete(key);
            // 摘除节点也必须作废排行缓存：缓存键按站点存，2 小时内的旧样本会
            // 把这条已摘除的中继继续留在 rank[0]，直到 30 秒缓存自然过期。
            NODE_MEMORY.rankCache.clear();
            NODE_MEMORY.invalidateRanks(); // 评分器按 generation 缓存，只清 map 不够
            return 0;
        }
        const fam = familyOfText(out.head);
        if (!fam) {
            cnt("famProbeFail");
            return 0;
        }
        // 换一个信息源问国家/网络类型：**用出口 IP 直连问**，不再经中继（中继只肯转发 CF 托管站点，
        // 经它问 `ipwho.is` 从来都是失败，7.465 的 12 小时计数就是 10/10 失败）。
        const det = await this.probeDetail(gate, out.head.trim() || ip);
        EG.observe(ip, fam, det);
        // 两个计数必须写成字面量调用：接线扫描只认 cnt("名字") 的写法，三元里的名字会被判成「登记了但没人写」
        if (fam === 6) cnt("famV6");
        else cnt("famV4");
        return fam;
    }

    /**
     * 功能：只问「这条中继的出口是什么」，不写事实（`?fam=1&rx=<host:port>` 的诊断入口用）。
     * 为什么单独留一个：`probeOne` 探不到时只回 0，分不清「中继连不上」与「回包不是地址字面量」；
     * 排障时必须看到 DO 回包的 `status/bytes/head` 才能判断是哪一种。
     * @param env 环境变量（握手要借计量 DO 的 CPU）
     * @param key 中继键 `host:port`
     * @returns 族号与 DO 回包的三项原始字段（族号 0 = 回包不是纯地址字面量）
     */
    async sniff(env: Env, key: string): Promise<{ fam: number; status: number; bytes: number; head: string; why: string }> {
        const out = await this.probeViaDo(env, FAM_HOST, key);
        return { fam: familyOfText(out.head), status: out.status, bytes: out.bytes, head: out.head, why: out.why };
    }

    /**
     * 功能：借计量 DO 的 CPU 真做一次握手（Worker 请求里跑不完 userland TLS）。
     *
     * 为什么要把失败分类（7.498）：这里原来把「DO 端点坏了」「中继连不上」「握手没回包」
     * 三种结局都揉成同一个空值，调用方只能统一记 `famProbeFail` —— 于是 `/meter/tf` 整段
     * 挂掉时，仪表上看起来跟「这批中继都死了」一模一样，而真凶是中继探测整体没在工作。
     * 现在用 `why` 把三种分开：`do-fail` 单独记 `famDoFail`，中继级失败仍记 `famProbeFail`。
     * @param env 环境变量
     * @param host 目标主机
     * @param key 中继键 `host:port`
     * @returns 三项原始字段 + 失败分类（`ok` / `do-fail` / `relay-fail` / `no-answer`）
     */
    private async probeViaDo(
        env: Env,
        host: string,
        key: string,
    ): Promise<{ status: number; bytes: number; head: string; why: "ok" | "do-fail" | "relay-fail" | "no-answer" }> {
        const empty = { status: 0, bytes: 0, head: "", why: "do-fail" as const };
        try {
            const r = await doFetch(env, DO_PROBE_ID, `https://meter/tf?h=${encodeURIComponent(host)}&r=${encodeURIComponent(key)}`);
            // 状态码先判：5xx / 404 的错误体也是合法 JSON，直接读字段会把「端点坏了」当成「中继没通」
            if (!r.ok) {
                cnt("famDoFail");
                return empty;
            }
            const body = (await r.json()) as { ok?: boolean; status?: number; bytes?: number; head?: string };
            if (!body) {
                cnt("famDoFail");
                return empty;
            }
            if (body.ok === false) return { status: 0, bytes: 0, head: "", why: "relay-fail" };
            const status = Number(body.status) || 0;
            const bytes = Number(body.bytes) || 0;
            const head = String(body.head || "");
            if (status !== 200 || bytes <= 0) return { status, bytes, head, why: "no-answer" };
            return { status, bytes, head, why: "ok" };
        } catch {
            // DO 不可达 / 回包不是 JSON：这一条算「基础设施失败」，与「中继连不上」分开记
            cnt("famDoFail");
            return empty;
        }
    }

    /**
     * 功能：拿**出口 IP** 直接问国家与网络类型（不再经中继）。
     * 为什么不能经中继：proxyip 中继只肯转发 CF 托管站点（7.413 实测：让中继直连 gstatic /
     * github 全是 `SSL alert number 40`），而 `ipwho.is` 不在 CF 后面 —— 线上 7.465 的 12 小时
     * 计数是 `famProbeFail` 62 / `famV4` 5 / `famV6` 5 / `famDetailFail` 10、`famDetail` 0，
     * 也就是**每一条探到族的中继，明细都必然拿不到**。现在改成「拿到出口 IP 之后由 Worker
     * 自己直连问这个 IP 的归属」：一次直连子请求，不占 DO 的 CPU，也不依赖中继的转发策略。
     * 失败一律返回空对象：明细是**加分项**，拿不到不影响族事实落库。
     * @param gate 本轮额度（明细是一次真子请求，必须经 `BudgetedIO` 记账）
     * @param ip 中继出口 IP（`probeOne` 刚从中继回包里拿到的那个）
     * @returns {Promise<EgDetail>} 出口明细（可能为空对象）
     */
    private async probeDetail(gate: BudgetedIO, ip: string): Promise<EgDetail> {
        const empty: EgDetail = {};
        if (!ip) return empty;
        let text = "";
        try {
            const resp = await gate.fetch(`https://${DETAIL_HOST}/${encodeURIComponent(ip)}`);
            if (!resp.ok) {
                cnt("famDetailFail");
                return empty;
            }
            text = await resp.text();
        } catch {
            // 直连也可能被本机网络/DNS 卡住：明细是加分项，失败不该影响族事实
            cnt("famDetailFail");
            return empty;
        }
        // 回包可能带 BOM 或前导空白：跳过所有空白字符，从第一个非空白字符（也就是左花括号）开始解析
        const at = text.search(/\S/);
        if (at < 0) {
            cnt("famDetailFail");
            return empty;
        }
        let json: { success?: boolean; ip?: string; country_code?: string; connection?: { isp?: string; org?: string } };
        try {
            json = JSON.parse(text.slice(at)) as typeof json;
        } catch {
            // 回包不是 JSON（限流页/HTML 错误页）：按「没拿到明细」处理，不写任何推断
            cnt("famDetailFail");
            return empty;
        }
        if (json.success === false) {
            cnt("famDetailFail");
            return empty;
        }
        const det: EgDetail = {};
        if (json.ip) det.x = json.ip;
        if (json.country_code) det.cc = String(json.country_code).toUpperCase().slice(0, 2);
        // 只用 ISP/组织名里**明确**的机房/蜂窝关键词推断类型，认不出来就不写（倍率 1.0）
        const kind = kindOfIsp(`${json.connection?.isp || ""} ${json.connection?.org || ""}`);
        if (kind) det.q = qualityCode(kind);
        cnt("famDetail");
        return det;
    }
}

/** 进程内唯一实例：只被 cron 调用，不需要跨调用状态 */
export const RELAY_FAMILY = new RelayFamilyProbe();
