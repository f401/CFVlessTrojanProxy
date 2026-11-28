import { VERSION } from "../core/util";
import { json, forbidden } from "../edge/respond";
import type { RouteCtx } from "../edge/respond";
import { healthRows, logsRows } from "../route/ops-rows";

/**
 * 功能：`/health` 的进程自述 —— 鉴权与状态码在这里，数字全部来自 `route/ops-rows`。
 * @param {RouteCtx} c 路由上下文（带 pageKey 时要求 `?k=`）
 * @returns {Response} JSON 响应
 */
export function health(c: RouteCtx): Response {
  if (c.pageKey && !c.keyOk) return forbidden();
  // 只报计数与版本，不回显任何凭据：装配口径收在 route 层，路由不 import 任何事实表
  const body = healthRows({ env: c.env, uuids: c.auth.uuids.size, trojan: c.auth.trojan.size, colo: (c.cf && c.cf.colo) || "" });
  return json({ ...body, version: VERSION });
}

/** /<uuid>/logs 的用户上下文：路由层已确认 uuid，所以这里把 id 收紧成必有 */
type UserCtx = RouteCtx & { id: string };

/**
 * 功能：`/<uuid>/logs` —— 三处错误来源的合并结果，装配在 `route/ops-rows.logsRows`。
 * @param {UserCtx} c 路由上下文（`id` 由路由层保证存在）
 * @returns {Promise<Response>} JSON 响应
 */
export async function logs(c: UserCtx): Promise<Response> {
  return json(await logsRows(c.env, c.id));
}
