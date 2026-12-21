import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { formatCardSerial, responses } from '@hifuu/shared';
import { chromium, type Page } from 'playwright';
import { throttleNetwork } from './network.js';
import { visibleFrame } from './visible-frame.js';
import { benchmarkScale, flag, scaleOptions, serveScaleFixture } from './scale-fixture.js';

const { values } = parseArgs({
  options: { ...scaleOptions, 'all-cards': flag, 'enter-early': flag, weak: flag, constrained: flag, refresh: flag },
});
const { 'all-cards': full, 'enter-early': takeShortcut, weak } = values;
const scale = benchmarkScale(values);
const size = full ? { ...scale, players: 1, concurrent: 1, unique: scale.cards } : scale;
const constrained = weak || values.constrained;
const packSize = 5;
const { players, origin, close } = await serveScaleFixture(size, packSize);
const player = players[0]!;
const log = (data: object) => console.log(JSON.stringify(data));
const tabs = [
  ['图鉴', '.collection-summary'],
  ['赠卡', '#gift-pack-card'],
  ['排行', '.rank-value'],
  ['市场', '.market-page'],
  ['抽卡', '.home-layout .sealed-pack .physical-print[data-renderer]'],
] as const;

async function exerciseGiftPicker(
  page: Page,
  cardCount: number,
  measure: (tab: string, start: number) => Promise<void>,
) {
  const trigger = page.locator('#gift-pack-card');
  await trigger.click({ trial: true });
  const listing = performance.now();
  await trigger.click();
  const picker = '.gift-picker-dialog[open]';
  await visibleFrame(page, `${picker} .gift-picker-options button`);
  await measure('open picker', listing);
  const options = page.locator(`${picker} .gift-picker-options button`);
  assert.equal(await options.count(), 20);
  const lookup = performance.now();
  const serial = formatCardSerial(cardCount);
  await page.locator(`${picker} input`).fill(serial);
  await visibleFrame(page, `${picker} .gift-picker-options button`, serial);
  assert.equal(await options.count(), 1);
  await measure('find final serial', lookup);
  const choice = await options.first().getAttribute('value');
  await options.first().click({ trial: true });
  const selecting = performance.now();
  await options.first().click();
  await visibleFrame(page, '#gift-pack-instance');
  assert.equal(await trigger.getAttribute('value'), choice);
  await page.waitForFunction((selector) => !document.querySelector(selector), picker);
  await measure('select final serial', selecting);
  const instance = page.locator('#gift-pack-instance');
  await instance.click();
  await visibleFrame(page, `${picker} .gift-picker-options button`);
  assert.equal(await options.count(), 3);
  const copy = await options.nth(1).getAttribute('value');
  assert.ok(copy);
  await options.nth(1).click({ trial: true });
  const instances = performance.now();
  await options.nth(1).click();
  await page.waitForFunction((selector) => !document.querySelector(selector), picker);
  assert.equal(await instance.getAttribute('value'), copy);
  await measure('choose a copy', instances);
}

try {
  const browser = await chromium.launch();
  try {
    const viewport = constrained ? { width: 360, height: 740 } : { width: 1366, height: 768 };
    const page = await browser.newPage({
      baseURL: origin,
      viewport,
      hasTouch: constrained,
      locale: 'zh-CN',
      serviceWorkers: 'block',
    });
    // A fully unlocked 40k collection alone can take over two minutes at 50 KB/s.
    page.setDefaultTimeout(full && weak ? 180_000 : 90_000);
    const errors: string[] = [];
    page.on('requestfailed', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/api/')) log({ failed: path, reason: request.failure()?.errorText });
    });
    page.on('pageerror', (e) => errors.push(e.message));
    await page
      .context()
      .addCookies([{ name: 'hifuu_session', value: player.cookie.split('=')[1]!, url: origin, httpOnly: true }]);
    if (constrained) {
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setCPUThrottlingRate', { rate: weak ? 6 : 4 });
      await throttleNetwork(
        session,
        weak
          ? { latency: 400, downloadThroughput: 50_000, uploadThroughput: 25_000 }
          : {
              latency: 150,
              downloadThroughput: 200_000,
              uploadThroughput: 80_000,
            },
      );
    }
    await page.addInitScript(() => {
      performance.setResourceTimingBufferSize(2000);
      const tasks: number[] = [];
      new PerformanceObserver((list) => {
        tasks.push(...list.getEntries().map((task) => task.duration));
      }).observe({ type: 'longtask', buffered: true });
      Object.assign(window, { tasks });
    });
    async function metrics(tab: string, start: number) {
      const elapsedMs = Math.round(performance.now() - start);
      const details = await page.evaluate(() => {
        const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
        const tasks = (window as Window & { tasks?: number[] }).tasks?.splice(0) ?? [];
        const [totalKiB, codeKiB, fontsKiB, apiKiB] = [/./, /\.(js|css)$/, /\.woff2$/, /\/api\//].map((pattern) =>
          Math.round(entries.reduce((v, r) => v + (pattern.test(r.name) ? r.transferSize : 0), 0) / 1024),
        );
        const apiTransfers = entries
          .filter((r) => r.transferSize && new URL(r.name).pathname.startsWith('/api/'))
          .map((r) => ({
            path: new URL(r.name).pathname,
            bytes: r.transferSize,
            decoded: r.decodedBodySize,
            elapsedMs: Math.round(r.duration),
          }));
        performance.clearResourceTimings();
        return {
          nodes: document.querySelectorAll('*').length,
          maxTaskMs: Math.round(Math.max(0, ...tasks)),
          blockingMs: Math.round(tasks.reduce((v, n) => v + n - 50, 0)),
          totalKiB,
          codeKiB,
          fontsKiB,
          apiKiB,
          apiTransfers,
          codeRequests: entries.filter((r) => /\.(js|css)$/.test(r.name)).length,
          tiles: document.querySelectorAll('.collection-summary').length,
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });
      log({ tab, elapsedMs, ...details });
      assert(!details.overflow);
      if (tab !== 'boot') assert.equal(details.codeRequests, 0, 'Common pages must ship with the initial app');
      if (tab.endsWith('图鉴') || tab === 'inventory refreshed') {
        assert(details.tiles > 0 && details.tiles < size.cards, 'The album must render a window of the collection');
      }
    }
    log({ viewport, constrained, weak, engine: browser.version() });
    const start = performance.now();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const early = page.locator('.app-connection-screen m3e-button:visible').filter({ hasText: '先进入游戏' });
    const startup = await page.waitForFunction(
      (target) =>
        document
          .querySelector(`.app-connection-screen m3e-button, ${target}`)
          ?.checkVisibility({ visibilityProperty: true }),
      tabs[4][1],
    );
    await startup.dispose();
    if (await early.isVisible()) {
      log({ earlyEntryMs: Math.round(performance.now() - start), takeShortcut });
      if (takeShortcut) await early.click();
    }
    await visibleFrame(page, tabs[4][1]);
    await metrics('boot', start);
    for (const visit of ['first', 'repeat']) {
      for (const [label, selector] of tabs) {
        const control = page.locator('m3e-nav-item:visible').filter({ hasText: label }).first();
        await control.click({ trial: true });
        const tabStart = performance.now();
        await control.click();
        await visibleFrame(page, selector);
        await metrics(`${visit} ${label}`, tabStart);
        if (full && visit === 'first' && selector === '#gift-pack-card')
          await exerciseGiftPicker(page, size.cards, metrics);
      }
    }
    if (values.refresh) {
      // A real draw changes quantities and can unlock new prints. Measure
      // both the retained first frame and receipt of the updated inventory.
      const openingStart = performance.now();
      const opening = page.waitForResponse('**/api/gacha/open');
      await page.locator('#draw-single').click();
      const drawn = responses.openPack.parse((await (await opening).json()).data);
      assert.equal(drawn.cards.length, packSize);
      await visibleFrame(page, '.dealt-card[data-top=true] [data-side=back]');
      await metrics('single draw', openingStart);
      const album = page.locator('m3e-nav-item:visible').filter({ hasText: tabs[0][0] }).first();
      await album.click({ trial: true });
      const showing = performance.now();
      const elapsed = () => Math.round(performance.now() - showing);
      const [snapshot, firstFrameMs] = await Promise.all([
        page.waitForResponse('**/api/collection').then(async (response) => {
          const body = await response.body();
          return { body, receivedMs: elapsed() };
        }),
        album
          .click()
          .then(() => visibleFrame(page, tabs[0][1]))
          .then(elapsed),
      ]);
      // A fast cached frame can precede both the transfer and the work to
      // validate and commit the updated list. Count all three separately.
      await visibleFrame(page, '.collection-chunk-stack[aria-busy=false]');
      assert.equal(await page.locator('main > .ui-fold[data-expanded=true]').count(), 0);
      const displayedMs = elapsed();
      await metrics('inventory refreshed', showing);
      const delta = responses.collection.parse(JSON.parse(snapshot.body.toString()).data);
      assert.equal(delta.retained?.stock.length, size.unique);
      assert.equal(delta.cards.length, drawn.cards.filter((row) => row.isNew).length);
      log({
        firstFrameMs,
        receivedMs: snapshot.receivedMs,
        displayedMs,
        reused: delta.retained.stock.length,
        newCards: delta.cards.length,
      });
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
} finally {
  await close();
}
