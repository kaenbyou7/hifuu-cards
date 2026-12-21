import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogs, type SupportedLocale } from '../../../web/src/i18n/catalog.js';
import { createTranslator, documentTitle, LOCALE_KEY } from '../../../web/src/i18n/index.js';
import { button, enterGame, setupPlayer } from './fixture.js';

const translator = (locale: SupportedLocale) => createTranslator(locale, catalogs[locale]);

test('the login language menu overrides the browser and can return to its script preference', async (t) => {
  const { page } = await setupPlayer(t, '語言選單', { locale: 'zh-HK' });
  await page.context().clearCookies();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  const saved = () => page.evaluate((key) => localStorage.getItem(key), LOCALE_KEY);
  for (const [current, next] of [
    ['zh-TW', 'en-US'],
    ['en-US', 'ja-JP'],
    ['ja-JP', null],
  ] as const) {
    const tr = translator(current);
    await page.locator(`html[lang="${current}"] #login-nickname`).waitFor();
    assert.equal(await page.title(), documentTitle(tr));
    assert.equal(await page.locator('#boot-loading').textContent(), tr('app.loading', { name: tr('brand.name') }));
    await page.getByRole('button', { name: tr('language.switch') }).click();
    const menu = page.getByRole('menu', { name: tr('language.switch') });
    const name = next ? catalogs[next]['language.name'] : tr('language.automatic');
    await menu.getByRole('menuitemradio', { name, exact: !!next }).click();
    await page.locator(`html[lang="${next ?? 'zh-TW'}"] #login-nickname`).waitFor();
    assert.equal(await saved(), next);
  }
  assert.equal(await page.title(), documentTitle(translator('zh-TW')));
});

test('the entry screen can explain a failed download in the selected language without the app bundle', async (t) => {
  const { page } = await setupPlayer(t, '起動確認', { builtAssets: true, navigationWorker: false, locale: 'en-US' });
  const tr = translator('ja-JP');
  await page.addInitScript((key) => localStorage.setItem(key, 'ja-JP'), LOCALE_KEY);
  await page.route('**/assets/index-*.js', (route) => route.abort('failed'));
  await page.goto('/');
  await page.locator('#boot-error').waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'ja-JP');
  assert.equal(await page.title(), documentTitle(tr));
  assert.equal(await page.locator('#boot-loading').textContent(), tr('app.loading', { name: tr('brand.name') }));
  assert.equal(await page.locator('#boot-error').innerText(), tr('app.bootFailed'));
  assert.equal(await page.locator('#boot-retry').innerText(), tr('app.reloadSite'));
});

for (const locale of ['zh-TW', 'en-US', 'ja-JP'] as const) {
  test(`${locale} covers the mobile navigation, pack results and card reader`, async (t) => {
    const { page, ctx, userUin } = await setupPlayer(t, `Local ${locale}`, { locale });
    ctx.sqlite.prepare('UPDATE user_packs SET quantity = 12 WHERE user_uin = ?').run(userUin);
    const tr = translator(locale);
    await page.setViewportSize({ width: 320, height: 690 });
    await enterGame(page);
    assert.equal(await page.locator('html').getAttribute('lang'), locale);
    assert.equal(await page.title(), documentTitle(tr));
    await page
      .locator('#draw-batch')
      .filter({ hasText: tr('pack.openBatch', { count: 12 }) })
      .waitFor();
    await page.evaluate(() => document.fonts.ready);
    const single = await page.locator('#draw-single').boundingBox();
    const batch = await page.locator('#draw-batch').boundingBox();
    assert.ok(single && batch && Math.abs(single.y - batch.y) < 1);
    const checkWidth = async () => {
      await page.evaluate(() => document.fonts.ready);
      const large = await page
        .locator('html,body,#app-scroll-region,dialog[open]')
        .evaluateAll((nodes) =>
          nodes.filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => node.localName),
        );
      assert.deepEqual(large, []);
    };
    await button(page, tr('draw.showOdds')).click();
    await page.getByText(tr('draw.oddsTitle'), { exact: true }).waitFor();
    await checkWidth();
    await button(page, tr('draw.showOdds')).click();
    await page.locator('#draw-single').click();
    await page.getByRole('heading', { name: tr('draw.result') }).waitFor();
    await button(page, tr('draw.all')).click();
    const tile = page.locator('.draw-tile').first();
    await tile.waitFor();
    await checkWidth();
    await tile.click();
    const close = page.getByRole('button', { name: tr('card.closeDetails') });
    await close.waitFor();
    await checkWidth();
    await close.click();
    await page.locator('#draw-exit').click();
    for (const [tab, label] of [
      ['nav.market', 'market.dailyShelf'],
      ['nav.rank', 'rank.collectionHelp'],
      ['nav.gifts', 'gifts.packTitle'],
      ['nav.collection', 'collection.progressAndFilters'],
      ['nav.draw', 'pack.mine'],
    ] as const) {
      await page
        .locator('.app-mobile-nav')
        .getByRole('button', { name: tr(tab), exact: true })
        .click();
      await page.getByText(tr(label), { exact: true }).first().waitFor();
      await checkWidth();
    }
  });
}
