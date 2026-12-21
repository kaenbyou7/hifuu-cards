import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { benchmarkScale, flag, makeCatalog, scaleOptions } from './scale-fixture.js';
import { buildSyntheticSeedBundle, writeSyntheticMedia } from '../helpers/harness.js';

const { values } = parseArgs({ options: { ...scaleOptions, retire: flag } });
const scale = benchmarkScale(values);
const dir = mkdtempSync(join(tmpdir(), 'hifuu-import-bench-'));
const seedPath = join(dir, 'seed_bundle.json');
const database = join(dir, 'gacha.sqlite');

function measure(operation: 'publish' | 'preview' | 'update', expectedCards = scale.cards) {
  const args = [
    '--max-old-space-size=512',
    '--import',
    './test/bench/rss.mjs',
    'dist/db/import-bundle.js',
    '--file',
    seedPath,
  ];
  if (operation === 'preview') args.push('--check');
  const start = performance.now();
  const result = spawnSync(process.execPath, args, {
    env: {
      NODE_ENV: 'test',
      DATABASE_PATH: database,
      AVATARS_DIR: join(dir, 'avatars'),
      MEMES_DIR: join(dir, 'memes'),
    },
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const durationMs = Math.round(performance.now() - start);
  assert.equal(result.status, 0, result.stderr.slice(-1500));
  const summary = JSON.parse(result.stdout.slice(result.stdout.indexOf('{')));
  const stats = JSON.parse(result.stderr.trim().split('\n').at(-1) ?? '');
  assert.equal(summary.cards, expectedCards);
  assert.equal(summary.media, scale.members + 1);
  console.log(JSON.stringify({ operation, durationMs, ...stats }));
  return summary;
}

function verify(fingerprint: string) {
  const db = new Database(database, { readonly: true });
  try {
    assert.equal(db.prepare('SELECT fingerprint FROM catalog').pluck().get(), fingerprint);
    assert.equal(db.pragma('quick_check', { simple: true }), 'ok');
    assert.deepEqual(db.pragma('foreign_key_check'), []);
  } finally {
    db.close();
  }
}

try {
  const seed = makeCatalog(scale);
  seed.members.forEach((member, i) => {
    member.avatarPath ??= `sample-${i}.webp`;
  });
  let messages = 0;
  seed.cards.forEach((card, i) => {
    if (i === 0 || i % 100 !== 0) return;
    card.archive = {
      dialogue: Array.from({ length: 64 }, (_, n) => ({
        sender: `观测员 ${n}`,
        text: `第 ${++messages} 次观测 · ${'听见回声了吗？🪶 「雪」\\#@% < & > '.repeat(4)}`,
        avatarPath: seed.members[n]?.avatarPath ?? undefined,
      })),
    };
  });
  writeSyntheticMedia(dir, seed);
  writeFileSync(seedPath, JSON.stringify(seed));
  console.log(
    JSON.stringify({
      members: scale.members,
      cards: scale.cards,
      varied: scale.varied,
      extraLines: messages,
      seedBytes: statSync(seedPath).size,
    }),
  );
  const first = measure('publish');
  verify(first.fingerprint);
  const updated: string[] = [];
  seed.cards.forEach((card, i) => {
    if (i % 1000 !== 0) return;
    card.summary += '・改';
    updated.push(card.id);
  });
  writeFileSync(seedPath, JSON.stringify(seed));
  const preview = measure('preview');
  assert.notEqual(preview.fingerprint, first.fingerprint);
  assert.deepEqual(preview.changes.updated.toSorted(), updated.toSorted());
  verify(first.fingerprint);
  const second = measure('update');
  assert.equal(second.fingerprint, preview.fingerprint);
  verify(second.fingerprint);
  if (values.retire) {
    const sample = buildSyntheticSeedBundle();
    sample.groupCode = seed.groupCode;
    const kept = sample.cards.length;
    const retired = seed.cards.slice(kept).map(({ id }) => id);
    console.log(JSON.stringify({ kept, retired: retired.length }));
    writeFileSync(seedPath, JSON.stringify(sample));
    const beforeRetirement = measure('preview', kept);
    assert.deepEqual(beforeRetirement.changes.retired.toSorted(), retired.toSorted());
    verify(second.fingerprint);
    const afterRetirement = measure('update', kept);
    assert.equal(afterRetirement.fingerprint, beforeRetirement.fingerprint);
    verify(afterRetirement.fingerprint);
    const replay = measure('preview', kept);
    assert.equal(replay.fingerprint, afterRetirement.fingerprint);
    assert.deepEqual(replay.changes.retired, []);
    assert.deepEqual(replay.changes.updated, []);
    verify(afterRetirement.fingerprint);
  }
  console.log(JSON.stringify({ databaseBytes: statSync(database).size, changed: updated.length }));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
