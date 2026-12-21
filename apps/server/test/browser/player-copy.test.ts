import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTIVE_CARD_SYSTEM, GIFT_CODE_PREFIX, type OpenPackResponse } from '@hifuu/shared';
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

test('the guarantee describes a whole pack and a confirmed batch reports all cards', async (t) => {
  const { ctx, page, userUin } = await player(t, '汇总口径');
  const { softThreshold, hardThreshold } = ACTIVE_CARD_SYSTEM.pity;
  ctx.sqlite
    .prepare('UPDATE users SET pity_soft = ?, pity_hard = ? WHERE uin = ?')
    .run(softThreshold - 1, hardThreshold - 1, userUin);
  await seedPendingDraw(page, userUin);
  await button(page, tr('draw.showOdds')).click();
  await page.getByText(tr('draw.pityNext', { rarity: tr('card.rarity.L') })).waitFor();
  const rules = page.getByText(tr('draw.pityRules'));
  assert.ok((await rules.boundingBox())!.height >= 48);
  await rules.click({ position: { x: 10, y: 45 } });
  await page.getByText(tr('draw.pityHelp')).waitFor();
  const [response] = await Promise.all([page.waitForResponse('**/api/gacha/open'), retryPendingDraw(page)]);
  const { cards } = (await response.json()).data as OpenPackResponse;
  assert.equal(cards.length, 60);
  assert.ok(cards.slice(0, 5).some(({ card }) => card.rarity === 'L'));
  assert.equal(new Set(cards.map(({ instanceCode }) => instanceCode)).size, cards.length);
  await expectDrawRecorded(page, userUin, cards.length);
});

test('a duplicate is one kind on the leaderboard and an empty favorites list explains how to add cards', async (t) => {
  const name = '重复卡计数';
  const { ctx, page, userUin } = await setupPlayer(t, name);
  const card = ctx.seed.cards.find((c) => c.rarity === 'E');
  assert.ok(card);
  await ctx.mintCopies(userUin, card.id, 3);
  await enterGame(page);
  await nav(page, tr('nav.rank')).click();
  const board = page.locator('.rank-page m3e-card').first().getByRole('list');
  const self = board.getByRole('listitem').filter({ hasText: name });
  await self.getByText(tr('units.kinds', { count: 1 }), { exact: true }).waitFor();
  assert.equal(await self.getAttribute('aria-current'), 'true');
  assert.equal(await board.locator('li[aria-current]').count(), 1);
  await page
    .locator('.rank-page m3e-filter-chip')
    .filter({ hasText: tr('rank.luck') })
    .click();
  await page.getByText(tr('rank.luckHelp')).waitFor();
  await nav(page, tr('nav.collection')).click();
  await page
    .locator('m3e-filter-chip:visible')
    .filter({ hasText: tr('collection.favorites') })
    .click();
  await page.getByText(tr('collection.startFavorites')).waitFor();
});

test('a lost gift response can be checked after only the last copy remains', async (t) => {
  const { ctx, page, userUin } = await player(t, '赠卡核对');
  const card = ctx.seed.cards.find((c) => c.rarity === 'E');
  assert.ok(card);
  const [code] = await ctx.mintCopies(userUin, card.id, 2);
  assert.ok(code);
  await nav(page, tr('nav.gifts')).click();
  const input = page.locator('#gift-redeem-input');
  await input.fill(code.toLowerCase());
  const error = page.getByText(tr('errors.instanceAsGift', { prefix: GIFT_CODE_PREFIX }));
  await error.waitFor();
  await input.fill('HF-2345-6789-AB');
  await error.waitFor({ state: 'hidden' });
  await input.clear();
  await chooseGiftCard(page, card.id);
  await page.getByText(tr('gifts.remainingAfter', { count: 1 })).waitFor();
  await page.route(
    '**/api/gifts/pack',
    async (route) => {
      await route.fetch();
      await route.fulfill({ status: 502, body: 'Lost response' });
    },
    { times: 2 },
  );
  await button(page, tr('gifts.generate')).click();
  const summary = page.locator('output').filter({ hasText: tr('receipt.activeGift') });
  await summary.waitFor();
  assert.ok((await summary.innerText()).includes(card.name));
  await page.route(
    '**/api/receipts/gift-pack/*',
    (route) =>
      route.fulfill({
        json: { ok: true, data: { status: 'unknown' } },
      }),
    { times: 1 },
  );
  await button(page, tr('gifts.confirmPrevious')).click();
  await page.getByText(tr('receipt.checkActiveGift'), { exact: false }).waitFor();
  assert.equal(await button(page, tr('receipt.resubmitGift')).count(), 0);
  const [response] = await Promise.all([
    page.waitForResponse('**/api/receipts/gift-pack/*'),
    button(page, tr('gifts.confirmPrevious')).click(),
  ]);
  assert.equal(response.request().method(), 'GET');
  await summary.waitFor({ state: 'hidden' });
  const codes = page.locator('.gift-page code');
  await codes.first().waitFor();
  assert.equal(await codes.count(), 1);
  assert.equal(
    ctx.sqlite
      .prepare('SELECT quantity FROM owned_cards WHERE user_uin = ? AND card_id = ?')
      .pluck()
      .get(userUin, card.id),
    1,
  );
});

test('invalid stored draw inputs cannot be retried and storage failure does not duplicate a valid retry', async (t) => {
  const { page, userUin } = await player(t, '临时进度');
  let requests = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/api/gacha/open')) requests++;
  });
  for (const count of [0, 1.5, 1000]) {
    await seedPendingDraw(page, userUin, count);
    assert.equal(await button(page, tr('draw.confirmPrevious')).count(), 0);
  }
  assert.equal(requests, 0);
  await seedPendingDraw(page, userUin, 1);
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
  // A successful retry replaces the storage warning with the confirmed card count.
  const draw = await holdResponse(page, '**/api/gacha/open');
  try {
    await retryPendingDraw(page, 1);
    assert.equal(await draw.committed, 200);
    await page.getByText(tr('app.storageUnavailable'), { exact: true }).waitFor();
  } finally {
    draw.release();
  }
  await expectDrawRecorded(page, userUin, 5);
  assert.equal(requests, 1);
});

test('multi filters expose independent pressed state and remain keyboard operable', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '筛选键盘');
  await ctx.mintCopies(userUin, ctx.seed.cards[0]!.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  const field = page.getByRole('group', { name: tr('collection.filterOwned') });
  const chip = field.getByRole('button', { name: tr('collection.favorites') });
  await chip.waitFor();
  assert.equal(await field.getAttribute('aria-orientation'), null);
  assert.equal(await chip.getAttribute('aria-pressed'), 'false');
  await chip.press('Space');
  await page.getByText(tr('collection.startFavorites')).waitFor();
  assert.equal(await chip.getAttribute('aria-pressed'), 'true');
  await chip.press('Enter');
  assert.equal(await chip.getAttribute('aria-pressed'), 'false');
});
