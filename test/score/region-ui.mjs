import { regionClient, fields, fixtureRow } from '../helpers/region-client.mjs';

/** 用当前路由和固定的内存目录验证分页，恢复前一个用例的缓存与数据。 */
export async function regionPages({ W, ok, eq }) {
  const rows = W.REGION_CACHE.rows,
    json = W.REGION_CACHE.json;
  const pool = W.POOL_MEMORY.rows,
    seed = W.SEED_STORE.document;
  const alive = new Map(W.NODE_MEMORY.alive);
  const keys = Array.from({ length: 305 }, (_, i) => `203.0.113.1:${443 + i}`);
  const user = {
    id: 'fixture',
    targetHost: 'original.example',
    regionTopN: 6.5,
    regions: ['us', 'US', 'JP'],
    pinnedNodes: keys,
  };
  const auth = { list: [user], ok: true };
  const get = async (query) => {
    const url = new URL('https://fixture.test/fixture/regions?' + query);
    return (await W.regions({ url, request: new Request(url), env: {}, auth, id: user.id })).json();
  };
  try {
    W.NODE_MEMORY.alive.clear();
    W.SEED_STORE.document = {
      v: 7,
      byColo: { US: { nodes: keys.map((k, i) => ({ k, h: '203.0.113.1', p: 443 + i, cc: 'US' })) } },
    };
    W.POOL_MEMORY.rows = keys.map((_, i) => ({ h: '203.0.113.1', p: 443 + i }));
    W.REGION_CACHE.rows = W.REGION_CACHE.json = null;
    const first = await get('data=1&n=900&from=-2');
    eq('[454] 服务端上限', first.n, 300);
    eq('[454] 实际返回行数', first.rows.length, 300);
    eq('[454] 目录总数', first.total, 305);
    eq('[454] 负偏移归零', first.from, 0);
    const last = await get('data=1&from=300.7&n=2.5');
    ok('[454] 小数分页截为整数', last.from === 300 && last.n === 2 && last.rows.length === 2);
    const end = await get('data=1&from=999');
    ok('[454] 越界返回空页', end.from === 305 && end.n === 0 && end.rows.length === 0);
    eq('[474] 目标站缺省读取用户值', first.cfg.targetHost, user.targetHost);
    eq('[474] 显式站点优先', (await get('data=1&site=override.example')).cfg.targetHost, 'override.example');
    const url = new URL('https://fixture.test/fixture/regions?site=override.example');
    const html = await (await W.regions({ url, request: new Request(url), env: {}, auth, id: user.id })).text();
    const input = html.match(/<input\b[^>]*id="targetHost"[^>]*>/)?.[0];
    ok('[484] HTML 和分页数据均使用查询站点', input?.includes('value="override.example"'));
    eq('[474] 已保存节点按持久化上限回填', first.cfg.pinned.join(), keys.slice(0, 24).join());
    eq('[474] 历史地区配置归一化', first.cfg.regions.join(), 'US,JP');
    eq('[474] 旧小数配置不会导致整页无法载入', first.cfg.topN, 6);
    for (const extra of ['', '&limit=', '&limit=-1', '&limit=no', '&limit=0.5']) {
      const data = await get('format=json' + extra);
      ok(
        '[474] 默认截断并标明总数 ' + extra,
        data.total === 305 && data.truncated && data.limitedTo === 200 && data.nodes.length === 200,
      );
    }
    const all = await get('format=json&limit=0');
    ok('[474] 显式全量', !all.truncated && all.nodes.length === 305 && all.limitedTo === 305);
    eq('[474] 展示无写入', user.pinnedNodes.length, 305);
  } finally {
    W.REGION_CACHE.rows = rows;
    W.REGION_CACHE.json = json;
    W.POOL_MEMORY.rows = pool;
    W.SEED_STORE.document = seed;
    W.NODE_MEMORY.alive.clear();
    for (const [key, row] of alive) W.NODE_MEMORY.alive.set(key, row);
  }
}

/** 分段失败必须拒绝整份候选目录，不能用半页数据覆盖已选项。 */
export async function regionCatalog({ ok, eq }) {
  const { readRegionCatalog, createRegionRow, api, regionItems } = regionClient();
  const pins = new Set(),
    selected = new Set();
  const rowOf = createRegionRow(() => pins, selected);
  const cfg = { regions: ['US'], pinned: ['absent:443'], targetHost: '', topN: 3 };
  const ids = Array.from({ length: 201 }, (_, i) => fixtureRow('203.0.113.1:' + (443 + i)));
  const part = (from) => ({
    from,
    cfg,
    total: ids.length,
    n: Math.min(200, ids.length - from),
    rows: ids.slice(from, from + 200),
  });
  const read = (fn) => readRegionCatalog(fn, rowOf);
  const offsets = [];
  const result = await read((from) => {
    offsets.push(from);
    return part(from);
  });
  eq('[455] 分段游标', offsets.join(), '0,200');
  eq('[455] 完整目录', result.rows.length, 201);
  eq('[455] 目录外已选项也要保留', result.cfg.pinned.join(), 'absent:443');
  const empty = await read(() => ({ total: 0, from: 0, n: 0, rows: [], cfg }));
  eq('[455] 合法空目录', empty.rows.length, 0);
  const duplicate = await read((i) => (i ? { ...part(i), rows: [ids[0]] } : part(i)));
  eq('[455] 重复行按 ID 合并', duplicate.rows.length, 200);
  for (const [label, change] of Object.entries({
    游标跳跃: { from: 199 },
    总数变化: { total: 202 },
    站点中途变化: { cfg: { ...cfg, targetHost: 'changed.example' } },
    偏好中途变化: { cfg: { ...cfg, regions: [] } },
    少行: { rows: [] },
    声明长度不符: { n: 0 },
    缺列: { rows: [['bad']] },
    空键: { rows: [fixtureRow('')] },
  })) {
    let rejected = false;
    try {
      await read((i) => (i ? { ...part(i), ...change } : part(i)));
    } catch {
      rejected = true;
    }
    ok('[455] 拒绝' + label, rejected);
  }
  for (const bad of [undefined, { ...cfg, regions: null }, { ...cfg, pinned: [null] }, { ...cfg, topN: 1.5 }]) {
    let rejected = false;
    try {
      await read((i) => ({ ...part(i), cfg: bad }));
    } catch {
      rejected = true;
    }
    ok('[455] 拒绝不完整配置', rejected);
  }
  const row = result.rows[0];
  eq('[455] 未测质量独立', row.quality, '未测');
  ok('[455] 未测带独立样式', regionItems([row], String).includes('quality unknown'));
  pins.add(row.id);
  ok('[428] 固定与临时选择独立', row.saved && !row.test);
  selected.add(row.id);
  pins.delete(row.id);
  ok('[428] 取消固定不影响临时选择', !row.saved && row.test);
  ok('[428] 重建行仍有临时选择', rowOf(ids[0]).test);
  eq('[474] 无记录', row.other, '未测');
  eq('[474] 不通优先于已知族', rowOf(fixtureRow('a:1', '', 6, 'good', -1)).other, '不通');
  for (const query of ['', '?data=1&n=200&from=200']) {
    const url = new URL(api(query), 'https://fixture.test');
    eq('[474] 页面口令解码一致', url.searchParams.get('k'), 'MiXeD &');
    eq('[474] 保留当前站点', url.searchParams.get('site'), 'example.com');
    ok('[474] 无分页串扰', !url.searchParams.has('page') && url.searchParams.get('from') === (query ? '200' : null));
  }
}

/** 本地替身控制响应顺序、失败和延迟回填，不访问外部服务。 */
export async function regionUpdates({ eq, ok }) {
  const timers = [],
    writes = [],
    messages = [],
    responses = [],
    requests = [];
  const client = regionClient({
    setTimeout: (fn) => timers.push(fn),
    fetch: async (url, { body }) => {
      requests.push({ url, body });
      const data = responses.shift();
      return data instanceof Response ? data : Response.json(data);
    },
  });
  const rowOf = client.createRegionRow(() => new Set(), new Set());
  const progress = {};
  let current = true;
  const { runProbe } = client.regionActions({
    $: () => progress,
    api: client.api,
    render() {},
    update() {},
    saveProbeCache: (row) => writes.push({ ...row }),
    toast: (s) => messages.push(s),
    famNumOf: client.famNumOf,
    isCurrent: () => current,
  });
  const row = rowOf(fixtureRow('fixture:443'));
  const answer = { ok: true, key: row.id, level: 'risky', famProbe: 'pending', other: '不通', reachable: false };
  responses.push(answer, {}, {}, {});
  await runProbe([row]);
  eq('[426] 使用响应中的非 CF 结论', row.other, '不通');
  eq('[427] 单行更新写缓存', writes.length, 1);
  eq('[427] 缓存包含非 CF 列', writes[0].other, '不通');
  for (let i = 0; i < 4 && timers.length; i++) await timers.shift()();
  eq('[427] 最多三次延迟刷新', requests.filter((r) => r.body.get('op') === 'fam').length, 3);
  eq('[427] 到期停止', timers.length, 0);
  eq('[426] 超时有可读说明', row.famNote, '未知（探测超时）');
  responses.push(answer, { fam: 6 });
  await runProbe([row]);
  await timers.shift()();
  eq('[427] 成功后清掉超时', row.famNote, undefined);
  eq('[427] 后到的族不能覆盖不通', row.other, '不通');
  eq('[427] 补写也更新缓存', writes.at(-1).family, 6);
  const second = rowOf(fixtureRow('fixture:444'));
  const before = requests.length;
  responses.push({ ...answer, fam: 4 }, { ...answer, key: second.id, family: 6 });
  await Promise.all([runProbe([row, second]), runProbe([row])]);
  eq('[491] 防止重入', requests.length - before, 2);
  ok('[491] 批量兼容两种族字段', row.family === 4 && second.family === 6);
  ok(
    '[491] 目录、单条和批量共享风险词典',
    row.quality === '风险' && second.quality === '风险' && client.qualityName('bad') === client.qualityName('risky'),
  );
  const count = writes.length;
  for (const failure of [
    new Response('该节点仍在冷却'),
    new Response('', { status: 503 }),
    { ok: true, key: 'wrong' },
  ]) {
    responses.push(failure);
    await runProbe([row]);
    ok('[491] 失败不误报完成', progress.textContent.includes('已中止') && writes.length === count);
  }
  current = false;
  responses.push(answer);
  await runProbe([row]);
  eq('[491] 失效的旧行不写副本', writes.length, count);
  current = true;
  responses.push({ ...answer, fam: 6 });
  await runProbe([row]);
  eq('[491] 失败后可继续', writes.length, count + 1);
  ok(
    '[474] 所有更新走页面 URL',
    requests.every((r) => new URL(r.url, 'https://fixture.test').searchParams.get('k') === 'MiXeD &'),
  );
}

/** 保存与回显共享归一化规则。 */
export function regionForms({ W, eq, ok }) {
  const id = 'fixture';
  const src = { id, managed: true, regions: ['US'], targetHost: 'a.example', regionTopN: 7, pinnedNodes: ['a:443'] };
  const save = (values, source = 'self') => W.regionConfigList({ list: [src] }, id, fields(values), source).list[0];
  for (const source of ['self', 'admin']) {
    const partial = save({ regions: ' de,DE jp ' }, source);
    eq('[466] 归一化后去重 ' + source, partial.regions.join(), 'DE,JP');
    eq('[466] 保留未传站点 ' + source, partial.targetHost, src.targetHost);
    eq('[466] 保留未传上限 ' + source, partial.regionTopN, 7);
    eq('[466] 清空站点 ' + source, save({ targetHost: '' }, source).targetHost, '');
  }
  eq('[466] nodes 空值优先', save({ nodes: '', pinnedNodes: 'old:443' }).pinnedNodes.length, 0);
  eq('[466] 管理页不碰固定项', save({ nodes: '' }, 'admin').pinnedNodes.join(), 'a:443');
  const pins = Array.from({ length: 25 }, (_, i) => 'fixture:' + (i + 1));
  const saved = save({ nodes: [pins[0], ...pins], topN: '3.5' });
  eq('[491] 重复项不占固定名额', saved.pinnedNodes.join(), pins.slice(0, 24).join());
  eq('[491] 读取与写入使用相同上限', W.regionConfig(saved).pinned.join(), saved.pinnedNodes.join());
  eq('[466] 每区上限取整', saved.regionTopN, 3);
  ok('[466] 不修改入参', src.regions.join() === 'US' && src.pinnedNodes.join() === 'a:443');
}
