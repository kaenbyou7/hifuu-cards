import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { getRequestListener } from '@hono/node-server';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { enUS } from '../../../web/src/i18n/locales/en-US.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { THEME_KEY } from '../../../web/src/theme/palettes.js';
import { player } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

test('an offline reload with a controlling service worker can return to the original inventory without a write', async (t) => {
  const { page, userUin, ctx } = await player(t, '离线重载', { navigationWorker: true, builtAssets: true });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
  let writes = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/gacha/open')) writes++;
  });
  const currentStock = () =>
    ctx.sqlite.prepare('SELECT quantity FROM user_packs WHERE user_uin=? AND pack_id=?').pluck().get(userUin, 'base');
  const before = currentStock();
  await page.context().setOffline(true);
  try {
    await page.reload();
    await page.getByText(tr('app.retryConnection'), { exact: true }).first().waitFor();
    assert.equal(await page.locator('#draw-single').count(), 0);
  } finally {
    await page.context().setOffline(false);
  }
  // A cached document can show the app’s retry button instead of the worker’s static page.
  const retry = page.getByRole('button', { name: tr('app.retryConnection') });
  await retry.click();
  await page.locator('.sealed-pack [data-renderer]').waitFor();
  assert.equal(currentStock(), before);
  assert.equal(writes, 0);
});

test('the offline entry keeps its scheme, touch target and invitation until the actual app retries', async (t) => {
  const { page, ctx } = await player(t, '离线邀请', { navigationWorker: true, builtAssets: true });
  // Firefox can still reach the worker's origin under simulated offline mode.
  // Drop connections to a separate local origin without disturbing other pages.
  let reachable = true;
  const serve = getRequestListener((request) =>
    new URL(request.url).pathname === '/api/auth/session'
      ? Response.json({ ok: true, data: { user: null, passcodeRequired: true } })
      : ctx.app.fetch(request),
  );
  const origin = createServer((req, res) => {
    if (!reachable) req.destroy();
    else void serve(req, res);
  });
  t.after(() => {
    origin.close();
    origin.closeAllConnections();
  });
  origin.listen(0, '127.0.0.1');
  await once(origin, 'listening');
  const address = origin.address();
  assert(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}`;
  await page.goto(url);
  await page.locator('#login-group-passcode').waitFor();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
  const en = createTranslator('en-US', enUS);
  await page.getByRole('button', { name: tr('language.switch') }).click();
  await page.getByRole('menuitemradio', { name: en('language.name'), exact: true }).click();
  await page.locator('html[lang="en-US"] #login-group-passcode').waitFor();
  assert.equal(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL), `${url}/sw.js`);
  for (const [path, theme] of [
    ['/', 'dark'],
    ['/index.html', 'light'],
  ] as const) {
    await page.evaluate(({ key, theme: scheme }) => localStorage.setItem(key, scheme), { key: THEME_KEY, theme });
    const tab = await page.context().newPage();
    await tab.setViewportSize({ width: 320, height: 528 });
    await tab.emulateMedia({ colorScheme: theme === 'dark' ? 'light' : 'dark' });
    reachable = false;
    try {
      // Use a distinct URL to avoid the HTTP cache.
      const response = await tab.goto(`${url}${path}?offline=${theme}#key=hello%2Bfriend`);
      assert.equal(response?.status(), 503);
      assert.equal(response?.headers()['cache-control'], 'no-store');
      assert.match(response?.headers()['content-security-policy'] ?? '', /script-src 'sha256-/);
      assert.equal(await tab.locator('html').getAttribute('lang'), 'en-US');
      assert.equal(await tab.title(), en('network.offlineTitle', { name: en('brand.name') }));
      const retry = tab.getByRole('button', { name: en('app.retryConnection') });
      await retry.waitFor();
      assert.equal(await tab.evaluate(() => getComputedStyle(document.documentElement).colorScheme), theme);
      assert.ok((await retry.boundingBox())!.height >= 48);
      assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth), 320);
      await tab.setViewportSize({ width: 294, height: 248 });
      await retry.evaluate((button) => {
        document.documentElement.style.fontSize = '200%';
        button.textContent = button.textContent?.repeat(5) ?? '';
      });
      await retry.scrollIntoViewIfNeeded();
      const box = await retry.boundingBox();
      assert(box && box.y >= -1 && box.y + box.height <= 249);
      assert(
        await retry.evaluate((button) => {
          const host = button.closest('main')!;
          return (
            button.scrollHeight <= button.clientHeight + 1 &&
            button.scrollWidth <= button.clientWidth + 1 &&
            host.scrollWidth <= host.clientWidth + 1
          );
        }),
      );
      await retry.evaluate((button, label) => {
        button.textContent = label;
      }, en('app.retryConnection'));
    } finally {
      reachable = true;
    }
    await Promise.all([
      tab.waitForEvent('domcontentloaded'),
      tab.getByRole('button', { name: en('app.retryConnection') }).click(),
    ]);
    assert.equal(await tab.locator('#login-group-passcode').inputValue(), 'hello+friend');
    assert.equal(new URL(tab.url()).hash, '');
    await tab.close();
  }
});
