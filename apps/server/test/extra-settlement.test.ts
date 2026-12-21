import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSyntheticSeedBundle, createIsolatedTestContext, writeSyntheticMedia } from './helpers/harness.js';
import { extraSeed } from './helpers/extras.js';
import { snapshotRows } from './helpers/snapshot.js';

test('a reply settles atomically and leaves a completed ordinary album and the roll unchanged', async (t) => {
  const seed = extraSeed(buildSyntheticSeedBundle());
  // A normal card can share a name with a reply. It is still a valid keyword match.
  seed.cards[0]!.name = '来客1';
  const ctx = await createIsolatedTestContext({
    catalog: { seed, writeMedia: (dir) => writeSyntheticMedia(dir, seed) },
  });
  t.after(ctx.cleanup);
  const { sqlite } = ctx;
  const { createMintBatchTx } = await import('../src/services/card-inventory.js');
  const { openPackForUser } = await import('../src/services/gacha-service.js');
  const { readReceipt } = await import('../src/services/player-mutation.js');
  const { getAchievementsProgressForUser } = await import('../src/services/achievements.js');
  const { leaderboard } = await import('../src/services/public-stats.js');
  const { getSalvagePreviewForUser } = await import('../src/services/salvage.js');
  const { readCollection } = await import('../src/services/collection-inventory.js');
  const { userUin, cookie } = await ctx.createPlayer('Recipient');
  const control = (await ctx.createPlayer('Control')).userUin;
  sqlite
    .transaction(() => {
      for (const owner of [userUin, control]) {
        const mint = createMintBatchTx(owner);
        for (const card of seed.cards) if (!card.extra) mint(card.id, 1);
      }
    })
    .immediate();
  t.mock.method(Math, 'random', () => 0);
  const requestId = crypto.randomUUID();
  const draw = (user: string, keyword: string, id = requestId) =>
    openPackForUser(user, 'wish', keyword, { requestId: id, expectedUserUin: user, intent: 'submit' }, 2);
  const before = snapshotRows(sqlite);
  sqlite.exec(`CREATE TEMP TRIGGER reject_receipt BEFORE INSERT ON mutation_results
    BEGIN SELECT RAISE(ABORT, 'TEST_ROLLBACK'); END;`);
  assert.throws(() => draw(userUin, '@来客1'), /TEST_ROLLBACK/);
  sqlite.exec('DROP TRIGGER reject_receipt');
  assert.deepEqual(snapshotRows(sqlite), before);
  const ordinary = draw(control, '来客1');
  const withReply = draw(userUin, '@来客1');
  assert.equal(ordinary.extras, undefined);
  const reply = withReply.extras![0]!;
  assert.equal(reply.card.extraNumber, 1);
  const rolls = (result: typeof ordinary) =>
    result.cards.map(({ card, xpGained, keywordMatched }) => [card.id, xpGained, keywordMatched]);
  assert.deepEqual(rolls(withReply), rolls(ordinary));
  assert.ok(ordinary.cards.some((item) => item.keywordMatched && item.card.name === '来客1'));
  assert.equal(withReply.user.uniqueCards, 126);
  assert.equal(withReply.user.uniqueMembers, 5);
  assert.equal(withReply.user.uniqueCards, withReply.user.totalCards);
  assert.equal(withReply.user.uniqueMembers, withReply.user.totalMembers);
  for (const key of ['level', 'xpCells', 'pitySoft', 'pityHard', 'chests', 'shards', 'packs'] as const)
    assert.deepEqual(withReply.user[key], ordinary.user[key]);
  assert.deepEqual(getAchievementsProgressForUser(userUin), getAchievementsProgressForUser(control));
  const scores = leaderboard('score').map(({ totalScore, uniqueCards, highRarityCounts, luckIndex }) => ({
    totalScore,
    uniqueCards,
    highRarityCounts,
    luckIndex,
  }));
  assert.equal(scores.length, 2);
  assert.deepEqual(scores[0], scores[1]);
  assert.ok(!JSON.stringify(getSalvagePreviewForUser(userUin)).includes(reply.instanceCode));
  for (const favorite of [true, false]) {
    const updated = await ctx.apiJson(`/api/collection/${reply.card.id}/favorite`, {
      method: 'PATCH',
      cookie,
      json: { favorite, expectedUserUin: userUin },
    });
    assert.equal(updated.status, 200);
    assert.equal(readCollection(userUin).cards.find(({ card }) => card.id === reply.card.id)?.isFavorite, favorite);
  }
  sqlite.prepare('UPDATE mutation_results SET created_at=1 WHERE request_id=?').run(requestId);
  assert.deepEqual(readReceipt(userUin, 'open-pack', requestId), { status: 'unknown' });
  assert.equal(draw(userUin, '@来客1', crypto.randomUUID()).extras, undefined);
});
