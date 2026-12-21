import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { CompositionSchema, SeedBundleSchema, getRaritySpec, getMarketSlotInfo, MARKET_BANK_DAYS } from '@hifuu/shared';
import { protectDiscoveries, type RolledCard } from '../src/services/draw-rolls.js';
import { createIsolatedTestContext } from './helpers/harness.js';
import { letterSeed } from './helpers/chronicle.js';

let ctx: Awaited<ReturnType<typeof createIsolatedTestContext>>;
before(async () => {
  ctx = await createIsolatedTestContext();
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  await importSeedBundle(letterSeed(ctx.seed));
});
after(() => ctx?.cleanup());

const operation = (expectedUserUin: string) => ({
  requestId: crypto.randomUUID(),
  expectedUserUin,
  intent: 'submit' as const,
});

test('edition, starter inventory and publication preconditions', async () => {
  const { cookie } = await ctx.createPlayer('starter');
  const user = (await ctx.apiJson('/api/auth/me', { cookie })).read('player').user;
  const seed = letterSeed(ctx.seed);
  assert.equal(seed.packs.length, 21);
  assert.equal(new Set(seed.packs.map((p) => p.appearance?.illustration)).size, 21);
  assert.equal(seed.achievements.length, 20);
  assert.equal(
    Object.values(user.packs).reduce((sum, n) => sum + n, 0),
    36,
  );
  assert.equal(
    seed.packs.reduce((sum, p) => sum + p.cardsPerPack * (user.packs[p.id] ?? 0), 0),
    300,
  );
  assert.equal(SeedBundleSchema.safeParse({ ...seed, packs: seed.packs.slice(0, -1) }).success, false);
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  await assert.rejects(
    importSeedBundle({ ...seed, cards: seed.cards.filter((c) => c.serial % 10 !== 9) }, { check: true }),
    /letter-06/,
  );
  await assert.rejects(
    importSeedBundle(
      { ...seed, cards: seed.cards.filter((c) => c.appearance?.composition !== 'th07') },
      { check: true },
    ),
    /th07/,
  );
});

test('same-tier replacements keep existing first copies, wishes and previous packs, then exhaust gracefully', () => {
  const owned = new Set(['owned']);
  const pools = [{ ids: ['owned', 'a', 'b', 'c', 'd', 'e'], cumulative: [1, 3, 5, 9, 17, 33], keywordMatched: true }];
  const roll = () =>
    Array.from(
      { length: 5 },
      (_, i): RolledCard => ({ id: i < 2 ? pools[0]!.ids[1]! : 'owned', spec: getRaritySpec(0), keywordMatched: true }),
    );
  const first = roll();
  protectDiscoveries(first, pools, owned);
  assert.equal(first[0]?.id, 'a');
  assert.equal(owned.size, 4);
  assert.ok(first.every((s) => s.keywordMatched && s.spec.code === 'E'));
  const second = roll();
  protectDiscoveries(second, pools, owned);
  assert.equal(owned.size, 6);
  const last = roll();
  protectDiscoveries(last, pools, owned);
  assert.deepEqual(last, roll());
});

test('CST boundaries, dialogue, all 21 composition choices, receipt identity and error rollback', async () => {
  const { userUin, cookie } = await ctx.createPlayer('choice');
  const { getPackOdds, openPackForUser } = await import('../src/services/gacha-service.js');
  const { addPacksTx } = await import('../src/db/pack-supply.js');
  assert.equal(getPackOdds(userUin, 'midnight').poolSize, 1);
  assert.equal(getPackOdds(userUin, 'yearbook').poolSize, 115);
  assert.equal(getPackOdds(userUin, 'saga').poolSize, 1);
  addPacksTx(userUin, 'pilgrimage', 21);
  const intent = operation(userUin);
  assert.throws(() => openPackForUser(userUin, 'pilgrimage', undefined, intent));
  for (const plate of CompositionSchema.options) {
    const op = plate === 'th01' ? intent : operation(userUin);
    const preview = getPackOdds(userUin, 'pilgrimage', plate);
    assert.equal(preview.poolSize, 6);
    assert.equal(preview.missing, 6);
    const result = openPackForUser(userUin, 'pilgrimage', undefined, op, 1, plate);
    assert.ok(result.cards.every((p) => p.card.appearance.composition === plate));
    assert.equal(result.composition, plate);
    assert.ok(getPackOdds(userUin, 'pilgrimage', plate).missing < 6);
  }
  assert.throws(() => openPackForUser(userUin, 'pilgrimage', undefined, intent, 1, 'th02'));
  assert.equal((await ctx.apiJson('/api/gacha/odds?packId=pilgrimage&composition=invalid', { cookie })).status, 400);
});

test('a six-letter cycle survives retries, persists across batches and never consumes pity or itself', async () => {
  const { userUin } = await ctx.createPlayer('enclosure');
  const { openPackForUser } = await import('../src/services/gacha-service.js');
  const { addPacksTx } = await import('../src/db/pack-supply.js');
  const seed = letterSeed(ctx.seed);
  const byId = new Map(seed.cards.map((c) => [c.id, c]));
  const letters: string[] = [];
  addPacksTx(userUin, 'chronicle', 145);
  const draw = (n: number) => {
    const op = operation(userUin);
    const apply = () => openPackForUser(userUin, 'chronicle', undefined, op, n);
    const result = apply();
    assert.equal(JSON.stringify(apply()), JSON.stringify(result));
    if (result.enclosure) letters.push(result.enclosure);
    return result;
  };
  assert.equal(draw(8).enclosure, undefined);
  assert.ok(draw(1).enclosure);
  for (let i = 0; i < 7; i++) draw(20);
  assert.equal(letters.length, 6);
  assert.equal(new Set(letters).size, 6);
  ctx.sqlite.prepare('UPDATE users SET pity_soft=17,pity_hard=59 WHERE uin=?').run(userUin);
  for (const id of letters) {
    const result = openPackForUser(userUin, id, undefined, operation(userUin));
    const reveal = result.reveals![0]!;
    const cards = result.cards.map((p) => byId.get(p.card.id)!);
    const owners = cards.map((c) => c.memberUin);
    assert.equal(result.user.pitySoft, 17);
    assert.equal(result.user.pityHard, 59);
    assert.equal(result.enclosure, undefined);
    assert.equal(new Set(cards).size, cards.length);
    switch (reveal.anomaly) {
      case 'gathering':
        assert.ok(cards.slice(0, 5).every((c) => c.kind === 'character'));
        assert.deepEqual(new Set(owners.slice(0, 5)), new Set([owners[5], ...cards[5]!.coOwnerUins!]));
        break;
      case 'testimony':
        assert.equal(new Set(cards.map((c) => c.eventId)).size, 3);
        for (let i = 0; i < 3; i++) {
          assert.equal(cards[i]!.eventId, cards[i + 3]!.eventId);
          assert.equal(cards[i]!.coOwnerUins!.length, 0);
          assert.ok(cards[i + 3]!.coOwnerUins!.length);
        }
        break;
      case 'doubles':
        assert.deepEqual(owners, owners.toReversed());
        assert.equal(new Set(owners).size, 3);
        break;
      case 'oneDay':
        assert.equal(reveal.date, '2023-01-02');
        assert.deepEqual(
          cards,
          cards.toSorted((a, b) => a.serial - b.serial),
        );
        break;
      case 'fortune': {
        const labels = cards.map((c) => c.archive.commentaries?.omikujiFortune);
        assert.equal(labels.filter((s) => s === '吉').length, reveal.lucky ? 5 : 1);
        assert.equal(labels.filter((s) => s === '大凶').length, reveal.lucky ? 1 : 5);
        break;
      }
      case 'nine':
        assert.equal(cards.length, 9);
        assert.ok(cards.every((c) => c.serial % 10 === 9));
        break;
    }
  }
  assert.equal(ctx.sqlite.prepare('SELECT base_spent FROM users WHERE uin=?').pluck().get(userUin), 149);
});

test('daily pairs bank for two weeks, use the oldest first, and share enclosure progress with crafting', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { userUin, cookie } = await ctx.createPlayer('rounds');
  const market = async () => (await ctx.apiJson('/api/market', { cookie })).read('market');
  const { openPackForUser } = await import('../src/services/gacha-service.js');
  openPackForUser(userUin, 'chronicle', undefined, operation(userUin), 8);
  assert.equal((await market()).reservePicks, 0);
  now += 16 * 86400000;
  const first = await market();
  assert.equal(first.reservePicks, 2 * (MARKET_BANK_DAYS - 1));
  assert.equal(first.craftCatalog.length, 14);
  assert.ok(first.craftCatalog.every((c) => !c.pack.filter.anomaly));
  const order = { slotId: getMarketSlotInfo(now).slotId, basePackId: 'chronicle' };
  const trade = { ...order, packIds: first.items.slice(0, 2).map((p) => p.pack.id), requestId: crypto.randomUUID() };
  const exchange = async () =>
    (await ctx.submit('/api/market/exchange', { cookie, json: trade })).read('exchangePacks');
  const firstResult = await exchange();
  assert.ok(firstResult.enclosure);
  assert.deepEqual(await exchange(), firstResult);
  assert.equal((await market()).reservePicks, first.reservePicks - 2);
  ctx.sqlite.prepare('UPDATE users SET base_spent=36,shards=0 WHERE uin=?').run(userUin);
  const craft = () =>
    ctx.submit('/api/market/craft', { cookie, json: { ...order, packId: 'solo', expectedCostShards: 15 } });
  assert.equal((await craft()).error.code, 'INSUFFICIENT_SHARDS');
  assert.equal(ctx.sqlite.prepare('SELECT base_spent FROM users WHERE uin=?').pluck().get(userUin), 36);
  ctx.sqlite.prepare('UPDATE users SET shards=15 WHERE uin=?').run(userUin);
  const result = (await craft()).read('craftPack');
  assert.ok(result.enclosure && result.enclosure !== firstResult.enclosure);
});
