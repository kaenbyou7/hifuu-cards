import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GIFT_ELIGIBILITY_BASE_HEADER, GiftEligibilityReadSchema } from '@hifuu/shared';
import { createIsolatedTestContext } from './helpers/harness.js';

test('only an unchanged list for the same player can reuse the gift choices', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const a = await ctx.createPlayer('赠卡甲');
  const b = await ctx.createPlayer('赠卡乙');
  const path = '/api/gifts/eligible';
  const full = async (cookie: string) => (await ctx.apiJson(path, { cookie })).read('giftEligibleCards');
  async function recheck(cookie: string, revision: string) {
    const response = await ctx.app.request(path, { headers: { cookie, [GIFT_ELIGIBILITY_BASE_HEADER]: revision } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return GiftEligibilityReadSchema.parse((await response.json()).data);
  }
  const empty = await full(a.cookie);
  assert.deepEqual(await recheck(a.cookie, empty.revision), { retained: empty.revision });
  assert.deepEqual(await recheck(b.cookie, empty.revision), await full(b.cookie));

  const first = ctx.seed.cards[0]!;
  const codes = await ctx.mintCopies(a.userUin, first.id, 3);
  const stock = await full(a.cookie);
  assert.deepEqual(stock.cards[0]?.codes, codes);
  assert.deepEqual(await recheck(a.cookie, empty.revision), stock);
  assert.deepEqual(await recheck(a.cookie, stock.revision), { retained: stock.revision });

  // Hold one copy and draw a replacement before the next read.
  const packed = await ctx.apiJson('/api/gifts/pack', {
    method: 'POST',
    cookie: a.cookie,
    json: {
      intent: 'submit',
      requestId: crypto.randomUUID(),
      expectedUserUin: a.userUin,
      cardId: first.id,
      instanceCode: codes[1],
    },
  });
  assert.equal(packed.status, 201);
  await ctx.mintCopies(a.userUin, first.id, 1);
  const replaced = await full(a.cookie);
  assert.equal(replaced.cards[0]?.codes.length, codes.length);
  assert.ok(!replaced.cards[0]?.codes.includes(codes[1]!));
  assert.deepEqual(await recheck(a.cookie, stock.revision), replaced);

  first.name = '改名后';
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  await importSeedBundle(ctx.seed);
  const renamed = await full(a.cookie);
  assert.equal(renamed.cards[0]?.card.name, first.name);
  assert.deepEqual(await recheck(a.cookie, replaced.revision), renamed);
  assert.deepEqual(await recheck(a.cookie, renamed.revision), { retained: renamed.revision });
});
