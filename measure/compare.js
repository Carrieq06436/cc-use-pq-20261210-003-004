import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openLedger } from '../editions/ledger.js';
import { createStation } from '../server.js';
import { build } from './bundles.js';
import { browser, canvasHash, observe } from './observe.js';
import { compareReports } from './metrics.js';

async function visitLink(page, display) {
  await page.getByRole('link', { name: display, exact: true }).click();
}

async function save(page, oldRevision) {
  await page.getByRole('button', { name: '核对并保存' }).click();
  await page.locator('[data-revision="' + (oldRevision + 1) + '"]').waitFor();
}

async function snapshot(page, locale) {
  const view = page.locator('[data-visit="1"][lang="' + locale + '"]');
  await view.waitFor();
  return {
    digest: await view.locator('[data-digest]').getAttribute('data-digest'),
    titles: await view.locator('[data-item] h2').allTextContents(),
    labels: await view.locator('[data-label]').allTextContents(),
    images: await Promise.all((await view.locator('canvas').all()).map(canvasHash)),
  };
}

export async function tour(page, origin, stage) {
  await page.goto(origin);
  await stage('catalog');
  await visitLink(page, '布置回水纹');
  await page.getByLabel('灯光', { exact: true }).selectOption('daylight');
  await save(page, 0);
  const blocked = await page.locator('[data-placement="brook"] [data-code="light"]').textContent();
  await page.getByLabel('灯光', { exact: true }).selectOption('conservation');
  await page.getByLabel('展图').selectOption('detail');
  await page.getByLabel('中文展签').fill('沿溪转折的回水织纹');
  await save(page, 1);
  await visitLink(page, '桑叶小径');
  await page.getByLabel('列', { exact: true }).fill('7');
  await page.getByLabel('展图').selectOption('detail');
  await save(page, 2);
  const rights = await page.locator('[data-placement="mulberry"] [data-code="rights"]').textContent();
  await page.getByLabel('展图').selectOption('sample');
  await save(page, 3);
  await stage('layout');

  await visitLink(page, '色光比对');
  await stage('light');
  const baseline = Number(await page.locator('[data-delta]').getAttribute('data-delta'));
  assert.ok(baseline > 0);
  await page.getByLabel('右侧灯光').selectOption('gallery');
  assert.equal(await page.locator('[data-delta]').getAttribute('data-delta'), '0');

  await visitLink(page, '发布展本');
  await stage('editions');
  await page.getByRole('button', { name: '发布当前草案' }).click();
  await page.locator('[data-edition="1"]').waitFor();
  await visitLink(page, 'View English edition');
  await stage('visit');
  await page.getByRole('button', { name: 'View Brook bends' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'work-brook');
  const english = await snapshot(page, 'en');
  await visitLink(page, '简体中文');
  const chinese = await snapshot(page, 'zh');
  assert.deepEqual(english.images, chinese.images);
  assert.deepEqual(chinese.titles, ['回水纹', '桑叶小径']);
  assert.deepEqual(english.titles, ['Brook bends', 'Mulberry lane']);
  assert.ok(chinese.labels.includes('沿溪转折的回水织纹'));
  assert.equal(chinese.digest, english.digest);

  await visitLink(page, '发布展本');
  await page.getByLabel('展览名称').fill('纤维与照明');
  await page.getByRole('button', { name: '保存展名' }).click();
  await page.getByRole('heading', { name: /展本 1 · 织纹与光/ }).waitFor();
  await page.getByRole('button', { name: '发布当前草案' }).click();
  await page.locator('[data-edition="2"]').waitFor();
  await visitLink(page, '比较历史展本');
  await stage('difference');
  assert.equal(await page.locator('[data-change="title"]').textContent(), '展名已更新。');
  await visitLink(page, '发布展本');
  await page.locator('[data-edition="1"]').getByRole('link', { name: '查看中文展本' }).click();
  assert.deepEqual(await snapshot(page, 'zh'), chinese);
  await stage('visit');
  return { blocked, rights, baseline, english, chinese };
}

async function mobile(page, origin, stage) {
  await page.goto(origin);
  await stage('catalog');
  await visitLink(page, '布置回水纹');
  await page.getByLabel('列', { exact: true }).fill('9');
  await page.getByLabel('灯光', { exact: true }).selectOption('conservation');
  await page.getByLabel('旋转').selectOption('90');
  await save(page, 0);
  await stage('layout');
  const reasons = await page.locator('[data-placement="brook"] [data-code]').evaluateAll(rows =>
    rows.map(row => row.dataset.code));
  assert.deepEqual(reasons, ['bounds', 'light']);
  await page.getByRole('button', { name: '查找可用展位' }).click();
  const candidate = page.locator('[data-options] button').first();
  await candidate.waitFor();
  const proposed = await candidate.textContent();
  await candidate.click();
  await save(page, 1);
  await stage('layout');
  assert.equal(await page.locator('[data-placement="brook"] [data-code]').count(), 0);
  return { reasons, proposed };
}

async function running(engine, directory, scenario, narrow) {
  const ledger = openLedger(':memory:', () => new Date('2026-11-29T10:00:00.000Z'));
  const server = createStation({ ledger, directory });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    return await observe(engine, origin, scenario, narrow);
  } finally {
    await new Promise(resolve => server.close(resolve));
    ledger.close();
  }
}

export async function acceptance() {
  const work = await mkdtemp(join(tmpdir(), 'weave-browser-'));
  let engine;
  try {
    await build('split', join(work, 'split'));
    await build('single', join(work, 'single'));
    engine = await browser();
    const split = await running(engine, join(work, 'split'), tour, false);
    const single = await running(engine, join(work, 'single'), tour, false);
    const narrow = await running(engine, join(work, 'split'), mobile, true);
    const comparison = compareReports(split, single);
    assert.deepEqual(split.actual, single.actual);
    assert.ok(comparison.saved > 0);
    assert.equal(split.stages[0].script.requests, 1);
    assert.ok(split.coverage.length >= 5);
    assert.equal(single.coverage.length, 1);
    for (const report of [split, single, narrow]) {
      assert.deepEqual(report.errors, []);
      assert.ok(report.fitsViewport);
    }
    return { comparison, split, single, narrow };
  } finally {
    await engine?.close();
    await rm(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  console.log(JSON.stringify(await acceptance(), null, 2));
}
