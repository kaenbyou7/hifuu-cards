import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CRAFT_RULE_BY_SHELF, MARKET_INTERVAL_MS, WEEKLY_RESTOCK } from '@hifuu/shared';
import type { Locator, Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, chooseGiftCard, enterGame, holdResponse, nav, player, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

function watch(page: Page, path: string) {
  let count = 0;
  page.on('request', (request) => {
    if (request.url().endsWith(path)) count++;
  });
  return () => count;
}

async function activateTwice(trigger: Locator) {
  await trigger.evaluate((el) => {
    if (!(el instanceof HTMLElement)) throw new Error('Missing control');
    el.click();
    el.click();
  });
}

// Use event time so a slow CI host can still exercise a pair of taps
// 125ms apart with a completed refresh between them. Some touch UAs
// report detail=1 on both clicks.
const tapAtTime = (el: Locator, at: number) =>
  el.evaluate((node, time) => {
    const event = new MouseEvent('click', { bubbles: true, detail: 1 });
    Object.defineProperty(event, 'timeStamp', { value: time });
    node.dispatchEvent(event);
  }, at);

async function home(page: Page) {
  await nav(page, tr('nav.draw')).click();
  await page.locator('.home-layout').waitFor();
}

for (const secure of [true, false]) {
  test(`lost gift responses reuse a UUID without persisting the code (Web Crypto ${secure})`, async (t) => {
    const { page } = await player(t, secure ? '重载核销' : '本地核销');
    if (!secure)
      await page.evaluate(() => {
        Object.defineProperty(crypto, 'randomUUID', { value: undefined });
        Object.defineProperty(crypto, 'subtle', { value: undefined });
      });
    const code = 'HIFUU-2345-6789-ZZZZ';
    const path = '**/api/gifts/redeem';
    const stored = () => page.evaluate(() => sessionStorage.getItem('hifuu_pending_inventory_operations'));
    const requests: string[] = [];
    await page.route(
      path,
      (route) => {
        requests.push(route.request().postDataJSON().requestId);
        if (secure && requests.length === 2) {
          // This looks like an API rejection but the code and status disagree.
          return route.fulfill({ status: 429, json: { ok: false, error: { code: 'INVALID_INPUT' } } });
        }
        return route.abort();
      },
      { times: 2 },
    );
    await nav(page, tr('nav.gifts')).click();
    const input = page.locator('#gift-redeem-input');
    await input.fill(code);
    await input.press('Enter');
    await page
      .locator('m3e-snackbar')
      .filter({ hasText: tr('network.giftUnconfirmed') })
      .waitFor();
    await page
      .locator('.result-history-item')
      .filter({ hasText: tr('network.giftUnconfirmed') })
      .waitFor({ state: 'attached' });
    await page
      .locator('output')
      .filter({ hasText: tr('receipt.retryHint') })
      .waitFor();
    const id = requests[0];
    assert.ok(id);
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.deepEqual(requests, [id, id]);
    if (secure) {
      const saved = await stored();
      assert.ok(saved && !saved.includes('ZZZZ'));
      const keys = Object.keys(JSON.parse(saved));
      assert.equal(keys.length, 1);
      assert.match(keys[0]!, /^[0-9a-f]{64}$/);
      await page.reload();
      await input.fill(code);
    } else assert.equal(await stored(), null);
    const [check] = await Promise.all([
      page.waitForResponse(`**/api/receipts/gift-redeem/${id}`),
      button(page, tr('receipt.check')).click(),
    ]);
    assert.deepEqual((await check.json()).data, { status: 'unknown' });
    assert.equal(requests.length, 2);
    const [result] = await Promise.all([page.waitForResponse(path), input.press('Enter')]);
    assert.equal(result.request().postDataJSON().requestId, id);
    assert.equal(result.status(), 404);
    await page.waitForFunction(() => !sessionStorage.getItem('hifuu_pending_inventory_operations'));
  });
}

test('a lost chest reply is reconciled off screen before the next identical claim', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '领奖回执');
  const grant = (level: number) =>
    ctx.sqlite.prepare('UPDATE users SET level = ?, chests = 1 WHERE uin = ?').run(level, userUin);
  grant(10);
  await enterGame(page);
  const chest = page.getByRole('button', { name: tr('chest.badge', { count: 1 }), exact: true });
  const path = '**/api/gacha/chest/open';
  const ids: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/gacha/chest/open')) ids.push(request.postDataJSON().requestId);
  });
  const paid = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  await page.route(
    path,
    async (route) => {
      paid.resolve((await route.fetch()).status());
      await release.promise;
      await route.fulfill({ status: 504 });
    },
    { times: 1 },
  );
  try {
    await chest.click();
    assert.equal(await paid.promise, 200);
    await nav(page, tr('nav.market')).click();
    await page.locator('.market-page').waitFor();
  } finally {
    release.resolve();
  }
  const history = page.locator('.result-history-item');
  await history.filter({ hasText: tr('network.chestUnconfirmed') }).waitFor({ state: 'attached' });
  await history
    .filter({ hasText: tr('receipt.confirmed', { action: tr('chest.claimOneAria') }) })
    .waitFor({ state: 'attached' });
  assert.equal(ids.length, 1);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('hifuu_pending_inventory_operations')), null);
  grant(20);
  await page.reload();
  await home(page);
  const [second] = await Promise.all([page.waitForResponse(path), chest.click()]);
  assert.equal((await second.json()).data.user.level, 20);
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
  assert.equal(ctx.sqlite.prepare('SELECT chests FROM users WHERE uin=?').pluck().get(userUin), 0);
  assert.equal(
    ctx.sqlite
      .prepare("SELECT COUNT(*) FROM mutation_results WHERE user_uin=? AND action='open-chest'")
      .pluck()
      .get(userUin),
    2,
  );
});

test('#4 failed gift redemption while hidden releases the lock for another Enter', async (t) => {
  const { page } = await player(t, '核销失败切页');
  const gifts = nav(page, tr('nav.gifts'));
  const input = page.locator('#gift-redeem-input');
  await gifts.click();
  await input.fill('HIFUU-2345-6789-ZZZZ');
  const path = '/api/gifts/redeem';
  const count = watch(page, path);
  const held = await holdResponse(page, `**${path}`);
  try {
    await input.press('Enter');
    assert.equal(await held.committed, 404);
    await input.press('Enter');
    await home(page);
    await page.waitForTimeout(1200);
    const response = page.waitForResponse(`**${path}`);
    held.release();
    await (await response).finished();
    assert.equal(count(), 1);
    assert.equal(
      await page
        .locator('m3e-snackbar')
        .filter({ hasText: tr('errors.giftNotFound') })
        .count(),
      0,
    );
  } finally {
    held.release();
  }
  await gifts.click();
  await button(page, tr('gifts.redeemAction')).waitFor();
  const [second] = await Promise.all([page.waitForResponse(`**${path}`), input.press('Enter')]);
  assert.equal(second.status(), 404);
  assert.equal(count(), 2);
});

test('a committed exchange with a lost reply and a double click spends one base pack', async (t) => {
  const { page, ctx, userUin } = await player(t, '兑换丢包');
  const stock = () =>
    ctx.sqlite
      .prepare<[string], { quantity: number }>("SELECT quantity FROM user_packs WHERE pack_id='base' AND user_uin=?")
      .get(userUin)!.quantity;
  const before = stock();
  await nav(page, tr('nav.market')).click();
  await page.locator('.market-showcase [role=button]').first().click();
  const path = '**/api/market/exchange';
  const ids: string[] = [];
  page.on('request', (req) => {
    if (req.url().endsWith('/api/market/exchange')) ids.push(req.postDataJSON().requestId);
  });
  const committed = Promise.withResolvers<unknown>();
  await page.route(
    path,
    async (route) => {
      const paid = await route.fetch();
      committed.resolve(await paid.json());
      await route.abort();
    },
    { times: 1 },
  );
  const [reply] = await Promise.all([page.waitForResponse(path), activateTwice(page.locator('#market-exchange'))]);
  assert.equal(reply.status(), 200);
  assert.deepEqual(await reply.json(), await committed.promise);
  assert.equal(ids.length, 2);
  assert.equal(ids[0], ids[1]);
  assert.equal(stock(), before - 1);
  assert.equal(
    ctx.sqlite
      .prepare("SELECT count(*) FROM mutation_results WHERE action='market-exchange' AND user_uin=?")
      .pluck()
      .get(userUin),
    1,
  );
  await page.waitForFunction(() => !sessionStorage.getItem('hifuu_pending_inventory_operations'));
});

test('#4 returning before a batch exchange settles still prevents duplicates and allows the next slot', async (t) => {
  let now = (Math.floor(Date.now() / MARKET_INTERVAL_MS) + 0.5) * MARKET_INTERVAL_MS;
  t.mock.method(Date, 'now', () => now);
  const { page } = await player(t, '批领换期');
  const market = nav(page, tr('nav.market'));
  await market.click();
  const choices = page.locator('.market-showcase [role=button]');
  const claim = page.locator('#market-exchange');
  await choices.nth(0).click();
  await choices.nth(1).click();
  const path = '/api/market/exchange';
  const count = watch(page, path);
  const held = await holdResponse(page, `**${path}`);
  try {
    // Roll over after painting to exercise the conflict and its automatic shelf refresh.
    now += MARKET_INTERVAL_MS;
    await activateTwice(claim);
    assert.equal(await held.committed, 409);
    await home(page);
    await market.click();
    await activateTwice(claim);
    const refreshed = page.waitForResponse('**/api/market');
    held.release();
    await refreshed;
  } finally {
    held.release();
  }
  await page.locator('.market-showcase [role=button]:not([aria-disabled=true])').first().waitFor();
  assert.equal(await page.locator('.market-showcase [aria-pressed=true]').count(), 0);
  await choices.nth(0).click();
  await choices.nth(1).click();
  const [ok] = await Promise.all([page.waitForResponse(`**${path}`), claim.click()]);
  assert.equal((await ok.json()).data.baseSpent, 2);
  assert.equal(ok.status(), 200);
  assert.equal(count(), 2);
});

test('double tapping a mobile market choice cannot move checkout under the finger or spend a pack', async (t) => {
  const { page, ctx, userUin } = await player(t, '快速选款', { hasTouch: true });
  const stock = () =>
    ctx.sqlite.prepare("SELECT quantity FROM user_packs WHERE user_uin=? AND pack_id='base'").pluck().get(userUin);
  const original = stock();
  const orders = watch(page, '/api/market/exchange');
  await page.setViewportSize({ width: 320, height: 630 });
  await page
    .locator('.app-mobile-nav m3e-nav-item')
    .filter({ hasText: tr('nav.market') })
    .tap();
  const right = page.locator('.market-showcase [role=button]').nth(1);
  const checkout = page.locator('#market-exchange');
  await right.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const geometry = () =>
    checkout.evaluate((el) => {
      const { top, left, bottom } = el.getBoundingClientRect();
      const edge = document.querySelector('.app-mobile-nav m3e-nav-bar')!.getBoundingClientRect().top;
      return { top, left, bottom, edge };
    });
  const initial = await geometry();
  const card = await right.boundingBox();
  assert.ok(card);
  const x = Math.round(card.x + card.width * 0.65);
  const y = Math.round(Math.min(initial.top - 32, card.y + card.height - 26));
  assert.ok(y > card.y);
  await page.touchscreen.tap(x, y);
  await page.locator('.market-showcase [aria-pressed=true]').waitFor();
  const selected = await geometry();
  assert.ok(selected.bottom <= selected.edge);
  assert.ok(Math.abs(selected.top - initial.top) <= 1 && Math.abs(selected.left - initial.left) <= 1);
  await page.touchscreen.tap(x, y);
  assert.equal(await right.getAttribute('aria-pressed'), 'false');
  assert.equal(orders(), 0);
  assert.equal(stock(), original);
  await page.touchscreen.tap(x, y);
  const [confirmed] = await Promise.all([page.waitForResponse('**/api/market/exchange'), checkout.tap()]);
  assert.equal(confirmed.status(), 200);
  assert.equal(orders(), 1);
  assert.equal(stock(), Number(original) - 1);
});

test('market restock from zero spends only shards, then a manual choice spends only the credited pack', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '空包补给', { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  ctx.sqlite.prepare("UPDATE user_packs SET quantity=0 WHERE user_uin=? AND pack_id='base'").run(userUin);
  ctx.sqlite.prepare('UPDATE users SET shards=? WHERE uin=?').run(WEEKLY_RESTOCK.costShards, userUin);
  await enterGame(page);
  const stock = () =>
    ctx.sqlite.prepare("SELECT quantity FROM user_packs WHERE user_uin=? AND pack_id='base'").pluck().get(userUin);
  const restock = page.locator('#market-restock');
  const exchange = page.locator('#market-exchange');
  const themes = page.locator('.market-showcase [role=button]');
  const purchases = watch(page, '/api/market/restock');
  const orders = watch(page, '/api/market/exchange');
  await page
    .locator('.app-mobile-nav m3e-nav-item')
    .filter({ hasText: tr('nav.market') })
    .tap();
  await restock.waitFor();
  assert.equal(await themes.count(), 0);
  assert.equal(await page.locator('.market-page .market-grid').last().locator('[role=button]').count(), 0);
  const [result] = await Promise.all([page.waitForResponse('**/api/market/restock'), activateTwice(restock)]);
  assert.equal(result.status(), 200);
  assert.equal((await result.json()).data.user.shards, 0);
  await themes.first().waitFor();
  assert.equal(stock(), 1);
  assert.equal(purchases(), 1);
  await page
    .getByText(
      tr('market.weekly', {
        remaining: WEEKLY_RESTOCK.limit - 1,
        limit: WEEKLY_RESTOCK.limit,
        time: '00:00',
      }),
    )
    .waitFor();
  await activateTwice(restock);
  await page.locator('.market-showcase [role=button]:not([aria-disabled=true])').first().waitFor();
  await themes.first().tap();
  await page.locator('.market-showcase [aria-pressed=true]').waitFor();
  assert.equal(await themes.nth(1).getAttribute('aria-disabled'), 'true');
  await themes.nth(1).dispatchEvent('click');
  await themes.first().tap();
  await themes.first().and(page.locator('[aria-pressed=false]')).waitFor();
  await activateTwice(exchange);
  await themes.nth(1).tap();
  assert.equal(await exchange.evaluate((el) => el.getBoundingClientRect().bottom < window.innerHeight), true);
  assert.equal(orders(), 0);
  const [spent] = await Promise.all([page.waitForResponse('**/api/market/exchange'), exchange.tap()]);
  assert.equal(spent.status(), 200);
  assert.equal((await spent.json()).data.baseSpent, 1);
  await page.locator('.market-showcase [data-claimed=true]').waitFor();
  assert.equal(stock(), 0);
  assert.equal(orders(), 1);
  assert.equal(purchases(), 1);
  assert.equal(await themes.count(), 0);
});

test('#4 gift pack and cancel share a lock that survives hiding and releases on settlement', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '打包撤回切页');
  const id = ctx.seed.cards[0]!.id;
  await ctx.mintCopies(userUin, id, 3);
  await enterGame(page);
  const gifts = nav(page, tr('nav.gifts'));
  await gifts.click();
  await chooseGiftCard(page, id);
  const generate = button(page, tr('gifts.generate'));
  const retract = button(page, tr('gifts.retract'));
  const packs = watch(page, '/api/gifts/pack');
  const cancels = watch(page, '/cancel');
  for (const [trigger, path, status] of [
    [generate, '**/api/gifts/pack', 201],
    [retract, '**/api/gifts/cancel', 200],
  ] as const) {
    const held = await holdResponse(page, path);
    try {
      await trigger.waitFor();
      await activateTwice(trigger);
      assert.equal(await held.committed, status);
      await home(page);
      const updated = page.waitForResponse('**/api/auth/session');
      held.release();
      await updated;
    } finally {
      held.release();
    }
    await gifts.click();
  }
  await page.getByText(tr('gifts.emptyPending')).waitFor();
  await chooseGiftCard(page, id);
  await generate.click();
  await retract.waitFor();
  assert.deepEqual([packs(), cancels()], [2, 1]);
});

test('#4 favorite and chest writes can be repeated after their results arrive off screen', async (t) => {
  const { page, ctx, userUin } = await player(t, '星标与奖励切页');
  const cardId = ctx.seed.cards[0]!.id;
  await ctx.mintCopies(userUin, cardId, 1);
  const replenish = () => ctx.sqlite.prepare('UPDATE users SET level = 50, chests = 1 WHERE uin = ?').run(userUin);
  replenish();
  await page.reload();
  const chest = page.getByRole('button', { name: tr('chest.badge', { count: 1 }), exact: true });
  const chestPath = '**/api/gacha/chest/open';
  const count = watch(page, '/api/gacha/chest/open');
  const held = await holdResponse(page, chestPath);
  try {
    await activateTwice(chest);
    assert.equal(await held.committed, 200);
    await nav(page, tr('nav.collection')).click();
    await page.locator('button[data-collection-index]').waitFor();
    replenish();
    const updated = page.waitForResponse('**/api/auth/session');
    held.release();
    await updated;
  } finally {
    held.release();
  }
  await home(page);
  // Another tab can earn a second reward after this tab rendered one.
  // A single-claim action must leave the unseen one available.
  ctx.sqlite.prepare('UPDATE users SET level = 60, chests = 2 WHERE uin = ?').run(userUin);
  const [granted] = await Promise.all([page.waitForResponse(chestPath), chest.click()]);
  assert.equal(granted.request().postDataJSON().mode, 'one');
  assert.equal((await granted.json()).data.user.chests, 1);
  assert.equal(count(), 2);

  await nav(page, tr('nav.collection')).click();
  const card = page.locator('button[data-collection-index]');
  await card.click();
  const favPath = '**/api/collection/*/favorite';
  const stars = watch(page, '/favorite');
  const star = await holdResponse(page, favPath);
  try {
    await page.locator(`dialog:modal m3e-icon-button[aria-label="${tr('card.addFavorite')}"]`).click();
    assert.equal(await star.committed, 200);
    await page.goBack();
    await page.locator('.collection-dialog:modal').waitFor({ state: 'hidden' });
    await page.goBack();
    await page.locator('.home-layout').waitFor();
    const updated = page.waitForResponse(favPath);
    star.release();
    await (await updated).finished();
  } finally {
    star.release();
  }
  await page.goForward();
  await card.click();
  await Promise.all([
    page.waitForResponse(favPath),
    page.locator(`dialog:modal m3e-icon-button[aria-label="${tr('card.removeFavorite')}"]`).click(),
  ]);
  assert.equal(stars(), 2);
});

test('an unreachable receipt stops a second purchase until the previous payment is reconciled', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '重铸断流');
  const cost = CRAFT_RULE_BY_SHELF.normal.costShards;
  ctx.sqlite.prepare('UPDATE users SET shards=? WHERE uin=?').run(3 * cost, userUin);
  const balance = () => ctx.sqlite.prepare('SELECT shards FROM users WHERE uin=?').pluck().get(userUin);
  await enterGame(page);
  await nav(page, tr('nav.market')).click();
  const item = page.locator('.market-grid').last().locator('[data-shelf=normal][role=button]').first();
  const path = '**/api/market/craft';
  const receipt = '**/api/receipts/craft-pack/*';
  const writes = watch(page, '/api/market/craft');
  await page.route(
    path,
    async (route) => {
      assert.equal((await route.fetch()).status(), 200);
      await route.fulfill({ status: 504 });
    },
    { times: 1 },
  );
  await page.route(receipt, (route) => route.fulfill({ status: 503 }), { times: 2 });
  const [first] = await Promise.all([page.waitForRequest(path), item.click()]);
  await page
    .locator('output')
    .filter({ hasText: tr('receipt.lookupFailed') })
    .waitFor();
  const ready = item.and(page.locator(':not([aria-disabled=true])'));
  const [failed] = await Promise.all([page.waitForResponse(receipt), ready.click()]);
  assert.equal(failed.status(), 503);
  assert.equal(writes(), 1);
  const [found] = await Promise.all([page.waitForResponse(receipt), ready.click()]);
  assert.deepEqual((await found.json()).data, { status: 'committed' });
  await button(page, tr('receipt.check')).waitFor({ state: 'detached' });
  assert.equal(writes(), 1);
  assert.equal(balance(), 2 * cost);
  const [next] = await Promise.all([page.waitForResponse(path), ready.click()]);
  assert.equal(next.status(), 200);
  assert.notEqual(next.request().postDataJSON().requestId, first.postDataJSON().requestId);
  assert.equal(balance(), cost);
  assert.equal(writes(), 2);
});

test('a fast reply cannot turn a double tap into two direct purchases', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '连续重铸');
  const cost = CRAFT_RULE_BY_SHELF.normal.costShards;
  ctx.sqlite.prepare('UPDATE users SET shards=1000 WHERE uin=?').run(userUin);
  await enterGame(page);
  await nav(page, tr('nav.market')).click();
  const items = page.locator('.market-grid').last().locator('[data-shelf=normal][role=button]');
  await items.first().waitFor();
  const restock = page.locator('#market-restock');
  const crafts = watch(page, '/api/market/craft');
  const refills = watch(page, '/api/market/restock');

  async function buy(el: Locator, at: number) {
    const [response] = await Promise.all([page.waitForResponse('**/api/market'), tapAtTime(el, at)]);
    await response.finished();
    await page.locator('.market-showcase [role=button]:not([aria-disabled=true])').first().waitFor();
  }
  await buy(items.first(), 1000);
  await tapAtTime(items.first(), 1125);
  await buy(items.nth(1), 1200);
  await buy(items.nth(1), 1600);
  await buy(restock, 1700);
  await tapAtTime(restock, 1825);
  await buy(restock, 2100);
  assert.equal(crafts(), 3);
  assert.equal(refills(), 2);
  assert.equal(
    ctx.sqlite.prepare('SELECT shards FROM users WHERE uin=?').pluck().get(userUin),
    1000 - 3 * cost - 2 * WEEKLY_RESTOCK.costShards,
  );
});

test('F2 crafting retains keyboard focus and moves it only when the option becomes unavailable', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '兑换焦点');
  const cost = CRAFT_RULE_BY_SHELF.normal.costShards;
  ctx.sqlite.prepare('UPDATE users SET shards=? WHERE uin=?').run(2 * cost, userUin);
  await enterGame(page);
  await nav(page, tr('nav.market')).click();
  const item = page.locator('.market-grid').last().locator('[data-shelf=normal]').first();
  const path = '**/api/market/craft';
  const count = watch(page, '/api/market/craft');
  const held = await holdResponse(page, path);
  try {
    await item.waitFor();
    await item.focus();
    await Promise.all([page.waitForRequest(path), page.keyboard.press('Enter')]);
    assert.equal(await held.committed, 200);
    // The server may commit before React paints the mutation's pending state.
    // Keep the response held until the same control has rendered that state.
    await item.and(page.locator('[aria-busy=true]')).waitFor();
    assert.equal(await item.getAttribute('role'), 'button');
    assert.equal(await item.getAttribute('aria-disabled'), 'true');
    assert.ok(await item.evaluate((el) => el.matches(':focus-within')));
    await page.keyboard.press('Enter');
    await activateTwice(item);
    const refreshed = page.waitForResponse('**/api/market');
    held.release();
    await refreshed;
  } finally {
    held.release();
  }
  await page.waitForFunction(() => !document.querySelector('.market-pack-card[aria-busy=true]'));
  assert.ok(await item.evaluate((el) => el.matches(':focus-within')));
  assert.equal(count(), 1);
  await Promise.all([page.waitForResponse(path), page.keyboard.press('Enter')]);
  await page.waitForFunction(() => document.activeElement?.matches('.market-page m3e-heading[tabindex="-1"]'));
  assert.equal(count(), 2);
});

test('#4 F2 a hidden exchange leaves focus alone and selling out moves focus to an available pack', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '切页兑换');
  const { normal, gold } = CRAFT_RULE_BY_SHELF;
  ctx.sqlite.prepare('UPDATE users SET shards=? WHERE uin=?').run(gold.costShards + 2 * normal.costShards, userUin);
  await enterGame(page);
  const market = nav(page, tr('nav.market'));
  await market.click();
  const catalog = page.locator('.market-grid').last();
  const path = '**/api/market/craft';
  const held = await holdResponse(page, path);
  try {
    await catalog.locator('[data-shelf=normal]').first().click();
    assert.equal(await held.committed, 200);
    await home(page);
    const homeTab = nav(page, tr('nav.draw'));
    await homeTab.focus();
    const refreshed = page.waitForResponse('**/api/auth/session');
    held.release();
    await refreshed;
    assert.ok(await homeTab.evaluate((el) => el.matches(':focus-within')));
  } finally {
    held.release();
  }
  await market.click();
  const lastGold = catalog.locator('[data-shelf=gold][role=button]').first();
  await lastGold.waitFor();
  await lastGold.focus();
  const [response] = await Promise.all([page.waitForResponse(path), page.keyboard.press('Enter')]);
  assert.equal(response.status(), 200);
  await lastGold.waitFor({ state: 'hidden' });
  await catalog.locator('[role=button]:focus-within').waitFor();
});
