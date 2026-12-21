import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COLLECTION_BASE_HEADER, responses } from '@hifuu/shared';
import type { Locator, Page } from 'playwright';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { button, enterGame, isAlbumRequest, nav, player, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);
const tile = (page: Page, id: string) => page.locator(`#collection-card-${id}`);
const title = (page: Page, name: string) => page.locator('.collection-dialog:modal h2').filter({ hasText: name });
const action = (page: Page, label: string) => page.locator(`dialog:modal m3e-icon-button[aria-label="${label}"]`);

test('ownership filters stay coherent when folded and favoriting only reorders a pinned album', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '折叠状态');
  const first = ctx.seed.cards[1]!;
  const favorite = ctx.seed.cards[3]!;
  for (const card of [first, favorite]) await ctx.mintCopies(userUin, card.id, 1);
  await page.setViewportSize({ width: 390, height: 844 });
  await enterGame(page);
  const album = page.locator('.app-mobile-nav m3e-nav-item').filter({ hasText: tr('nav.collection') });
  await album.click();
  const refine = page.locator('.collection-refine');
  const chip = (name: string) => page.locator('#collection-options m3e-filter-chip').filter({ hasText: name });
  const onlyLocked = chip(tr('collection.lockedOnly'));
  const onlyOwned = chip(tr('collection.ownedOnly'));
  const favorites = chip(tr('collection.favorites'));
  const byFirst = page.locator('button.collection-summary').first();
  const clue = page.locator('.collection-summary-locked .collection-summary-caption');
  await clue.waitFor();
  assert.equal(await clue.textContent(), ctx.seed.cards[0]!.unlockHint);
  const packHint = await clue.locator('..').locator('.collection-pack-hint').innerText();
  assert.ok(ctx.seed.packs.some(({ name }) => packHint === tr('collection.packHint', { pack: name })));
  assert.equal(await page.locator('.collection-summary-locked button').count(), 0);
  await refine.click();
  await onlyOwned.click();
  await onlyLocked.click();
  assert.equal(await onlyOwned.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('button.collection-summary').count(), 0);
  await refine.click();
  await page.locator('.collection-applied').getByText(tr('collection.lockedOnly')).waitFor();
  await refine.click();
  await favorites.click();
  assert.equal(await onlyLocked.getAttribute('aria-pressed'), 'false');
  await page.getByText(tr('collection.startFavorites')).waitFor();
  await button(page, tr('collection.resetFilters')).click();
  await tile(page, favorite.id).click();
  const updated = page.waitForResponse('**/api/collection');
  await action(page, tr('card.addFavorite')).click();
  const refresh = await updated;
  const inventory = responses.collection.parse((await refresh.json()).data);
  assert.equal(inventory.cards.length, 0);
  assert.ok(inventory.retained);
  assert.equal(inventory.retained.from, await refresh.request().headerValue(COLLECTION_BASE_HEADER));
  assert.equal(inventory.retained.stock.find((row) => row.serial === favorite.serial)?.isFavorite, true);
  await action(page, tr('card.removeFavorite')).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog:modal').waitFor({ state: 'hidden' });
  assert.equal(await byFirst.getAttribute('id'), `collection-card-${first.id}`);
  const starred = page.getByRole('button', { name: tr('card.favorited') });
  assert.equal(await starred.getAttribute('id'), `collection-card-${favorite.id}`);
  await page.locator('.collection-sort summary').click();
  await chip(tr('collection.pinFavorites')).click();
  assert.equal(await byFirst.getAttribute('id'), `collection-card-${favorite.id}`);
  await chip(tr('collection.sort.ownership')).click();
  await page.getByText(tr('collection.ownershipRateHelp')).waitFor();
  await page.reload();
  await page.locator('.collection-applied').getByText(tr('collection.pinFavorites')).waitFor();
  assert.equal(await byFirst.getAttribute('id'), `collection-card-${favorite.id}`);
});

test('page through owned cards across unmounted chunks, restore the last print and keep one history layer per dialog', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '跨屏翻阅');
  const first = ctx.seed.cards[0]!;
  const last = ctx.seed.cards.at(-1)!;
  for (const card of [first, last]) await ctx.mintCopies(userUin, card.id, 1);
  await page.route(isAlbumRequest, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.data.rates.splice(1, 0, ...Array(84).fill(0));
    json.data.cards.find((entry: { card: { id: string } }) => entry.card.id === last.id).card.serial = 1001;
    await route.fulfill({ response, json });
  });
  await page.route('**/api/collection/index', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const cards = json.data.entries;
    const locked = cards[1];
    cards.splice(
      1,
      0,
      ...Array.from({ length: 84 }, (_, i) => ({
        ...locked,
        card: { ...locked.card, serial: i + 2 },
      })),
    );
    for (const [i, entry] of cards.entries()) entry.card.serial = i + 1;
    cards.at(-1).card.serial = 1001;
    await route.fulfill({ response, json });
  });
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await tile(page, first.id).waitFor();
  await page.waitForFunction((id) => !document.getElementById(`collection-card-${id}`), last.id);
  await tile(page, first.id).click();
  await title(page, first.name).waitFor();
  const depth = await page.evaluate(() => history.length);
  const modal = page.locator('.collection-dialog:modal');
  const node = await modal.elementHandle();
  await page.locator('.study-print').press('ArrowRight');
  assert.ok(await title(page, first.name).isVisible());
  await action(page, tr('card.closeDetails')).press('ArrowRight');
  await title(page, last.name).waitFor();
  assert.ok(await node!.evaluate((el) => el.matches(':modal')));
  assert.equal(await page.evaluate(() => history.length), depth);
  await action(page, tr('card.previous')).click();
  await title(page, first.name).waitFor();
  await action(page, tr('card.next')).click();
  await title(page, last.name).waitFor();
  assert.equal(await page.locator('.collection-dialog .card-study').count(), 1);
  assert.ok((await page.locator('.collection-dialog .print-gpu').count()) <= 1);
  await button(page, tr('print.zoom')).click();
  const loupe = page.locator('.print-loupe:modal');
  await loupe.waitFor();
  await page.goBack();
  await loupe.waitFor({ state: 'detached' });
  await title(page, last.name).waitFor();
  await page.goBack();
  await modal.waitFor({ state: 'hidden' });
  await page.waitForFunction((id) => document.activeElement?.id === `collection-card-${id}`, last.id);
  const bounds = await tile(page, last.id).boundingBox();
  assert.ok(bounds && bounds.y >= 0 && bounds.y < page.viewportSize()!.height);
  await page.goForward();
  await title(page, last.name).waitFor();
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  await page.goBack();
  await page.locator('.home-layout').waitFor();
});

test('closing the loupe and reader before the first popstate never reopens the reader', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '连续返回');
  const card = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, card.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await tile(page, card.id).click();
  await button(page, tr('print.zoom')).click();
  const loupe = page.locator('.print-loupe:modal');
  const reader = page.locator('.collection-dialog:modal');
  const reopened = await loupe.evaluateHandle((zoom) => {
    const archive = document.querySelector<HTMLDialogElement>('.collection-dialog:modal')!;
    const opens: string[] = [];
    new MutationObserver((records) => {
      if (records.some((record) => record.oldValue === null)) opens.push('reader');
    }).observe(archive, { attributeFilter: ['open'], attributeOldValue: true });
    // Both cancel events must land in the same task, before history moves.
    (zoom as HTMLDialogElement).requestClose();
    archive.requestClose();
    return opens;
  });
  await page.waitForFunction(() => history.state?.hifuuTab === 'collection' && !history.state.hifuuReader);
  await reader.waitFor({ state: 'hidden' });
  assert.deepEqual(await reopened.jsonValue(), []);
  await page.goForward();
  await reader.waitFor();
  assert.equal(await loupe.count(), 0);
  await page.goForward();
  await loupe.waitFor();
});

test('an explicit link, a shared event and a co-owner reach only owned details, independently of search', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '关联链路');
  const [first, hidden, same, explicit, , coOp] = ctx.seed.cards;
  assert.ok(first && hidden && same && explicit && coOp);
  for (const card of [first, same, explicit, coOp]) await ctx.mintCopies(userUin, card.id, 1);
  await page.route(`**/api/collection/${first.id}/detail`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.data.card.archive.relatedCardIds = [explicit.id, hidden.id];
    await route.fulfill({ response, json });
  });
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  const search = page.locator('#collection-search');
  await search.fill('#001');
  await tile(page, first.id).click();
  const related = page.locator('.collection-related button');
  await related.first().waitFor();
  assert.equal(await related.count(), 3);
  assert.ok((await related.nth(0).textContent())?.includes(explicit.name));
  assert.ok((await related.nth(1).textContent())?.includes(tr('card.sameEvent')));
  assert.ok((await related.nth(2).textContent())?.includes(coOp.name));
  await related.nth(2).click();
  await title(page, coOp.name).waitFor();
  await action(page, tr('card.returnToReading')).click();
  await title(page, first.name).waitFor();
  assert.equal(await search.inputValue(), '#001');
  assert.equal(await page.locator('.th-detail-voice-card:visible').count(), 1);
  await page.locator('.collection-record details').first().locator('summary').click();
  await page.locator('.th-detail-voice-card:visible').nth(3).waitFor();
  await page.locator('.collection-record-tags button').first().click();
  await page.locator('.collection-dialog:modal').waitFor({ state: 'hidden' });
  assert.equal(await search.inputValue(), `#${first.tags[0]}`);
  await tile(page, coOp.id).waitFor();
});

test('co-authorship connects both directions even when the primary owner is locked', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '共同参与');
  const [primary, partner, , , , joint] = ctx.seed.cards;
  assert.ok(primary && partner && joint);
  assert.notEqual(partner.memberUin, joint.memberUin);
  assert.ok(joint.coOwnerUins?.includes(partner.memberUin));
  await ctx.mintCopies(userUin, joint.id, 1);
  await ctx.mintCopies(userUin, partner.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await tile(page, partner.id).click();
  const link = page.locator('.collection-related button');
  await link.getByText(tr('card.sharedMember'), { exact: true }).waitFor();
  assert.ok((await link.textContent())?.includes(joint.name));
  await link.click();
  await title(page, joint.name).waitFor();
  await link.getByText(tr('card.character'), { exact: true }).waitFor();
  assert.ok((await link.textContent())?.includes(partner.name));
  assert.equal(await link.filter({ hasText: primary.name }).count(), 0);
});

test('switching copies updates the reverse without uploading the same GPU front', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '换张纸纹');
  const card = ctx.seed.cards[0]!;
  const codes = await ctx.mintCopies(userUin, card.id, 3);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await tile(page, card.id).click();
  const print = page.locator('.study-print .physical-print[data-renderer]');
  await print.waitFor();
  await page.locator('.collection-identity').click();
  const chips = page.locator('.collection-copies m3e-filter-chip');
  // A lease can start on the flat proof. Choose a copy once before
  // measuring to let the new surface and the dialog's fonts settle.
  await chips.filter({ hasText: codes[1]! }).click();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const paints = await print.evaluateHandle((node, code) => {
    const stats = { imprint: false, uploads: 0 };
    const context = node.querySelector<HTMLCanvasElement>('.print-gpu')?.getContext('webgl2');
    if (context) {
      const send = context.texImage2D;
      context.texImage2D = new Proxy(send, {
        apply(target, self, args) {
          stats.uploads++;
          return Reflect.apply(target, self, args);
        },
      });
    }
    const ink = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (args[0] === code) stats.imprint = true;
      ink.apply(this, args);
    };
    return stats;
  }, codes[2]!);
  await chips.filter({ hasText: codes[2]! }).click();
  await page.waitForFunction((state) => state.imprint, paints);
  assert.equal((await paints.jsonValue()).uploads, 0);
  await page.locator('.study-print').click();
  await print.and(page.locator('[data-side=back]')).waitFor();
  if ((await print.getAttribute('data-renderer')) === 'webgl2') assert.ok((await paints.jsonValue()).uploads > 0);
});

test('each copy stays reachable beyond the first page and copy failure leaves selectable text', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '翻阅防伪码');
  const card = ctx.seed.cards[0]!;
  const codes = await ctx.mintCopies(userUin, card.id, 31);
  const last = codes.at(-1)!;
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await tile(page, card.id).click();
  await page.locator('.collection-copies summary').waitFor();
  assert.equal(await page.locator('.collection-copies[open]').count(), 0);
  await page.locator('.collection-identity').click();
  const chips = page.locator('.collection-copies m3e-filter-chip');
  await chips.first().waitFor();
  assert.equal(await chips.count(), 24);
  const paging = page.getByRole('navigation', { name: tr('card.switchInstance') });
  await paging.getByRole('button', { name: tr('common.nextPage') }).click();
  assert.equal(await chips.count(), 7);
  await chips.filter({ hasText: last }).click();
  const own = page.locator('.collection-selected-copy');
  await own.getByText(last).waitFor();
  await own.getByText(tr('card.sourcePull')).waitFor();
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
  await button(page, tr('card.copyCode')).click();
  await page.getByText(tr('card.copyFailed')).waitFor();
  assert.equal(await own.locator('code').textContent(), last);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(text: string) {
          document.documentElement.dataset.copied = text;
        },
      },
    });
  });
  await button(page, tr('card.copyCode')).click();
  await page
    .locator('.collection-copies output')
    .filter({ hasText: tr('common.copied') })
    .waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.copied), last);
  await chips.first().click();
  await page.goBack();
  await page.locator('dialog:modal').waitFor({ state: 'hidden' });
  await page.locator('#collection-search').fill(last);
  await tile(page, card.id).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('.collection-identity').filter({ hasText: last }).click();
  await page.locator('.collection-selected-copy code').filter({ hasText: last }).waitFor();
  await chips.filter({ hasText: last }).waitFor();
  assert.equal(await chips.count(), 7);
  await paging.getByText(tr('common.page', { page: 2, pages: 2 })).waitFor();
  await page.waitForFunction(() => {
    const bounds = document.querySelector('.collection-copies m3e-filter-chip')?.getBoundingClientRect();
    return bounds && bounds.y >= 0 && bounds.bottom <= window.innerHeight;
  });
});

async function swipe(from: Locator, dx: number, dy: number) {
  await from.evaluate(
    (el, [x, y]) => {
      el.dispatchEvent(
        Object.assign(new Event('touchstart', { bubbles: true }), { touches: [{ clientX: 170, clientY: 210 }] }),
      );
      el.dispatchEvent(
        Object.assign(new Event('touchend', { bubbles: true }), {
          touches: [],
          changedTouches: [{ clientX: 170 + x!, clientY: 210 + y! }],
        }),
      );
    },
    [dx, dy],
  );
}

test('mobile reading keeps tilt and vertical scroll separate and expands the highlighted conversation without guessing a speaker', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '竖屏读卡', { hasTouch: true });
  const character = ctx.seed.cards[0]!;
  const spell = ctx.seed.cards[6]!;
  for (const card of [character, spell]) await ctx.mintCopies(userUin, card.id, 1);
  await page.route(`**/api/collection/${spell.id}/detail`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.data.card.archive.quoteText = `${'🍀'.repeat(500)}终点`;
    json.data.card.archive.dialogue = Array.from({ length: 15 }, (_, index) => ({
      sender: '甲',
      avatarUrl: null,
      text: `第${index}句`,
      isHighlight: index === 10,
    }));
    await route.fulfill({ response, json });
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await enterGame(page);
  await page
    .locator('.app-mobile-nav m3e-nav-item')
    .filter({ hasText: tr('nav.collection') })
    .tap();
  await tile(page, character.id).tap();
  const quote = page.locator('.collection-record-quote');
  await quote.waitFor();
  await swipe(page.locator('.study-print'), -100, 2);
  await swipe(quote, -60, -130);
  assert.ok(await title(page, character.name).isVisible());
  await swipe(quote, -110, 8);
  await title(page, spell.name).waitFor();
  await quote.waitFor();
  assert.doesNotMatch(await quote.locator('footer').innerText(), /——|^\s*·/);
  await quote.getByText(tr('card.expandQuote')).tap();
  assert.ok((await quote.innerText()).includes('终点'));
  const lines = page.locator('.collection-record ol li');
  assert.equal(await lines.count(), 5);
  await lines.filter({ hasText: '第10句' }).waitFor();
  await page.getByText(tr('card.expandDialogue', { count: 15 })).tap();
  assert.equal(await lines.count(), 15);
  const identity = page.locator('.collection-identity');
  const bounds = await identity.boundingBox();
  assert.ok(bounds && bounds.height >= 48 && bounds.width >= 48);
  await identity.tap({ position: { x: 10, y: 6 } });
  await page.locator('.collection-copies[open]').waitFor();
  assert.equal(await page.locator('.collection-copies m3e-filter-chip').count(), 0);
  assert.ok(await page.locator('.collection-dialog').evaluate((el) => el.clientWidth === el.scrollWidth));
  await swipe(page.locator('.collection-dialog-header'), 120, 1);
  await title(page, character.name).waitFor();
  assert.equal(await page.locator('.collection-dialog-body').evaluate((el) => el.scrollTop), 0);
});

test('thousands of repeated lines and hundreds of related cards stay bounded and navigable on a phone', async (t) => {
  const { page, ctx, userUin } = await player(t, '长篇纪事', { hasTouch: true });
  const spell = ctx.seed.cards[6]!;
  await ctx.mintCopies(userUin, spell.id, 1);
  await page.route(isAlbumRequest, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const [item] = json.data.cards;
    json.data.cards.push(
      ...Array.from({ length: 503 }, (_, i) => ({
        ...item,
        offIndex: { active: false, rate: 1 },
        card: { ...item.card, id: `sibling-${i}`, serial: 5000 + i, name: `旧档 ${i}` },
      })),
    );
    await route.fulfill({ response, json });
  });
  const count = 2403;
  const highlight = 2399;
  await page.route(`**/api/collection/${spell.id}/detail`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.data.card.archive.dialogue = Array.from({ length: count }, (_, i) => ({
      sender: '甲',
      avatarUrl: null,
      text: i === highlight ? '重点' : i === count - 1 ? '最终发言' : '同一句话',
      isHighlight: i === highlight,
    }));
    await route.fulfill({ response, json });
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.reload();
  await page
    .locator('.app-mobile-nav m3e-nav-item')
    .filter({ hasText: tr('nav.collection') })
    .tap();
  await tile(page, spell.id).tap();
  const dialogue = page.locator('.archive-dialogue');
  const lines = dialogue.locator('li');
  await dialogue.getByText('重点').waitFor();
  assert.equal(await lines.count(), 5);
  const toggle = dialogue.locator('.archive-expand');
  await toggle.tap();
  const paging = dialogue.getByRole('navigation', { name: tr('touhou.fullDialogue') });
  await paging.getByText(tr('common.page', { page: 100, pages: 101 })).waitFor();
  assert.equal(await lines.count(), 24);
  await lines.last().getByText('重点').waitFor();
  assert.equal(await lines.last().getAttribute('aria-posinset'), '2400');
  await lines.last().scrollIntoViewIfNeeded();
  const previous = paging.getByRole('button', { name: tr('common.previousPage') });
  const next = paging.getByRole('button', { name: tr('common.nextPage') });
  const before = await next.boundingBox();
  assert.ok(before && before.y > 0 && before.y + before.height <= 640);
  await next.tap();
  await lines.last().getByText('最终发言').waitFor();
  assert.equal(await lines.count(), 3);
  const first = await lines.first().boundingBox();
  const header = await paging.boundingBox();
  assert.ok(first && header && first.y >= header.y + header.height - 1 && first.y + first.height < 640);
  await previous.tap();
  await previous.tap();
  assert.equal(await lines.first().getAttribute('aria-posinset'), '2353');
  await toggle.tap();
  assert.equal(await lines.count(), 5);
  await toggle.tap();
  await lines.last().getByText('重点').waitFor();
  const related = page.locator('.collection-related');
  const siblings = related.locator('li');
  assert.equal(await siblings.count(), 3);
  await related.locator('summary').tap();
  await related.getByText('旧档 22', { exact: true }).waitFor();
  assert.equal(await siblings.count(), 23);
  await related
    .getByRole('navigation', { name: tr('card.related') })
    .getByRole('button', { name: tr('common.nextPage') })
    .tap();
  await related.getByText('旧档 42', { exact: true }).waitFor();
  assert.equal(await siblings.count(), 23);
  assert.ok(await page.locator('.collection-record').evaluate((el) => el.clientWidth >= el.scrollWidth - 1));
});

test('participant, fact and search pages stay independent and reachable even on a narrow phone', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '署名与索引', { hasTouch: true });
  const first = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, first.id, 1);
  await page.route(`**/api/collection/${first.id}/detail`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const { card } = json.data;
    const rows = Array.from({ length: 49 }, (_, i) => i + 1);
    card.archive.owners = rows.map((n) => ({
      uin: n === 1 ? card.memberUin : `other-${n}`,
      name: `当时署名 ${n}`,
      avatarUrl: null,
    }));
    card.coOwnerUins = rows.slice(1).map((n) => `other-${n}`);
    card.archive.records = rows.map((n) => ({ label: '同一个标签', value: n === 49 ? '末条' : '相同的值' }));
    card.archive.nickHistory = rows.map((n) => `旧名 ${n}`);
    card.archive.relatedSpellNames = rows.map((n) => `符卡 ${n}`);
    card.tags = [...rows.map((n) => `长标签 ${n} ${'单'.repeat(42)}`), `长标签 1 ${'单'.repeat(42)}`];
    await route.fulfill({ response, json });
  });
  await page.setViewportSize({ width: 320, height: 640 });
  await enterGame(page);
  await page
    .locator('.app-mobile-nav m3e-nav-item')
    .filter({ hasText: tr('nav.collection') })
    .tap();
  await tile(page, first.id).tap();
  const record = page.locator('.collection-dialog:modal .collection-record');
  const byLabel = (name: string) =>
    record.locator('.archive-list').filter({ has: page.getByRole('navigation', { name, exact: true }) });
  const next = (group: Locator) => group.getByRole('button', { name: tr('common.nextPage') });
  const people = byLabel(tr('touhou.owners'));
  await people.getByText('当时署名 1', { exact: true }).waitFor();
  assert.equal(await record.locator('.archive-list .page-controls').count(), 5);
  assert.equal(await people.locator('li').count(), 24);
  await next(people).tap();
  await people.getByText('当时署名 25', { exact: true }).waitFor();
  const facts = byLabel(tr('touhou.funFacts'));
  await next(facts).tap();
  await next(facts).tap();
  await facts.getByText('末条').waitFor();
  const labels = byLabel(tr('touhou.archiveTags'));
  await labels.locator('li').last().scrollIntoViewIfNeeded();
  const pager = next(labels);
  const bounds = await pager.boundingBox();
  assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= 640);
  await pager.tap();
  const firstVisible = labels.locator('li').first();
  assert.equal(await firstVisible.getAttribute('aria-posinset'), '25');
  assert.equal(await firstVisible.getAttribute('aria-setsize'), '49');
  await pager.focus();
  await page.keyboard.press('Enter');
  await labels.locator('li[aria-posinset="49"]').waitFor();
  assert.equal(await labels.locator('li').count(), 1);
  assert.ok(await record.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await people.getByText('当时署名 25', { exact: true }).waitFor();
  await byLabel(tr('touhou.previousNicknames'))
    .getByRole('button', { name: tr('collection.searchTerm', { term: '旧名 1' }), exact: true })
    .waitFor();
  await byLabel(tr('touhou.relatedSpells'))
    .getByRole('button', { name: tr('collection.searchTerm', { term: '符卡 1' }), exact: true })
    .waitFor();
  await labels.getByRole('button', { name: tr('common.previousPage') }).tap();
  await labels.locator('li[aria-posinset="25"]').waitFor();
});

test('a character shows a historical signature while the ordinary single-person byline stays implicit', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '历史署名');
  const [a, b] = ctx.seed.cards;
  assert.ok(a && b);
  await ctx.mintCopies(userUin, a.id, 1);
  await ctx.mintCopies(userUin, b.id, 1);
  await page.route(`**/api/collection/${b.id}/detail`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.data.card.archive.owners[0].name = '有过的笔名';
    await route.fulfill({ response, json });
  });
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await tile(page, a.id).click();
  const record = page.locator('.collection-dialog:modal .collection-record');
  await record.waitFor();
  assert.equal(await record.getByRole('heading', { name: tr('touhou.owners') }).count(), 0);
  await page.keyboard.press('Escape');
  await tile(page, b.id).click();
  await record.getByText('有过的笔名').waitFor();
  assert.equal(await record.getByRole('heading', { name: tr('touhou.owners') }).count(), 1);
});

test('long print copy stays readable in a narrow archive without repeating a quote or character title', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '完整简介', { hasTouch: true });
  const first = ctx.seed.cards[0]!;
  const second = ctx.seed.cards[1]!;
  const summary = `${'风铃 é 👨‍👩‍👧‍👦'.repeat(80)}【尾声】`;
  const caption = '向山那边的夜车挥手';
  const name = '超出标题可显示长度的卡名'.repeat(14);
  for (const card of [first, second]) {
    await ctx.mintCopies(userUin, card.id, 1);
    await page.route(`**/api/collection/${card.id}/detail`, async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      const data = json.data.card;
      data.subtitle = caption;
      data.summary = summary;
      if (card === second) {
        data.archive.quoteText = summary;
        data.archive.zunTitle = caption;
      } else data.name = name;
      await route.fulfill({ response, json });
    });
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await enterGame(page);
  await page
    .locator('.app-mobile-nav m3e-nav-item')
    .filter({ hasText: tr('nav.collection') })
    .tap();
  await tile(page, first.id).tap();
  const article = page.locator('.collection-record');
  const note = article.locator('.archive-introduction');
  const block = note.locator('.archive-excerpt');
  const actionButton = note.locator('button');
  await actionButton.waitFor();
  assert.equal(await actionButton.innerText(), tr('card.expandSummary'));
  assert.equal(await actionButton.getAttribute('aria-controls'), await block.getAttribute('id'));
  assert.equal(await note.locator('p').textContent(), summary);
  assert.ok(await block.evaluate((el) => el.scrollHeight > el.clientHeight));
  assert.ok((await article.innerText()).includes(name));
  const code = page.locator('.collection-identity-meta > :first-child');
  assert.ok(await code.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await actionButton.tap();
  await page.waitForFunction(() => {
    const node = document.querySelector('.archive-introduction .archive-excerpt');
    return node && node.clientHeight >= node.scrollHeight - 1;
  });
  assert.ok(await article.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await action(page, tr('card.next')).tap();
  await title(page, second.name).waitFor();
  await article.locator('.collection-record-quote button').waitFor();
  assert.equal(await note.count(), 0);
  assert.equal((await article.innerText()).split(caption).length, 2);
  await action(page, tr('card.previous')).tap();
  await actionButton.waitFor();
  assert.equal(await actionButton.getAttribute('aria-expanded'), 'false');
});

test('rapid filters and removing the last favorite keep the reader open and restore a useful focus target', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '只读收藏');
  const card = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, card.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  const favorites = page.locator('#collection-options m3e-filter-chip').filter({ hasText: tr('collection.favorites') });
  await favorites.dblclick();
  assert.equal(await favorites.getAttribute('aria-pressed'), 'false');
  await tile(page, card.id).click();
  await action(page, tr('card.addFavorite')).click();
  await action(page, tr('card.removeFavorite')).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog:modal').waitFor({ state: 'hidden' });
  await favorites.click();
  await page.waitForFunction(() => document.querySelectorAll('.collection-summary').length === 1);
  await tile(page, card.id).click();
  await action(page, tr('card.removeFavorite')).click();
  await page.getByText(tr('collection.startFavorites')).waitFor();
  await title(page, card.name).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog:modal').waitFor({ state: 'hidden' });
  const reset = button(page, tr('collection.resetFilters'));
  assert.ok(await reset.evaluate((control) => control.matches(':focus-within')));
  await page.keyboard.press('Enter');
  await tile(page, card.id).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'collection-search');
  assert.equal(await favorites.getAttribute('aria-pressed'), 'false');
});

test('unfavoriting a middle or last print returns focus to its closest remaining neighbor', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '藏书次序');
  const first = ctx.seed.cards[0]!;
  const middle = ctx.seed.cards[1]!;
  const last = ctx.seed.cards[2]!;
  for (const card of [first, middle, last]) await ctx.mintCopies(userUin, card.id, 1);
  ctx.sqlite.prepare('UPDATE user_cards SET is_favorite = 1 WHERE user_uin = ?').run(userUin);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await page
    .locator('#collection-options m3e-filter-chip')
    .filter({ hasText: tr('collection.favorites') })
    .click();
  await page.waitForFunction(() => document.querySelectorAll('.collection-summary').length === 3);
  for (const [from, to, back] of [
    [middle, last, true],
    [last, first, false],
  ] as const) {
    await tile(page, from.id).click();
    await action(page, tr('card.removeFavorite')).click();
    await action(page, tr('card.addFavorite')).waitFor();
    await title(page, from.name).waitFor();
    if (back) await page.goBack();
    else await page.keyboard.press('Escape');
    await page.locator('dialog:modal').waitFor({ state: 'hidden' });
    await page.waitForFunction((id) => document.activeElement?.id === id, `collection-card-${to.id}`);
    assert.equal(await tile(page, from.id).count(), 0);
  }
});
