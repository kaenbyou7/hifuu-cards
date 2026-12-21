import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createValueFormatters } from '../../../web/src/i18n/formatters.js';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { enterGame, nav, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

test('a former byline finds a co-owner, combined filters keep one reader sequence, and cancel discards drafts', async (t) => {
  const { ctx, page, userUin } = await setupPlayer(t, '结伴检索');
  const { importSeedBundle } = await import('../../src/db/import-bundle.js');
  const seed = structuredClone(ctx.seed);
  const [first, second] = seed.members;
  const pair = seed.cards.find((c) => c.coOwnerUins?.length === 1);
  assert.ok(first && second && pair);
  const character = seed.cards.find((card) => card.kind === 'character' && card.memberUin === first.uin);
  assert.ok(character);
  character.archive.nickHistory = ['从前的天文学家'];
  pair.archive.ownerAliases = [{ uin: second.uin, name: 'Ｌｕｎａ　档案' }];
  pair.archive.occurredAt = '2025-12-31T17:05:00Z';
  pair.appearance = { composition: 'th06nc' };
  await importSeedBundle(seed);
  t.after(() => importSeedBundle(ctx.seed));
  for (const card of seed.cards.slice(0, 8)) await ctx.mintCopies(userUin, card.id, card === pair ? 2 : 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  const trigger = page.locator('.album-refine-trigger');
  const modal = page.locator('.album-refinement:modal');
  const cards = page.locator('.collection-summary');
  const results = modal.locator('.album-apply');
  const pick = (label: string) => modal.locator('.album-people m3e-list-option').filter({ hasText: label });
  await trigger.waitFor();
  const reads: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/collection')) reads.push(path);
  });
  await trigger.click();
  await modal.getByLabel(tr('collection.memberSearch')).fill('luna 档案');
  assert.equal(await modal.locator('.album-people m3e-list-option').count(), 1);
  await pick(second.displayName).click();
  await modal.getByLabel(tr('collection.memberSearch')).fill('天文学家');
  await modal.getByLabel(tr('collection.memberSearch')).press('ArrowDown');
  assert.ok(await pick(first.displayName).evaluate((option) => option === document.activeElement));
  await page.keyboard.press('Space');
  assert.equal(await modal.locator('m3e-input-chip').count(), 2);
  const artwork = modal.getByRole('combobox', { name: tr('collection.work') });
  await artwork.press('Enter');
  const list = modal.getByRole('listbox').filter({ has: page.locator('m3e-option') });
  await list.waitFor();
  await page.keyboard.press('Escape');
  await list.waitFor({ state: 'hidden' });
  assert.equal(await modal.isVisible(), true);
  const formats = createValueFormatters('zh-CN');
  const conditions = [
    ['signers', tr('collection.people', { count: 2 })],
    ['work', tr('work.th06nc')],
    ['year', formats.archiveYear('2026')],
    ['month', formats.archiveMonth('01')],
    ['fortune', '大吉'],
  ] as const;
  for (const [field, name] of conditions) {
    const select = modal.getByRole('combobox', { name: tr(`collection.${field}`) });
    await select.click();
    await list.getByRole('option', { name: tr('collection.withCount', { name, count: 1 }), exact: true }).click();
    await list.waitFor({ state: 'hidden' });
    assert.equal(await select.locator('[slot=value]').innerText(), name);
  }
  assert.equal(await modal.locator('footer output').innerText(), tr('collection.matchCount', { count: 1 }));
  assert.ok((await cards.count()) > 1);
  await results.click();
  await modal.waitFor({ state: 'hidden' });
  assert.equal(await cards.count(), 1);
  assert.equal(await cards.first().getAttribute('id'), `collection-card-${pair.id}`);
  await trigger.click();
  await modal.getByRole('button', { name: tr('collection.resetPanel') }).click();
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  assert.equal(await cards.count(), 1);
  assert.equal(await page.locator('.collection-applied m3e-input-chip').count(), 7);
  await page.locator('.collection-applied m3e-input-chip').filter({ hasText: first.displayName }).click();
  assert.equal(await page.locator('.collection-applied m3e-input-chip').count(), 6);
  assert.deepEqual(reads, []);
  await cards.first().click();
  await page.locator('.collection-dialog:modal').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#collection-reset').click();
  assert.ok((await cards.count()) > 1);
});

test('on a phone a range combines with a public hint, collapses on apply and clears when switching to duplicates', async (t) => {
  const { ctx, page, userUin } = await setupPlayer(t, '筛选缺卡', { hasTouch: true });
  const first = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, first.id, 2);
  await page.setViewportSize({ width: 360, height: 720 });
  await enterGame(page);
  await page
    .locator('.app-mobile-nav m3e-nav-item')
    .filter({ hasText: tr('nav.collection') })
    .tap();
  const refine = page.locator('.collection-refine');
  const dialog = page.locator('.album-refinement:modal');
  const options = page.locator('#collection-options');
  await refine.tap();
  await page.locator('.album-refine-trigger').tap();
  await dialog
    .locator('m3e-filter-chip')
    .filter({ hasText: tr('collection.lockedOnly') })
    .tap();
  assert.equal(await dialog.locator('.album-members').count(), 0);
  const from = dialog.getByLabel(tr('collection.serialFrom'));
  const to = dialog.getByLabel(tr('collection.serialTo'));
  const apply = dialog.locator('.album-apply');
  await from.fill('＃００３');
  await to.fill('2');
  assert.equal(await from.getAttribute('aria-invalid'), 'true');
  assert.ok(await apply.evaluate((el) => el.hasAttribute('disabled')));
  await from.fill('001');
  await to.fill('002');
  assert.notEqual(await from.getAttribute('aria-invalid'), 'true');
  assert.ok(await apply.isEnabled());
  const pack = dialog.getByRole('combobox', { name: tr('collection.hintPack') });
  await pack.tap();
  await dialog.getByRole('listbox').getByRole('option').nth(1).tap();
  assert.equal(await dialog.locator('footer output').innerText(), tr('collection.matchCount', { count: 1 }));
  await apply.tap();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await options.getAttribute('data-expanded'), 'false');
  assert.equal(await page.locator('.collection-summary-locked').count(), 1);
  await refine.tap();
  await options
    .locator('m3e-filter-chip')
    .filter({ hasText: tr('collection.duplicates') })
    .tap();
  await page.locator('button.collection-summary').waitFor();
  assert.equal(await page.locator('.collection-applied m3e-input-chip').count(), 1);
  assert.equal(await page.locator('.collection-summary-locked').count(), 0);
  assert.equal(await page.locator('button.collection-summary').count(), 1);
});

test('a public search and the private filter preview share a count at narrow widths and enlarged type', async (t) => {
  const { ctx, page, userUin } = await setupPlayer(t, '搜索与筛选');
  for (const card of ctx.seed.cards.slice(0, 3)) await ctx.mintCopies(userUin, card.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await page.locator('#collection-search').fill('#002');
  await page.waitForFunction(() => document.querySelectorAll('.collection-summary').length === 1);
  await page.locator('.album-refine-trigger').click();
  const dialog = page.locator('.album-refinement:modal');
  await dialog.waitFor();
  assert.equal(await dialog.locator('.album-people m3e-list-option').count(), 1);
  assert.equal(await dialog.locator('footer output').innerText(), tr('collection.matchCount', { count: 1 }));
  for (const width of [320, 620, 1280]) {
    await page.setViewportSize({ width, height: width === 620 ? 320 : 730 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), String(width));
    assert.ok(await dialog.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), String(width));
    assert.ok(
      await dialog.locator('.album-options').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      String(width),
    );
  }
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#collection-search').inputValue(), '#002');
});

test('an expanded member list scrolls independently and remains searchable on a short screen', async (t) => {
  const { ctx, page, userUin } = await setupPlayer(t, '浏览名单');
  for (const card of ctx.seed.cards) await ctx.mintCopies(userUin, card.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await page.locator('.album-refine-trigger').click();
  await page.setViewportSize({ width: 680, height: 360 });
  const people = page.locator('.album-people');
  const browse = page.locator('.album-browse');
  await browse.click();
  assert.equal(await browse.getAttribute('aria-expanded'), 'true');
  assert.ok(await people.evaluate((el) => el.scrollHeight > el.clientHeight));
  await people.locator('m3e-list-option').last().click();
  const dialog = page.locator('.album-refinement:modal');
  await dialog.locator('m3e-input-chip').waitFor();
  await dialog.getByLabel(tr('collection.memberSearch')).fill('无匹配的名字');
  await dialog.getByText(tr('collection.noMembers')).waitFor();
  await dialog.locator('m3e-input-chip m3e-icon-button').click();
  await dialog.locator('m3e-input-chip').waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
});
