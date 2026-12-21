import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { assembleCollection, ApiEnvelopeSchema, LeaderboardTypeSchema, responses } from '@hifuu/shared';
import { createIsolatedTestContext } from './helpers/harness.js';

function checkPublishedRoutes(app: Awaited<ReturnType<typeof createIsolatedTestContext>>['app']) {
  const routes = app.routes
    .filter(({ method, path }) => method !== 'ALL' && /^\/(?:api|avatars|memes)\//.test(path))
    .map(({ method, path }) => `${method} ${path}`);
  const reference = readFileSync(new URL('../../../docs/api-contract.md', import.meta.url), 'utf8');
  const documented = Array.from(reference.matchAll(/^\| `([A-Z]+ \/[^`]+)` \|/gm), (match) => match[1]);
  assert.ok(routes.length);
  assert.deepEqual(documented.toSorted(), [...new Set(routes)].toSorted());
}

test('player reads conform to the same nested schemas consumed by the web client', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  await t.test('the reference covers exactly the mounted API and media routes', () => checkPublishedRoutes(ctx.app));
  const { cookie, userUin } = await ctx.createPlayer('ContractReader');
  const card = ctx.seed.cards[0]!;
  await ctx.mintCopies(userUin, card.id, 2);

  async function read(path: string, key: keyof typeof responses, query?: string) {
    const { status, body } = await ctx.apiJson(`/api/${path}`, {
      cookie,
      ...(query === undefined ? {} : { method: 'POST', json: { query } }),
    });
    assert.equal(status, 200, path);
    const envelope = ApiEnvelopeSchema.parse(body);
    assert.ok(envelope.ok, path);
    assert.deepEqual(responses[key].parse(envelope.data), envelope.data, path);
    return envelope.data;
  }

  const initial = await ctx.apiJson('/api/auth/session', { method: 'POST' });
  assert.deepEqual(initial.read('session'), { user: null, passcodeRequired: false });
  // The two responses include a countdown in whole seconds.
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const active = await ctx.apiJson('/api/auth/session', { method: 'POST', cookie });
  assert.deepEqual(active.read('session'), await read('auth/me', 'player'));
  const packs = responses.packs.parse(await read('gacha/packs', 'packs'));
  const odds = responses.odds.parse(await read('gacha/odds?packId=base', 'odds'));
  const basic = packs.packs.find((entry) => entry.id === odds.packId)!;
  assert.equal(basic.weights.length, odds.odds.length);
  for (const change of [{ systemId: 'other' }, { weights: [1, 1] }, { filter: { kinds: ['old'] } }]) {
    assert.equal(responses.packs.safeParse({ packs: [{ ...basic, ...change }] }).success, false);
  }
  assert.equal(responses.odds.safeParse({ ...odds, odds: odds.odds.toReversed() }).success, false);
  assert.equal(responses.odds.safeParse({ ...odds, odds: odds.odds.slice(1) }).success, false);
  await read('market', 'market');
  await read('gifts', 'gifts');
  const gift = responses.giftEligibleCards.parse(await read('gifts/eligible', 'giftEligibleCards'));
  const row = gift.cards[0]!;
  assert.equal(row.card.id, card.id);
  assert.equal(row.card.serial, card.serial);
  assert.equal(row.codes.length, 2);
  row.codes.push(row.codes[0]!);
  assert.equal(responses.giftEligibleCards.safeParse(gift).success, false);

  const index = responses.collectionIndex.parse(await read('collection/index', 'collectionIndex'));
  const collection = responses.collection.parse(await read('collection', 'collection'));
  assert.equal(active.read('session').user?.catalogRevision, collection.revision);
  const previousUser = structuredClone(active.read('session').user);
  assert.ok(previousUser);
  delete previousUser.catalogRevision;
  assert.ok(responses.openChest.safeParse({ user: previousUser, rewards: [{ pack: basic, quantity: 1 }] }).success);
  const hidden = index.entries.find((entry) => entry.card.serial !== card.serial);
  assert.ok(hidden);
  assert.ok(assembleCollection(index, collection));
  assert.equal(assembleCollection({ ...index, entries: index.entries.toReversed() }, collection), null);
  assert.equal(assembleCollection(index, { ...collection, cards: [...collection.cards, ...collection.cards] }), null);
  const mismatched = structuredClone(collection);
  mismatched.cards[0]!.card.rarity = card.rarity === 'H' ? 'N' : 'H';
  assert.equal(assembleCollection(index, mismatched), null);
  const archived = { ...collection.cards[0]!, offIndex: { active: false, rate: 0.2 } };
  assert.equal(assembleCollection(index, { ...collection, cards: [archived] }), null);
  assert.equal(assembleCollection(index, { ...collection, rates: [] }), null);
  assert.equal(assembleCollection(index, { ...collection, indexRevision: 'stale' }), null);
  const stale = [{ systemId: 'other' }, { tier: 1 }, { kind: 'old' }, { rarity: 'old' }];
  for (const change of [...stale, { id: 'internal-id' }, { summary: 'unreleased' }]) {
    assert.equal(
      responses.collectionIndex.safeParse({ ...index, entries: [{ card: { ...hidden.card, ...change } }] }).success,
      false,
    );
  }
  const owned = collection.cards[0]!;
  for (const change of stale) {
    assert.equal(
      responses.collection.safeParse({ ...collection, cards: [{ ...owned, card: { ...owned.card, ...change } }] })
        .success,
      false,
    );
  }
  await read('collection/search', 'collectionSearch', card.name);
  await read(`collection/${encodeURIComponent(card.id)}/detail`, 'cardDetail');
  await read('social/feed/recent', 'recentFeed');
  for (const type of LeaderboardTypeSchema.options) await read(`social/leaderboard?type=${type}`, 'leaderboard');
  const invalid = await ctx.apiJson('/api/social/leaderboard?type=unsupported', { cookie });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.error.code, 'INVALID_INPUT');

  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const updated = structuredClone(ctx.seed);
  const renamed = updated.cards.find((candidate) => candidate.serial === hidden.card.serial)!;
  renamed.name = '修订后名称';
  renamed.unlockHint = '新线索';
  await importSeedBundle(updated, { check: true });
  const list = async () =>
    assembleCollection(
      responses.collectionIndex.parse(await read('collection/index', 'collectionIndex')),
      responses.collection.parse(await read('collection', 'collection')),
    )!;
  assert.ok(!(await list()).cards.some((item) => !item.owned && item.unlockHint === renamed.unlockHint));
  await importSeedBundle(updated);
  assert.ok(
    (await list()).cards.some(
      (item) => !item.owned && item.unlockHint === renamed.unlockHint && !('name' in item.card),
    ),
  );
  const matches = await read('collection/search', 'collectionSearch', renamed.name);
  const { revision } = await list();
  assert.notEqual(revision, collection.revision);
  assert.deepEqual(matches, { revision, matches: [] });
  const hintMatches = await read('collection/search', 'collectionSearch', renamed.unlockHint);
  assert.deepEqual(hintMatches, { revision, matches: [{ serial: renamed.serial, matchedInstanceCode: null }] });
});
