import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEVEL_CELLS } from '@hifuu/shared';
import type { Locator, Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, enterGame, nav, player, setupPlayer, watchDialogMotion } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

// Pause the actual compositor effect. A short transition can otherwise
// end between two Playwright calls on a busy runner.
async function holdBackground(page: Page) {
  await page.locator('.home-layout').evaluate((root) => {
    new MutationObserver(() => {
      const effect = root.querySelector('.opening-ground')?.getAnimations()[0];
      if (effect?.id === 'opening-background') effect.pause();
    }).observe(root, { attributes: true, attributeFilter: ['data-moving'] });
  });
}

async function measureBackground(page: Page) {
  const layer = page.locator('.home-layout[data-moving] .opening-ground');
  return layer.evaluate(async (el) => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const effect = el.getAnimations()[0]!;
    const duration = Number(effect.effect!.getTiming().duration);
    const panel = document.querySelector('.opening-results, .opening-desk')!;
    const box = panel.getBoundingClientRect();
    const frames = [0, 0.2, 0.999].map((progress) => {
      effect.currentTime = duration * progress;
      const clip = getComputedStyle(el).clipPath;
      const [top = 0, right = top, bottom = top, left = right] = clip
        .split(' round')[0]!
        .slice(6)
        .split(' ')
        .map(parseFloat);
      return { top, left, bottom: innerHeight - bottom, right: innerWidth - right };
    });
    return {
      first: frames[0]!,
      middle: frames[1]!,
      last: frames[2]!,
      target: { top: box.top, left: box.left, bottom: box.bottom, right: box.right },
      interactive: getComputedStyle(el).pointerEvents,
      transform: getComputedStyle(panel).transform,
    };
  });
}

async function finishBackground(page: Page) {
  await page.locator('.opening-ground').evaluate((el) => el.getAnimations()[0]!.finish());
  await page.locator('.home-layout[data-moving]').waitFor({ state: 'detached' });
}

for (const width of [1280, 360]) {
  test(`opening paper expands and contracts around intact prints at ${width}px`, async (t) => {
    const { page } = await player(t, `背景过渡${width}`);
    await page.setViewportSize({ width, height: 810 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.locator('.sealed-pack [data-renderer]').waitFor();
    await holdBackground(page);
    const axis = width > 600 ? 'right' : 'top';
    const before = await page
      .locator('.opening-desk')
      .evaluate((el, edge: 'top' | 'right') => el.getBoundingClientRect()[edge], axis);
    await page.locator('#draw-single').click();
    await page.locator('.draw-stack').waitFor();
    const expand = await measureBackground(page);
    assert.equal(expand.interactive, 'none');
    assert.equal(expand.transform, 'none');
    assert.ok(Math.abs(expand.first[axis] - before) < 1);
    for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
      assert.ok(Math.abs(expand.last[edge] - expand.target[edge]) < 1, JSON.stringify(expand));
    }
    await finishBackground(page);
    await page.locator('#draw-exit').click();
    const shrink = await measureBackground(page);
    for (const { first, middle, last } of [expand, shrink]) {
      assert.ok((middle[axis] - first[axis]) * (last[axis] - middle[axis]) > 0);
    }
    assert.ok(Math.abs(shrink.first[axis] - expand.last[axis]) < 1);
    assert.ok(Math.abs(shrink.last[axis] - before) < 1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.locator('.home-layout[data-moving]').waitFor({ state: 'detached' });
    await page.locator('#draw-replay').click();
    await page.locator('.draw-tile').first().waitFor();
    assert.equal(await page.locator('.opening-ground').evaluate((el) => el.getAnimations().length), 0);
  });
}

test('interrupting a result transition starts at its current edge and never reissues a draw', async (t) => {
  const { page } = await player(t, '中途换页');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  let writes = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/api/gacha/open')) writes++;
  });
  await holdBackground(page);
  await page.locator('#draw-batch').click();
  const first = await measureBackground(page);
  await page.locator('.opening-ground').evaluate((el) => {
    const effect = el.getAnimations()[0]!;
    effect.currentTime = Number(effect.effect!.getTiming().duration) * 0.2;
  });
  // A real scroll intentionally hands control back to the player. Activate
  // in place here so we are specifically testing an interrupted animation.
  await button(page, tr('common.nextPage')).evaluate((el) => (el as HTMLElement).click());
  const next = await measureBackground(page);
  assert.ok(Math.abs(next.first.right - first.middle.right) < 1);
  await nav(page, tr('nav.market')).click();
  await page.locator('.market-page').waitFor();
  assert.equal(await page.locator('.home-layout[data-moving]').count(), 0);
  await nav(page, tr('nav.draw')).click();
  await page.locator('.draw-tile').first().waitFor();
  assert.equal(writes, 1);
});

async function holdLanding(page: Page) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('.sealed-pack [data-renderer]').waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const insert = await page.locator('.pack-insert canvas').elementHandle();
  assert.ok(insert);
  await page.evaluate(() => {
    // Strict Mode can cancel and recreate the animation on the same node.
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const motion = animate.apply(this, args);
      if (motion.id === 'deck-landing') {
        motion.pause();
        motion.effect!.updateTiming({ fill: 'both' });
      }
      return motion;
    };
  });
  await page.locator('#draw-single').click();
  // Seek only the surviving animation. Seeking during setup makes Strict
  // Mode cleanup indistinguishable from leaving a partially played deal.
  await page.locator('.draw-stack[data-flying]').evaluate(async (el) => {
    await new Promise(requestAnimationFrame);
    const landing = el.getAnimations().find((animation) => animation.id === 'deck-landing');
    if (!landing?.effect) throw new Error('Missing deck transition');
    landing.currentTime = Number(landing.effect.getTiming().duration);
  });
  return insert;
}

test('the original insert carries the pile without reprinting and its exposed edges stay put on landing', async (t) => {
  const { page } = await player(t, '落地纸边');
  const insert = await holdLanding(page);
  const stack = page.locator('.draw-stack');
  const edges = () =>
    stack.locator('.stack-leaf').evaluateAll((leaves) =>
      leaves.map((leaf) => {
        const { x, y, width, height } = leaf.getBoundingClientRect();
        const style = getComputedStyle(leaf);
        return { x, y, width, height, colour: style.backgroundImage, edge: style.boxShadow };
      }),
    );
  const before = await edges();
  assert.ok(before.length > 0);
  assert.ok(await insert.evaluate((el) => el.isConnected && el.closest('.deck-liner') !== null));
  assert.equal(await stack.locator('canvas').count(), 1);
  assert.equal(await stack.locator('[data-renderer]').count(), 0);
  await stack.evaluate((el) =>
    el
      .getAnimations()
      .find((a) => a.id === 'deck-landing')!
      .finish(),
  );
  await stack.locator('.dealt-card[data-top=false] [data-side=back]').waitFor();
  await stack.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished));
  });
  assert.deepEqual(await edges(), before);
  assert.ok(await insert.evaluate((el) => el.isConnected));
  await insert.dispose();
});

test('a flip during landing takes priority and the next sheet remains face down', async (t) => {
  const { page } = await player(t, '途中翻开');
  const insert = await holdLanding(page);
  await page.locator('#draw-next').click();
  await page.locator('.dealt-card[data-top=true] [data-side=front]').waitFor();
  await page.locator('.dealt-card[data-top=false] [data-side=back]').waitFor();
  await page.locator('#draw-exit').click();
  await page.locator('.sealed-pack [data-renderer]').waitFor();
  assert.equal(await insert.evaluate((el) => el.isConnected), false);
  await insert.dispose();
});

async function heights(control: Locator, selector: string) {
  return control.evaluate(async (trigger, targetSelector) => {
    const panel = document.querySelector(targetSelector)!;
    const frames = [Math.round(panel.getBoundingClientRect().height)];
    // Browsers don't expose the native ::details-content animation through
    // getAnimations(). Seek into the real grid transition with a negative
    // delay so a busy renderer can't skip every intermediate measurement.
    const surface = panel instanceof HTMLDetailsElement ? '::details-content' : '';
    const seek = document.createElement('style');
    seek.textContent = `${targetSelector}${surface} { transition-delay: -40ms, 0s, 0s !important; }`;
    document.head.append(seek);
    try {
      (trigger as HTMLElement).click();
      await Promise.resolve();
      frames.push(Math.round(panel.getBoundingClientRect().height));
    } finally {
      seek.remove();
    }
    const start = performance.now();
    do {
      await new Promise(requestAnimationFrame);
      frames.push(Math.round(panel.getBoundingClientRect().height));
    } while (performance.now() - start < 320);
    return frames;
  }, selector);
}

test('narrow filters and native disclosures open and close continuously, then hide focus targets', async (t) => {
  const { page } = await player(t, '折叠筛选');
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page
    .locator('.app-mobile-nav m3e-nav-item')
    .filter({ hasText: tr('nav.collection') })
    .click();
  const refine = page.locator('.collection-refine');
  const sort = page.locator('.collection-sort summary');
  await refine.waitFor();
  await page.evaluate(() => document.fonts.ready);
  for (const [trigger, panel, sign] of [
    [refine, '#collection-options', 1],
    [sort, '.collection-sort', 1],
    [sort, '.collection-sort', -1],
    [refine, '#collection-options', -1],
  ] as const) {
    const frames = await heights(trigger, panel);
    assert.ok(new Set(frames).size > 2, panel + JSON.stringify(frames));
    assert.ok(
      frames.slice(1).every((x, i) => (x - frames[i]!) * sign >= -1),
      panel + JSON.stringify(frames),
    );
  }
  assert.ok(await sort.isHidden());
  await sort.evaluate((el) => el.focus());
  assert.equal(await sort.evaluate((el) => el.matches(':focus')), false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await refine.click();
  await sort.waitFor();
  assert.equal(await page.locator('#collection-options').evaluate((el) => el.getAnimations().length), 0);
});

test('salvage and zoom dialogs finish their transitions before releasing the correct modal', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '弹层收放');
  const card = ctx.seed.cards.find((item) => item.rarity === 'E')!;
  await ctx.mintCopies(userUin, card.id, 2);
  await enterGame(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const events = await watchDialogMotion(page);
  await nav(page, tr('nav.market')).click();
  const salvage = button(page, tr('market.salvageAction'));
  await salvage.click();
  const confirm = page.locator('.market-salvage-dialog:modal');
  await confirm.waitFor();
  await page.waitForFunction((list) => list.includes('market-salvage-dialog-in:transform'), events);
  await page.keyboard.press('Escape');
  await confirm.waitFor({ state: 'detached' });
  assert.ok(await salvage.evaluate((el) => el.matches(':focus-within')));
  await nav(page, tr('nav.collection')).click();
  await page.locator('button[data-collection-index]').first().click();
  await button(page, tr('print.zoom')).click();
  const loupe = page.locator('.print-loupe:modal');
  await loupe.locator('canvas').waitFor();
  await loupe.getByRole('button', { name: tr('print.zoomIn'), exact: true }).click();
  const sheet = loupe.locator('.print-viewport > div');
  assert.equal(await sheet.evaluate((el) => getComputedStyle(el).transitionProperty), 'transform');
  await loupe.locator('.print-viewport').dispatchEvent('wheel', { deltaY: 20 });
  assert.equal(await sheet.evaluate((el) => el.hasAttribute('data-step')), false);
  await page.keyboard.press('Escape');
  await loupe.waitFor({ state: 'detached' });
  assert.equal(await page.locator('.collection-dialog:modal').count(), 1);
  await page.keyboard.press('Escape');
  await page.locator('dialog:modal').waitFor({ state: 'detached' });
  const transitions = await events.jsonValue();
  for (const name of ['market-salvage-dialog', 'collection-dialog', 'print-loupe']) {
    for (const phase of ['in', 'out'])
      assert.ok(transitions.includes(`${name}-${phase}:transform`), JSON.stringify(transitions));
  }
});

test('achievement details have a 48px target and respond to a tap near the edge', async (t) => {
  const { page } = await player(t, '触摸成就', { hasTouch: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#draw-batch').tap();
  const details = page.locator('.draw-summary details');
  const summary = details.locator('summary');
  await summary.waitFor();
  assert.ok((await summary.boundingBox())!.height >= 48);
  await summary.tap({ position: { x: 16, y: 4 } });
  await details.locator('p').waitFor();
  await summary.tap();
  await details.locator('p').waitFor({ state: 'hidden' });
});

test('pity rules and achievement details ease in both directions at the actual text height', async (t) => {
  const { page } = await player(t, '说明展开');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await button(page, tr('draw.showOdds')).click();
  await page.locator('.home-odds-grid').waitFor();
  for (const selector of ['.pack-odds details', '.draw-summary details']) {
    const summary = page.locator(selector).locator('summary');
    const opening = await heights(summary, selector);
    const closing = await heights(summary, selector);
    assert.ok(new Set(opening).size > 2 && new Set(closing).size > 2, JSON.stringify({ selector, opening, closing }));
    assert.ok(opening.at(-1)! > opening[0]!);
    assert.equal(opening[0], closing.at(-1));
    if (selector.startsWith('.pack-odds')) await page.locator('#draw-batch').click();
  }
});

test('content transitions keep live lists and submitting during an exit is idempotent', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '切换内容');
  await ctx.mintCopies(userUin, ctx.seed.cards.find((item) => item.rarity === 'E')!.id, 2);
  await enterGame(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const changes = await page.evaluateHandle(() => {
    const targets: string[] = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, ...args) {
      const animation = animate.apply(this, args);
      if (animation.id === 'content-change') targets.push(this.closest('.rank-page') ? 'rank' : this.classList[0]!);
      return animation;
    };
    return targets;
  });
  await nav(page, tr('nav.rank')).click();
  const metric = await page.locator('.rank-value').first().elementHandle();
  await page
    .locator('.rank-page m3e-filter-chip')
    .filter({ hasText: tr('rank.score') })
    .click();
  await page.getByText(tr('rank.scoreHelp')).waitFor();
  assert.ok(await metric?.evaluate((el) => el.isConnected));
  await nav(page, tr('nav.collection')).click();
  await page.locator('.collection-sort summary').click();
  await page.locator('.collection-sort-dir').click();
  await nav(page, tr('nav.market')).click();
  await page
    .locator('m3e-filter-chip')
    .filter({ hasText: tr('market.legendaryAndEpic') })
    .click();
  const events = await changes.jsonValue();
  for (const target of ['rank', 'collection-chunk-stack', 'market-grid']) {
    assert.ok(events.includes(target), target + JSON.stringify(events));
  }
  let requests = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/api/market/salvage')) requests++;
  });
  await button(page, tr('market.salvageAction')).click();
  const confirm = page.locator('.market-salvage-dialog:modal');
  await confirm.waitFor();
  const [response] = await Promise.all([
    page.waitForResponse('**/api/market/salvage'),
    confirm
      .locator('m3e-button')
      .last()
      .evaluate((el) => {
        (el as HTMLElement).click();
        (el as HTMLElement).click();
      }),
  ]);
  assert.equal(response.status(), 200);
  await confirm.waitFor({ state: 'detached' });
  assert.equal(requests, 1);
});

test('a tab interruption settles the landing without replaying its stale trajectory', async (t) => {
  const { page } = await player(t, '中断落地');
  const insert = await holdLanding(page);
  await nav(page, tr('nav.rank')).click();
  await page.locator('.rank-page').waitFor();
  await nav(page, tr('nav.draw')).click();
  const stack = page.locator('.draw-stack:not([data-flying])');
  await stack.locator('.dealt-card[data-top=true] [data-side=back]').waitFor();
  assert.equal(await stack.evaluate((el) => el.getAnimations().some((a) => a.id === 'deck-landing')), false);
  assert.ok(await insert.evaluate((el) => el.isConnected));
  await insert.dispose();
});

test('returning to a levelled-up account fills the old level before resetting, unless motion is reduced', async (t) => {
  const { page, ctx, userUin } = await player(t, '跨页升级');
  const setXP = ctx.sqlite.prepare('UPDATE users SET level=?, xp_cells=? WHERE uin=?');
  const bar = page.locator('.experience-progress');
  const measure = async (level: number, cells: number) => {
    setXP.run(level, cells, userUin);
    return bar.evaluate(
      async (el, target) => {
        window.dispatchEvent(new Event('visibilitychange'));
        const indicator = el as HTMLElement & { value: number };
        const samples = new Set<number>();
        for (let frame = 0; frame < 180; frame++) {
          await new Promise(requestAnimationFrame);
          samples.add(indicator.value);
          if (indicator.value === target) break;
        }
        return Array.from(samples);
      },
      (cells / LEVEL_CELLS) * 100,
    );
  };
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const initial = await measure(1, LEVEL_CELLS - 1);
  const full = ((LEVEL_CELLS - 1) / LEVEL_CELLS) * 100;
  assert.equal(initial.at(-1), full);
  const next = await measure(2, 1);
  assert.equal(Math.max(...next), 100);
  assert.equal(next.at(-1), (1 / LEVEL_CELLS) * 100);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const immediate = await measure(3, LEVEL_CELLS - 1);
  assert.equal(immediate.at(-1), full);
  assert.ok(immediate.length <= 2);
});
