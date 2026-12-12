import vm from 'node:vm';
import fs from 'node:fs';

/** 在隔离上下文运行生产客户端模块。网络和定时器全部使用测试传入的本地替身。 */
export function regionClient(overrides = {}) {
  const source = ['catalog', 'rows', 'actions']
    .map((name) => fs.readFileSync(`src/views/client/region-${name}.js`, 'utf8'))
    .join('\n');
  return vm.runInNewContext(
    `${source}\n({readRegionCatalog, createRegionRow, regionItems, qualityName, regionActions, api, famNumOf})`,
    {
      URL,
      URLSearchParams,
      location: new URL('https://fixture.test/user/regions?k=MiXeD%20%26&site=example.com&page=7'),
      ...overrides,
    },
  );
}

/** 将表单夹具转换成浏览器实际传入的多值字段。 */
export function fields(values) {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) {
    for (const item of [value].flat()) form.append(key, String(item));
  }
  return form;
}

/** 只填显示所需的最小节点记录。 */
export function fixtureRow(id, cc = 'US', family = 0, quality = 'unknown', reach = 0) {
  return [id, cc, family, quality, 'hosting', 0, 0, 0, 0, -1, reach, 1, 0, 0, 1];
}

/** 行渲染在实际客户端执行，不能从静态 HTML 推断动态按钮是否带对了行键。 */
export function renderedRow(id) {
  const client = regionClient();
  const rowOf = client.createRegionRow(() => new Set(), new Set());
  return client.regionItems([rowOf(fixtureRow(id))], String);
}
