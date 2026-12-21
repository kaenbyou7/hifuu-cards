import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { enterGame, isAlbumRequest, nav, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

async function largeAlbum(page: Page, moveLast = false) {
  const extra = 2400;
  const farSerial = 10000 + extra;
  await page.route(isAlbumRequest, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (moveLast) {
      const far = json.data.cards.reduce((a: { card: { serial: number } }, b: { card: { serial: number } }) =>
        a.card.serial > b.card.serial ? a : b,
      );
      far.card.serial = farSerial;
      const finalRate = json.data.rates.pop();
      json.data.rates.push(...Array(extra).fill(0), finalRate);
    } else json.data.rates.push(...Array(extra).fill(0));
    await route.fulfill({ response, json });
  });
  await page.route('**/api/collection/index', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const cards = json.data.entries;
    const base = cards[0];
    const far = moveLast ? cards.pop() : undefined;
    cards.push(
      ...Array.from({ length: extra }, (_, i) => ({
        ...base,
        card: { ...base.card, serial: 10000 + i },
      })),
    );
    if (far) cards.push({ ...far, card: { ...far.card, serial: farSerial } });
    await route.fulfill({ response, json });
  });
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await page.locator('.collection-summary').first().waitFor();
}

async function sampleAlbum(page: Page, fraction?: number) {
  return page.evaluate(async (target) => {
    const region = document.getElementById('app-scroll-region')!;
    if (target !== undefined) region.scrollTop = target * (region.scrollHeight - region.clientHeight);
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
    const top = document.querySelector('.app-top-bar')!.getBoundingClientRect().bottom;
    const bottom = region.getBoundingClientRect().bottom;
    const center = bottom - region.clientHeight / 2;
    const cells = [...document.querySelectorAll('.collection-summary')];
    const anchor = cells
      .find((el) => el.getBoundingClientRect().bottom + 12 >= center)
      ?.querySelector('.collection-summary-footer')?.textContent;
    const visible = cells.flatMap((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.bottom < top + 16 || rect.top > bottom - 16) return [];
      return [el.querySelector('.collection-summary-footer')!.textContent!];
    });
    return {
      visible,
      anchor,
      mounted: cells.length,
      remaining: region.scrollHeight - region.clientHeight - region.scrollTop,
    };
  }, fraction);
}

test('keep the visible album row through rotation and tab changes far beyond the first window', async (t) => {
  const { page } = await setupPlayer(t, '旋转图鉴');
  await largeAlbum(page);
  const album = await sampleAlbum(page, 0.47);
  assert.ok(album.anchor);
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    const after = await sampleAlbum(page);
    assert.ok(after.visible.includes(album.anchor), JSON.stringify([viewport, album, after]));
    assert.ok(after.mounted <= 60);
  }
  await nav(page, tr('nav.market')).click();
  await page.locator('.market-page').waitFor();
  await page.setViewportSize({ width: 410, height: 920 });
  await page
    .locator('m3e-nav-item:visible')
    .filter({ hasText: tr('nav.collection') })
    .first()
    .click();
  await page.locator('.collection-summary').first().waitFor();
  const returned = await sampleAlbum(page);
  assert.ok(returned.visible.includes(album.anchor), JSON.stringify([album, returned]));
});

test('scrollbar jumps do not expose a screen of spacers or strand the final row', async (t) => {
  const { page } = await setupPlayer(t, '图鉴长卷');
  await largeAlbum(page);
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 730 });
    await sampleAlbum(page, 0);
    const blanks = await page.evaluate(async () => {
      const region = document.getElementById('app-scroll-region')!;
      const missed: number[] = [];
      for (const step of [0.12, 0.8, 0.45, 0.85, 0.16, 0.58, 0.99, 0.2]) {
        await new Promise(requestAnimationFrame);
        region.scrollTop = (region.scrollHeight - region.clientHeight) * step;
        await new Promise(requestAnimationFrame);
        const center = region.getBoundingClientRect().top + region.clientHeight / 2;
        if (
          ![...document.querySelectorAll('.collection-grid')].some((el) => {
            const rect = el.getBoundingClientRect();
            return rect.top <= center && rect.bottom + 12 >= center;
          })
        )
          missed.push(step);
      }
      return missed;
    });
    assert.deepEqual(blanks, []);
    const end = await sampleAlbum(page, 1);
    assert.ok(
      end.visible.some((x) => x.includes('12399')),
      JSON.stringify(end),
    );
    assert.ok(end.remaining <= 2, JSON.stringify(end));
  }
});

test('Tab reaches a distant owned print after closing the reader even across thousands of locked cards', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '稀疏图鉴');
  const sorted = ctx.seed.cards.toSorted((a, b) => a.serial - b.serial);
  const first = sorted[0]!.id;
  const far = sorted.at(-1)!.id;
  await ctx.mintCopies(userUin, first, 1);
  await ctx.mintCopies(userUin, far, 1);
  await largeAlbum(page, true);
  const control = (id: string) => page.locator(`[id="collection-card-${id}"]`);
  await control(first).click();
  await page.locator('.collection-dialog:modal').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog:modal').waitFor({ state: 'hidden' });
  const focus = () => page.evaluate(() => document.activeElement?.id);
  assert.equal(await focus(), `collection-card-${first}`);
  await page.keyboard.press('Tab');
  await sampleAlbum(page);
  assert.equal(await focus(), `collection-card-${far}`);
  assert.ok(
    await control(far).evaluate(
      (node) => node.getBoundingClientRect().top < innerHeight && node.getBoundingClientRect().bottom > 0,
    ),
  );
  await page.keyboard.press('Shift+Tab');
  await sampleAlbum(page);
  assert.equal(await focus(), `collection-card-${first}`);
  assert.ok(
    await control(first).evaluate(
      (node) => node.getBoundingClientRect().top < innerHeight && node.getBoundingClientRect().bottom > 0,
    ),
  );
});

test('a locked first screen still has a tab stop for the only readable print', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '孤张图鉴');
  const far = ctx.seed.cards.toSorted((a, b) => a.serial - b.serial).at(-1)!.id;
  await ctx.mintCopies(userUin, far, 1);
  await largeAlbum(page, true);
  const target = page.locator(`[id="collection-card-${far}"]`);
  const before = await sampleAlbum(page, 0);
  assert.ok(before.mounted <= 60);
  await page.locator('.collection-sort summary').focus();
  await page.keyboard.press('Tab');
  await sampleAlbum(page);
  assert.ok(await target.evaluate((node) => node === document.activeElement));
  assert.ok(
    await target.evaluate(
      (node) => node.getBoundingClientRect().top < innerHeight && node.getBoundingClientRect().bottom > 0,
    ),
  );
});
