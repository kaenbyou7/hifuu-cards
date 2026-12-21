import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { MAX_CARDS_PER_PACK, MAX_PACKS_PER_OPEN, type OpenPackResponse, type PackGrant } from '@hifuu/shared';
import type { Locator, Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, enterGame, holdResponse, nav, player, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

const watch = (page: Page) => {
  const writes: Array<{ requestId: string; packId: string; count?: number; keyword?: string }> = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/gacha/open')) writes.push(request.postDataJSON());
  });
  return writes;
};
const double = (trigger: Locator) =>
  trigger.evaluate((el) => {
    if (!(el instanceof HTMLElement)) throw new Error('missing button');
    el.click();
    el.click();
  });
const summary = (page: Page) => page.locator('.results-toolbar m3e-button').last();

function watchArrivals(page: Page) {
  return page.evaluateHandle(() => {
    const arrivals: string[] = [];
    document.addEventListener('animationstart', (event) => {
      if (event.animationName === 'pack-arrive') arrivals.push((event.target as HTMLElement).dataset.packSample!);
    });
    return arrivals;
  });
}

function disableWebGL(page: Page) {
  return page.addInitScript({
    content: `const context = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function(kind, ...rest) {
        return kind === 'webgl2' ? null : context.call(this, kind, ...rest);
      };`,
  });
}

async function beginPull(page: Page, target: Locator, distance: number) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  assert.ok(box);
  const x = box.x + box.width * (distance > 0 ? 0.08 : 0.92);
  const y = box.y + box.height * 0.096;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + box.width * distance, y + 1, { steps: 8 });
}

async function pull(page: Page, target: Locator, distance: number, cancel = false) {
  await beginPull(page, target, distance);
  if (cancel) await target.dispatchEvent('pointercancel');
  await page.mouse.up();
}

const packName = (pack: string) => tr('pack.openNamed', { pack });

test('a new reward stays in the tray until chosen and a delayed manual switch never blanks the desk', async (t) => {
  const { page, ctx, userUin } = await player(t, '领奖换包');
  const previous = ctx.seed.packs.find((pack) => pack.id === 'normal_scenes')!;
  const reward = ctx.seed.packs.find((pack) => pack.shelf === 'gold')!;
  ctx.sqlite.prepare('UPDATE users SET level=25, chests=1 WHERE uin=?').run(userUin);
  await page.reload();
  const writes = watch(page);
  const wrapper = page.locator('.sealed-pack');
  const choice = (name: string) => page.locator('.app-pack-choice').filter({ hasText: name });
  assert.equal(await choice(reward.name).count(), 0);
  await choice(previous.name).click();
  await wrapper.locator('.physical-print[data-renderer]').waitFor();
  await page.locator(`.sealed-pack:enabled[aria-label="${packName(previous.name)}"]`).waitFor();

  const stock = await holdResponse(page, '**/api/auth/session');
  const monitor = await wrapper.evaluateHandle((packButton) => {
    const host = packButton.querySelector<HTMLElement>('.physical-print')!;
    const decode = HTMLImageElement.prototype.decode;
    const gate = Promise.withResolvers<void>();
    HTMLImageElement.prototype.decode = function (this: HTMLImageElement) {
      return this.src.startsWith('blob:') ? gate.promise.then(() => decode.call(this)) : decode.call(this);
    };
    const gaps: string[] = [];
    const tracker = {
      frame: 0,
      sample() {
        const canvas = host.querySelector(host.dataset.renderer === 'webgl2' ? '.print-gpu' : '.sleeve-front');
        if (!host.isConnected || !canvas?.checkVisibility({ opacityProperty: true })) {
          gaps.push(host.dataset.renderer ?? 'empty');
        }
        tracker.frame = requestAnimationFrame(tracker.sample);
      },
      release: gate.resolve,
      finish() {
        cancelAnimationFrame(tracker.frame);
        HTMLImageElement.prototype.decode = decode;
        return gaps;
      },
    };
    tracker.sample();
    return tracker;
  });
  let gaps: string[];
  try {
    await page.locator('.level-chest m3e-button').click();
    assert.equal(await stock.committed, 200);
    await page
      .getByText(tr('chest.summary', { count: 1 }))
      .first()
      .waitFor();
    assert.equal(await wrapper.getAttribute('aria-label'), packName(previous.name));
    assert.equal(await choice(previous.name).getAttribute('aria-pressed'), 'true');
    stock.release();
    await choice(reward.name).and(page.locator(':enabled')).waitFor();
    assert.equal(await choice(previous.name).getAttribute('aria-pressed'), 'true');
    assert.equal(await wrapper.isEnabled(), true);
    await choice(reward.name).click();
    assert.equal(await wrapper.getAttribute('aria-label'), packName(previous.name));
    await double(wrapper);
    await double(page.locator('#draw-single'));
    assert.equal(await wrapper.isDisabled(), true);
    await monitor.evaluate(({ release }) => release());
    await page.locator(`.sealed-pack:enabled[aria-label="${packName(reward.name)}"]`).waitFor();
    assert.equal(await choice(reward.name).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.sleeve-away, [data-pack-arrival]').count(), 0);
  } finally {
    stock.release();
    gaps = await monitor.evaluate(({ release, finish }) => {
      release();
      return finish();
    });
    await monitor.dispose();
  }
  assert.deepEqual(gaps, []);
  assert.equal(await wrapper.locator('.stack-leaf').count(), reward.cardsPerPack - 1);
  assert.equal(writes.length, 0);
  await wrapper.click();
  await page.locator('.draw-stack').waitFor();
  assert.deepEqual(
    writes.map((write) => write.packId),
    [reward.id],
  );
});

test('claiming while holding a tear cancels the gesture and only the credited thumbnail moves', async (t) => {
  const { page, ctx, userUin } = await player(t, '换包时松手');
  const reward = ctx.seed.packs.find((pack) => pack.shelf === 'gold')!;
  ctx.sqlite.prepare('UPDATE users SET level=25, chests=1 WHERE uin=?').run(userUin);
  ctx.sqlite.prepare('INSERT INTO user_packs (user_uin, pack_id, quantity) VALUES (?, ?, 1)').run(userUin, reward.id);
  await disableWebGL(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  const writes = watch(page);
  const wrapper = page.locator('.sealed-pack');
  const plane = wrapper.locator('[data-renderer=canvas] .print-plane');
  await plane.locator('.sleeve-front').waitFor();
  const events = await watchArrivals(page);
  const name = await wrapper.getAttribute('aria-label');
  await beginPull(page, wrapper, 0.65);
  await page.getByText(tr('pack.releaseHint')).waitFor();
  await page.locator('.level-chest m3e-button').press('Enter');
  const sample = page.locator(`[data-pack-sample="${reward.id}"]`);
  await sample.scrollIntoViewIfNeeded();
  await page.waitForFunction((arrivals) => arrivals.length > 0, events);
  await page.waitForFunction(
    () => document.querySelector<HTMLElement>('.sleeve-live .print-plane')?.style.getPropertyValue('--tear') === '0',
  );
  await page.mouse.up();
  await page.getByText(tr('pack.tearHint')).waitFor();
  assert.equal(await wrapper.getAttribute('aria-label'), name);
  assert.deepEqual(await events.jsonValue(), [reward.id]);
  await events.dispose();
  assert.equal(writes.length, 0);
  await wrapper.click();
  await page.locator('.draw-stack').waitFor();
  assert.deepEqual(
    writes.map((write) => write.packId),
    ['base'],
  );
});

test('replenishing a pack depleted in another tab keeps the current sleeve', async (t) => {
  const { page, ctx, userUin } = await player(t, '补货留在原包');
  const reward = ctx.seed.packs.find((pack) => pack.shelf === 'gold')!;
  ctx.sqlite.prepare('UPDATE users SET level=25, chests=1 WHERE uin=?').run(userUin);
  ctx.sqlite.prepare('INSERT INTO user_packs (user_uin, pack_id, quantity) VALUES (?, ?, 1)').run(userUin, reward.id);
  await page.reload();
  const selected = page.locator('.app-pack-choice[aria-pressed=true] [data-pack-sample]');
  const choice = page.locator('.app-pack-choice').filter({ hasText: reward.name });
  await choice.click();
  await choice.and(page.locator('[aria-pressed=true]')).waitFor();
  ctx.sqlite.prepare('DELETE FROM user_packs WHERE user_uin=? AND pack_id=?').run(userUin, reward.id);
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await choice.waitFor({ state: 'detached' });
  await page.locator('[aria-pressed=true] [data-pack-sample=base]').waitFor();
  await page.locator('.level-chest m3e-button').click();
  await choice.and(page.locator(':enabled')).waitFor();
  assert.equal(await selected.getAttribute('data-pack-sample'), 'base');
  assert.equal(await page.locator('.sealed-pack').isEnabled(), true);
});

test('switching sleeves on mobile moves only the desk and an offscreen reward waits for the player', async (t) => {
  const { page, ctx, userUin } = await player(t, '横向收包', { hasTouch: true });
  const reward = ctx.seed.packs.find((pack) => pack.shelf === 'gold')!;
  ctx.sqlite.prepare('UPDATE users SET level=25, chests=1 WHERE uin=?').run(userUin);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  const desk = page.locator('.sealed-pack .physical-print[data-renderer]');
  const events = await watchArrivals(page);
  const swaps = await desk.evaluateHandle((host) => {
    const frames: { active: boolean; layers: number; gpu: number }[] = [];
    new MutationObserver(() => {
      const layers = host.querySelectorAll('.sleeve-away canvas').length;
      if (layers)
        frames.push({
          active: !!host
            .querySelector('.sleeve-live')
            ?.getAnimations()
            .some((a) => a.id === 'sleeve-exchange'),
          layers: host.querySelectorAll('.sleeve-away').length,
          gpu: host.querySelectorAll('.print-gpu').length,
        });
    }).observe(host, { childList: true });
    return frames;
  });
  const chest = page.locator('.level-chest m3e-button');
  await page.evaluate(() => document.fonts.ready);
  await chest.scrollIntoViewIfNeeded();
  const position = () =>
    page.evaluate(() => [
      document.getElementById('app-scroll-region')!.scrollTop,
      document.querySelector('.home-tray-list')!.scrollLeft,
    ]);
  const before = await position();
  await chest.tap();
  const sample = page.locator(`[data-pack-sample="${reward.id}"]`);
  await sample.waitFor();
  await page.locator('.level-chest').waitFor({ state: 'hidden' });
  assert.deepEqual(await position(), before);
  assert.deepEqual(await events.jsonValue(), []);
  await sample.scrollIntoViewIfNeeded();
  await page.waitForFunction((arrivals) => arrivals.length > 0, events);
  assert.deepEqual(await events.jsonValue(), [reward.id]);
  assert.deepEqual(await swaps.jsonValue(), []);
  await sample.tap();
  await page.waitForFunction((frames) => frames.length > 0, swaps);
  await desk.locator('.sleeve-away').waitFor({ state: 'detached' });
  const frames = await swaps.jsonValue();
  assert.equal(frames.length, 1);
  assert.ok(frames.every(({ active, layers, gpu }) => active && layers === 1 && gpu <= 1));
  assert.equal(await sample.locator('..').getAttribute('aria-pressed'), 'true');
  await events.dispose();
  await swaps.dispose();
});

test('market pack motion follows actual grants, then stays quiet when going home', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '货架领取');
  ctx.sqlite.prepare('UPDATE users SET shards=10000 WHERE uin=?').run(userUin);
  await enterGame(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await nav(page, tr('nav.market')).click();
  const events = await watchArrivals(page);
  const themes = page.locator('.market-showcase [role=button]');
  await themes.nth(0).click();
  await themes.nth(1).click();
  const [claim] = await Promise.all([
    page.waitForResponse('**/api/market/exchange'),
    page.locator('#market-exchange').click(),
  ]);
  const items: PackGrant[] = (await claim.json()).data.received;
  assert.equal(items.length, 2);
  const ids = items.map(({ pack }) => pack.id);
  for (const id of ids) {
    await page.locator('.market-grid').first().locator(`[data-pack-sample="${id}"]`).scrollIntoViewIfNeeded();
    await page.waitForFunction(({ arrivals, id: targetId }) => arrivals.includes(targetId), { arrivals: events, id });
  }
  const [craft] = await Promise.all([
    page.waitForResponse('**/api/market/craft'),
    page.locator('.market-grid').last().locator('[role=button]').first().click(),
  ]);
  ids.push((await craft.json()).data.pack.id);
  await page.waitForFunction(({ arrivals, count }) => arrivals.length >= count, {
    arrivals: events,
    count: ids.length,
  });
  await nav(page, tr('nav.draw')).click();
  await page.locator('.sealed-pack [data-renderer]').waitFor();
  await page.locator('.pack-mini canvas').first().waitFor();
  assert.deepEqual((await events.jsonValue()).toSorted(), ids.toSorted());
  await events.dispose();
});

test('the seal can be cancelled, pulled from either end and revealed without reissuing the transaction', async (t) => {
  const { page, ctx, userUin } = await player(t, '手工拆包');
  const writes = watch(page);
  const wrapper = page.locator('.sealed-pack');
  await wrapper.locator('[data-renderer]').waitFor();
  await pull(page, wrapper, 0.18);
  await pull(page, wrapper, 0.65, true);
  assert.equal(writes.length, 0);

  await pull(page, wrapper, -0.68);
  const top = page.locator('.dealt-card[data-top=true]');
  await top.locator('[data-side=back]').waitFor();
  assert.equal(writes.length, 1);
  assert.equal(writes[0]?.packId, 'base');
  assert.equal(ctx.sqlite.prepare('SELECT COUNT(*) FROM pull_logs WHERE user_uin=?').pluck().get(userUin), 5);
  await top.press('Enter');
  async function inspectBothSides() {
    await top.locator('[data-side=front]').waitFor();
    await top.click();
    const dialog = page.locator('.collection-dialog:modal');
    await dialog.locator('.study-print [data-side=front]').waitFor();
    assert.ok((await page.locator('.print-gpu').count()) <= 1);
    await dialog
      .locator('.study-actions m3e-button')
      .filter({ hasText: tr('print.back') })
      .click();
    await dialog.locator('.study-print [data-side=back]').waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  }
  await inspectBothSides();

  await pull(page, top, 0.12);
  await page.getByText(tr('draw.position', { index: 1, total: 5 })).waitFor();
  await pull(page, top, 0.52);
  await page.getByText(tr('draw.position', { index: 2, total: 5 })).waitFor();
  await inspectBothSides();
  await top.press('ArrowLeft');
  await page.getByText(tr('draw.position', { index: 3, total: 5 })).waitFor();
  await summary(page).click();
  await page.locator('.draw-tile').first().waitFor();
  const codes = await page.locator('.draw-tile .font-display').allTextContents();
  assert.equal(new Set(codes).size, 5);
  await page.reload();
  const [replayed] = await Promise.all([
    page.waitForResponse(`**/api/receipts/open-pack/${writes[0]!.requestId}`),
    page.locator('#draw-replay').click(),
  ]);
  assert.equal(replayed.request().method(), 'GET');
  await page.locator('.draw-tile').first().waitFor();
  assert.deepEqual(await page.locator('.draw-tile .font-display').allTextContents(), codes);
  assert.equal(writes.length, 1);
  await double(page.locator('#draw-again'));
  await top.locator('[data-side=back]').waitFor();
  assert.equal(writes.length, 2);
  assert.notEqual(writes[0]?.requestId, writes[1]?.requestId);
  await page.locator('#draw-exit').click();
  await pull(page, wrapper, 0.74);
  await top.locator('[data-side=back]').waitFor();
  assert.equal(writes.length, 3);
});

test('only the first activation writes, including a delayed response while changing tabs and an offline retry', async (t) => {
  const { page, ctx, userUin } = await player(t, '重入拆包');
  const writes = watch(page);
  await page.context().setOffline(true);
  await page.getByText(tr('network.offlineBanner')).waitFor();
  await page.locator('#draw-single').click();
  await page.getByText(tr('network.offline'), { exact: true }).first().waitFor();
  assert.equal(writes.length, 0);
  await page.context().setOffline(false);
  const held = await holdResponse(page, '**/api/gacha/open');
  try {
    await page.getByText(tr('network.offlineBanner')).waitFor({ state: 'hidden' });
    await double(page.locator('#draw-single'));
    assert.equal(await held.committed, 200);
    await nav(page, tr('nav.market')).click();
    await page.locator('.market-page').waitFor();
    await nav(page, tr('nav.draw')).click();
    await page.locator('#draw-single[disabled]').waitFor();
    await double(page.locator('#draw-batch'));
    held.release();
    await page.locator('.draw-stack').waitFor();
    assert.equal(writes.length, 1);
    assert.equal(
      ctx.sqlite.prepare('SELECT quantity FROM user_packs WHERE user_uin=? AND pack_id=?').pluck().get(userUin, 'base'),
      11,
    );
  } finally {
    held.release();
  }
});

test('a lost POST response recovers through a read even after a page reload', async (t) => {
  const { page, userUin } = await player(t, '已拆未送达');
  const writes = watch(page);
  await page.route(
    '**/api/gacha/open',
    async (route) => {
      assert.equal((await route.fetch()).status(), 200);
      await route.fulfill({ status: 502, body: 'lost' });
    },
    { times: 2 },
  );
  await page.locator('#draw-single').click();
  const check = button(page, tr('draw.confirmPrevious'));
  await check.waitFor();
  assert.equal(writes.length, 2);
  assert.equal(writes[0]?.requestId, writes[1]?.requestId);
  await page.reload();
  await check.click();
  await page.locator('#draw-replay').click();
  await page.locator('.draw-tile').first().waitFor();
  assert.equal(writes.length, 2);
  assert.equal(await page.evaluate((id) => sessionStorage.getItem(`hifuu_draw_pending_v1:${id}`), userUin), null);
});

test('a batch uses the server cap, counts every page and replays as a single pack with the same wish', async (t) => {
  const { page, ctx, userUin } = await player(t, '批量许愿');
  const id = 'special_keyword';
  const count = MAX_PACKS_PER_OPEN;
  const quantity = count + 1;
  const pack = ctx.seed.packs.find((p) => p.id === id)!;
  const size = ctx.sqlite.prepare('UPDATE pack_definitions SET cards_per_pack=? WHERE id=?');
  size.run(MAX_CARDS_PER_PACK, id);
  t.after(() => {
    size.run(pack.cardsPerPack, id);
  });
  ctx.sqlite.prepare('UPDATE user_packs SET quantity=? WHERE user_uin=? AND pack_id=?').run(quantity, userUin, id);
  await page.reload();
  const writes = watch(page);
  await page.locator('.app-pack-choice').filter({ hasText: pack.name }).click();
  await page.locator('#wish-input').fill('  星空 & ?  ');
  const [response] = await Promise.all([
    page.waitForResponse('**/api/gacha/open'),
    double(page.locator('#draw-batch')),
  ]);
  const result = (await response.json()).data as OpenPackResponse;
  assert.equal(result.cards.length, count * MAX_CARDS_PER_PACK);
  assert.ok(result.cards.every((item) => item.keywordMatched === false));
  await page.getByText(tr('draw.wishResult', { keyword: '星空 & ?', count: 0 })).waitFor();
  const tile = page.locator('.draw-tile');
  await tile.first().waitFor();
  const pageSize = await tile.count();
  assert.ok(pageSize <= 20);
  const pages = Math.ceil(result.cards.length / pageSize);
  for (let i = 0; i < pages; i++) {
    if (i > 0) await button(page, tr('common.nextPage')).click();
    await page.getByText(tr('common.page', { page: i + 1, pages })).waitFor();
    const first = result.cards[i * pageSize]!;
    const total = result.cards.filter((p) => p.card.id === first.card.id).length;
    assert.ok((await tile.first().textContent())?.includes(tr('draw.summaryCopies', { count: total })));
    assert.equal(await tile.first().locator('.font-display').innerText(), first.instanceCode);
    assert.equal(await page.locator('.print-gpu').count(), 0);
  }
  assert.equal(writes[0]?.count, count);
  await double(page.locator('#draw-again'));
  await page.locator('.draw-stack').waitFor();
  await summary(page).click();
  await tile.first().waitFor();
  assert.equal(await page.locator('#draw-again').count(), 0);
  assert.equal(writes.length, 2);
  for (const write of writes) {
    assert.equal(write.packId, id);
    assert.equal(write.keyword, '星空 & ?');
  }
  assert.equal(writes[1]?.count ?? 1, 1);
  assert.equal(
    ctx.sqlite.prepare('SELECT COUNT(*) FROM pull_logs WHERE user_uin=?').pluck().get(userUin),
    quantity * MAX_CARDS_PER_PACK,
  );
});

test('changing reduced motion while a request is in flight does not replay it, and advancing keeps the next print', async (t) => {
  const { page } = await player(t, '中途调低动效');
  const writes = watch(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const held = await holdResponse(page, '**/api/gacha/open');
  try {
    await page.locator('#draw-single').click();
    assert.equal(await held.committed, 200);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    held.release();
    await page.locator('.draw-stack').waitFor();
    await page.locator('#draw-next').click();
    const next = page.locator('.dealt-card[data-top=false] .physical-print');
    await next.locator('canvas').first().waitFor({ state: 'attached' });
    const handle = await next.elementHandle();
    assert.ok(handle);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.locator('#draw-next').click();
    await page.getByText(tr('draw.position', { index: 2, total: 5 })).waitFor();
    const kept = await handle.evaluate((el) => el.isConnected && el.parentElement?.dataset.top === 'true');
    assert.equal(kept, true);
    assert.equal(writes.length, 1);
  } finally {
    held.release();
  }
});

test('the odds region can be closed during an animation and is inert once collapsed', async (t) => {
  const { page } = await player(t, '收起概率');
  const open = button(page, tr('draw.showOdds'));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open.click();
  const panel = page.locator('.pack-odds');
  await page.locator('.home-odds-grid').waitFor();
  assert.equal(await open.getAttribute('aria-controls'), await panel.getAttribute('id'));
  await open.click();
  await panel.waitFor({ state: 'hidden' });
  assert.equal(await panel.evaluate((el) => el.hasAttribute('inert')), true);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // 'all 0s' does not cancel an existing visibility delay or row transition in WebKit.
  assert.deepEqual(
    await panel.evaluate((el) => ({
      property: getComputedStyle(el).transitionProperty,
      remaining: el.getAnimations().length,
      height: el.getBoundingClientRect().height,
    })),
    { property: 'none', remaining: 0, height: 0 },
  );
  await open.click();
  await page.locator('.home-odds-grid').waitFor();
  assert.equal(await panel.evaluate((el) => el.getAnimations().length), 0);
  await open.click();
  assert.ok(!(await panel.isVisible()));
});

test('the first unmute opens the audio device in the gesture and mute stops queued sounds', async (t) => {
  const { page } = await player(t, '音效切换');
  await page.addInitScript({
    content: `
    localStorage.setItem('hifuu_muted', '1');
    Object.defineProperty(window, 'AudioContext',{value:class {
      state='running';
      sampleRate=48000;
      constructor(){
        document.documentElement.dataset.audio = navigator.userActivation.isActive ? 'ready' : 'late';
      }
      async close(){
        document.documentElement.dataset.audio='closed';
      }
      createBuffer(_channels, frames) {return {getChannelData:()=>new Float32Array(frames)};}
    }});
  `,
  });
  await page.reload();
  const toggle = page.locator('#rail-utility-sound');
  await toggle.click();
  assert.equal(await page.locator('html').getAttribute('data-audio'), 'ready');
  await toggle.click();
  assert.equal(await page.locator('html').getAttribute('data-audio'), 'closed');
  assert.equal(await page.evaluate(() => localStorage.getItem('hifuu_muted')), '1');
});

test('opening, flipping and switching panels still work without user activation and visibility APIs', async (t) => {
  const { page } = await setupPlayer(t, '旧版翻牌');
  const writes = watch(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userActivation', { value: undefined });
    Object.defineProperty(Element.prototype, 'checkVisibility', { value: undefined });
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await nav(page, tr('nav.draw')).click();
  await page.locator('#draw-single').click();
  await page.locator('.draw-stack').waitFor();
  await page.locator('#draw-next').click();
  await page.locator('.dealt-card[data-top=true] [data-side=front]').waitFor();
  await summary(page).click();
  await page.locator('.draw-tile').first().waitFor();
  assert.equal(writes.length, 1);
});

test('a device losing its audio output cannot swallow an already submitted deal or stop the flip', async (t) => {
  const { page } = await player(t, '音频设备中断');
  const writes = watch(page);
  await page.addInitScript({
    content: `
    const fail = () => {
      document.documentElement.dataset.audioAttempt = 'true';
      throw new DOMException('Device interrupted', 'InvalidStateError');
    };
    Object.defineProperty(window, 'AudioContext', {
      value: class {
        state = 'running';
        createBiquadFilter = fail;
        createOscillator = fail;
        createBuffer = fail;
        createBufferSource = fail;
      },
    });
  `,
  });
  await page.reload();
  await page.locator('#draw-single').click();
  await page.locator('.draw-stack').waitFor();
  await page.locator('#draw-next').click();
  await page.locator('.dealt-card[data-top=true] [data-side=front]').waitFor();
  await summary(page).click();
  await page.locator('.draw-tile').first().waitFor();
  assert.equal(await page.locator('html').getAttribute('data-audio-attempt'), 'true');
  assert.equal(writes.length, 1);
});

test('delayed plates fill reserved card backs in place even when private images cannot decode', async (t) => {
  const { page } = await player(t, '延迟显像');
  await page.locator('.sealed-pack [data-renderer]').waitFor();
  const ready = await page.evaluateHandle(() => {
    const gate = Promise.withResolvers<void>();
    const original = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function (this: HTMLImageElement) {
      if (this.src.startsWith('blob:')) return gate.promise.then(() => original.call(this));
      return Promise.reject(new DOMException('Failed to decode image', 'EncodingError'));
    };
    return gate.resolve;
  });
  const first = page.locator('.draw-tile .still-print').first();
  await page.locator('#draw-batch').click();
  await first.waitFor();
  const before = await first.boundingBox();
  assert.ok(before && Math.abs(before.width / before.height - 600 / 810) < 0.01);
  assert.equal(await first.locator('canvas').count(), 0);
  assert.notEqual(await first.evaluate((el) => getComputedStyle(el).backgroundImage), 'none');
  await ready.evaluate((resolve) => resolve());
  await first.locator('canvas').waitFor();
  const after = await first.boundingBox();
  assert.ok(after && Math.abs(before.width - after.width) < 1 && Math.abs(before.height - after.height) < 1);
  assert.equal(await first.evaluate((el) => getComputedStyle(el).backgroundImage), 'none');
  await first.click();
  await page.locator('.card-study .physical-print[data-renderer]').waitFor();
});

test('a swipe can start vertically and turn either way while the top card flips', async (t) => {
  const { page } = await player(t, '转向换牌');
  const writes = watch(page);
  const top = page.locator('.dealt-card[data-top=true]');
  const stack = page.locator('.draw-stack');
  await page.locator('#draw-single').click();
  await top.locator('[data-side=back]').waitFor();
  const box = await top.boundingBox();
  assert.ok(box);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const start = async (dy: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 2, y + dy);
    assert.equal(await stack.getAttribute('data-dragging'), null);
  };

  // Even a long pull must not flip the card if the overall motion stays vertical.
  await start(12);
  await page.mouse.move(x + box.width * 0.3, y + box.width * 0.5);
  await page.mouse.up();
  assert.equal(await top.locator('.physical-print').getAttribute('data-side'), 'back');

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await top.press('Enter');
  for (const [direction, index] of [
    [1, 2],
    [-1, 3],
  ] as const) {
    await start(direction * 12);
    await page.mouse.move(x + direction * box.width * 0.36, y + direction * 12);
    assert.equal(await stack.getAttribute('data-dragging'), 'true');
    await page.mouse.up();
    await page.getByText(tr('draw.position', { index, total: 5 })).waitFor();
  }
  assert.equal(await page.locator('.collection-dialog:modal').count(), 0);
  assert.equal(writes.length, 1);
});

test('L-shaped swipes follow the horizontal leg without jumping or snapping back on release', async (t) => {
  const { page } = await player(t, '折线换牌');
  const top = page.locator('.dealt-card[data-top=true]');
  await page.locator('#draw-single').click();
  await top.click();
  await top.locator('[data-side=front]').waitFor();
  const swipe = async (...path: [dx: number, dy: number, expected: number][]) => {
    // The pile recentres after each card. Measure from this card's centre.
    const box = await top.boundingBox();
    assert.ok(box);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (const [dx, dy, expected] of path) {
      await page.mouse.move(x + dx * box.width, y + dy * box.width);
      const card = await top.boundingBox();
      assert.ok(card);
      const offset = (card.x + card.width / 2 - x) / box.width;
      assert.ok(Math.abs(offset - expected) < 0.01, `at (${dx}, ${dy}) expected ${expected}, got ${offset}`);
    }
    await page.mouse.up();
  };
  const position = (index: number) => page.getByText(tr('draw.position', { index, total: 5 })).waitFor();

  await swipe([0, 0.48, 0], [0.05, 0.48, 0.05], [0.29, 0.48, 0.29]);
  await position(2);

  await swipe([-0.29, 0, -0.29], [-0.29, -0.48, -0.29]);
  await position(3);

  // Drift before the corner must not count towards a swipe. Pulling back cancels.
  await swipe([0.15, 0.32, 0], [0.25, 0.32, 0.1], [0.45, 0.32, 0.3], [0.15, 0.32, 0]);
  await position(3);
  assert.equal(await page.locator('.collection-dialog:modal').count(), 0);
});

test('the deck lets the browser pan vertically only when the results need scrolling', async (t) => {
  const { page } = await player(t, '换牌滚动', { hasTouch: true });
  await page.locator('#draw-single').click();
  await page.locator('.dealt-card[data-top=true] [data-side=back]').waitFor();
  for (const [width, height, scrollable] of [
    [390, 844, false],
    [320, 486, true],
    [390, 844, false],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForFunction((expected) => {
      const region = document.getElementById('app-scroll-region')!;
      const stack = document.querySelector('.draw-stack')!;
      return (
        region.scrollHeight > region.clientHeight === expected &&
        getComputedStyle(stack).touchAction === (expected ? 'auto' : 'pinch-zoom')
      );
    }, scrollable);
  }
});

test('only the exposed card turns, including a cancelled peek and the last pair', async (t) => {
  const { page } = await player(t, '逐张翻开');
  const writes = watch(page);
  const next = page.locator('#draw-next');
  const top = page.locator('.dealt-card[data-top=true]');
  const lower = page.locator('.dealt-card[data-top=false] .physical-print');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('#draw-single').click();
  await top.locator('[data-side=back]').waitFor();
  await lower.locator('canvas').first().waitFor();
  await next.click();
  await top.locator('[data-side=front]').waitFor();
  await pull(page, top, 0.55, true);
  await page.getByText(tr('draw.position', { index: 1, total: 5 })).waitFor();

  for (let index = 2; index <= 5; index++) {
    await lower.locator('canvas').first().waitFor();
    assert.equal(await lower.getAttribute('data-side'), 'back');
    const monitor = await lower.evaluateHandle((el) => {
      const host = el.parentElement!;
      const seen = [`${host.dataset.top}/${el.getAttribute('data-side')}`];
      const observer = new MutationObserver(() => {
        const frame = `${host.dataset.top}/${el.getAttribute('data-side')}`;
        if (frame !== seen.at(-1)) seen.push(frame);
      });
      observer.observe(host, { subtree: true, attributes: true, attributeFilter: ['data-top', 'data-side'] });
      return { el, observer, seen };
    });
    if (index === 2) await pull(page, top, -0.58);
    else await double(next);
    await page.getByText(tr('draw.position', { index, total: 5 })).waitFor();
    assert.equal(await page.locator('.deck-under .stack-leaf').count(), Math.max(0, 5 - index - 1));
    if (index < 5) {
      const underlay = page.locator('.deck-under:visible, .dealt-card[data-top=false] [data-side=back]:visible');
      assert.ok(await underlay.count(), 'A reverse must stay visible while the new top card turns');
    }
    await top.locator('[data-side=front]').waitFor();
    assert.deepEqual(
      await monitor.evaluate(({ el, observer, seen }) => {
        observer.disconnect();
        return el.isConnected ? seen : [];
      }),
      ['false/back', 'true/back', 'true/front'],
    );
    await monitor.dispose();
  }
  assert.equal(await lower.count(), 0);
  assert.equal(await page.locator('.deck-under').count(), 0);
  await next.click();
  await page.locator('.draw-gallery').waitFor();
  assert.equal(writes.length, 1);
});

test('the fallback sleeve opens around the insert and a ten-card pile clears the controls', async (t) => {
  const { page, ctx } = await player(t, '纸袋侧褶');
  const writes = watch(page);
  const base = ctx.seed.packs.find((p) => p.isFreeBase)!;
  const size = ctx.sqlite.prepare('UPDATE pack_definitions SET cards_per_pack=? WHERE id=?');
  size.run(MAX_CARDS_PER_PACK, base.id);
  t.after(() => {
    size.run(base.cardsPerPack, base.id);
  });
  await disableWebGL(page);
  await page.reload();
  const pack = page.locator('.sealed-pack');
  await pack.locator('[data-renderer=canvas] .sleeve-front').waitFor();
  await pack.locator('.pack-insert canvas').waitFor();
  assert.equal(await pack.locator('.stack-leaf').count(), MAX_CARDS_PER_PACK - 1);
  await beginPull(page, pack, 0.65);
  for (const piece of ['.sleeve-rear', '.sleeve-strip canvas', '.sleeve-front', '.sleeve-contents canvas']) {
    await pack.locator(piece).waitFor();
  }
  await pack.dispatchEvent('pointercancel');
  await page.mouse.up();
  assert.equal(writes.length, 0);
  await page.locator('#draw-single').click();
  await page.locator('.dealt-card[data-top=true] [data-side=back]').waitFor();
  const leaves = page.locator('.deck-under .stack-leaf');
  assert.equal(await leaves.count(), MAX_CARDS_PER_PACK - 2);
  const lower = page.locator('.dealt-card[data-top=false] [data-renderer=canvas]');
  await lower.waitFor();
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [320, 568],
    [844, 390],
  ] as const) {
    await page.setViewportSize({ width, height });
    const controls = await page.locator('.draw-deck .desk-controls').boundingBox();
    const outer = await leaves.first().boundingBox();
    assert.ok(outer && controls);
    assert.ok(outer.y + outer.height < controls.y || outer.x + outer.width < controls.x, `${width}×${height}`);
    assert.ok(outer.x >= 0 && outer.x + outer.width <= width);
    // The back is at rest. Its two cut edges should sit half a card width
    // from the centre, even when the containing panel is much wider.
    const edges = await lower.evaluate((card) =>
      ['::before', '::after'].map((side) => {
        const matrix = new DOMMatrixReadOnly(getComputedStyle(card, side).transform);
        return matrix.m41 / card.clientWidth;
      }),
    );
    assert.ok(Math.abs(edges[0]! + 0.5) < 0.01 && Math.abs(edges[1]! - 0.5) < 0.01, `${width}×${height}: ${edges}`);
  }
  assert.equal(writes.length, 1);
});

test('a live sleeve repaints a glyph requested only on its first canvas frame', async (t) => {
  const { page, ctx } = await player(t, '图面补字', { navigationWorker: false });
  await page.locator('.sealed-pack .physical-print[data-renderer]').waitFor();
  await page.evaluate(() => document.fonts.ready);
  const next = ctx.seed.packs.find((pack) => pack.id === 'normal_scenes')!.name;
  // Serve a genuine font independently of the app's bundling and preload hints.
  const font = await readFile(
    new URL('../../../web/src/assets/material-symbols-rounded-subset.woff2', import.meta.url),
  );
  const gate = Promise.withResolvers<void>();
  await page.route('**/sleeve.woff2', async (route) => {
    await gate.promise;
    await route.fulfill({ contentType: 'font/woff2', body: font });
  });
  const paints = await page.evaluateHandle((name) => {
    const family = getComputedStyle(document.documentElement)
      .getPropertyValue('--hifuu-typeface-serif')
      .split(',')[0]!
      .replace(/["']/g, '')
      .trim();
    const face = new FontFace(family, 'url(/sleeve.woff2)', { weight: '800' });
    document.fonts.add(face);
    const statuses: FontFaceLoadStatus[] = [];
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (args[0] === name) statuses.push(face.status);
      original.apply(this, args);
    };
    return statuses;
  }, next);
  try {
    await page.locator('.app-pack-choice').filter({ hasText: next }).click();
    await page.waitForFunction((values) => values.length > 0, paints);
    assert.ok((await paints.jsonValue()).includes('loading'));
  } finally {
    gate.resolve();
  }
  await page.waitForFunction((values) => values.includes('loaded'), paints);
  await page.locator(`.sealed-pack[aria-label="${packName(next)}"]`).waitFor();
});
