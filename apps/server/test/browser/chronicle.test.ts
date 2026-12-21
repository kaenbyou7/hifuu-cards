import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { BASE_REGEN_CAP } from '@hifuu/shared';
import type { Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { letterSeed } from '../helpers/chronicle.js';
import { button, enterGame, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);
async function setup(t: TestContext, name: string, stock: Record<string, number>) {
  const visit = await setupPlayer(t, name, { hasTouch: true, navigationWorker: false });
  const { page, ctx, userUin } = visit;
  const { importSeedBundle } = await import('../../src/db/import-bundle.js');
  await importSeedBundle(letterSeed(ctx.seed));
  ctx.sqlite.prepare('DELETE FROM user_packs WHERE user_uin=?').run(userUin);
  const grant = ctx.sqlite.prepare('INSERT INTO user_packs(user_uin,pack_id,quantity) VALUES (?,?,?)');
  for (const [id, n] of Object.entries(stock)) grant.run(userUin, id, n);
  await page.setViewportSize({ width: 360, height: 780 });
  await enterGame(page);
  return visit;
}

async function chooseBatch(page: Page, count: number) {
  await page.getByRole('button', { name: tr('draw.batchSize') }).tap();
  await page.getByRole('menuitemradio', { name: tr('draw.batchOption', { count }) }).tap();
  await page.getByRole('button', { name: tr('pack.openBatch', { count }), exact: true }).waitFor();
}

test('enlarged type leaves the split action and quantity menu reachable at the stock cap', async (t) => {
  const { page } = await setup(t, '数量菜单', { chronicle: BASE_REGEN_CAP });
  await page.setViewportSize({ width: 320, height: 680 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await chooseBatch(page, BASE_REGEN_CAP);
  const arrow = page.getByRole('button', { name: tr('draw.batchSize') });
  const area = await page.locator('.desk-actions').boundingBox();
  const action = await page.locator('#draw-batch').boundingBox();
  const menu = await arrow.boundingBox();
  assert.ok(area && action && menu);
  assert.ok(action.x >= area.x - 1 && action.x + action.width <= menu.x + 1);
  assert.ok(menu.width >= 48 && menu.x + menu.width <= area.x + area.width + 1);
  assert.ok((await page.locator('#draw-batch').innerText()).includes(String(BASE_REGEN_CAP)));
  await arrow.tap();
  await page
    .getByRole('menuitemradio', { checked: true, name: tr('draw.batchOption', { count: BASE_REGEN_CAP }) })
    .waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: tr('pack.openBatch', { count: BASE_REGEN_CAP }) }).waitFor();
});

test('tapping the exposed pack dismisses either picker without opening a pack', async (t) => {
  const { page } = await setup(t, '关闭菜单', { pilgrimage: 41 });
  await page.locator('[data-pack-sample="pilgrimage"]').tap();
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/gacha/open')) requests.push(request.url());
  });
  const pickers = [
    [page.getByRole('combobox', { name: tr('pack.composition') }), page.getByRole('listbox')],
    [page.getByRole('button', { name: tr('draw.batchSize') }), page.getByRole('menu')],
  ] as const;
  for (const [trigger, popup] of pickers) {
    await trigger.tap();
    await popup.waitFor();
    const pack = await page.locator('.sealed-pack').boundingBox();
    assert.ok(pack);
    await page.touchscreen.tap(pack.x + pack.width / 2, pack.y + 16);
    await popup.waitFor({ state: 'hidden' });
    assert.deepEqual(requests, []);
  }
  assert.equal(await page.locator('.opening-desk').getAttribute('data-phase'), 'sealed');
});

test('touch desk keeps the chosen artwork for preview, receipt and one more pack', async (t) => {
  const { page } = await setup(t, '巡礼选择', { pilgrimage: 3 });
  await page.locator('[data-pack-sample="pilgrimage"]').tap();
  const opened: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/gacha/open')) opened.push(r.url());
  });
  const picker = page.getByRole('combobox', { name: tr('pack.composition') });
  await picker.tap();
  const list = page.getByRole('listbox');
  await list.waitFor();
  assert.equal(await list.getByRole('option').count(), 21);
  const listId = await list.getAttribute('id');
  assert.ok(listId);
  assert.equal(await picker.getAttribute('aria-controls'), listId);
  assert.equal(await picker.getAttribute('aria-expanded'), 'true');
  await list.getByRole('option', { name: tr('work.th06nc') }).tap();
  const odds = page.waitForResponse((r) => r.url().includes('/gacha/odds?') && r.url().includes('composition=th06nc'));
  await button(page, tr('draw.showOdds')).tap();
  assert.equal((await odds).status(), 200);
  assert.deepEqual(opened, [], 'A tap on the artwork list must not reach the pack below it');
  await page.getByText(tr('draw.pool', { count: 6, total: 6 })).waitFor();
  const first = page.waitForResponse('**/api/gacha/open');
  await page.locator('#draw-batch').evaluate((el) => el.scrollIntoView());
  await page.locator('#draw-single').tap();
  assert.equal((await first).request().postDataJSON().composition, 'th06nc');
  await button(page, tr('draw.all')).first().tap();
  await page
    .locator('.draw-summary')
    .getByText(/重制版/)
    .waitFor();
  const next = page.waitForResponse('**/api/gacha/open');
  await page.locator('#draw-again').tap();
  assert.equal((await next).request().postDataJSON().composition, 'th06nc');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

test('a sealed letter hides its name, only reveals on opening and keeps each story on one page', async (t) => {
  const { page } = await setup(t, '夹层', { 'letter-01': 2 });
  await page.locator('[data-pack-sample="letter-01"]').tap();
  await page.locator('.letter-clue').waitFor();
  assert.equal(await button(page, tr('draw.showOdds')).count(), 0);
  assert.equal(await page.getByText(tr('letter.gathering')).count(), 0);
  await page.locator('#draw-batch').tap();
  await page.getByText(tr('story.gathering')).waitFor();
  assert.equal(await page.locator('.draw-tile').count(), 6);
  await button(page, tr('common.nextPage')).tap();
  await page.getByText(tr('common.page', { page: 2, pages: 2 })).waitFor();
  assert.equal(await page.locator('.draw-tile').count(), 6);
});

test('a 41-pack double tap submits 20 + 20 + 1 and replays the aggregate without spending again', async (t) => {
  const { page, ctx, userUin } = await setup(t, '连续开封', { chronicle: 41 });
  const posts: number[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/gacha/open')) posts.push(r.postDataJSON().count ?? 1);
  });
  await chooseBatch(page, 41);
  assert.deepEqual(posts, []);
  await page.locator('#draw-batch').evaluate((el) => {
    (el as HTMLElement).click();
    (el as HTMLElement).click();
  });
  const summary = page.getByText(tr('draw.summary', { packs: 41, cards: 410 }));
  await summary.waitFor();
  await page
    .locator('.draw-summary')
    .getByText(tr('draw.enclosures', { count: 2 }))
    .waitFor();
  await page.reload();
  await page.locator('#draw-replay').tap();
  await summary.waitFor();
  assert.deepEqual(posts, [20, 20, 1]);
  assert.equal(ctx.sqlite.prepare('SELECT base_spent FROM users WHERE uin=?').pluck().get(userUin), 41);
});

test('a lost second reply stops a larger order and leaves exactly that request recoverable', async (t) => {
  const { page, ctx, userUin } = await setup(t, '批次断线', { chronicle: 61 });
  const requests = new Set<string>();
  await page.route('**/api/gacha/open', async (route) => {
    requests.add(route.request().postDataJSON().requestId);
    if (requests.size === 1) return route.continue();
    await route.fetch();
    return route.abort();
  });
  await chooseBatch(page, 61);
  await page.locator('#draw-batch').tap();
  await page.getByText(tr('draw.partial', { count: 20 })).waitFor();
  await page.locator('#draw-exit').tap();
  await button(page, tr('draw.confirmPrevious')).tap();
  await page.waitForFunction((id) => !sessionStorage.getItem(`hifuu_draw_pending_v1:${id}`), userUin);
  assert.equal(requests.size, 2);
  assert.equal(ctx.sqlite.prepare('SELECT base_spent FROM users WHERE uin=?').pluck().get(userUin), 40);
});
