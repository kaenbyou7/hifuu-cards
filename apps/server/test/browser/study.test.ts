import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Locator, Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, enterGame, nav, player, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);
const mobile = (page: Page, label: string) => page.locator('.app-mobile-nav m3e-nav-item').filter({ hasText: label });
const action = (page: Page, label: string) => page.locator('.study-actions m3e-button').filter({ hasText: label });

function starPattern(print: Locator) {
  // Compare only the registration dots. Font fallback timing must not enter this check.
  return print.evaluate((el) => {
    if (!(el instanceof HTMLCanvasElement)) throw new Error('Expected a reverse');
    const ctx = el.getContext('2d')!;
    const scale = el.width / 600;
    const data = ctx.getImageData(170 * scale, 182 * scale, 260 * scale, 110 * scale);
    let hash = 0;
    for (const byte of data.data) hash = (Math.imul(hash, 31) + byte) | 0;
    return String(hash);
  });
}

async function expectCutPair(parent: Locator) {
  const sheets = parent.locator('[data-stock=spread] canvas');
  await sheets.last().waitFor();
  assert.equal(await sheets.count(), 2);
  for (const sheet of await sheets.all()) {
    const cut = await sheet.evaluate((el) => {
      if (!(el instanceof HTMLCanvasElement)) throw new Error('Expected a printed card');
      const { width, height } = el;
      const ctx = el.getContext('2d')!;
      const corners = [0, width - 1].flatMap((x) => [0, height - 1].map((y) => ctx.getImageData(x, y, 1, 1).data[3]));
      const center = ctx.getImageData(width / 2, height / 2, 1, 1).data[3];
      const r = el.getBoundingClientRect();
      return { corners, center, ratio: r.width / r.height };
    });
    assert.deepEqual(cut.corners, [0, 0, 0, 0]);
    assert.equal(cut.center, 255);
    assert.ok(Math.abs(cut.ratio - 600 / 810) < 0.003);
  }
  const left = await sheets.first().boundingBox();
  const right = await sheets.last().boundingBox();
  assert.ok(left && right && Math.abs(left.x + left.width - right.x) < 1);
}

test('locked summaries retain distinct rarity colors and a centered lock at desktop, phone and enlarged text sizes', async (t) => {
  const { page } = await player(t, '未解锁图标');
  await nav(page, tr('nav.collection')).click();
  const frame = page.locator('.collection-summary-locked').first();
  await frame.waitFor();
  assert.equal(await frame.locator('canvas, img, .still-print').count(), 0);
  assert.equal(await frame.evaluate((node) => node.matches('button, [tabindex], [role=button]')), false);
  await page.evaluate(() => document.fonts.ready);
  const colors = await page
    .locator('.collection-summary-locked')
    .evaluateAll((entries) => entries.map((entry) => getComputedStyle(entry).backgroundColor));
  assert.equal(new Set(colors).size, 4);
  for (const [width, font] of [
    [1440, 100],
    [390, 100],
    [320, 200],
  ] as const) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate((percent) => {
      document.documentElement.style.fontSize = `${percent}%`;
    }, font);
    await frame.scrollIntoViewIfNeeded();
    const lock = await frame.locator('.collection-lock').boundingBox();
    const title = await frame.locator('.collection-summary-title').boundingBox();
    const slot = await frame.locator('.collection-portrait').boundingBox();
    assert.ok(lock && title && slot && lock.width > 0 && lock.height > 0);
    assert.ok(slot.x + slot.width <= title.x);
    assert.ok(Math.abs(lock.x + lock.width / 2 - slot.x - slot.width / 2) < 1);
    assert.ok(Math.abs(lock.y + lock.height / 2 - slot.y - slot.height / 2) < 1);
    assert.ok(await frame.evaluate((el) => el.scrollWidth <= el.clientWidth));
  }
});

test('touch study, paired artwork, pan and two Escape gestures work without WebGL', async (t) => {
  const { page, ctx, userUin } = await player(t, '纯纸合绘', { hasTouch: true });
  await page.addInitScript({
    content: `
    window.createImageBitmap = async () => {
      throw new DOMException('Bitmap conversion unavailable', 'NotSupportedError');
    };
    const context = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
      return kind === 'webgl2' ? null : context.call(this, kind, ...args);
    };
  `,
  });
  for (const [i, card] of ctx.seed.cards.slice(0, 2).entries()) {
    ctx.sqlite
      .prepare('UPDATE card_templates SET appearance_json=? WHERE id=?')
      .run(JSON.stringify({ panorama: { id: 'crossing', half: i === 0 ? 'left' : 'right' } }), card.id);
    await ctx.mintCopies(userUin, card.id, 2);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.locator('.sealed-pack [data-renderer]').waitFor();
  assert.equal(await page.locator('.sealed-pack .physical-print').getAttribute('data-renderer'), 'canvas');
  await mobile(page, tr('nav.collection')).tap();
  await page.locator('button[data-collection-index]').first().tap();
  const dialog = page.locator('.collection-dialog:modal');
  await dialog.locator('.physical-print[data-renderer=canvas]').waitFor();
  await action(page, tr('print.back')).tap();
  const reverse = dialog.locator('[data-side=back] .print-plane > canvas');
  await reverse.waitFor();
  await dialog.locator('.collection-copies summary').tap();
  const chips = dialog.locator('.collection-record m3e-filter-chip');
  await chips.last().waitFor();
  const first = await starPattern(reverse);
  for (const index of [1, 0]) {
    await chips.nth(index).tap();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.equal((await starPattern(reverse)) === first, index === 0);
  }
  await action(page, tr('print.light')).tap();
  await dialog.locator('.print-reflection canvas').waitFor();
  await action(page, tr('print.alignment')).tap();
  await expectCutPair(dialog.locator('.combined-print'));
  const spread = await dialog.locator('.combined-print').boundingBox();
  assert.ok(spread && Math.abs(spread.width / spread.height - 1200 / 810) < 0.01);
  await action(page, tr('print.zoom')).tap();
  const loupe = page.locator('.print-loupe:modal');
  await expectCutPair(loupe);
  const image = loupe.locator('.print-viewport > div');
  const before = await image.boundingBox();
  await loupe.getByRole('button', { name: tr('print.zoomIn'), exact: true }).tap();
  await page.keyboard.press('ArrowRight');
  const after = await image.boundingBox();
  assert.ok(before && after && after.x < before.x && after.width > before.width);
  await expectCutPair(loupe);
  await page.keyboard.press('Escape');
  await loupe.waitFor({ state: 'detached' });
  assert.ok(await dialog.isVisible());
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('dialog:modal').count(), 0);
  await mobile(page, tr('nav.draw')).tap();
  await page.locator('.sealed-pack').tap();
  await page.locator('.dealt-card[data-top=true] [data-side=back]').waitFor();
  await page.locator('.dealt-card[data-top=true]').tap();
  await page.locator('.dealt-card[data-top=true] [data-side=front][data-renderer=canvas]').waitFor();
});

test('only the foremost subject owns the stage and a lost context leaves a usable print', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '观察反光');
  const card = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, card.id, 2);
  await enterGame(page);
  const renderer = await page.evaluate(() =>
    document.createElement('canvas').getContext('webgl2') ? 'webgl2' : 'canvas',
  );
  await page.locator(`.sealed-pack [data-renderer="${renderer}"]`).waitFor();
  if (renderer === 'webgl2') {
    // Strict Mode can replace the surface between separate reads. Target the
    // live GPU of the visible pack and check its GL state in the same callback.
    const canvas = page.locator('.sealed-pack .physical-print[data-renderer=webgl2] .print-gpu');
    const supported = await canvas.evaluate((el) => {
      if (!(el instanceof HTMLCanvasElement)) throw new Error('Missing stage');
      const gl = el.getContext('webgl2')!;
      if (gl.getError() !== gl.NO_ERROR) throw new Error('GL error on initial paint');
      const lose = gl.getExtension('WEBGL_lose_context');
      if (!lose) return false;
      el.addEventListener('webglcontextlost', () => setTimeout(() => lose.restoreContext(), 370), { once: true });
      lose.loseContext();
      return true;
    });
    if (supported) {
      await page.locator('.sealed-pack [data-renderer=canvas] .print-plane canvas').first().waitFor();
      await page.locator('.sealed-pack [data-renderer=webgl2]').waitFor();
    }
  }
  await nav(page, tr('nav.collection')).click();
  const tile = page.locator('button[data-collection-index]');
  await tile.waitFor();
  assert.equal(await tile.locator('canvas, .still-print').count(), 0);
  assert.equal(await page.locator('.print-gpu').count(), 0);
  await tile.click();
  const study = page.locator('.study-print .physical-print');
  await page.locator(`.study-print [data-renderer="${renderer}"]`).waitFor();
  const rect = await study.boundingBox();
  assert.ok(rect && Math.abs(rect.width / rect.height - 600 / 810) < 0.005);
  await action(page, tr('print.back')).click();
  await page.locator('.study-print [data-side=back]').waitFor();
  await page.locator('.collection-copies summary').click();
  await page.locator('.collection-record m3e-filter-chip:not([selected])').click();
  await page.locator('.study-print [data-side=back]').waitFor();
  assert.ok((await page.locator('.print-gpu').count()) <= 1);
  await page.keyboard.press('Escape');
  await nav(page, tr('nav.draw')).click();
  await page.locator(`.sealed-pack [data-renderer="${renderer}"]`).waitFor();
});

test('both pack controls fit a compact phone and switching to a short landscape preserves scale', async (t) => {
  const { page } = await player(t, '横竖屏', { hasTouch: true });
  const wrapper = page.locator('.sealed-pack');
  await wrapper.waitFor();
  for (const size of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(size);
    const rect = await wrapper.boundingBox();
    assert.ok(rect && Math.abs(rect.width / rect.height - 704 / 1000) < 0.003);
    const mobileNav = await page.locator('.app-mobile-nav').boundingBox();
    for (const id of ['#draw-single', '#draw-batch']) {
      const box = await page.locator(id).boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= size.width);
      assert.ok(box.y + box.height <= (mobileNav?.y ?? size.height) + 1, `${size.width} ${id}`);
    }
  }
});

test('the same copy keeps its reverse star pattern when received as a gift', async (t) => {
  const sender = await setupPlayer(t, '留星');
  const recipient = await player(t, '拾星');
  const { ctx } = sender;
  const card = ctx.seed.cards[2]!;
  const codes = await ctx.mintCopies(sender.userUin, card.id, 2);
  await enterGame(sender.page);
  const seen: string[] = [];
  async function reverse(page: Page) {
    await action(page, tr('print.back')).click();
    await page.locator('.study-print [data-side=back]').waitFor();
    await action(page, tr('print.zoom')).click();
    // The first frame can still have the original study resolution.
    // Hash the high-resolution image on both sides of the gift.
    const print = page.locator('.print-loupe:modal canvas:not(.print-proof)');
    await print.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const pattern = await starPattern(print);
    await page.keyboard.press('Escape');
    await page.locator('.print-loupe:modal').waitFor({ state: 'detached' });
    return pattern;
  }
  await nav(sender.page, tr('nav.collection')).click();
  await sender.page.locator('button[data-collection-index]').click();
  await sender.page.locator('.collection-copies summary').click();
  for (const code of codes) {
    await sender.page.locator('.collection-record m3e-filter-chip').filter({ hasText: code }).click();
    await sender.page.locator('.collection-dialog-header').filter({ hasText: code }).waitFor();
    seen.push(await reverse(sender.page));
    await action(sender.page, tr('print.front')).click();
  }
  assert.notEqual(seen[0], seen[1]);
  const gift = await ctx.submit('/api/gifts/pack', {
    cookie: sender.cookie,
    json: {
      cardId: card.id,
      intent: 'submit',
      instanceCode: codes[1],
    },
  });
  assert.equal(gift.status, 201);
  await nav(recipient.page, tr('nav.gifts')).click();
  await recipient.page.locator('#gift-redeem-input').fill(gift.read('packGift').code);
  await button(recipient.page, tr('gifts.redeemAction')).click();
  await recipient.page.locator('.gift-view').filter({ hasText: codes[1] }).click();
  await recipient.page.locator('.collection-dialog-header').filter({ hasText: codes[1] }).waitFor();
  await recipient.page.locator('.collection-copies summary').click();
  await recipient.page.locator('.collection-selected-copy').getByText(tr('card.sourceGift')).waitFor();
  assert.equal(await reverse(recipient.page), seen[1]);
});

test('changing copy codes keeps the same painted surface and the controls stay still across a flip', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '连续换码');
  const card = ctx.seed.cards[0]!;
  const codes = await ctx.mintCopies(userUin, card.id, 3);
  await enterGame(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await nav(page, tr('nav.collection')).click();
  await page.locator('button[data-collection-index]').click();
  const print = page.locator('.study-print .physical-print');
  await page.locator('.collection-copies summary').click();
  const chips = page.locator('.collection-record m3e-filter-chip');
  await chips.last().waitFor();
  const renderer = await page.evaluate(() =>
    document.createElement('canvas').getContext('webgl2') ? 'webgl2' : 'canvas',
  );
  await page.locator(`.study-print [data-side=front][data-renderer=${renderer}]`).waitFor();
  await page.evaluate(() => document.fonts.ready);
  const initial = await print.boundingBox();
  assert.ok(initial);
  const proof = await print.evaluateHandle((el) => {
    const surface = el.querySelector('.print-gpu') ?? el.querySelector('.print-plane');
    const changes: string[] = [];
    const monitor = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes' || record.removedNodes.length) changes.push(record.type);
      }
    });
    monitor.observe(el, { childList: true, attributes: true, attributeFilter: ['data-renderer'] });
    return { surface, monitor, changes };
  });
  for (const side of ['front', 'back'] as const) {
    if (side === 'back') {
      await action(page, tr('print.light')).click();
      await action(page, tr('print.back')).click();
    }
    for (const code of codes) {
      await chips.filter({ hasText: code }).click();
      await page.locator('.collection-dialog-header').filter({ hasText: code }).waitFor();
      await page.locator(`.study-print [data-side=${side}] canvas`).first().waitFor({ state: 'attached' });
      const box = await print.boundingBox();
      assert.ok(box && Math.abs(box.y - initial.y) < 1 && Math.abs(box.x - initial.x) < 1);
    }
  }
  assert.deepEqual(
    await proof.evaluate(({ surface, monitor, changes }) => {
      monitor.disconnect();
      return { connected: surface?.isConnected, changes };
    }),
    { connected: true, changes: [] },
  );
});

test('pointer tracking follows new samples during movement on the canvas path', async (t) => {
  const { page, ctx, userUin } = await player(t, '移动对光');
  await page.addInitScript({
    content: `const context = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(kind, ...args) {
        return kind === 'webgl2' ? null : context.call(this, kind, ...args);
      };`,
  });
  await ctx.mintCopies(userUin, ctx.seed.cards[0]!.id, 1);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  await nav(page, tr('nav.collection')).click();
  await page.locator('button[data-collection-index]').click();
  const surface = page.locator('.study-print [data-renderer=canvas]');
  await surface.waitFor();
  const samples = await surface.evaluate(async (el) => {
    const control = el.parentElement!;
    const plane = el.querySelector<HTMLElement>('.print-plane')!;
    const box = control.getBoundingClientRect();
    const values = [];
    for (let frame = 0; frame < 24; frame++) {
      control.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          isPrimary: true,
          pointerType: 'mouse',
          clientX: box.left + (0.1 + (0.8 * frame) / 23) * box.width,
          clientY: box.top + box.height / 2,
        }),
      );
      await new Promise(requestAnimationFrame);
      values.push(new DOMMatrixReadOnly(getComputedStyle(plane).transform).m13);
    }
    return values;
  });
  assert.ok(Math.max(...samples) > 0.04 && Math.min(...samples) < -0.04);
  assert.ok(new Set(samples).size >= 18);
});
