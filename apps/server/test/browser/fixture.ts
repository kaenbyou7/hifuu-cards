import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { after, beforeEach, type TestContext } from 'node:test';
import { createAdaptorServer } from '@hono/node-server';
import { chromium, firefox, webkit, type Browser, type Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { createIsolatedTestContext } from '../helpers/harness.js';

let ctx: Awaited<ReturnType<typeof createIsolatedTestContext>>;
let server: ReturnType<typeof createAdaptorServer>;
let browser: Browser;
let baseURL: string;
let builtURL: string;
let devServer: { close(): Promise<void> } | undefined;
const development = process.env.HIFUU_BROWSER_DEV === '1';

// A name filter can leave a whole file with no matching tests. In that
// case there must be no server or browser keeping its worker alive.
let ready: Promise<void> | undefined;
beforeEach(() => (ready ??= start()));

async function start() {
  const engine = process.env.HIFUU_BROWSER ?? 'chromium';
  assert.ok(
    engine === 'chromium' || engine === 'firefox' || engine === 'webkit',
    'Expected HIFUU_BROWSER=chromium, firefox or webkit',
  );
  assert.ok(existsSync(new URL('../../../web/dist/index.html', import.meta.url)), 'Run pnpm build first');
  ctx = await createIsolatedTestContext();
  server = createAdaptorServer({ fetch: ctx.app.fetch });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  baseURL = `http://127.0.0.1:${address.port}`;
  builtURL = baseURL;
  if (development) {
    const { startDevServer } = await import('../../../web/test/dev-server.js');
    const vite = await startDevServer(baseURL);
    devServer = vite;
    const url = vite.resolvedUrls?.local[0];
    assert.ok(url);
    baseURL = url;
  }
  browser = await { chromium, firefox, webkit }[engine].launch();
  console.log(`[browser] ${engine} ${browser.version()}`);
}

after(async () => {
  await browser?.close();
  await devServer?.close();
  if (server?.listening) {
    await ctx.app.dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await ctx?.cleanup();
});

// Arrange the stored inventory and any intercepted responses before the
// entrance reads them. Most tests can use player() for an immediate visit.
export async function setupPlayer(
  t: TestContext,
  nickname: string,
  {
    hasTouch = false,
    navigationWorker = browser.browserType() !== webkit,
    builtAssets = false,
    saveData = false,
    locale = 'zh-CN',
  } = {},
) {
  const { cookie, userUin } = await ctx.createPlayer(nickname);
  // The service worker, compressed bundles and entry recovery exist only
  // in the production output. Keep those checks active even during a Vite run.
  const origin = builtAssets ? builtURL : baseURL;
  const context = await browser.newContext({
    baseURL: origin,
    locale,
    reducedMotion: 'reduce',
    // A controlling WebKit worker also bypasses routing for writes.
    serviceWorkers: navigationWorker ? 'allow' : 'block',
    hasTouch,
  });
  // Catch late exceptions as well as errors on a second tab. A successful
  // assertion on the final frame can hide a failure during the transition.
  const uncaught: string[] = [];
  context.on('weberror', (event) =>
    uncaught.push([event.error().message, event.error().stack].filter(Boolean).join('\n') || String(event.error())),
  );
  context.on('page', (page) => page.on('crash', () => uncaught.push('Page crashed')));
  // A lost module can leave a later assertion waiting for an unrelated control.
  // Report the browser's reason without logging asset URLs or player data.
  context.on('requestfailed', (request) => {
    const kind = request.resourceType();
    const failure = request.failure();
    if (failure && (kind === 'script' || kind === 'stylesheet')) t.diagnostic(`${kind} ${failure.errorText}`);
  });
  t.after(async () => {
    await context.close();
    assert.deepEqual(uncaught, [], 'Uncaught browser errors');
  });
  const split = cookie.indexOf('=');
  await context.addCookies([
    {
      name: cookie.slice(0, split),
      value: cookie.slice(split + 1),
      url: origin,
      httpOnly: true,
    },
  ]);
  const page = await context.newPage();
  if (saveData) {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
    });
  }
  page.setDefaultTimeout(development ? 15_000 : 8_000);
  return { page, userUin, cookie, ctx };
}

export async function enterGame(page: Page) {
  await page.goto('/');
  await page.locator('.home-layout').waitFor();
}

export async function player(...args: Parameters<typeof setupPlayer>) {
  const visitor = await setupPlayer(...args);
  await enterGame(visitor.page);
  return visitor;
}

// With a busy compositor, transitionrun can arrive after close() has
// removed data-closing. Read the actual transition when each state commits.
export function watchDialogMotion(page: Page) {
  return page.evaluateHandle(() => {
    const events: string[] = [];
    new MutationObserver((records) => {
      for (const { target } of records) {
        if (!(target instanceof HTMLDialogElement) || !target.open) continue;
        const phase = target.dataset.closing ? 'out' : 'in';
        for (const animation of target.getAnimations({ subtree: true })) {
          const { effect } = animation;
          if (!(animation instanceof CSSTransition) || !(effect instanceof KeyframeEffect) || effect.target !== target)
            continue;
          // WebKit uses an empty string for the backdrop and null for the surface.
          const pseudo = effect.pseudoElement === '' ? '::backdrop' : (effect.pseudoElement ?? '');
          events.push(`${target.classList[0]}-${phase}:${animation.transitionProperty}${pseudo}`);
        }
      }
    }).observe(document, { subtree: true, attributeFilter: ['open', 'data-closing'] });
    return events;
  });
}

// Both the cold preload and a regular refresh carry a collection body.
export const isAlbumRequest = (url: URL) => url.pathname === '/api/collection';

// Forward a real request but control when the page receives its result.
export async function holdResponse(page: Page, path: Parameters<Page['route']>[0], { holdAllReads = false } = {}) {
  const committed = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  await page.route(
    path,
    async (route) => {
      const response = await route.fetch().catch((error: unknown) => {
        committed.reject(error);
        return null;
      });
      if (!response) return route.abort();
      committed.resolve(response.status());
      await release.promise;
      return route.fulfill({ response });
    },
    // React Strict Mode remounts observers and may cancel and repeat the first read.
    holdAllReads ? {} : { times: 1 },
  );
  return { committed: committed.promise, release: release.resolve };
}

export async function chooseGiftCard(page: Page, cardId: string) {
  await page.locator('#gift-pack-card').click();
  await page.locator(`.gift-picker-dialog[open] button[value="${cardId}"]`).click();
  await page.locator('.gift-picker-dialog[open]').waitFor({ state: 'hidden' });
}

export function nav(page: Page, label: string) {
  return page.locator('m3e-nav-rail m3e-nav-item').filter({ hasText: label });
}

export function button(page: Page, label: string) {
  return page.locator('m3e-button').filter({ hasText: label });
}

const tr = createTranslator('zh-CN', zhCN);

export async function seedPendingDraw(page: Page, userUin: string, count = 12, ageMs = 0) {
  const requestId = randomUUID();
  await page.evaluate(
    (pending) => {
      sessionStorage.setItem(
        `hifuu_draw_pending_v1:${pending.userUin}`,
        JSON.stringify({
          input: { packId: 'base', count: pending.count },
          requestId: pending.requestId,
          startedAt: Date.now() - pending.ageMs,
        }),
      );
    },
    { userUin, requestId, count, ageMs },
  );
  await page.reload();
  await page.locator('.app-pack-choice[aria-pressed=true]').waitFor();
  return requestId;
}

export async function retryPendingDraw(page: Page, count = 12) {
  const retry = button(page, tr('receipt.resubmit', { count }));
  assert.equal(await retry.count(), 0);
  await button(page, tr('draw.confirmPrevious')).click();
  await retry.click();
}

export async function expectDrawRecorded(page: Page, userUin: string, count: number) {
  await button(page, tr('draw.confirmPrevious')).waitFor({ state: 'detached' });
  assert.equal(await page.evaluate((uin) => sessionStorage.getItem(`hifuu_draw_pending_v1:${uin}`), userUin), null);
  await page.getByRole('button', { name: tr('results.title') }).click();
  await page.locator('.result-history-item').getByText(tr('draw.cardCount', { count }), { exact: true }).waitFor();
}
