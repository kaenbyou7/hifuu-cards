import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COLLECTION_BASE_HEADER, GIFT_ELIGIBILITY_BASE_HEADER, JSON_BYTES_HEADER } from '@hifuu/shared';
import type { Page } from 'playwright';
import { createTranslator, formats } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import {
  button,
  chooseGiftCard,
  enterGame,
  holdResponse,
  nav,
  player,
  retryPendingDraw,
  seedPendingDraw,
  setupPlayer,
} from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);
const title = (page: Page) => page.locator('.app-top-bar [slot=title]');

test('cold panels keep the painted screen and title together, even if a newer navigation wins', async (t) => {
  const { page } = await player(t, '慢速切页', { saveData: true });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const desk = page.locator('.sealed-pack [data-renderer]');
  await desk.waitFor();
  const market = await page.evaluateHandle(() => {
    const gate = Promise.withResolvers<void>();
    const original = window.fetch;
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (new URL(response.url).pathname === '/api/market') await gate.promise;
      return response;
    };
    return gate.resolve;
  });
  const album = await holdResponse(page, '**/api/collection');
  try {
    const response = page.waitForResponse('**/api/market');
    await nav(page, tr('nav.market')).click();
    assert.equal((await response).status(), 200);
    await page.locator('main[inert] .sealed-pack').waitFor();
    await page.locator(`m3e-linear-progress-indicator[aria-label="${tr('app.loadingScreen')}"]`).waitFor();
    assert.equal(await title(page).textContent(), tr('nav.draw'));
    assert.ok(await desk.isVisible());
    await nav(page, tr('nav.collection')).click();
    assert.equal(await album.committed, 200);
    assert.ok(await desk.isVisible());
    album.release();
    await page.locator('#collection-search').waitFor();
    assert.equal(await title(page).textContent(), tr('nav.collectionTitle'));
    await market.evaluate((release) => release());
    await nav(page, tr('nav.market')).click();
    await page.locator('.market-page').waitFor();
    assert.equal(await title(page).textContent(), tr('nav.marketTitle'));
    const minimum = await page.locator('.market-page').evaluate((el) => {
      const panel = el.closest('.app-tab-panel');
      if (!panel) throw new Error('Market panel missing');
      const animations = panel.getAnimations().filter((a) => a instanceof CSSAnimation);
      return Math.min(
        Number(getComputedStyle(panel).opacity),
        ...animations.flatMap((a) => {
          const effect = a.effect as KeyframeEffect;
          return effect.getKeyframes().map((f) => Number(f.opacity ?? 1));
        }),
      );
    });
    assert.ok(minimum >= 0.8, 'never fade the new tab up from an empty panel');
  } finally {
    album.release();
    await market.evaluate((release) => release());
  }
});

test('a search keeps existing summaries through debounce, network waits and a round trip', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '保留图鉴', { navigationWorker: false });
  const first = ctx.seed.cards[0];
  assert.ok(first);
  await ctx.mintCopies(userUin, first.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  const tile = page.locator(`#collection-card-${first.id}`);
  const caption = await tile.locator('.collection-summary-caption').elementHandle();
  assert.ok(caption);
  assert.equal(await caption.textContent(), first.summary);
  const input = page.locator('#collection-search');
  const grid = page.locator('.collection-chunk-stack');
  const search = await holdResponse(page, '**/api/collection/search');
  const issued = page.waitForRequest('**/api/collection/search');
  try {
    await input.fill('#001');
    assert.ok(await grid.evaluate((el) => el.hasAttribute('inert')));
    assert.equal(await search.committed, 200);
    const request = await issued;
    assert.equal(request.method(), 'POST');
    assert.equal(new URL(request.url()).search, '');
    assert.deepEqual(request.postDataJSON(), { query: '#001' });
    assert.equal(await caption.textContent(), first.summary);
    await page.locator(`m3e-linear-progress-indicator[aria-label="${tr('collection.searching')}"]`).waitFor();
    assert.ok(await caption.evaluate((el) => el.isConnected && el.checkVisibility()));
    assert.equal(await page.locator('main m3e-loading-indicator:visible').count(), 0);
    search.release();
    await page.locator('.collection-chunk-stack[aria-busy=false]').waitFor();
    assert.equal(await grid.locator('.collection-summary').count(), 1);
    assert.ok(await caption.evaluate((el) => el.isConnected));
    await nav(page, tr('nav.rank')).click();
    await page.locator('.rank-page').waitFor();
    await nav(page, tr('nav.collection')).click();
    await tile.waitFor();
    assert.ok(await caption.evaluate((el) => el.isConnected && el.checkVisibility()));
    await input.fill('');
    await grid.locator('.collection-summary').nth(1).waitFor();
  } finally {
    search.release();
  }
});

async function holdPlates(page: Page) {
  return page.evaluateHandle(() => {
    const decode = HTMLImageElement.prototype.decode;
    const gate = Promise.withResolvers<void>();
    let delayed = 0;
    HTMLImageElement.prototype.decode = async function () {
      if (this.src.startsWith('blob:')) {
        delayed++;
        await gate.promise;
      }
      return decode.call(this);
    };
    return {
      count() {
        return delayed;
      },
      resume() {
        HTMLImageElement.prototype.decode = decode;
        gate.resolve();
      },
    };
  });
}

test('a late plate cannot blank a page turn, loupe or restored desk, nor replace a newer card', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '翻页显影');
  const first = ctx.seed.cards[0];
  assert.ok(first);
  const second = ctx.seed.cards[1];
  assert.ok(second);
  for (const card of [first, second]) await ctx.mintCopies(userUin, card.id, 1);
  await enterGame(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('.sealed-pack [data-renderer]').waitFor();
  await nav(page, tr('nav.collection')).click();
  const tile = page.locator(`#collection-card-${first.id}`);
  await tile.click();
  const dialog = page.locator('.collection-dialog:modal');
  const study = dialog.locator('.study-print .physical-print');
  await dialog.locator('.collection-record').waitFor();
  await study.locator('canvas:visible').first().waitFor();
  const printed = await study.elementHandle();
  assert.ok(printed);
  const proof = await study.evaluateHandle((print) => {
    const failures: string[] = [];
    let frames = 0;
    let raf = 0;
    const monitor = {
      sample() {
        const canvas = Array.from(print.querySelectorAll('canvas')).some((el) => el.checkVisibility() && el.width > 1);
        if (!print.isConnected || !canvas) failures.push(print.dataset.renderer ?? 'none');
        frames++;
        raf = requestAnimationFrame(monitor.sample);
      },
    };
    monitor.sample();
    return {
      finish() {
        cancelAnimationFrame(raf);
        return { frames, failures };
      },
    };
  });
  const plates = await holdPlates(page);
  const action = (name: string) => dialog.locator(`m3e-icon-button[aria-label="${name}"]`);
  try {
    await action(tr('card.next')).click();
    await dialog.locator('h2').filter({ hasText: second.name }).waitFor();
    await action(tr('card.previous')).click();
    await dialog.locator('h2').filter({ hasText: first.name }).waitFor();
    await button(page, tr('print.zoom')).click();
    const zoom = page.locator('.print-loupe:modal');
    const preview = zoom.locator('.print-proof');
    await preview.waitFor();
    assert.ok(
      await preview.evaluate((canvas) => {
        const original = document.querySelector<HTMLCanvasElement>('.study-print .print-plane > canvas');
        if (
          !(canvas instanceof HTMLCanvasElement) ||
          !original ||
          canvas.width !== original.width ||
          canvas.height !== original.height
        )
          return false;
        const cx = Math.floor(canvas.width / 2);
        const cy = Math.floor(canvas.height / 2);
        const before = original.getContext('2d')?.getImageData(cx, cy, 32, 32).data;
        const shown = canvas.getContext('2d')?.getImageData(cx, cy, 32, 32).data;
        if (!before || !shown) return false;
        return shown[3] === 255 && before.every((v, i) => v === shown[i]);
      }),
    );
    await page.waitForFunction((jobs) => jobs.count() > 0, plates);
    // A close before the first visible frame can legitimately cancel the
    // entrance at opacity zero. Exercise the exit of an already visible loupe.
    await page.waitForFunction(() => {
      const layer = document.querySelector('.print-loupe:modal');
      return layer && getComputedStyle(layer).opacity === '1';
    });
    const exits = await page.evaluateHandle(() => {
      const closing: string[] = [];
      document.addEventListener('transitionrun', (event) => {
        if (event.target instanceof HTMLDialogElement && event.target.dataset.closing) {
          closing.push(...event.target.classList);
        }
      });
      return closing;
    });
    await page.goBack();
    await zoom.waitFor({ state: 'detached' });
    await plates.evaluate((jobs) => jobs.resume());
    await dialog.locator('.collection-record').waitFor();
    assert.equal(await dialog.getByRole('heading', { name: first.name, exact: true, level: 2 }).count(), 1);
    assert.ok(await printed.evaluate((el) => el.isConnected));
    const { frames, failures } = await proof.evaluate((monitor) => monitor.finish());
    assert.ok(frames > 1);
    assert.deepEqual(failures, []);
    await page.goBack();
    await dialog.waitFor({ state: 'hidden' });
    const layers = await exits.jsonValue();
    assert.ok(layers.includes('print-loupe') && layers.includes('collection-dialog'), JSON.stringify(layers));
  } finally {
    await plates.evaluate((jobs) => jobs.resume());
  }
  const cold = await holdPlates(page);
  try {
    await nav(page, tr('nav.draw')).click();
    await page.locator('.sealed-pack canvas:visible').first().waitFor();
  } finally {
    await cold.evaluate((jobs) => jobs.resume());
  }
});

test('dynamic form height moves locally and releases immediately for reduced motion', async (t) => {
  const { page, ctx, userUin } = await player(t, '赠卡过渡');
  const id = ctx.seed.cards[0]?.id;
  assert.ok(id);
  await ctx.mintCopies(userUin, id, 3);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await nav(page, tr('nav.gifts')).click();
  const field = page.locator('#gift-pack-card');
  await field.waitFor();
  await field.evaluate(async (el) => {
    const slot = el.closest('[slot=content]');
    const content = slot?.firstElementChild;
    if (!slot || !(content instanceof HTMLElement)) throw new Error('Gift form missing');
    // A padded form still has to fit the very last frame before height goes back to auto.
    content.style.paddingBlock = '14px';
    content.style.borderBlock = '1px solid transparent';
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(slot.getAnimations().map((a) => a.finished));
    const animate = slot.animate.bind(slot);
    slot.animate = (...args) => {
      const motion = animate(...args);
      if (motion.id === 'content-height') motion.pause();
      return motion;
    };
  });
  await chooseGiftCard(page, id);
  await page.locator('#gift-pack-instance').waitFor();
  await page.waitForFunction(() =>
    document.getAnimations().some((a) => a.id === 'content-height' && a.playState === 'paused'),
  );
  const jump = await field.evaluate((el) => {
    const slot = el.closest('[slot=content]')!;
    const effect = slot.getAnimations().find((motion) => motion.id === 'content-height')?.effect;
    if (!(effect instanceof KeyframeEffect)) throw new Error('Missing form height transition');
    const target = Number.parseFloat(String(effect.getKeyframes().at(-1)?.height));
    return Math.abs(target - (slot.firstElementChild as HTMLElement).offsetHeight);
  });
  assert.ok(jump < 1, `Unexpected change in height of ${jump}px`);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => !document.getAnimations().some((a) => a.id === 'content-height'));
  const room = await field.evaluate((el) => {
    const slot = el.closest('[slot=content]');
    if (!slot) throw new Error('Gift form missing');
    return !!slot.firstElementChild && slot.clientHeight >= slot.firstElementChild.clientHeight;
  });
  assert.ok(room);
});

test('a browser without scripts sees an explanation instead of an endless loader', async (t) => {
  const { page } = await player(t, '启动说明');
  const browser = page.context().browser();
  assert.ok(browser);
  const blocked = await browser.newPage({ javaScriptEnabled: false });
  t.after(() => blocked.close());
  await blocked.goto(page.url());
  assert.ok((await blocked.locator('body').innerText()).includes(tr('app.enableScripts')));
  assert.equal(await blocked.locator('#boot-loading').isVisible(), false);
  assert.equal(await blocked.locator('#boot-retry').isVisible(), false);
});

test('a saved light theme paints before the entry module and fast toggles leave no covering transition', async (t) => {
  const { page } = await player(t, '启动底色', { navigationWorker: false });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => {
    localStorage.setItem('hifuu_theme', 'light');
    localStorage.setItem('hifuu_palette', 'rose');
  });
  const path = await page.locator('script[type=module][src]').last().getAttribute('src');
  assert.ok(path);
  const account = await holdResponse(page, '**/api/auth/session');
  const module = await holdResponse(page, `**${path}`);
  try {
    await page.reload({ waitUntil: 'commit' });
    assert.equal(await module.committed, 200);
    await page.locator('.boot-status').waitFor();
    assert.deepEqual(
      await page.evaluate(() => {
        const html = document.documentElement;
        return [
          html.dataset.theme,
          document.getElementById('app-theme')?.getAttribute('scheme'),
          document.getElementById('app-theme')?.dataset.palette,
          getComputedStyle(html).colorScheme,
        ];
      }),
      ['light', 'light', 'rose', 'light'],
    );
    const status = page.locator('#boot-loading');
    const before = await status.boundingBox();
    assert.ok(before);
    const start = await status.elementHandle();
    module.release();
    assert.equal(await account.committed, 200);
    const after = await status.boundingBox();
    assert.ok(after && (await start.evaluate((el) => el.isConnected)));
    assert.ok(Math.abs(before.y - after.y) < 1, JSON.stringify({ before, after }));
  } finally {
    module.release();
    account.release();
  }
  await page.locator('.sealed-pack [data-renderer]').waitFor();
  assert.equal(await page.locator('.boot-status').isVisible(), false);
  const toggled = await page.locator('#rail-utility-theme').evaluate((el) => {
    const toggle = el as HTMLElement;
    toggle.click();
    toggle.click();
    toggle.click();
    return Boolean(document.startViewTransition);
  });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  if (toggled) await page.waitForFunction(() => !document.documentElement.matches('.theme-capture,.theme-crossfade'));
  assert.equal((await page.locator('.sealed-pack canvas:visible').count()) > 0, true);
});

test('an open desk picks up a newly published reward and refreshes the displayed odds', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '上架新奖励');
  const reward = ctx.seed.packs.find((pack) => pack.shelf === 'gold')!;
  ctx.sqlite.prepare('UPDATE users SET level=25, chests=1 WHERE uin=?').run(userUin);
  const { fingerprint } = ctx.sqlite.prepare('SELECT fingerprint FROM catalog').get() as { fingerprint: string };
  const publish = ctx.sqlite.transaction((active: number, version: string) => {
    ctx.sqlite.prepare('UPDATE pack_definitions SET active=? WHERE id=?').run(active, reward.id);
    ctx.sqlite.prepare('UPDATE catalog SET fingerprint=?').run(version);
  });
  // Enter on the previous publication, then restore the current one without reloading the tab.
  publish(0, '0'.repeat(64));
  try {
    const [initial] = await Promise.all([page.waitForResponse('**/api/gacha/packs'), enterGame(page)]);
    assert.ok(!(await initial.json()).data.packs.some(({ id }: { id: string }) => id === reward.id));
    await button(page, tr('draw.showOdds')).click();
    await page.locator('.pack-odds dd[aria-hidden=false]').first().waitFor();
  } finally {
    publish(1, fingerprint);
  }
  await Promise.all([
    page.waitForResponse('**/api/gacha/packs'),
    page.waitForResponse('**/api/gacha/odds?packId=base'),
    page.locator('.level-chest m3e-button').click(),
  ]);
  await page.locator('.app-pack-choice').filter({ hasText: reward.name }).waitFor();
  await page.locator('.pack-odds dd[aria-hidden=false]').first().waitFor();
});

test('changing packs with odds open retains the space without exposing stale probabilities', async (t) => {
  const { page, ctx, cookie } = await player(t, '保留概率高度');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await button(page, tr('draw.showOdds')).click();
  const panel = page.locator('.pack-odds');
  await panel.locator('dd').first().waitFor();
  await panel.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((a) => a.finished));
  });
  const next = await holdResponse(page, '**/api/gacha/odds?packId=normal_scenes');
  try {
    await page.locator('.app-pack-choice:has([data-pack-sample=normal_scenes])').click();
    assert.equal(await next.committed, 200);
    await page.locator('.pack-odds[aria-busy=true]').waitFor();
    assert.equal(await panel.getAttribute('data-expanded'), 'true');
    const box = await panel.boundingBox();
    assert.ok(box && box.height > 60);
    const number = panel.locator('dd').first();
    assert.equal(await number.getAttribute('aria-hidden'), 'true');
    assert.equal(await number.evaluate((el) => getComputedStyle(el).color), 'rgba(0, 0, 0, 0)');
    assert.ok(await panel.evaluate((el) => el.hasAttribute('inert')));
  } finally {
    next.release();
  }
  // The old numbers remain in the DOM to reserve their space while loading.
  await panel.locator('dd[aria-hidden=false]').first().waitFor();
  assert.equal(await panel.getAttribute('aria-busy'), 'false');
  assert.equal(await panel.getAttribute('inert'), null);
  const { odds } = (await ctx.apiJson('/api/gacha/odds?packId=normal_scenes', { cookie })).read('odds');
  assert.deepEqual(
    await panel.locator('dd').allTextContents(),
    odds.map(({ probability }) => formats.oddsProbability(probability)),
  );
});

test('a returning collector prepares gift choices without fetching redeemable gifts, card details or chat', async (t) => {
  const { page, ctx, userUin } = await player(t, '预读摘要');
  const card = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, card.id, 2);
  const reads: string[] = [];
  const violations: string[] = [];
  await page.addInitScript(() => {
    Object.assign(window, { policyFailures: [] });
    document.addEventListener('securitypolicyviolation', (event) => {
      (window as Window & { policyFailures?: string[] }).policyFailures?.push(event.effectiveDirective);
    });
  });
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/')) reads.push(pathname);
    if (pathname.includes('/detail') || pathname === '/api/gifts') violations.push(pathname);
  });
  await page.reload();
  await page.locator('.sealed-pack [data-renderer]').waitFor();
  for (const path of [
    '/api/gacha/packs',
    '/api/market',
    '/api/collection',
    '/api/collection/index',
    '/api/gifts/eligible',
    '/api/social/leaderboard',
    '/api/social/feed/recent',
  ]) {
    assert.equal(reads.filter((value) => value === path).length, 1, path);
  }
  await nav(page, tr('nav.collection')).click();
  await page.locator(`#collection-card-${card.id}`).waitFor();
  assert.equal(reads.filter((value) => value === '/api/collection').length, 1);
  assert.deepEqual(violations, []);
  const fresh = page.waitForResponse('**/api/gifts/eligible');
  await nav(page, tr('nav.gifts')).click();
  const response = await fresh;
  const base = await response.request().headerValue(GIFT_ELIGIBILITY_BASE_HEADER);
  assert.ok(base);
  assert.deepEqual((await response.json()).data, { retained: base });
  await page.locator('#gift-pack-card').click();
  await page.locator(`.gift-picker-dialog[open] button[value="${card.id}"]`).waitFor();
  assert.deepEqual(await page.evaluate(() => Reflect.get(window, 'policyFailures')), []);
});

test('waiting before a first visit keeps prepared views while refreshing the same account', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '久候入场', { navigationWorker: false });
  const [first, next] = ctx.seed.cards;
  assert.ok(first && next);
  await ctx.mintCopies(userUin, first.id, 2);
  await page.clock.install();
  await enterGame(page);
  // A player can open packs for minutes before trying any other tab.
  // The default inactive query lifetime has elapsed when we return.
  await page.clock.fastForward(6 * 60_000);
  await ctx.mintCopies(userUin, next.id, 1);
  let indexes = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/collection/index')) indexes++;
  });
  const destinations = [
    ['nav.collection', 'collection', `#collection-card-${first.id}`],
    ['nav.market', 'market', '.market-page'],
    ['nav.rank', 'social/leaderboard?type=collection', '.rank-value'],
    ['nav.gifts', 'gifts/eligible', '#gift-pack-card'],
  ] as const;
  for (const [name, path, selector] of destinations) {
    const endpoint = `**/api/${path}`;
    const held = await holdResponse(page, endpoint, { holdAllReads: true });
    try {
      const incoming = page.waitForRequest(endpoint);
      await nav(page, tr(name)).click();
      const request = await incoming;
      assert.equal(await held.committed, 200);
      if (name === 'nav.collection') {
        assert.ok(await request.headerValue(COLLECTION_BASE_HEADER));
        assert.equal(await page.locator(`#collection-card-${next.id}`).count(), 0);
      }
      if (name === 'nav.gifts') assert.ok(await request.headerValue(GIFT_ELIGIBILITY_BASE_HEADER));
      await page.locator(selector).first().waitFor();
    } finally {
      held.release();
    }
    if (name === 'nav.collection') await page.locator(`#collection-card-${next.id}`).waitFor();
  }
  assert.equal(indexes, 0);
});

test('a delayed startup album cannot replace choices already refreshed on the gift page', async (t) => {
  const { page, ctx, userUin } = await player(t, '晚到的副本', { navigationWorker: false });
  const first = ctx.seed.cards[0]!;
  const newer = ctx.seed.cards[1]!;
  await ctx.mintCopies(userUin, first.id, 1);
  const held = await holdResponse(page, '**/api/collection', { holdAllReads: true });
  try {
    await page.reload();
    assert.equal(await held.committed, 200);
    await button(page, tr('app.enterEarly')).click();
    await ctx.mintCopies(userUin, newer.id, 2);
    await nav(page, tr('nav.gifts')).click();
    await chooseGiftCard(page, newer.id);
    const chosen = page.locator('#gift-pack-card');
    const incoming = page.waitForResponse('**/api/collection');
    held.release();
    await incoming;
    await nav(page, tr('nav.collection')).click();
    await page.locator(`#collection-card-${first.id}`).waitFor();
    await nav(page, tr('nav.gifts')).click();
    await chosen.waitFor();
    assert.equal(await chosen.getAttribute('value'), newer.id);
  } finally {
    held.release();
  }
});

test('a draw supersedes a slow startup inventory without restarting its shared index', async (t) => {
  const { page, ctx, userUin } = await player(t, '挂起的摘要');
  await ctx.mintCopies(userUin, ctx.seed.cards[0]!.id, 1);
  const held = await holdResponse(page, '**/api/collection');
  const index = await holdResponse(page, '**/api/collection/index', { holdAllReads: true });
  let indexes = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/collection/index') indexes++;
  });
  try {
    const seeded = seedPendingDraw(page, userUin, 1);
    await button(page, tr('app.enterEarly')).click();
    await seeded;
    assert.equal(await held.committed, 200);
    assert.equal(await index.committed, 200);
    const draw = page.waitForResponse('**/api/gacha/open');
    await retryPendingDraw(page, 1);
    assert.equal((await draw).status(), 200);
    await button(page, tr('draw.confirmPrevious')).waitFor({ state: 'detached' });
    held.release();
    const refreshed = page.waitForResponse('**/api/collection');
    await nav(page, tr('nav.collection')).click();
    const result = await (await refreshed).json();
    assert.equal(
      result.data.cards.reduce((sum: number, item: { quantity: number }) => sum + item.quantity, 0),
      6,
    );
    await page.locator('main[inert] .home-layout').waitFor();
    assert.equal(await page.locator('#collection-search:visible').count(), 0);
    index.release();
    await page.locator('#collection-search').waitFor();
    assert.equal(indexes, 1);
  } finally {
    index.release();
    held.release();
  }
});

test('market surfaces and the app bar settle their colors with the theme snapshot', async (t) => {
  const { page } = await player(t, '同步换色');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await nav(page, tr('nav.market')).click();
  await page.locator('.market-pack-card').first().waitFor();
  const positions = await page.evaluate(async () => {
    const html = document.documentElement;
    const first = html.dataset.theme;
    const theme = document.getElementById('rail-utility-theme')!;
    const samples = new Set<string>();
    const bar = document.querySelector('.app-top-bar')!.shadowRoot!;
    theme.click();
    for (let i = 0; i < 100; i++) {
      await new Promise(requestAnimationFrame);
      if (html.dataset.theme === first) continue;
      if (!document.startViewTransition || !html.classList.contains('theme-crossfade')) break;
      for (const a of [...bar.getAnimations(), ...document.getAnimations()]) {
        if (!(a instanceof CSSTransition) || !a.transitionProperty.endsWith('color')) continue;
        const target = (a.effect as KeyframeEffect).target;
        if (target && (target.getRootNode() === bar || target.closest('.market-page')))
          samples.add(a.transitionProperty);
      }
    }
    return { changed: html.dataset.theme !== first, lagging: [...samples] };
  });
  assert.deepEqual(positions, { changed: true, lagging: [] });
  await page.waitForFunction(() => !document.documentElement.matches('.theme-capture,.theme-crossfade'));
});

test('the entrance waits for text fonts and the controls keep their icons if the download fails', async (t) => {
  const { page } = await setupPlayer(t, '字形准备', { builtAssets: true, navigationWorker: false });
  const pending = Promise.withResolvers<void>();
  const fonts: string[] = [];
  await page.route('**/*.woff2', async (route) => {
    fonts.push(new URL(route.request().url()).pathname);
    await pending.promise;
    await route.abort();
  });
  try {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await button(page, tr('app.enterEarly')).waitFor();
    assert.equal(await page.locator('.home-layout').count(), 0);
    assert.ok(
      fonts.some((path) => path.includes('outfit-latin-')),
      'The display face should load before play',
    );
  } finally {
    pending.resolve();
  }
  await page.locator('.sealed-pack .physical-print[data-renderer]').waitFor();
  const icons = await page.evaluate(async () => {
    await document.fonts.ready;
    const faces = await document.fonts.load('24px "Material Symbols Rounded"', 'history');
    return faces.map((face) => face.status);
  });
  assert.deepEqual(icons, ['loaded']);
  assert.ok(!fonts.some((path) => path.includes('material-symbols')));
  await nav(page, tr('nav.market')).click();
  await page.locator('.market-pack-card').first().waitFor();
});

test('a slow album finishes at the entrance unless the player skips ahead', async (t) => {
  const { page, ctx, userUin } = await player(t, '预读等待', { navigationWorker: false });
  const first = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, first.id, 2);
  await page.addInitScript((sizeHeader) => {
    const fetch = window.fetch;
    window.fetch = async (...args) => {
      const response = await fetch(...args);
      if (new URL(response.url).pathname !== '/api/collection') return response;
      const bytes = new Uint8Array(await response.arrayBuffer());
      const body = new ReadableStream({
        start(controller) {
          let i = 0;
          const timer = window.setInterval(() => {
            controller.enqueue(bytes.slice(i, i + 1));
            i++;
          }, 250);
          Object.assign(window, {
            advanceAlbum() {
              clearInterval(timer);
              const halfway = Math.floor(bytes.length / 2);
              controller.enqueue(bytes.slice(i, halfway));
              i = halfway;
            },
            pauseAlbum() {
              clearInterval(timer);
            },
            finishAlbum() {
              clearInterval(timer);
              controller.enqueue(bytes.slice(i));
              controller.close();
            },
          });
        },
      });
      const headers = new Headers({ 'Content-Type': 'application/json' });
      const size = response.headers.get(sizeHeader);
      if (size && !sessionStorage.getItem('skip-size')) headers.set(sizeHeader, size);
      return new Response(body, { headers });
    };
  }, JSON_BYTES_HEADER);
  let reads = 0;
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/collection') reads++;
  });
  const early = button(page, tr('app.enterEarly'));
  const home = page.locator('.sealed-pack .physical-print[data-renderer]');
  const finish = () => page.evaluate(() => Reflect.get(window, 'finishAlbum')());
  for (const how of ['finish', 'skip', 'stall']) {
    reads = 0;
    if (how === 'stall') await page.evaluate(() => sessionStorage.setItem('skip-size', '1'));
    await page.reload();
    await early.waitFor();
    assert.equal(await home.count(), 0);
    const indicator = page.locator('.app-connection-screen m3e-linear-progress-indicator');
    const mode = await indicator.evaluate((el) => Reflect.get(el, 'mode'));
    assert.equal(mode, how === 'stall' ? 'indeterminate' : 'determinate');
    if (how === 'finish') {
      const initial: number = await indicator.evaluate((el) => Reflect.get(el, 'value'));
      assert.ok(initial > 0 && initial < 100);
      await page.evaluate(() => Reflect.get(window, 'advanceAlbum')());
      await page.waitForFunction((before) => {
        const bar = document.querySelector('.app-connection-screen m3e-linear-progress-indicator');
        return bar && Reflect.get(bar, 'value') > before;
      }, initial);
      const current: number = await indicator.evaluate((el) => Reflect.get(el, 'value'));
      assert.ok(current < 100);
      await page
        .locator('.app-connection-screen h1')
        .getByText(formats.percent(current / 100))
        .waitFor();
      await finish();
    }
    if (how === 'skip') {
      const viewport = page.viewportSize()!;
      await page.setViewportSize({ width: 280, height: 600 });
      const style = await page.addStyleTag({ content: 'html {font-size:200% !important}' });
      const content = page.locator('.app-connection-screen');
      await content.locator('h1, m3e-button').evaluateAll((nodes) => {
        for (const node of nodes) node.prepend('Pseudolocalization ');
      });
      assert.ok(await content.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
      await early.click();
      await style.evaluate((node) => {
        node.parentNode?.removeChild(node);
      });
      await page.setViewportSize(viewport);
    }
    if (how === 'stall') {
      await page.evaluate(() => Reflect.get(window, 'pauseAlbum')());
      await page.waitForTimeout(2200);
      assert.equal(await home.count(), 0);
      assert.ok(await early.isVisible());
      await finish();
    }
    await home.waitFor({ timeout: 5000 });
    if (how === 'skip') await finish();
    await nav(page, tr('nav.collection')).click();
    await page.locator(`#collection-card-${first.id}`).waitFor();
    assert.equal(reads, 1, how);
    await nav(page, tr('nav.draw')).click();
    await home.waitFor();
  }
});
