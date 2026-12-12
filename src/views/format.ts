/* HTML 小工具：转义与字节格式化 */

/**
 * 功能：把字节数格式化成人类可读形式（KB/MB/GB，保留一位小数）。
 * @param n 字节数
 * @returns 字符串
 */
export function fmtBytes(n: number) {
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = Number(n) || 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i ? 1 : 0)} ${u[i]}`;
}

/**
 * 功能：HTML 转义（面板与错误页所有插值都必须过它）。
 * @param s 任意值（会先 String 化）
 * @returns 转义后的字符串
 */
export function escapeHtml(s: unknown) {
  const MAP: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(s).replace(/[&<>"']/g, (c) => MAP[c]);
}

/**
 * 功能：把 HTML 模板里的 `{{name}}` 占位符替换成调用方算好的值。
 *
 * 为什么把 HTML 搬进 .html 文件再在构建期读成字符串：模板本来就是标记语言，
 * 塞在 JS 模板字面量里既没有语法高亮，也把 `${}` 插值与 CSS/JS 的 `{}` 混在一起，
 * 一处少转义就会把请求里的站点名拼进页面。现在静态结构住在 .html 里，
 * 所有插值集中成 `{{name}}`，转义由调用方在传值前显式做（escapeHtml），
 * 这里只做机械替换、不猜内容、不做二次转义。
 *
 * @param tpl 构建期读进来的模板字符串
 * @param vars 占位符名到已转义字符串的映射
 * @returns 替换后的 HTML；没在 vars 里的占位符原样保留，便于发现漏传
 */
export function renderTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{(\w+)\}\}/g, (whole, key: string) => (Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : whole));
}
