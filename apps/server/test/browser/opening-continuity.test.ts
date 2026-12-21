import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, enterGame, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

// The same print comes out five times. The first copy is new, the next
// four are repeats, independently of randomness or the pity counter.
async function repeatedPrint(t: TestContext, nickname: string) {
  const player = await setupPlayer(t, nickname, { hasTouch: true });
  const { ctx, page } = player;
  const { importSeedBundle } = await import('../../src/db/import-bundle.js');
  const seed = structuredClone(ctx.seed);
  const target = seed.cards.find((card) => card.rarity === 'E')!;
  target.tags.push('only-print');
  seed.packs.find(({ id }) => id === 'base')!.filter = { tags: ['only-print'], keywordSearch: true };
  seed.keywords.push({ keyword: '映月', cardId: target.id });
  await importSeedBundle(seed);
  t.after(async () => {
    await importSeedBundle(ctx.seed);
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await Promise.all([page.waitForResponse('**/api/social/feed/stream'), enterGame(page)]);
  return player;
}

test('reveals do not leak later copies and Back dismisses each inspection layer without spending again', async (t) => {
  const { page } = await repeatedPrint(t, '逐层返回');
  let writes = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/api/gacha/open')) writes++;
  });
  await page.locator('#draw-single').tap();
  await page.locator('#draw-next').tap();
  await button(page, tr('card.viewDetails')).tap();
  const copies = page.locator('.collection-copies summary');
  await copies.getByText(tr('card.ownedCodes', { count: 1 })).waitFor();
  await button(page, tr('print.zoom')).tap();
  const zoom = page.locator('dialog.print-loupe:modal');
  await zoom.waitFor();
  await page.goBack();
  await zoom.waitFor({ state: 'hidden' });
  await copies.waitFor();
  await page.goBack();
  await page.locator('dialog:modal').waitFor({ state: 'hidden' });
  await page.getByText(tr('draw.position', { index: 1, total: 5 })).waitFor();
  await page.goForward();
  await copies.waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog:modal').waitFor({ state: 'hidden' });
  await button(page, tr('draw.all')).tap();
  await page.locator('.draw-tile').first().tap();
  await copies.getByText(tr('card.ownedCodes', { count: 5 })).waitFor();
  await page.goBack();
  await page.locator('dialog:modal').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.draw-tile').count(), 5);
  assert.equal(writes, 1);
});

test('one spot and successive Enter presses keep advancing as the new badge disappears', async (t) => {
  const { page } = await repeatedPrint(t, '连续换卡');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('#draw-single').tap();
  const next = page.locator('#draw-next');
  await next.tap();
  await page.locator('.draw-progress .new-print').waitFor();
  await page.evaluate(() => document.fonts.ready);
  const first = await next.boundingBox();
  assert.ok(first);
  for (const index of [2, 3]) {
    await page.touchscreen.tap(first.x + first.width / 2, first.y + first.height - 10);
    await page.getByText(tr('draw.position', { index, total: 5 })).waitFor();
    const box = await next.boundingBox();
    assert.ok(box && Math.abs(box.y - first.y) < 1);
  }
  await next.focus();
  for (const index of [4, 5]) {
    await page.keyboard.press('Enter');
    await page.getByText(tr('draw.position', { index, total: 5 })).waitFor();
    assert.ok(await next.evaluate((el) => el.matches(':focus-within')));
  }
});

test('batch filters reset pagination and an empty sleeve leads directly to available packs', async (t) => {
  const { page } = await repeatedPrint(t, '空包指路');
  await page.locator('#wish-input').fill('映月');
  await page.locator('#draw-batch').tap();
  await page.getByText(tr('draw.wishResult', { keyword: '映月', count: 60 })).waitFor();
  await page.getByText(tr('draw.discovered', { count: 1 })).waitFor();
  await button(page, tr('common.nextPage')).tap();
  const group = page.getByText(tr('draw.groupCopies'), { exact: true });
  await group.tap();
  const tiles = page.locator('.draw-tile');
  await tiles.getByText(tr('draw.summaryCopies', { count: 60 })).waitFor();
  await tiles.getByText(tr('draw.matched')).waitFor();
  assert.equal(await tiles.count(), 1);
  await page.getByText(tr('draw.newOnly'), { exact: true }).tap();
  await tiles.getByText(tr('draw.new'), { exact: true }).waitFor();
  assert.equal(await tiles.count(), 1);
  await page.getByText(tr('draw.newOnly'), { exact: true }).tap();
  await page.getByText(tr('common.page', { page: 1, pages: 5 })).waitFor();
  await page.locator('#draw-exit').tap();
  await page.locator('#browse-packs').tap();
  const choice = page.locator('.app-pack-choice:focus');
  await choice.waitFor();
  assert.equal(await choice.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.getByText(tr('pack.empty')).count(), 0);
  assert.ok(
    await choice.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }),
  );
  await choice.tap();
  await page.locator('#draw-single:not([disabled])').waitFor();
});

test('a private inventory change reaches another login even for an ordinary pull with no public highlight', async (t) => {
  const nickname = '两地同时在线';
  const { page, ctx, userUin, cookie } = await repeatedPrint(t, nickname);
  const remote = await ctx.createPlayer(nickname);
  assert.equal(remote.userUin, userUin);
  assert.notEqual(remote.cookie, cookie);
  await page.getByText(tr('pack.openBatch', { count: 12 })).waitFor();
  const refreshed = page.waitForResponse('**/api/auth/session');
  const response = await ctx.submit('/api/gacha/open', {
    cookie: remote.cookie,
    json: { intent: 'submit', packId: 'base' },
  });
  assert.equal(response.status, 200);
  assert.ok(response.read('openPack').cards.every(({ card }) => card.rarity === 'E'));
  assert.equal((await refreshed).status(), 200);
  await page.getByText(tr('pack.openBatch', { count: response.read('openPack').user.packs.base! })).waitFor();
});
