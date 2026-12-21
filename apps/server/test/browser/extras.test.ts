import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { extraSeed } from '../helpers/extras.js';
import { button, enterGame, nav, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);
async function visit(t: TestContext, stock: number) {
  const session = await setupPlayer(t, `回信${stock}`, { hasTouch: true, navigationWorker: false });
  const { ctx, page, userUin } = session;
  const { importSeedBundle } = await import('../../src/db/publication.js');
  await importSeedBundle(extraSeed(ctx.seed));
  ctx.sqlite.prepare('DELETE FROM user_packs WHERE user_uin=?').run(userUin);
  ctx.sqlite.prepare("INSERT INTO user_packs VALUES(?,'wish',?)").run(userUin, stock);
  await page.setViewportSize({ width: 360, height: 780 });
  await enterGame(page);
  await page.locator('[data-pack-sample="wish"]').tap();
  await page.locator('#wish-input').waitFor();
  return session;
}

test('a reply stays face down after a single wish and unlocks only its owner’s extra filter', async (t) => {
  const { page } = await visit(t, 2);
  const input = page.locator('#wish-input');
  await input.fill('/问签1');
  await page.locator('.wish-mention').tap();
  assert.equal(await input.inputValue(), '@来客1');
  await page.locator('#draw-single').tap();
  const next = page.locator('#draw-next');
  await next.tap();
  for (let index = 1; index <= 4; index++) {
    await page.getByText(tr('draw.position', { index, total: 4 })).waitFor();
    await next.tap();
  }
  await page.getByRole('heading', { name: tr('draw.reply') }).waitFor();
  assert.equal(await page.getByText('信已送达1').count(), 0);
  await next.tap();
  await page.getByText('信已送达1').waitFor();
  await next.tap();
  await page.getByText(tr('draw.summary', { packs: 1, cards: 4 })).waitFor();
  await page.locator('#draw-exit').tap();
  await input.fill('来客1');
  assert.equal(await page.locator('.wish-mention').count(), 0);
  await page.setViewportSize({ width: 1280, height: 820 });
  await nav(page, tr('nav.collection')).click();
  await page
    .locator('#collection-options m3e-filter-chip')
    .filter({ hasText: tr('collection.extras') })
    .click();
  await page.locator('.collection-summary').filter({ hasText: 'EX-01' }).waitFor();
  assert.equal(await page.locator('.collection-summary').count(), 1);
});

test('an interrupted batch preserves the first reply and can be read with the keyboard', async (t) => {
  const { page, ctx, userUin } = await visit(t, 21);
  const requests = new Set<string>();
  await page.route('**/api/gacha/open', async (route) => {
    requests.add(route.request().postDataJSON().requestId);
    if (requests.size === 1) return route.continue();
    await route.fetch();
    return route.abort();
  });
  await page.locator('#wish-input').fill('来客1');
  await page.locator('.wish-mention').press('Enter');
  assert.equal(await page.locator('#wish-input').inputValue(), '@来客1');
  await page.getByRole('button', { name: tr('draw.batchSize') }).tap();
  await page.getByRole('menuitemradio', { name: tr('draw.batchOption', { count: 21 }) }).tap();
  await page.locator('#draw-batch').tap();
  await page.getByText(tr('draw.partial', { count: 20 })).waitFor();
  await button(page, tr('draw.openReply')).press('Enter');
  await page.locator('#draw-next').press('Enter');
  await page.getByText('信已送达1').waitFor();
  await page.locator('#draw-exit').tap();
  await button(page, tr('draw.confirmPrevious')).tap();
  await page.waitForFunction((id) => !sessionStorage.getItem(`hifuu_draw_pending_v1:${id}`), userUin);
  assert.equal(requests.size, 2);
  assert.equal(
    ctx.sqlite
      .prepare("SELECT count(*) FROM card_instances WHERE owner_uin=? AND card_id='extra-card-1'")
      .pluck()
      .get(userUin),
    1,
  );
});

test('multi-request wishes keep the first reply in the summary and the replay', async (t) => {
  const { page, ctx, userUin } = await visit(t, 21);
  const calls: number[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/gacha/open')) calls.push(request.postDataJSON().count ?? 1);
  });
  await page.locator('#wish-input').fill('＠来客２');
  await page.getByRole('button', { name: tr('draw.batchSize') }).tap();
  await page.getByRole('menuitemradio', { name: tr('draw.batchOption', { count: 21 }) }).tap();
  await page.locator('#draw-batch').tap();
  for (const replay of [false, true]) {
    if (replay) {
      await page.reload();
      await page.locator('#draw-replay').tap();
    }
    await page.getByText(tr('draw.summary', { packs: 21, cards: 84 })).waitFor();
    await button(page, tr('draw.openReply')).tap();
    await page.locator('#draw-next').tap();
    await page.getByText('信已送达2').waitFor();
  }
  assert.deepEqual(calls, [20, 1]);
  assert.equal(
    ctx.sqlite
      .prepare("SELECT count(*) FROM card_instances WHERE owner_uin=? AND card_id='extra-card-2'")
      .pluck()
      .get(userUin),
    1,
  );
});

test('two summaries from one work open distinct plates in the Canvas reader', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '两版同框', { navigationWorker: false });
  await page.addInitScript({
    content: `const context = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
        return kind === 'webgl2' ? null : context.call(this, kind, ...args);
      };`,
  });
  const { importSeedBundle } = await import('../../src/db/publication.js');
  const seed = extraSeed(ctx.seed);
  const letter = seed.cards.find((card) => card.id === 'extra-card-1')!;
  letter.archive.zunTitle = '花间回信';
  await importSeedBundle(seed);
  await ctx.mintCopies(userUin, 'extra-card-1', 1);
  await ctx.mintCopies(userUin, 'extra-card-2', 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await page
    .locator('#collection-options m3e-filter-chip')
    .filter({ hasText: tr('collection.extras') })
    .click();
  for (const n of [1, 2]) {
    const summary = page.locator(`#collection-card-extra-card-${n}`);
    await summary.getByText(`未寄出的回信${n}`).waitFor();
    await summary.getByText(`EX-0${n}`, { exact: false }).waitFor();
    assert.equal(await summary.locator('canvas, img').count(), 0);
  }
  // Observe only the visible front. The reverse has its own instance code.
  const lines = await page.evaluateHandle(() => {
    const printed = new WeakMap<HTMLCanvasElement, string[]>();
    const paint = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      const runs = printed.get(this.canvas) ?? [];
      runs.push(args[0]);
      printed.set(this.canvas, runs);
      paint.apply(this, args);
    };
    return printed;
  });
  let original: number[] = [];
  await page.locator('#collection-card-extra-card-1').click();
  const dialog = page.locator('.collection-dialog:modal');
  for (const [step, number] of [1, 2, 1].entries()) {
    if (step) {
      const action = number === 2 ? tr('card.next') : tr('card.previous');
      await dialog.locator(`m3e-icon-button[aria-label="${action}"]`).click();
    }
    await dialog
      .locator('h2')
      .filter({ hasText: `来客${number}` })
      .waitFor();
    // Compare the illustration across A → B → A. A page turn can replace the
    // heading before the previous canvas is released.
    const sample = await page.waitForFunction(
      ({ first, same }) => {
        const front = document.querySelector<HTMLCanvasElement>(
          '.collection-dialog:modal [data-side=front] .print-plane > canvas',
        );
        if (!front || front.width < 480) return null;
        const grid = document.createElement('canvas');
        grid.width = 10;
        grid.height = 8;
        const brush = grid.getContext('2d')!;
        brush.drawImage(front, 0, 0, front.width, front.height * 0.6, 0, 0, grid.width, grid.height);
        const pixels = Array.from(brush.getImageData(0, 0, grid.width, grid.height).data);
        if (!pixels.some(Boolean)) return null;
        if (!first.length) return pixels;
        const difference = pixels.reduce((sum, value, i) => sum + Math.abs(value - first[i]!), 0) / pixels.length;
        return (same ? difference < 3 : difference > 10) ? pixels : null;
      },
      { first: original, same: number === 1 },
      { timeout: 6000 },
    );
    if (!step) original = (await sample.jsonValue())!;
    if (number === 1) {
      const canvas = dialog.locator('[data-side=front] .print-plane > canvas');
      const ink = await canvas.evaluate((node, printed) => printed.get(node as HTMLCanvasElement), lines);
      assert.deepEqual(ink, [
        letter.archive.zunTitle,
        letter.name,
        tr('card.serialAndRarity', { serial: 'EX-01', rarity: tr('card.rarity.L') }),
      ]);
    }
  }
});
