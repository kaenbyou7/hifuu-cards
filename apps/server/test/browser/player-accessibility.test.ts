import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, enterGame, nav, player, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

test('the 720p rail fits before scrolling and result history distinguishes pointer and keyboard focus', async (t) => {
  const { page } = await setupPlayer(t, '桌面导航');
  await page.setViewportSize({ width: 1280, height: 720 });
  await enterGame(page);
  await page.locator('#rail-utility-logout').waitFor();
  const rail = await page.evaluate(async () => {
    await document.fonts.ready;
    const outer = document.querySelector('.app-nav-rail')!;
    const inner = document.querySelector('#desktop-nav-rail')!;
    const bottom = document.querySelector('#rail-utility-logout')!.getBoundingClientRect().bottom;
    return { overflow: [outer, inner].map((el) => el.scrollHeight - el.clientHeight), scroll: outer.scrollTop, bottom };
  });
  assert.deepEqual(rail.overflow, [0, 0]);
  assert.equal(rail.scroll, 0);
  assert.ok(rail.bottom > 0 && rail.bottom <= 720);

  const open = page.getByRole('button', { name: tr('results.title') });
  const close = page.locator('dialog.result-history:modal .result-history-heading m3e-icon-button');
  const ring = close.locator('m3e-focus-ring .outline.visible');
  await open.click();
  await close.waitFor();
  assert.equal(await close.evaluate((el) => el.matches(':focus-visible')), false);
  assert.equal(await ring.count(), 0);
  await page.keyboard.press('Escape');
  await close.waitFor({ state: 'hidden' });
  await open.focus();
  await page.keyboard.press('Enter');
  await ring.waitFor();
  assert.equal(await close.evaluate((el) => el.matches(':focus-visible')), true);
});

test('keyboard focus stays visible across the scrolling pack tray and the album in both standard and forced colors', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '看清焦点');
  await page.setViewportSize({ width: 360, height: 740 });
  const first = ctx.seed.cards[0]!;
  const second = ctx.seed.cards[1]!;
  for (const c of [first, second]) await ctx.mintCopies(userUin, c.id, 1);
  await enterGame(page);
  const items = page.locator('.app-pack-choice:enabled');
  const tab = async (label: string) => page.locator('.app-mobile-nav m3e-nav-item').filter({ hasText: label }).click();
  const checkRing = async (selector: string) => {
    const ring = page.locator(`${selector}:focus-visible`).locator('m3e-focus-ring .outline.visible');
    await ring.waitFor({ state: 'visible' });
    const solid = await ring.evaluate((el) => {
      const style = getComputedStyle(el);
      return style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 3;
    });
    assert.ok(solid);
  };
  for (const forcedColors of ['none', 'active'] as const) {
    await page.emulateMedia({ forcedColors });
    await items.first().focus();
    for (const key of ['Tab', 'Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      await checkRing('.app-pack-choice');
      await page.waitForFunction(() => {
        const target = document.querySelector('.app-pack-choice:focus-visible');
        const tray = target?.parentElement;
        if (!target || !tray) return false;
        const pos = target.getBoundingClientRect();
        const visible = tray.getBoundingClientRect();
        return pos.left >= visible.left - 1 && pos.right <= visible.right + 1;
      });
    }
    await tab(tr('nav.collection'));
    const start = page.locator(`main:not([inert]) #collection-card-${first.id}:visible`);
    await start.waitFor();
    await start.focus();
    await page.keyboard.press('Tab');
    await checkRing('.collection-summary');
    await tab(tr('nav.draw'));
    await page.locator('main:not([inert]) .app-pack-choice:visible').first().waitFor();
  }
});

test('system colors retain dialog boundaries and identify only the chosen market offer', async (t) => {
  const { page } = await player(t, '系统配色');
  await page.emulateMedia({ forcedColors: 'active' });
  assert.ok(await page.evaluate(() => matchMedia('(forced-colors: active)').matches));
  const open = page.getByRole('button', { name: tr('results.title') });
  await open.click();
  const dialog = page.locator('dialog.result-history:modal');
  assert.ok(
    await dialog.evaluate((node) => {
      const style = getComputedStyle(node);
      // The header is sticky and paints over an inward outline.
      return (
        style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2 && parseFloat(style.outlineOffset) >= 0
      );
    }),
  );
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await nav(page, tr('nav.market')).click();
  const offers = page.locator('.market-showcase .market-pack-card');
  await offers.first().click();
  await page.locator('.market-pack-card[data-selected]').waitFor();
  const outlines = await offers.evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).outlineStyle));
  assert.equal(outlines[0], 'solid');
  assert.ok(outlines.length > 1 && outlines.slice(1).every((style) => style === 'none'));
});

test('one Escape dismisses notifications and cancels salvage after touch navigation', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '触摸后取消', { hasTouch: true });
  const card = ctx.seed.cards.find((item) => item.rarity === 'E');
  assert.ok(card);
  await ctx.mintCopies(userUin, card.id, 2);
  await enterGame(page);
  await page.setViewportSize({ width: 360, height: 740 });
  const open = page.getByRole('button', { name: tr('results.title') });
  const history = page.locator('dialog.result-history');
  await open.tap();
  await history.waitFor();
  await page.keyboard.press('Escape');
  await history.waitFor({ state: 'hidden' });
  assert.ok(await open.evaluate((el) => el.matches(':focus-within')));

  await open.tap();
  await history.getByRole('button', { name: tr('common.close') }).tap();
  await history.waitFor({ state: 'hidden' });
  await page
    .locator('.app-mobile-nav m3e-nav-item')
    .filter({ hasText: tr('nav.market') })
    .tap();
  const salvage = button(page, tr('market.salvageAction'));
  let submissions = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/market/salvage')) submissions++;
  });
  await salvage.click();
  const dialog = page.locator('dialog.market-salvage-dialog');
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await salvage.evaluate((el) => el.matches(':focus-within')));
  assert.equal(submissions, 0);
});

test('recent notifications use a leading close button and dismiss only outside the dialog', async (t) => {
  const { page } = await player(t, '通知弹窗');
  const open = page.getByRole('button', { name: tr('results.title') });
  const dialog = page.getByRole('dialog', { name: tr('results.title') });
  const close = dialog.getByRole('button', { name: tr('common.close') });
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 740 });
    await open.click();
    await dialog.waitFor();
    assert.equal(await dialog.evaluate((el) => el.getAnimations().length), 0);
    const icon = await close.boundingBox();
    const title = await dialog.getByRole('heading').boundingBox();
    assert.ok(icon && title && icon.x + icon.width <= title.x);
    // Exercise the pointer fallback as well as the native light dismissal.
    if (width === 1280) await dialog.evaluate((el) => el.removeAttribute('closedby'));
    await dialog.locator('p').first().click();
    assert.ok(await dialog.isVisible());
    await page.mouse.click(4, 370);
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(await open.evaluate((el) => el.matches(':focus-within')));
    await open.click();
    await close.click();
    await dialog.waitFor({ state: 'hidden' });
  }
});

test('without native light dismissal, a tap outside the gift picker closes it without choosing a card', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '触屏选卡', { hasTouch: true });
  await ctx.mintCopies(userUin, ctx.seed.cards[0]!.id, 2);
  // The picker fills the screen on phones. A tablet also exposes the backdrop.
  await page.setViewportSize({ width: 768, height: 844 });
  await enterGame(page);
  await nav(page, tr('nav.gifts')).tap();
  const trigger = page.locator('#gift-pack-card');
  const before = await trigger.getAttribute('value');
  await trigger.tap();
  const dialog = page.locator('.gift-picker-dialog[open]');
  await dialog.evaluate((el) => el.removeAttribute('closedby'));
  await dialog.getByRole('heading').tap();
  assert.ok(await dialog.isVisible());
  await page.touchscreen.tap(4, 370);
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await trigger.getAttribute('value'), before);
  assert.ok(await trigger.evaluate((el) => el.matches(':focus-within')));
});

test('recent notifications animate the dialog and scrim together and release focus after dismissal', async (t) => {
  const { page } = await player(t, '通知动效');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const open = page.getByRole('button', { name: tr('results.title') });
  const dialog = page.locator('dialog.result-history');
  const transitions = await dialog.evaluateHandle((el) => {
    const events: string[] = [];
    el.addEventListener('transitionrun', (event) => {
      if (!(event instanceof TransitionEvent) || event.target !== el) return;
      // WebKit exposes an empty pseudo-element name on the backdrop effect,
      // and null for the dialog itself. Verify the scrim's transition too.
      const effect = 'animation' in event && event.animation instanceof Animation ? event.animation.effect : null;
      const scrim =
        effect instanceof KeyframeEffect &&
        effect.pseudoElement === '' &&
        getComputedStyle(el, '::backdrop').transitionProperty === event.propertyName;
      events.push(event.propertyName + (scrim ? '::backdrop' : event.pseudoElement));
    });
    return events;
  });
  for (const dismiss of [
    () => page.mouse.click(4, 320),
    () => page.keyboard.press('Escape'),
    () => dialog.getByRole('button', { name: tr('common.close') }).click(),
  ]) {
    await open.click();
    await dialog.waitFor();
    await dialog.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((animation) => animation.finished));
    });
    const expected = ['opacity', 'opacity::backdrop', 'transform'];
    assert.deepEqual(await transitions.evaluate((events) => events.splice(0).toSorted()), expected);
    await dismiss();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(await transitions.evaluate((events) => events.splice(0).toSorted()), expected);
    assert.ok(await open.evaluate((el) => el.matches(':focus-within')));
  }
});

test('the four odds stay aligned across available panel widths and reflow with large text', async (t) => {
  const { page } = await player(t, '概率排版');
  await button(page, tr('draw.showOdds')).click();
  const grid = page.locator('.home-odds-grid');
  await grid.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const layout = () =>
    grid.evaluate((el) => ({
      count: el.children.length,
      rows: ['m3e-shape', 'dd'].map(
        (selector) =>
          new Set(Array.from(el.querySelectorAll(selector), (item) => Math.round(item.getBoundingClientRect().top)))
            .size,
      ),
      clipped: [el, ...el.querySelectorAll('dt,dd')].some((item) => item.scrollWidth > item.clientWidth + 1),
    }));
  for (const width of [1280, 840, 600, 400, 360, 320]) {
    await page.setViewportSize({ width, height: 740 });
    assert.deepEqual(await layout(), { count: 4, rows: [1, 1], clipped: false }, String(width));
  }
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  assert.equal((await layout()).clipped, false);
});

test('F1 market rules and controls reflow at 320 CSS pixels with 200% text', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '大字模式');
  await page.setViewportSize({ width: 320, height: 740 });
  ctx.sqlite.prepare('UPDATE users SET shards = 10000 WHERE uin = ?').run(userUin);
  const cardId = ctx.seed.cards.find((card) => card.rarity === 'E')!.id;
  await ctx.mintCopies(userUin, cardId, 3);
  await page.route('**/api/market', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    for (const { pack } of [...json.data.items, ...json.data.craftCatalog]) {
      pack.name += '附加说明0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      pack.description = '每次领取可获得多张卡牌，开包后查看本次结果。'.repeat(3);
    }
    await route.fulfill({ response, json });
  });
  await enterGame(page);
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await page
    .locator('.app-mobile-nav m3e-nav-item')
    .filter({ hasText: tr('nav.market') })
    .click();
  const claim = page.locator('.market-grid').first().locator('[role=button]').first();
  await claim.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const title = page.locator('.app-top-bar [slot=title]');
  assert.equal(await title.innerText(), tr('nav.marketTitle'));
  assert.ok(await title.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  const items = page.locator('.app-mobile-nav m3e-nav-item');
  assert.ok(
    await items.evaluateAll((nodes) =>
      nodes.every((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().bottom <= window.innerHeight && node.scrollHeight <= node.clientHeight + 1;
      }),
    ),
  );
  const clipped = await page.locator('.market-page').evaluate((root) => {
    const failures: string[] = [];
    for (const el of root.querySelectorAll<HTMLElement>(
      '.market-pack-body m3e-heading, .market-pack-spec, .market-pack-desc, .market-pack-status-pill, .market-control-label, p',
    )) {
      const box = el.getBoundingClientRect();
      const parent = el.closest('m3e-button,m3e-filter-chip,m3e-card')?.getBoundingClientRect();
      // Firefox includes glyph overhang in scrollHeight even for unclipped paragraphs.
      const clippedVertically = getComputedStyle(el).overflowY !== 'visible' && el.scrollHeight > el.clientHeight + 1;
      if (
        !box.width ||
        box.left < -1 ||
        box.right > 321 ||
        el.scrollWidth > el.clientWidth + 1 ||
        clippedVertically ||
        (parent && (box.top < parent.top - 1 || box.bottom > parent.bottom + 1))
      ) {
        failures.push(
          [
            el.localName,
            el.className,
            Math.round(box.width),
            el.scrollWidth,
            el.clientHeight,
            el.scrollHeight,
            Math.round(parent?.height ?? 0),
            el.textContent?.slice(0, 12),
          ].join(' '),
        );
      }
    }
    return failures;
  });
  assert.deepEqual(clipped, []);
  await claim.click();
  const [response] = await Promise.all([
    page.waitForResponse('**/api/market/exchange'),
    page.locator('#market-exchange').click(),
  ]);
  assert.equal(response.status(), 200);
  const craft = page.locator('.market-grid').last().locator('[role=button]').first();
  // The purchase triggers another intercepted catalog read. Finish its
  // JSON transformation before the fixture disposes the request context.
  const [exchange, refreshed] = await Promise.all([
    page.waitForResponse('**/api/market/craft'),
    page.waitForResponse('**/api/market'),
    craft.click(),
  ]);
  assert.equal(exchange.status(), 200);
  assert.equal(refreshed.status(), 200);
  await page.unrouteAll({ behavior: 'wait' });
});

async function checkDrawControls(page: Page) {
  await page.waitForFunction(() => {
    const box = document.querySelector('m3e-snackbar:popover-open')?.getBoundingClientRect();
    const draw = document.querySelector('.desk-controls')?.getBoundingClientRect();
    return box && draw && box.height > 0 && box.top >= 0 && box.bottom < draw.top;
  });
}

test('reward notifications name the pack and stay clear of draw controls after scrolling', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '领奖继续开包');
  for (const [width, height] of [
    [1280, 720],
    [1440, 900],
    [390, 844],
  ] as const) {
    ctx.sqlite.prepare('UPDATE users SET level=25, chests=1 WHERE uin=?').run(userUin);
    await page.setViewportSize({ width, height });
    await enterGame(page);
    const [response] = await Promise.all([
      page.waitForResponse('**/api/gacha/chest/open'),
      page.locator('.level-chest m3e-button').click(),
    ]);
    const name = (await response.json()).data.rewards[0].pack.name as string;
    const toast = page.locator('m3e-snackbar:popover-open').filter({ hasText: name });
    await toast.waitFor();
    if (width === 390) {
      // Bring the buttons into the space just above the mobile navigation bar.
      await page.locator('#draw-batch').evaluate((el) => {
        const scroller = document.querySelector('.app-scroll-region')!;
        scroller.scrollTop += el.getBoundingClientRect().bottom - (innerHeight - 100);
      });
    }
    await checkDrawControls(page);
  }
});

test('a live notification moves clear when returning to the desk from another full-height panel', async (t) => {
  const { page } = await player(t, '切页提示位置');
  await page.setViewportSize({ width: 1280, height: 840 });
  await nav(page, tr('nav.rank')).click();
  await page.locator('.rank-page').waitFor();
  const { sseHub } = await import('../../src/services/sse-hub.js');
  sseHub.publish({
    id: 101,
    type: 'pull',
    actorUin: 'other',
    actorName: '其他玩家',
    cardName: '合成动态',
    createdAt: Date.now(),
  });
  const toast = page.locator('m3e-snackbar:popover-open');
  await toast.filter({ hasText: '合成动态' }).waitFor();
  await nav(page, tr('nav.draw')).click();
  await page.locator('#draw-batch').waitFor();
  await checkDrawControls(page);
});

test('F3 a full reward stays readable after a burst of highlights, timeout and reload', async (t) => {
  const { page, ctx, userUin } = await player(t, '完整领取通知');
  const { sseHub } = await import('../../src/services/sse-hub.js');
  await page.setViewportSize({ width: 320, height: 740 });
  ctx.sqlite.prepare('UPDATE users SET level = 125, chests = 15 WHERE uin = ?').run(userUin);
  await Promise.all([page.waitForResponse('**/api/social/feed/stream'), page.reload()]);
  const packs = Array.from({ length: 5 }, (_, i) => `合成奖励${i + 1}ABCDEFGHIJKLMNOPQRSTUVWXYZ`);
  await page.route('**/api/gacha/chest/open', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    assert.equal(route.request().postDataJSON().mode, 'all');
    const first = json.data.rewards[0].pack;
    json.data.rewards = packs.map((name, i) => ({ pack: { ...first, id: `pack-${i}`, name }, quantity: i + 1 }));
    await route.fulfill({ response, json });
  });
  await page.getByRole('button', { name: tr('chest.badge', { count: 15 }), exact: true }).click();
  const toast = page.locator('m3e-snackbar:popover-open');
  await toast.filter({ hasText: tr('chest.summary', { count: 15 }) }).waitFor();
  const checkNav = async () => {
    const box = await toast.boundingBox();
    const bar = await page.locator('.app-mobile-nav').boundingBox();
    assert.ok(box && bar && box.y + box.height <= bar.y);
  };
  const publish = (id: number) =>
    sseHub.publish({
      id,
      type: 'pull',
      actorUin: 'other',
      actorName: '其他玩家',
      cardName: `合成播报${id}`,
      createdAt: Date.now(),
    });
  for (let id = 1; id <= 10; id++) publish(id);
  // Wait past the 200 ms feed coalescing window while the operation is still visible.
  await page.waitForTimeout(450);
  const message = await toast.innerText();
  assert.ok(message.includes(tr('chest.summary', { count: 15 })) && message.includes('合成奖励1'));
  assert.ok(!message.includes('合成奖励5'));
  const unread = page.getByRole('button', { name: tr('results.unread', { title: tr('results.title') }) });
  assert.ok(await unread.isVisible());
  await checkNav();
  await toast.filter({ hasText: '合成播报10' }).waitFor();
  await checkNav();
  await Promise.all([page.waitForResponse('**/api/social/feed/stream'), page.reload()]);
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  const open = page.getByRole('button', { name: tr('results.title') });
  await unread.waitFor();
  await open.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: tr('results.title') });
  await dialog.waitFor();
  const list = dialog.getByRole('list');
  assert.equal(await page.locator('.result-history-trigger[data-unread]').count(), 0);
  assert.equal(await list.getByText(tr('results.latest')).count(), 1);
  assert.ok(await list.getByRole('listitem').first().getByText(tr('results.latest')).isVisible());
  const accessible = await list.ariaSnapshot();
  for (const [index, item] of packs.entries()) {
    assert.ok(accessible.includes(tr('typography.itemQuantity', { item, count: index + 1 })), accessible);
  }
  assert.doesNotMatch(accessible, /合成播报/);
  assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
  publish(11);
  publish(12);
  await page.waitForTimeout(450);
  assert.equal(await toast.count(), 0);
  await page.keyboard.press('PageDown');
  await page.waitForFunction(() => (document.querySelector('dialog:modal')?.scrollTop ?? 0) > 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await open.evaluate((el) => el.matches(':focus-within')));
  await toast.filter({ hasText: '合成播报12' }).waitFor();

  const next = await ctx.createPlayer('独立通知');
  const [name, value] = next.cookie.split('=');
  assert.ok(name && value);
  await page.context().addCookies([{ name, value, url: page.url(), httpOnly: true }]);
  await page.reload();
  await page.locator('.home-layout').waitFor();
  await open.click();
  await dialog.waitFor();
  assert.doesNotMatch(await dialog.innerText(), /合成奖励/);
});

test('F3 a hidden gift claim records every achievement without a late toast or tab storage', async (t) => {
  const { page, ctx } = await player(t, '领取通知');
  const sender = await ctx.createPlayer('赠送通知');
  const cardId = ctx.seed.cards[0]!.id;
  const [instanceCode] = await ctx.mintCopies(sender.userUin, cardId, 2);
  const packed = await ctx.apiJson('/api/gifts/pack', {
    method: 'POST',
    cookie: sender.cookie,
    json: { cardId, instanceCode, intent: 'submit', expectedUserUin: sender.userUin, requestId: randomUUID() },
  });
  assert.equal(packed.status, 201);
  const code = packed.read('packGift').code;
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      get() {
        throw new Error('Storage unavailable');
      },
    });
  });
  await page.reload();
  await assert.rejects(
    page.evaluate(() => sessionStorage.length),
    /Storage unavailable/,
  );
  await nav(page, tr('nav.gifts')).click();
  const pending = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const path = '**/api/gifts/redeem';
  await page.route(path, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.data.unlockedAchievements = [1, 2].map((i) => ({
      id: String(i),
      description: '',
      icon: 'trophy',
      rewardPackId: 'base',
      title: `合成成就${i}`,
      rewardPackName: `合成卡包${i}`,
      rewardPackCount: i,
      rewardShards: i * 5,
    }));
    pending.resolve();
    await release.promise;
    await route.fulfill({ response, json });
  });
  try {
    const input = page.locator('#gift-redeem-input');
    await input.fill(code);
    await input.press('Enter');
    await pending.promise;
    await nav(page, tr('nav.draw')).click();
    await page.locator('.home-layout').waitFor();
    await page.getByRole('button', { name: tr('results.title') }).click();
    const dialog = page.getByRole('dialog', { name: tr('results.title') });
    await dialog.waitFor();
    release.resolve();
    const list = dialog.locator('ol[aria-live=polite]');
    await list.getByText('合成成就2', { exact: false }).waitFor();
    const text = await list.innerText();
    assert.ok(text.includes('赠送通知'));
    assert.ok(!text.includes(code));
    for (const count of [1, 2]) {
      assert.ok(
        text.includes(
          tr('rewards.achievement', {
            title: `合成成就${count}`,
            pack: `合成卡包${count}`,
            count,
            bonus: tr('rewards.bonusShards', { count: count * 5 }),
          }),
        ),
      );
    }
    assert.equal(
      await page
        .locator('m3e-snackbar')
        .filter({ hasText: tr('gifts.redeemed') })
        .count(),
      0,
    );
    await page.goBack();
    await dialog.waitFor({ state: 'hidden' });
    await input.waitFor();
  } finally {
    release.resolve();
  }
});
