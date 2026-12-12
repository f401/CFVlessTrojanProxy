const countries = [
  ['US', '美国'],
  ['JP', '日本'],
  ['DE', '德国'],
  ['SG', '新加坡'],
  ['GB', '英国'],
  ['CA', '加拿大'],
  ['NL', '荷兰'],
  ['FR', '法国'],
  ['AU', '澳大利亚'],
  ['KR', '韩国'],
  ['BR', '巴西'],
  ['IN', '印度'],
  ['HK', '香港'],
  ['TW', '台湾'],
  ['MO', '澳门'],
  ['CN', '中国'],
  ['RU', '俄罗斯'],
  ['UA', '乌克兰'],
  ['PL', '波兰'],
  ['CZ', '捷克'],
  ['SK', '斯洛伐克'],
  ['HU', '匈牙利'],
  ['RO', '罗马尼亚'],
  ['BG', '保加利亚'],
  ['GR', '希腊'],
  ['TR', '土耳其'],
  ['IT', '意大利'],
  ['ES', '西班牙'],
  ['PT', '葡萄牙'],
  ['CH', '瑞士'],
  ['AT', '奥地利'],
  ['BE', '比利时'],
  ['LU', '卢森堡'],
  ['IE', '爱尔兰'],
  ['DK', '丹麦'],
  ['SE', '瑞典'],
  ['NO', '挪威'],
  ['FI', '芬兰'],
  ['IS', '冰岛'],
  ['EE', '爱沙尼亚'],
  ['LV', '拉脱维亚'],
  ['LT', '立陶宛'],
  ['BY', '白俄罗斯'],
  ['MD', '摩尔多瓦'],
  ['RS', '塞尔维亚'],
  ['HR', '克罗地亚'],
  ['SI', '斯洛文尼亚'],
  ['BA', '波黑'],
  ['MK', '北马其顿'],
  ['AL', '阿尔巴尼亚'],
  ['MT', '马耳他'],
  ['CY', '塞浦路斯'],
  ['IL', '以色列'],
  ['AE', '阿联酋'],
  ['SA', '沙特'],
  ['QA', '卡塔尔'],
  ['KW', '科威特'],
  ['BH', '巴林'],
  ['OM', '阿曼'],
  ['JO', '约旦'],
  ['LB', '黎巴嫩'],
  ['IQ', '伊拉克'],
  ['IR', '伊朗'],
  ['PK', '巴基斯坦'],
  ['BD', '孟加拉'],
  ['LK', '斯里兰卡'],
  ['NP', '尼泊尔'],
  ['TH', '泰国'],
  ['VN', '越南'],
  ['MY', '马来西亚'],
  ['ID', '印尼'],
  ['PH', '菲律宾'],
  ['KH', '柬埔寨'],
  ['MM', '缅甸'],
  ['MN', '蒙古'],
  ['KZ', '哈萨克斯坦'],
  ['UZ', '乌兹别克'],
  ['ZA', '南非'],
  ['EG', '埃及'],
  ['NG', '尼日利亚'],
  ['KE', '肯尼亚'],
  ['MA', '摩洛哥'],
  ['TN', '突尼斯'],
  ['DZ', '阿尔及利亚'],
  ['GH', '加纳'],
  ['ET', '埃塞俄比亚'],
  ['MX', '墨西哥'],
  ['AR', '阿根廷'],
  ['CL', '智利'],
  ['CO', '哥伦比亚'],
  ['PE', '秘鲁'],
  ['VE', '委内瑞拉'],
  ['EC', '厄瓜多尔'],
  ['UY', '乌拉圭'],
  ['NZ', '新西兰'],
  ['FJ', '斐济'],
  ['GU', '关岛'],
  ['PR', '波多黎各'],
];
const KIND_TEXT = { residential: '住宅', mobile: '移动', business: '企业', hosting: '机房' };

// 页面口令：配了 pageKey 的部署上，任何不带 ?k= 的请求都会被 403（表单 action 已由服务端带 k，
// 但客户端自己发的 fetch/POST 过去只拿 location.pathname，于是整页「加载失败 + 空表」）
const api = (query) => {
  const current = new URL(location.href);
  const endpoint = new URL(location.pathname, current.origin);
  for (const key of ['k', 'site']) {
    const value = current.searchParams.get(key);
    if (value !== null) endpoint.searchParams.set(key, value);
  }
  const extra = new URLSearchParams(String(query || '').replace(/^\?/, ''));
  extra.forEach((value, key) => endpoint.searchParams.set(key, value));
  return endpoint.pathname + (endpoint.search ? endpoint.search : '');
};
// 行对象上的族值：只有 4/6 才算有结论，0 与 undefined 都当未知
function famNumOf(r) {
  const f = Number(r && r.family);
  return f === 4 || f === 6 ? f : 0;
}

/** 初始目录和两种刷新入口共用显示词典，避免同一行切换语言。 */
function qualityName(level) {
  if (level === 'good') return '良好';
  if (level === 'normal') return '一般';
  return level === 'bad' || level === 'risky' ? '风险' : '未测';
}
function kindName(kind) {
  return KIND_TEXT[kind] || (kind && kind !== 'unknown' ? kind : '未知');
}
function createRegionRow(pins, testIds) {
  const countriesByCode = new Map(countries);
  const F = {
    id: 0,
    cc: 1,
    fam: 2,
    level: 3,
    kind: 4,
    probed: 5,
    dead: 6,
    deadCount: 7,
    deadAt: 8,
    rtt: 9,
    reach: 10,
    blk: 11,
    proxy: 12,
    vpn: 13,
    alive: 14,
  };

  function rowOf(a) {
    const kindRaw = String(a[F.kind] || '');
    const lvl = String(a[F.level] || '');
    const fam = Number(a[F.fam] || 0);
    const reachRaw = Number(a[F.reach]);
    const rtt = Number(a[F.rtt]);
    const id = String(a[F.id] || '');
    return {
      id,
      cc: String(a[F.cc] || ''),
      country: countriesByCode.get(String(a[F.cc] || '')) || String(a[F.cc] || '') || '未知地区',
      bucket: (id.split(':')[0].split('.').slice(0, 2).join('.') || 'unknown') + '.x',
      family: fam,
      kind: kindName(kindRaw),
      quality: qualityName(lvl),
      proxy: Number(a[F.proxy] || 0) === 1,
      vpn: Number(a[F.vpn] || 0) === 1,
      // 服务端把结论压成一个数：1 = 可用、-1 = 不通、0 = 未测（见 region-panel.ts 的 dataView 注释）
      reach: reachRaw === 1 ? '可访问' : reachRaw === -1 ? '不通' : '未测',
      // 可达结论优先，后到的地址族不能把已测不通改成不转发。
      other: reachRaw === -1 ? '不通' : reachRaw === 1 || fam === 4 || fam === 6 ? '不转发' : '未测',
      // 延迟列：没有样本必须是 null（渲染判 null 才画「—」），0 与 undefined 都不行
      ms: rtt > 0 ? rtt : null,
      hole: Number(a[F.dead] || 0) === 1,
      fail: Number(a[F.deadCount] || 0),
      judged: Number(a[F.deadAt] || 0) > 0 ? new Date(Number(a[F.deadAt])).toLocaleString() : '',
      get saved() {
        return pins().has(id);
      },
      get test() {
        return testIds.has(id);
      },
    };
  }

  return rowOf;
}
function regionItems(items, esc) {
  return items
    .map((row) => {
      const id = esc(row.id);
      const family = row.family === 4 ? 'IPv4' : row.family === 6 ? 'IPv6' : esc(row.famNote || '未知');
      const reachClass =
        row.reach === '可访问'
          ? 'ok'
          : row.reach === '被拒 403' || row.reach === '不通'
            ? 'bad'
            : row.reach === '超时'
              ? 'timeout'
              : 'neutral';
      const otherClass =
        row.other === '可访问' ? 'ok' : row.other === '不转发' || row.other === '不通' ? 'bad' : 'neutral';
      const tags =
        (row.proxy ? '<i class="tag">代理</i>' : '') +
        (row.vpn ? '<i class="tag">VPN</i>' : '') +
        (row.hole ? '<i class="tag hole">黑洞</i>' : '');
      const holeNote = row.hole
        ? '<div class="hole">连续失败 ' + esc(row.fail) + ' 次 · ' + esc(row.judged) + '</div>'
        : '';
      return (
        '<div class="row" data-id="' +
        id +
        '"><div><div class="hostline"><span class="host" title="' +
        id +
        '">' +
        id +
        '</span><span class="tags">' +
        tags +
        '</span></div>' +
        holeNote +
        '</div><div data-label="出口族" class="family">' +
        family +
        '</div><div data-label="网络" class="kind">' +
        esc(row.kind) +
        '</div><div data-label="质量" class="quality ' +
        (row.quality === '未测' ? 'unknown' : row.quality === '风险' ? 'risk' : row.quality === '良好' ? 'good' : 'normal') +
        '">' +
        esc(row.quality) +
        '</div><div data-label="CF 可达" class="fact ' +
        reachClass +
        '"><i class="dot"></i>' +
        esc(row.reach) +
        '</div><div data-label="非 CF" class="fact ' +
        otherClass +
        '"><i class="dot"></i>' +
        esc(row.other) +
        '</div><div data-label="延迟" class="latency">' +
        (row.ms === null ? '—' : esc(row.ms) + ' ms') +
        '</div><label class="checkcell" title="固定"><input aria-label="固定节点 ' +
        id +
        '" type="checkbox" data-role="saved" ' +
        (row.saved ? 'checked' : '') +
        '></label><label class="checkcell" title="勾选探测"><input aria-label="探测节点 ' +
        id +
        '" type="checkbox" data-role="test" ' +
        (row.test ? 'checked' : '') +
        '></label><button type="button" class="probe" data-probe="' +
        id +
        '" ' +
        (row.hole ? 'disabled title="黑洞节点不参与探测"' : '') +
        '>探测</button></div>'
      );
    })
    .join('');
}
