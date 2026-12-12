/** 地区页只在完整加载目录后允许提交。筛选和当前页始终不参与配置计算。 */
(() => {
  'use strict';
  // 浏览器里的显示数据最多保留 30 分钟。
  const DRAFT_TTL = 1800000;
  const MAX_PINNED = 24;
  /** 空国家码的内部键：不能写空串，否则与「全部地区」的 data-cc 冲突 */
  const UNKNOWN = '__unknown';
  let rows = [];
  let pinnedIds = new Set();
  const testIds = new Set();
  /** 探测结果的浏览器副本：probe 只写当前 isolate 内存表，刷新落到别的 isolate 就丢，这里留 30 分钟 */
  let cacheKey = '';
  const countriesByCode = new Map(countries);
  let filter = 'all';
  // 地区多选：空集合 = 全部地区；点 chip 切换成员，点「全部地区」清空
  const regionSel = new Set();
  const regionPrefs = new Set();
  let currentPage = 1,
    loadedTotal = 0,
    loading = false,
    dataLoaded = false,
    dirty = false;
  let selectionDirty = false,
    regionDraft = false,
    targetDraft = false,
    topNDraft = false;
  const PAGE_SIZE = 40;
  const $ = (s) => document.querySelector(s),
    esc = (s) =>
      String(s).replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
      );
  const shown = () => {
    const q = $('#q').value.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!regionSel.size || regionSel.has(r.cc || UNKNOWN)) &&
        (!q ||
          r.id.toLowerCase().includes(q) ||
          r.cc.toLowerCase().includes(q) ||
          r.country.toLowerCase().includes(q)) &&
        matches(r),
    );
  };
  function matches(r) {
    return (
      filter === 'all' ||
      (filter === 'v4' && r.family === 4) ||
      (filter === 'cfok' && r.reach === '可访问') ||
      (filter === 'otherUnknown' && r.other === '未测') ||
      (filter === 'otherDead' && r.other === '不通') ||
      (filter === 'hole' && r.hole) ||
      (filter === 'unprobed' && r.quality === '未测') ||
      (filter === 'saved' && r.saved)
    );
  }
  function counts(list) {
    const probed = list.filter((r) => r.quality !== '未测').length;
    return `${list.length} 节点　·　v4 ${list.filter((r) => r.family === 4).length}　·　已探测 ${probed}　·　黑洞 ${list.filter((r) => r.hole).length}　·　已固定 ${list.filter((r) => r.saved).length}`;
  }
  function render() {
    const list = shown();
    const host = $('#rows');
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    currentPage = Math.min(currentPage, pages);
    const start = (currentPage - 1) * PAGE_SIZE;
    const visible = list.slice(start, start + PAGE_SIZE);
    const groups = new Map();
    for (const row of visible) {
      const key = row.cc || UNKNOWN;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    if (!visible.length) {
      host.innerHTML = '<div class="empty">没有符合条件的节点</div>';
      $('#resultText').textContent = rows.length ? '当前筛选没有结果' : '暂无节点数据';
    } else {
      host.innerHTML = [...groups]
        .map(([cc, items]) => {
          const country = items[0].country;
          const itemHtml = regionItems(items, esc);
          const code = esc(cc);
          const actions =
            '<div class="gactions"><button type="button" data-pick="' +
            code +
            '">按上限补选</button><button type="button" data-cancel="' +
            code +
            '">清除此区</button></div>';
          return (
            '<section class="group" data-group="' +
            code +
            '"><div class="ghead"><span class="flag">' +
            (cc === UNKNOWN ? '—' : code) +
            '</span><span class="gtitle">' +
            (cc === UNKNOWN ? '未定位' : esc(country) + ' · ' + code) +
            '</span><span class="agg">' +
            counts(items) +
            '</span>' +
            actions +
            '</div>' +
            itemHtml +
            '</section>'
          );
        })
        .join('');
      resultSummary(visible.length);
    }
    $('#visibleText').textContent =
      list.length +
      ' 个匹配 · ' +
      (list.length ? start + 1 : 0) +
      '–' +
      Math.min(start + PAGE_SIZE, list.length) +
      ' / ' +
      list.length;
    $('#pageText').textContent = '第 ' + currentPage + ' / ' + pages + ' 页';
    $('#prevPage').disabled = currentPage <= 1;
    $('#nextPage').disabled = currentPage >= pages;
  }
  function resultSummary(size) {
    if (size)
      $('#resultText').textContent =
        '显示 ' + size + ' 个节点 · 固定 ' + pinnedIds.size + ' · 探测 ' + testIds.size;
  }
  function refreshCounts() {
    resultSummary(document.querySelectorAll('#rows .row').length);
    const saved = pinnedIds.size;
    const missing = saved - rows.filter((row) => row.saved).length;
    $('#missingCount').textContent = missing ? '含 ' + missing + ' 个暂不在目录的固定项' : '';
    const tests = testIds.size;
    $('#sSaved').textContent = saved;
    $('#sTest').textContent = tests;
    $('#sRegions').textContent = regionPrefs.size;
    $('#saveCount').textContent = saved;
    $('#testCount').textContent = tests;
    $('#sTotal').textContent = loadedTotal.toLocaleString();
  }
  function markDirty() {
    dirty = true;
    const state = $('#saveState');
    state.dataset.state = 'dirty';
    state.textContent = '有未保存的配置变更';
  }
  function update() {
    refreshCounts();
    render();
  }
  function toast(s) {
    const el = $('#toast');
    el.textContent = s;
    el.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => el.classList.remove('show'), 3500);
  }
  /** 把浏览器留住的探测结果合并回行（只补「服务端这条 isolate 不知道」的事实列）。 */
  function applyProbeCache() {
    try {
      const cache = JSON.parse(localStorage.getItem(cacheKey) || '{}');
      const now = Date.now();
      for (const r of rows) {
        const e = cache[r.id];
        if (!e || !Number.isFinite(e.at) || now < e.at || now - e.at > DRAFT_TTL) continue;
        if (r.quality === '未测' && e.quality) r.quality = e.quality;
        if (!r.family && famNumOf(e)) r.family = e.family;
        if (r.ms === null && typeof e.ms === 'number' && r.reach !== '不通') r.ms = e.ms;
        if (r.reach === '未测' && e.reach) r.reach = e.reach;
        if (r.other === '未测' && e.other) r.other = e.other;
      }
    } catch (e) {
      /* 本地缓存坏掉不影响页面 */
    }
  }
  /** 只更新收到新结果的行，避免给整份旧缓存续期。 */
  function saveProbeCache(row) {
    try {
      const previous = JSON.parse(localStorage.getItem(cacheKey) || '{}');
      const now = Date.now();
      const recent = Object.entries(previous).filter(([id, value]) =>
        id !== row.id && value?.at <= now && now - value.at <= DRAFT_TTL);
      const cache = Object.fromEntries(recent.slice(-1599));
      const { quality, family, ms, reach, other } = row;
      cache[row.id] = { quality, family, ms, reach, other, at: now };
      localStorage.setItem(cacheKey, JSON.stringify(cache));
    } catch (e) {
      /* 配额满/隐私模式：只能少一份副本 */
    }
  }
  function redrawCountries() {
    const countsBy = new Map();
    for (const row of rows) countsBy.set(row.cc, (countsBy.get(row.cc) || 0) + 1);
    const unknownCount = countsBy.get('');
    // 只把「当前结果里真有节点」的国家放进框：没有节点的国家点进去必然是空表，等于给用户挖坑
    const visible = [...countsBy.keys()]
      .filter(Boolean)
      .sort()
      .map((cc) => [esc(cc), esc(countriesByCode.get(cc) || cc)]);
    // 空国家码（实测占绝大多数）单独一格，否则整批节点挤进一个假分组
    if (unknownCount) {
      countsBy.set(UNKNOWN, unknownCount);
      visible.push([UNKNOWN, '未知地区']);
    }
    $('#ccbar').innerHTML =
      `<button class="country ${!regionSel.size ? 'active' : ''}" data-cc="">全部地区</button>` +
      visible
        .map(
          ([cc, name]) =>
            `<button class="country ${regionSel.has(cc) ? 'active' : ''}" data-cc="${cc}">${name} ${countsBy.get(cc)}</button>`,
        )
        .join('');
  }
  // 紧凑行 → 工作台行：与 ?data=1 的数组顺序一一对应（改顺序必须同步 region-panel.ts 的 dataView）
  const rowOf = createRegionRow(() => pinnedIds, testIds);
  async function loadAll() {
    if (loading) return;
    loading = true;
    $('#refresh').disabled = true;
    $('#save').disabled = true;
    $('#loadState').textContent = '正在载入节点…';
    $('#jsonBtn').disabled = true;
    try {
      const incoming = await readRegionCatalog(async (from) => {
        const resp = await fetch(api('?data=1&n=200&from=' + from), { credentials: 'same-origin' });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return resp.json();
      }, rowOf);
      // 提交时才看编辑标志，保留两次请求之间用户做出的改动。固定项可暂时不在目录中。
      const { cfg } = incoming;
      // 缓存按已加载目录的实际站点隔离，不能用 URL 中缺省的 site，也不能跟随未保存的草稿。
      cacheKey = 'regionsProbeCache:' + location.pathname + ':' + cfg.targetHost;
      if (!selectionDirty) pinnedIds = new Set(cfg.pinned.slice(0, MAX_PINNED));
      if (!regionDraft) {
        regionPrefs.clear();
        for (const code of cfg.regions) regionPrefs.add(code.toUpperCase());
      }
      if (!targetDraft) $('#targetHost').value = cfg.targetHost;
      if (!topNDraft) $('#topN').value = String(Math.max(1, Math.min(8, cfg.topN)));
      rows = incoming.rows;
      const liveIds = new Set(rows.map((row) => row.id));
      for (const id of testIds) if (!liveIds.has(id)) testIds.delete(id);
      loadedTotal = incoming.total;
      dataLoaded = true;
      renderRegionPreferences();
      applyProbeCache();
      currentPage = 1;
      update();
      redrawCountries();
      $('#saveState').dataset.state = dirty ? 'dirty' : 'clean';
      $('#saveState').textContent = dirty ? '有未保存的配置变更' : '配置已同步';
      $('#loadState').textContent = '';
    } catch (e) {
      $('#loadState').textContent = dataLoaded
        ? '刷新失败，保留上次数据。请重新载入。'
        : '载入失败，请重新载入。';
      if (!dataLoaded) {
        $('#saveState').textContent = '配置尚未载入';
        $('#regionPrefs').textContent = '暂时无法显示地区配置';
      }
      toast('加载失败，请检查网络后重试（' + (e && e.message ? e.message : e) + '）');
    } finally {
      loading = false;
      $('#refresh').disabled = false;
      $('#save').disabled = $('#jsonBtn').disabled = !dataLoaded;
    }
  }
  // 配置预览与表单提交共用同一份投影，空 nodes 也必须显式送达。
  function config() {
    return {
      regions: [...regionPrefs],
      pinnedNodes: [...pinnedIds],
      targetHost: $('#targetHost').value.trim(),
      regionTopN: Math.max(1, Math.min(8, Math.trunc(Number($('#topN').value) || 3))),
    };
  }
  $('#saveForm').addEventListener('submit', (event) => {
    if (!dataLoaded || loading) {
      event.preventDefault();
      toast('节点尚未加载完成，暂不能保存');
      return;
    }
    const draft = config();
    $('#topN').value = String(draft.regionTopN);
    $('#targetHost').value = draft.targetHost;
    $('#nodesField').value = draft.pinnedNodes.join(',');
    $('#regionsField').value = draft.regions.join(',');
  });
  const { runProbe, postProbe, checkSiteNow } = regionActions({
    isCurrent: (row) => rows.includes(row),
    $,
    api,
    render,
    update,
    saveProbeCache,
    toast,
    famNumOf,
  });
  // 勾选只写入对应集合，行的只读属性会在翻页后按 ID 恢复。
  $('#rows').addEventListener('change', (e) => {
    const box = e.target.closest('input[data-role]');
    if (!box) return;
    const rowEl = box.closest('.row');
    const id = rowEl && rowEl.getAttribute('data-id');
    const row = id ? rows.find((r) => r.id === id) : null;
    if (!row) return;
    const role = box.dataset.role;
    const chosen = role === 'saved' ? pinnedIds : testIds;
    if (role === 'saved' && box.checked && chosen.size >= MAX_PINNED) {
      box.checked = false;
      toast('固定节点最多 ' + MAX_PINNED + ' 个');
      return;
    }
    if (box.checked) chosen.add(id);
    else chosen.delete(id);
    if (role === 'saved') {
      selectionDirty = true;
      markDirty();
    }
    refreshCounts();
    // 通常只更新当前组的摘要，保留复选框焦点。取消「已固定」行时才重排列表。
    if (filter === 'saved' && !row.saved) {
      const selector = '#rows [data-role=saved]';
      const index = [...document.querySelectorAll(selector)].indexOf(box);
      render();
      const next = document.querySelectorAll(selector);
      (next[Math.min(index, next.length - 1)] || $('[data-f=saved]')).focus();
    } else {
      const group = rowEl.closest('.group');
      const ids = new Set([...group.querySelectorAll('.row')].map((el) => el.dataset.id));
      group.querySelector('.agg').textContent = counts(rows.filter((item) => ids.has(item.id)));
    }
  });
  $('#rows').addEventListener('click', (e) => {
    const p = e.target.closest('[data-probe]');
    if (!p) return;
    const r = rows.find((x) => x.id === p.dataset.probe);
    if (r) runProbe([r]);
  });
  $('#refresh').onclick = () => loadAll();
  /** 补选本区：补到「每区上限」，跳过黑洞与已选（重复点击幂等）。 */
  function pickGroup(cc) {
    const cap = config().regionTopN;
    const group = rows.filter((r) => (r.cc || UNKNOWN) === cc);
    const have = group.filter((r) => r.saved).length;
    let room = Math.min(MAX_PINNED - pinnedIds.size, Math.max(0, cap - have));
    const previous = pinnedIds.size;
    for (const r of group) {
      if (!room) break;
      if (!r.hole && !r.saved) {
        pinnedIds.add(r.id);
        room--;
      }
    }
    if (previous !== pinnedIds.size) {
      selectionDirty = true;
      markDirty();
      update();
    } else toast('已达上限或没有可补选的节点');
  }
  function clearSelection(role, items) {
    const chosen = role === 'saved' ? pinnedIds : testIds;
    const previous = chosen.size;
    if (items) for (const item of items) chosen.delete(item.id);
    else chosen.clear();
    if (previous === chosen.size) {
      toast('当前范围内没有可取消的勾选');
      return;
    }
    if (role === 'saved') {
      selectionDirty = true;
      markDirty();
    }
    update();
  }
  function cancelGroup(cc) {
    clearSelection(
      'saved',
      rows.filter((r) => (r.cc || UNKNOWN) === cc),
    );
  }
  document.addEventListener('click', (e) => {
    // 地区多选：点 chip 切换成员；「全部地区」清空。7.519 换新界面时漏了这个处理器
    const chip = e.target.closest('[data-cc]');
    if (chip) {
      const cc = chip.dataset.cc || '';
      currentPage = 1;
      if (!cc) regionSel.clear();
      else if (regionSel.has(cc)) regionSel.delete(cc);
      else regionSel.add(cc);
      redrawCountries();
      render();
      return;
    }
    const g = e.target.closest('[data-pick],[data-cancel]');
    if (g) {
      if (g.dataset.pick) pickGroup(g.dataset.pick);
      else cancelGroup(g.dataset.cancel);
      return;
    }
    // 分段筛选：模板里的 chip 只有 data-f，7.520 之前没人接这个点击 ⇒ 筛选一度是装饰品
    const f = e.target.closest('[data-f]');
    if (f) {
      filter = f.dataset.f || 'all';
      currentPage = 1;
      for (const el of document.querySelectorAll('[data-f]')) el.classList.toggle('active', el === f);
      render();
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const site = ($('#probeSite') && $('#probeSite').value.trim()) || $('#targetHost').value.trim();
    if (b.dataset.act === 'site-probe') {
      const picked = rows.filter((r) => r.saved && !r.hole).slice(0, 12);
      const nodes = (picked.length ? picked : rows.filter((r) => !r.hole).slice(0, 12))
        .map((r) => r.id)
        .join(',');
      postProbe({ site, nodes });
    } else if (b.dataset.act === 'check-site') {
      // 先认「连通性检查」自己的框，再退回「指定网站探测」：两个框语义不同，不能互相顶替
      checkSiteNow(($('#checkSite') && $('#checkSite').value.trim()) || site);
    }
  });
  $('#jsonBtn').onclick = () => {
    $('#jsonContent').textContent = JSON.stringify(
      { total: loadedTotal, nodes: rows, config: config() },
      null,
      2,
    );
    $('#jsonDialog').showModal();
  };
  $('#closeJson').addEventListener('click', () => $('#jsonDialog').close());
  $('#q').addEventListener('input', () => {
    currentPage = 1;
    render();
  });
  $('#prevPage').addEventListener('click', () => {
    if (currentPage > 1) {
      currentPage -= 1;
      render();
    }
  });
  $('#nextPage').addEventListener('click', () => {
    currentPage += 1;
    render();
  });
  $('#reset').addEventListener('click', () => {
    $('#q').value = '';
    regionSel.clear();
    filter = 'all';
    currentPage = 1;
    document
      .querySelectorAll('[data-f]')
      .forEach((button) => button.classList.toggle('active', button.dataset.f === 'all'));
    redrawCountries();
    render();
  });
  $('#targetHost').addEventListener('input', () => {
    targetDraft = true;
    markDirty();
  });
  $('#topN').addEventListener('input', () => {
    topNDraft = true;
    markDirty();
  });
  $('#regionPrefs').addEventListener('change', (event) => {
    const box = event.target.closest('input[name=regions]');
    if (!box) return;
    if (box.checked && regionPrefs.size >= 32) {
      box.checked = false;
      toast('最多选择 32 个地区');
      return;
    }
    if (box.checked) regionPrefs.add(box.value);
    else regionPrefs.delete(box.value);
    regionDraft = true;
    markDirty();
    refreshCounts();
  });
  function renderRegionPreferences() {
    const codes = new Set(regionPrefs);
    for (const row of rows) if (/^[A-Z0-9]{2,8}$/.test(row.cc)) codes.add(row.cc);
    const options = [...codes]
      .sort((a, b) => a.localeCompare(b))
      .map((code) => {
        const label = countriesByCode.get(code) || '未命名地区';
        const count = rows.filter((row) => row.cc === code).length;
        return (
          '<label class="preference-option"><input type="checkbox" name="regions" value="' +
          esc(code) +
          '" ' +
          (regionPrefs.has(code) ? 'checked' : '') +
          '><span>' +
          esc(label) +
          ' <small>' +
          esc(code) +
          ' · ' +
          count +
          '</small></span></label>'
        );
      });
    $('#regionPrefs').innerHTML = options.length
      ? options.join('')
      : '<span class="muted">没有可配置的地区</span>';
  }
  /** 批量动作：探测已勾选的“测试节点”，以及五类清空（7.541 之前这六个按钮一个都没绑定）。 */
  function wireBulk() {
    const on = (id, fn) => {
      const el = $('#' + id);
      if (el) el.addEventListener('click', fn);
    };
    // 探测只认“测试节点”勾选：批量入口过去只能对当前结果集跑，勾了也不生效
    on('probeTest', () => {
      const picked = rows.filter((r) => r.test);
      if (!picked.length) {
        toast('先勾选“测试节点”再点探测');
        return;
      }
      runProbe(picked);
    });
    // 当前结果涵盖全部匹配页。只有「清空固定项」会移除暂不在目录的固定项。
    on('clearCurrent', () => clearSelection('saved', shown()));
    on('clearRegion', () =>
      clearSelection(
        'saved',
        rows.filter((r) => regionSel.has(r.cc || UNKNOWN)),
      ),
    );
    on('clearSaved', () => clearSelection('saved'));
    on('clearCurrentTest', () => clearSelection('test', shown()));
    on('clearTest', () => clearSelection('test'));
  }
  // 原生折叠菜单保留键盘操作。执行命令或点击外部时收起，Esc 返回触发控件。
  const menu = $('.clear-menu');
  document.addEventListener('click', (event) => {
    if (menu.open && !event.target.closest('.clear-menu summary')) menu.open = false;
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
  wireBulk();
  loadAll();
})();
