import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Locator, Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, chooseGiftCard, enterGame, nav, player, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);
const narrow = { width: 320, height: 740 };

async function largeText(page: Page) {
  await page.setViewportSize(narrow);
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await page.evaluate(() => document.fonts.ready);
}

// Exercise the actual rendered controls without registering a test language in the app.
async function lengthen(controls: Locator) {
  await controls.first().waitFor({ state: 'attached' });
  await controls.evaluateAll((items) => {
    for (const item of items) item.append(' Pseudolocalization');
  });
}

async function assertContained(items: Locator, ancestor: string) {
  const outside = await items.evaluateAll(
    (nodes, selector) =>
      nodes
        .filter((node) => {
          const box = node.getBoundingClientRect();
          const parent = node.closest(selector)!.getBoundingClientRect();
          return (
            !box.width ||
            !box.height ||
            box.left < parent.left - 1 ||
            box.right > parent.right + 1 ||
            box.top < parent.top - 1 ||
            box.bottom > parent.bottom + 1
          );
        })
        .map((node) => node.textContent),
    ancestor,
  );
  assert.ok(await items.count());
  assert.deepEqual(outside, []);
}

test('long mobile labels stay inside the correct navigation targets', async (t) => {
  const { page } = await player(t, '导航布局', { hasTouch: true });
  await page.setViewportSize({ width: 320, height: 568 });
  const labels = page.locator('.app-mobile-nav .app-nav-label');
  await labels.evaluateAll((nodes) => {
    const names = ['Draw cards', 'Marketplace', 'Collection', 'Leaderboard', 'Trading'];
    nodes.forEach((node, i) => {
      node.textContent = names[i]!;
    });
  });
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await labels.count(), 5);
  await assertContained(labels, 'm3e-nav-item');
  const market = await labels.nth(1).boundingBox();
  assert.ok(market);
  assert.equal(await page.getByRole('button', { name: 'Marketplace', exact: true }).count(), 1);
  await page.touchscreen.tap(market.x + market.width - 2, market.y + market.height / 2);
  await page.locator('.market-page').waitFor();
  await largeText(page);
  await assertContained(labels, 'm3e-nav-item');
});

test('short desktop windows keep navigation and preferences reachable with large text', async (t) => {
  const { page } = await player(t, '短屏侧栏');
  await page.setViewportSize({ width: 600, height: 500 });
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  const rail = page.locator('#desktop-nav-rail');
  const items = rail.locator('m3e-nav-item');
  await lengthen(items);
  for (const mode of ['compact', 'expanded']) {
    if (mode === 'expanded') await page.locator('#rail-toggle-btn').click();
    await page.locator(`#desktop-nav-rail[mode=${mode}]`).waitFor();
    await items.first().click({ trial: true });
    await items.last().click();
    await page.locator('.gift-page').waitFor();
    await page.locator('#rail-utility-language').click();
    await page.locator('#rail-language-menu:popover-open').waitFor();
    await page.keyboard.press('Escape');
    await items.first().click();
    await page.locator('.home-pack-info').waitFor();
  }
});

test('long language choices and registration actions fit the login panel at large text sizes', async (t) => {
  const { page } = await player(t, '登录布局');
  await page.context().clearCookies();
  await page.reload();
  await page.locator('#login-nickname').waitFor();
  await largeText(page);
  const labels = page.locator('#login-language-menu .language-menu-label');
  await lengthen(labels);
  await page.locator('#login-language-btn').click();
  await labels.first().waitFor();
  await assertContained(labels, '[role="menuitemradio"]');
  await page.keyboard.press('Escape');
  await page.locator('#login-nickname').fill('注册布局');
  await page.locator('#login-pin').fill('2468');
  await page.locator('#login-submit-btn').click();
  await page.locator('#login-create-btn').waitFor();
  const actions = page.locator('fieldset m3e-button');
  await lengthen(actions);
  await assertContained(actions, 'fieldset');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test('pack odds, inventory and player progress reflow at narrow widths', async (t) => {
  const { page, ctx, userUin } = await player(t, '抽卡布局');
  ctx.sqlite.prepare('UPDATE users SET level = 50, chests = 3 WHERE uin = ?').run(userUin);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.reload();
  await button(page, tr('draw.showOdds')).click();
  const odds = page.locator('.home-odds-grid');
  await odds.waitFor();
  await lengthen(odds.locator('dt > span > span').nth(1));
  await page.evaluate(() => document.fonts.ready);
  const rows = await odds.locator('dd').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().y));
  assert.equal(rows.length, 4);
  assert.equal(new Set(rows).size, 1);
  const actions = page.locator('.home-pack-info m3e-button');
  await lengthen(actions);
  const opening = page.locator('.opening-desk .desk-actions m3e-button');
  await lengthen(opening);
  const quantities = page.locator('.home-tray-list button .tabular-nums');
  await lengthen(quantities);
  const claim = page.locator('.level-chest m3e-button');
  await lengthen(claim.locator('.font-display'));
  const title = page.locator('.app-top-bar [slot=title] > span');
  await lengthen(title);
  const batch = page.locator('#draw-batch');
  // A blank language pack leaves the icon and touch target in place.
  await batch.evaluate((control) => {
    for (const child of control.childNodes) if (child.nodeType === Node.TEXT_NODE) child.textContent = '';
  });
  await largeText(page);
  assert.ok(await batch.evaluate((el) => el.getBoundingClientRect().width >= 48));
  await assertContained(title, '.app-top-bar');
  await assertContained(claim, '.home-player');
  await assertContained(page.locator('.home-tray-list button').first(), '.home-tray-list');
  assert.ok(await page.locator('#app-scroll-region').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await assertContained(actions, '.home-pack-info');
  await assertContained(opening, '.opening-desk');
  await assertContained(quantities, 'button');
  await page.setViewportSize({ width: 568, height: 320 });
  await assertContained(claim, '.home-player');
  await assertContained(opening, '.opening-desk');
  await page.setViewportSize(narrow);
  assert.ok(
    await page.locator('.home-player-info').evaluate((el) => el.clientWidth >= el.parentElement!.clientWidth / 2),
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('#rail-toggle-btn').click();
  await page.locator('#desktop-nav-rail[mode=expanded]').waitFor();
  await assertContained(actions, '.home-pack-info');
  await assertContained(opening, '.opening-desk');
  assert.equal(await actions.count(), 1);
  await actions.last().click({ trial: true });
});

test('gift copy and cancel actions remain reachable with enlarged labels', async (t) => {
  const { page, ctx, userUin } = await player(t, '赠卡布局', { hasTouch: true });
  const cardId = ctx.seed.cards[0]!.id;
  await ctx.mintCopies(userUin, cardId, 2);
  await nav(page, tr('nav.gifts')).click();
  await chooseGiftCard(page, cardId);
  await button(page, tr('gifts.generate')).click();
  const actions = page.locator('.gift-code-actions m3e-button');
  await actions.last().waitFor();
  await lengthen(actions);
  await page.setViewportSize(narrow);
  await assertContained(actions, '.gift-code-actions');
  await largeText(page);
  await assertContained(actions, '.gift-code-actions');
  assert.ok(await page.locator('#app-scroll-region').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await actions.last().tap();
  await page.getByText(tr('gifts.emptyPending')).waitFor();
});

test('long collection summaries reflow and the archive scrolls independently of its header', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '图鉴布局');
  await ctx.mintCopies(userUin, ctx.seed.cards[0]!.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  const card = page.locator('button[data-collection-index]').first();
  await card.waitFor();
  await lengthen(card.locator('.collection-summary-title, .collection-summary-caption'));
  await lengthen(card.locator('.collection-summary-footer > span').first());
  const controls = page.locator('.collection-search-row > *');
  await page.setViewportSize(narrow);
  await assertContained(controls, '.collection-filters');
  await largeText(page);
  await assertContained(controls, '.collection-filters');
  await assertContained(card.locator('.collection-summary-copy > span'), '.collection-summary-copy');
  await page.locator('.collection-refine').click();
  await page.locator('.collection-sort summary').click();
  const chips = page.locator('#collection-options m3e-filter-chip');
  await lengthen(chips);
  await page.evaluate(() => document.fonts.ready);
  await assertContained(chips, '.collection-filters');
  assert.ok(await page.locator('#app-scroll-region').evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.locator('.collection-refine').click();
  await card.click();
  const body = page.locator('.collection-dialog-body');
  const heading = body.locator('.collection-record-heading').first();
  await lengthen(heading);
  const studyActions = page.locator('.study-actions m3e-button');
  await lengthen(studyActions);
  const badge = body.locator('.th-detail-featured-chip');
  await lengthen(badge);
  for (const size of [narrow, { width: 320, height: 568 }, { width: 640, height: 320 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(size);
    const header = await page.locator('.collection-dialog-header').boundingBox();
    const content = await body.boundingBox();
    assert.ok(header && content && content.height > 0);
    assert.ok(header.y + header.height <= content.y + 1);
    assert.ok(await body.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await assertContained(heading, '.collection-record');
    await assertContained(badge, '.th-detail-voice-card');
    await assertContained(studyActions, '.study-actions');
  }
});
