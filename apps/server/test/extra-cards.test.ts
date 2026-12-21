import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assembleCollection, formatCardNumber, SeedBundleSchema, type SeedBundle } from '@hifuu/shared';
import { createIsolatedTestContext, buildSyntheticSeedBundle, writeSyntheticMedia } from './helpers/harness.js';
import { extraSeed } from './helpers/extras.js';

test('extra content is unambiguous, deliverable, and bound to a registered work', () => {
  const seed = extraSeed(buildSyntheticSeedBundle());
  const first = seed.cards.at(-2)!;
  assert.equal(SeedBundleSchema.safeParse(seed).success, true);
  const invalid = [
    { extra: { ...first.extra, number: 2 } },
    { extra: { ...first.extra, when: { ...first.extra!.when, name: '来客２' } } },
    { extra: { ...first.extra, when: { ...first.extra!.when, aliases: ['/问签２'] } } },
    { extra: { ...first.extra, when: { ...first.extra!.when, name: '＠重复' } } },
    { extra: { ...first.extra, when: { ...first.extra!.when, packId: 'chronicle' } } },
    { extra: { ...first.extra, when: { ...first.extra!.when, name: 'x'.repeat(32) } } },
    { appearance: { plate: 'spring-reply', composition: 'th09' } },
    { appearance: { plate: 'unknown', composition: 'th07' } },
    { unlockHint: 'leak' },
  ];
  for (const change of invalid) {
    const other = structuredClone(seed);
    Object.assign(other.cards.at(-2)!, change);
    assert.equal(SeedBundleSchema.safeParse(other).success, false, JSON.stringify(change));
  }
  const linked = structuredClone(seed);
  linked.cards[0]!.archive.relatedCardIds = [first.id];
  assert.equal(SeedBundleSchema.safeParse(linked).success, false);
  seed.cards.at(-1)!.appearance = first.appearance;
  assert.equal(SeedBundleSchema.safeParse(seed).success, false);
});

test('two additional cards are private, grant once per player, and survive retirement and replay', async (t) => {
  const seed = extraSeed(buildSyntheticSeedBundle(), 0);
  const ctx = await createIsolatedTestContext({
    catalog: { seed, writeMedia: (dir) => writeSyntheticMedia(dir, seed) },
  });
  t.after(ctx.cleanup);
  const { sqlite } = ctx;
  const { publishedCardIndex } = await import('../src/services/catalog-service.js');
  const { importSeedBundle } = await import('../src/db/publication.js');
  const { letterIndex } = await import('../src/db/enclosures.js');
  const { loadCandidateCards } = await import('../src/db/pack-catalog.js');
  const { readCollection } = await import('../src/services/collection-inventory.js');
  const { getAvailablePacks, getPackOdds } = await import('../src/services/gacha-service.js');
  const { getUserSummary } = await import('../src/services/player-service.js');
  const { readReceipt } = await import('../src/services/player-mutation.js');
  const { leaderboard } = await import('../src/services/public-stats.js');
  const { getAchievementsProgressForUser } = await import('../src/services/achievements.js');
  const { searchCollection } = await import('../src/services/collection-search.js');
  const a = await ctx.createPlayer('Alpha');
  const b = await ctx.createPlayer('Beta');
  const u = a.userUin;
  const { data: index } = publishedCardIndex();
  const odds = getPackOdds(u, 'wish');
  const collection = () => assembleCollection(index, readCollection(u))!;
  const full = extraSeed(seed);
  const first = full.cards.at(-2)!;
  const second = full.cards.at(-1)!;
  await importSeedBundle(extraSeed(seed, 1));
  const original = publishedCardIndex().revision;
  await importSeedBundle(full);
  assert.notEqual(publishedCardIndex().revision, original);
  assert.deepEqual(publishedCardIndex().data, index);
  assert.deepEqual(getPackOdds(u, 'wish'), odds);
  assert.equal(getUserSummary(u).totalMembers, 5);
  assert.equal(getUserSummary(u).totalCards, 126);
  assert.equal(collection().cards.length, 126);
  const packFor = (user: string) => getAvailablePacks(user).find((p) => p.id === 'wish')!;
  const pack = packFor(u);
  assert.equal(pack.mentions?.length, 2);
  for (const hidden of [first, second]) {
    assert(!JSON.stringify(pack).includes(hidden.id));
    assert(!JSON.stringify(pack).includes(hidden.extra!.reply));
    assert.equal(
      (await ctx.apiJson(`/api/collection/${hidden.id}/detail`, { cookie: a.cookie })).error.code,
      'CARD_NOT_OWNED',
    );
    for (const fallback of [true, false]) {
      const letter = letterIndex(fallback);
      assert(!letter.characters.has(hidden.memberUin));
      assert(!letter.good.some((c) => c.id === hidden.id));
      assert(!letter.nines.some((c) => c.id === hidden.id));
      for (const keyword of [undefined, hidden.name]) {
        assert(
          !loadCandidateCards(pack, keyword, fallback)
            .flat()
            .some((c) => c.id === hidden.id),
        );
      }
      const tour = getAvailablePacks(u).find((p) => p.id === 'pilgrimage')!;
      assert(
        !loadCandidateCards(tour, undefined, fallback, 'th07')
          .flat()
          .some((c) => c.id === hidden.id),
      );
    }
  }
  const draw = async (keyword: string, count = 1, who = a, requestId = crypto.randomUUID(), packId = 'wish') =>
    (
      await ctx.submit('/api/gacha/open', {
        cookie: who.cookie,
        json: { intent: 'submit', packId, count, keyword, requestId },
      })
    ).read('openPack');
  for (const wrong of ['来客1', '/问签1', '@来客1x']) assert.equal((await draw(wrong)).extras, undefined);
  assert.equal((await draw('@来客1', 1, a, crypto.randomUUID(), 'chronicle')).extras, undefined);
  const before = getUserSummary(u);
  const id = crypto.randomUUID();
  const batch = await draw('＠来客１', 2, a, id);
  assert.equal(batch.cards.length, 8);
  assert.equal(batch.extras?.length, 1);
  const reply = batch.extras![0]!;
  assert.equal(reply.card.id, first.id);
  assert.equal(reply.reply, first.extra!.reply);
  assert.equal(formatCardNumber(reply.card), 'EX-01');
  assert.equal(reply.xpGained, 0);
  assert.deepEqual(await draw('＠来客１', 2, a, id), batch);
  assert.deepEqual(readReceipt(u, 'open-pack', id), { status: 'committed', result: batch });
  assert.deepEqual(
    packFor(u).mentions?.map((m) => m.name),
    [second.name],
  );
  assert.equal(packFor(b.userUin).mentions?.length, 2);
  const again = await draw('@来客1');
  assert.equal(again.extras, undefined);
  assert.equal(before.packs.wish! - getUserSummary(u).packs.wish!, 3);
  assert.equal((await draw('@来客2')).extras?.[0]?.card.id, second.id);
  assert(!packFor(u).mentions);
  assert.equal(searchCollection(u, 'EX-01').matches.length, 1);
  assert.equal(searchCollection(b.userUin, 'EX-01').matches.length, 0);
  assert.equal((await draw('@来客1', 1, b)).extras?.length, 1);
  const inAlbum = collection();
  assert.equal(inAlbum.cards.length, 128);
  assert.equal(inAlbum.cards.filter((c) => c.owned && c.card.extraNumber).length, 2);
  const refresh = readCollection(u, inAlbum.printCursor);
  assert(refresh.retained);
  assert.equal(refresh.cards.length, 2);
  assert.deepEqual(assembleCollection(index, refresh, inAlbum), inAlbum);
  const count = sqlite.prepare('SELECT count(*) FROM card_instances WHERE owner_uin=? AND card_id=?').pluck();
  assert.equal(count.get(u, first.id), 1);
  await assert.rejects(ctx.mintCopies(u, first.id, 1), /DUPLICATE_EXTRA/);
  const gift = await ctx.submit('/api/gifts/pack', {
    cookie: a.cookie,
    json: { intent: 'submit', cardId: first.id, instanceCode: reply.instanceCode },
  });
  assert.equal(gift.error.code, 'NEED_DUPLICATE');
  const pulls = sqlite.prepare('SELECT count(*) FROM pull_logs WHERE user_uin=?').pluck().get(u);
  assert.equal(pulls, 3 * 4 + 10 + 8 + 4 + 4);
  const ordinary = inAlbum.cards.filter((c) => c.owned && !c.card.extraNumber);
  assert.equal(ordinary.length, getUserSummary(u).uniqueCards);
  const entry = leaderboard('score').find((r) => r.uin === u)!;
  assert.equal(entry.totalScore, ordinary.length);
  assert.equal(entry.uniqueCards, ordinary.length);
  assert.equal(
    entry.highRarityCounts.at(-1)?.count,
    ordinary.reduce((n, c) => n + (c.card.rarity === 'L' ? c.quantity : 0), 0),
  );
  assert.equal(
    getAchievementsProgressForUser(u).find((r) => r.id === 'unique_cards_gte-100')?.progress,
    ordinary.length,
  );
  const recent = await ctx.apiJson('/api/social/feed/recent', { cookie: b.cookie });
  assert.equal(recent.status, 200);
  assert(!JSON.stringify(recent.body).includes('extra-card-'));
  const detail = (await ctx.apiJson(`/api/collection/${first.id}/detail`, { cookie: a.cookie })).read('cardDetail');
  assert.equal(detail.instances.length, 1);
  assert.equal(detail.card.extraNumber, 1);
  assert(!JSON.stringify(detail).includes('/问签'));
  const change = (edit: (c: SeedBundle['cards'][number]) => void) => {
    const changed = structuredClone(full);
    edit(changed.cards.at(-2)!);
    return importSeedBundle(changed);
  };
  await assert.rejects(
    change((c) => {
      delete c.extra;
    }),
    /番外身份/,
  );
  await assert.rejects(
    change((c) => {
      c.extra!.number = 3;
    }),
    /番外身份/,
  );
  await importSeedBundle(extraSeed(seed, 1));
  assert.equal(collection().cards.find((c) => c.card.serial === second.serial)?.archived, true);
  assert.equal((await draw('@来客2', 1, b)).extras, undefined);
  await importSeedBundle(seed);
  assert(
    !loadCandidateCards(pack, undefined, true)
      .flat()
      .some((c) => c.id === first.id),
  );
  assert.equal(collection().cards.filter((c) => c.archived).length, 2);
  await assert.rejects(
    change((c) => {
      c.id = 'replacement';
    }),
    /番外编号已经使用/,
  );
  await importSeedBundle(full);
  assert.equal((await draw('@来客2')).extras, undefined);
  assert.equal((await draw('@来客2', 1, b)).extras?.length, 1);
  assert.equal(collection().cards.filter((c) => c.archived).length, 0);
});
