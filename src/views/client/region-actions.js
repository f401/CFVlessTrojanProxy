/** 既有行操作独立管理进行中状态，页面只绑定事件和显示结果。 */
function regionActions({ $, api, render, update, saveProbeCache, toast, famNumOf, isCurrent }) {
  /* 后台现探的补写：每 2 秒问一次 op=fam，最多 3 次；仍无结论就标「未知（探测超时）」 */
  function pollFam(r, tries = 3) {
    if (!isCurrent(r) || famNumOf(r)) return;
    if (tries <= 0) {
      r.famNote = '未知（探测超时）';
      render();
      return;
    }
    setTimeout(async () => {
      try {
        const body = new URLSearchParams({ op: 'fam', key: r.id });
        const resp = await fetch(api(''), {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body,
        });
        const data = await resp.json();
        if (!isCurrent(r) || famNumOf(r)) return;
        const fam = Number(data.fam || 0);
        if (fam === 4 || fam === 6) {
          r.family = fam;
          if (r.other === '未测') r.other = '不转发';
          delete r.famNote;
          render();
          saveProbeCache(r);
          return;
        }
      } catch (e) {
        /* 后台探测还没写完，下一轮再问 */
      }
      pollFam(r, tries - 1);
    }, 2000);
  }
  // 单条和批量共用请求及结果投影，失败的 HTTP、冷却文本和无效数据都不能算成功。
  async function refreshRow(row) {
    const body = new URLSearchParams({ op: 'requality', key: row.id, json: '1' });
    const resp = await fetch(api(''), { method: 'POST', credentials: 'same-origin', body });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const text = await resp.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(text.startsWith('该节点') ? text : '没有收到节点数据');
    }
    if (!data?.ok || data.key !== row.id) throw new Error('节点数据不匹配');
    if (!isCurrent(row)) throw new Error('目录已更新，请重试');
    if (data.level) row.quality = qualityName(data.level);
    if (data.kind) row.kind = kindName(data.kind);
    if (typeof data.reachable === 'boolean') row.reach = data.reachable ? '可访问' : '不通';
    if (data.other) row.other = data.other;
    if (typeof data.proxy === 'boolean') row.proxy = data.proxy;
    if (typeof data.vpn === 'boolean') row.vpn = data.vpn;
    if (Number(data.reachMs) > 0) row.ms = Number(data.reachMs);
    else if (data.reachable === false) row.ms = null;
    const family = Number(data.family || data.fam || 0);
    if (family === 4 || family === 6) {
      row.family = family;
      delete row.famNote;
    } else if (!famNumOf(row) && data.famProbe === 'pending') pollFam(row);
    else if (!famNumOf(row) && data.famProbe === 'fail') row.famNote = '未知（探测超时）';
    saveProbeCache(row);
    update();
  }

  let running = false;
  async function runProbe(targets) {
    if (running) return toast('已有探测任务进行中');
    const list = targets.filter((row) => !row.hole);
    if (!list.length) return toast('没有可探测的非黑洞节点');
    const progress = $('#probeProgress');
    let completed = 0;
    running = true;
    progress.textContent = '探测中 0 / ' + list.length;
    try {
      for (const row of list) {
        await refreshRow(row);
        completed++;
        progress.textContent = '已探测 ' + completed + ' / ' + list.length;
      }
      toast(list.length === 1 ? '已探测 ' + list[0].id + '：' + list[0].quality : '探测完成：' + completed + ' 个');
    } catch (error) {
      progress.textContent = '已中止 · 完成 ' + completed + ' / ' + list.length;
      toast('第 ' + (completed + 1) + ' 个探测失败：' + error.message);
    } finally {
      running = false;
    }
  }
  // 指定网站和单站检查共用页面口令，分别使用各自的输入。
  async function postProbe(extra) {
    const body = new URLSearchParams(Object.assign({ op: 'probe' }, extra));
    try {
      const resp = await fetch(api(''), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      });
      toast(resp.ok ? '已提交探测' : '探测失败：HTTP ' + resp.status);
      return resp.ok;
    } catch (e) {
      toast('探测失败，请检查网络后重试（' + (e && e.message ? e.message : e) + '）');
      return false;
    }
  }
  /** 「测连通」= 问一次「这个站点现在能不能打开 / 是不是被 ban」，不是批量探测。 */
  async function checkSiteNow(site) {
    if (!site) {
      toast('请先在「指定网站探测」里填站点');
      return;
    }
    const body = new URLSearchParams({ op: 'sitecheck', site });
    try {
      const resp = await fetch(api(''), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      });
      const text = (await resp.text()).trim();
      const first = text.split('\n')[0] || 'HTTP ' + resp.status;
      toast(resp.ok ? first : '检查失败：' + first);
    } catch (e) {
      toast('检查失败，请检查网络后重试（' + (e && e.message ? e.message : e) + '）');
    }
  }

  return { runProbe, postProbe, checkSiteNow };
}
