import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { FeedEventDTO } from '@hifuu/shared';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, chooseGiftCard, enterGame, holdResponse, nav, player, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);
type Sender = Awaited<ReturnType<typeof player>>;

async function packFromPage({ page }: Sender, cardId: string) {
  await chooseGiftCard(page, cardId);
  const [response] = await Promise.all([
    page.waitForResponse('**/api/gifts/pack'),
    button(page, tr('gifts.generate')).click(),
  ]);
  assert.equal(response.status(), 201);
  const code = (await response.json()).data.code as string;
  // The newly generated gift is highlighted in the pending list, with just one copy of the code.
  const activeCode = page.locator('code').filter({ hasText: code });
  await activeCode.waitFor();
  assert.equal(await activeCode.count(), 1);
  return code;
}

async function pack({ ctx, userUin, cookie }: Sender, cardId: string) {
  const options = (await ctx.apiJson('/api/gifts/eligible', { cookie })).read('giftEligibleCards').cards;
  const instanceCode = options.find(({ card }) => card.id === cardId)?.codes.at(-1);
  assert.ok(instanceCode);
  const response = await ctx.apiJson('/api/gifts/pack', {
    method: 'POST',
    cookie,
    json: { cardId, instanceCode, intent: 'submit', expectedUserUin: userUin, requestId: randomUUID() },
  });
  assert.equal(response.status, 201);
  return response.read('packGift').code as string;
}

test('#6 packing, cancelling and favoriting update previously visited panels and cached details', async (t) => {
  const sender = await setupPlayer(t, '跨页同步');
  const { page, ctx, userUin } = sender;
  const cardId = ctx.seed.cards.find((card) => card.rarity === 'E')!.id;
  await ctx.mintCopies(userUin, cardId, 3);
  await enterGame(page);
  const market = nav(page, tr('nav.market'));
  const collection = nav(page, tr('nav.collection'));
  const gifts = nav(page, tr('nav.gifts'));
  const preview = (count: number) =>
    page.getByText(tr('market.salvagePreview', { count, shards: count }), { exact: true });
  const openDetail = async () => {
    const [response] = await Promise.all([
      page.waitForResponse('**/api/collection/*/detail'),
      page.locator('button[data-collection-index]').click(),
    ]);
    return (await response.json()).data.instances.length;
  };
  const close = page.locator(`dialog:modal m3e-icon-button[aria-label="${tr('card.closeDetails')}"]`);
  await market.click();
  await preview(2).waitFor();
  await collection.click();
  assert.equal(await openDetail(), 3);
  await close.click();
  await gifts.click();
  await packFromPage(sender, cardId);
  await market.click();
  await preview(1).waitFor();
  await collection.click();
  assert.equal(await openDetail(), 2);
  await close.click();
  await gifts.click();
  await button(page, tr('gifts.retract')).click();
  await page.getByText(tr('gifts.emptyPending')).waitFor();
  await market.click();
  await preview(2).waitFor();
  await collection.click();
  assert.equal(await openDetail(), 3);
  await page.locator(`dialog:modal m3e-icon-button[aria-label="${tr('card.addFavorite')}"]`).click();
  await page.locator(`dialog:modal m3e-icon-button[aria-label="${tr('card.removeFavorite')}"]`).waitFor();
  await close.click();
  await market.click();
  await page.getByText(tr('market.salvageEmptyHelp')).waitFor();
});

test('#6 a burst of gift claims removes both copy and retract actions with one list refresh', async (t) => {
  const sender = await player(t, '赠送实时同步');
  const { page, ctx, userUin } = sender;
  const receiver = await ctx.createPlayer('领取实时同步');
  const cardId = ctx.seed.cards[0]!.id;
  await ctx.mintCopies(userUin, cardId, 3);
  const first = await pack(sender, cardId);
  await nav(page, tr('nav.gifts')).click();
  const second = await packFromPage(sender, cardId);
  const reads: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/')) reads.push(new URL(req.url()).pathname);
  });
  const { sseHub } = await import('../../src/services/sse-hub.js');
  const events: FeedEventDTO[] = [];
  t.after(
    sseHub.subscribe(
      'test',
      (event) => events.push(event),
      () => {},
    ),
  );
  const claims = await Promise.all(
    [first, second].map((code) =>
      ctx.submit('/api/gifts/redeem', {
        cookie: receiver.cookie,
        json: { code },
      }),
    ),
  );
  assert.deepEqual(
    claims.map((claim) => claim.status),
    [200, 200],
  );
  await page.getByText(tr('gifts.emptyPending')).waitFor();
  assert.equal(await button(page, tr('gifts.retract')).count(), 0);
  assert.equal(await button(page, tr('gifts.copySerial')).count(), 0);
  assert.equal(await page.locator('code').count(), 0);
  assert.equal(events.length, 2);
  // Replay after the first batch has flushed. A second refresh indicates failed deduplication.
  for (const event of events.slice()) sseHub.publish(event);
  await page.waitForTimeout(450);
  assert.deepEqual(reads, ['/api/gifts']);
});

test('#6 an initial list fetched before a claim cannot overwrite the updated gift state', async (t) => {
  const sender = await player(t, '赠送慢加载');
  const { page, ctx, userUin } = sender;
  const receiver = await ctx.createPlayer('慢加载领取');
  const cardId = ctx.seed.cards[0]!.id;
  await ctx.mintCopies(userUin, cardId, 2);
  const code = await pack(sender, cardId);
  const oldList = await holdResponse(page, '**/api/gifts');
  try {
    await nav(page, tr('nav.gifts')).click();
    assert.equal(await oldList.committed, 200);
    assert.equal(
      (
        await ctx.submit('/api/gifts/redeem', {
          cookie: receiver.cookie,
          json: { code },
        })
      ).status,
      200,
    );
    await page.getByText(tr('gifts.emptyPending')).waitFor({ timeout: 3000 });
  } finally {
    oldList.release();
  }
  assert.equal(await button(page, tr('gifts.retract')).count(), 0);
});

test('a terminal stream error retries the same session and catches up on a missed gift claim', async (t) => {
  const sender = await setupPlayer(t, '断流恢复');
  const { page, ctx, userUin } = sender;
  const receiver = await ctx.createPlayer('断流期间领取');
  const cardId = ctx.seed.cards[0]!.id;
  await ctx.mintCopies(userUin, cardId, 2);
  const code = await pack(sender, cardId);
  const stream = '**/api/social/feed/stream';
  let attempts = 0;
  const checks: number[] = [];
  page.on('response', (response) => {
    if (attempts === 1 && response.url().endsWith('/api/auth/session')) checks.push(response.status());
  });
  const disconnect = Promise.withResolvers<void>();
  await page.route(stream, async (route) => {
    if (++attempts > 1) return route.continue();
    await disconnect.promise;
    await route.fulfill({ status: 503 });
  });
  try {
    await enterGame(page);
    await nav(page, tr('nav.gifts')).click();
    await button(page, tr('gifts.retract')).waitFor();
    assert.equal((await ctx.submit('/api/gifts/redeem', { cookie: receiver.cookie, json: { code } })).status, 200);
    await page.route('**/api/auth/session', (route) => route.fulfill({ status: 503 }), { times: 1 });
  } finally {
    disconnect.resolve();
  }
  await page.getByText(tr('gifts.emptyPending')).waitFor();
  assert.deepEqual(checks, [503, 200]);
  assert.equal(attempts, 2);
});

test('a terminal stream error after session expiry clears private gifts without opening a second stream', async (t) => {
  const sender = await setupPlayer(t, '断流过期');
  const { page, ctx, userUin } = sender;
  const cardId = ctx.seed.cards[0]!.id;
  await ctx.mintCopies(userUin, cardId, 2);
  const code = await pack(sender, cardId);
  const disconnect = Promise.withResolvers<void>();
  let attempts = 0;
  await page.route('**/api/social/feed/stream', async (route) => {
    attempts++;
    await disconnect.promise;
    await route.fulfill({ status: 503 });
  });
  const gift = page.locator('code').filter({ hasText: code });
  try {
    await enterGame(page);
    await nav(page, tr('nav.gifts')).click();
    await gift.waitFor();
    await page.context().clearCookies();
  } finally {
    disconnect.resolve();
  }
  await page.locator('#login-nickname').waitFor();
  assert.equal(await gift.count(), 0);
  assert.equal(attempts, 1);
});

test('#6 reconnect reconciles missed claims and showing a hidden panel rechecks active gifts', async (t) => {
  const sender = await player(t, '离线赠送');
  const { page, ctx, userUin, cookie } = sender;
  const receiver = await ctx.createPlayer('离线领取');
  const cardId = ctx.seed.cards[0]!.id;
  const copies = await ctx.mintCopies(userUin, cardId, 4);
  const code = await pack(sender, cardId);
  const gifts = nav(page, tr('nav.gifts'));
  await gifts.click();
  const retract = button(page, tr('gifts.retract'));
  await retract.waitFor();
  const { sseHub } = await import('../../src/services/sse-hub.js');
  const reconnected = page.waitForResponse('**/api/social/feed/stream');
  const { sessionDigest } = await import('../../src/middleware/auth.js');
  sseHub.disconnectSession(sessionDigest(cookie.slice(cookie.indexOf('=') + 1)));
  assert.equal(
    (
      await ctx.submit('/api/gifts/redeem', {
        cookie: receiver.cookie,
        json: { code },
      })
    ).status,
    200,
  );
  assert.equal((await reconnected).status(), 200);
  await page.getByText(tr('gifts.emptyPending')).waitFor();
  await chooseGiftCard(page, cardId);
  const selected = copies.at(-2)!;
  await page.locator('#gift-pack-instance').click();
  await page.locator(`.gift-picker-dialog[open] button[value="${selected}"]`).click();
  await page.locator('.gift-picker-dialog[open]').waitFor({ state: 'hidden' });
  await nav(page, tr('nav.draw')).click();
  await page.locator('#gift-pack-card').waitFor({ state: 'hidden' });
  await pack(sender, cardId);
  await gifts.click();
  await retract.waitFor();
  await page
    .getByText(tr('gifts.instanceUnavailable', { code: selected }))
    .first()
    .waitFor({ state: 'attached' });
  await page
    .locator('m3e-button[disabled]')
    .filter({ hasText: tr('gifts.generate') })
    .waitFor();
});

test('a cold ranking page and a delayed switch keep the last usable panel and matching units', async (t) => {
  const { page } = await player(t, '换榜等待', { saveData: true });
  const first = await holdResponse(page, '**/api/social/leaderboard?type=collection', { holdAllReads: true });
  const score = await holdResponse(page, '**/api/social/leaderboard?type=score');
  const board = page.locator('.rank-page m3e-card').first();
  const progress = board.locator('m3e-linear-progress-indicator');
  const metric = board.locator('.rank-value').first();
  const chip = (label: string) => board.locator('m3e-filter-chip').filter({ hasText: label });
  try {
    await nav(page, tr('nav.rank')).click();
    assert.equal(await first.committed, 200);
    await progress.waitFor();
    assert.equal(await board.locator('m3e-loading-indicator').count(), 0);
    assert.equal(await board.getByText(tr('rank.empty')).count(), 0);
    first.release();
    await metric.waitFor();
    const text = await metric.innerText();
    const row = await metric.elementHandle();
    const y = (await metric.boundingBox())?.y;
    await chip(tr('rank.score')).click();
    assert.equal(await score.committed, 200);
    await progress.waitFor();
    assert.equal(await metric.innerText(), text);
    assert.ok(await chip(tr('rank.collection')).evaluate((el) => el.hasAttribute('selected')));
    assert.ok(await board.getByText(tr('rank.collectionHelp')).isVisible());
    score.release();

    await board.getByText(tr('rank.scoreHelp')).waitFor();
    assert.ok(await chip(tr('rank.score')).evaluate((el) => el.hasAttribute('selected')));
    assert.notEqual(await metric.innerText(), text);
    assert.ok(await row?.evaluate((el) => el.isConnected));
    await chip(tr('rank.luck')).click();
    await board.getByText(tr('rank.luckHelp')).waitFor();
    assert.equal((await metric.boundingBox())?.y, y);

    await page.setViewportSize({ width: 320, height: 740 });
    const chipRows = await board
      .locator('m3e-filter-chip')
      .evaluateAll((chips) => new Set(chips.map((item) => Math.round(item.getBoundingClientRect().top))).size);
    assert.equal(chipRows, 1);
  } finally {
    first.release();
    score.release();
  }
});

test('#6 one batch draw causes one feed and leaderboard refresh, independent of event count', async (t) => {
  const { page, ctx } = await player(t, '动态旁观者');
  const actor = await ctx.createPlayer('动态连开');
  const packId = 'purple_star';
  ctx.sqlite
    .prepare('INSERT OR REPLACE INTO user_packs (user_uin, pack_id, quantity) VALUES (?, ?, 6)')
    .run(actor.userUin, packId);
  const feed = '**/api/social/feed/recent';
  const leaderboard = '**/api/social/leaderboard?*';
  await nav(page, tr('nav.rank')).click();
  await page.locator('.rank-value').first().waitFor();
  const reads: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/')) reads.push(new URL(req.url()).pathname);
  });
  const refreshed = Promise.all([page.waitForResponse(feed), page.waitForResponse(leaderboard)]);
  const draws = await ctx.apiJson('/api/gacha/open', {
    method: 'POST',
    cookie: actor.cookie,
    json: { packId, count: 6, intent: 'submit', requestId: randomUUID(), expectedUserUin: actor.userUin },
  });
  assert.equal(draws.status, 200);
  const [response] = await refreshed;
  const events: FeedEventDTO[] = (await response.json()).data.events;
  assert.equal(events.filter((event) => event.actorUin === actor.userUin).length, 18);
  await page.waitForTimeout(450);
  assert.deepEqual(reads.toSorted(), ['/api/social/feed/recent', '/api/social/leaderboard']);
});

test('a continuous feed cannot starve a slow ranking refresh, and one trailing read reconciles the last event', async (t) => {
  const { page } = await player(t, '慢速排行榜');
  const { sseHub } = await import('../../src/services/sse-hub.js');
  const board = '**/api/social/leaderboard?type=collection';
  await nav(page, tr('nav.rank')).click();
  await page.locator('.rank-value').first().waitFor();
  let reads = 0;
  page.on('request', (request) => {
    if (request.url().includes('/api/social/leaderboard?')) reads++;
  });
  const publish = (id: number) =>
    sseHub.publish({
      id: id + 2000,
      type: 'pull',
      actorUin: 'other',
      actorName: '旁观者',
      cardName: `流星${id}`,
      createdAt: Date.now(),
    });
  const first = await holdResponse(page, board);
  try {
    publish(0);
    assert.equal(await first.committed, 200);
    for (let i = 1; i <= 5; i++) {
      publish(i);
      await page.waitForTimeout(120);
    }
    assert.equal(reads, 1);
    const followUp = page.waitForRequest(board);
    first.release();
    await followUp;
    await page.waitForTimeout(400);
    assert.equal(reads, 2);
  } finally {
    first.release();
  }
});

test('a stale gift remains copyable while refreshing and after failure, but retract waits for a successful read', async (t) => {
  const sender = await setupPlayer(t, '断网复制');
  const { page, ctx, userUin } = sender;
  const cardId = ctx.seed.cards[0]!.id;
  await ctx.mintCopies(userUin, cardId, 2);
  const code = await pack(sender, cardId);
  await enterGame(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(value: string) {
          document.documentElement.dataset.copied = value;
        },
      },
    });
  });
  await nav(page, tr('nav.gifts')).click();
  const activeCode = page.locator('code').filter({ hasText: code });
  await activeCode.waitFor();
  const copy = button(page, tr('gifts.copySerial'));
  const retract = button(page, tr('gifts.retract'));
  const release = Promise.withResolvers<void>();
  await page.route('**/api/gifts', async (route) => {
    await release.promise;
    await route.fulfill({ status: 503, body: 'Service unavailable' });
  });
  try {
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
    await retract.and(page.locator('m3e-button[disabled]')).waitFor();
    await copy.click();
    assert.equal(await page.locator('html').getAttribute('data-copied'), code);
  } finally {
    release.resolve();
  }
  await page.locator('.ui-fold[data-expanded=true]').getByText(tr('network.showingPrevious')).waitFor();
  assert.ok(await activeCode.isVisible());
  assert.equal(await copy.getAttribute('disabled'), null);
  assert.notEqual(await retract.getAttribute('disabled'), null);
  await page.locator('html').evaluate((el) => el.removeAttribute('data-copied'));
  await copy.click();
  assert.equal(await page.locator('html').getAttribute('data-copied'), code);
  await page.unroute('**/api/gifts');
  await button(page, tr('network.refresh')).click();
  await retract.and(page.locator(':not([disabled])')).waitFor();
  assert.ok(await activeCode.isVisible());
});

test('rapid repeated copies leave no stale operation queue when the snackbar is dismissed', async (t) => {
  const sender = await player(t, '复制连点');
  const { page, ctx, userUin } = sender;
  const cardId = ctx.seed.cards[0]!.id;
  await ctx.mintCopies(userUin, cardId, 2);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { async writeText() {} } });
  });
  await nav(page, tr('nav.gifts')).click();
  await packFromPage(sender, cardId);
  const toast = page.locator('m3e-snackbar:popover-open');
  await toast.filter({ hasText: tr('gifts.generated', { section: tr('gifts.pendingTitle') }) }).waitFor();
  await button(page, tr('gifts.copySerial')).and(page.locator(':not([disabled])')).waitFor();
  await button(page, tr('gifts.copySerial')).evaluate((el) => {
    if (!(el instanceof HTMLElement)) throw new Error('Missing copy button');
    for (let i = 0; i < 25; i++) el.click();
  });
  await toast.filter({ hasText: tr('gifts.copied') }).waitFor({ timeout: 2000 });
  await toast.locator('m3e-icon-button').click();
  await page.locator('m3e-snackbar').waitFor({ state: 'detached', timeout: 2000 });
  await page.waitForTimeout(350);
  assert.equal(await page.locator('m3e-snackbar').count(), 0);
});

test('a second tab observes escrow, cancellation and logout without receiving private response data', async (t) => {
  const sender = await setupPlayer(t, '双页同步');
  const { page, ctx, userUin } = sender;
  const cardId = ctx.seed.cards.find((card) => card.rarity === 'E')!.id;
  await ctx.mintCopies(userUin, cardId, 3);
  await enterGame(page);
  const other = await page.context().newPage();
  other.setDefaultTimeout(8_000);
  await other.goto('/');
  await nav(other, tr('nav.market')).click();
  const preview = (count: number) =>
    other.getByText(tr('market.salvagePreview', { count, shards: count }), { exact: true });
  await preview(2).waitFor();
  await other.evaluate(() => {
    const witness = new BroadcastChannel('hifuu-session');
    const received: unknown[] = [];
    witness.addEventListener('message', (event) => received.push(event.data));
    Object.assign(window, { received, witness });
  });
  await nav(page, tr('nav.gifts')).click();
  await packFromPage(sender, cardId);
  await preview(1).waitFor();
  await button(page, tr('gifts.retract')).click();
  await preview(2).waitFor();
  await page.locator('#rail-utility-logout').click();
  await page.locator('#login-nickname').waitFor();
  await other.locator('#login-nickname').waitFor();
  assert.equal(await other.locator('.market-page').count(), 0);
  assert.deepEqual(await other.evaluate(() => Reflect.get(window, 'received')), ['packGift', 'cancelGift', 'account']);
});
