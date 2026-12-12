import { COLO_CITY } from "./sub-common";
import { effectiveQuota } from "../core/lock";
import { fmtBytes, escapeHtml, renderTemplate } from "./format";
import statsTpl from "./html/stats.html";

/**
 * 渲染用量看板（进度条 + 各入口 RTT + 最近错误）。
 * @param {object} env Worker 环境
 * @param {string} id 用户 UUID
 * @param {object} s 用量对象
 * @param {object} learned RTT 学习结果
 * @param nodeRows 节点统计行
 * @param errs 最近错误
 * @param pageKey 返回链接所用的页面口令
 * @returns {string} HTML
 */
export function renderStatsHtml(
  env: Env,
  id: string,
  s: StatsView,
  learned: Record<string, RttEntry>,
  nodeRows: StatsNodeRow[],
  errs: ErrItem[],
  pageKey = "",
) {
  const usedBytes = (s.up || 0) + (s.down || 0);
  const total = effectiveQuota(env, usedBytes);
  // 用量百分比：配额不可知时显示 0 而不是 100（旧版这里只有一个 `pct`，看不出是谁的百分比）
  const usedPercent = total > 0 ? Math.min(100, Math.round((usedBytes / total) * 100)) : 0;

  const rttRows = (Object.entries(learned || {}) as [string, RttEntry][])
    .sort((a, b) => a[1].rtt - b[1].rtt)
    .map(([edgeTag, row]) => {
      // 机房展示名：`COLO_CITY` 里没有的机场就只显示三字码，不要拼一个空破折号
      const cityText = row.colo
        ? `${row.colo}${(COLO_CITY as Record<string, string>)[row.colo] ? "-" + (COLO_CITY as Record<string, string>)[row.colo] : ""}`
        : "-";
      const okCount = row.ok || 0;
      const failCount = row.fail || 0;
      const sampleCount = okCount + failCount;
      const successText = sampleCount > 0 ? Math.round((okCount / sampleCount) * 100) + "% (" + okCount + "/" + sampleCount + ")" : "-";
      // 样本 ≥5 且成功率 <80% 才标红：一两次失败不足以说明入口坏了
      const alertStyle = sampleCount >= 5 && okCount / sampleCount < 0.8 ? ' style="color:#dc2626"' : "";
      return `<tr><td class="u">${escapeHtml(edgeTag)}</td><td>${escapeHtml(cityText)}</td><td>${row.rtt} ms</td><td>${row.hits ?? sampleCount}</td><td${alertStyle}>${successText}</td></tr>`;
    })
    .join("");

  const nodeRowsHtml = (nodeRows || [])
    .map(
      (n) =>
        `<tr title="${escapeHtml(n.tip)}"><td class="u">${escapeHtml(n.k)}</td><td>${escapeHtml(n.cc || "-")}</td><td>${n.ms} ms</td><td>${n.kbps}</td><td>${n.rate}</td><td><b>${Math.round(n.score)}</b></td></tr>`,
    )
    .join("");

  const errRows = (errs || [])
    .map(
      (e) =>
        `<tr><td>${new Date(e.t).toISOString().replace("T", " ").slice(0, 19)}</td><td class="u">${escapeHtml(e.m)}</td></tr>`,
    )
    .join("");

  return renderTemplate(statsTpl, {
    idShort: escapeHtml(id.slice(0, 8)),
    backLink: escapeHtml("/" + encodeURIComponent(id) + (pageKey ? "?k=" + encodeURIComponent(pageKey) : "")),
    today: fmtBytes((s.todayUp || 0) + (s.todayDown || 0)),
    up: fmtBytes(s.up),
    down: fmtBytes(s.down),
    totalRow: `${fmtBytes(usedBytes)}${total ? ` / ${fmtBytes(total)}（${usedPercent}%）` : ""}`,
    conns: String(s.conns ?? 0),
    first: s.firstSeen ? new Date(s.firstSeen).toISOString().replace("T", " ").slice(0, 19) : "-",
    last: s.lastSeen ? new Date(s.lastSeen).toISOString().replace("T", " ").slice(0, 19) : "-",
    bar: total ? `<progress aria-label="配额使用比例" max="100" value="${usedPercent}">${usedPercent}%</progress>` : "",
    rttRows: rttRows || "<tr><td colspan=5>暂无数据</td></tr>",
    nodeRows: nodeRowsHtml || "<tr><td colspan=6>暂无数据</td></tr>",
    errRows: errRows || "<tr><td colspan=2>无</td></tr>",
  });
}
