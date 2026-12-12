/** 地区出口页：预览稿的界面 1:1 落地，数据来自 ?data=1 分段端点（一次 1600 行会被 1102 杀掉）。 */
(() => {
'use strict';
// 草稿有效期：本地缓存站点/上限/勾选，30 分钟后失效，避免长期陈旧配置
const DRAFT_TTL = 1800000;
/** 空国家码的内部键：不能写空串，否则与「全部地区」的 data-cc 冲突 */
const UNKNOWN = '__unknown';
const countries=[['US','美国'],['JP','日本'],['DE','德国'],['SG','新加坡'],['GB','英国'],['CA','加拿大'],['NL','荷兰'],['FR','法国'],['AU','澳大利亚'],['KR','韩国'],['BR','巴西'],['IN','印度'],['HK','香港'],['TW','台湾'],['MO','澳门'],['CN','中国'],['RU','俄罗斯'],['UA','乌克兰'],['PL','波兰'],['CZ','捷克'],['SK','斯洛伐克'],['HU','匈牙利'],['RO','罗马尼亚'],['BG','保加利亚'],['GR','希腊'],['TR','土耳其'],['IT','意大利'],['ES','西班牙'],['PT','葡萄牙'],['CH','瑞士'],['AT','奥地利'],['BE','比利时'],['LU','卢森堡'],['IE','爱尔兰'],['DK','丹麦'],['SE','瑞典'],['NO','挪威'],['FI','芬兰'],['IS','冰岛'],['EE','爱沙尼亚'],['LV','拉脱维亚'],['LT','立陶宛'],['BY','白俄罗斯'],['MD','摩尔多瓦'],['RS','塞尔维亚'],['HR','克罗地亚'],['SI','斯洛文尼亚'],['BA','波黑'],['MK','北马其顿'],['AL','阿尔巴尼亚'],['MT','马耳他'],['CY','塞浦路斯'],['IL','以色列'],['AE','阿联酋'],['SA','沙特'],['QA','卡塔尔'],['KW','科威特'],['BH','巴林'],['OM','阿曼'],['JO','约旦'],['LB','黎巴嫩'],['IQ','伊拉克'],['IR','伊朗'],['PK','巴基斯坦'],['BD','孟加拉'],['LK','斯里兰卡'],['NP','尼泊尔'],['TH','泰国'],['VN','越南'],['MY','马来西亚'],['ID','印尼'],['PH','菲律宾'],['KH','柬埔寨'],['MM','缅甸'],['MN','蒙古'],['KZ','哈萨克斯坦'],['UZ','乌兹别克'],['ZA','南非'],['EG','埃及'],['NG','尼日利亚'],['KE','肯尼亚'],['MA','摩洛哥'],['TN','突尼斯'],['DZ','阿尔及利亚'],['GH','加纳'],['ET','埃塞俄比亚'],['MX','墨西哥'],['AR','阿根廷'],['CL','智利'],['CO','哥伦比亚'],['PE','秘鲁'],['VE','委内瑞拉'],['EC','厄瓜多尔'],['UY','乌拉圭'],['NZ','新西兰'],['FJ','斐济'],['GU','关岛'],['PR','波多黎各']];
 const rows=[];
 /** 探测结果的浏览器副本：probe 只写当前 isolate 内存表，刷新落到别的 isolate 就丢，这里留 30 分钟 */
 const PROBE_CACHE_KEY='regionsProbeCache';
 const countriesByCode=new Map(countries);let filter='all',lockedOrder=false,probeTimer=null;
 // 地区多选：空集合 = 全部地区；点 chip 切换成员，点「全部地区」清空
 const regionSel=new Set();
 const $=s=>document.querySelector(s),esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const shown=()=>{const q=$('#q').value.trim().toLowerCase();return rows.filter(r=>(!regionSel.size||regionSel.has(r.cc||UNKNOWN))&&(!q||r.id.toLowerCase().includes(q)||r.cc.toLowerCase().includes(q))&&matches(r));};
 function matches(r){return filter==='all'||filter==='v4'&&r.family===4||filter==='cfok'&&r.reach==='可访问'||filter==='otherUnknown'&&r.other==='未测'||filter==='otherDead'&&r.other==='不通'||filter==='hole'&&r.hole||filter==='unprobed'&&r.quality==='未测'||filter==='saved'&&r.saved;}
 function counts(list){const probed=list.filter(r=>r.quality!=='未测').length;return `${list.length} 节点　·　v4 ${list.filter(r=>r.family===4).length}　·　已探测 ${probed}　·　黑洞 ${list.filter(r=>r.hole).length}　·　已保存 ${list.filter(r=>r.saved).length}`;}
 function render(){const list=shown(),by=new Map();for(const r of list){const key=r.cc||UNKNOWN;if(!by.has(key))by.set(key,[]);by.get(key).push(r);}const host=$('#rows');if(!list.length){host.innerHTML='<div class="empty">没有符合条件的节点<br><small>试试清除搜索词或筛选条件</small></div>';$('#resultText').textContent='筛选后无结果';$('#visibleText').textContent='0 条';return;}
  host.innerHTML=[...by].map(([cc,items])=>{const country=items[0].country;const itemHtml=items.map(r=>`<div class="row" data-id="${r.id}"><div><div class="hostline"><span class="host" title="${r.id}">${r.id}</span><span class="tags">${r.proxy?'<i class="tag proxy">代理</i>':''}${r.vpn?'<i class="tag vpn">VPN</i>':''}${r.hole?'<i class="tag" style="color:#a8423b;background:#fff0ee">黑洞</i>':''}</span></div>${r.hole?`<div class="hole"><small>连续失败 ${r.fail} 次 · ${r.judged}</small></div>`:''}</div><div class="family">${r.family===4?'IPv4':r.family===6?'IPv6':(r.famNote||'未知')}</div><div class="kind">${r.kind}</div><div class="quality ${r.quality==='未测'?'unknown':''}">${r.quality}</div><div class="fact ${r.reach==='可访问'?'ok':r.reach==='被拒 403'?'bad':r.reach==='超时'?'timeout':'neutral'}"><i class="dot"></i>${r.reach}</div><div class="fact ${r.other==='可访问'?'ok':r.other==='不转发'||r.other==='不通'?'bad':'neutral'}"><i class="dot"></i>${r.other}</div><div class="latency">${r.ms===null?'—':r.ms+' ms'}</div><label class="checkcell" title="勾选为保存节点"><input aria-label="保存节点 ${r.id}" type="checkbox" data-role="saved" ${r.saved?'checked':''}></label><label class="checkcell testcell" title="勾选为测试节点"><input aria-label="测试节点 ${r.id}" type="checkbox" data-role="test" ${r.test?'checked':''}></label><button type="button" class="probe" data-probe="${r.id}" ${r.hole?'disabled title="黑洞节点不参与探测"':''}>探测</button></div>`).join('');const noCc=!items[0].cc;return `<section class="group" data-group="${cc}"><div class="ghead"><span class="flag">${noCc?"—":cc}</span><span class="gtitle">${noCc?"未定位 · "+cc:esc(country)+" · "+cc}</span><span class="agg">${counts(items)}</span><div class="gactions"><button type="button" data-pick="${cc}">补选本区至每区上限</button><button type="button" data-cancel="${cc}">取消本区保存勾选</button></div></div><div class="tablehead"><span>节点 / 标记</span><span>出口族</span><span>网络类型</span><span>网络质量</span><span>CF · ${esc($('#cfHost').value||'未设置')}</span><span>非 CF · ${esc($('#otherHost').value||'未设置')}</span><span>延迟</span><span>保存节点</span><span>测试节点</span><span>单测</span></div>${itemHtml}</section>`;}).join('');
  $('#resultText').innerHTML=`当前结果 <strong>${list.length.toLocaleString()}</strong> 条　·　保存 <strong>${rows.filter(r=>r.saved).length}</strong>　·　测试 <strong>${rows.filter(r=>r.test).length}</strong>`;$('#visibleText').textContent=`${[...by.keys()].length} 个地区组`;
 }
 // 只刷新计数与会话读数：勾选期间不能整表重渲染（重建行会让连续勾选丢目标，滚动位置也会跳）
function refreshCounts(){
  const saved=rows.filter(r=>r.saved),test=rows.filter(r=>r.test);$('#sSaved').textContent=saved.length;$('#sTest').textContent=test.length;$('#sRegions').textContent=new Set(saved.map(r=>r.cc)).size;$('#saveCount').textContent=`${saved.length} 个`;$('#testCount').textContent=`${test.length} 个`;
  // 这里不能用 render() 里的局部 list：refreshCounts 在勾选时也会被调用，
 // 作用域里没有 list 会抛 ReferenceError，整个 update() 连同 render() 一起中断（页面卡在「正在载入节点」）
 $('#resultText').innerHTML = `当前结果 <strong>${rows.length.toLocaleString()}</strong> 条　·　保存 <strong>${rows.filter((r) => r.saved).length}</strong>　·　测试 <strong>${rows.filter((r) => r.test).length}</strong>`;
}
function update(){refreshCounts();render();}
 function toast(s){const el=$('#toast');/* 服务端返回的 badge 带 <span class="b n"> 这类标签，用 textContent 会把标签当文字显示 */
  if(String(s).indexOf('<')>=0) el.innerHTML=s; else el.textContent=s;
  el.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>el.classList.remove('show'),3500);}
 /** 把浏览器留住的探测结果合并回行（只补「服务端这条 isolate 不知道」的事实列）。 */
 function applyProbeCache(){
  try {
   const cache = JSON.parse(localStorage.getItem(PROBE_CACHE_KEY) || '{}');
   const now = Date.now();
   for (const r of rows) {
    const e = cache[r.id];
    if (!e || now - (e.at || 0) > DRAFT_TTL) continue;
    if (r.quality === '未测' && e.quality && e.quality !== '未测') { r.quality = e.quality; r.family = e.family || r.family; }
    if (r.ms === null && typeof e.ms === 'number') r.ms = e.ms;
    if (r.reach === '未测' && e.reach && e.reach !== '未测') r.reach = e.reach;
    if (r.other === '未测' && e.other && e.other !== '未测') r.other = e.other;
   }
  } catch (e) { /* 本地缓存坏掉不影响页面 */ }
 }
 /** 把这一轮已知的事实列写进浏览器副本（30 分钟过期，和草稿同一个寿命）。 */
 function saveProbeCache(){
  try {
   const cache = JSON.parse(localStorage.getItem(PROBE_CACHE_KEY) || '{}');
   const now = Date.now();
   for (const r of rows) {
    if (r.quality === '未测' && r.ms === null && r.reach === '未测') continue;
    cache[r.id] = { quality: r.quality, family: r.family, ms: r.ms, reach: r.reach, other: r.other, at: now };
   }
   localStorage.setItem(PROBE_CACHE_KEY, JSON.stringify(cache));
  } catch (e) { /* 配额满/隐私模式：只能少一份副本 */ }
 }
 function redrawCountries(){
  const countsBy=new Map(countries.map(([cc])=>[cc,rows.filter(r=>(r.cc||UNKNOWN)===cc).length]));
  const unknownCount=rows.filter(r=>!r.cc).length;
  // 只把「当前结果里真有节点」的国家放进框：没有节点的国家点进去必然是空表，等于给用户挖坑
  const visible=countries.filter(([cc])=>countsBy.get(cc)>0);
  // 空国家码（实测占绝大多数）单独一格，否则整批节点挤进一个假分组
  if(unknownCount){countsBy.set(UNKNOWN,unknownCount);visible.push([UNKNOWN,'未知地区']);}
  $('#ccbar').innerHTML=`<button class="country ${!regionSel.size?'active':''}" data-cc="">全部地区</button>`+visible.map(([cc,name])=>`<button class="country ${regionSel.has(cc)?'active':''}" data-cc="${cc}">${name} ${countsBy.get(cc)}</button>`).join('');
}
 redrawCountries();update();
 function escSafe(v){return esc(v == null ? '' : v);}
 // 紧凑行 → 工作台行：与 ?data=1 的数组顺序一一对应（改顺序必须同步 region-panel.ts 的 dataView）
 const F = {id:0, cc:1, fam:2, level:3, kind:4, probed:5, dead:6, deadCount:7, deadAt:8, rtt:9, reach:10, blk:11, proxy:12, vpn:13, alive:14};
 const KIND_TEXT = {residential:'住宅', mobile:'移动', business:'企业', hosting:'机房'};
 const ALIVE_TEXT = {ok:'可访问', '403':'被拒 403', timeout:'超时', none:'未测', no:'不转发'};
 let loadedTotal = 0, loading = false;
 // 页面口令：配了 pageKey 的部署上，任何不带 ?k= 的请求都会被 403（表单 action 已由服务端带 k，
 // 但客户端自己发的 fetch/POST 过去只拿 location.pathname，于是整页「加载失败 + 空表」）
 const KQ = (() => { const m = location.search.match(/[?&]k=([^&]*)/); return m ? '&k=' + m[1] : ''; })();
 const api = (qs) => location.pathname + qs + KQ;
 // 已保存的节点：无 JS 时的隐藏域只覆盖当前页，?data=1 的 cfg.pinned 才是全量权威
 let pinSeed = new Set();
// 行对象上的族值：只有 4/6 才算有结论，0 与 undefined 都当未知
function famNumOf(r){ const f = Number(r && r.family); return f === 4 || f === 6 ? f : 0; }

 function rowOf(a){
  // 两种来源：服务端 ?data=1 给紧凑数组；预览稿的合成数据给对象。字段名与编码在这里统一。
  const at = (i, key) => (Array.isArray(a) ? a[i] : a[key]);
  const kindRaw = String(at(F.kind, 'kind') || '');
  const lvl = String(at(F.level, 'level') || '');
  const fam = Number(at(F.fam, 'family') || 0);
  const reachRaw = Number(at(F.reach, 'reach'));
  const rtt = Number(at(F.rtt, 'ms'));
  const id = String(at(F.id, 'id') || '');
  return {
   id,
   cc: String(at(F.cc, 'cc') || ''),
   country: (countriesByCode.get(String(at(F.cc, 'cc') || '')) || (String(at(F.cc, 'cc') || '') || '未知地区')),
   bucket: (id.split(':')[0].split('.').slice(0, 2).join('.') || 'unknown') + '.x',
   family: fam,
   kind: KIND_TEXT[kindRaw] || (kindRaw === 'unknown' || !kindRaw ? '未知' : kindRaw),
   quality: lvl === 'good' ? '良好' : lvl === 'normal' ? '一般' : lvl === 'bad' || lvl === 'risky' ? '风险' : '未测',
   proxy: Number(at(F.proxy, 'proxy') || 0) === 1,
   vpn: Number(at(F.vpn, 'vpn') || 0) === 1,
   // 服务端把结论压成一个数：1 = 可用、-1 = 不通、0 = 未测（见 region-panel.ts 的 dataView 注释）
   reach: reachRaw === 1 ? '可访问' : reachRaw === -1 ? '不通' : '未测',
   // 中继只转发 CF 托管站点：族已知（v4）就说明它是「中继」，非 CF 站点一律不转发；族未知时不敢下结论
   // 与 region-panel.ts 的 probeQuality 同口径：探过且连不上是「不通」，不是「未测」
   other: reachRaw === -1 ? '不通' : fam === 4 ? '不转发' : '未测',
   // 延迟列：没有样本必须是 null（渲染判 null 才画「—」），0 与 undefined 都不行
   ms: rtt > 0 ? rtt : null,
   hole: Number(at(F.dead, 'hole') || 0) === 1,
   fail: Number(at(F.deadCount, 'fail') || 0),
   judged: Number(at(F.deadAt, 'judged') || 0) > 0 ? new Date(Number(at(F.deadAt, 'judged'))).toLocaleString() : '',
   saved: pinSeed.has(id), test: false,
  };
 }
 /* 后台现探的补写：每 2 秒问一次 op=fam，最多 3 次；仍无结论就标「未知（探测超时）」 */
function pollFam(r, tries = 3){
  if (tries <= 0) { r.famNote = '未知（探测超时）'; render(); return; }
  setTimeout(async () => {
    try {
      const body = new URLSearchParams({ op: 'fam', key: r.id });
      const resp = await fetch(api(''), { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
      const data = await resp.json();
      const fam = Number(data.fam || 0);
      if (fam === 4 || fam === 6) { r.family = fam; r.other = '不转发'; delete r.famNote; render(); saveProbeCache(); return; }
    } catch (e) { /* 后台探测还没写完，下一轮再问 */ }
    pollFam(r, tries - 1);
  }, 2000);
}
async function loadAll(){
  if (loading) return;
  loading = true;
  const base = api('?data=1&n=200&from=');
  // 隐藏域兜底：服务端为已存节点发了一个 pinnedFallback 输入（JS 未加载时就是靠它提交）
  if (!pinSeed.size) pinSeed = new Set([...document.querySelectorAll('input[name="pinnedFallback"]')].map((el) => el.value).filter(Boolean));
  let from = 0, all = [];
  try {
   for (;;) {
    const resp = await fetch(base + from, { credentials: 'same-origin' });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const part = await resp.json();
    loadedTotal = Number(part.total || 0);
    // cfg.pinned 是这次请求里用户配置的权威副本：不打它，页面永远显示「已保存 0 个」，
    // 而保存按钮又会按「已勾选」重算 regions/nodes ⇒ 点一次保存就把已存配置清空
    if (part.cfg && Array.isArray(part.cfg.pinned)) pinSeed = new Set(part.cfg.pinned);
    if (part.cfg && part.cfg.targetHost && !$('#targetHost').value) $('#targetHost').value = String(part.cfg.targetHost);
    // 池子里同一 ip:port 可能重复出现：按 id 只留第一条，否则表格里同一节点刷屏
   const seen = new Set(all.map((r) => r.id));
   for (const a of part.rows || []) {
    const row = rowOf(a);
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    all.push(row);
   }
    from += 200;
    if (from >= loadedTotal || !part.rows || !part.rows.length) break;
   }
   rows.length = 0;
   rows.push(...all);
   applyProbeCache();
   update();
   redrawCountries();
   toast('已加载 ' + rows.length + ' 个节点');
  } catch (e) {
   toast('加载失败，请检查网络后重试（' + (e && e.message ? e.message : e) + '）');
  } finally {
   loading = false;
  }
 }
 // 保存：把勾选写进表单再提交（服务端 op=save 的逻辑与分页视图完全一致）
 $('#save').onclick = () => {
  // 一行都没加载到就别提交：此时「已勾选」是空集，提交等于把已存地区与节点全清空
  if (!rows.length) { toast('还没加载到节点，已取消保存（避免清空已存配置）'); return; }
  const saved = rows.filter(r => r.saved);
  const regions = [...new Set(saved.map(r => r.cc))].join(',');
  $('#nodesField').value = saved.map(r => r.id).join(',');
  // 服务端为每个已存地区发一个隐藏 input；querySelector 只改第一个，清空或改名都会残留旧值。
  // 先全删再补一个（空串也补），让本次勾选成为唯一权威。
  document.querySelectorAll('input[name=regions]').forEach(el => el.remove());
  // 旧隐藏节点值是「无 JS 时的兜底」，JS 保存时必须一起删：否则清空全部勾选时
  // nodes 空串会被服务端判成回退，重新把旧节点存回去（永远清不掉最后几个 pin）。
  document.querySelectorAll('input[name=pinnedNodes]').forEach(el => el.remove());
  const rf = document.createElement('input');
  rf.type = 'hidden'; rf.name = 'regions'; rf.value = regions;
  $('#saveForm').appendChild(rf);
  $('#saveForm').submit();
 };
 // 探测：一次最多 12 条，串行提交，结束后重新加载事实（事实列只由服务端写）
 probeTimer = null;
 function runProbe(targets){
  if (probeTimer) { toast('已有探测任务进行中'); return; }
  const list = (targets || []).filter(r => !r.hole);
  if (!list.length) { toast('没有可探测的非黑洞节点'); return; }
  const site = $('#targetHost').value || location.search.replace(/^.*site=([^&]*).*$/, '$1') || '';
  const before = new Map(list.map(r => [r.id, [r.saved, r.test]]));
  let done = 0;
  $('#probeProgress').textContent = '探测中 0 / ' + list.length;
  // 逐节点走 requality：一个子请求换一条真实结论，比「一次 12 个的 TLS 批」快两个数量级
  probeTimer = (async () => {
   try {
   for (let i = 0; i < list.length; i += 1) {
    const r = list[i];
    try {
     const body = new URLSearchParams({ op: 'requality', key: r.id, json: '1' });
     const resp = await fetch(api(''), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
     const out = await resp.json();
     // 质量/可达/延迟就地写回：探测过的行立刻从「未测」变成结论
     if (out && out.ok) {
      r.quality = out.level === 'good' ? '良好' : out.level === 'normal' ? '一般' : out.level === 'bad' || out.level === 'risky' ? '风险' : r.quality;
      r.reach = out.reachable ? '可访问' : '不通';
      // 「非 CF」列同样要写回：服务端已经给出 other（可达=不转发 / 不可达=未测），批量路径此前把它丢了
      if (typeof out.reachMs === 'number' && out.reachMs > 0) r.ms = out.reachMs;
      const famOut = Number(out.family || out.fam || 0);
      if (famOut === 4 || famOut === 6) r.family = famOut;
      // 网络类型与出口族同样要写回：批量探测此前只写质量/可达，面板一直显示「未测 / 未知」
      if (out.kind && typeof out.kind === 'string') r.kind = out.kind;
      if (out.other) r.other = out.other;
      if (!famNumOf(r) && out.famProbe === 'pending') pollFam(r);
     }
    } catch (e) {
     toast('第 ' + (i + 1) + ' 个探测失败：' + (e && e.message ? e.message : e));
     break;
    }
    $('#probeProgress').textContent = '已探测 ' + (i + 1) + ' / ' + list.length;
    update();
   }
   saveProbeCache();
   toast('探测完成：' + list.length + ' 个');
   } finally { probeTimer = null; }
  })();
 }
 // 单条探测走 nodecheck 端点，结果写进该行（不动勾选）
 async function probeOne(r){
  if (r.hole) return;
  try {
   const body = new URLSearchParams({ op: 'requality', key: r.id, json: '1' });
   const resp = await fetch(api(''), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
   const data = resp.ok ? await resp.json().catch(() => null) : null;
   // 把服务端结论写回这一行：只弹 toast 的话，质量列会一直停在「未测」（7.534）
   if (data) {
    if (data.level) r.quality = data.level === 'good' ? '良好' : data.level === 'normal' ? '一般' : data.level === 'bad' || data.level === 'risky' ? '风险' : '未测';
    if (data.kind) r.kind = KIND_TEXT[data.kind] || r.kind;
    if (typeof data.reachable === 'boolean') r.reach = data.reachable ? '可访问' : '不通';
    const famNum = Number(data.family || data.fam || 0);
    /* 中继只转发 Cloudflare 托管站点：族一旦有结论，非 CF 列就确定是「不转发」，不再停在未测 */
    if (famNum === 4 || famNum === 6) { r.family = famNum; delete r.famNote; }
    /* 非 CF 列不依赖族：只要这条中继拨得通，它就是「不转发」（中继只转发 CF 托管站点） */
    if (data.other) r.other = data.other;
    if (!famNum && data.famProbe === 'pending') pollFam(r);
    else if (!famNum && data.famProbe === 'fail') r.famNote = '未知（探测超时）';
    if (Number(data.reachMs) > 0) r.ms = Number(data.reachMs);
    /* 情报源也会重新判定「是不是代理/VPN」，探完把标记写回，不然它们永远停在旧值 */
    if (typeof data.proxy === 'boolean') r.proxy = data.proxy;
    if (typeof data.vpn === 'boolean') r.vpn = data.vpn;
    update();
    /* 单条探测结论只在当前 isolate 内存里，刷新落到别的 isolate 就没了 —— 立刻存浏览器副本 */
    saveProbeCache();
   }
   toast(data && data.badge ? '已探测 ' + r.id + '：' + data.badge : resp.ok ? '已提交单条探测：' + r.id : '单条探测失败：HTTP ' + resp.status);
  } catch (e) {
   toast('单条探测失败：' + (e && e.message ? e.message : e));
  }
 }
 // 行内复选框：勾选必须写回行对象，否则 update() 重渲染会把状态抹掉，批量按钮也拿不到目标
 $('#rows').addEventListener('change', e => {
  const box = e.target.closest('input[data-role]');
  if (!box) return;
  const rowEl = box.closest('.row');
  const id = rowEl && rowEl.getAttribute('data-id');
  const row = id ? rows.find((r) => r.id === id) : null;
  if (!row) return;
  row[box.getAttribute('data-role')] = box.checked;
  refreshCounts();
 });
 $('#rows').addEventListener('click', e => {
   const p = e.target.closest('[data-probe]');
   if (!p) return;
   const r = rows.find(x => x.id === p.dataset.probe);
   if (r) probeOne(r);
 });
 $('#refresh').onclick = () => loadAll();
 // 指定网站：开始探测 = 对已选（没有就前 12 条）跑 probe；测连通 = 只对当前站点问一次
 async function postProbe(extra){
  const body = new URLSearchParams(Object.assign({ op: 'probe' }, extra));
  try {
   const resp = await fetch(api(''), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
   toast(resp.ok ? '已提交探测' : '探测失败：HTTP ' + resp.status);
   return resp.ok;
  } catch (e) {
   toast('探测失败，请检查网络后重试（' + (e && e.message ? e.message : e) + '）');
   return false;
  }
 }
 /** 「测连通」= 问一次「这个站点现在能不能打开 / 是不是被 ban」，不是批量探测。 */
 async function checkSiteNow(site){
  if (!site) { toast('请先在「指定网站探测」里填站点'); return; }
  const body = new URLSearchParams({ op: 'sitecheck', site });
  try {
   const resp = await fetch(api(''), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
   const text = (await resp.text()).trim();
   const first = text.split('\n')[0] || ('HTTP ' + resp.status);
   toast(resp.ok ? first : '检查失败：' + first);
  } catch (e) {
   toast('检查失败，请检查网络后重试（' + (e && e.message ? e.message : e) + '）');
  }
 }
 /** 补选本区：补到「每区上限」，跳过黑洞与已选（重复点击幂等）。 */
 function pickGroup(cc){const cap=Math.max(0,Number($('#topN').value)||0);const group=rows.filter(r=>(r.cc||UNKNOWN)===cc&&!r.hole);const have=group.filter(r=>r.saved).length;let room=Math.max(0,cap-have);for(const r of group){if(!room)break;if(r.saved)continue;r.saved=true;room--;}update();}
 /** 取消本区保存勾选。 */
 function cancelGroup(cc){for(const r of rows){if((r.cc||UNKNOWN)===cc&&r.saved)r.saved=false;}update();}
 document.addEventListener('click', e => {
  // 地区多选：点 chip 切换成员；「全部地区」清空。7.519 换新界面时漏了这个处理器
  const chip = e.target.closest('[data-cc]');
  if (chip) {
   const cc = chip.dataset.cc || '';
   if (!cc) regionSel.clear();
   else if (regionSel.has(cc)) regionSel.delete(cc);
   else regionSel.add(cc);
   redrawCountries(); render(); return;
  }
  const g = e.target.closest('[data-pick],[data-cancel]');
  if (g) { if (g.dataset.pick) pickGroup(g.dataset.pick); else cancelGroup(g.dataset.cancel); return; }
  // 分段筛选：模板里的 chip 只有 data-f，7.520 之前没人接这个点击 ⇒ 筛选一度是装饰品
  const f = e.target.closest('[data-f]');
  if (f) {
   filter = f.dataset.f || 'all';
   for (const el of document.querySelectorAll('[data-f]')) el.classList.toggle('active', el === f);
   render();
   return;
  }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const site = ($('#probeSite') && $('#probeSite').value.trim()) || $('#targetHost').value.trim();
  if (b.dataset.act === 'site-probe') {
   const picked = rows.filter(r => r.saved && !r.hole).slice(0, 12);
   const nodes = (picked.length ? picked : rows.filter(r => !r.hole).slice(0, 12)).map(r => r.id).join(',');
   postProbe({ site, nodes });
  } else if (b.dataset.act === 'check-site') {
   // 先认「连通性检查」自己的框，再退回「指定网站探测」：两个框语义不同，不能互相顶替
   checkSiteNow((($('#checkSite') && $('#checkSite').value.trim()) || site));
  }
 });
 $('#jsonBtn').onclick = () => {
   $('#jsonContent').textContent = JSON.stringify({ total: loadedTotal, nodes: rows, config: { cfHost: $('#cfHost').value, otherHost: $('#otherHost').value, targetHost: $('#targetHost').value, regionTopN: Number($('#topN').value) || 0 } }, null, 2);
   $('#jsonDialog').showModal();
 };
 // 站点/上限：改了就记住（草稿），并同步到隐藏字段，避免保存时丢配置
 for (const id of ['cfHost', 'otherHost', 'topN', 'targetHost']) {
   const el = $('#' + id);
   try { const v = localStorage.getItem('rg:' + id); if (v) el.value = v; } catch (ignore) {}
   el.addEventListener('change', () => { try { localStorage.setItem('rg:' + id, el.value); } catch (ignore) {} render(); });
 }
 try { const at = Number(localStorage.getItem('rg:draftAt') || 0); if (at && Date.now() - at > DRAFT_TTL) localStorage.removeItem('rg:draftAt'); } catch (ignore) {}
 /** 批量动作：探测已勾选的“测试节点”，以及五类清空（7.541 之前这六个按钮一个都没绑定）。 */
 function wireBulk(){
  const on = (id, fn) => { const el = $('#' + id); if (el) el.addEventListener('click', fn); };
  // 探测只认“测试节点”勾选：批量入口过去只能对当前结果集跑，勾了也不生效
  on('probeTest', () => {
   const picked = rows.filter((r) => r.test);
   if (!picked.length) { toast('先勾选“测试节点”再点探测'); return; }
   runProbe(picked);
  });
  // 清空分三档：本页可见 / 当前地区筛选 / 全部；测试勾选只有本页与全部两档
  const clearFlag = (role, scope) => {
   const pick = scope === 'all' ? rows : scope === 'page' ? shown() : rows.filter((r) => regionSel.has(r.cc || UNKNOWN));
   if (!pick.length) { toast('当前范围内没有可取消的勾选'); return; }
   for (const r of pick) r[role] = false;
   update();
  };
  on('clearCurrent', () => clearFlag('saved', 'page'));
  on('clearRegion', () => clearFlag('saved', 'region'));
  on('clearSaved', () => clearFlag('saved', 'all'));
  on('clearCurrentTest', () => clearFlag('test', 'page'));
  on('clearTest', () => clearFlag('test', 'all'));
 }
 wireBulk();
 loadAll();
 window.review = { get rows() { return rows; }, visible: shown, get region() { return regionSel; }, get filter() { return filter; } };
})();
