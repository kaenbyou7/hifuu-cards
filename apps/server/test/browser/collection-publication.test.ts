import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTranslator } from '../../../web/src/i18n/index.js';
import { zhCN } from '../../../web/src/i18n/locales/zh-CN.js';
import { enterGame, isAlbumRequest, nav, setupPlayer } from './fixture.js';

const tr = createTranslator('zh-CN', zhCN);

test('an import between the two collection reads cannot attach rates to an old index', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '更新图鉴');
  const first = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, first.id, 1);
  let visits = 0;
  await page.route('**/api/collection/index', async (route) => {
    visits++;
    if (visits !== 1) return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    json.data.indexRevision = 'a'.repeat(64);
    json.data.entries.length = 0;
    return route.fulfill({ response, json });
  });
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await page.locator(`#collection-card-${first.id}`).waitFor();
  assert.equal(visits, 2);
});

test('search replaces an old album before applying matches to a reused serial', async (t) => {
  const { page, ctx } = await setupPlayer(t, '搜索时换版');
  const target = ctx.seed.cards[0]!;
  assert.ok(target.unlockHint);
  let reads = 0;
  for (const path of [isAlbumRequest, '**/api/collection/index']) {
    await page.route(path, async (route) => {
      if (reads >= 2) return route.continue();
      reads++;
      const response = await route.fetch();
      const json = await response.json();
      json.data.indexRevision = 'a'.repeat(64);
      if (json.data.entries) json.data.entries[0].unlockHint = '上一期的提示';
      else json.data.revision = 'b'.repeat(64);
      await route.fulfill({ response, json });
    });
  }
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  await page.getByText('上一期的提示').waitFor();
  let searches = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/collection/search') searches++;
  });
  await page.locator('#collection-search').fill('#001');
  await page.getByText(target.unlockHint).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.collection-summary').length === 1);
  await page.locator('.collection-chunk-stack[aria-busy=false]').waitFor();
  assert.equal(await page.getByText('上一期的提示').count(), 0);
  assert.equal(searches, 1);
});

test('a private text edit refreshes an owned print, search and cached detail without downloading the same index', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '校对藏书');
  const { importSeedBundle } = await import('../../src/db/import-bundle.js');
  const updated = structuredClone(ctx.seed);
  const card = updated.cards[0]!;
  await ctx.mintCopies(userUin, card.id, 1);
  const requests: string[] = [];
  page.on('request', (request) => requests.push(new URL(request.url()).pathname));
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  const tile = page.locator(`#collection-card-${card.id}`);
  const dialog = page.locator('.collection-dialog:modal');
  await tile.click();
  await dialog.locator('.collection-record').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  card.name = '校订后的星空';
  const ability = '重新数一遍窗边的晚星';
  card.archive = { ...card.archive, ability };
  try {
    await importSeedBundle(updated);
    const search = page.waitForResponse('**/api/collection/search');
    await page.locator('#collection-search').fill(card.name);
    assert.equal((await search).status(), 200);
    await page.waitForFunction(() => document.querySelectorAll('.collection-summary').length === 1);
    await page.locator('.collection-chunk-stack[aria-busy=false]').waitFor();
    assert.ok((await tile.textContent())?.includes(card.name));
    await tile.click();
    await dialog.locator('.collection-record').waitFor();
    assert.ok((await dialog.innerText()).includes(ability));
    assert.equal(requests.filter((name) => name.endsWith('/index')).length, 1);
    assert.equal(requests.filter((name) => name.endsWith('/search')).length, 1);
  } finally {
    await importSeedBundle(ctx.seed);
  }
});

test('a newly fetched archive brings an open reader and the underlying album to the same publication', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '翻读新刊');
  const { importSeedBundle } = await import('../../src/db/import-bundle.js');
  const updated = structuredClone(ctx.seed);
  const card = updated.cards[0]!;
  await ctx.mintCopies(userUin, card.id, 1);
  await enterGame(page);
  await nav(page, tr('nav.collection')).click();
  const tile = page.locator(`#collection-card-${card.id}`);
  const dialog = page.locator('.collection-dialog:modal');
  await tile.getByText(card.name).waitFor();
  const name = '校订后的月色';
  const ability = '停在半空的钟声';
  card.name = name;
  card.archive = { ...card.archive, ability };
  let reads = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/detail')) reads++;
  });
  try {
    await importSeedBundle(updated);
    await tile.click();
    await dialog.getByText(ability).waitFor();
    await dialog.locator('h2').filter({ hasText: name }).waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await tile.getByText(name).waitFor();
    assert.equal(reads, 1);
  } finally {
    await importSeedBundle(ctx.seed);
  }
});

test('archive links search a numeric-looking nickname as text and keep a numeric tag separate from a serial', async (t) => {
  const { page, ctx, userUin } = await setupPlayer(t, '昵称与编号');
  const { importSeedBundle } = await import('../../src/db/import-bundle.js');
  const seed = structuredClone(ctx.seed);
  const card = seed.cards[0]!;
  card.archive.nickHistory = ['＃００８'];
  card.tags.push('０\u200b０８');
  try {
    await importSeedBundle(seed);
    await ctx.mintCopies(userUin, card.id, 1);
    await enterGame(page);
    await nav(page, tr('nav.collection')).click();
    const tile = page.locator(`#collection-card-${card.id}`);
    const dialog = page.locator('.collection-dialog:modal');
    for (const [label, query] of [
      ['＃００８', '"＃００８"'],
      [tr('typography.hashtag', { tag: '００８' }), '#"００８"'],
    ] as const) {
      await tile.click();
      const read = page.waitForResponse('**/api/collection/search');
      const name = tr('collection.searchTerm', { term: label });
      await dialog.getByRole('button', { name, exact: true }).click();
      assert.equal((await read).status(), 200);
      await dialog.waitFor({ state: 'hidden' });
      await page.locator('.collection-chunk-stack[aria-busy=false]').waitFor();
      assert.equal(await page.locator('#collection-search').inputValue(), query);
      await tile.waitFor();
      assert.equal(await page.locator('.collection-summary').count(), 1);
    }
  } finally {
    await importSeedBundle(ctx.seed);
  }
});
