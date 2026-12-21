import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { MAX_CARDS_PER_PACK, MAX_PACKS_PER_OPEN } from '@hifuu/shared';
import { buildSyntheticSeedBundle, createIsolatedTestContext, writeSyntheticMedia } from './helpers/harness.js';

test('one-card pool counts every roll, excludes escrow and retires more copies than the SQL parameter limit', async (t) => {
  const seed = buildSyntheticSeedBundle();
  const card = seed.cards.find((item) => item.kind === 'character' && item.rarity === 'E')!;
  const base = seed.packs.find((pack) => pack.isFreeBase)!;
  seed.packs = [{ ...base, cardsPerPack: MAX_CARDS_PER_PACK, weights: { E: 1, N: 0, H: 0, L: 0 } }];
  seed.cards = [card];
  seed.bonds = [];
  seed.keywords = [];
  seed.achievements = [];
  const ctx = await createIsolatedTestContext({
    catalog: { seed, writeMedia: (dir) => writeSyntheticMedia(dir, seed) },
  });
  t.after(ctx.cleanup);
  const { sqlite } = ctx;
  const { cookie, userUin } = await ctx.createPlayer('单种卡池');
  sqlite
    .prepare('UPDATE user_packs SET quantity=? WHERE user_uin=? AND pack_id=?')
    .run(MAX_PACKS_PER_OPEN + 1, userUin, base.id);
  const copies = 33_000;
  const [first, held] = await ctx.mintCopies(userUin, card.id, copies);
  const packed = await ctx.submit('/api/gifts/pack', {
    cookie,
    json: { intent: 'submit', cardId: card.id, instanceCode: held },
  });
  const gift = packed.read('packGift');
  const open = async (count: number, requestId: string) => {
    const response = await ctx.submit('/api/gacha/open', {
      cookie,
      json: { intent: 'submit', requestId, packId: base.id, count },
    });
    return response.read('openPack');
  };
  const id = randomUUID();
  const result = await open(MAX_PACKS_PER_OPEN, id);
  assert.equal(result.cards.length, MAX_PACKS_PER_OPEN * MAX_CARDS_PER_PACK);
  for (const [index, item] of result.cards.entries()) {
    assert.equal(item.card.id, card.id);
    assert.equal(item.quantityAfter, copies + index);
    assert.equal(item.isNew, false);
  }
  const salvage = await ctx.submit('/api/market/salvage', { cookie, json: await ctx.salvageInput(cookie, ['E']) });
  assert.equal(salvage.read('salvageDuplicates').salvagedCards, copies + result.cards.length - 2);
  const available = sqlite.prepare('SELECT code FROM available_card_instances WHERE owner_uin=?').pluck();
  assert.deepEqual(available.all(userUin), [first]);
  const cancel = await ctx.submit('/api/gifts/cancel', { cookie, json: { code: gift.code } });
  assert.equal(cancel.read('cancelGift').quantityAfter, 2);
  assert.deepEqual(available.all(userUin), [first, held]);
  assert.deepEqual(await open(MAX_PACKS_PER_OPEN, id), result);
  const next = await open(1, randomUUID());
  assert.equal(next.cards[0]?.quantityAfter, 3);
  assert.equal(available.all(userUin).length, 2 + MAX_CARDS_PER_PACK);
  assert.deepEqual(sqlite.pragma('foreign_key_check'), []);
});
