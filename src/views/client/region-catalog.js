/** 分页按原始行推进，重复 ID 只展示一次。全部通过校验前不触碰当前页面。 */
async function readRegionCatalog(fetchPage, rowOf) {
  const rows = [],
    seen = new Set();
  let from = 0,
    total,
    cfg;
  do {
    const part = await fetchPage(from);
    if (
      !Number.isSafeInteger(part?.total) ||
      part.total < 0 ||
      part.from !== from ||
      !Array.isArray(part.rows)
    ) {
      throw new Error('分页数据格式无效');
    }
    if (from === 0) {
      total = part.total;
      cfg = part.cfg;
      if (
        !Array.isArray(cfg?.pinned) ||
        !Array.isArray(cfg.regions) ||
        !Number.isInteger(cfg.topN) ||
        typeof cfg.targetHost !== 'string' ||
        [...cfg.pinned, ...cfg.regions].some((v) => typeof v !== 'string' || !v)
      ) {
        throw new Error('配置数据格式无效');
      }
    }
    // 不同批次可能读到不同的已保存配置，尤其是站点改变时，不能混合两份目录的延迟。
    if (part.cfg?.targetHost !== cfg.targetHost || part.cfg.topN !== cfg.topN ||
        JSON.stringify(part.cfg.regions) !== JSON.stringify(cfg.regions) ||
        JSON.stringify(part.cfg.pinned) !== JSON.stringify(cfg.pinned)) {
      throw new Error('读取期间配置已更新，请重新载入');
    }
    const count = Math.min(200, total - from);
    if (part.total !== total || part.rows.length !== count || part.n !== count)
      throw new Error('节点分页不完整');
    for (const item of part.rows) {
      if (!Array.isArray(item) || item.length < 15 || typeof item[0] !== 'string' || !item[0])
        throw new Error('节点记录不完整');
      if (seen.has(item[0])) continue;
      seen.add(item[0]);
      rows.push(rowOf(item));
    }
    from += count;
  } while (from < total);
  return { rows, total, cfg };
}
