import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { browser } from './observe.js';
import { aggregateLayout } from './metrics.js';
import { build } from './bundles.js';
import { seedLedger } from './seed.js';
import { openLedger } from '../editions/ledger.js';
import { createStation } from '../server.js';

const BUDGET_BYTES = 12 * 1024;
const CLS_LIMIT = 0.05;
const OLD_LINK = '/?view=difference&before=1&after=2';
const NEW_EDITION_MARKER = 'PIN121MARKER';

function observePage() {
  performance.setResourceTimingBufferSize(900);
  window.__shifts = [];
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      window.__shifts.push({
        value: entry.value, startTime: entry.startTime, hadRecentInput: entry.hadRecentInput,
        sources: (entry.sources ?? []).map(source => ({
          tag: source.node?.tagName?.toLowerCase(), id: source.node?.id ?? null,
          cls: typeof source.node?.className === 'string' ? source.node.className.slice(0, 80) : null,
          rect: source.rect ? { x: Math.round(source.rect.x), y: Math.round(source.rect.y),
            w: Math.round(source.rect.width), h: Math.round(source.rect.height) } : null,
        })),
      });
    }
  }).observe({ type: 'layout-shift', buffered: true });
}

async function phaseMark(page, name) {
  await page.evaluate(mark => performance.mark(mark), 'pair:' + name);
}

async function budgetAtFirstPositions(page) {
  return page.evaluate(() => {
    const now = performance.now();
    const rows = [];
    let transfer = 0;
    let encoded = 0;
    for (const entry of performance.getEntriesByType('resource')) {
      const url = new URL(entry.name);
      if (!url.pathname.startsWith('/chunks/') && !url.pathname.startsWith('/api/')) continue;
      if (entry.responseEnd > now + 1) continue;
      transfer += entry.transferSize;
      encoded += entry.encodedBodySize;
      rows.push({ path: url.pathname, transfer: entry.transferSize, encoded: entry.encodedBodySize,
        responseEnd: Math.round(entry.responseEnd), duration: Math.round(entry.duration) });
    }
    return { transfer, encoded, now: Math.round(now), rows };
  });
}

async function shiftsOf(page) {
  return page.evaluate(() => window.__shifts);
}

function clsReport(shifts) {
  const cumulative = shifts.reduce((sum, shift) => sum + shift.value, 0);
  const cumulativeNoInput = shifts.filter(shift => !shift.hadRecentInput)
    .reduce((sum, shift) => sum + shift.value, 0);
  return {
    cumulative: Math.round(cumulative * 10000) / 10000,
    cumulativeNoInput: Math.round(cumulativeNoInput * 10000) / 10000,
    aggregateSession: aggregateLayout(shifts),
    entries: shifts.map(shift => ({ value: shift.value, hadRecentInput: shift.hadRecentInput,
      startTime: Math.round(shift.startTime), sources: shift.sources ?? [] })),
  };
}

async function waterfall(page) {
  return page.evaluate(() => {
    const marks = performance.getEntriesByType('mark')
      .filter(mark => mark.name.startsWith('pair:'))
      .map(mark => ({ name: mark.name.slice(5), time: mark.startTime }))
      .sort((a, b) => a.time - b.time);
    const resources = performance.getEntriesByType('resource').map(entry => {
      const url = new URL(entry.name);
      const kind = url.pathname.startsWith('/chunks/') ? 'script' :
        url.pathname.startsWith('/api/') ? 'api' :
        url.pathname.endsWith('.css') ? 'css' : 'other';
      let phase = 'open';
      for (const mark of marks) {
        if (entry.responseEnd >= mark.time) phase = mark.name;
      }
      return { phase, kind, path: url.pathname + (url.search ? '?' + url.searchParams.toString() : ''),
        start: Math.round(entry.startTime), end: Math.round(entry.responseEnd),
        duration: Math.round(entry.duration), transfer: entry.transferSize, encoded: entry.encodedBodySize };
    });
    return { marks, resources };
  });
}

async function displacement(page, selector) {
  return page.evaluate(sel => {
    const row = document.querySelector(sel);
    const rect = row ? row.getBoundingClientRect() : null;
    return { scrollY: Math.round(window.scrollY), viewportH: window.innerHeight,
      rowTop: rect ? Math.round(rect.top) : null, rowBottom: rect ? Math.round(rect.bottom) : null,
      activeId: document.activeElement?.id ?? null,
      activeRow: document.activeElement?.getAttribute?.('data-id') ?? null,
      fits: document.documentElement.scrollWidth <= window.innerWidth };
  }, selector);
}

async function publishNewEdition(origin) {
  const draft = await fetch(origin + '/api/draft').then(response => response.json());
  const renamed = await fetch(origin + '/api/draft', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revision: draft.revision, action: { type: 'rename', title: '新刊补项·' + NEW_EDITION_MARKER } }),
  }).then(response => response.json());
  const published = await fetch(origin + '/api/publish', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revision: renamed.revision, request: 'pair-tour-new-edition' }),
  }).then(response => response.json());
  return published;
}

async function runTour(page, origin, report) {
  const requests = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/api/')) requests.push(url.replace(origin, ''));
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  // 1) 首开旧链接：390×844、45ms、限速、3x CPU、缓存关闭由 context/CDP 配置。
  await page.goto(origin + OLD_LINK, { waitUntil: 'domcontentloaded' });
  await page.locator('main[data-view="difference"]').waitFor();
  const firstRow = page.locator('[data-layout-rows] [data-diff-row][data-id="brook"][data-position-delta]');
  await firstRow.waitFor({ timeout: 15000 });
  await phaseMark(page, 'open-ready');
  const budget = await budgetAtFirstPositions(page);
  report.budget = budget;
  assert.ok(budget.transfer <= BUDGET_BYTES,
    '首组展位差异定位前传输 ' + budget.transfer + ' B 超过 12 KiB（' + BUDGET_BYTES + ' B）');
  report.displacement.open = await displacement(page, '[data-diff-row][data-id="brook"]');
  assert.ok(report.displacement.open.fits, '首开横向溢出');

  // 默认中文：两处文字变化与长/短对照成立。
  await page.locator('[data-label-row][data-id="brook"] [data-cell="before"]').locator('.label-line')
    .filter({ hasText: '迁展争议所指的旧展位' }).waitFor();
  await page.locator('[data-label-row][data-id="brook"] [data-cell="after"]')
    .locator('.label-line').filter({ hasText: '回水纹新位' }).waitFor();
  assert.equal(await page.locator('[data-label-row][data-id="brook"]').getAttribute('data-label-row'), '');
  assert.ok(await page.locator('[data-label-row][data-id="brook"]').innerText()
    .then(text => text.includes('确有文字变化')));

  // 2) 切到 English：区分未发行 / 文字变化 / 展品不存在。
  await page.locator('[data-locale]').selectOption('en');
  await page.locator('[data-label-row][data-id="cloud"] [data-cell="before"][data-status="not-issued"]').waitFor();
  await page.locator('[data-label-row][data-id="cloud"] [data-cell="after"][data-status="absent"]').waitFor();
  await page.locator('[data-label-row][data-id="brook"] [data-cell="before"][data-status="not-issued"]').waitFor();
  await page.locator('[data-label-row][data-id="brook"] [data-cell="after"] .label-line')
    .filter({ hasText: 'deliberately longer' }).waitFor();
  await phaseMark(page, 'locale-en');
  report.statesEn = await page.evaluate(() => {
    const pick = id => {
      const row = document.querySelector('[data-label-row][data-id="' + id + '"]');
      return ['before', 'after'].map(side => {
        const cell = row.querySelector('[data-cell="' + side + '"]');
        return { side, status: cell.dataset.status, text: cell.innerText.slice(0, 120) };
      });
    };
    return { brook: pick('brook'), cloud: pick('cloud'), granary: pick('granary'), lantern: pick('lantern') };
  });
  report.displacement.localeEn = await displacement(page, '[data-label-row][data-id="cloud"]');
  assert.ok(report.displacement.localeEn.fits, '切换语言后横向溢出');

  // 3) 期间出版第 121 本：链接、列表选择、后续证据与重试都必须仍指向 1/2。
  const published121 = await publishNewEdition(origin);
  assert.equal(published121.number, 121);
  report.publishedDuringTour = { number: published121.number, title: published121.title };
  assert.ok(page.url().includes('before=1&after=2'), '出版新刊后直接链接漂移：' + page.url());
  await page.locator('[data-load-all]').click();
  await page.locator('select[name="before"] option[value="121"]').waitFor({ state: 'attached', timeout: 15000 });
  await phaseMark(page, 'list-loaded');
  report.listSelection = {
    before: await page.locator('select[name="before"]').inputValue(),
    after: await page.locator('select[name="after"]').inputValue(),
    optionCount: await page.locator('select[name="before"] option').count(),
  };
  assert.deepEqual(report.listSelection, { before: '1', after: '2', optionCount: 121 });
  const labelsText = await page.locator('[data-group="labels"]').innerText();
  assert.ok(!labelsText.includes(NEW_EDITION_MARKER), '语言核对区借用了新刊内容');

  // 4) 点开争议的 brook 差异：两侧证据。
  await page.locator('[data-layout-rows] [data-diff-row][data-id="brook"] a[data-evidence]').click();
  await page.locator('main[data-view="evidence"]').waitFor();
  await page.locator('[data-evidence-side="before"]').waitFor();
  await page.locator('[data-evidence-side="after"]').waitFor();
  await page.locator('[data-evidence][data-before="1"][data-after="2"]').waitFor();
  await phaseMark(page, 'evidence-ready');
  report.evidence = await page.evaluate(() => {
    const canvases = [...document.querySelectorAll('.evidence-canvas')];
    return {
      pair: document.querySelector('[data-evidence]')?.dataset,
      sides: [...document.querySelectorAll('[data-evidence-side]')].map(card => ({
        side: card.dataset.evidenceSide, status: card.dataset.status,
        edition: card.dataset.edition ?? null,
        canvasPixels: canvases.length ? canvases.map(canvas => canvas.toDataURL().length) : [],
        text: card.innerText.slice(0, 400),
      })),
      hasOldLongZh: document.body.innerText.includes('迁展争议所指的旧展位'),
      hasNewLongEn: document.body.innerText.includes('deliberately longer'),
      hasNewMarker: document.body.innerText.includes('PIN121MARKER'),
    };
  });
  assert.equal(report.evidence.pair.before, '1');
  assert.equal(report.evidence.pair.after, '2');
  assert.equal(report.evidence.sides[0].status, 'available');
  assert.equal(report.evidence.sides[1].status, 'available');
  assert.ok(report.evidence.hasOldLongZh && report.evidence.hasNewLongEn);
  assert.equal(report.evidence.hasNewMarker, false, '证据页引用了新刊');
  assert.ok(report.evidence.sides.every(side => side.canvasPixels.every(len => len > 1000)));
  report.displacement.evidence = await displacement(page, '[data-evidence]');

  // 5) 返回同一行。
  await page.locator('[data-back]').first().click();
  await page.locator('main[data-view="difference"]').waitFor();
  await page.locator('[data-diff-row][data-id="brook"]').waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await phaseMark(page, 'return-ready');
  report.returnUrl = page.url();
  assert.ok(report.returnUrl.includes('before=1&after=2') && report.returnUrl.includes('locate=brook'),
    '返回链接丢失对照位置：' + report.returnUrl);
  report.displacement.returned = await displacement(page, '[data-diff-row][data-id="brook"]');
  const returned = report.displacement.returned;
  assert.ok(returned.rowTop !== null && returned.rowTop >= 0 && returned.rowBottom <= returned.viewportH,
    '返回后 brook 行不在视口内：' + JSON.stringify(returned));
  assert.equal(returned.activeRow, 'brook', '返回后焦点未回到同一行');
  assert.ok(returned.fits, '返回后横向溢出');

  report.requests = requests;
  assert.ok(requests.filter(url => url.startsWith('/api/compare')).every(url =>
    url.includes('before=1') && url.includes('after=2')), '对照请求偏离指定两本：' + requests.join(','));
  assert.ok(requests.some(url => url.startsWith('/api/evidence') &&
    url.includes('before=1') && url.includes('after=2') && url.includes('id=brook')));
  assert.deepEqual(errors, [], '浏览器页面错误：' + errors.join('\n'));

  report.cls = clsReport(await shiftsOf(page));
  assert.ok(report.cls.cumulative <= CLS_LIMIT,
    '整趟累计 CLS ' + report.cls.cumulative + ' 超过 0.05：' + JSON.stringify(report.cls.entries));
  assert.ok(report.cls.aggregateSession <= CLS_LIMIT,
    '会话聚合 CLS ' + report.cls.aggregateSession + ' 超过 0.05：' + JSON.stringify(report.cls.entries));
  assert.ok(report.cls.cumulativeNoInput <= CLS_LIMIT,
    '无输入累计 CLS ' + report.cls.cumulativeNoInput + ' 超过 0.05');
  report.waterfall = await waterfall(page);
}

async function runRetryPage(context, origin, report) {
  const page = await context.newPage();
  let failedOnce = false;
  const compareUrls = [];
  await page.route(/\/api\/compare/, async route => {
    compareUrls.push(route.request().url());
    if (!failedOnce) { failedOnce = true; await route.abort('failed'); return; }
    await route.continue();
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + OLD_LINK, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '重试同一对展本' }).waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: '重试同一对展本' }).click();
  await page.locator('[data-layout-rows] [data-diff-row][data-id="brook"][data-position-delta]').waitFor({ timeout: 15000 });
  assert.ok(compareUrls.length >= 2, '重试没有重新发起请求');
  assert.ok(compareUrls.every(url => url.includes('before=1&after=2')), '重试偏离原 pair：' + compareUrls.join(','));
  assert.deepEqual(errors, []);
  report.retry = { compareUrls: compareUrls.map(url => url.replace(origin, '')), ok: true };
  await page.close();
}

export async function pairAcceptance() {
  const work = await mkdtemp(join(tmpdir(), 'weave-pair-'));
  let engine;
  let ledger;
  let server;
  try {
    await build('split', join(work, 'split'));
    const seeded = seedLedger(join(work, 'exhibits.sqlite3'), 120);
    ledger = seeded.ledger;
    server = createStation({ ledger, directory: join(work, 'split') });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    engine = await browser();
    const context = await engine.newContext({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
      deviceScaleFactor: 1,
    });
    await context.addInitScript(observePage);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const session = await context.newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.setCacheDisabled', { cacheDisabled: true });
    await session.send('Network.emulateNetworkConditions', {
      offline: false, latency: 45, downloadThroughput: 700000, uploadThroughput: 300000,
    });
    await session.send('Emulation.setCPUThrottlingRate', { rate: 3 });

    const report = {
      scenario: 'pair-120-mobile',
      chromium: engine.version(),
      device: { width: 390, height: 844, latencyMs: 45, downloadBps: 700000, uploadBps: 300000, cpuRate: 3, cacheDisabled: true },
      origin,
      displacement: {},
    };
    await runTour(page, origin, report);
    await runRetryPage(context, origin, report);
    await context.close();
    await writeFile(resolve('var', 'pair-report.json'), JSON.stringify(report, null, 2), 'utf8')
      .catch(() => {});
    return report;
  } finally {
    await engine?.close();
    if (server) await new Promise(resolve => server.close(resolve));
    ledger?.close();
    await rm(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  pairAcceptance().then(report => {
    const summary = {
      chromium: report.chromium,
      budgetTransferKiB: Math.round(report.budget.transfer / 1024 * 100) / 100,
      budgetEncodedKiB: Math.round(report.budget.encoded / 1024 * 100) / 100,
      budgetPaths: report.budget.rows.map(row => row.path + ' ' + row.transfer + 'B'),
      cls: report.cls,
      listSelection: report.listSelection,
      returnUrl: report.returnUrl,
      displacement: report.displacement,
      retry: report.retry,
      waterfallPhases: report.waterfall.marks,
    };
    console.log(JSON.stringify(summary, null, 2));
    console.log('PAIR ACCEPTANCE PASSED');
  }).catch(error => {
    console.error('PAIR ACCEPTANCE FAILED');
    console.error(error);
    process.exitCode = 1;
  });
}
