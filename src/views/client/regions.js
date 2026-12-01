(function(){
  var result=document.getElementById('result');
  var timer=0;
  // 草稿仅保存本用户的选择差量；不保存口令，30 分钟过期，存储不可用时仍可提交表单。
  var form=document.getElementById('saveForm');
  var draftKey='regions-draft:'+location.pathname;
  var draft={nodes:{},regions:{},fields:{},at:Date.now()};
  var dirty=false,submitting=false,paging=false;
  var baseline=signature();
  function selectedValues(name){
    var values=[];
    form.querySelectorAll('input[name="'+name+'"]').forEach(function(input){if(input.type==='hidden'||input.checked)values.push(input.value);});
    return Array.from(new Set(values)).sort();
  }
  function signature(){return JSON.stringify([selectedValues('pinnedNodes'),selectedValues('regions'),document.getElementById('topN').value,document.getElementById('targetHost').value]);}
  function updateDirty(){
    dirty=signature()!==baseline;
    document.getElementById('saveState').textContent=dirty?'有未保存的更改':'选择已保存';
    document.querySelector('.savebar').setAttribute('data-dirty',dirty?'true':'false');
  }
  function persistDraft(){
    draft.at=Date.now();updateDirty();
    try{if(dirty)sessionStorage.setItem(draftKey,JSON.stringify(draft));else sessionStorage.removeItem(draftKey);}catch(ignore){}
  }
  function restoreDraft(){
    try{
      var raw=sessionStorage.getItem(draftKey),stored=raw&&JSON.parse(raw);
      if(!stored||Date.now()-stored.at>1800000)return;
      if(!stored.nodes||!stored.regions||!stored.fields)return;
      draft=stored;
      [['pinnedNodes',draft.nodes],['regions',draft.regions]].forEach(function(pair){
        Object.keys(pair[1]).forEach(function(value){
          var found=false;
          form.querySelectorAll('input[name="'+pair[0]+'"]').forEach(function(input){
            if(input.value!==value)return;found=true;
            if(input.type==='hidden'){if(!pair[1][value])input.remove();}else input.checked=!!pair[1][value];
          });
          if(!found&&pair[1][value]){var input=document.createElement('input');input.type='hidden';input.name=pair[0];input.value=value;document.getElementById('preservedSelection').appendChild(input);}
        });
      });
      ['topN','targetHost'].forEach(function(id){if(typeof draft.fields[id]==='string')document.getElementById(id).value=draft.fields[id];});
      persistDraft();
    }catch(ignore){}
  }
  form.addEventListener('change',function(event){
    var input=event.target;
    if(input.name==='pinnedNodes')draft.nodes[input.value]=input.checked;
    if(input.name==='regions')draft.regions[input.value]=input.checked;
    if(input.id==='topN'||input.id==='targetHost')draft.fields[input.id]=input.value;
    persistDraft();
  });
  form.addEventListener('input',function(event){var input=event.target;if(input.id==='topN'||input.id==='targetHost'){draft.fields[input.id]=input.value;persistDraft();}});
  form.addEventListener('submit',function(){submitting=true;});
  window.addEventListener('beforeunload',function(event){if(dirty&&!submitting&&!paging){event.preventDefault();event.returnValue='';}});
  window.addEventListener('pageshow',function(){submitting=false;paging=false;});
  document.querySelectorAll('#pager a').forEach(function(link){link.addEventListener('click',function(event){if(!event.ctrlKey&&!event.metaKey&&event.button===0)paging=true;});});
  // 请求结束才解除在途状态；成功后的本地冷却与服务端 60 秒节流保持同一口径。
  function runProbe(button,action,extra,json,site){
    var label=button.textContent;button.disabled=true;button.textContent='探测中…';button.setAttribute('aria-busy','true');
    probe(action,extra,json,site).then(function(){
      button.setAttribute('aria-busy','false');var remaining=60;
      function tick(){button.textContent=label+'（'+remaining+'s）';if(remaining-- > 0)setTimeout(tick,1000);else{button.disabled=false;button.textContent=label;}}
      tick();
    }).catch(function(){button.disabled=false;button.textContent=label;button.setAttribute('aria-busy','false');});
  }
  function show(t,err){
    clearTimeout(timer);
    result.textContent=t;
    result.className='show'+(err?' err':'');
    if(!err)timer=setTimeout(function(){result.className='';},4200);
  }
  // 未探测节点（data-probed=0）默认折叠，点开关切换
  var folded=true;
  function applyFold(){
    document.querySelectorAll('table tr[data-node]').forEach(function(tr){
      var tb=tr.closest('.tw');
      var open=!tb||!tb.classList.contains('folded');
      var unprobed=tr.matches('tr[data-probed="0"]');
      var matched=matchFilter(tr);
      var ok=matched&&open&&(!folded||!unprobed);
      tr.style.display=ok?'':'none';
      tr.classList.toggle('hide',!matched);
    });
  }
  // 分页链接按 data-show 显隐
  document.querySelectorAll('#pager a[data-show]').forEach(function(a){if(a.getAttribute('data-show')==='1')a.style.display='';});
  // 探测后带 site 重载，从 sessionStorage 恢复结果文本
  try{var saved=sessionStorage.getItem('rgProbeResult');if(saved){show(saved);sessionStorage.removeItem('rgProbeResult');}}catch(ignore){}
  function checkedNodes(){
    var out=[];
    form.querySelectorAll('input[name="pinnedNodes"]').forEach(function(c){if(c.type==='hidden'||c.checked)out.push(c.value);});
    return out;
  }
  // 顶部统计与筛选：所有过滤都在本地收窄可见行，不发请求
  var filter='all';
  function rows(){return Array.prototype.slice.call(document.querySelectorAll('table tr[data-node]'));}
  function isSel(tr){var c=tr.querySelector('input[name="pinnedNodes"]');return !!(c&&c.checked);}
  function matchFilter(tr){
    if(filter==='sel'&&!isSel(tr))return false;
    if(filter==='ok'&&tr.getAttribute('data-reach')!=='1')return false;
    if(filter==='no'&&tr.getAttribute('data-reach')!=='-1')return false;
    var q=(document.getElementById('q').value||'').trim().toLowerCase();
    if(!q)return true;
    return (tr.getAttribute('data-search')||tr.textContent||'').toLowerCase().indexOf(q)>=0;
  }
  function refresh(){
    var all=rows(),shown=0,sel=checkedNodes().length;
    applyFold();
    all.forEach(function(tr){
      if(tr.style.display!=='none')shown++;
      if(isSel(tr)){tr.classList.add('sel');}
      else tr.classList.remove('sel');
    });
    document.getElementById('cntShown').textContent=shown;
    document.getElementById('cntAll').textContent=all.length;
    document.getElementById('cntSel').textContent=sel;
    document.getElementById('cntSel2').textContent=sel;
    document.getElementById('cntCc').textContent=selectedValues('regions').length;
    // 组头显示该组被筛掉多少，避免「组还在但行全没了」的困惑
    document.querySelectorAll('h2.cgroup').forEach(function(h){
      var tb=h.nextElementSibling&&h.nextElementSibling.classList.contains('tw')?h.nextElementSibling:null;
      if(!tb)return;
      var trs=Array.prototype.slice.call(tb.querySelectorAll('tr[data-node]'));
      var live=trs.filter(function(t){return !t.classList.contains('hide');}).length;
      h.style.opacity=live?'':'0.45';
      var toggle=h.querySelector('.group-toggle');if(toggle)toggle.setAttribute('aria-expanded',tb.classList.contains('folded')?'false':'true');
    });
  }
  restoreDraft();
  refresh();
  document.addEventListener('input',function(ev){if(ev.target&&ev.target.id==='q')refresh();});
  document.addEventListener('change',function(ev){if(ev.target&&ev.target.name==='pinnedNodes')refresh();if(ev.target&&ev.target.name==='regions')refresh();});
  function probe(action,extra,json,reloadSite){
    var fd=new FormData();
    fd.set('op',action);
    if(extra)for(var k in extra)fd.set(k,extra[k]);
    show('探测中…');
    return fetch(document.getElementById('saveForm').action,{method:'POST',body:fd}).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return json?r.json():r.text();})
      .then(function(data){
        if(json&&data&&data.ok&&data.key){
          // 重探结果回填对应表格行：质量徽章 / 类型 / 组织 / 来源
          var row=document.querySelector('tr[data-node="'+data.key.replace(/"/g,'')+'"]');
          if(row){
            var lv=row.querySelector('td[data-cell="level"]');if(lv)lv.innerHTML=data.badge||'';
            var kd=row.querySelector('td[data-cell="kind"]');if(kd)kd.innerHTML=data.kindHtml||'';
            var og=row.querySelector('td[data-cell="org"]');if(og)og.textContent=data.org||'—';
            var sc=row.querySelector('td[data-cell="source"]');if(sc)sc.textContent='重探 '+(data.cc||'')+(data.label||'')+(data.reachable===true?' · 可用':data.reachable===false?' · 黑洞':'');
            if(data.reachable===true)row.setAttribute('data-reach','1');
            else if(data.reachable===false)row.setAttribute('data-reach','-1');
            row.setAttribute('data-probed','1');
            refresh();
          }
          show('重探 '+(data.cc||'')+data.key+'：'+(data.label||''));
        }else show(typeof data==='string'?data:JSON.stringify(data));
        if(reloadSite){try{sessionStorage.setItem('rgProbeResult',typeof data==='string'?data:JSON.stringify(data));}catch(ignore){}setTimeout(function(){var next=new URL(location.href);next.searchParams.set('site',reloadSite);location.href=next.href;},500);}
      })
      .catch(function(e){show('请求失败（'+e.message+'），请检查网络后重试',1);throw e;});
  }
  document.addEventListener('click',function(ev){
    // 组头点击折叠该组；点勾选框本身不触发
    var h=ev.target.closest('h2.cgroup');
    if(h&&!ev.target.matches('input')){
      ev.preventDefault();
      var tb=h.nextElementSibling;
      if(tb&&tb.classList.contains('tw')){var hid=tb.classList.toggle('folded');h.classList.toggle('closed',hid);applyFold();refresh();}
      return;
    }
    var b=ev.target.closest('button');if(!b)return;
    if(b.dataset.filter){
      ev.preventDefault();
      filter=b.dataset.filter;
      document.querySelectorAll('button[data-filter]').forEach(function(x){x.classList.toggle('on',x===b);x.setAttribute('aria-pressed',x===b?'true':'false');});
      refresh();return;
    }
    if(b.dataset.act==='expand'||b.dataset.act==='collapse'){
      ev.preventDefault();
      var open=b.dataset.act==='expand';
      document.querySelectorAll('h2.cgroup').forEach(function(x){
        var tb=x.nextElementSibling;
        if(tb&&tb.classList.contains('tw')){tb.classList.toggle('folded',!open);x.classList.toggle('closed',!open);}
      });
      applyFold();refresh();
      return;
    }
    if(b.dataset.act==='site-probe'){
      ev.preventDefault();
      var site=document.getElementById('probeSite').value.trim();
      if(!site){show('请先填写要探测的网站',1);return;}
      // 只对勾选的节点探测；没勾则服务端回退全池自动挑
      var nodes=checkedNodes();
      runProbe(b,'probe',{site:site,nodes:nodes.join(',')},false,site);return;
    }
    if(b.dataset.act==='toggle-unprobed'){ev.preventDefault();folded=!folded;applyFold();refresh();b.textContent=folded?'显示未探测节点':'隐藏未探测节点';return;}
    if(b.dataset.probe==='1'){
      ev.preventDefault();
      var op=b.getAttribute('value')||'';
      if(op.indexOf('nodecheck:')===0){
        var site2=document.getElementById('checkSite').value.trim();
        if(!site2){show('请先填写节点连通测试的网站',1);return;}
        runProbe(b,op,{checkSite:site2});
      }else if(op==='requality'){
        // 按钮自带 key + json=1，结果回填对应行，不跳转
        runProbe(b,'requality',{key:b.dataset.key||'',json:'1'},true);
      }
    }
  });
})();
// 全量浏览：分页视图之外的一条独立渲染路径。
// 为什么另起一条：服务端分页一次只给 40 行（一次给 1600 行实测 3 并发 98% 被 1102 杀掉），
// 而「按国家批量挑节点」必须能看到全量；这里按 ?data=1 每段 200 行连续取回，只在客户端分组。
(function () {
  var panel = document.getElementById('allPanel');
  if (!panel) return;
  var rowsBox = document.getElementById('allRows');
  var loadBtn = document.getElementById('loadAll');
  var progress = document.getElementById('loadProgress');
  var form = document.getElementById('saveForm');
  var total = Number(panel.getAttribute('data-total') || 0);
  var base = form && form.getAttribute('action') || location.pathname;
  var rows = [];
  var loaded = false;
  var filter = 'all';
  // 行字段顺序由服务端定（?data=1）：见 region-panel.ts 的 dataView
  var F = { id: 0, cc: 1, fam: 2, level: 3, kind: 4, probed: 5, dead: 6, deadN: 7, deadAt: 8, rtt: 9, reach: 10, blk: 11, proxy: 12, vpn: 13, alive: 14 };

  /** 拼一个元素：只用 textContent 写文本，避免把节点名当 HTML 解。 */
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  /** 已选集合：勾选框的 value 就是 host:port（与保存表单同名，保存逻辑原样复用）。 */
  function selected() {
    var out = {};
    form.querySelectorAll('input[name="pinnedNodes"]').forEach(function (input) {
      if (input.type === 'hidden' || input.checked) out[input.value] = true;
    });
    return out;
  }

  /** 质量档位：未测必须与「一般」分开显示，否则用户以为已经测过。 */
  function qualityCell(row) {
    if (!row[F.level] || row[F.level] === 'unknown') return el('span', 'pill unk', '未测');
    return wrapPill(row[F.level] === 'good' ? 'pill ok' : 'pill warn', row[F.level], row[F.kind]);
  }

  /** 质量徽标：档位 + 类型（住宅/移动/商业/机房），类型缺失就只显示档位。 */
  function wrapPill(cls, level, kind) {
    var wrap = el('span');
    var zh = level === 'good' ? '好' : '一般';
    wrap.appendChild(el('span', cls, zh));
    if (kind && kind !== 'unknown') wrap.appendChild(el('span', 'mu', ' ' + kind));
    return wrap;
  }

  /** CF 站可达性：0 未知 / 1 可访问 / 2 被拒 / 3 超时。 */
  function cfCell(row) {
    var r = row[F.reach];
    if (!r) return el('span', 'pill', '未测');
    if (r === 1) return el('span', 'pill ok', '可访问');
    if (r === 2) return el('span', 'pill no', '被拒 403');
    return el('span', 'pill warn', '超时');
  }

  /** 非 CF 站：中继只转发 CF 托管站点，所以这里的「可访问」几乎总是空的。 */
  function ncfCell(row) {
    var r = row[F.reach];
    if (!r) return el('span', 'pill', '未测');
    if (r === 1) return el('span', 'pill ok', '可访问');
    return el('span', 'pill no', '不转发');
  }

  /** 一行：勾选、节点、族、质量、CF、非 CF、延迟 + 单测按钮。 */
  function rowEl(row) {
    var id = row[F.id];
    var dead = !!row[F.dead];
    var box = el('div', 'arow' + (dead ? ' dead' : ''));
    box.setAttribute('data-id', id);
    var ck = document.createElement('input');
    ck.type = 'checkbox';
    ck.name = 'pinnedNodes';
    ck.value = id;
    box.appendChild(ck);
    var ip = el('span', 'ip', id);
    ip.title = dead ? '连续 ' + row[F.deadN] + ' 次失败；判定于 ' + new Date(row[F.deadAt] || Date.now()).toLocaleString() : id;
    box.appendChild(ip);
    box.appendChild(el('span', 'mu', row[F.fam] === 4 ? 'v4' : row[F.fam] === 6 ? 'v6' : '族未知'));
    box.appendChild(qualityCell(row));
    box.appendChild(cfCell(row));
    box.appendChild(ncfCell(row));
    var ms = Number(row[F.rtt]);
    box.appendChild(el('span', 'num', dead ? '已判死' : ms > 0 ? ms + 'ms' : '—'));
    var btn = el('button', 'chip', '测连通');
    btn.type = 'button';
    btn.setAttribute('data-probe', id);
    box.appendChild(btn);
    return box;
  }

  /** 按国家分组：组内计数只算「已知 v4 / 黑洞 / 已选」，组头因此能直接当批量操作依据。 */
  function render() {
    var sel = selected();
    var groups = {};
    var order = [];
    rows.forEach(function (row) {
      var cc = row[F.cc] || '未知地区';
      if (!groups[cc]) { groups[cc] = []; order.push(cc); }
      groups[cc].push(row);
    });
    order.sort(function (a, b) { return groups[b].length - groups[a].length; });
    rowsBox.textContent = '';
    var shown = 0;
    order.forEach(function (cc) {
      var list = groups[cc];
      var vis = list.filter(function (row) { return matchFilter(row, sel); });
      if (filter !== 'all' && !vis.length) return;
      var group = el('div', 'agroup');
      group.setAttribute('data-cc', cc);
      var head = el('div', 'aghead');
      head.appendChild(el('b', '', cc));
      head.appendChild(el('span', 'mu', list.length + ' 条 · 已知 v4 ' +
        list.filter(function (r) { return r[F.fam] === 4; }).length + ' · 黑洞 ' +
        list.filter(function (r) { return r[F.dead]; }).length + ' · 已选 ' +
        list.filter(function (r) { return sel[r[F.id]]; }).length));
      var pick = el('button', 'chip', '补选本区');
      pick.type = 'button';
      pick.setAttribute('data-pick-cc', cc);
      var unpick = el('button', 'chip', '取消本区');
      unpick.type = 'button';
      unpick.setAttribute('data-unpick-cc', cc);
      head.appendChild(pick);
      head.appendChild(unpick);
      group.appendChild(head);
      vis.forEach(function (row) {
        var node = rowEl(row);
        if (sel[row[F.id]]) node.firstChild.checked = true;
        group.appendChild(node);
        shown++;
      });
      rowsBox.appendChild(group);
    });
    rowsBox.hidden = false;
    document.getElementById('cntAll').textContent = String(rows.length);
    document.getElementById('cntShown').textContent = String(shown);
    document.getElementById('cntSel').textContent = String(Object.keys(selected()).length);
    document.getElementById('cntCc').textContent = String(order.length);
    progress.textContent = '已加载 ' + rows.length + '/' + total + '，可见 ' + shown;
  }

  /** 筛选判定：与组头/统计共用一份口径，避免「计数」和「显示」对不上。 */
  function matchFilter(row, sel) {
    var q = (document.getElementById('q').value || '').trim().toLowerCase();
    if (q && String(row[F.id]).toLowerCase().indexOf(q) < 0 && String(row[F.cc]).toLowerCase().indexOf(q) < 0) return false;
    if (filter === 'sel') return !!sel[row[F.id]];
    if (filter === 'v4') return row[F.fam] === 4;
    if (filter === 'dead') return !!row[F.dead];
    if (filter === 'unprobed') return !row[F.probed];
    if (filter === 'cfok') return row[F.reach] === 1;
    return true;
  }

  /** 分段取回：n 上限 300 由服务端保证，这里固定 200 让单段更轻（弱网也能看到进度）。 */
  function loadAll() {
    var from = 0;
    var chunk = 200;
    rows = [];
    loaded = false;
    loadBtn.disabled = true;
    progress.textContent = '加载中 0/' + total;
    function step() {
      var sep = base.indexOf('?') >= 0 ? '&' : '?';
      var url = base + sep + 'data=1&from=' + from + '&n=' + chunk;
      fetch(url, { credentials: 'same-origin' })
        .then(function (resp) { return resp.json(); })
        .then(function (body) {
          if (!body || !Array.isArray(body.rows)) throw new Error('数据格式不对');
          rows = rows.concat(body.rows);
          from = rows.length;
          progress.textContent = '加载中 ' + from + '/' + (body.total || total);
          if (from < (body.total || total) && body.rows.length) return step();
          loaded = true;
          loadBtn.disabled = false;
          loadBtn.textContent = '重新加载全部 ' + total + ' 条';
          document.getElementById('groupsBox').hidden = true;
          document.getElementById('pager').hidden = true;
          render();
        })
        .catch(function (err) {
          loadBtn.disabled = false;
          progress.textContent = '加载失败：' + (err && err.message ? err.message : err);
        });
    }
    step();
  }

  /** 组级补选：补到「每区节点数」上限，跳过黑洞与已勾选（与预览稿的语义一致）。 */
  function pickGroup(cc) {
    var cap = Number(document.getElementById('topN').value) || 3;
    var sel = selected();
    var have = rows.filter(function (r) { return (r[F.cc] || '未知地区') === cc && sel[r[F.id]]; }).length;
    var room = Math.max(0, cap - have);
    if (!room) return;
    rows.forEach(function (row) {
      if (room <= 0 || (row[F.cc] || '未知地区') !== cc || row[F.dead] || sel[row[F.id]]) return;
      var ck = rowsBox.querySelector('.arow[data-id="' + cssEscape(row[F.id]) + '"] input');
      if (ck) ck.checked = true;
      sel[row[F.id]] = true;
      room--;
    });
    render();
    dirty();
  }

  /** 取消本区：只动这一组的勾选，不碰其它地区。 */
  function unpickGroup(cc) {
    rows.forEach(function (row) {
      if ((row[F.cc] || '未知地区') !== cc) return;
      var ck = rowsBox.querySelector('.arow[data-id="' + cssEscape(row[F.id]) + '"] input');
      if (ck) ck.checked = false;
    });
    render();
    dirty();
  }

  /** 通知「有未保存更改」：复用原脚本的 change 监听，避免两套脏标记。 */
  function dirty() {
    form.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /** 批量探测：一次最多 12 条（服务端也截 12），逐块上报并显示返回文本。 */
  function probeSelected() {
    var ids = Object.keys(selected());
    if (!ids.length) { document.getElementById('result').textContent = '先勾选节点'; return; }
    var site = (document.getElementById('checkSite').value || document.getElementById('targetHost').value || '').trim();
    if (!site) { document.getElementById('result').textContent = '先填「节点连通测试」的站点'; return; }
    var out = document.getElementById('result');
    out.textContent = '探测中 0/' + ids.length;
    var done = 0;
    function step() {
      var chunk = ids.slice(done, done + 12);
      if (!chunk.length) return;
      var body = new FormData();
      body.append('op', 'probe');
      body.append('site', site);
      body.append('nodes', chunk.join(','));
      fetch(base, { method: 'POST', body: body, credentials: 'same-origin' })
        .then(function (resp) { return resp.text(); })
        .then(function (text) {
          done += chunk.length;
          out.textContent = '探测中 ' + done + '/' + ids.length + '\n' + text;
          if (done < ids.length) step();
          else out.textContent = '探测完成 ' + done + ' 条\n' + text;
        })
        .catch(function (err) { out.textContent = '探测失败：' + (err && err.message ? err.message : err); });
    }
    step();
  }

  /** 单条探测：结果写回该行下面，不打断页面其它部分。 */
  function probeOne(id) {
    var site = (document.getElementById('checkSite').value || document.getElementById('targetHost').value || '').trim();
    if (!site) { document.getElementById('result').textContent = '先填「节点连通测试」的站点'; return; }
    var body = new FormData();
    body.append('op', 'nodecheck:' + id);
    body.append('checkSite', site);
    fetch(base, { method: 'POST', body: body, credentials: 'same-origin' })
      .then(function (resp) { return resp.text(); })
      .then(function (text) {
        var row = rowsBox.querySelector('.arow[data-id="' + cssEscape(id) + '"]');
        if (!row) return;
        var old = row.querySelector('.res');
        if (old) old.remove();
        var res = el('div', 'res', text);
        row.appendChild(res);
      })
      .catch(function (err) { document.getElementById('result').textContent = '探测失败：' + (err && err.message ? err.message : err); });
  }

  /** CSS 选择器里要转义的值（IPv6 里的冒号在属性选择器里没问题，引号才要）。 */
  function cssEscape(value) {
    return String(value).replace(/["\\]/g, '\\$&');
  }

  loadBtn.addEventListener('click', loadAll);
  document.getElementById('q').addEventListener('input', function () { if (loaded) render(); });
  panel.addEventListener('click', function (event) {
    var target = event.target;
    if (!target || target.tagName !== 'BUTTON') return;
    var f = target.getAttribute('data-all-filter');
    if (f) {
      filter = f;
      panel.querySelectorAll('[data-all-filter]').forEach(function (chip) { chip.classList.toggle('on', chip === target); });
      render();
      return;
    }
    var act = target.getAttribute('data-all-act');
    if (act === 'probe-sel') return probeSelected();
    var cc = target.getAttribute('data-pick-cc');
    if (cc) return pickGroup(cc);
    cc = target.getAttribute('data-unpick-cc');
    if (cc) return unpickGroup(cc);
    var probe = target.getAttribute('data-probe');
    if (probe) return probeOne(probe);
  });
  rowsBox.addEventListener('change', function () { render(); dirty(); });
})();
