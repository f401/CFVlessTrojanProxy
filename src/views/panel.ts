import { loadNodes, pickProtos } from "./sub-common";
import { P_T, VERSION } from "../core/util";
import { escapeHtml, renderTemplate } from "./format";
import panelTpl from "./html/panel.html";

/**
 * 功能：控制面板视图 —— 六个分区各产一组占位符，整页骨架住在 panel.html。
 *
 * 为什么改成「类 + 模板」：旧版把 121 行 HTML 塞在一个函数里 —— 静态样式、六个独立分区、
 * 四个共享闭包混在一起，改一处要在大字符串里找位置，站点名/地区名靠手写 escapeHtml 兜底。
 * 现在静态结构与 CSS 住在 .html 文件（有语法高亮、能单独比对），每个分区只算自己那几个
 * 「已经转义好的值」，组装交给 renderTemplate。页面里所有插值在传值前都必须过 escapeHtml。
 */
export class PanelView {
  /** 触发面板的原始 URL（决定协议与口令的解析） */
  private readonly url: URL;
  /** 用户 uuid（面板与订阅链接的一部分） */
  private readonly id: string;
  /** 入口域名（订阅里显示的 server） */
  private readonly host: string;
  /** 访问用户页的页面口令，随用户链接保留 */
  private readonly key: string;
  /** 面板数据：缺数据时给空壳，模板里每个字段都有兜底文案 */
  private readonly info: Partial<PanelInfo>;
  /** 面板/订阅基址 `${origin}/${id}` */
  private readonly base: string;
  /** 本用户可用的协议清单（vless / trojan，取决于是否配了密码） */
  private readonly protos: string[];
  /** 已配置的地区列表（面板表单的默认值） */
  private readonly regions: string[];
  /** 客户端实际会看到的条目数 =（手动节点 + 地区）× 协议数 */
  private readonly nodeCount: number;

  /**
   * 功能：保存渲染需要的全部输入，并先算好三个派生量（基础地址、协议清单、节点数）。
   * @param env 环境变量
   * @param url 当前 URL（决定协议与口令）
   * @param id 用户 id
   * @param host 站点域名
   * @param key 页面口令（写进页面里的链接）
   * @param info 面板数据（缺数据时给空壳，模板里每个字段都有兜底文案）
   * @returns 无（构造即完成派生量计算）
   */
  constructor(env: Env, url: URL, id: string, host: string, key: string, info: PanelInfo | null) {
    this.url = url;
    this.id = id;
    this.host = host;
    this.key = key;
    this.info = info || {};
    this.base = `${url.origin}/${encodeURIComponent(id)}`;
    this.protos = pickProtos(env, url, Boolean(this.info[P_T + "Pwd"]));
    this.regions = this.info.regions || [];
    // 节点数 = 手动节点 × 协议数 + 地区节点 × 协议数（客户端实际会看到的条目数）
    this.nodeCount = loadNodes(env, host).length * this.protos.length + this.regions.length * this.protos.length;
  }

  /**
   * 功能：渲染整页 —— 六个分区各交一组占位符值，一次性套进模板。
   * @returns 完整 HTML
   */
  render(): string {
    return renderTemplate(panelTpl, {
      ...this.header(),
      ...this.identity(),
      ...this.subscriptions(),
      ...this.statusTable(),
      ...this.monitor(),
      ...this.behaviour(),
    });
  }

  /**
   * 功能：把口令拼进链接 —— 路径里已经有 ? 时必须用 &。
   * @param path 相对路径（可带查询串）
   * @returns 带口令的路径
   */
  private withKey(path: string): string {
    return this.key ? path + (path.includes("?") ? "&k=" : "?k=") + encodeURIComponent(this.key) : path;
  }

  /**
   * 功能：一行「键 → 值」。
   * @param k 键名
   * @param v 已转义的值
   * @param mono 是否用等宽字体（UUID / 节点地址用）
   * @returns tr 片段
   */
  private row(k: string, v: string, mono = false): string {
    return `<tr><td class="k">${k}</td><td class="${mono ? "u" : ""}">${v}</td></tr>`;
  }

  /**
   * 功能：一条带本站前缀的链接（挂在用户 id 下）。
   * @param path 相对路径
   * @param desc 说明
   * @param tag 左侧标签（YAML / JSON / ACTION …）
   * @param base 用户页基址或站点根地址
   * @returns tr 片段
   */
  private link(path: string, desc: string, tag: string, base = this.base): string {
    const href = escapeHtml(base + this.withKey(path));
    return `<tr><td class="t">${tag}</td><td class="u"><a href="${href}" target="_blank" rel="noreferrer">${escapeHtml(path)}</a></td><td class="d">${escapeHtml(desc)}</td></tr>`;
  }

  /**
   * 功能：页头占位符（站点名与版本号）。
   * @returns host / version 两个值
   */
  private header(): Record<string, string> {
    return {
      host: escapeHtml(this.host), version: VERSION,
      statsHref: escapeHtml(this.base + this.withKey("/stats?format=html")),
      regionsHref: escapeHtml(this.base + this.withKey("/regions")),
      today: escapeHtml(this.info.today || "0 B"),
      used: escapeHtml(this.info.used || "0 B"),
      quota: escapeHtml(this.info.quota || "不限"),
      available: String(this.info.aliveCount || 0),
    };
  }

  /**
   * 功能：身份分区占位符（UUID / 密码 / 协议）。
   * @returns idRow / pwdRow / protoRow
   */
  private identity(): Record<string, string> {
    return {
      idRow: this.row("UUID", escapeHtml(this.id), true),
      pwdRow: this.row("密码", `<details class="credential"><summary>点击查看密码</summary><code>${escapeHtml(String(this.info[P_T + "Pwd"] || "（未配置）"))}</code></details>`, true),
      protoRow: this.row("协议", this.protos.join(" + "), false),
    };
  }

  /**
   * 功能：订阅分区占位符（三种格式的导入链接）。
   * @returns clRow / sbRow / tyRow
   */
  private subscriptions(): Record<string, string> {
    return {
      clRow: this.link("/cl", "Clash / mihomo / Clash Verge Rev", "YAML"),
      sbRow: this.link("/sb", "sing-box（含 TUN 入站）", "JSON"),
      tyRow: this.link("/ty", "Base64 分享串（v2rayN / Shadowrocket）", "B64"),
    };
  }

  /**
   * 功能：状态分区占位符（节点数、地区、当前节点、用量）。
   * @returns 状态表六行的值
   */
  private statusTable(): Record<string, string> {
    return {
      nodeCountRow: this.row("节点数", this.nodeCount + " 个（含地区节点 " + this.regions.length * this.protos.length + " 个）", false),
      regionRow: this.row("地区出口", escapeHtml(this.regions.length ? this.regions.join(" / ") : "暂无可用的地区 proxyip"), false),
      coloRow: this.row("本机房", escapeHtml((this.info.colo || "—") + "　|　" + (this.info.funnel || "-")), false),
      curTputRow: this.row("当前节点 · 吞吐优先", escapeHtml(this.info.curTput || "（未定）"), true),
      curLatRow: this.row("当前节点 · 延迟优先", escapeHtml(this.info.curLat || "（未定）"), true),
      expireRow: this.row("到期", escapeHtml(this.info.expire || "长期"), false),
    };
  }

  /**
   * 功能：监控与调试分区占位符（健康、用量、日志、池子、探测端点）。
   * @returns 监控表各入口的链接
   */
  private monitor(): Record<string, string> {
    // 每一行都是「一个只读/诊断端点 + 它做什么」。地区浏览器与连通性测试是
    // 地区质量重设计新增的两个入口：前者列全部已知节点，后者经 ?tfb= 实探任意网站。
    return {
      healthRow: this.link("/health", "服务健康、节点池与当前机房", "GET", this.url.origin),
      statsRow: this.link("/stats", "用量 JSON（上行/下行/连接数）", "JSON"),
      statsHtmlRow: this.link("/stats?format=html", "用量看板：进度条 + 各入口实测 RTT/机房 + 最近错误", "HTML"),
      logsRow: this.link("/logs", "最近 50 条异常（仅当前 isolate）", "JSON"),
      poolRow: this.link("/proxyip", "代理池状态：当前节点、备选（含国家）、黑名单、轮换策略", "JSON"),
      refreshRow: this.link("/proxyip?refresh=1", "手动触发一轮扫描（验 20 个候选，约 20–40 秒）", "ACTION"),
      debugHostRow: this.link("/debug?host=example.com", "查某域名的 A / AAAA 解析结果", "DEBUG"),
      debugProbeRow: this.link("/debug?probe=1.2.3.4:443", "单点探测某个候选 proxyip 是否可用", "DEBUG"),
      regionsRow: this.link("/regions", "地区偏好、固定节点与网络质量", "HTML"),
      connTestRow: this.link("/debug?tfb=example.com&n=2", "连通性测试：任意网站经直连+中继实探，结果写入目标站延迟", "DEBUG"),
    };
  }

  /**
   * 功能：行为说明分区占位符（切换策略由面板数据决定，其余是模板静态文本）。
   * @returns policy 的值
   */
  private behaviour(): Record<string, string> {
    return { policy: escapeHtml(this.info.policy || "失败 5 次才换，切换后驻留 6 小时") };
  }
}

/**
 * 功能：渲染控制面板（薄入口 —— 路由与单测都从这里进）。
 * @param env 环境变量
 * @param url 当前 URL
 * @param id 用户 id
 * @param host 站点域名
 * @param key 页面口令
 * @param info 面板数据
 * @returns 完整 HTML 字符串
 */
export function renderHtml(env: Env, url: URL, id: string, host: string, key: string, info: PanelInfo | null) {
  return new PanelView(env, url, id, host, key, info).render();
}
