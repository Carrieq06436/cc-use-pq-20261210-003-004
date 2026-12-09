import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import { aggregateLayout, scriptExecution, stageResources } from './metrics.js';

function observePage() {
  performance.setResourceTimingBufferSize(600);
  window.__shifts = [];
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      window.__shifts.push({ value: entry.value, startTime: entry.startTime, hadRecentInput: entry.hadRecentInput });
    }
  }).observe({ type: 'layout-shift', buffered: true });
}

export async function mark(page, name) {
  await page.locator('main[data-view="' + name + '"]').waitFor();
  return page.evaluate(() => performance.now());
}

export async function canvasHash(locator) {
  return createHash('sha256').update(await locator.evaluate(canvas => canvas.toDataURL())).digest('hex');
}

export async function browser() {
  return chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH ?? chromium.executablePath(),
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking'],
  });
}

export async function observe(engine, origin, scenario, narrow = false) {
  const ctx = await engine.newContext(narrow ?
    { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } :
    { viewport: { width: 1360, height: 920 } });
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(observePage);
    const session = await ctx.newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.setCacheDisabled', { cacheDisabled: true });
    if (narrow) {
      await session.send('Network.emulateNetworkConditions', {
        offline: false, latency: 45, downloadThroughput: 700000, uploadThroughput: 300000,
      });
      await session.send('Emulation.setCPUThrottlingRate', { rate: 3 });
    }
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    const markers = [];
    const stage = async name => markers.push({ name, time: await mark(page, name) });
    let actual;
    try {
      actual = await scenario(page, origin, stage);
    } catch (error) {
      const state = await page.locator('main').innerText().catch(() => '');
      throw new Error('浏览器验收失败 ' + page.url() + '\n' + state + '\n' + errors.join('\n'),
        { cause: error });
    }
    const observed = await page.evaluate(() => ({
      resources: performance.getEntriesByType('resource').map(entry => entry.toJSON()),
      marks: performance.getEntriesByType('mark').map(entry => ({ name: entry.name, time: entry.startTime })),
      layout: window.__shifts,
      fit: document.documentElement.scrollWidth <= window.innerWidth,
    }));
    const coverage = await page.coverage.stopJSCoverage();
    return {
      chromium: engine.version(), narrow, actual, errors,
      stages: markers.map(({ name, time }, i) => ({
        name, elapsed: Math.round(time - (markers[i - 1]?.time ?? 0)),
        ...stageResources(observed.resources, markers[i - 1]?.time ?? 0, time),
      })),
      marks: observed.marks, layoutShift: aggregateLayout(observed.layout),
      fitsViewport: observed.fit, coverage: scriptExecution(coverage, origin),
    };
  } finally {
    await ctx.close();
  }
}
