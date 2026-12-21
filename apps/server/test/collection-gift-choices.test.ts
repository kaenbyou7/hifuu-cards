import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assembleCollection,
  COLLECTION_BASE_HEADER,
  cooperativeCollectionReads,
  GiftEligibilityReadSchema,
  responses,
} from '@hifuu/shared';
import { createIsolatedTestContext } from './helpers/harness.js';

test('inventory and gift choices agree after retirement, republication and escrow', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { cookie, userUin } = await ctx.createPlayer('独立预读');
  const { seed } = ctx;
  const first = seed.cards[0]!;
  const retired = { ...first, id: 'retired', serial: 901 };
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const { loadPrintsByIds } = await import('../src/services/catalog-service.js');
  const printed = ctx.sqlite.transaction((id: string) => loadPrintsByIds([id]).get(id));
  await importSeedBundle({ ...seed, cards: [...seed.cards, retired] });
  assert.equal(printed(retired.id)?.active, true);
  await ctx.mintCopies(userUin, retired.id, 3);
  const [sealed] = await ctx.mintCopies(userUin, first.id, 3);
  await ctx.mintCopies(userUin, seed.cards[1]!.id, 1);
  await importSeedBundle(seed);
  assert.equal(printed(retired.id)?.active, false);
  const original = printed(first.id);
  assert.ok(original?.avatarUrl);
  const get = (path: string) => ctx.apiJson(`/api/${path}`, { cookie });
  const index = (await get('collection/index')).read('collectionIndex');
  const inventory = (await get('collection')).read('collection');
  assert.ok(sealed && !JSON.stringify(inventory).includes(sealed));
  const album = assembleCollection(index, inventory);
  assert.ok(album);
  const live = (await get('gifts/eligible')).read('giftEligibleCards');
  const checkChoices = (collection: typeof album, list: typeof live) => {
    assert.deepEqual(
      list.cards.map(({ card, codes }) => ({ ...card, quantity: codes.length })),
      collection.cards.flatMap(({ card, quantity }) =>
        'id' in card && quantity > 1
          ? [{ id: card.id, name: card.name, serial: card.serial, rarity: card.rarity, quantity }]
          : [],
      ),
    );
  };
  checkChoices(album, live);
  const incremental = async () =>
    (
      await ctx.apiJson('/api/collection', {
        cookie,
        headers: { [COLLECTION_BASE_HEADER]: inventory.printCursor },
      })
    ).read('collection');
  const warm = await incremental();
  assert.equal(warm.retained?.stock.length, 2);
  assert.deepEqual(
    warm.cards.map(({ card }) => card.id),
    [retired.id],
  );
  assert.deepEqual((await get('gifts/eligible')).read('giftEligibleCards'), live);

  // Evict the shared previews by reading a different publication. A valid
  // cursor must work just as well when the active preview cache is cold.
  await importSeedBundle({
    ...seed,
    cards: [{ ...first, name: '一次临时换版' }, ...seed.cards.slice(1)],
    members: seed.members.map((m) =>
      m.uin === first.memberUin ? { ...m, isBot: !m.isBot, avatarPath: undefined } : m,
    ),
  });
  const alternate = (await get('collection')).read('collection');
  assert.notEqual(alternate.revision, inventory.revision);
  const reprint = printed(first.id);
  assert.ok(reprint);
  assert.equal(reprint.name, '一次临时换版');
  assert.equal(reprint.avatarUrl, null);
  assert.equal(reprint.isBot, !original.isBot);
  const fromAlbum = alternate.cards.find(({ card }) => card.id === first.id)?.card;
  assert.equal(fromAlbum?.name, reprint.name);
  assert.equal(fromAlbum?.avatarUrl, null);
  await importSeedBundle(seed);
  assert.deepEqual(await incremental(), warm);
  assert.deepEqual(printed(first.id), original);

  const held = await ctx.submit('/api/gifts/pack', {
    cookie,
    json: { intent: 'submit', cardId: first.id, instanceCode: sealed },
  });
  assert.equal(held.status, 201);
  const changed = await incremental();
  const updated = assembleCollection(index, changed, album);
  assert.ok(updated);
  const available = (await get('gifts/eligible')).read('giftEligibleCards');
  assert.notEqual(available.revision, live.revision);
  const current = available.cards.find(({ card }) => card.id === first.id);
  assert.equal(current?.codes.length, 2);
  assert.ok(sealed && !current?.codes.includes(sealed));
  checkChoices(updated, available);
  const empty = await ctx.createPlayer('空白收藏');
  const other = (
    await ctx.apiJson('/api/collection', {
      cookie: empty.cookie,
      headers: { [COLLECTION_BASE_HEADER]: inventory.printCursor },
    })
  ).read('collection');
  const none = (await ctx.apiJson('/api/gifts/eligible', { cookie: empty.cookie })).read('giftEligibleCards');
  assert.deepEqual(none.cards, []);
  assert.deepEqual(other.cards, []);
  assert.equal(other.retained, undefined);
  const reader = cooperativeCollectionReads(async () => {});
  assert.deepEqual(await reader.collection.parseAsync(inventory), inventory);
  assert.deepEqual(await reader.collectionIndex.parseAsync(index), index);
  assert.deepEqual(await reader.giftEligibleCards.parseAsync(live), live);
  const retained = { retained: live.revision };
  assert.deepEqual(await reader.giftEligibleCards.parseAsync(retained), GiftEligibilityReadSchema.parse(retained));
  for (const invalid of [
    { ...inventory, codes: [] },
    { ...inventory, retained: { from: inventory.printCursor, stock: [] } },
    { ...inventory, retained: { from: inventory.printCursor, stock: [{ serial: 1, quantity: 0, isFavorite: true }] } },
    { ...inventory, cards: undefined },
    { ...inventory, rates: [-1] },
    { ...inventory, legacy: true },
  ]) {
    assert.equal(responses.collection.safeParse(invalid).success, false);
    assert.equal((await reader.collection.safeParseAsync(invalid)).success, false);
  }
  const invalidGift = { ...live, cards: [{ ...live.cards[0], codes: ['same', 'same'] }] };
  assert.equal(responses.giftEligibleCards.safeParse(invalidGift).success, false);
  assert.equal((await reader.giftEligibleCards.safeParseAsync(invalidGift)).success, false);
});
