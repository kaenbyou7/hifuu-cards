import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assembleCollection, COLLECTION_BASE_HEADER } from '@hifuu/shared';
import { createIsolatedTestContext } from './helpers/harness.js';

test('inventory reuses only the exact active prints from the same reader, publication and unlock history', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { apiJson, sqlite, seed } = ctx;
  const a = await ctx.createPlayer('收集者甲');
  const b = await ctx.createPlayer('收集者乙');
  const album = async (base?: string, cookie = a.cookie) =>
    (
      await apiJson('/api/collection', {
        cookie,
        headers: base ? { [COLLECTION_BASE_HEADER]: base } : undefined,
      })
    ).read('collection');
  const index = async () => (await apiJson('/api/collection/index', { cookie: a.cookie })).read('collectionIndex');
  const [earlier, first, second] = seed.cards.toSorted((x, y) => (x.id < y.id ? -1 : 1));
  assert.ok(earlier && first && second);
  for (const account of [a, b]) await ctx.mintCopies(account.userUin, first.id, 1);
  const guide = await index();
  const full = await album();
  const base = assembleCollection(guide, full);
  assert.ok(base);
  assert.equal((await album(base.printCursor, b.cookie)).retained, undefined);
  assert.deepEqual(await album('unknown'), full);
  assert.deepEqual(await album(`500000.${'0'.repeat(64)}`), full);

  // Same image, different quantity and favourite. The first unlock time
  // is immutable, even after minting another numbered copy.
  await ctx.mintCopies(a.userUin, first.id, 1);
  sqlite.prepare('UPDATE user_cards SET is_favorite=1 WHERE user_uin=?').run(a.userUin);
  const refresh = await album(base.printCursor);
  assert.deepEqual(refresh.cards, []);
  assert.equal(refresh.printCursor, base.printCursor);
  assert.ok(refresh.retained);
  assert.deepEqual(refresh.retained.stock, [{ serial: first.serial, isFavorite: true, quantity: 2 }]);
  assert.equal(assembleCollection(guide, refresh), null);
  assert.equal(assembleCollection(guide, refresh, { ...base, printCursor: 'other' }), null);
  const invalid = structuredClone(refresh);
  invalid.retained!.stock[0]!.serial = second.serial;
  assert.equal(assembleCollection(guide, invalid, base), null);
  const updated = assembleCollection(guide, refresh, base);
  assert.deepEqual(updated, assembleCollection(guide, await album()));
  assert.ok(updated);
  const unchanged = assembleCollection(guide, refresh, updated);
  assert.ok(unchanged);
  for (const [i, item] of updated.cards.entries()) assert.equal(unchanged.cards[i], item);
  const pos = updated.cards.findIndex((item) => item.card.serial === first.serial);
  assert.notEqual(updated.cards[pos], base.cards[pos]);
  assert.equal(base.cards[pos]?.quantity, 1);
  const differentRates = { ...refresh, rates: refresh.rates.map((rate) => (rate === 1 ? 0.5 : 1)) };
  const recalculated = assembleCollection(guide, differentRates, updated);
  assert.ok(recalculated);
  assert.deepEqual(
    recalculated.cards.map((item) => item.ownershipRate),
    differentRates.rates,
  );
  for (const [i, item] of updated.cards.entries()) assert.notEqual(recalculated.cards[i], item);

  const lockedPos = updated.cards.findIndex((item) => !item.owned);
  assert.ok(lockedPos >= 0);
  const entries = guide.entries.with(lockedPos, { ...guide.entries[lockedPos]!, unlockHint: '修订后的提示' });
  const republished = assembleCollection(
    { ...guide, entries, indexRevision: 'a'.repeat(64) },
    { ...full, indexRevision: 'a'.repeat(64), revision: 'b'.repeat(64) },
    updated,
  );
  const hint = republished?.cards[lockedPos];
  assert.ok(hint && !hint.owned);
  assert.equal(hint.unlockHint, '修订后的提示');
  assert.notEqual(hint, updated.cards[lockedPos]);

  // All test unlocks use the same second. A suffix can reuse a prefix.
  // Inserting before it, or restoring different history, must discard it.
  await ctx.mintCopies(a.userUin, second.id, 1);
  const next = await album(updated.printCursor);
  assert.equal(next.retained?.stock.length, 1);
  assert.deepEqual(
    next.cards.map((r) => r.card.id),
    [second.id],
  );
  assert.deepEqual(assembleCollection(guide, next, updated), assembleCollection(guide, await album()));
  // A second reader can share the authorized preview, but must neither
  // receive the new print nor the first reader's copy count and star.
  const other = await album(next.printCursor, b.cookie);
  assert.equal(other.retained, undefined);
  assert.deepEqual(
    other.cards.map(({ card, quantity, isFavorite }) => [card.id, quantity, isFavorite]),
    [[first.id, 1, false]],
  );
  assert.deepEqual(other.cards[0]?.card, full.cards[0]?.card);

  await ctx.mintCopies(a.userUin, earlier.id, 1);
  const reordered = await album(next.printCursor);
  assert.equal(reordered.retained, undefined);
  assert.deepEqual(reordered, await album());
  sqlite.prepare('UPDATE user_cards SET first_obtained_at=8 WHERE user_uin=?').run(a.userUin);
  const restored = await album(reordered.printCursor);
  assert.equal(restored.retained, undefined);
  assert.notEqual(restored.printCursor, reordered.printCursor);

  // The redacted index can still have exactly the same ETag after a
  // private correction. The private print cursor must change independently.
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  first.name = '修订后的名字';
  first.archive.occurredAt = '2025-12-31T16:01:00Z';
  first.archive.commentaries = { ...first.archive.commentaries, omikuji: '抽签', omikujiFortune: '还签吉' };
  const author = seed.members.find(({ uin }) => uin === first.memberUin);
  assert.ok(author);
  author.displayName = '修订的署名';
  await importSeedBundle(seed);
  const revised = await album(restored.printCursor);
  assert.equal(revised.indexRevision, restored.indexRevision);
  assert.notEqual(revised.revision, restored.revision);
  assert.equal(revised.retained, undefined);
  const updatedPrint = revised.cards.find((c) => c.card.id === first.id);
  assert.equal(updatedPrint?.card.name, first.name);
  assert.equal(updatedPrint?.archiveDay, '2026-01-01');
  assert.equal(updatedPrint?.fortune, '还签吉');
  assert.equal(updatedPrint?.ownerNames[0], author.displayName);
  assert.equal(updatedPrint?.ownerNames.length, (first.coOwnerUins?.length ?? 0) + 1);

  assert.equal((await album(undefined, b.cookie)).cards[0]?.card.name, first.name);

  const last = seed.cards.pop()!;
  await ctx.mintCopies(a.userUin, last.id, 1);
  await importSeedBundle(seed);
  const revisedGuide = await index();
  const before = assembleCollection(revisedGuide, await album());
  assert.ok(before);
  const withArchive = await album(before.printCursor);
  assert.equal(withArchive.retained?.stock.length, 3);
  assert.deepEqual(
    withArchive.cards.map((r) => r.card.id),
    [last.id],
  );
  assert.deepEqual(assembleCollection(revisedGuide, withArchive, before), before);
});
