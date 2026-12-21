import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { LEADERBOARD_LIMIT, MARKET_INTERVAL_MS } from '@hifuu/shared';
import type { Page } from 'playwright';
import { NETWORK_IDLE_MS } from '../../../web/src/lib/json-transport.js';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import {
  button,
  chooseGiftCard,
  enterGame,
  expectDrawRecorded,
  holdResponse,
  nav,
  player,
  retryPendingDraw,
  seedPendingDraw,
  setupPlayer,
} from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

test('an offline tab recovers and can navigate without consuming a pack', async (t) => {
  const { page, userUin, ctx } = await player(t, '断网恢复', { saveData: true });
  const banner = page.getByText(tr('network.offlineBanner'), { exact: true });
  await page.context().setOffline(true);
  await banner.waitFor();
  await page.context().setOffline(false);
  await banner.waitFor({ state: 'hidden' });
  const [market] = await Promise.all([page.waitForResponse('**/api/market'), nav(page, tr('nav.market')).click()]);
  assert.equal(market.status(), 200);
  await page.locator('.market-page').waitFor();
  assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM pull_logs WHERE user_uin = ?').pluck().get(userUin), 0);
});

function refillSeconds(text: string) {
  const clock = text.match(/\d+:\d+:\d+/);
  assert.ok(clock);
  return clock[0].split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

test('returning home after five minutes immediately resumes the correct refill time', async (t) => {
  const { page } = await setupPlayer(t, '补给时钟');
  const start = Date.now();
  await page.clock.setFixedTime(start);
  await enterGame(page);
  const quantity = page.locator('.app-pack-choice[aria-pressed=true] .font-display');
  const before = refillSeconds(await quantity.innerText());
  await nav(page, tr('nav.market')).click();
  await quantity.waitFor({ state: 'hidden' });
  await page.clock.setFixedTime(start + 300_000);
  const firstFrame = await quantity.evaluateHandle((label) => {
    const frame = Promise.withResolvers<string>();
    const monitor = {
      sample() {
        if (label.checkVisibility()) frame.resolve(label.textContent ?? '');
        else requestAnimationFrame(monitor.sample);
      },
    };
    requestAnimationFrame(monitor.sample);
    return frame;
  });
  await nav(page, tr('nav.draw')).click();
  await quantity.waitFor({ state: 'visible' });
  assert.equal(refillSeconds(await firstFrame.evaluate((frame) => frame.promise)), before - 300);
});

test('#1 stale salvage confirmation cannot consume a newly returned copy', async (t) => {
  const { page, ctx, userUin, cookie } = await setupPlayer(t, '确认范围');
  const cardId = ctx.seed.cards.find((card) => card.rarity === 'E')?.id;
  assert.ok(cardId);
  const codes = await ctx.mintCopies(userUin, cardId, 3);
  const pack = await ctx.apiJson('/api/gifts/pack', {
    method: 'POST',
    cookie,
    json: { intent: 'submit', cardId, instanceCode: codes[2], requestId: randomUUID(), expectedUserUin: userUin },
  });
  assert.equal(pack.status, 201);
  const inventory = () =>
    ctx.sqlite
      .prepare(`
    SELECT quantity, shards FROM owned_cards JOIN users ON users.uin = owned_cards.user_uin
    WHERE user_uin = ? AND card_id = ?`)
      .get(userUin, cardId);
  const balance = ctx.sqlite.prepare('SELECT shards FROM users WHERE uin = ?').pluck().get(userUin) as number;
  assert.deepEqual(inventory(), { quantity: 2, shards: balance });
  await enterGame(page);
  await nav(page, tr('nav.market')).click();
  await button(page, tr('market.salvageAction')).click();
  const summary = page.locator('dialog.market-salvage-dialog p');
  await summary.waitFor();
  assert.equal(await summary.textContent(), tr('market.salvagePreview', { count: 1, shards: 1 }));
  const confirmation = page.locator('dialog.market-salvage-dialog');
  const list = confirmation.locator('.salvage-cards');
  await list.getByText(tr('market.salvageRetain', { code: codes[0]!, count: 1 })).waitFor();
  assert.ok((await list.innerText()).includes(ctx.seed.cards.find(({ id }) => id === cardId)!.name));
  assert.ok(!(await list.innerText()).includes(codes[2]!));
  await confirmation.getByText(tr('market.keepCards'), { exact: true }).waitFor();
  await confirmation.getByText(tr('market.salvageBreakdown', { rarity: tr('card.rarity.E'), count: 1 })).waitFor();

  // Another tab cancels the gift while the original confirmation is open.
  const cancel = await ctx.apiJson('/api/gifts/cancel', {
    method: 'POST',
    cookie,
    json: { code: pack.read('packGift').code, requestId: randomUUID(), expectedUserUin: userUin },
  });
  assert.equal(cancel.status, 200);
  const before = { quantity: 3, shards: balance };
  assert.deepEqual(inventory(), before);
  const [response] = await Promise.all([
    page.waitForResponse('**/api/market/salvage'),
    button(page, tr('market.salvageConfirmAction', { count: 1 })).click(),
  ]);
  assert.equal(response.status(), 409);
  assert.deepEqual(inventory(), before);
  await page.getByText(tr('market.salvagePreview', { count: 2, shards: 2 }), { exact: true }).waitFor();
  await button(page, tr('market.salvageAction')).click();
  const [confirmed] = await Promise.all([
    page.waitForResponse('**/api/market/salvage'),
    button(page, tr('market.salvageConfirmAction', { count: 2 })).click(),
  ]);
  assert.equal(confirmed.status(), 200);
  assert.deepEqual(inventory(), { quantity: 1, shards: balance + 2 });
});

test('salvage cannot be confirmed twice while the updated market is in transit', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '分解入账');
  const card = ctx.seed.cards.find((item) => item.rarity === 'E')!;
  await ctx.mintCopies(userUin, card.id, 2);
  await enterGame(page);
  await nav(page, tr('nav.market')).click();
  const action = button(page, tr('market.salvageAction'));
  await action.click();
  const held = await holdResponse(page, '**/api/market', { holdAllReads: true });
  try {
    await button(page, tr('market.salvageConfirmAction', { count: 1 })).click();
    assert.equal(await held.committed, 200);
    await page.locator('.market-salvage-dialog').waitFor({ state: 'hidden' });
    assert.equal(await action.and(page.locator(':not([disabled])')).count(), 0);
    assert.equal(await button(page, tr('market.salvaging')).count(), 1);
  } finally {
    held.release();
  }
  await page.getByText(tr('market.salvageEmptyHelp'), { exact: true }).waitFor();
  assert.ok(await action.evaluate((el) => el.hasAttribute('disabled')));
});

test('#2 looking up an undelivered batch cannot start the draw', async (t) => {
  const { page, userUin, ctx } = await player(t, '回执查询');
  const originalId = await seedPendingDraw(page, userUin);
  const stock = () =>
    ctx.sqlite
      .prepare(`
    SELECT quantity AS packs,
      (SELECT count(*) FROM pull_logs WHERE user_uin = ?) AS pulls,
      (SELECT count(*) FROM mutation_results WHERE user_uin = ? AND action = 'open-pack') AS receipts
    FROM user_packs WHERE user_uin = ? AND pack_id = 'base'`)
      .get(userUin, userUin, userUin);
  const attempts: string[] = [];
  await page.route(
    '**/api/gacha/open',
    async (route) => {
      const body = route.request().postDataJSON();
      attempts.push(body.requestId);
      await route.fulfill({ status: 502, body: 'Not forwarded' });
    },
    { times: 2 },
  );
  await retryPendingDraw(page);
  const lookup = button(page, tr('draw.confirmPrevious'));
  await lookup.and(page.locator(':not([disabled])')).waitFor();
  assert.equal(attempts.length, 2);
  const [requestId, retryId] = attempts;
  assert.equal(requestId, originalId);
  assert.equal(requestId, retryId);
  const initial = { packs: 12, pulls: 0, receipts: 0 };
  assert.deepEqual(stock(), initial);

  const [response] = await Promise.all([
    page.waitForResponse(`**/api/receipts/open-pack/${requestId}`),
    lookup.click(),
  ]);
  assert.equal(response.request().method(), 'GET');
  assert.deepEqual(stock(), initial);
  const resubmit = button(page, tr('receipt.resubmit', { count: 12 }));
  await resubmit.waitFor();
  assert.match(
    await page
      .locator('output')
      .filter({ hasText: tr('receipt.notFound', { count: 12 }) })
      .innerText(),
    /12/,
  );
  const [submitted] = await Promise.all([page.waitForResponse('**/api/gacha/open'), resubmit.click()]);
  assert.equal(submitted.request().postDataJSON().requestId, requestId);
  assert.equal(submitted.request().postDataJSON().count, 12);
  assert.deepEqual(stock(), { packs: 0, pulls: 60, receipts: 1 });
});

test('a lost resubmission response requires a new lookup before the draw bookmark can be dismissed', async (t) => {
  const { page, ctx, userUin } = await player(t, '补交回执');
  const id = await seedPendingDraw(page, userUin, 1);
  await page.route('**/api/gacha/open', async (route) => {
    assert.equal(route.request().postDataJSON().requestId, id);
    assert.equal((await route.fetch()).status(), 200);
    await route.fulfill({ status: 504 });
  });
  await retryPendingDraw(page, 1);
  await page
    .locator('output')
    .filter({ hasText: tr('receipt.retryUnconfirmed') })
    .waitFor();
  assert.equal(await button(page, tr('receipt.dismiss')).count(), 0);
  assert.equal(await page.getByText(tr('receipt.dismissHint')).count(), 0);
  await button(page, tr('draw.confirmPrevious')).click();
  await expectDrawRecorded(page, userUin, 5);
  assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM pull_logs WHERE user_uin=?').pluck().get(userUin), 5);
});

test('#2 lost responses survive refresh and reconnection without a third write', async (t) => {
  const { page, userUin, ctx } = await player(t, '回执重载');
  await seedPendingDraw(page, userUin);
  let writes = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/gacha/open')) writes++;
  });
  await page.route(
    '**/api/gacha/open',
    async (route) => {
      assert.equal((await route.fetch()).status(), 200);
      await route.fulfill({ status: 502, body: 'Response lost' });
    },
    { times: 2 },
  );
  await retryPendingDraw(page);
  const lookup = button(page, tr('draw.confirmPrevious'));
  await lookup.and(page.locator(':not([disabled])')).waitFor();
  await page.reload();
  await lookup.waitFor();
  await page.context().setOffline(true);
  await page.getByText(tr('network.offlineBanner')).waitFor();
  await page.context().setOffline(false);
  await page.getByText(tr('network.offlineBanner')).waitFor({ state: 'hidden' });
  await lookup.click();
  await expectDrawRecorded(page, userUin, 60);
  assert.equal(writes, 2);
  assert.equal(ctx.sqlite.prepare('SELECT COUNT(*) FROM pull_logs WHERE user_uin = ?').pluck().get(userUin), 60);
});

test('a timed-out submission keeps its receipt without queueing another write', async (t) => {
  const { page, userUin, ctx } = await player(t, '缓慢提交');
  await page.clock.install();
  const id = await seedPendingDraw(page, userUin, 1);
  const writes: string[] = [];
  page.on('request', (req) => {
    if (req.url().endsWith('/api/gacha/open')) writes.push(req.postDataJSON().requestId);
  });
  const held = await holdResponse(page, '**/api/gacha/open');
  try {
    await retryPendingDraw(page, 1);
    assert.equal(await held.committed, 200);
    await page.clock.fastForward(NETWORK_IDLE_MS + 100);
    const lookup = button(page, tr('draw.confirmPrevious'));
    await lookup.and(page.locator(':not([disabled])')).waitFor({ timeout: 4000 });
    await lookup.click();
    await expectDrawRecorded(page, userUin, 5);
    assert.deepEqual(writes, [id]);
    assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM pull_logs WHERE user_uin=?').pluck().get(userUin), 5);
  } finally {
    held.release();
  }
});

test('a proxy rejection after a lost reply cannot erase an already committed receipt', async (t) => {
  const { page, userUin } = await player(t, '代理限流');
  const id = await seedPendingDraw(page, userUin, 1);
  const attempts: string[] = [];
  await page.route('**/api/gacha/open', async (route) => {
    attempts.push(route.request().postDataJSON().requestId);
    if (attempts.length === 1) {
      assert.equal((await route.fetch()).status(), 200);
      return route.abort();
    }
    return route.fulfill({ status: 429, contentType: 'text/plain', body: 'Too many requests' });
  });
  await retryPendingDraw(page, 1);
  const lookup = button(page, tr('draw.confirmPrevious'));
  await lookup.and(page.locator(':not([disabled])')).waitFor({ timeout: 4000 });
  assert.deepEqual(attempts, [id, id]);
  await page.reload();
  await lookup.click();
  await expectDrawRecorded(page, userUin, 5);
  assert.deepEqual(attempts, [id, id]);
});

test('a confirmed draw completes while the inventory page is hidden', async (t) => {
  const { page, userUin, ctx } = await player(t, '切页核对');
  await seedPendingDraw(page, userUin, 1);
  const held = await holdResponse(page, '**/api/gacha/open');
  try {
    await retryPendingDraw(page, 1);
    assert.equal(await held.committed, 200);
    await nav(page, tr('nav.market')).click();
    await page.locator('.market-page').waitFor();
    held.release();
    await page.waitForFunction((id) => !sessionStorage.getItem(`hifuu_draw_pending_v1:${id}`), userUin);
    await page.locator('.market-page').waitFor();
    const message = tr('draw.cardCount', { count: 5 });
    const entry = page.locator('.result-history-item').filter({ hasText: message });
    await entry.waitFor({ state: 'attached' });
    assert.equal(await entry.isVisible(), false);
    assert.equal(await page.locator('m3e-snackbar').filter({ hasText: message }).count(), 0);
    await nav(page, tr('nav.draw')).click();
    await page.locator('.app-pack-choice[aria-pressed=true]:enabled').waitFor();
    await expectDrawRecorded(page, userUin, 5);
    assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM pull_logs WHERE user_uin=?').pluck().get(userUin), 5);
  } finally {
    held.release();
  }
});

test('#2 expired pending draws only offer inventory reconciliation', async (t) => {
  const { page, userUin } = await player(t, '回执超时');
  await seedPendingDraw(page, userUin, 1, 86400000);
  await page.getByText(tr('receipt.expired'), { exact: false }).waitFor();
  assert.equal(await button(page, tr('receipt.resubmit', { count: 1 })).count(), 0);
  assert.equal(await button(page, tr('draw.confirmPrevious')).count(), 0);
  await button(page, tr('receipt.dismiss')).click();
  await page.locator('.app-pack-choice[aria-pressed=true]:enabled').waitFor();
  assert.equal(await page.evaluate((id) => sessionStorage.getItem(`hifuu_draw_pending_v1:${id}`), userUin), null);
});

for (const recover of ['lookup', 'resubmit'] as const) {
  test(`gift ${recover} keeps the old copy unavailable until eligibility refreshes`, async (t) => {
    const { page, ctx, userUin } = await setupPlayer(t, recover === 'lookup' ? '查单入账' : '补交入账');
    const id = ctx.seed.cards[0]!.id;
    await ctx.mintCopies(userUin, id, 2);
    await enterGame(page);
    await nav(page, tr('nav.gifts')).click();
    await chooseGiftCard(page, id);
    await page.route(
      '**/api/gifts/pack',
      async (route) => {
        if (recover === 'lookup') assert.equal((await route.fetch()).status(), 201);
        await route.fulfill({ status: 504 });
      },
      { times: 1 },
    );
    await button(page, tr('gifts.generate')).click();
    const lookup = button(page, tr('gifts.confirmPrevious'));
    await lookup.waitFor();
    const held = await holdResponse(page, '**/api/gifts/eligible', { holdAllReads: true });
    try {
      await lookup.click();
      if (recover === 'resubmit') await button(page, tr('receipt.resubmitGift')).click();
      assert.equal(await held.committed, 200);
      assert.equal(await page.locator('#gift-pack-card').count(), 0);
      assert.ok(await lookup.evaluate((el) => el.hasAttribute('disabled')));
    } finally {
      held.release();
    }
    await lookup.waitFor({ state: 'hidden' });
    await page.getByText(tr('errors.giftRequiresDuplicate', { minimum: 2 }), { exact: true }).waitFor();
    assert.equal(await page.locator('#gift-pack-card').count(), 0);
  });
}

test('#2 gift packing freezes the copy and an original request arriving late cannot reissue a claimed code', async (t) => {
  const { page, ctx, cookie, userUin } = await player(t, '打包晚到');
  const other = await ctx.createPlayer('打包领取人');
  const cardId = ctx.seed.cards[0]!.id;
  const codes = await ctx.mintCopies(userUin, cardId, 3);
  const attempts: { instanceCode: string; requestId: string }[] = [];
  await page.route(
    '**/api/gifts/pack',
    async (route) => {
      attempts.push(route.request().postDataJSON());
      await route.fulfill({ status: 502, body: 'Not forwarded' });
    },
    { times: 2 },
  );
  const gifts = nav(page, tr('nav.gifts'));
  await gifts.click();
  await chooseGiftCard(page, cardId);
  await button(page, tr('gifts.generate')).click();
  const lookup = button(page, tr('gifts.confirmPrevious'));
  await lookup.waitFor();
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  const input = attempts[0]!;
  assert.equal(input.instanceCode, codes.at(-1));
  await page.reload();
  await gifts.click();
  await page.locator('output').filter({ hasText: input.instanceCode }).waitFor();
  await lookup.click();
  const resubmit = button(page, tr('receipt.resubmitGift'));
  await resubmit.waitFor();
  // A second outage must keep the same frozen copy and both recovery actions.
  await page.route('**/api/gifts/pack', (route) => route.fulfill({ status: 504 }), { times: 1 });
  const [failed] = await Promise.all([page.waitForResponse('**/api/gifts/pack'), resubmit.click()]);
  assert.deepEqual(failed.request().postDataJSON(), input);
  await page
    .locator('output')
    .filter({ hasText: tr('receipt.retryUnconfirmed') })
    .waitFor();
  assert.ok(await resubmit.isEnabled());
  assert.ok(await lookup.isEnabled());
  assert.equal(await button(page, tr('receipt.dismiss')).count(), 0);
  const inventory = () =>
    ctx.sqlite
      .prepare('SELECT quantity FROM owned_cards WHERE user_uin = ? AND card_id = ?')
      .pluck()
      .get(userUin, cardId);
  assert.equal(inventory(), 3);
  const original = await ctx.apiJson('/api/gifts/pack', { method: 'POST', cookie, json: input });
  assert.equal(original.status, 201);
  assert.equal(
    (
      await ctx.submit('/api/gifts/redeem', {
        cookie: other.cookie,
        json: { code: original.read('packGift').code },
      })
    ).status,
    200,
  );
  const [replay] = await Promise.all([page.waitForResponse('**/api/gifts/pack'), resubmit.click()]);
  assert.deepEqual(replay.request().postDataJSON(), input);
  await lookup.waitFor({ state: 'hidden' });
  assert.equal(inventory(), 2);
  assert.equal(await button(page, tr('gifts.copySerial')).count(), 0);
});

async function loginInAnotherTab(page: Page, nickname: string) {
  const otherTab = await page.context().newPage();
  await otherTab.goto('/api/health');
  return otherTab.evaluate(async (name) => {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: name, pin: '2468', allowCreate: true }),
    });
    return (await response.json()).data.user.uin as string;
  }, nickname);
}

for (const kind of ['draw', 'gift'] as const) {
  test(`a rejected first ${kind} clears only its own draft after the session changes`, async (t) => {
    const name = kind === 'draw' ? '开包会话过期' : '赠卡切号';
    const { page, ctx, userUin } = await setupPlayer(t, name);
    const cardId = ctx.seed.cards[0]!.id;
    await ctx.mintCopies(userUin, cardId, 3);
    await enterGame(page);
    const draw = kind === 'draw';
    const key = `hifuu_${draw ? 'draw' : 'gift_pack'}_pending_v1:${userUin}`;
    if (draw) {
      await page.context().clearCookies();
    } else {
      await nav(page, tr('nav.gifts')).click();
      await chooseGiftCard(page, cardId);
      await loginInAnotherTab(page, '赠卡新账号');
    }
    const [rejected] = await Promise.all([
      page.waitForResponse(draw ? '**/api/gacha/open' : '**/api/gifts/pack'),
      draw ? page.locator('#draw-single').click() : button(page, tr('gifts.generate')).click(),
    ]);
    assert.equal(rejected.status(), draw ? 401 : 409);
    await page.waitForFunction((storageKey) => !sessionStorage.getItem(storageKey), key);
    await loginInAnotherTab(page, name);
    await page.reload();
    if (!draw) await nav(page, tr('nav.gifts')).click();
    await page.locator(draw ? '#draw-single' : '#gift-pack-card').waitFor();
    assert.equal(await button(page, tr(draw ? 'draw.confirmPrevious' : 'gifts.confirmPrevious')).count(), 0);
  });
}

test('a session rejection on automatic retry cannot discard an earlier committed draw', async (t) => {
  const { page, userUin } = await player(t, '开包重试切号');
  const path = '**/api/gacha/open';
  await page.route(
    path,
    async (route) => {
      assert.equal((await route.fetch()).status(), 200);
      await page.context().clearCookies();
      await route.abort();
    },
    { times: 1 },
  );
  const [retry] = await Promise.all([page.waitForResponse(path), page.locator('#draw-single').click()]);
  assert.equal(retry.status(), 401);
  await page.locator('#login-nickname').waitFor();
  await loginInAnotherTab(page, '开包重试切号');
  await page.reload();
  await button(page, tr('draw.confirmPrevious')).click();
  await expectDrawRecorded(page, userUin, 5);
});

test('#7 a stale favorite button cannot apply to the session opened in another tab', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '星标原账号');
  const cardId = ctx.seed.cards[0]!.id;
  await ctx.mintCopies(userUin, cardId, 2);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await page.locator('button[data-collection-index]').click();
  const star = page.locator(`dialog:modal m3e-icon-button[aria-label="${tr('card.addFavorite')}"]`);
  await star.waitFor();
  const nextUser = await loginInAnotherTab(page, '星标新账号');
  await ctx.mintCopies(nextUser, cardId, 2);
  const [response, refreshed] = await Promise.all([
    page.waitForResponse('**/api/collection/*/favorite'),
    page.waitForResponse('**/api/auth/session'),
    star.click(),
  ]);
  assert.equal(response.request().postDataJSON().expectedUserUin, userUin);
  assert.equal(response.status(), 409);
  assert.equal((await response.json()).error.code, 'ACCOUNT_CHANGED');
  assert.equal((await refreshed.json()).data.user.uin, nextUser);
  await star.waitFor({ state: 'hidden' });
  assert.deepEqual(
    ctx.sqlite
      .prepare(`SELECT is_favorite FROM user_cards WHERE card_id = ? AND user_uin IN (?, ?)`)
      .pluck()
      .all(cardId, userUin, nextUser),
    [0, 0],
  );
});

test('#7 switching accounts isolates pending requests and delayed draw results', async (t) => {
  const { page, userUin } = await player(t, '迟到原账号');
  await seedPendingDraw(page, userUin);
  const held = await holdResponse(page, '**/api/gacha/open');
  const pendingKey = `hifuu_draw_pending_v1:${userUin}`;
  try {
    await retryPendingDraw(page);
    assert.equal(await held.committed, 200);
    await loginInAnotherTab(page, '迟到新账号');
    // The gift list always rechecks the current account, even with warm indexes.
    await nav(page, tr('nav.gifts')).click();
    await page.getByText('迟到新账号', { exact: true }).waitFor({ state: 'attached' });
    const delivered = page.waitForResponse('**/api/gacha/open');
    held.release();
    await (await delivered).finished();
    await nav(page, tr('nav.draw')).click();
    await page.locator('.app-pack-choice[aria-pressed=true]').waitFor();
    assert.equal(await button(page, tr('draw.confirmPrevious')).count(), 0);
    assert.equal(await page.getByText(tr('draw.cardCount', { count: 60 })).count(), 0);
    assert.ok(await page.evaluate((key) => sessionStorage.getItem(key), pendingKey));
    await loginInAnotherTab(page, '迟到原账号');
    await page.reload();
    await button(page, tr('draw.confirmPrevious')).click();
    await expectDrawRecorded(page, userUin, 60);
  } finally {
    held.release();
  }
});

test('#7 an expired session releases private panels and returns to login', async (t) => {
  const { page } = await player(t, '会话失效');
  await page.context().clearCookies();
  await nav(page, tr('nav.gifts')).click();
  await page.locator('#login-nickname').waitFor();
  assert.equal(await page.locator('.home-layout').count(), 0);
});

test('viewing pack details, odds and navigating back never submits an opening', async (t) => {
  const { page, ctx, userUin } = await player(t, '卡包浏览');
  let writes = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/gacha/open')) writes++;
  });
  await page.locator('.app-pack-choice[aria-pressed=true]').click();
  await button(page, tr('draw.showOdds')).click();
  await page.locator('.home-odds-grid').waitFor();
  await nav(page, tr('nav.collection')).click();
  await page.locator('.collection-filters').waitFor();
  await nav(page, tr('nav.draw')).click();
  await page.locator('.home-odds-grid').waitFor();
  assert.equal(writes, 0);
  assert.equal(
    ctx.sqlite.prepare('SELECT quantity FROM user_packs WHERE user_uin=? AND pack_id=?').pluck().get(userUin, 'base'),
    12,
  );
});

test('album summaries use small portraits and wait for activation to load the print and archive', async (t) => {
  const { page, userUin, ctx } = await setupPlayer(t, '图鉴档案', { navigationWorker: false });
  const character = ctx.seed.cards.find((card) => card.kind === 'character')!;
  await ctx.mintCopies(userUin, character.id, 2);
  await enterGame(page);
  const loaded: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/detail') || path.startsWith('/memes/')) loaded.push(path);
  });
  await nav(page, tr('nav.collection')).click();
  const summary = page.locator(`#collection-card-${character.id}`);
  await summary.hover();
  await summary.focus();
  assert.equal(await summary.locator('.collection-summary-title').textContent(), character.name);
  assert.equal(await summary.locator('.collection-summary-caption').textContent(), character.summary);
  const avatar = summary.locator('.collection-portrait img[data-ready=true]');
  await avatar.waitFor();
  assert.ok(
    await avatar.evaluate(
      (node) =>
        node instanceof HTMLImageElement &&
        !node.draggable &&
        new URL(node.src).pathname.startsWith('/avatars/') &&
        new URL(node.src).searchParams.get('preview') === '1',
    ),
  );
  assert.equal(await page.locator('.collection-summary :is(.still-print,canvas), .collection-record').count(), 0);
  assert.equal(loaded.length, 0);
  await summary.click();
  const portrait = page.locator('.collection-dialog:modal .study-print canvas').first();
  await portrait.waitFor();
  assert.ok(await portrait.evaluate((el) => el instanceof HTMLCanvasElement && !el.draggable));
  const archive = page.getByRole('article', { name: tr('card.fullArchive') });
  await archive.getByText(tr('card.ownedCodes', { count: 2 })).click();
  assert.ok(loaded.includes(`/api/collection/${character.id}/detail`));
  const codes = archive.locator('m3e-filter-chip');
  await codes.last().waitFor();
  assert.equal(await codes.count(), 2);
  const other = archive.locator('m3e-filter-chip:not([selected])');
  const code = (await other.textContent())!.trim();
  await other.click();
  await page.locator('.collection-dialog-header').getByText(code, { exact: false }).waitFor();
});

test('#3 history navigation releases the top layer and preserves the collection scroll position', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '历史导航');
  await page.setViewportSize({ width: 900, height: 560 });
  for (const card of ctx.seed.cards.slice(0, 12)) await ctx.mintCopies(userUin, card.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.market')).click();
  await page.locator('.market-page').waitFor();
  await nav(page, tr('nav.collection')).click();
  const card = page.locator('button[data-collection-index]').nth(9);
  const position = () => page.locator('#app-scroll-region').evaluate((el) => el.scrollTop);
  const modal = page.locator('dialog:modal');
  const home = nav(page, tr('nav.draw'));
  for (const layer of ['detail', 'closing']) {
    if (layer === 'closing') await page.emulateMedia({ reducedMotion: 'no-preference' });
    await card.scrollIntoViewIfNeeded();
    await card.click();
    await page.locator('.collection-dialog:modal').waitFor();
    const top = await position();
    assert.ok(top > 0);
    if (layer === 'closing') {
      // Hold the actual exit until Back lands. On a busy runner the whole
      // transition can finish between sending Escape and the next query.
      await modal.evaluate(async (dialog) => {
        await Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished));
        const observer = new MutationObserver(() => {
          observer.disconnect();
          for (const animation of dialog.getAnimations()) animation.pause();
        });
        observer.observe(dialog, { attributeFilter: ['data-closing'] });
      });
      await page.keyboard.press('Escape');
      await page.locator('.collection-dialog[data-closing=true]').waitFor();
    }
    await page.goBack();
    if (layer === 'closing') {
      const paused = await modal.evaluate((dialog) => {
        const animations = dialog.getAnimations();
        const held = animations.some((animation) => animation.playState === 'paused');
        for (const animation of animations) animation.finish();
        return held;
      });
      assert.ok(paused, 'Back must arrive during the dismissal');
    }
    await modal.waitFor({ state: 'hidden' });
    await card.waitFor();
    assert.ok(Math.abs((await position()) - top) <= 1, layer);
    await page.goBack();
    await page.locator('.market-page').waitFor();
    assert.equal(await modal.count(), 0, layer);
    await home.focus();
    assert.ok(await home.evaluate((el) => el.matches(':focus-within')));
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => document.activeElement !== document.body));
    await page.goForward();
    await card.waitFor();
    assert.equal(await modal.count(), 0);
    assert.ok(Math.abs((await position()) - top) <= 1, layer);
  }
  await home.click();
  await page.locator('.home-layout').waitFor();
});

test('F4 repeated Escape closes the archive and restores focus', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '连续关闭');
  await ctx.mintCopies(userUin, ctx.seed.cards[0]!.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  const card = page.locator('button[data-collection-index]');
  const modal = page.locator('dialog:modal');
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    await page.emulateMedia({ reducedMotion });
    for (const interval of [0, 60, 200]) {
      await card.click();
      await page.locator('.collection-dialog:modal').waitFor();
      assert.equal(await modal.count(), 1);
      await page.keyboard.press('Escape');
      if (interval) await page.waitForTimeout(interval);
      await page.keyboard.press('Escape');
      // The first paint can occupy the renderer while dismissal is pending.
      // Check that Escape consumed exactly the reader entry before reopening.
      await page.waitForFunction(() => !history.state?.hifuuReader);
      assert.equal(await page.evaluate(() => history.state?.hifuuTab), 'collection');
      assert.equal(await modal.count(), 0);
      assert.ok(await card.evaluate((el) => el.matches(':focus') && el.checkVisibility()));
    }
  }
});

test('#4 an exchange completing off screen does not block the next exchange', async (t) => {
  // Keep both requests in one market slot even when CI runs around Shanghai midnight.
  const midSlot = (Math.floor(Date.now() / MARKET_INTERVAL_MS) + 0.5) * MARKET_INTERVAL_MS;
  t.mock.method(Date, 'now', () => midSlot);
  const { page, ctx, userUin } = await player(t, '切页领取');
  const claims = () => ctx.sqlite.prepare('SELECT count(*) FROM market_claims WHERE user_uin = ?').pluck().get(userUin);
  const path = '**/api/market/exchange';
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/market/exchange')) requests.push(request.postDataJSON().packIds[0]);
  });
  const market = nav(page, tr('nav.market'));
  const available = page.locator('.market-showcase [role=button]');
  const submit = page.locator('#market-exchange');
  await market.click();
  await available.first().waitFor();
  const options = await available.count();
  assert.ok(options >= 2);

  // Hold the committed response until Activity has hidden the market.
  const held = await holdResponse(page, path);
  try {
    await available.first().click();
    assert.equal(requests.length, 0);
    await submit.click();
    assert.equal(await held.committed, 200);
    assert.equal(claims(), 1);
    await submit.dispatchEvent('click');
    await nav(page, tr('nav.draw')).click();
    await page.locator('.market-page').waitFor({ state: 'hidden' });
    await page.waitForTimeout(1200);
    assert.equal(requests.length, 1);
    const settled = page.waitForResponse('**/api/auth/session');
    held.release();
    await settled;
  } finally {
    held.release();
  }

  await market.click();
  await page.locator('.market-pack-card[data-claimed=true]').first().waitFor();
  assert.equal(await available.count(), options - 1);
  await available.first().click();
  const [second] = await Promise.all([page.waitForResponse(path), submit.click()]);
  assert.equal(second.status(), 200);
  assert.equal(requests.length, 2);
  assert.equal(new Set(requests).size, 2);
  assert.equal(claims(), 2);
});

test('built scripts and styles serve the same content with Brotli, gzip and no compression', async (t) => {
  const { page } = await player(t, '资源压缩', { builtAssets: true });
  const script = await page.locator('script[type="module"][src]').first().getAttribute('src');
  const style = await page.locator('link[rel="stylesheet"]').first().getAttribute('href');
  for (const url of [script, style]) {
    assert.ok(url);
    const read = (encoding: string) => page.request.get(url, { headers: { 'Accept-Encoding': encoding } });
    const original = await read('identity');
    assert.equal(original.status(), 200);
    assert.equal(original.headers()['content-encoding'], undefined);
    for (const encoding of ['br', 'gzip']) {
      const compressed = await read(encoding);
      assert.equal(compressed.status(), 200);
      assert.equal(compressed.headers()['content-encoding'], encoding);
      assert.equal(compressed.headers()['content-type'], original.headers()['content-type']);
      assert.match(compressed.headers().vary ?? '', /accept-encoding/i);
      assert.match(compressed.headers()['cache-control'] ?? '', /immutable/);
      assert.ok((await compressed.body()).equals(await original.body()));
    }
  }
});

test('#5 a failed entry keeps a usable recovery screen and never repeats a draw', async (t) => {
  const { page, userUin } = await player(t, '模块加载', { navigationWorker: false, builtAssets: true });
  await seedPendingDraw(page, userUin);
  const request = () => page.evaluate((uin) => sessionStorage.getItem(`hifuu_draw_pending_v1:${uin}`), userUin);
  const initial = await request();
  assert.ok(initial);
  let writes = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/api/gacha/open')) writes++;
  });
  for (const [selector, attribute] of [
    ['script[type=module][src]', 'src'],
    ['link[rel=stylesheet]', 'href'],
  ] as const) {
    const entry = await page.locator(selector).first().getAttribute(attribute);
    assert.ok(entry);
    // A cached immutable stylesheet can bypass Playwright routing in WebKit.
    // Simulate stale HTML pointing at a missing build, including its preload.
    const missing = entry.replace(/\.(css|js)$/, '-removed.$1');
    assert.notEqual(missing, entry);
    await page.route(
      page.url(),
      async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replaceAll(entry, missing) });
      },
      { times: 1 },
    );
    const failed = page.waitForRequest((asset) => new URL(asset.url()).pathname === missing);
    await page.reload({ waitUntil: 'commit' });
    await failed;
    assert.equal((await page.request.get(missing)).status(), 404);
    await page.locator('#boot-error').waitFor();
    assert.ok(await page.getByText(tr('app.bootFailed')).isVisible());
    assert.equal(await page.locator('.home-layout').count(), 0);
    assert.equal(await request(), initial);
    await Promise.all([page.waitForEvent('domcontentloaded'), page.locator('#boot-retry').click()]);
    await page.locator('.home-layout').waitFor();
    await button(page, tr('draw.confirmPrevious')).waitFor();
    assert.equal(await request(), initial);
  }
  assert.equal(writes, 0);

  const html = { Accept: 'text/html' };
  for (const path of [
    '/assets/RankPage-removed.js',
    '/assets/removed',
    '/missing.css',
    '/deep/link.json',
    '/deep/link',
  ]) {
    const missing = await page.request.get(path, { headers: html });
    assert.equal(missing.status(), 404);
    assert.doesNotMatch(missing.headers()['content-type'] ?? '', /text\/html/);
    assert.doesNotMatch(missing.headers()['cache-control'] ?? '', /immutable/);
  }
  assert.equal((await page.request.get('/deep/link')).status(), 404);
  assert.equal((await page.request.get('/index.html', { headers: html })).status(), 200);
  assert.equal(
    await page.evaluate(async () => (await fetch('/deep/link', { headers: { Accept: 'text/html' } })).status),
    404,
  );
});

test('#5 every destination renders without a second script or stylesheet, even after going offline', async (t) => {
  const { page } = await player(t, '页面重试');
  const resources: string[] = [];
  page.on('request', (req) => {
    if (req.isNavigationRequest() || ['stylesheet', 'script'].includes(req.resourceType())) resources.push(req.url());
  });
  await page.context().setOffline(true);
  await page.getByText(tr('network.offlineBanner')).waitFor();
  await nav(page, tr('nav.rank')).click();
  await page.getByText(tr('rank.heading', { count: LEADERBOARD_LIMIT }), { exact: true }).waitFor();
  await page.context().setOffline(false);
  await page.getByText(tr('network.offlineBanner')).waitFor({ state: 'hidden' });
  await page.locator('.rank-value').first().waitFor();
  for (const [item, target] of [
    ['nav.market', '.market-page'],
    ['nav.gifts', '.gift-page'],
    ['nav.collection', '#collection-search'],
    ['nav.draw', '.home-layout'],
  ] as const) {
    await nav(page, tr(item)).click();
    await page.locator(target).waitFor();
  }
  assert.deepEqual(resources, []);
});

test('#5 a temporary API error can be retried on the same tab', async (t) => {
  const { page } = await setupPlayer(t, '页面临时失败');
  const path = '**/api/social/leaderboard?type=collection';
  await page.route(path, (route) =>
    route.fulfill({ status: 503, contentType: 'text/plain', body: 'Service unavailable' }),
  );
  await enterGame(page);
  await nav(page, tr('nav.rank')).click();
  await page.getByText(tr('rank.failed')).waitFor();
  await page.unroute(path);
  await button(page, tr('common.reload')).click();
  await page.locator('.rank-value').first().waitFor();
});

test('#5 a page render exception does not unmount other panels and can be retried', async (t) => {
  const { page } = await player(t, '页面渲染');
  const restore = await page.evaluateHandle(() => {
    const create = document.createElement;
    document.createElement = new Proxy(create, {
      apply(target, receiver, args) {
        if (args[0] === 'm3e-filter-chip-set') throw new Error('Test render failure');
        return Reflect.apply(target, receiver, args);
      },
    });
    return () => {
      document.createElement = create;
    };
  });
  await nav(page, tr('nav.rank')).click();
  await page.getByText(tr('app.pageFailed')).waitFor();
  await restore.evaluate((reset) => reset());
  await nav(page, tr('nav.market')).click();
  await page.locator('.market-page').waitFor();
  await nav(page, tr('nav.draw')).click();
  await page.locator('.app-pack-choice[aria-pressed=true]').waitFor();
  await nav(page, tr('nav.rank')).click();
  await button(page, tr('app.retryPage')).click();
  await page.locator('.rank-value').first().waitFor();
});

test('malformed 200 responses keep the original draw pending until a valid receipt arrives', async (t) => {
  const { page, userUin, ctx } = await player(t, '响应校验');
  await seedPendingDraw(page, userUin);
  const attempts: string[] = [];
  await page.route('**/api/gacha/open', async (route) => {
    attempts.push(route.request().postDataJSON().requestId);
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    const json = await response.json();
    json.data.cards[0].quantityAfter = 'invalid';
    await route.fulfill({ response, json });
  });
  await retryPendingDraw(page);
  const lookup = button(page, tr('draw.confirmPrevious'));
  await lookup.and(page.locator(':not([disabled])')).waitFor();
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0], attempts[1]);
  assert.ok(await lookup.isVisible());
  const receiptPath = '**/api/receipts/open-pack/*';
  await page.route(
    receiptPath,
    (route) =>
      route.fulfill({
        json: { ok: true, data: { status: 'committed', result: {} } },
      }),
    { times: 1 },
  );
  await Promise.all([page.waitForResponse(receiptPath), lookup.click()]);
  await page.getByText(tr('network.invalidResponse'), { exact: false }).first().waitFor();
  assert.ok(await lookup.isVisible());
  await lookup.click();
  await expectDrawRecorded(page, userUin, 60);
  assert.equal(attempts.length, 2);
  assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM pull_logs WHERE user_uin=?').pluck().get(userUin), 60);
});

test('the salvage review starts at the heading on small screens, including after paging', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '小屏核对', { hasTouch: true });
  const { importSeedBundle } = await import('../../src/db/import-bundle.js');
  const seed = structuredClone(ctx.seed);
  const first = seed.cards.find((card) => card.rarity === 'E')!;
  const cards = Array.from({ length: 8 }, (_, index) => ({
    ...first,
    serial: 200 + index,
    id: `extra-${index}`,
    name: `待核对的第${index + 1}份书目`,
  }));
  seed.cards.push(...cards);
  await importSeedBundle(seed);
  t.after(async () => {
    await importSeedBundle(ctx.seed);
  });
  for (const card of cards) await ctx.mintCopies(userUin, card.id, 2);
  await page.setViewportSize({ width: 320, height: 568 });
  await enterGame(page);
  await page
    .locator('.app-mobile-nav m3e-nav-item')
    .filter({ hasText: tr('nav.market') })
    .tap();
  await button(page, tr('market.salvageAction')).tap();
  const review = page.locator('dialog.market-salvage-dialog');
  const checkTop = async (item: string) => {
    await review.locator('.salvage-cards li').first().filter({ hasText: item }).waitFor();
    assert.equal(await review.evaluate((el) => el.scrollTop), 0);
    assert.ok(await review.locator('m3e-heading').evaluate((el) => el.matches(':focus-within')));
  };
  await checkTop(cards[0]!.name);
  assert.ok(await review.evaluate((el) => el.scrollHeight > el.clientHeight));
  await review.getByRole('button', { name: tr('common.nextPage') }).tap();
  await checkTop(cards[6]!.name);
  await review.getByRole('button', { name: tr('common.previousPage') }).tap();
  await checkTop(cards[0]!.name);
});
