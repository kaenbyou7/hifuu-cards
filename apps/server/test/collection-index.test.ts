import assert from 'node:assert/strict';
import { gunzipSync, inflateSync } from 'node:zlib';
import { after, before, test } from 'node:test';
import { assembleCollection, JSON_BYTES_HEADER, responses } from '@hifuu/shared';
import { createIsolatedTestContext } from './helpers/harness.js';

let ctx: Awaited<ReturnType<typeof createIsolatedTestContext>>;
before(async () => {
  ctx = await createIsolatedTestContext();
});
after(() => ctx?.cleanup());

test('index revalidation always authenticates and shares only the same redacted bytes across players', async () => {
  const { app, seed } = ctx;
  const a = await ctx.createPlayer('甲的索引');
  const b = await ctx.createPlayer('乙的索引');
  const first = seed.cards[0]!;
  await ctx.mintCopies(a.userUin, first.id, 2);
  const index = (cookie: string, headers: Record<string, string> = {}) =>
    app.request('/api/collection/index', { headers: { cookie, ...headers } });
  const plain = await index(a.cookie);
  assert.equal(plain.status, 200);
  assert.equal(plain.headers.get('cache-control'), 'private, no-cache');
  assert.match(plain.headers.get('vary')!, /accept-encoding/i);
  const tag = plain.headers.get('etag')!;
  const text = await plain.text();
  assert.equal(Number(plain.headers.get(JSON_BYTES_HEADER)), Buffer.byteLength(text));
  const reader = responses.collectionIndex.parse(JSON.parse(text).data);
  assert.ok(tag.includes(reader.indexRevision));
  assert.equal(reader.entries.length, seed.cards.length);
  assert.ok(reader.entries.every(({ card }) => !('id' in card)));
  assert.ok(!text.includes(first.id));
  assert.doesNotMatch(
    text,
    /"(characterIds|cardsById|memberUin|isBot|isMemberCard|ownerNames|characterAliases|archiveDay|fortune)":/,
  );
  const conditional = { 'If-None-Match': tag };
  assert.equal((await index('', conditional)).status, 401);
  assert.equal((await index(b.cookie, { ...conditional, 'X-Expected-User': a.userUin })).status, 409);
  assert.equal((await index(b.cookie, conditional)).status, 304);
  for (const [accept, encoding, decode] of [
    ['gzip, br', 'gzip', gunzipSync],
    ['br;q=0, gzip', 'gzip', gunzipSync],
    ['deflate, br;q=0.5', 'deflate', inflateSync],
    ['br;q=0.1, gzip;q=0.7', 'gzip', gunzipSync],
  ] as const) {
    const variant = await index(b.cookie, { 'Accept-Encoding': accept });
    assert.equal(variant.headers.get('content-encoding'), encoding);
    assert.equal(Number(variant.headers.get(JSON_BYTES_HEADER)), Buffer.byteLength(text));
    assert.equal(decode(await variant.bytes()).toString(), text);
  }
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  first.name = '更新后的版本';
  await importSeedBundle(seed);
  assert.equal((await index(b.cookie, conditional)).status, 304);
  first.unlockHint = '修订提示';
  await importSeedBundle(seed);
  const changed = await index(b.cookie, conditional);
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get('etag'), tag);
  const previous = responses.collectionIndex.parse((await changed.json()).data);
  const entry = previous.entries[0]!;
  assert.equal(entry.unlockHint, first.unlockHint);
  assert.equal('name' in entry.card, false);

  // Same lock, serial, hint, kind and rarity. A different edition still
  // changes the revision, but its internal ID never appears in either reply.
  const replaced = seed.cards.at(-1)!;
  replaced.id = 'hidden-test-edition';
  await importSeedBundle(seed);
  const swap = await index(b.cookie, { 'If-None-Match': changed.headers.get('etag')! });
  assert.equal(swap.status, 200);
  const body = await swap.text();
  assert.ok(!body.includes(replaced.id));
  const next = responses.collectionIndex.parse(JSON.parse(body).data);
  assert.notEqual(next.indexRevision, previous.indexRevision);
  assert.deepEqual(next.entries, previous.entries);

  // No index read between publications. A temporary serial becomes
  // permanent as soon as a player unlocks its card.
  const different = structuredClone(seed);
  const [left, right] = different.cards.slice(1, 3);
  assert.ok(left && right);
  [left.serial, right.serial] = [right.serial, left.serial];
  await importSeedBundle(different);
  await ctx.mintCopies(b.userUin, left.id, 1);
  const preview = await importSeedBundle(seed, { check: true });
  const restored = await importSeedBundle(seed);
  assert.equal(restored.fingerprint, preview.fingerprint);
  const corrected = await index(b.cookie, { 'If-None-Match': swap.headers.get('etag')! });
  assert.equal(corrected.status, 200);
  const current = responses.collectionIndex.parse((await corrected.json()).data);
  const read = async () => (await ctx.apiJson('/api/collection', { cookie: b.cookie })).read('collection');
  const album = assembleCollection(current, await read());
  const acquired = album?.cards.find((item) => item.owned && item.card.id === left.id);
  assert.equal(acquired?.card.serial, left.serial);
  assert.notEqual(current.indexRevision, next.indexRevision);

  // The same active bundle may also retain different retired content.
  const retired = { ...replaced, id: 'past', serial: 900 };
  const special = { ...seed, cards: [...seed.cards, retired] };
  await importSeedBundle(special);
  await ctx.mintCopies(b.userUin, retired.id, 1);
  await importSeedBundle(seed);
  const original = await read();
  retired.name = '绝版修订';
  await importSeedBundle(special);
  await importSeedBundle(seed);
  const revised = await read();
  assert.equal(revised.indexRevision, original.indexRevision);
  assert.notEqual(revised.revision, original.revision);
  assert.equal(revised.cards.find(({ card }) => card.id === retired.id)?.card.name, retired.name);
});

test('unlock hints point to an eligible focused pack and respond to pack edits', async () => {
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const { cookie } = await ctx.createPlayer('找卡包');
  const { seed } = ctx;
  const first = seed.cards[0]!;
  first.tags.push('private-focus');
  const focused = seed.packs.find(({ id }) => id === 'purple_star')!;
  focused.filter = { tags: ['private-focus'] };
  focused.weights = { [first.rarity]: 100 };
  focused.name = '看星星的夜里';
  const publish = async () => {
    await importSeedBundle(seed);
    return (await ctx.apiJson('/api/collection/index', { cookie })).read('collectionIndex');
  };
  const initial = await publish();
  const hints = initial.entries.filter(({ packHint }) => packHint === focused.name);
  assert.deepEqual(
    hints.map(({ card }) => card.serial),
    [first.serial],
  );
  assert.ok(!JSON.stringify(initial).includes('private-focus'));
  focused.name = '天亮之前';
  const renamed = await publish();
  assert.notEqual(renamed.indexRevision, initial.indexRevision);
  assert.equal(renamed.entries.find(({ card }) => card.serial === first.serial)?.packHint, focused.name);
  const other = seed.cards.find((card) => card.rarity === 'E')!;
  other.tags.push('private-focus');
  focused.weights = { [other.rarity]: 100 };
  const reweighted = await publish();
  assert.notEqual(reweighted.entries.find(({ card }) => card.serial === first.serial)?.packHint, focused.name);
  assert.equal(reweighted.entries.find(({ card }) => card.serial === other.serial)?.packHint, focused.name);
});
