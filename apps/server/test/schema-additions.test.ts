import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { ACTIVE_CARD_SYSTEM } from '@hifuu/shared';
import { isEmptyDatabase, prepareSchema } from '../src/db/structure.js';
import { additions, createV12Base, extendV12 } from '../src/db/v12.js';
import { registerVocabulary } from '../src/db/vocabulary.js';
import { snapshotRows, snapshotStructure } from './helpers/snapshot.js';

// Locks released definitions independently of the live schema builder.
// Append a fingerprint for each new addition, never regenerate old entries.
const released = [
  '147aa8d60c826cbd8baa747ce77ac3dd7122742f6b8b69e51ec955bae50a2a61',
  'b4580f42c6a3a7cbf1001d30157d47d9867fdbd54a832e529fee3451cf7bcaf3',
];

test('released v12 storage layouts stay readable when code or catalog rules change', (t) => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  createV12Base(db);
  db.pragma('user_version = 12');
  assert.equal(released.length, additions.length + 1);
  for (const [i, digest] of released.entries()) {
    if (i) extendV12(db, i - 1, i);
    const rows = db
      .prepare<[], { type: string; name: string; sql: string }>(
        "SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' ORDER BY type,name",
      )
      .all()
      .map(({ type, name, sql }) => [type, name, sql.replace(/\s+/g, ' ')]);
    assert.equal(createHash('sha256').update(JSON.stringify(rows)).digest('hex'), digest, `v12 step ${i}`);
    assert.equal(isEmptyDatabase(db), false);
  }
});

function populatedBase() {
  const db = new Database(':memory:');
  createV12Base(db);
  db.pragma('user_version = 12');
  db.prepare("INSERT INTO catalog VALUES (1,'test',?,'2026-12-21','sample','{}')").run(ACTIVE_CARD_SYSTEM.id);
  db.exec(`
   INSERT INTO card_kinds VALUES('character');
   INSERT INTO rarity_codes VALUES('N');
   INSERT INTO users(uin,display_name,pin_hash,created_at,shards,pity_soft) VALUES('p','A','test',1,17,9);
   INSERT INTO members(uin,display_name) VALUES('m','M');
   INSERT INTO card_templates(id,serial,kind,member_uin,name,rarity,score) VALUES('c',1,'character','m','A','N',93);
   BEGIN;
   INSERT INTO card_instances(code,card_id,owner_uin,created_at) VALUES('HF-222222','c','p',9);
   INSERT INTO user_cards(user_uin,card_id,is_favorite,first_obtained_at) VALUES('p','c',1,9);
   INSERT INTO mutation_results VALUES('p','test','operation','[]','{}',1);
   COMMIT;
 `);
  return db;
}

test('a populated v12 prefix is extended atomically, preserving the account, its unlock, copy and receipt', (t) => {
  const db = populatedBase();
  const empty = new Database(':memory:');
  t.after(() => {
    db.close();
    empty.close();
  });
  const before = snapshotRows(db);
  const base = snapshotStructure(db);
  assert.equal(isEmptyDatabase(db), false);
  assert.deepEqual(snapshotStructure(db), base);
  // Force an error after DDL ran but before the extension can be marked complete.
  const exec = db.exec.bind(db);
  const fault = t.mock.method(db, 'exec', (statement: string) => {
    exec(statement);
    throw new Error('fail after DDL');
  });
  assert.throws(() => prepareSchema(db), /fail after DDL/);
  fault.mock.restore();
  assert.deepEqual(snapshotStructure(db), base);
  assert.deepEqual(snapshotRows(db), before);
  prepareSchema(db);
  prepareSchema(empty);
  assert.equal(db.pragma('user_version', { simple: true }), 12);
  assert.deepEqual(snapshotStructure(db), snapshotStructure(empty));
  const after = snapshotRows(db);
  for (const name of ['users', 'user_cards', 'card_instances', 'mutation_results', 'catalog', 'members'])
    assert.deepEqual(after[name], before[name]);
  assert.deepEqual(after.card_templates, [{ ...(before.card_templates![0] as object), extra_json: null }]);
  assert.deepEqual(
    db.prepare('SELECT name FROM schema_extensions ORDER BY step').pluck().all(),
    additions.map((s) => s.name),
  );
  assert.deepEqual(db.pragma('foreign_key_check'), []);
  const changes = () => db.prepare('SELECT total_changes()').pluck().get();
  const old = changes();
  prepareSchema(db);
  assert.equal(changes(), old);
  assert.deepEqual(snapshotRows(db), after);
});

test('v12 does not repair damaged objects or guess at foreign extension history', (t) => {
  const db = populatedBase();
  t.after(() => db.close());
  prepareSchema(db);
  for (const invalid of [
    'DELETE FROM schema_extensions',
    "UPDATE schema_extensions SET name='another-branch' WHERE step=1",
    "INSERT INTO schema_extensions VALUES(10000,'future')",
    'DROP INDEX idx_card_templates_extra',
    'DROP TRIGGER protect_extra_copy',
    'ALTER TABLE users ADD COLUMN foreign_change TEXT',
  ]) {
    db.exec('BEGIN');
    try {
      db.exec(invalid);
      const structure = snapshotStructure(db);
      const rows = snapshotRows(db);
      assert.throws(() => prepareSchema(db), /存档结构|存档扩展/);
      assert.deepEqual(snapshotStructure(db), structure);
      assert.deepEqual(snapshotRows(db), rows);
    } finally {
      db.exec('ROLLBACK');
    }
  }
});

test('a richer build registers more allowed values without replacing any v12 storage object', (t) => {
  const db = populatedBase();
  t.after(() => db.close());
  prepareSchema(db);
  const structure = snapshotStructure(db);
  assert.throws(() => db.exec("UPDATE card_templates SET rarity='L'"), { code: 'SQLITE_CONSTRAINT_FOREIGNKEY' });
  registerVocabulary(db);
  registerVocabulary(db);
  db.exec("UPDATE card_templates SET rarity='L'");
  assert.deepEqual(snapshotStructure(db), structure);
  assert.equal(isEmptyDatabase(db), false);
  db.exec("INSERT INTO pack_shelves VALUES('newer-build')");
  assert.throws(() => prepareSchema(db), /不支持存档中的 pack_shelves/);
});
