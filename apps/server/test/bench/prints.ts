// A production client, a local Hono listener and disposable copies. Measurements
// are wall times in Chromium. Throttling does not emulate a phone's GPU or heat.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createAdaptorServer } from '@hono/node-server';
import { MAX_CARDS_PER_PACK, MAX_PACKS_PER_OPEN } from '@hifuu/shared';
import { chromium, type Page } from 'playwright';
import { throttleNetwork } from './network.js';
import { visibleFrame } from './visible-frame.js';
import { demoBundle } from '../demo/catalog.js';
import { writeDemoArt } from '../demo/art.js';
import { createIsolatedTestContext } from '../helpers/harness.js';

const trials = Number(process.env.HIFUU_TRIALS ?? 3);
assert.ok(Number.isSafeInteger(trials) && trials > 0);
assert.ok(existsSync(new URL('../../../web/dist/index.html', import.meta.url)), 'Run pnpm build first');
const modes = ['desktop', 'mobile', 'canvas', 'weak'] as const;
type Mode = (typeof modes)[number];
const profileName = process.env.HIFUU_PROFILE;
assert.ok(!profileName || modes.some((mode) => mode === profileName), 'Unknown HIFUU_PROFILE');
const seed = demoBundle();
const firstPackSize = seed.packs.find((pack) => pack.isFreeBase)?.cardsPerPack ?? 0;
assert.ok(firstPackSize > 2, 'The rapid-deal benchmark needs more than two cards');
const ctx = await createIsolatedTestContext({ catalog: { seed, writeMedia: writeDemoArt } });
const server = createAdaptorServer({ fetch: ctx.app.fetch });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const address = server.address();
assert.ok(address && typeof address !== 'string');
const baseURL = `http://127.0.0.1:${address.port}`;
const browser = await chromium.launch(
  process.env.HIFUU_CHROMIUM
    ? {
        executablePath: process.env.HIFUU_CHROMIUM,
        args: ['--enable-gpu', '--use-gl=angle', '--use-angle=gl', '--ozone-platform=x11'],
      }
    : {},
);

function frameStats(times: number[]) {
  const values = times.toSorted((a, b) => a - b);
  return {
    samples: values.length,
    p50: Math.round(values[Math.floor(values.length * 0.5)] ?? 0),
    p95: Math.round(values[Math.ceil(values.length * 0.95) - 1] ?? 0),
    max: Math.round(values.at(-1) ?? 0),
    slow: values.filter((v) => v > 50).length,
  };
}

async function frames(
  page: Page,
  startSelector: string,
  endSelector: string,
  options: { handoff?: string; observeMs?: number } = {},
) {
  const result = await page.evaluate(
    async ({ trigger, until, handoff, observeMs = 0 }) => {
      const el = document.querySelector<HTMLElement>(trigger);
      if (!el) throw new Error(trigger);
      await new Promise(requestAnimationFrame);
      const times: number[] = [];
      const start = performance.now();
      let previous = start;
      let found = 0;
      let samples = 0;
      let elapsed = 0;
      let handoffMs: number | undefined;
      el.click();
      while (!samples || previous - start < observeMs) {
        await new Promise(requestAnimationFrame);
        const now = performance.now();
        times.push(now - previous);
        previous = now;
        if (samples) continue;
        if (now - start > 24_000) throw new Error(`Missing ${until}`);
        if (handoff && handoffMs === undefined && document.querySelector(handoff)) handoffMs = Math.round(now - start);
        found = document.querySelector(until) ? found + 1 : 0;
        if (found === 2) {
          samples = times.length;
          elapsed = Math.round(now - start);
        }
      }
      return { times, elapsed, samples, handoffMs, observedMs: Math.round(previous - start) };
    },
    { trigger: startSelector, until: endSelector, ...options },
  );
  const { times, elapsed, samples, handoffMs, observedMs } = result;
  return {
    elapsed,
    handoffMs,
    ...frameStats(times.slice(0, samples)),
    full: options.observeMs ? { elapsed: observedMs, ...frameStats(times) } : undefined,
  };
}

// The second card is still turning. Advance again as soon as the next
// handoff allows it, without waiting for the new face to be readable.
async function finishDeck(page: Page, cardsLeft: number) {
  const result = await page.locator('.draw-stack').evaluate(async (stack, remaining) => {
    const times: number[] = [];
    const clicks: number[] = [];
    const handoffs: number[] = [];
    let top = stack.querySelector('.dealt-card[data-top=true]');
    if (!top) throw new Error('Missing second card');
    await new Promise(requestAnimationFrame);
    const start = performance.now();
    let previous = start;
    let lastClick = -Infinity;
    for (;;) {
      if (previous - start > 24_000) throw new Error('Incomplete rapid deal');
      const button = document.querySelector<HTMLButtonElement>('#draw-next');
      if (
        clicks.length < remaining &&
        clicks.length === handoffs.length &&
        previous - lastClick >= 360 &&
        button &&
        !button.disabled
      ) {
        button.click();
        clicks.push(Math.round(previous - start));
        lastClick = previous;
      }
      await new Promise(requestAnimationFrame);
      const now = performance.now();
      times.push(now - previous);
      previous = now;
      const current = stack.querySelector('.dealt-card[data-top=true]');
      if (!current) throw new Error('Lost the entire deck during a handoff');
      if (current !== top) {
        top = current;
        handoffs.push(Math.round(now - start));
      }
      if (handoffs.length === remaining && now - lastClick >= 900 && top.querySelector('[data-side=front]')) {
        return { times, clicks, handoffs, elapsed: Math.round(now - start) };
      }
    }
  }, cardsLeft);
  const { times, ...progress } = result;
  assert.equal(progress.clicks.length, cardsLeft);
  return { ...progress, ...frameStats(times) };
}

// Drive the same one-turn pointer path on every profile, including a
// throttled browser. The timings are rAF opportunities, not scanout times.
async function tiltCard(page: Page) {
  const { times: timings, ...widths } = await page.locator('.dealt-card[data-top=true]').evaluate(async (button) => {
    const surface = button.querySelector<HTMLElement>('.physical-print');
    if (surface?.dataset.side !== 'front') throw new Error('Expected a revealed interactive card');
    const canvas = surface.querySelector('canvas.print-gpu');
    const initialWidth = canvas instanceof HTMLCanvasElement ? canvas.width : null;
    const box = button.getBoundingClientRect();
    const times: number[] = [];
    let previous = await new Promise<number>(requestAnimationFrame);
    const start = previous;
    do {
      const angle = (2 * Math.PI * (previous - start)) / 1500;
      button.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          isPrimary: true,
          pointerId: 1,
          pointerType: 'mouse',
          clientX: box.left + box.width * (0.5 + Math.cos(angle) * 0.42),
          clientY: box.top + box.height * (0.5 + Math.sin(angle) * 0.42),
        }),
      );
      const now = await new Promise<number>(requestAnimationFrame);
      times.push(now - previous);
      previous = now;
    } while (previous - start < 1500);
    button.dispatchEvent(
      new PointerEvent('pointerout', { bubbles: true, isPrimary: true, pointerType: 'mouse', pointerId: 1 }),
    );
    return {
      initialWidth,
      finalWidth: canvas instanceof HTMLCanvasElement ? canvas.width : null,
      times,
    };
  });
  return { ...widths, ...frameStats(timings) };
}

async function run(mode: Mode, index: number) {
  const mobile = mode !== 'desktop';
  const { cookie, userUin } = await ctx.createPlayer(`${mode}-${index}`);
  const give = ctx.sqlite.prepare('INSERT INTO user_packs(user_uin,pack_id,quantity) VALUES(?,?,?)');
  give.run(userUin, 'special_edge', MAX_PACKS_PER_OPEN);
  const context = await browser.newContext({
    baseURL,
    locale: 'zh-CN',
    reducedMotion: 'no-preference',
    serviceWorkers: 'block',
    viewport: mobile ? { width: 360, height: 740 } : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    deviceScaleFactor: mobile ? 2 : 1,
  });
  const sep = cookie.indexOf('=');
  await context.addCookies([
    { name: cookie.slice(0, sep), value: cookie.slice(sep + 1), url: baseURL, httpOnly: true },
  ]);
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    if (mobile) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
      await cdp.send('Emulation.setHardwareConcurrencyOverride', { hardwareConcurrency: 4 });
      if (mode === 'canvas') {
        await page.addInitScript({
          content: `
          const original=HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext=function(kind,...args){
            return kind==='webgl2'?null:original.call(this,kind,...args)
          };`,
        });
      }
      if (mode === 'weak') {
        await throttleNetwork(cdp, {
          latency: 400,
          downloadThroughput: 50_000,
          uploadThroughput: 25_000,
        });
      }
    }
    await page.goto('/', { waitUntil: 'commit' });
    const cold = await visibleFrame(page, '.sealed-pack [data-renderer]');
    await page.waitForTimeout(800);
    const rendering = await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('.print-gpu');
      const gl = canvas?.getContext('webgl2');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      return {
        mode: document.querySelector<HTMLElement>('.sealed-pack .physical-print')?.dataset.renderer,
        width: canvas?.width ?? null,
        gpu: ext ? gl?.getParameter(ext.UNMASKED_RENDERER_WEBGL) : undefined,
      };
    });
    const deal = await frames(page, '#draw-single', '.dealt-card[data-top=true] [data-side=back]');
    const show = await frames(page, '#draw-next', '.dealt-card[data-top=true] [data-side=front]', { observeMs: 760 });
    const tilt = await tiltCard(page);
    await page.waitForTimeout(320);
    const move = await frames(
      page,
      '#draw-next',
      '.draw-stack[data-exit="0"] .dealt-card[data-top=true] [data-side=front]',
      { handoff: '.draw-stack[data-exit="0"] .dealt-card[data-top=true] [data-side=back]' },
    );
    assert.ok(move.handoffMs && move.handoffMs < move.elapsed, 'The next card must land face down before revealing');
    const rapid = await finishDeck(page, firstPackSize - 2);
    await page.locator('#draw-exit').click();
    await page.locator('.app-pack-choice[id$="-special_edge"]').click();
    await page.locator('.sealed-pack [data-renderer]').waitFor();
    await page.waitForTimeout(480);
    const batch = await frames(page, '#draw-batch', '.draw-tile .still-print canvas');
    const count = ctx.sqlite.prepare('SELECT count(*) FROM pull_logs WHERE user_uin=?').pluck().get(userUin);
    assert.equal(count, firstPackSize + MAX_CARDS_PER_PACK * MAX_PACKS_PER_OPEN);
    assert.deepEqual(errors, []);
    const payloads = await page.evaluate(() => {
      const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      return resources
        .filter((r) => r.name.endsWith('/api/gacha/open'))
        .map((r) => ({
          duration: Math.round(r.duration),
          wait: Math.round(r.responseStart - r.startTime),
          bytes: r.encodedBodySize,
          unpacked: r.decodedBodySize,
        }));
    });
    console.log(JSON.stringify({ mode, index, rendering, cold, deal, show, tilt, move, rapid, batch, payloads }));
    if (process.env.HIFUU_TRACE) {
      const trace = await page.evaluate(() =>
        performance
          .getEntriesByType('resource')
          .map((entry) => entry as PerformanceResourceTiming)
          .filter((e) => e.name.startsWith('http'))
          .map((e) => [
            e.name.split('/').pop()?.slice(0, 58),
            Math.round(e.startTime),
            Math.round(e.responseStart),
            Math.round(e.responseEnd),
            e.encodedBodySize,
          ]),
      );
      console.log(JSON.stringify({ trace }));
    }
  } finally {
    await context.close();
  }
}

try {
  console.log('Chromium', browser.version());
  for (const profile of modes) {
    if (profileName && profileName !== profile) continue;
    for (let i = 0; i < trials; i++) await run(profile, i);
  }
} finally {
  await browser.close();
  server.close();
  await ctx.cleanup();
}
