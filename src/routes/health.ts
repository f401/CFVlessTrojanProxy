import { VERSION } from "../core/util";
import { CRON_HEART_KEY } from "../core/const";
import { json, forbidden } from "../edge/respond";
import type { RouteCtx } from "../edge/respond";
import { healthRows, logsRows } from "../route/ops-rows";
import { kvGet } from "../store/index";

/**
 * 功能：`/health` 的进程自述 —— 鉴权与状态码在这里，数字全部来自 `route/ops-rows`。
 * @param {RouteCtx} c 路由上下文（带 pageKey 时要求 `?k=`）
 * @returns {Promise<Response>} JSON 响应
 */
export async function health(c: RouteCtx): Promise<Response> {
  if (c.pageKey && !c.keyOk) return forbidden();
  // 只报计数与版本，不回显任何凭据：装配口径收在 route 层，路由不 import 任何事实表
  const body = healthRows({ env: c.env, uuids: c.auth.uuids.size, trojan: c.auth.trojan.size, colo: (c.cf && c.cf.colo) || "" });
  // cron 是唯一没有请求方的后台路径：把心跳读出来给运维看，否则「没跑」与「跑挂了」
  // 与「跑完没事做」在外面完全同形（7.467 写这枚心跳，7.505 才真正有人读）。
  // 读不到就是 null（键不存在 / 读失败两种情况都表示「没有可用心跳」）；写失败另有
  // `cronHbFail` 计数区分 —— 只在 `?day=1` 的日计数里可见。
  const hb = await kvGet<{ at?: number; stage?: string }>(c.env, CRON_HEART_KEY);
  const cron = hb && typeof hb.at === "number" ? { stage: String(hb.stage || ""), ageMs: Math.max(0, Date.now() - hb.at) } : null;
  return json({ ...body, cron, version: VERSION });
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
