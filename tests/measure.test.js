import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../measure/bundles.js';
import { aggregateLayout, compareReports, scriptExecution, stageResources } from '../measure/metrics.js';

test('真实构建把按需模块登记到内容指纹产物，单包只提供一个入口', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'weave-build-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const split = await build('split', join(folder, 'split'));
  const single = await build('single', join(folder, 'single'));
  const found = split.assets.find(asset => asset.entry);
  const fallback = single.assets[0];
  assert.equal(single.assets.length, 1);
  assert.equal(found.dynamicImports.length, 5);
  assert.equal(fallback.dynamicImports.length, 0);
  assert.ok(found.bytes < fallback.bytes);
  assert.ok(found.brotliBytes < fallback.brotliBytes);
  assert.match(found.path, /^\/chunks\/entrance-[a-f0-9]+\.js$/);
  assert.ok(!found.modules.includes('raster.js'));
  assert.ok(fallback.modules.includes('raster.js'));
  const verified = await readFile(join(folder, 'split', 'manifest.json'), 'utf8');
  assert.deepEqual(JSON.parse(verified), split);
  const html = await readFile(join(folder, 'split', 'index.html'), 'utf8');
  assert.ok(html.includes(found.path));
  for (const asset of split.assets) {
    const content = await readFile(join(folder, 'split', asset.path));
    assert.equal(content.length, asset.bytes);
    assert.ok(asset.brotliBytes > 0);
  }
  await assert.rejects(build('unknown', folder), RangeError);
});

test('Resource Timing 按资源完成时点分账，脚本字节与 API 字节分别累计', () => {
  const item = (path, responseEnd, encodedBodySize, transferSize) => ({
    name: 'http://localhost' + path, responseEnd, encodedBodySize, transferSize,
  });
  const entries = [
    item('/chunks/base-1.js', 10, 100, 400),
    item('/api/catalog', 15, 650, 950),
    item('/station.css', 14, 430, 730),
    item('/chunks/plan-1.js', 41, 125, 425),
    item('/api/draft', 42, 70, 370),
    item('/api/draft?repeat', 50, 30, 0),
  ];
  const first = stageResources(entries, 0, 15);
  const second = stageResources(entries, 15, 50);
  assert.deepEqual(first.script, { bytes: 100, transfer: 400, requests: 1, paths: ['/chunks/base-1.js'] });
  assert.equal(first.api.bytes, 650);
  assert.deepEqual(second.script, { bytes: 125, transfer: 425, requests: 1, paths: ['/chunks/plan-1.js'] });
  assert.deepEqual(second.api, { bytes: 100, transfer: 370, requests: 2, paths: ['/api/draft', '/api/draft'] });
  assert.deepEqual(compareReports({ stages: [first] }, { stages: [second] }), {
    splitInitial: 100, singleInitial: 125, saved: 25, percent: 20,
  });
});

test('覆盖和布局度量按实际观测过滤，不把点击反馈记入布局位移', () => {
  const raw = (path, counts) => ({ url: 'http://local' + path,
    functions: counts.map(count => ({ ranges: [{ count }] })) });
  assert.deepEqual(scriptExecution([raw('/chunks/z.js', [0, 2, 0]), raw('/other.js', [1]),
    raw('/chunks/a.js', [1, 1])], 'http://local'), [
    { path: '/chunks/a.js', functions: 2, entered: 2 },
    { path: '/chunks/z.js', functions: 3, entered: 1 },
  ]);
  const shifts = [
    { value: 0.1, startTime: 0 },
    { value: 0.12, startTime: 900 },
    { value: 0.6, startTime: 950, hadRecentInput: true },
    { value: 0.2, startTime: 2100 },
    { value: 0.03, startTime: 2800 },
  ];
  assert.equal(aggregateLayout(shifts), 0.23);
  assert.equal(aggregateLayout([]), 0);
});
