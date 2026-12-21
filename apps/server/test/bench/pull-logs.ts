import assert from 'node:assert/strict';
import { createIsolatedTestContext } from '../helpers/harness.js';

const median = (values: number[]) => values.toSorted((a, b) => a - b)[3]!.toFixed(2);

// Diagnostic only. Compare both plans on the same fixture. Roll back each
// sample, including the temporary DROP INDEX, so the next run starts identically.
const ctx = await createIsolatedTestContext();
const { seed, sqlite } = ctx;
const originalRandom = Math.random;
const originalNow = Date.now;
try {
  const { importSeedBundle } = await import('../../src/db/import-bundle.js');
  const { openPackForUser } = await import('../../src/services/gacha-service.js');
  const now = Date.now();
  Date.now = () => now;
  while (seed.members.length < 120) {
    const uin = `player-${seed.members.length}`;
    seed.members.push({ ...seed.members[0]!, uin, displayName: uin });
  }
  while (seed.cards.length < 1200) {
    const n = seed.cards.length;
    const uin = seed.members[n % seed.members.length]!.uin;
    seed.cards.push({
      ...seed.cards[6 + (n % 8)]!,
      id: `card-${n}`,
      serial: n + 1,
      memberUin: uin,
      coOwnerUins: [],
    });
  }
  await importSeedBundle(seed);
  const { userUin } = await ctx.createPlayer('Benchmark');
  const other = await ctx.createPlayer('Other');
  sqlite.prepare("UPDATE user_packs SET quantity=20 WHERE user_uin=? AND pack_id='base'").run(userUin);

  function sample(indexed: boolean, count: number) {
    sqlite.exec('SAVEPOINT sample');
    try {
      if (!indexed) sqlite.exec('DROP INDEX idx_pull_logs_user');
      const plan = sqlite.prepare('EXPLAIN QUERY PLAN SELECT count(*) FROM pull_logs WHERE user_uin = ?').get(userUin);
      assert.match(JSON.stringify(plan), indexed ? /COVERING INDEX idx_pull_logs_user/ : /SCAN pull_logs/);
      let state = 42;
      Math.random = () => {
        state = (state * 16807) % 2147483647;
        return state / 2147483647;
      };
      const started = performance.now();
      const result = openPackForUser(
        userUin,
        'base',
        undefined,
        { intent: 'submit', requestId: crypto.randomUUID(), expectedUserUin: userUin },
        count,
      );
      const ms = performance.now() - started;
      const { cards, user, unlockedAchievements } = result;
      assert.equal(cards.length, count * 5);
      return {
        ms,
        result: { user, unlockedAchievements, cards: cards.map((c) => [c.card.id, c.quantityAfter, c.xpGained]) },
      };
    } finally {
      sqlite.exec('ROLLBACK TO sample; RELEASE sample');
    }
  }

  for (const otherPulls of [0, 100_000]) {
    if (otherPulls) {
      sqlite
        .prepare(`
        WITH RECURSIVE nums(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM nums WHERE i < ?)
        INSERT INTO pull_logs (user_uin, pack_id, card_id, rarity, created_at)
        SELECT ?, 'base', ?, ?, i FROM nums
      `)
        .run(otherPulls, other.userUin, seed.cards[4]!.id, seed.cards[4]!.rarity);
    }
    for (const count of [1, 20]) {
      const scan: number[] = [];
      const indexed: number[] = [];
      for (let i = 0; i < 9; i++) {
        const first = sample(i % 2 === 0, count);
        const second = sample(i % 2 !== 0, count);
        assert.deepEqual(first.result, second.result);
        if (i < 2) continue;
        indexed.push(i % 2 === 0 ? first.ms : second.ms);
        scan.push(i % 2 === 0 ? second.ms : first.ms);
      }
      console.log({ otherPulls, count, scanMs: median(scan), indexedMs: median(indexed) });
    }
  }
} finally {
  Math.random = originalRandom;
  Date.now = originalNow;
  await ctx.cleanup();
}
