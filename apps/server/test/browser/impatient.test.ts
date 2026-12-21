import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { holdResponse, nav, player } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

test('one delayed session check reveals the complete invited form and repeated confirmation creates once', async (t) => {
  const { page } = await player(t, '延迟邀请', { navigationWorker: false, builtAssets: true });
  await page.context().clearCookies();
  await page.setViewportSize({ width: 360, height: 740 });
  const session = Promise.withResolvers<void>();
  const waiting = page.waitForRequest('**/api/auth/session');
  const visits: string[] = [];
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith('/api/auth/')) visits.push(path);
  });
  await page.route(
    '**/api/auth/session',
    async (route) => {
      await session.promise;
      await route.fulfill({ json: { ok: true, data: { user: null, passcodeRequired: true } } });
    },
    { times: 1 },
  );
  const nickname = page.locator('#login-nickname');
  try {
    await page.goto('/?open=1#key=invite%2Bkey');
    await waiting;
    assert.equal(await nickname.count(), 0);
    assert.equal(new URL(page.url()).hash, '');
  } finally {
    session.resolve();
  }
  await nickname.waitFor();
  assert.equal(await page.locator('#login-group-passcode').inputValue(), 'invite+key');
  assert.deepEqual(visits, ['/api/auth/session']);
  await nickname.fill('受邀访客');
  const pin = page.locator('#login-pin');
  await pin.fill('１２3四4');
  // Pasting another invitation into an open tab may navigate the
  // fragment only. No reload, no second session check and no lost PIN.
  await page.evaluate(() => {
    location.hash = 'key=second%23invite';
  });
  await page.waitForFunction(() => !location.hash);
  assert.equal(await page.locator('#login-group-passcode').inputValue(), 'second#invite');
  assert.equal(await nickname.inputValue(), '受邀访客');
  assert.equal(await pin.inputValue(), '1234');
  await page.locator('#login-submit-btn').click();
  const confirm = page.locator('#login-create-btn');
  await confirm.waitFor();
  const creation = await holdResponse(page, '**/api/auth/login');
  try {
    await confirm.evaluate((el) => {
      for (let i = 0; i < 9; i++) (el as HTMLElement).click();
    });
    assert.equal(await creation.committed, 200);
    assert.deepEqual(visits, ['/api/auth/session', '/api/auth/login', '/api/auth/login']);
  } finally {
    creation.release();
  }
  await page.locator('.home-layout').waitFor();
});

test('an interrupted navigation keeps the retained panel still and Back skips the unseen destination', async (t) => {
  const { page } = await player(t, '反复切换', { saveData: true });
  await page.setViewportSize({ width: 850, height: 510 });
  await nav(page, tr('nav.collection')).click();
  await page.locator('.collection-filters').waitFor();
  const scroller = page.locator('#app-scroll-region');
  const y = await scroller.evaluate((el) => {
    el.scrollTop = 140;
    return el.scrollTop;
  });
  assert.ok(y > 40);
  const market = await holdResponse(page, '**/api/market');
  try {
    await nav(page, tr('nav.market')).click();
    assert.equal(await market.committed, 200);
    await page.locator('main[inert]').waitFor();
    await nav(page, tr('nav.market')).click();
    assert.equal(await scroller.evaluate((el) => el.scrollTop), y);
    await nav(page, tr('nav.gifts')).click();
    await page.locator('.gift-page').waitFor();
    market.release();
    await page.goBack();
    await page.locator('.app-tab-panel[data-active=true] .collection-filters').waitFor();
    assert.equal(await scroller.evaluate((el) => el.scrollTop), y);
    await page.goForward();
    await page.locator('.gift-page').waitFor();
  } finally {
    market.release();
  }
});

test('a slow destination names itself and lets a phone user stay without losing position or downloading twice', async (t) => {
  const { page } = await player(t, '暂时不去', { saveData: true, hasTouch: true, navigationWorker: false });
  await page.setViewportSize({ width: 320, height: 568 });
  const tray = page.locator('#app-scroll-region');
  const pack = await page.locator('.sealed-pack [data-renderer]').elementHandle();
  assert.ok(pack);
  const y = await tray.evaluate((el) => {
    el.scrollTop = 180;
    return el.scrollTop;
  });
  assert.ok(y > 100);
  const album = await holdResponse(page, '**/api/collection', { holdAllReads: true });
  let reads = 0;
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/api/collection') reads++;
  });
  const tabs = page.locator('.app-mobile-nav m3e-nav-item');
  const collection = tabs.filter({ hasText: tr('nav.collection') });
  try {
    await collection.tap();
    assert.equal(await album.committed, 200);
    const pending = page.locator('.app-nav-wait');
    const stay = pending.locator('m3e-button');
    await stay.waitFor();
    assert.equal(await pending.locator('output').innerText(), tr('app.loading', { name: tr('nav.collectionTitle') }));
    assert.equal(await stay.innerText(), tr('app.stayHere'));
    const top = (await page.locator('.app-top-bar').boundingBox())!;
    const action = (await stay.boundingBox())!;
    assert.ok(action.y >= top.y + top.height - 1);
    assert.ok(action.x >= 0 && action.x + action.width <= 320);
    assert.equal(await tray.evaluate((el) => el.scrollTop), y);
    const pop = page.evaluate(
      () => new Promise((resolve) => window.addEventListener('popstate', () => resolve(true), { once: true })),
    );
    await stay.tap();
    await pop;
    await page.locator('main:not([inert]) .sealed-pack').waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-current') === 'page');
    assert.equal(await tray.evaluate((el) => el.scrollTop), y);
    assert.ok(await pack.evaluate((el) => el.isConnected));
    await collection.tap();
    album.release();
    await page.locator('#collection-search').waitFor();
    assert.equal(reads, 1);
    assert.equal(await pending.count(), 0);
  } finally {
    album.release();
  }
});

test('returning to the displayed tab during a slow navigation cancels it exactly once', async (t) => {
  const { page } = await player(t, '撤销导航', { saveData: true });
  const market = await holdResponse(page, '**/api/market');
  const active = page.locator('main:not([inert]) .sealed-pack');
  const first = await active.elementHandle();
  try {
    await nav(page, tr('nav.market')).click();
    assert.equal(await market.committed, 200);
    await page.locator('main[inert]').waitFor();
    const pop = page.evaluate(
      () => new Promise((resolve) => window.addEventListener('popstate', () => resolve(true), { once: true })),
    );
    await nav(page, tr('nav.draw')).evaluate((el) => {
      for (let index = 0; index < 8; index++) (el as HTMLElement).click();
    });
    await pop;
    await active.waitFor();
  } finally {
    market.release();
  }
  await nav(page, tr('nav.gifts')).click();
  await page.locator('.gift-page').waitFor();
  await page.goBack();
  await active.waitFor();
  assert.equal(await first.evaluate((el) => el.isConnected), true);
  assert.equal(await page.locator('dialog:modal').count(), 0);
});

test('repeated sign-out sends one request and a failed background session check preserves typed credentials', async (t) => {
  const { page } = await player(t, '重复退出');
  const logout = await holdResponse(page, '**/api/auth/logout');
  let calls = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/api/auth/logout')) calls++;
  });
  try {
    await page.locator('#rail-utility-logout').evaluate((el) => {
      for (let index = 0; index < 12; index++) (el as HTMLElement).click();
    });
    assert.equal(await logout.committed, 200);
    assert.equal(calls, 1);
  } finally {
    logout.release();
  }
  const name = page.locator('#login-nickname');
  const pin = page.locator('#login-pin');
  await name.fill('未提交昵称');
  await pin.fill('3109');
  const path = '**/api/auth/session';
  await page.route(path, (route) => route.fulfill({ status: 503, body: 'Temporary outage' }));
  await page.context().setOffline(true);
  const [failure] = await Promise.all([page.waitForResponse(path), page.context().setOffline(false)]);
  await failure.finished();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await name.isVisible(), true);
  assert.equal(await name.inputValue(), '未提交昵称');
  assert.equal(await pin.inputValue(), '3109');
  await page.unroute(path);
  assert.equal(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage]).includes('3109')), false);
});
