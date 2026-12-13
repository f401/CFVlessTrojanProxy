// 无浏览器依赖的页面契约测试；--root 可对原版/修改版/回滚版使用同一组输入。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const rootIndex = process.argv.indexOf('--root');
const root = path.resolve(rootIndex < 0 ? '.' : process.argv[rootIndex + 1]);
const W = await import(pathToFileURL(path.join(root, 'test/_bundle.mjs')).href);
let passed = 0, failed = 0;
function check(label, condition) {
  if (condition) passed++;
  else { failed++; console.log('FAIL ' + label); }
}
// 文档 IP 不触发外部国家码查询；45 个节点稳定覆盖两页和两种国家。
const userId = 'fixture-user';
const keys = Array.from({ length: 45 }, (_, i) => `203.0.113.${i + 1}:443`);
W.NODE_MEMORY.alive.clear();
W.POOL_MEMORY.rows = keys.map(key => ({ h: key.split(':')[0], p: 443 }));
W.SEED_STORE.document = { v: 7, ts: 1, poolGen: 1, poolN: 45, builtAt: 1, byColo: {
  US: { nodes: keys.slice(0, 40).map(k => ({ k, h: k.split(':')[0], p: 443, cc: 'US' })) },
  JP: { nodes: keys.slice(40).map(k => ({ k, h: k.split(':')[0], p: 443, cc: 'JP' })) },
} };
W.REGION_CACHE.rows = null;
W.REGION_CACHE.json = null;
W.REGION_CACHE.order = null;
// 名次表的签名带「存活数」：先让存活表落地，否则第一页请求会重建名次表，页码边界跟着动。
await W.aliveList({});
// 名次顺序由等级/存活/国家码决定，不按 IP 字典序（7.574 起 GET 只取切片，排序假设不能写死）。
// 这里直接问第二页首行要一个「当前页之外」的键：契约测的是跨页保留，而不是某条排序规则。
const page2Rows = (await W.buildPanelPage(undefined, 40, 5)).rows;
const offPageKey = page2Rows[0].key;
const me = { id: userId, pwd: 'fixture-only', enabled: true, managed: true,
  regions: ['US', 'JP', 'ZZ'], regionTopN: 3, targetHost: '', pinnedNodes: [keys[0], offPageKey] };
const auth = { ok: true, list: [me], uuids: new Set([userId]), pwds: new Set() };
function context(query = '') {
  const url = new URL(`https://edge.example.com/${userId}/regions${query}`);
  return { request: new Request(url), env: {}, id: userId, pageKey: 'MiXeD & key', url, auth };
}
const response = await W.regions(context('?page=1&k=MiXeD%20%26%20key'));
const html = await response.text();
check('HTML response 200', response.status === 200);
check('40 rows on first page', (html.match(/<tr data-node=/g) || []).length === 40);
check('page count unchanged', html.includes('第 1/2 页'));
check('cross-page pinned node preserved', html.includes(`type="hidden" name="pinnedNodes" value="${offPageKey}"`));
check('off-page country preserved', html.includes('type="hidden" name="regions" value="ZZ"'));
// 脚本与无脚本是两个独立表单。标签属性顺序不影响浏览器提交。
const scriptForm = html.match(/<form\b(?=[^>]*\bid="saveForm")[^>]*>[\s\S]*?<\/form>/)?.[0] || '';
const fallback = html.match(/<noscript>[\s\S]*?<form\b[^>]*>[\s\S]*?<\/form>/)?.[0] || '';
function attr(tag, name) {
  return tag.match(new RegExp('\\b' + name + '="([^"]*)"'))?.[1]?.replaceAll('&amp;', '&') ?? '';
}
const action = attr(scriptForm.split('>')[0], 'action');
check('script POST action and explicit form fields', action && attr(scriptForm, 'method') === 'post' &&
  ['nodes', 'regions'].every(name => scriptForm.includes('name="' + name + '"')));
check('fallback POST action', fallback && attr(fallback, 'action') === action);
check('POST retains case-sensitive pageKey', new URL(action, context().url).searchParams.get('k') === 'MiXeD & key');
const next = attr(html.match(/<a\b[^>]*>下一页<\/a>/)?.[0] || '', 'href');
check('pagination retains pageKey', new URL(next, context().url).searchParams.get('k') === 'MiXeD & key');
check('no unresolved include directives', !html.includes('<!-- @include'));
check('no unresolved template variables', !/\{\{\w+\}\}/.test(html));
check('search has accessible label', html.includes('for="q"'));
check('result announces status', html.includes('aria-live="polite"'));
check('shared visual tokens delivered', html.includes('--surface:'));
check('dirty state delivered', html.includes('id="saveState"'));
check('no sticky table header', !/th\s*\{[^}]*position\s*:\s*sticky/.test(html));
const second = await (await W.regions(context('?page=2'))).text();
check('5 rows on second page', (second.match(/<tr data-node=/g) || []).length === 5);
check('first-page selection preserved on second page', second.includes(`type="hidden" name="pinnedNodes" value="${keys[0]}"`));
const json = await (await W.regions(context('?format=json'))).json();
// 第 28 轮有意扩了契约：默认只回 200 行，必须自带 total/limitedTo/truncated，
// 否则调用方会把 12% 当全量（旧键集合 coverage,nodes,s5,sample,target 全部保留）
check('JSON contract keys unchanged', Object.keys(json).sort().join(',') === 'coverage,limitedTo,nodes,s5,sample,target,total,truncated');
check('JSON includes all 45 fixture nodes', json.nodes.length === 45);
check('read-only GET did not change user selection', me.pinnedNodes.join(',') === [keys[0],offPageKey].join(','));
W.ISOLATE.colo = 'FIXTURE';
W.CONN_OBS.note('FIXTURE', keys[0], 'fixture.test', 200, 123, W.IpFamily.IPv4, Date.now());
const siteData = await (await W.regions(context('?format=json&site=fixture.test'))).json();
check('site projection includes measured RTT', siteData.nodes.find(row => row.key === keys[0]).rtt === 123);
// 7.572 起 GET 只材料化本页，不再把全表写回 `REGION_CACHE.rows`；这里直接问建表层要基础行
check('site projection leaves shared base row unchanged', W.buildPanelRows().find(row => row.key === keys[0]).rtt === null);
me.targetHost = 'fixture.test';
const defaultSite = await (await W.regions(context('?data=1'))).json();
check('saved site drives RTT as well as the form', defaultSite.cfg.targetHost === me.targetHost &&
  defaultSite.rows.find(row => row[0] === keys[0])[9] === 123);
const overrideSite = await (await W.regions(context('?data=1&site=alternate.test'))).json();
check('explicit site overrides saved RTT', overrideSite.cfg.targetHost === 'alternate.test' &&
  overrideSite.rows.find(row => row[0] === keys[0])[9] === -1);
me.targetHost = '';
// 将第一页完整表单模拟提交；后端应保存两页的选择，而不只是当前页。
let stored;
const form = new FormData();
const saveFormHtml = fallback;
for (const match of saveFormHtml.matchAll(/<input\b([^>]+)>/g)) {
  const attrs = match[1], name = attrs.match(/name="([^"]+)"/), value = attrs.match(/value="([^"]*)"/);
  if (!name || !value) continue;
  if (/type="checkbox"/.test(attrs) && !/\bchecked\b/.test(attrs)) continue;
  form.append(name[1], value[1].replaceAll('&amp;', '&'));
}
const sentPins = [...form.getAll('pinnedNodes'), ...form.getAll('pinnedFallback')].filter(Boolean);
check('one copy of each checked pin', sentPins.length === 2 && sentPins.includes(keys[0]) && sentPins.includes(offPageKey));
const postCtx = context();
// 7.483 起用户表只存计量 DO：POST 保存走 `https://meter/usu`，所以桩要把请求体里的 users 接住
postCtx.env = {
  METER: {
    idFromName: (name) => 'id-' + name,
    get: () => ({
      fetch: async (url, init) => {
        // doFetch 传的是 (url, init)：请求体在 init.body 里，不是 Request 对象
        stored = JSON.parse(String(init?.body || "{}")).users;
        return new Response(JSON.stringify({ ok: true, ver: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    }),
  },
};
async function submit(body) {
  stored = undefined;
  postCtx.request = new Request(postCtx.url, { method: 'POST', body });
  const post = await W.regions(postCtx);
  check('POST redirects with 303', post.status === 303);
  check('redirect retains pageKey', new URL(post.headers.get('location'), postCtx.url).searchParams.get('k') === 'MiXeD & key');
  const saved = (Array.isArray(stored) ? stored : stored?.users)?.find(user => user.id === userId);
  check('the saved record exists', !!saved);
  return saved || {};
}
const saved = await submit(form);
check('POST retains both pinned nodes', sentPins.every(id => saved.pinnedNodes?.includes(id)) && saved.pinnedNodes?.length === 2);
check('POST retains off-page country', saved.regions?.includes('ZZ'));
Object.assign(me, { targetHost: 'original.example', regionTopN: 7 });
const segment = await (await W.regions(context('?data=1&from=40&n=200'))).json();
check('last segment reports actual bounds', segment.total === 45 && segment.from === 40 && segment.n === 5 && segment.rows.length === 5);
check('independent configuration in data', segment.cfg.regions.join() === me.regions.join() &&
  segment.cfg.pinned.join() === me.pinnedNodes.join() && segment.cfg.topN === 7 && segment.cfg.targetHost === me.targetHost);
const postFields = fields => submit(new URLSearchParams({ op: 'save', ...fields }));
const cleared = await postFields({ nodes: '', pinnedNodes: offPageKey, targetHost: '' });
check('empty nodes override stale fallback', !cleared.pinnedNodes?.length);
check('empty target clears old site', !cleared.targetHost);
check('omitted preferences and topN survive', cleared.regions?.join() === me.regions.join() && cleared.regionTopN === 7);
const noRegions = await postFields({ regions: '' });
check('explicit empty regions only clears preferences', !noRegions.regions?.length && noRegions.targetHost === me.targetHost &&
  noRegions.pinnedNodes?.join() === me.pinnedNodes.join() && noRegions.regionTopN === 7);
const capped = await postFields({ regions: 'us,US,JP', nodes: [keys[0], ...keys].join(','), topN: '4.9' });
check('normalized selections before cap', capped.regions?.join() === 'US,JP' && capped.pinnedNodes?.join() === keys.slice(0,24).join() && capped.regionTopN === 4);
form.set('pinnedFallback', ''); form.delete('pinnedNodes'); form.set('regions', '');
const emptyFallback = await submit(form);
check('uncheck all without script', !emptyFallback.pinnedNodes?.length && !emptyFallback.regions?.length);
const pages = {
  panel: W.renderHtml({}, context().url, userId, 'edge.example.com', 'fixture', null),
  stats: W.renderStatsHtml({}, userId, {}, {}, [], []),
  admin: W.renderAdmin(context().url, auth, {}),
  login: W.renderLogin('fixture'),
  hint: W.renderAdminHint(), regions: html,
};
check('panel without usage has no undefined fields', !pages.panel.includes('undefined'));
for (const [name, page] of Object.entries(pages)) {
  check(name + ' expanded HTML', /<!doctype html>/i.test(page) && !/@include|\{\{\w+\}\}/.test(page));
  for (const [, js] of page.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
    new vm.Script(js, { filename: name + '.js' });
    check(name + ' compiled browser script', true);
  }
}
// 每一个页面的构建产物必须与源码展开结果一致，且满足后续构建的单行资源约定。
const helper = path.join(root, 'tools/view-assets.cjs');
if (fs.existsSync(helper)) {
  const { expandHtml } = require(helper);
  const dir = path.join(root, 'src/views/html');
  const expected = fs.readdirSync(dir).filter(name => name.endsWith('.html'));
  const lines = fs.readFileSync(path.join(root, 'dist/_worker.js'), 'utf8').split(/\r?\n/);
  const assets = new Set();
  for (const line of lines) {
    const match = line.match(/^var [\w$]+ = ((["'])<!doctype html>.*\2);$/i);
    if (match) assets.add(vm.runInNewContext(match[1], {}, { timeout: 1000 }));
  }
  for (const name of expected) {
    const expanded = expandHtml(path.join(dir, name), path.join(root, 'src/views'));
    check(name + ' built as one intact text asset', assets.has(expanded));
  }
} else check('build-time asset expansion available', false);
const client = path.join(root, 'src/views/client/regions.js');
const js = fs.existsSync(client) ? fs.readFileSync(client, 'utf8') : html;
check('probe does not reenable after arbitrary 8s', !js.includes('setTimeout(done,8000)'));
check('single row visibility writer', !/style\.display\s*=/.test(js) && js.includes("function render()"));
check('draft expiration bounded', js.includes('1800000'));
console.log(`UI contracts: passed=${passed} failed=${failed}`);
process.exitCode = failed ? 1 : 0;
