import { snapshotRows } from './helpers/snapshot.js';
import assert from 'node:assert/strict';
import { copyFileSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { SeedBundleSchema } from '@hifuu/shared';
import { buildSyntheticSeedBundle, createIsolatedTestContext } from './helpers/harness.js';

const svg = (width: number, height: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="1" height="1"/></svg>`;
const cause = (match: RegExp) => (error: unknown) =>
  error instanceof Error && error.cause instanceof Error && match.test(error.cause.message);

test('reject invalid dates, identifiers and unknown fields including nested theme vocabulary', () => {
  const data = buildSyntheticSeedBundle();
  const first = data.cards[0]!;
  for (const value of ['2026-12-xxT00:00:00+08:00', '2026-02-29T12:00:00Z', '2026-12-16']) {
    assert.equal(SeedBundleSchema.safeParse({ ...data, generatedAt: value }).success, false);
  }
  for (const patch of [
    { payload: {} },
    { detail: {} },
    { ownerUins: [first.memberUin] },
    { archive: { quoteTexxt: 'typo' } },
    { archive: { ownerAliases: [{ uin: first.memberUin, name: 'test', avatarUrl: '/missing.jpg' }] } },
    { archive: { commentariees: {} } },
    { archive: { dialogue: [{ sender: 'A', text: 'B', tiem: 'C' }] } },
    { mediaPath: '../unavailable.png' },
    { archive: { dialogue: [{ sender: 'test', text: 'test', avatarPath: 'x.pdf' }] } },
    { archive: { ownerAliases: [{ uin: first.memberUin, name: 'test', avatarPath: 'dir/file.webp' }] } },
    { mediaPath: '\ud800.svg' },
    { id: '  ' },
  ])
    assert.throws(() => SeedBundleSchema.parse({ ...data, cards: [{ ...first, ...patch }, ...data.cards.slice(1)] }));
  const member = { ...data.members[0]!, uin: 'm'.repeat(128) };
  SeedBundleSchema.parse({ ...data, members: [...data.members, member] });
  for (const uin of ['.', '..', 'x/y', '?q', 'a\\b', 'a#b', ' x', 'a\u0000b', '\ud800', 'constructor', '__proto__']) {
    assert.throws(() => SeedBundleSchema.parse({ ...data, members: [...data.members, { ...member, uin }] }));
  }
  assert.throws(() =>
    SeedBundleSchema.parse({ ...data, members: [...data.members, { ...member, uin: `${member.uin}a` }] }),
  );
});

test('a volume keeps its identity, roster, assets and unlocked serials across previews, updates and restores', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { sqlite, seed, tmpDir } = ctx;
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const { createApp } = await import('../src/app.js');
  const first = seed.cards[0]!;
  const player = await ctx.createPlayer(seed.members[0]!.displayName);
  assert.ok(!seed.members.some(({ uin }) => uin === player.userUin));
  await ctx.mintCopies(player.userUin, first.id, 1);
  const snapshot = () => snapshotRows(sqlite);
  const before = snapshot();
  // Force a replacement between decoding and commit without a timing race.
  const changing = join(tmpDir, 'avatars', seed.members[0]!.avatarPath!);
  const originalBytes = readFileSync(changing);
  sqlite.function('replace_media', () => {
    writeFileSync(changing, Buffer.alloc(originalBytes.length));
    return 1;
  });
  sqlite.exec('CREATE TEMP TRIGGER change_media AFTER UPDATE ON catalog BEGIN SELECT replace_media(); END');
  try {
    await assert.rejects(importSeedBundle({ ...seed, generatedAt: '2026-12-31T00:00:00Z' }), /发布期间素材已变化/);
    assert.deepEqual(snapshot(), before);
  } finally {
    sqlite.exec('DROP TRIGGER change_media');
    writeFileSync(changing, originalBytes);
  }

  await assert.rejects(importSeedBundle({ ...seed, groupCode: 'other' }), /groupCode/);
  await assert.rejects(importSeedBundle({ ...seed, generatedAt: '2024-01-01T00:00:00Z' }), /generatedAt/);
  for (const patch of [{ memberUin: seed.members[1]!.uin }, { kind: 'spell' }]) {
    await assert.rejects(
      importSeedBundle({ ...seed, cards: [{ ...first, ...patch }, ...seed.cards.slice(1)] }),
      /cards\[0\]/,
    );
  }
  const broken = join(tmpDir, 'memes', 'corrupt.webp');
  writeFileSync(broken, 'not an image');
  for (const patch of [
    { mediaPath: 'missing.webp' },
    { mediaPath: 'corrupt.webp' },
    { archive: { dialogue: [{ sender: 'test', text: 'test', avatarPath: 'missing.jpg' }] } },
    { archive: { ownerAliases: [{ uin: first.memberUin, name: 'test', avatarPath: 'missing.jpg' }] } },
  ])
    await assert.rejects(
      importSeedBundle({ ...seed, cards: [{ ...first, ...patch }, ...seed.cards.slice(1)] }),
      /cards\[0\]/,
    );
  const oversized = join(tmpDir, 'memes', 'oversized.svg');
  const largeMedia = { ...seed, cards: [{ ...first, mediaPath: 'oversized.svg' }, ...seed.cards.slice(1)] };
  writeFileSync(oversized, svg(8193, 10));
  await assert.rejects(importSeedBundle(largeMedia), cause(/8192/));
  writeFileSync(oversized, svg(6000, 6000));
  await assert.rejects(importSeedBundle(largeMedia), cause(/32000000|pixel limit/i));
  truncateSync(oversized, 16 * 1024 * 1024 + 1);
  await assert.rejects(importSeedBundle(largeMedia), cause(/字节/));
  assert.deepEqual(snapshot(), before);
  const update = structuredClone(seed);
  update.cards[0] = { ...first, serial: 900, name: 'revised', score: 42, mediaPath: 'meme_fixture.webp' };
  const preview = await importSeedBundle(update, { check: true });
  assert.deepEqual(preview.changes?.updated, [first.id]);
  assert.deepEqual(preview.changes?.adjusted, [{ id: first.id, requested: 900, assigned: first.serial }]);
  assert.deepEqual(snapshot(), before);

  assert.equal((await importSeedBundle(update)).fingerprint, preview.fingerprint);
  const updated = snapshot();
  const same = await importSeedBundle(update, { check: true });
  assert.equal(same.fingerprint, preview.fingerprint);
  assert.deepEqual(same.changes?.updated, []);
  // An identical retry must leave the full text in its original SQLite pages.
  sqlite.exec(`CREATE TEMP TRIGGER reject_card_updates BEFORE UPDATE ON card_templates
    BEGIN SELECT RAISE(ABORT, 'UNEXPECTED_UPDATE'); END`);
  await importSeedBundle(update);
  sqlite.exec('DROP TRIGGER reject_card_updates');
  assert.deepEqual(snapshot(), updated);
  assert.deepEqual(sqlite.prepare('SELECT serial, name, score FROM card_templates WHERE id=?').get(first.id), {
    serial: first.serial,
    name: 'revised',
    score: 42,
  });

  const duplicate = { ...seed.members[0]!, uin: 'extra', displayName: 'Repeated' };
  await importSeedBundle({ ...seed, members: [...seed.members, duplicate, { ...duplicate, uin: 'extra2' }] });
  assert.match((await ctx.createPlayer('Repeated')).userUin, /^u_/);
  await importSeedBundle({ ...seed, members: [...seed.members, { ...duplicate, displayName: 'Retired' }] });
  await importSeedBundle(seed);
  assert.match((await ctx.createPlayer('Retired')).userUin, /^u_/);
  assert.equal(sqlite.prepare('SELECT count(*) FROM members WHERE active=1').pluck().get(), seed.members.length);
  assert.equal(sqlite.prepare('SELECT count(*) FROM members WHERE active=0').pluck().get(), 2);

  const archive = join(tmpDir, 'avatars', 'archive.webp');
  copyFileSync(join(tmpDir, 'memes', 'meme_fixture.webp'), archive);
  const retired = {
    ...first,
    id: 'retired',
    serial: 901,
    archive: { dialogue: [{ sender: 'test', text: 'test', avatarPath: 'archive.webp' }] },
  };
  await importSeedBundle({ ...seed, cards: [...seed.cards, retired] });
  const retiring = await importSeedBundle(seed, { check: true });
  assert.deepEqual(retiring.changes?.retired, [retired.id]);
  assert.deepEqual(retiring.changes?.updated, []);
  const all = await importSeedBundle(seed);
  const restored = await importSeedBundle({ ...seed, cards: [...seed.cards, retired] }, { check: true });
  assert.deepEqual(restored.changes?.restored, [retired.id]);
  assert.deepEqual(restored.changes?.updated, []);
  assert.equal(all.media, preview.media + 1);
  assert.equal((await importSeedBundle(seed)).fingerprint, all.fingerprint);
  writeFileSync(archive, '');
  await assert.rejects(importSeedBundle(seed), /archive.webp/);
  copyFileSync(join(tmpDir, 'memes', 'meme_fixture.webp'), archive);

  const path = join(tmpDir, 'memes', 'meme_fixture.webp');
  const original = readFileSync(path);
  writeFileSync(path, 'bad restore');
  const app = await createApp();
  t.after(() => app.dispose());
  assert.equal((await app.request('/api/ready')).status, 503);
  assert.equal((await app.request('/api/auth/session', { method: 'POST' })).status, 503);
  writeFileSync(path, original);
  assert.equal((await app.request('/api/ready')).status, 200);

  // Readiness must see both directions of a repair on another connection
  // even if the published fingerprint is unchanged.
  const external = new Database(sqlite.name);
  t.after(() => external.close());
  const set = external.prepare("UPDATE pack_definitions SET filter_json=? WHERE id='base'");
  const initial = external
    .prepare<[], string>("SELECT filter_json FROM pack_definitions WHERE id='base'")
    .pluck()
    .get();
  assert.ok(initial);
  for (const [filter, status] of [
    [JSON.stringify({ tags: ['missing-tag'] }), 503],
    [initial, 200],
  ] as const) {
    set.run(filter);
    assert.equal((await app.request('/api/ready')).status, status);
    assert.equal((await app.request('/api/ready')).status, status);
  }
  const precision = { ...seed, generatedAt: '2026-12-12T00:00:00.123456+08:00' };
  await importSeedBundle(precision);
  const precise = snapshot();
  for (const generatedAt of ['2026-12-11T16:00:00.123455999Z', '2026-12-12T00:00:00.123+08:00']) {
    await assert.rejects(importSeedBundle({ ...seed, generatedAt }), /generatedAt/);
  }
  assert.deepEqual(snapshot(), precise);
  await importSeedBundle({ ...seed, generatedAt: '2026-12-11T16:00:00.123456000Z' });
  await importSeedBundle({ ...seed, generatedAt: '2026-12-11T16:00:00.123457Z' });
});
