import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIsolatedTestContext } from './helpers/harness.js';

test('incremental public statistics match a fresh snapshot through escrow, transfers, salvage, edits and rollback', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { sqlite, seed } = ctx;
  const { leaderboard, withOwnershipRates } = await import('../src/services/public-stats.js');
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const { createMintBatchTx } = await import('../src/services/card-inventory.js');
  const a = await ctx.createPlayer('甲方读者');
  const b = await ctx.createPlayer('乙方读者');
  const first = seed.cards[0]!;
  const high = seed.cards.find((c) => c.rarity === 'L')!;
  const observe = () => ({
    rates: withOwnershipRates(({ rates, rateFor, revision }) => ({
      all: rates,
      revision,
      high: rateFor(high.id),
      first: rateFor(first.id),
    })),
    boards: [leaderboard('score'), leaderboard('luck'), leaderboard('collection')],
  });
  const compare = () => {
    const cached = observe();
    // Reads inside a caller's transaction always compute from the tables themselves.
    assert.deepEqual(cached, sqlite.transaction(observe)());
    return cached;
  };
  const empty = compare();
  const [instanceCode] = await ctx.mintCopies(a.userUin, high.id, 4);
  await ctx.mintCopies(a.userUin, first.id, 1);
  const minted = compare();
  assert.equal(empty.rates.all.some(Boolean), false);
  assert.equal(minted.rates.high, 0.5);
  const pack = async () => {
    const response = await ctx.submit('/api/gifts/pack', {
      cookie: a.cookie,
      json: { intent: 'submit', cardId: high.id, instanceCode },
    });
    assert.equal(response.status, 201);
    compare();
    return response.read('packGift').code;
  };
  const beforePack = withOwnershipRates((entry) => entry);
  const code = await pack();
  assert.equal(
    withOwnershipRates((entry) => entry),
    beforePack,
  );
  const canceled = await ctx.submit('/api/gifts/cancel', { cookie: a.cookie, json: { code } });
  assert.equal(canceled.status, 200);
  assert.deepEqual(compare(), minted);
  const received = await ctx.submit('/api/gifts/redeem', { cookie: b.cookie, json: { code: await pack() } });
  assert.equal(received.status, 200);
  assert.equal(compare().rates.high, 1);
  const salvaged = await ctx.submit('/api/market/salvage', {
    cookie: a.cookie,
    json: await ctx.salvageInput(a.cookie, ['L']),
  });
  assert.equal(salvaged.status, 200);
  const after = compare();
  assert.throws(
    sqlite.transaction(() => {
      const mint = createMintBatchTx(b.userUin);
      mint(first.id, 1);
      assert.equal(observe().rates.first, 1);
      throw new Error('discard write');
    }),
    /discard write/,
  );
  assert.deepEqual(compare(), after);
  const third = await ctx.createPlayer('丙方读者');
  assert.equal(compare().rates.high, 2 / 3);
  await ctx.mintCopies(third.userUin, high.id, 1);
  assert.equal(compare().rates.high, 1);
  sqlite.prepare('DELETE FROM users WHERE uin=?').run(third.userUin);
  const fourth = await ctx.createPlayer('丁方读者');
  assert.equal(compare().rates.high, 2 / 3);
  assert.notEqual(fourth.userUin, third.userUin);
  first.score += 512;
  await importSeedBundle(seed, { check: true });
  const beforeImport = compare();
  await importSeedBundle(seed);
  const updated = compare();
  assert.notDeepEqual(updated.boards, beforeImport.boards);
  assert.deepEqual(minted.rates.high, 0.5);
});
