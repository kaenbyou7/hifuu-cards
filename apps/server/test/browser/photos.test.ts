import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { picture as syntheticPicture } from '../helpers/pictures.js';
import type { Page } from 'playwright';
import { button, enterGame, holdResponse, nav, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

async function largeIllustration(t: TestContext, ctx: Awaited<ReturnType<typeof setupPlayer>>['ctx'], seed = ctx.seed) {
  const { importSeedBundle } = await import('../../src/db/import-bundle.js');
  const file = join(ctx.tmpDir, 'memes', 'meme_fixture.webp');
  const saved = readFileSync(file);
  t.after(async () => {
    writeFileSync(file, saved);
    await importSeedBundle(ctx.seed);
  });
  writeFileSync(file, await syntheticPicture(1280, 960, 5));
  await importSeedBundle(seed);
}

function recordPaint(page: Page) {
  return page.evaluateHandle(() => {
    const draws: { width: number; preview: boolean }[] = [];
    const original = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = new Proxy(original, {
      apply(target, brush, args) {
        const image = args[0];
        if (image instanceof HTMLImageElement && image.src.includes('/memes/meme_fixture.webp'))
          draws.push({ width: brush.canvas.width, preview: new URL(image.src).searchParams.get('preview') === '1' });
        return Reflect.apply(target, brush, args);
      },
    });
    return draws;
  });
}

for (const timing of ['before', 'after'] as const) {
  test(`the print and archive recover when the error arrives ${timing} reconnection`, async (t) => {
    const { page, ctx, userUin } = await setupPlayer(t, timing === 'before' ? '迟到的插画' : '信号已恢复', {
      navigationWorker: false,
    });
    const card = ctx.seed.cards.find((row) => row.mediaPath === 'meme_fixture.webp')!;
    await ctx.mintCopies(userUin, card.id, 1);
    const reportFailure = Promise.withResolvers<void>();
    if (timing === 'before') reportFailure.resolve();
    let interrupted = 0;
    let restored = false;
    await page.route('**/memes/meme_fixture.webp*', async (route) => {
      if (restored) return route.continue();
      interrupted++;
      await reportFailure.promise;
      // A failed HTTP response can be retained by the browser's image
      // decoder even if network errors are retried on the next load.
      return timing === 'before'
        ? route.abort('internetdisconnected')
        : route.fulfill({ status: 503, headers: { 'Cache-Control': 'no-store' }, body: '' });
    });
    try {
      await enterGame(page);
      const painted = await recordPaint(page);
      await nav(page, tr('nav.collection')).click();
      const tile = page.locator(`#collection-card-${card.id}`);
      await tile.scrollIntoViewIfNeeded();
      assert.equal(interrupted, 0);
      await tile.click();
      const archive = page.locator('dialog:modal .collection-record');
      if (timing === 'before') await archive.getByText(tr('touhou.imageUnavailable')).waitFor();
      else await archive.locator('img[src*="/memes/"]').scrollIntoViewIfNeeded();
      await page.locator('.study-print [data-renderer]').waitFor();
      assert(interrupted > 0);
      assert.deepEqual(await painted.jsonValue(), []);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      restored = true;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      reportFailure.resolve();
      const original = archive.locator('img[src*="/memes/"][data-ready=true]');
      await original.waitFor();
      await page.waitForFunction((draws) => draws.some((d) => !d.preview && d.width >= 480), painted);
      assert.ok(await tile.evaluate((node) => node.isConnected));
      const recoveredUrl = await original.getAttribute('src');
      await page.keyboard.press('Escape');
      await archive.waitFor({ state: 'hidden' });
      await tile.click();
      await original.waitFor();
      assert.equal(await original.getAttribute('src'), recoveredUrl);
    } finally {
      reportFailure.resolve();
    }
  });
}

test('a scrolled-away photo yields to the next view, resumes in place and stops retrying after sign-out', async (t) => {
  const { page } = await setupPlayer(t, '滑过画框');
  await page.setViewportSize({ width: 390, height: 600 });
  await enterGame(page);
  const picture = await page.evaluateHandle(() => {
    const decode = HTMLImageElement.prototype.decode;
    const gate = Promise.withResolvers<void>();
    const images: HTMLImageElement[] = [];
    HTMLImageElement.prototype.decode = function () {
      if (!this.src.includes('/avatars/') && !this.src.includes('/memes/')) return decode.call(this);
      images.push(this);
      return gate.promise.then(() => {
        throw new DOMException('Failed to decode', 'EncodingError');
      });
    };
    return { images, fail: gate.resolve };
  });
  await page.locator('#draw-batch').click();
  const tile = page.locator('.draw-tile').first();
  const canvas = await tile.locator('.still-print canvas').elementHandle();
  assert.ok(canvas);
  await page.waitForFunction((state) => state.images.length >= 2, picture);
  await page
    .locator('#app-scroll-region')
    .evaluate((node) => node.scrollTo({ top: node.scrollHeight, behavior: 'instant' }));
  await page.waitForFunction(
    (state) => state.images.slice(0, 2).every((image) => !image.hasAttribute('src')) && state.images.length > 2,
    picture,
  );
  assert(await canvas.evaluate((node) => node.isConnected));
  const interrupted = await picture.evaluate((state) => state.images.length);
  await tile.scrollIntoViewIfNeeded();
  await page.waitForFunction(({ state, count }) => state.images.length > count, { state: picture, count: interrupted });
  await picture.evaluate((state) => state.fail());
  await page.locator('#draw-exit').click();
  await page.setViewportSize({ width: 1050, height: 610 });
  await page.locator('#rail-utility-logout').click();
  await page.locator('#login-nickname').waitFor();
  const attempts = await picture.evaluate((state) => state.images.length);
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  assert.equal(await picture.evaluate((state) => state.images.length), attempts);
});

test('a new row can load after every outstanding thumbnail is cancelled before decode settles', async (t) => {
  const { page } = await setupPlayer(t, '快翻画册');
  await page.setViewportSize({ width: 390, height: 780 });
  await enterGame(page);
  const probe = await page.evaluateHandle(() => {
    const images: HTMLImageElement[] = [];
    const decode = HTMLImageElement.prototype.decode;
    const never = new Promise<void>(() => {});
    HTMLImageElement.prototype.decode = function () {
      if (!this.src.includes('/avatars/') && !this.src.includes('/memes/')) return decode.call(this);
      images.push(this);
      // An interrupted request can stay pending indefinitely in Chromium.
      return images.length <= 2 ? never : decode.call(this);
    };
    const done: string[] = [];
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = new Proxy(draw, {
      apply(target, canvas, args) {
        const photo = args[0];
        if (photo instanceof HTMLImageElement && (photo.src.includes('/avatars/') || photo.src.includes('/memes/')))
          done.push(photo.src);
        return Reflect.apply(target, canvas, args);
      },
    });
    return { images, done };
  });
  await page.locator('#draw-batch').click();
  const tiles = page.locator('.draw-tile .still-print canvas');
  await tiles.nth(1).waitFor();
  await page.waitForFunction((state) => state.images.length >= 2, probe);
  assert.equal(await probe.evaluate((state) => state.images.length), 2);
  const scroll = page.locator('#app-scroll-region');
  await scroll.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
  await page.waitForFunction(
    (state) => state.images.slice(0, 2).every((img) => !img.hasAttribute('src')) && state.done.length >= 2,
    probe,
  );
  const before = await probe.evaluate((state) => state.done.length);
  await scroll.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForFunction(({ state, previous }) => state.done.length >= previous + 4, {
    state: probe,
    previous: before,
  });
});

for (const delay of ['original', 'preview', 'both'] as const) {
  test(`delayed image delivery (${delay}) cannot downgrade the active print or paint the next card`, async (t) => {
    const { page, ctx, userUin } = await setupPlayer(
      t,
      `取景${delay === 'original' ? '甲' : delay === 'preview' ? '乙' : '丙'}`,
      { navigationWorker: false },
    );
    const card = ctx.seed.cards.find((row) => row.mediaPath === 'meme_fixture.webp')!;
    await largeIllustration(t, ctx);
    const previous = ctx.seed.cards[0]!;
    for (const entry of [previous, card]) await ctx.mintCopies(userUin, entry.id, 1);
    await enterGame(page);
    const trace = await recordPaint(page);
    const matches = (url: URL) =>
      url.pathname === '/memes/meme_fixture.webp' &&
      (delay === 'both' || url.searchParams.has('preview') === (delay === 'preview'));
    const held = await holdResponse(page, matches, { holdAllReads: true });
    try {
      const album = nav(page, tr('nav.collection'));
      await album.click();
      const tile = page.locator(`#collection-card-${card.id}`);
      await tile.scrollIntoViewIfNeeded();
      assert.deepEqual(await trace.jsonValue(), []);
      await tile.click();
      const dialog = page.locator('.collection-dialog:modal');
      await dialog.locator('.study-print [data-renderer]').waitFor();
      await dialog.locator('.collection-record').waitFor();
      assert.equal(await held.committed, 200);
      if (delay === 'both') {
        await dialog.locator(`m3e-icon-button[aria-label="${tr('card.previous')}"]`).click();
        await dialog.locator('h2').filter({ hasText: previous.name }).waitFor();
      } else if (delay === 'original') {
        await page.waitForFunction((draws) => draws.some((d) => d.preview && d.width >= 480), trace);
      } else {
        await page.waitForFunction((draws) => draws.some((d) => !d.preview && d.width >= 480), trace);
      }
      held.release();
      if (delay !== 'both')
        await page.waitForFunction((draws) => draws.some((d) => !d.preview && d.width >= 480), trace);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const studies = await trace.jsonValue();
      if (delay === 'both') assert.deepEqual(studies, []);
      else assert.equal(studies.at(-1)?.preview, false);
    } finally {
      held.release();
    }
  });
}

test('a file-only publication refreshes the print and archive on opening an existing summary', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '换张图');
  const { importSeedBundle } = await import('../../src/db/import-bundle.js');
  const card = ctx.seed.cards.find((row) => row.mediaPath === 'meme_fixture.webp')!;
  await ctx.mintCopies(userUin, card.id, 1);
  const file = join(ctx.tmpDir, 'memes', card.mediaPath!);
  const saved = readFileSync(file);
  await enterGame(page);
  const draws = await page.evaluateHandle(() => {
    const photos: number[] = [];
    const original = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = new Proxy(original, {
      apply(target, brush, args) {
        const image = args[0];
        if (image instanceof HTMLImageElement && image.src.includes('/memes/meme_fixture.webp'))
          photos.push(image.naturalWidth);
        return Reflect.apply(target, brush, args);
      },
    });
    return photos;
  });
  await nav(page, tr('nav.collection')).click();
  const tile = page.locator(`#collection-card-${card.id}`);
  await tile.scrollIntoViewIfNeeded();
  assert.deepEqual(await draws.jsonValue(), []);
  try {
    writeFileSync(file, await syntheticPicture(1280, 960, 73));
    await importSeedBundle(ctx.seed);
    const refresh = page.waitForResponse('**/api/collection');
    await tile.click();
    await refresh;
    const img = page.locator('.collection-dialog:modal .collection-record img[src*="/memes/"][data-ready=true]');
    await img.waitFor();
    await page.waitForFunction((widths) => widths.includes(1280), draws, { timeout: 4000 });
    assert.equal(await img.evaluate((node) => (node as HTMLImageElement).naturalWidth), 1280);
  } finally {
    writeFileSync(file, saved);
    await importSeedBundle(ctx.seed);
  }
});

test('reading beyond the rendered rows shows a preview before the original without scrolling the grid', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '翻到远处', { navigationWorker: false });
  await page.setViewportSize({ width: 390, height: 740 });
  const updated = structuredClone(ctx.seed);
  const first = updated.cards[0]!;
  const last = updated.cards.at(-1)!;
  last.mediaPath = 'meme_fixture.webp';
  await largeIllustration(t, ctx, updated);
  await ctx.mintCopies(userUin, first.id, 1);
  await ctx.mintCopies(userUin, last.id, 1);
  await enterGame(page);
  const painted = await recordPaint(page);
  const held = await holdResponse(
    page,
    (url) => url.pathname === '/memes/meme_fixture.webp' && !url.searchParams.has('preview'),
    { holdAllReads: true },
  );
  try {
    await page
      .locator('m3e-nav-item:visible')
      .filter({ hasText: tr('nav.collection') })
      .click();
    await page.locator(`#collection-card-${first.id}`).click();
    const dialog = page.locator('.collection-dialog:modal');
    await dialog.locator('.collection-record').waitFor();
    assert.equal(await page.locator(`#collection-card-${last.id}`).count(), 0);
    assert.deepEqual(await painted.jsonValue(), []);
    await dialog.locator(`m3e-icon-button[aria-label="${tr('card.next')}"]`).click();
    await dialog.locator('h2').filter({ hasText: last.name }).waitFor();
    assert.equal(await held.committed, 200);
    await page.waitForFunction((draws) => draws.some((d) => d.preview && d.width >= 480), painted);
    assert.equal(
      (await painted.jsonValue()).some((d) => !d.preview),
      false,
    );
    held.release();
    await page.waitForFunction((draws) => draws.some((d) => !d.preview && d.width >= 480), painted);
  } finally {
    held.release();
  }
});

test('the loupe borrows decoded ink from the active study without falling back to a tile', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '借来放大镜', { navigationWorker: false });
  await largeIllustration(t, ctx);
  const card = ctx.seed.cards.find((row) => row.mediaPath === 'meme_fixture.webp')!;
  await ctx.mintCopies(userUin, card.id, 1);
  await enterGame(page);
  const paints = await recordPaint(page);
  await nav(page, tr('nav.collection')).click();
  const tile = page.locator(`#collection-card-${card.id}`);
  await tile.scrollIntoViewIfNeeded();
  assert.deepEqual(await paints.jsonValue(), []);
  await tile.click();
  await page.waitForFunction((draws) => draws.some((d) => !d.preview && d.width >= 480), paints);
  const width = await paints.evaluate((draws) => Math.max(...draws.map((d) => d.width)));
  // Hold any second load past the first loupe frame. A decoded print
  // already exists and should not be replaced with softer pixels.
  const gate = await page.evaluateHandle(() => {
    const released = Promise.withResolvers<void>();
    const decode = HTMLImageElement.prototype.decode;
    const calls: string[] = [];
    HTMLImageElement.prototype.decode = function () {
      if (!this.src.includes('/memes/')) return decode.call(this);
      calls.push(this.src);
      return released.promise.then(() => decode.call(this));
    };
    return { calls, release: released.resolve };
  });
  try {
    await button(page, tr('print.zoom')).click();
    await page.locator('.print-loupe:modal .still-print canvas:not(.print-proof)').waitFor();
    const magnified = (await paints.jsonValue()).filter((draw) => draw.width > width);
    assert(magnified.length > 0);
    assert(magnified.every((draw) => !draw.preview));
    assert.deepEqual(await gate.evaluate((state) => state.calls), []);
  } finally {
    await gate.evaluate((state) => state.release());
  }
  // The album itself must not retain the full-resolution picture.
  await page.keyboard.press('Escape');
  await page.locator('.print-loupe:modal').waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await page.locator('.collection-dialog:modal').waitFor({ state: 'hidden' });
  await tile.click();
  await page.waitForFunction((state) => state.calls.length > 0, gate);
});
