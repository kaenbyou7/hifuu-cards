import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACTIVE_CARD_SYSTEM, ACTIVE_SYSTEM_LOOKUP, CardAppearanceSchema, SeedBundleSchema } from '@hifuu/shared';
import { exportDemo } from './demo/export.js';

test('export a standalone synthetic catalog and media, refusing to mix with existing files', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hifuu-example-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const seed = exportDemo(dir);
  assert.deepEqual(readdirSync(dir).toSorted(), ['avatars', 'memes', 'seed_bundle.json', 'seed_bundle.schema.json']);
  const schema = JSON.parse(readFileSync(join(dir, 'seed_bundle.schema.json'), 'utf8'));
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  const { cards, packs } = schema.properties;
  assert.deepEqual(
    cards.items.properties.kind.enum,
    ACTIVE_CARD_SYSTEM.kinds.map(({ id }) => id),
  );
  assert.deepEqual(packs.items.properties.weights.propertyNames.enum, ACTIVE_SYSTEM_LOOKUP.rarityCodes);
  assert.equal(cards.items.properties.archive.additionalProperties, false);
  assert.equal(cards.items.properties.archive.properties.dialogue.items.properties.text.minLength, 1);
  const input = readFileSync(seed, 'utf8');
  assert.throws(() => exportDemo(dir), /空的导出目录/);
  assert.equal(readFileSync(seed, 'utf8'), input);
  const bundle = SeedBundleSchema.parse(JSON.parse(input));
  for (const voice of ['hifuu', 'akyuu', 'omikuji', 'zun'] as const) {
    const lines = bundle.cards.map((card) => card.archive?.commentaries?.[voice]);
    assert.ok(lines.every(Boolean));
    assert.equal(new Set(lines).size, lines.length);
  }
  assert.deepEqual(
    new Set(bundle.cards.flatMap(({ appearance }) => appearance?.composition ?? [])),
    new Set(CardAppearanceSchema.shape.composition.unwrap().options),
  );
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_PATH: join(dir, 'test.sqlite'),
    AVATARS_DIR: join(dir, 'avatars'),
    MEMES_DIR: join(dir, 'memes'),
  });
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const { sqlite } = await import('../src/db/client.js');
  try {
    const preview = await importSeedBundle(bundle, { check: true });
    assert.equal(preview.changes?.added.length, bundle.cards.length);
    assert.equal(sqlite.prepare('SELECT count(*) FROM catalog').pluck().get(), 0);
    const applied = await importSeedBundle(bundle);
    assert.equal(applied.fingerprint, preview.fingerprint);
    assert.equal(applied.media, readdirSync(join(dir, 'avatars')).length + readdirSync(join(dir, 'memes')).length);
    assert.equal(sqlite.prepare('SELECT count(*) FROM users').pluck().get(), 0);
  } finally {
    sqlite.close();
  }
});
