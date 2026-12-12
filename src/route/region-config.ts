/** 地区设置的读写模型，管理页、自助页和分页数据共用。 */
export interface RegionConfig {
  regions: string[];
  pinned: string[];
  topN: number;
  targetHost: string;
}

/**
 * 功能：对旧记录和表单输入做相同的归一化。先去重再限量，重复值不占名额。
 * @param user 当前配置，缺失时使用新用户默认值
 * @param site 仅在生成视图时提供的站点覆盖值
 * @returns 独立的配置快照，不改用户表
 */
export function regionConfig(user?: Partial<UserRec>, site = ""): RegionConfig {
  const codes = (user?.regions || []).map((x) => String(x).trim().toUpperCase()).filter((x) => /^[A-Z0-9]{2,8}$/.test(x));
  const pins = (user?.pinnedNodes || []).map((x) => String(x).trim()).filter((x) => x.length <= 128 && /^[^\s,]+:\d+$/.test(x));
  return {
    regions: [...new Set(codes)].slice(0, 32),
    pinned: [...new Set(pins)].slice(0, 24),
    topN: Math.max(1, Math.min(8, Math.trunc(Number(user?.regionTopN) || 3))),
    targetHost: (site.trim() || String(user?.targetHost || "").trim()).slice(0, 253),
  };
}

/**
 * 功能：合并部分表单，保留缺省字段，显式空值清除。只返回托管用户与本次转托管的用户。
 * @param cur 当前用户表
 * @param target 目标用户编号
 * @param form 管理表单或自助页表单
 * @param source 自助页可以编辑固定节点，管理页仅写地区设置
 * @returns 新用户表或用户不存在错误，持久化交给路由
 */
export function regionConfigList(cur: Auth, target: string, form: FormData, source: "admin" | "self"):
  { ok: true; list: UserRec[] } | { ok: false; err: string } {
  const id = target.toLowerCase();
  const user = cur.list.find((item) => item.id === id);
  if (!user) return { ok: false, err: "用户不存在" };
  const values = (name: string) => form.getAll(name).flatMap((value) => String(value).split(","));
  let pinnedNodes = user.pinnedNodes;
  // 脚本表单的 nodes 优先，空串也有效。无脚本表单只隐藏跨页选择，允许取消当页所有项。
  if (source === "self") {
    if (form.has("nodes")) pinnedNodes = values("nodes");
    else if (form.has("pinnedNodes") || form.has("pinnedFallback")) {
      pinnedNodes = [...values("pinnedNodes"), ...values("pinnedFallback")];
    }
  }
  const cfg = regionConfig({
    regions: form.has("regions") ? values("regions").flatMap((value) => value.trim().split(/\s+/)) : user.regions,
    regionTopN: Number(form.get("topN") ?? user.regionTopN),
    targetHost: String(form.get("targetHost") ?? user.targetHost ?? ""),
    pinnedNodes,
  });
  // 保留其余托管记录，环境变量中的其他用户不应随一次编辑转成托管。
  const list = cur.list.filter((item) => item.managed && item.id !== id);
  list.push({ ...user, managed: true, ts: Date.now(), regions: cfg.regions, regionTopN: cfg.topN,
    targetHost: cfg.targetHost, pinnedNodes: cfg.pinned });
  return { ok: true, list };
}
