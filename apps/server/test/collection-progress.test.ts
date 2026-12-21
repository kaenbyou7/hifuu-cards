import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIsolatedTestContext } from './helpers/harness.js';

test('progress counts distinct members and follows the active publication through retirement and return', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { seed } = ctx;
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const { cookie, userUin } = await ctx.createPlayer('收集进度');
  const progress = async () => {
    const { user } = (await ctx.apiJson('/api/auth/me', { cookie })).read('player');
    return [user.uniqueCards, user.totalCards, user.uniqueMembers, user.totalMembers];
  };
  const count = seed.cards.length;
  const people = new Set(seed.cards.filter((c) => c.isMemberCard).map((c) => c.memberUin)).size;
  const first = seed.cards[0]!;
  const extra = { ...first, id: 'second-edition', serial: 998 };
  const added = { ...seed, cards: [...seed.cards, extra] };
  assert.deepEqual(await progress(), [0, count, 0, people]);
  await importSeedBundle(added, { check: true });
  assert.deepEqual(await progress(), [0, count, 0, people]);
  await importSeedBundle(added);
  await ctx.mintCopies(userUin, extra.id, 2);
  await ctx.mintCopies(userUin, first.id, 1);
  assert.deepEqual(await progress(), [2, count + 1, 1, people]);
  await importSeedBundle(seed);
  assert.deepEqual(await progress(), [1, count, 1, people]);
  // Membership changes neither the card's kind nor the public hints.
  await importSeedBundle({ ...seed, cards: seed.cards.map((c) => (c === first ? { ...c, isMemberCard: false } : c)) });
  assert.deepEqual(await progress(), [1, count, 0, people - 1]);
  await importSeedBundle(added);
  assert.deepEqual(await progress(), [2, count + 1, 1, people]);
});
