import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import * as W from './_bundle.mjs';
// 本地浏览器验收。使用打包后的服务器 HTML 和文档地址，所有数据请求都由本机夹具回答。
const outIndex = process.argv.indexOf('--out');
const output = path.resolve(outIndex === -1 ? '.tmp-sim/regions-review' : process.argv[outIndex + 1]);
fs.mkdirSync(output, { recursive: true });
const edge = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
if (!fs.existsSync(edge)) throw Error('请指定 EDGE_PATH');
const user = {
  id: 'demo-user',
  managed: true,
  enabled: true,
  note: '示例',
  regions: ['US', 'ZZ'],
  regionTopN: 3,
  targetHost: 'example.org',
  pinnedNodes: ['203.0.113.1:443', '203.0.113.1:2042', 'absent.example:443'],
};
const auth = { ok: true, list: [user, { ...user, id: 'other-user', enabled: false, note: '备用' }] };
const pageKey = 'MiXeD & key';
const url = new URL('https://edge.example.com/demo-user/regions');
const records = Array.from({ length: 1600 }, (_, i) => [
  '203.0.113.1:' + (443 + i),
  ['US', 'JP', 'DE', ''][Math.floor(i / 20) % 4],
  [0, 6, 4][i % 3],
  ['unknown', 'good', 'normal', 'risky'][i % 4],
  'hosting',
  1,
  i % 17 === 2 ? 1 : 0,
  3,
  0,
  i % 3 ? 41 : -1,
  (i % 3) - 1,
  1,
  0,
  0,
  1,
]);
const cfg = { pinned: user.pinnedNodes, regions: user.regions, topN: 3, targetHost: user.targetHost };
W.POOL_MEMORY.rows = records.map((r, i) => ({ h: '203.0.113.1', p: 443 + i }));
W.SEED_STORE.document = {
  v: 7,
  byColo: { US: { nodes: records.map((row, i) => ({ k: row[0], h: '203.0.113.1', p: 443 + i, cc: row[1] })) } },
};
const page = await W.regions({ url, request: new Request(url), env: {}, id: user.id, auth, pageKey });
const pages = {
  regions: await page.text(),
  panel: W.renderHtml({}, url, user.id, url.host, pageKey, {
    regions: ['US', 'JP'],
    aliveCount: 12,
    used: '8.2 GB',
    today: '1.4 GB',
    quota: '100 GB',
    colo: 'HKG',
  }),
  stats: W.renderStatsHtml({}, user.id, { up: 54000, down: 3485902, conns: 25 }, {}, [], [], pageKey),
  admin: W.renderAdmin(url, auth, {}),
  login: W.renderLogin('fixture'),
  hint: W.renderAdminHint(),
};
// 服务端按国家与键排序，和分段夹具的端口顺序不同。从真实首页取一个当页固定项。
const firstVisible = pages.regions.match(/<tr data-node="([^"]+)"/)?.[1];
if (!firstVisible) throw Error('缺少服务端首页样本');
const fallbackUser = { ...user, pinnedNodes: [firstVisible, 'absent.example:443'] };
const fallbackPage = await W.regions({
  url,
  request: new Request(url),
  env: {},
  id: user.id,
  auth: { ...auth, list: [fallbackUser] },
  pageKey,
});
const fallbackHtml = await fallbackPage.text();
let mode = 'normal',
  postCount = 0;
const offsets = [],
  wrongKey = [];
const server = http.createServer(async (req, res) => {
  const request = new URL(req.url, 'http://localhost');
  const name = request.pathname.split('/').pop();
  res.setHeader('cache-control', 'no-store');
  if (name === 'favicon.ico') {
    res.writeHead(204).end();
    return;
  }
  if (name === 'regions' && request.searchParams.get('k') !== pageKey) wrongKey.push(name);
  if (req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const key = new URLSearchParams(body).get('key');
    postCount++;
    if (postCount === 2) {
      res.writeHead(503).end();
      return;
    }
    res.end(JSON.stringify({ ok: true, key, level: 'risky', kind: 'mobile', fam: 6, reachable: false, other: '不通' }));
    return;
  }
  if (request.searchParams.has('data')) {
    const from = Number(request.searchParams.get('from'));
    offsets.push(from);
    if (mode === 'slow' && from === 0) await new Promise((resolve) => setTimeout(resolve, 350));
    const rows = records.slice(from, from + 200);
    if (mode === 'partial' && from === 200) rows.pop();
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ total: 1600, rows, cfg, from, n: rows.length }));
    return;
  }
  if (!Object.hasOwn(pages, name)) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('content-type', 'text/html;charset=utf-8');
  res.setHeader('content-security-policy', page.headers.get('content-security-policy'));
  res.end(request.searchParams.has('fallback') ? fallbackHtml : pages[name]);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const profile = fs.mkdtempSync(path.join(output, 'edge-profile-'));
const child = spawn(
  edge,
  [
    '--headless=new',
    '--disable-gpu',
    '--disable-background-networking',
    '--disable-sync',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { windowsHide: true, stdio: 'ignore' },
);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let socket,
  passed = 0,
  failed = 0,
  id = 0;
const errors = [],
  external = [];
const check = (label, condition) => {
  console.log(`${condition ? 'PASS' : 'FAIL'} ${label}`);
  condition ? passed++ : failed++;
};
try {
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await pause(100);
  if (!fs.existsSync(portFile)) throw Error('Edge did not expose CDP');
  const port = Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]);
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const pending = new Map();
  socket.onmessage = (event) => {
    const value = JSON.parse(event.data);
    if (value.method === 'Runtime.exceptionThrown')
      errors.push(value.params.exceptionDetails.exception?.description || value.params.exceptionDetails.text);
    if (
      value.method === 'Network.requestWillBeSent' &&
      !value.params.request.url.startsWith(origin + '/') &&
      !value.params.request.url.startsWith('data:')
    )
      external.push(value.params.request.url);
    if (value.id && pending.has(value.id)) {
      const task = pending.get(value.id);
      pending.delete(value.id);
      clearTimeout(task.timer);
      value.error ? task.reject(Error(JSON.stringify(value.error))) : task.resolve(value.result);
    }
  };
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const next = ++id,
        timer = setTimeout(() => {
          pending.delete(next);
          reject(Error('CDP timeout ' + method));
        }, 12000);
      pending.set(next, { resolve, reject, timer });
      socket.send(JSON.stringify({ id: next, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails)
      throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const wait = async (expression) => {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(expression)) return;
      await pause(80);
    }
    throw Error('DOM timeout ' + expression);
  };
  const shot = async (name) => {
    const image = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const file = path.join(output, name + '.png');
    fs.writeFileSync(file, Buffer.from(image.data, 'base64'));
    console.log('SCREENSHOT=' + file);
  };
  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Network.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  const visit = async (name) => {
    const url = origin + '/demo-user/' + name + '?k=' + encodeURIComponent(pageKey);
    await cdp('Page.navigate', { url });
    await wait(
      `location.pathname.endsWith('/${name}')&&document.readyState==='complete'&&document.querySelector('main')!==null`,
    );
  };
  const width = async (value) =>
    cdp('Emulation.setDeviceMetricsOverride', {
      width: value,
      height: value < 600 ? 844 : 1000,
      deviceScaleFactor: 1,
      mobile: value < 600,
    });
  const fits = () => evaluate('document.documentElement.scrollWidth<=innerWidth+1');
  const run = (expression) =>
    evaluate(
      `(()=>{const el=s=>document.querySelector(s),click=s=>el(s).click(),input=(s,v)=>{el(s).value=v;el(s).dispatchEvent(new Event('input',{bubbles:true}))};${expression}})()`,
    );
  await visit('regions');
  await wait(`document.querySelector('#save')?.disabled===false`);
  check(
    '8 complete segments, 40 visible',
    offsets.join() === '0,200,400,600,800,1000,1200,1400' &&
      (await run(
        `return document.querySelectorAll('.row').length===40&&el('#pageText').textContent.includes('40 页')`,
      )),
  );
  check(
    'initial pins and absent selection',
    await run(`return el('#sSaved').textContent==='3'&&el('#missingCount').textContent.includes('1')`),
  );
  await shot('regions-desktop');
  await run(`
    const storageKey='regionsProbeCache:'+location.pathname+':example.org';
    localStorage.setItem(storageKey, JSON.stringify({
      '203.0.113.1:443': {quality:'风险',at:Date.now()},
      '203.0.113.1:447': {quality:'风险',at:Date.now()-1800001}
    }));click('#refresh');`);
  await wait(`!document.querySelector('#refresh').disabled`);
  check(
    'cache uses saved site and ignores expired rows',
    await run(`
    const cells=document.querySelectorAll('.quality');return cells[0].textContent==='风险'&&cells[4].textContent==='未测'`),
  );
  cfg.targetHost = 'alternate.example';
  await run(`click('#refresh')`);
  await wait(`!document.querySelector('#refresh').disabled`);
  check(
    'switching saved site isolates previous results',
    await run(`return el('#targetHost').value==='alternate.example'&&el('.quality').textContent==='未测'`),
  );
  cfg.targetHost = user.targetHost;
  await run(`localStorage.clear();click('#refresh')`);
  await wait(`!document.querySelector('#refresh').disabled`);
  check(
    'ordinary selection preserves focus and row identity',
    await run(`
    const box=el('[data-role=test]'); box.focus(); box.click();
    const stable=box===el('[data-role=test]')&&box===document.activeElement&&el('#sTest').textContent==='1';
    box.click();return stable&&el('#sTest').textContent==='0';`),
  );
  check(
    'search and empty state recover with storage blocked',
    await run(`
    Object.defineProperty(window,'localStorage',{configurable:true,get(){throw Error('disabled')}});
    input('#q','not-present');const empty=!!el('.empty')&&!el('.row');input('#q','');
    return empty&&document.querySelectorAll('.row').length===40;`),
  );
  await run(
    `el('#saveForm').addEventListener('submit',event=>{event.preventDefault();window.captured=Object.fromEntries(new FormData(event.target))});click('#nextPage');click('[data-role=saved]');click('[data-role=test]');click('#prevPage');click('#save')`,
  );
  check(
    'cross-page pins and test-only selection',
    await evaluate(
      `captured.nodes.split(',').length===4&&captured.nodes.includes('absent.example')&&captured.nodes.includes(':483')&&captured.nodes.includes(':2042')&&document.querySelector('#sTest').textContent==='1'`,
    ),
  );
  check(
    'filters do not edit preferences',
    await run(
      `click('[data-cc=JP]');click('#save');return captured.regions==='US,ZZ'&&[...document.querySelectorAll('.group')].every(g=>g.dataset.group==='JP')`,
    ),
  );
  mode = 'slow';
  check(
    'save and refresh locked during refresh',
    await run(
      `click('#reset');click('#refresh');input('#targetHost','draft.example');input('#topN','5');click('#regionPrefs [value=US]');click('[data-role=saved]');return el('#save').disabled&&el('#refresh').disabled`,
    ),
  );
  await wait(`!document.querySelector('#save').disabled`);
  check(
    'edits survive refresh; preview and form agree',
    await run(
      `click('#save');click('#jsonBtn');const conf=JSON.parse(el('#jsonContent').textContent).config;click('#closeJson');return captured.targetHost==='draft.example'&&captured.topN==='5'&&captured.regions==='ZZ'&&captured.nodes.split(',').length===3&&conf.pinnedNodes.join()===captured.nodes&&conf.regions.join()===captured.regions&&conf.regionTopN===5&&conf.targetHost===captured.targetHost`,
    ),
  );
  mode = 'partial';
  await run(`window.oldRows=el('#rows').innerHTML;click('#refresh')`);
  await wait(`!document.querySelector('#refresh').disabled`);
  check(
    'failed refresh retains directory and draft',
    await run(
      `return el('#loadState').textContent.includes('刷新失败')&&el('#rows').innerHTML===oldRows&&el('#targetHost').value==='draft.example'&&!el('#save').disabled`,
    ),
  );
  mode = 'normal';
  check(
    'group cap idempotent, holes excluded',
    await run(
      `click('#clearSaved');click('[data-pick=US]');click('[data-pick=US]');click('#save');return captured.nodes.split(',').length===5&&!captured.nodes.includes(':445')`,
    ),
  );
  check(
    '24 pin limit',
    await run(
      `click('#clearSaved');[...document.querySelectorAll('[data-role=saved]')].slice(0,25).forEach(b=>b.click());click('#save');return captured.nodes.split(',').length===24&&document.querySelectorAll('[data-role=saved]:checked').length===24`,
    ),
  );
  check(
    'clear all independent fields',
    await run(
      `click('#clearSaved');click('#regionPrefs [value=ZZ]');input('#targetHost','');click('#save');return !captured.nodes&&!captured.regions&&!captured.targetHost&&el('#sTest').textContent==='1'`,
    ),
  );
  await run(
    `click('#clearTest');document.querySelectorAll('[data-role=test]')[0].click();document.querySelectorAll('[data-role=test]')[1].click();click('#probeTest');click('#probeTest')`,
  );
  await wait(`document.querySelector('#probeProgress').textContent.includes('已中止')`);
  check(
    'partial failure is not a success; no parallel double click',
    postCount === 2 &&
      (await run(
        `return el('#probeProgress').textContent.includes('1 / 2')&&el('.quality').textContent==='风险'&&el('.kind').textContent==='移动'&&el('.family').textContent==='IPv6'`,
      )),
  );
  await run(`click('[data-probe]')`);
  await wait(`document.querySelector('#probeProgress').textContent.includes('已探测')`);
  check('retry and page key on all requests', postCount === 3 && !wrongKey.length);
  await width(390);
  await evaluate('scrollTo(0,0)');
  await pause(400);
  check('mobile regions fits viewport', await fits());
  await wait(`!document.querySelector('#toast').classList.contains('show')`);
  await pause(220);
  await shot('regions-mobile');
  for (const value of [320, 390, 768, 880, 1024]) {
    await width(value);
    check(
      'persistent save and clearing menu fit ' + value,
      (await fits()) &&
        (await run(`
      click('.clear-menu summary');const panel=el('.clear-options').getBoundingClientRect(),btn=el('#save').getBoundingClientRect();
      const fits=panel.height>0&&panel.top>=0&&panel.left>=0&&panel.right<=innerWidth&&btn.bottom<=innerHeight&&btn.top>=0;
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
      return fits&&!el('.clear-menu').open&&document.activeElement===el('.clear-menu summary')&&el('.results').scrollWidth<=el('.results').clientWidth+1;`)),
    );
  }
  await width(390);
  await run(`el('.group').scrollIntoView()`);
  await pause(300);
  check(
    'mobile group and row actions fit without sideways scrolling',
    await run(
      `return [...document.querySelectorAll('.group:first-child .gactions button, .row:first-of-type input, .row .probe, .row .checkcell')].every(el=>el.getBoundingClientRect().right<=innerWidth)&&el('.results').scrollWidth<=el('.results').clientWidth+1`,
    ),
  );
  await shot('regions-rows');
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  check(
    'dark theme and menu open',
    await run(
      `click('.clear-menu summary');return el('.clear-menu').open&&getComputedStyle(document.body).backgroundColor==='rgb(16, 22, 18)'`,
    ),
  );
  await pause(250);
  await shot('regions-dark');
  await cdp('Emulation.setEmulatedMedia', { features: [] });
  await width(1440);
  for (const name of ['panel', 'stats', 'admin', 'login', 'hint']) {
    await visit(name);
    await shot(name + '-desktop');
    if (name === 'admin')
      check(
        'admin combined search and status',
        await run(
          `input('#lookup','备用');el('#status').value='off';el('#status').dispatchEvent(new Event('change'));return document.querySelectorAll('tbody tr:not([hidden])').length===1&&el('#matches').textContent.includes('1')`,
        ),
      );
    await width(390);
    await pause(100);
    check(name + ' fits mobile', await fits());
    if (name === 'admin') {
      check(
        'mobile admin actions and expanded form fit',
        await run(`
        const row=el('tbody tr:not([hidden])');
        row.querySelector('details.edit').open=true;
        const actions=[...row.querySelectorAll('button,a,input:not([type=hidden])')];
        return actions.length>=10&&actions.every(a=>a.offsetWidth>0&&a.getBoundingClientRect().right<=innerWidth)&&
          el('.table-scroll').scrollWidth<=el('.table-scroll').clientWidth+1&&el('tr[hidden]').offsetHeight===0;
      `),
      );
    }
    if (name === 'panel') check('credential collapsed by default', await run(`return !el('.credential').open`));
    await shot(name + '-mobile');
    if (name === 'admin') {
      await run(`el('tbody tr:not([hidden])').scrollIntoView({behavior:'instant'})`);
      await shot('admin-actions');
    }
    if (name === 'panel')
      check(
        'real links preserve both query parameters',
        await run(`
      const lookup=path=>[...document.links].map(a=>new URL(a.href)).find(link=>link.pathname.endsWith(path));
      const stats=lookup('/stats'),pool=[...document.links].map(a=>new URL(a.href)).find(link=>link.searchParams.has('refresh'));
      return stats.searchParams.get('format')==='html'&&pool.searchParams.get('refresh')==='1'&&
        [stats,pool].every(link=>link.searchParams.get('k')==='MiXeD & key');`),
      );
    await width(1440);
  }
  mode = 'partial';
  await visit('regions');
  await wait(`document.querySelector('#loadState').textContent.includes('失败')`);
  check(
    'initial short response cannot be submitted',
    await run(`return el('#save').disabled&&el('#jsonBtn').disabled&&!el('.row')`),
  );
  // 关闭页面脚本后重新导航，再恢复调试求值。此时 DOM 中应当只有备用表单可见。
  await cdp('Emulation.setScriptExecutionDisabled', { value: true });
  await cdp('Page.navigate', { url: origin + '/demo-user/regions?k=' + encodeURIComponent(pageKey) + '&fallback=1' });
  for (let i = 0; i < 100; i++) {
    const { root } = await cdp('DOM.getDocument', { depth: 0 });
    const { nodeId } = await cdp('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '.no-script button[type=submit]',
    });
    if (nodeId) break;
    await pause(80);
  }
  await cdp('Emulation.setScriptExecutionDisabled', { value: false });
  check(
    'no-script page preserves only off-page pins after unchecking current page',
    await run(`
    const form=el('.no-script form');if(!form||el('.js-app').offsetWidth!==0)return false;
    const boxes=[...form.querySelectorAll('input[type=checkbox][name=pinnedFallback]')];
    const initial=boxes.filter(box=>box.checked).map(box=>box.value);
    for(const box of boxes)box.checked=false;
    const fd=new FormData(form), pins=fd.getAll('pinnedNodes');
    return form.offsetWidth>0&&boxes.length===40&&initial.length===1&&pins.join()==='absent.example:443'&&
      initial.every(id=>!pins.includes(id))&&fd.getAll('pinnedFallback').join()===''&&
      new URL(form.action).searchParams.get('k')==='MiXeD & key';`),
  );
  check('no script exceptions or external page requests', errors.length === 0 && external.length === 0);
} catch (error) {
  failed++;
  console.error(error.stack || error);
} finally {
  socket?.close();
  child.kill();
  server.closeAllConnections();
  server.close();
}
const report = { passed, failed, errors, external };
fs.writeFileSync(path.join(output, 'browser-results.json'), JSON.stringify(report, null, 2));
console.log(`Browser review: passed=${passed} failed=${failed}`, errors, external);
process.exitCode = failed ? 1 : 0;
