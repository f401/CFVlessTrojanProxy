import { escapeHtml, fmtBytes, renderTemplate } from "./format";
import { regionConfig } from "../route/region-config";
import adminTpl from "./html/admin.html";
import loginTpl from "./html/login.html";
import adminHintTpl from "./html/admin-hint.html";

/**
 * 渲染管理面板（用户列表 + 用量 + 增删操作）。
 * @param {URL} url 请求 URL
 * @param {Array<object>} users 用户列表
 * @param statsMap 用户编号到用量的映射
 * @param pageKey 用户控制页访问口令
 * @param statsHead 本次读取用量的用户数，负值表示全部
 * @returns {string} HTML
 */
export function renderAdmin(
  url: URL,
  users: { list: UserRec[] },
  statsMap: Record<string, { up: number; down: number; todayUp: number; todayDown: number }>,
  pageKey = "",
  statsHead = -1,
) {
  // 用 ?k=adminKey 直接打开面板时，表单 POST 也必须带同一个 k
  const ak = url.searchParams.get("k") || "";
  const opAction = "/admin/op" + (ak ? "?k=" + encodeURIComponent(ak) : "");
  const rows = users.list
    .map((u: UserRec) => {
      // 没读到用量与「用量为 0」是两件事：前者显示「—」，别编一个 0 出来
      const s = statsMap[u.id];
      const has = !!s;
      const used = has ? fmtBytes((s.up || 0) + (s.down || 0)) : "—";
      const today = has ? fmtBytes((s.todayUp || 0) + (s.todayDown || 0)) : "—";
      const dis = u.enabled === false;
      const ops = u.managed
        ? `<form method="post" action="${escapeHtml(opAction)}" class="operations">
             <input type="hidden" name="id" value="${escapeHtml(u.id)}">
             <button name="op" value="toggle">${dis ? "启用" : "禁用"}</button>
             <button name="op" value="reset">重置密码</button>
             <button name="op" value="del" onclick="return confirm('确定删除？')">删除</button>
           </form>`
        : `<span class="mu">环境变量${u.regions ? "（已配置地区，编辑后转托管）" : "，不可改"}</span>`;
      // 地区订阅配置：用户可挑地区/每区节点数/目标站点；env 用户提交后转成托管写入用户表。
      // 留空 regions=清除选择（回落全部地区的自动挑选）。
      const cfg = regionConfig(u);
      const cfgForm = `<form method="post" action="${escapeHtml(opAction)}" class="configuration">
        <input type="hidden" name="id" value="${escapeHtml(u.id)}"><input type="hidden" name="op" value="config">
        <label>地区 <input type="text" name="regions" placeholder="US,JP" value="${escapeHtml(cfg.regions.join(","))}"></label>
        <label>每区 <input type="number" name="topN" required min="1" max="8" value="${cfg.topN}"></label>
        <label>站点 <input type="text" name="targetHost" maxlength="253" placeholder="example.com" value="${escapeHtml(cfg.targetHost)}"></label>
        <button name="go" value="1">配置</button>
      </form>`;
      // 控制页/订阅都要带 pageKey（设了访问口令时）
      const kq = pageKey ? "?k=" + encodeURIComponent(pageKey) : "";
      const base = url.origin + "/" + encodeURIComponent(u.id);
      const panelHref = base + kq;
      const subClash = base + "/cl" + kq;
      const subSb = base + "/sb" + kq;
      const subTy = base + "/ty" + kq;
      // 地区自助面板：查质量/类型挑地区、勾选后自助写回订阅配置（管理员页保留入口）
      const regionHref = base + "/regions" + kq;
      return `<tr class="${dis ? "off" : ""}">
        <td data-label="UUID" class="u">${escapeHtml(u.id)}</td>
        <td data-label="密码" class="u">${u.pwd ? `<details class="credential"><summary>查看密码</summary><code>${escapeHtml(u.pwd)}</code></details>` : "<span class='mu'>—</span>"}</td>
        <td data-label="备注">${escapeHtml(u.note || "")}</td>
        <td data-label="状态"><span class="state">${dis ? "已禁用" : "已启用"}</span></td>
        <td data-label="今日">${today}</td>
        <td data-label="累计">${used}</td>
        <td data-label="入口与订阅" class="lnk">
          <a class="btn" href="${escapeHtml(panelHref)}" target="_blank" rel="noreferrer">打开</a>
          <button data-copy="${escapeHtml(subClash)}" title="复制 Clash 订阅">cl</button>
          <button data-copy="${escapeHtml(subSb)}" title="复制 sing-box 订阅">sb</button>
          <button data-copy="${escapeHtml(subTy)}" title="复制明文链接订阅">ty</button>
          <a href="${escapeHtml(regionHref)}" target="_blank" rel="noreferrer">地区</a>
        </td>
        <td data-label="操作">${ops}<details class="edit"><summary>地区配置</summary>${cfgForm}</details></td>
      </tr>`;
    })
    .join("");

  const total = users.list.filter((x) => x.enabled !== false).length;
  // 「没读到用量」只能在这批「真的去读了」的人里数：超过 ADMIN_STATS_MAX 的那部分是被刻意
  // 跳过的（面板不替他们付 DO 往返），把它们算成读取故障会让这个数字永远非零、真故障反而看不出来。
  const head = statsHead >= 0 ? users.list.slice(0, statsHead) : users.list;
  const skipped = users.list.length - head.length;
  const missing = head.filter((u: UserRec) => !statsMap[u.id]).length;
  const parts: string[] = [];
  if (missing) parts.push(`${missing} 个用户这次没读到用量（本次预算或 DO 抖动），用量列显示「—」`);
  if (skipped) parts.push(`另有 ${skipped} 个用户本次未取用量（只取前 ${head.length} 个）`);
  const missNote = parts.length
    ? `<div class="note" role="status"> ${parts.join("；")}</div>`
    : "";

  return renderTemplate(adminTpl, {
    userCount: String(users.list.length),
    enabledCount: String(total),
    missNote,
    opAction: escapeHtml(opAction),
    rows: rows || '<tr><td colspan="8" class="mu">还没有用户</td></tr>',
    disabledCount: String(users.list.length - total),
  });
}

/**
 * 渲染登录页。
 * @param {string} nonce 一次性串
 * @param {string} [err] 错误提示
 * @returns {string} HTML
 */
export function renderLogin(nonce: string, err?: string | null) {
  return renderTemplate(loginTpl, {
    nonce: escapeHtml(nonce),
    errHtml: err ? `<div class="err" role="alert">${escapeHtml(err)}</div>` : "",
  });
}

/**
 * 渲染“未配置 adminKey”的提示页。
 * @returns {string} HTML
 */
export function renderAdminHint() {
  return renderTemplate(adminHintTpl, {});
}
