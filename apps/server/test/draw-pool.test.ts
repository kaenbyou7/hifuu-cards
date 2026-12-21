import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIsolatedTestContext } from './helpers/harness.js';

test('pool snapshots rotate only on commit and normalized keyword matches are literal', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const { getAvailablePacks } = await import('../src/services/gacha-service.js');
  const { loadCandidateCards } = await import('../src/db/pack-catalog.js');
  const { userUin, cookie } = await ctx.createPlayer('Snapshot');
  const seed = structuredClone(ctx.seed);
  const [a, b] = [seed.cards[0]!, seed.cards[1]!];
  const pack = seed.packs.find((entry) => entry.id === 'base')!;
  pack.filter = { tags: ['one-at-a-time'], keywordSearch: true };
  a.tags.push('one-at-a-time');
  seed.members.find((m) => m.uin === a.memberUin)!.displayName = '海岸观测队';
  a.summary = 'Étoile 100% 標記';
  seed.keywords.push({ keyword: 'SŌRA_星', cardId: a.id });
  await importSeedBundle(seed);
  const dto = getAvailablePacks(userUin).find((p) => p.id === pack.id)!;
  for (const q of ['  ÉTOILE ', 'Ｅ\u0301toile', '100%', 'sōra_', 'ＳＯ\u0304ＲＡ＿星', '_星', '標記', '海岸观测']) {
    assert.deepEqual(
      loadCandidateCards(dto, q)
        .flat()
        .map((c) => c.id),
      [a.id],
    );
  }
  for (const q of ['s_ra', '100_', '%星', 'É%']) {
    assert.deepEqual(loadCandidateCards(dto, q).flat(), []);
  }
  const draw = async (expected: string) => {
    const res = await ctx.submit('/api/gacha/open', { cookie, json: { intent: 'submit', packId: pack.id } });
    assert.equal(res.status, 200);
    const { cards } = res.read('openPack');
    assert.deepEqual(new Set(cards.map((c) => c.card.id)), new Set([expected]));
  };
  await draw(a.id);
  a.tags.pop();
  b.tags.push('one-at-a-time');
  await importSeedBundle(seed, { check: true });
  await draw(a.id);
  await importSeedBundle(seed);
  await draw(b.id);

  // A pack can combine a wish, a tag constraint and bond weighting. Verify
  // the actual pools, including a miss and an out-of-scope keyword match.
  pack.filter.bondWeighted = true;
  const peer = seed.cards.find((card) => card.id !== a.id && card.rarity === a.rarity)!;
  for (const card of [a, peer]) card.tags.push('one-at-a-time');
  const excluded = seed.cards.find((card) => !card.tags.includes('one-at-a-time'))!;
  seed.keywords.push({ keyword: '標記', cardId: excluded.id });
  await importSeedBundle(seed);
  const { loadPackCandidates } = await import('../src/services/draw-pool.js');
  const { loadActivePackRows, mapPackRowToDTO } = await import('../src/db/pack-catalog.js');
  ctx.sqlite.transaction(() => {
    const row = loadActivePackRows().find((entry) => entry.id === pack.id)!;
    const matching = (keyword?: string) => loadPackCandidates(row, mapPackRowToDTO(row), keyword);
    const normal = matching();
    assert.deepEqual(new Set(normal.flatMap((tier) => tier.ids)), new Set([a.id, b.id, peer.id]));
    const wished = matching('標記');
    assert.deepEqual(new Set(wished.flatMap((tier) => tier.ids)), new Set([a.id, b.id]));
    const missed = matching('无此关键词');
    assert.deepEqual(
      missed.map(({ ids }) => ids),
      normal.map(({ ids }) => ids),
    );
    assert.ok(missed.every((pool) => pool.keywordMatched === false));
    assert.ok(normal.every((pool) => pool.keywordMatched === undefined));
    assert.equal(matching(), normal);
    const heavy = wished.find((tier) => tier.ids.includes(a.id))!;
    assert.equal(heavy.keywordMatched, true);
    assert.equal(heavy.cumulative.length, 1);
    assert.ok(heavy.cumulative[0]! >= 6);
  })();
});
