import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, enterGame, holdResponse, nav, player, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

test('closing a partly received archive cancels its body quietly and a fresh read can finish', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '半途合上');
  const card = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, card.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  const tile = page.locator(`#collection-card-${card.id}`);
  await tile.waitFor();
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && /AbortError|ReadableStream/.test(message.text())) errors.push(message.text());
  });
  const transfer = await page.evaluateHandle(() => {
    const fetch = window.fetch;
    const state = {
      pending: 0,
      restore() {
        window.fetch = fetch;
      },
    };
    window.fetch = async (...args) => {
      if (!String(args[0]).endsWith('/detail')) return fetch(...args);
      const response = await fetch(...args);
      const bytes = new Uint8Array(await response.arrayBuffer());
      return new Response(
        new ReadableStream({
          start(out) {
            state.pending++;
            out.enqueue(bytes.subarray(0, 32));
          },
          cancel() {
            state.pending--;
          },
        }),
        { headers: response.headers },
      );
    };
    return state;
  });
  await tile.click();
  await page.waitForFunction((state) => state.pending > 0, transfer);
  await page.keyboard.press('Escape');
  await page.locator('.collection-dialog:modal').waitFor({ state: 'hidden' });
  await page.waitForFunction((state) => state.pending === 0, transfer);
  await transfer.evaluate((state) => state.restore());
  await transfer.dispose();
  await tile.click();
  await page.locator('.collection-dialog:modal .collection-record').waitFor();
  assert.deepEqual(errors, []);
});

test('a failed inventory refresh keeps the last album usable and retries only the failed read', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '复查图鉴');
  const first = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, first.id, 1);
  await enterGame(page);
  const collection = nav(page, tr('nav.collection'));
  await collection.click();
  const tile = page.locator(`#collection-card-${first.id}`);
  await tile.waitFor();
  // All six possible holdings fit in the initial virtual window, even
  // when the draw contains a high serial beyond the first chunk.
  await page
    .locator('#collection-options m3e-filter-chip')
    .filter({ hasText: tr('collection.ownedOnly') })
    .click();
  await nav(page, tr('nav.draw')).click();
  let writes = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/gacha/open')) writes++;
  });
  await Promise.all([page.waitForResponse('**/api/auth/session'), page.locator('#draw-single').click()]);
  await page.locator('.dealt-card[data-top=true]').waitFor();

  const path = '**/api/collection';
  await page.route(path, (route) => route.fulfill({ status: 503 }));
  await collection.click();
  await tile.waitFor();
  const warning = page.getByText(tr('network.showingPrevious'), { exact: true });
  await warning.waitFor();
  await nav(page, tr('nav.rank')).click();
  await page.locator('.rank-page').waitFor();
  await warning.waitFor({ state: 'hidden' });
  // A returning observer automatically rechecks its stale data. Wait
  // for that response before reserving the next read for the button.
  const [recheck] = await Promise.all([page.waitForResponse(path), collection.click()]);
  assert.equal(recheck.status(), 503);
  await warning.waitFor();
  const retry = button(page, tr('network.refresh'));
  await retry.and(page.locator(':not([aria-disabled=true])')).waitFor();
  await page.unroute(path);
  const pending = await holdResponse(page, path);
  try {
    await retry.click();
    assert.equal(await pending.committed, 200);
    await page.locator('.collection-chunk-stack[aria-busy=true]:not([inert])').waitFor();
    assert.ok(await tile.isVisible());
    assert.ok(await warning.isVisible());
    assert.equal(await retry.getAttribute('aria-disabled'), 'true');
    pending.release();
    await warning.waitFor({ state: 'hidden' });
    await page.locator('.collection-chunk-stack[aria-busy=false]').waitFor();
    const stock = ctx.sqlite.prepare('SELECT card_id,quantity FROM owned_cards WHERE user_uin=?').all(userUin) as {
      card_id: string;
      quantity: number;
    }[];
    assert.equal(await page.locator('button.collection-summary').count(), stock.length);
    for (const row of stock) {
      const label = tr('collection.holding', { count: row.quantity });
      assert.ok(
        (await page.locator(`#collection-card-${row.card_id} .collection-summary-statistic`).textContent())?.includes(
          label,
        ),
      );
    }
    assert.equal(writes, 1);
  } finally {
    pending.release();
  }
});

test('refresh errors in a repeat gift visit never reissue a mutation or surface on an unrelated page', async (t) => {
  const { page, ctx, userUin } = await player(t, '复查赠卡');
  const first = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, first.id, 2);
  await nav(page, tr('nav.gifts')).click();
  const picker = page.locator('#gift-pack-card');
  await picker.waitFor();
  await nav(page, tr('nav.market')).click();
  await page.locator('.market-page').waitFor();
  const path = '**/api/gifts/eligible';
  let mutations = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/gifts/')) mutations++;
  });
  await page.route(path, (route) => route.fulfill({ status: 503 }));
  await nav(page, tr('nav.gifts')).click();
  const warning = page.getByText(tr('network.showingPrevious'), { exact: true });
  await warning.waitFor();
  assert.ok(await picker.isVisible());
  await page.unroute(path);
  const [response] = await Promise.all([page.waitForResponse(path), button(page, tr('network.refresh')).click()]);
  assert.equal(response.status(), 200);
  await warning.waitFor({ state: 'hidden' });
  assert.equal(mutations, 0);
});

test('an open record refreshes its copies inside the modal without discarding the previous text', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '复查副本');
  const card = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, card.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await page.locator(`#collection-card-${card.id}`).click();
  const dialog = page.locator('dialog:modal');
  const copies = dialog.locator('.collection-copies summary');
  await copies.filter({ hasText: tr('card.ownedCodes', { count: 1 }) }).waitFor();
  const record = await dialog.locator('.collection-record').elementHandle();
  assert.ok(record);
  // A write invalidates the private archive and inventory together.
  await ctx.mintCopies(userUin, card.id, 1);
  const path = '**/api/collection/*/detail';
  await page.route(path, (route) => route.fulfill({ status: 503 }));
  await dialog.locator(`m3e-icon-button[aria-label="${tr('card.addFavorite')}"]`).click();
  const warning = dialog.getByText(tr('network.showingPrevious'));
  await warning.waitFor();
  assert.ok(await record.evaluate((e) => e.isConnected));
  assert.ok((await copies.textContent())?.includes(tr('card.ownedCodes', { count: 1 })));
  await page.unroute(path);
  await dialog
    .locator('m3e-button')
    .filter({ hasText: tr('network.refresh') })
    .click();
  await copies.filter({ hasText: tr('card.ownedCodes', { count: 2 }) }).waitFor();
  await warning.waitFor({ state: 'hidden' });
  assert.ok(await record.evaluate((e) => e.isConnected));
});

test('failed odds offer a direct retry on the selected sleeve without opening it', async (t) => {
  const { page, ctx, userUin } = await player(t, '复查概率');
  const path = '**/api/gacha/odds?*';
  await page.route(path, (route) => route.fulfill({ status: 503 }));
  await button(page, tr('draw.showOdds')).click();
  const retry = button(page, tr('common.reload'));
  await retry.waitFor();
  await page.unroute(path);
  await retry.click();
  await page.locator('.pack-odds[data-expanded=true] .odds-value').first().waitFor();
  await retry.waitFor({ state: 'hidden' });
  assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM pull_logs WHERE user_uin=?').pluck().get(userUin), 0);
});

test('an offline hint cannot lock a reachable local server or replay an inventory command', async (t) => {
  const { page, ctx, userUin } = await player(t, '本机可达');
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
  });
  // A local deployment may be usable even without Internet connectivity.
  await page.reload();
  await page.locator('#draw-single').waitFor();
  const banner = page.getByText(tr('network.offlineBanner'), { exact: true });
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await banner.waitFor();
  await button(page, tr('app.retryConnection')).click();
  await banner.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => navigator.onLine), false);

  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await banner.waitFor();
  let writes = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/gacha/open')) writes++;
  });
  const check = await holdResponse(page, '**/api/auth/me');
  try {
    await page.locator('#draw-single').click();
    assert.equal(await check.committed, 200);
    assert.equal(writes, 0);
    check.release();
    await page.locator('.dealt-card[data-top=true]').waitFor();
    await banner.waitFor({ state: 'hidden' });
    assert.equal(writes, 1);
    assert.equal(
      ctx.sqlite.prepare('SELECT quantity FROM user_packs WHERE user_uin=? AND pack_id=?').pluck().get(userUin, 'base'),
      11,
    );
  } finally {
    check.release();
  }
});

test('a read that fails after connectivity returns gets one fresh attempt without replaying writes', async (t) => {
  const { page, ctx, userUin } = await player(t, '延迟断线', { saveData: true });
  const path = '**/api/social/leaderboard?type=collection';
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let reads = 0;
  await page.route(path, async (route) => {
    if (++reads !== 1) return route.continue();
    entered.resolve();
    await release.promise;
    return route.abort('failed');
  });
  t.after(() => release.resolve());
  const banner = page.getByText(tr('network.offlineBanner'), { exact: true });
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await banner.waitFor();
  await nav(page, tr('nav.rank')).click();
  await entered.promise;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await banner.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector('.rank-page')?.checkVisibility());
  release.resolve();
  await page.locator('.rank-value').first().waitFor();
  assert.equal(reads, 2);
  assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM pull_logs WHERE user_uin=?').pluck().get(userUin), 0);
});
