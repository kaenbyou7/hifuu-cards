import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ACTIVE_CARD_SYSTEM, getRarityTier, LEVEL_REFERENCE } from '@hifuu/shared';
import { createIsolatedTestContext } from './helpers/harness.js';

let ctx: Awaited<ReturnType<typeof createIsolatedTestContext>>;
before(async () => {
  ctx = await createIsolatedTestContext();
});
after(() => ctx?.cleanup());

test('a soft guarantee never downgrades the final card and matches all 16 equiprobable draws', async (t) => {
  const { sqlite } = ctx;
  const { getPackOdds, openPackForUser } = await import('../src/services/gacha-service.js');
  const { userUin } = await ctx.createPlayer('Odds');
  sqlite
    .prepare('UPDATE users SET level = ?, pity_soft = ? WHERE uin = ?')
    .run(LEVEL_REFERENCE, ACTIVE_CARD_SYSTEM.pity.softThreshold - 1, userUin);
  sqlite.exec(`UPDATE pack_definitions SET weights_json='{"E":2,"N":0,"H":1,"L":1}', cards_per_pack=2 WHERE id='base'`);
  const preview = getPackOdds(userUin, 'base');
  assert.equal(preview.pityGuaranteedRarity, 'H');
  const odds = preview.odds.map(({ probability }) => probability);
  const totals = [0, 0, 0, 0];
  const draws = [0.125, 0.375, 0.625, 0.875];
  let rolls: number[] = [];
  t.mock.method(Math, 'random', () => rolls.shift() ?? 0 /* same-tier discovery replacements */);
  for (const first of draws) {
    for (const second of draws) {
      sqlite.exec('SAVEPOINT sample');
      try {
        rolls = [first, 0, second, 0];
        const { cards, user } = openPackForUser(userUin, 'base', undefined, {
          intent: 'submit',
          requestId: crypto.randomUUID(),
          expectedUserUin: userUin,
        });
        assert.equal(rolls.length, 0);
        for (const { card } of cards) {
          const tier = getRarityTier(card.rarity);
          totals[tier] = (totals[tier] ?? 0) + 1;
        }
        assert.equal(user.pityHard, cards.some(({ card }) => card.rarity === 'L') ? 0 : 1);
        if (second === 0.875) assert.equal(cards.at(-1)?.card.rarity, 'L');
        assert.equal(user.pitySoft, 0);
      } finally {
        sqlite.exec('ROLLBACK TO sample; RELEASE sample');
      }
    }
  }
  assert.deepEqual(totals, [12, 0, 12, 8]);
  assert.deepEqual(
    odds,
    totals.map((count) => count / 32),
  );
});

test('one-card hard pity returns a valid 100 percent through the player API', async () => {
  const { userUin, cookie } = await ctx.createPlayer('Single');
  ctx.sqlite
    .prepare('UPDATE users SET pity_hard=? WHERE uin=?')
    .run(ACTIVE_CARD_SYSTEM.pity.hardThreshold - 1, userUin);
  ctx.sqlite.exec(
    `UPDATE pack_definitions SET weights_json='{"E":1,"N":1,"H":4,"L":1}', cards_per_pack=1 WHERE id='base'`,
  );
  const { odds } = (await ctx.apiJson('/api/gacha/odds?packId=base', { cookie })).read('odds');
  assert.deepEqual(
    odds.map(({ probability }) => probability),
    [0, 0, 0, 1],
  );
  const { cards } = (
    await ctx.submit('/api/gacha/open', { cookie, json: { intent: 'submit', packId: 'base', count: 1 } })
  ).read('openPack');
  assert.deepEqual(
    cards.map(({ card }) => card.rarity),
    ['L'],
  );
});

test('pity preview follows the eligible tiers when both counters are due', async () => {
  const { getPackOdds } = await import('../src/services/gacha-service.js');
  const { userUin } = await ctx.createPlayer('Preview');
  const { softThreshold, hardThreshold } = ACTIVE_CARD_SYSTEM.pity;
  const preview = () => getPackOdds(userUin, 'base').pityGuaranteedRarity;
  assert.equal(preview(), null);
  ctx.sqlite
    .prepare('UPDATE users SET pity_soft = ?, pity_hard = ? WHERE uin = ?')
    .run(softThreshold - 1, hardThreshold - 1, userUin);
  const weights = ctx.sqlite.prepare("UPDATE pack_definitions SET weights_json = ? WHERE id = 'base'");
  weights.run('{"E":1,"N":0,"H":1,"L":1}');
  assert.equal(preview(), 'L');
  weights.run('{"E":1,"N":0,"H":1,"L":0}');
  assert.equal(preview(), 'H');
  weights.run('{"E":1,"N":0,"H":0,"L":0}');
  assert.equal(preview(), null);
});
