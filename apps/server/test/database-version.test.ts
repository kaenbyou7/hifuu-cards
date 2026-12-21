import { snapshotRows, snapshotStructure } from './helpers/snapshot.js';
import { additions, createV12Base } from '../src/db/v12.js';
import { registerVocabulary } from '../src/db/vocabulary.js';
import { SCHEMA_VERSION } from '../src/db/version.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { is } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { buildSyntheticSeedBundle, createIsolatedTestContext, writeSyntheticMedia } from './helpers/harness.js';

function run(database: string, ...args: string[]) {
  return spawnSync(process.execPath, ['--import', 'tsx', ...args], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    encoding: 'utf8',
    timeout: 15000,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_PATH: database,
      AVATARS_DIR: join(database, '..', 'avatars'),
      MEMES_DIR: join(database, '..', 'memes'),
      GROUP_PASSCODE: '',
    },
  });
}
const boot = ['--input-type=module', '-e', "import {createApp} from './src/app.ts'; await createApp()"];

test('startup, initialization and import reject non-current files before enabling WAL or rewriting rows', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hifuu-versions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const seed = join(dir, 'valid.json');
  writeFileSync(seed, JSON.stringify(buildSyntheticSeedBundle()));
  for (const version of [...Array.from({ length: SCHEMA_VERSION + 1 }, (_, index) => index), 99]) {
    const file = join(dir, `v${version}.sqlite`);
    const old = new Database(file);
    old.exec(
      `CREATE TABLE user_cards(quantity INTEGER); INSERT INTO user_cards VALUES (9); PRAGMA user_version=${version}`,
    );
    old.close();
    const before = readFileSync(file);
    const commands =
      version === SCHEMA_VERSION - 1 ? [boot, ['src/db/init.ts'], ['src/db/import-bundle.ts', '--file', seed]] : [boot];
    for (const command of commands) {
      const result = run(file, ...command);
      assert.equal(result.status, 1, result.stderr);
      assert.match(
        result.stderr,
        version === SCHEMA_VERSION ? /存档结构不完整/ : new RegExp(`不支持的 SQLite 存档版本 ${version}`),
      );
      assert.deepEqual(readFileSync(file), before);
    }
  }
});

test('CLI preview keeps an earlier v12 file intact and startup installs its missing steps without a republish', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hifuu-v12-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'v12.sqlite');
  const staged = join(dir, 'next.json');
  const seed = buildSyntheticSeedBundle();
  writeSyntheticMedia(dir, seed);
  writeFileSync(staged, JSON.stringify(seed));
  const earlier = new Database(file);
  createV12Base(earlier);
  earlier.pragma('user_version = 12');
  registerVocabulary(earlier);
  earlier
    .prepare("INSERT INTO catalog VALUES (1, ?, ?, ?, ?, '[]')")
    .run(seed.groupCode, seed.systemId, seed.generatedAt, 'a'.repeat(64));
  earlier.exec(`
    INSERT INTO members(uin,display_name) VALUES('m','M');
    INSERT INTO card_templates(id,serial,kind,member_uin,name,rarity,score) VALUES('c',1,'character','m','A','N',1);
    INSERT INTO pack_definitions(id,name,shelf,weights_json,starter_quantity) VALUES('old','Old','base','{"N":1}',1);
    INSERT INTO users(uin,display_name,pin_hash,created_at) VALUES('p','P','test',1);
    INSERT INTO user_packs VALUES('p','old',5);
  `);
  earlier.close();

  const before = readFileSync(file);
  const check = run(file, 'src/db/import-bundle.ts', '--check', '--file', staged);
  assert.equal(check.status, 0, check.stderr);
  assert.deepEqual(readFileSync(file), before);

  const start = run(
    file,
    '--input-type=module',
    '-e',
    "import { createApp } from './src/app.ts'; const app = await createApp(); if ((await app.request('/api/ready')).status !== 200) process.exitCode = 1",
  );
  assert.equal(start.status, 0, start.stderr);
  const upgraded = new Database(file, { readonly: true });
  t.after(() => upgraded.close());
  assert.equal(upgraded.pragma('user_version', { simple: true }), 12);
  assert.equal(upgraded.prepare('SELECT count(*) FROM schema_extensions').pluck().get(), additions.length);
  assert.deepEqual(upgraded.prepare('SELECT id, extra_json FROM card_templates').all(), [
    { id: 'c', extra_json: null },
  ]);
  assert.deepEqual(upgraded.prepare('SELECT * FROM user_packs').all(), [
    { user_uin: 'p', pack_id: 'old', quantity: 5 },
  ]);
});

test('fresh and populated current files reopen unchanged with both inventory guards and a covering pull index', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { sqlite, schema, tmpDir } = ctx;
  const empty = join(tmpDir, 'empty.sqlite');
  const initialize = () => {
    const result = run(empty, 'src/db/init.ts');
    assert.equal(result.status, 0, result.stderr);
    const db = new Database(empty, { readonly: true });
    try {
      assert.equal(db.prepare('SELECT count(*) FROM card_templates').pluck().get(), 0);
      return snapshotStructure(db);
    } finally {
      db.close();
    }
  };
  // Neither initialization nor restarting after a dry run can publish staged content.
  const staged = join(tmpDir, 'seed_bundle.json');
  writeFileSync(staged, Buffer.concat([Buffer.from('{"field":"'), Buffer.from([0xff]), Buffer.from('"}')]));
  const invalid = run(empty, 'src/db/import-bundle.ts', '--file', staged, '--check');
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /无效的 UTF-8/);
  writeFileSync(staged, `\uFEFF${JSON.stringify(ctx.seed)}`);
  writeFileSync(empty, '');
  const structure = initialize();
  const preview = run(empty, 'src/db/import-bundle.ts', '--file', staged, '--check');
  assert.equal(preview.status, 0, preview.stderr);
  const restarted = run(empty, ...boot);
  assert.equal(restarted.status, 0, restarted.stderr);
  assert.deepEqual(initialize(), structure);
  assert.deepEqual(snapshotStructure(sqlite), structure);
  assert.equal(sqlite.pragma('user_version', { simple: true }), SCHEMA_VERSION);
  assert.equal(sqlite.pragma('journal_mode', { simple: true }), 'wal');
  assert.equal(sqlite.pragma('synchronous', { simple: true }), 2);
  for (const table of Object.values(schema)) {
    if (!is(table, SQLiteTable)) continue;
    const config = getTableConfig(table);
    assert.equal(
      sqlite.prepare("SELECT strict FROM pragma_table_list WHERE schema='main' AND name=?").pluck().get(config.name),
      1,
      config.name,
    );
    const columns = sqlite.prepare('SELECT name FROM pragma_table_info(?) ORDER BY name').pluck().all(config.name);
    assert.deepEqual(columns, config.columns.map((c) => c.name).toSorted(), config.name);
    for (const { config: index } of config.indexes) {
      const actual = sqlite.prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno').pluck().all(index.name);
      if (index.name === 'idx_users_display_name') {
        assert.deepEqual(actual, ['display_name']);
        assert.equal(
          sqlite.prepare('SELECT coll FROM pragma_index_xinfo(?) WHERE key=1').pluck().get(index.name),
          'NOCASE',
        );
      } else {
        assert.deepEqual(
          actual,
          index.columns.map((c) => ('name' in c ? c.name : undefined)),
          index.name,
        );
      }
    }
  }
  const plan = sqlite.prepare('EXPLAIN QUERY PLAN SELECT count(*) FROM pull_logs WHERE user_uin = ?').get('fixture');
  assert.match(JSON.stringify(plan), /SEARCH pull_logs USING COVERING INDEX idx_pull_logs_user/);
  const { userUin, cookie } = await ctx.createPlayer('Restart');
  const cardId = ctx.seed.cards[0]!.id;
  for (const statement of [
    'UPDATE user_packs SET quantity = 1.5',
    'UPDATE users SET level = 0',
    'UPDATE users SET xp_cells = -1',
    'UPDATE users SET shards = 9007199254740992',
    'UPDATE members SET is_bot = 2',
    'UPDATE pack_definitions SET cards_per_pack = 0',
  ])
    assert.throws(() => sqlite.exec(statement), { code: /SQLITE_CONSTRAINT_(CHECK|DATATYPE)/ }, statement);
  assert.throws(
    () =>
      sqlite
        .prepare("INSERT INTO pull_logs(user_uin,pack_id,card_id,rarity,created_at) VALUES(?, 'missing', ?, ?, 1)")
        .run(userUin, cardId, ctx.seed.cards[0]!.rarity),
    { code: 'SQLITE_CONSTRAINT_FOREIGNKEY' },
  );
  assert.throws(
    () =>
      sqlite
        .prepare("INSERT INTO market_claims(user_uin,slot_id,pack_id,claimed_at) VALUES(?, 1, 'missing', 1)")
        .run(userUin),
    { code: 'SQLITE_CONSTRAINT_FOREIGNKEY' },
  );
  for (const statement of [
    "UPDATE card_templates SET kind = 'unsupported'",
    "UPDATE card_templates SET rarity = 'unsupported'",
    "UPDATE pack_definitions SET shelf = 'unsupported'",
  ])
    assert.throws(() => sqlite.exec(statement), { code: 'SQLITE_CONSTRAINT_FOREIGNKEY' }, statement);
  const insertCopy = sqlite.prepare(
    "INSERT INTO card_instances(code,card_id,owner_uin,created_at) VALUES('HF-TEST22',?,?,1)",
  );
  const unlock = sqlite.prepare('INSERT INTO user_cards(user_uin,card_id,first_obtained_at) VALUES(?,?,1)');
  assert.throws(() => unlock.run(userUin, cardId), /MISSING_CARD_COPY/);
  const incomplete = sqlite.transaction(() => {
    insertCopy.run(cardId, userUin);
    assert.equal(sqlite.prepare("SELECT 1 FROM card_instances WHERE code='HF-TEST22'").pluck().get(), 1);
  });
  // The FK waits for COMMIT so a first acquisition can create both rows.
  assert.throws(() => incomplete.immediate(), /FOREIGN KEY/);
  assert.equal(sqlite.inTransaction, false);
  assert.equal(sqlite.prepare("SELECT 1 FROM card_instances WHERE code='HF-TEST22'").get(), undefined);
  const [code, other] = await ctx.mintCopies(userUin, cardId, 2);
  assert.throws(
    // Both copies still exist, and neither may be dropped by cascading the unlock.
    () => sqlite.prepare('DELETE FROM user_cards WHERE user_uin=? AND card_id=?').run(userUin, cardId),
    /INVALID_PRINT_CHANGE/,
  );
  const withCode = sqlite.prepare('INSERT INTO card_instances(code,card_id,owner_uin,created_at) VALUES(?,?,?,1)');
  for (const invalidCode of ['HF-ABCDE', 'HF-2222222', 'hf-abcdef', 'HF-ABC01I', 'HF-222222\u0000X']) {
    assert.throws(() => withCode.run(invalidCode, cardId, userUin), { code: 'SQLITE_CONSTRAINT_CHECK' });
  }
  const count = sqlite.prepare('SELECT quantity FROM owned_cards WHERE user_uin=? AND card_id=?').pluck();
  assert.equal(count.get(userUin, cardId), 2);
  const ownedPlan = sqlite
    .prepare('EXPLAIN QUERY PLAN SELECT quantity FROM owned_cards WHERE user_uin=? AND card_id=?')
    .all(userUin, cardId);
  assert.match(
    JSON.stringify(ownedPlan),
    /COVERING INDEX idx_card_instances_owner_card \(owner_uin=\? AND card_id=\? AND salvaged_at=\?/,
  );
  // Inserting an unlock probes the deferred foreign key in the opposite
  // direction. Matching just the player would rescan their album per draw.
  const unlockPlan = sqlite
    .prepare('EXPLAIN QUERY PLAN INSERT INTO user_cards(user_uin,card_id,first_obtained_at) VALUES(?,?,1)')
    .all(userUin, cardId);
  assert.match(JSON.stringify(unlockPlan), /idx_card_instances_owner_card \(owner_uin=\? AND card_id=\?\)/);
  const activePlan = sqlite
    .prepare(
      'EXPLAIN QUERY PLAN SELECT code FROM available_card_instances WHERE owner_uin=? AND card_id=? ORDER BY created_at, code',
    )
    .all(userUin, cardId);
  assert.doesNotMatch(JSON.stringify(activePlan), /TEMP B-TREE/);
  const packed = await ctx.submit('/api/gifts/pack', {
    cookie,
    json: { intent: 'submit', cardId, instanceCode: other, requestId: crypto.randomUUID() },
  });
  assert.equal(packed.status, 201);
  assert.equal(count.get(userUin, cardId), 1);
  const snapshot = () => snapshotRows(sqlite);
  const before = snapshot();
  for (let i = 0; i < 2; i++) {
    const result = run(sqlite.name, ...boot);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(snapshot(), before);
    assert.deepEqual(snapshotStructure(sqlite), structure);
    assert.throws(() => sqlite.prepare('DELETE FROM card_instances WHERE code = ?').run(code), /LAST_CARD_COPY/);
    assert.throws(
      () => sqlite.prepare('UPDATE card_instances SET salvaged_at=1 WHERE code = ?').run(code),
      /LAST_CARD_COPY/,
    );
  }
  assert.deepEqual(sqlite.pragma('foreign_key_check'), []);
  for (const sql of [
    'CREATE TABLE stray(id INTEGER)',
    'DROP TRIGGER unlock_requires_copy',
    'DROP TRIGGER protect_last_card_instance_update',
    'DROP INDEX idx_user_cards_card; CREATE INDEX idx_user_cards_card ON user_cards(user_uin)',
    'DROP TRIGGER protect_last_card_instance_delete; CREATE TRIGGER protect_last_card_instance_delete BEFORE DELETE ON card_instances BEGIN SELECT 1; END',
    "UPDATE catalog SET system_id='retired-system'",
    'DELETE FROM catalog',
  ]) {
    sqlite.exec('BEGIN');
    try {
      sqlite.exec(sql);
      assert.throws(
        (await import('../src/db/client.js')).ensureSchema,
        /存档结构不完整|其他卡牌体系|未识别的对象|缺少数据集绑定/,
      );
    } finally {
      sqlite.exec('ROLLBACK');
    }
  }
});

test('the backup CLI only publishes a consistent catalog and cleans up failed staging directories', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hifuu-backup-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'source.sqlite');
  const destination = join(dir, 'backup');
  const backup = (...args: string[]) => run(file, 'src/db/backup.ts', ...args);
  const rejected = (reason: RegExp) => {
    const result = backup('--dir', destination);
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
    assert.equal(existsSync(destination), false);
    assert.equal(
      readdirSync(dir).some((name) => name.startsWith('.hifuu-backup-')),
      false,
    );
  };
  assert.equal(backup('--dir', destination, '--dir', destination).status, 1);
  new Database(file).close();
  rejected(/空库/);
  assert.equal(run(file, 'src/db/init.ts').status, 0);
  rejected(/尚未发布/);
  const source = new Database(file);
  try {
    source.pragma('foreign_keys=OFF');
    source.prepare("INSERT INTO sessions VALUES ('orphan','missing',2,1)").run();
    rejected(/校验失败/);
    source.prepare("DELETE FROM sessions WHERE id='orphan'").run();
  } finally {
    source.close();
  }
  const json = join(dir, 'seed.json');
  const seed = buildSyntheticSeedBundle();
  writeSyntheticMedia(dir, seed);
  writeFileSync(json, JSON.stringify(seed));
  assert.equal(run(file, 'src/db/import-bundle.ts', '--file', json).status, 0);
  const verified = backup('--dir', destination);
  assert.equal(verified.status, 0, verified.stderr);
  assert.ok(existsSync(join(destination, 'gacha.sqlite')));
});

test('the import CLI fails closed on ambiguous options and --check never publishes data', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hifuu-import-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const seed = buildSyntheticSeedBundle();
  writeSyntheticMedia(dir, seed);
  const file = join(dir, 'example.json');
  writeFileSync(file, JSON.stringify(seed));
  const db = join(dir, 'import.sqlite');
  const cli = (...args: string[]) => run(db, 'src/db/import-bundle.ts', ...args);
  const rows = () => {
    const handle = new Database(db, { readonly: true });
    try {
      return handle.prepare('SELECT count(*) FROM card_templates').pluck().get();
    } finally {
      handle.close();
    }
  };
  const preflight = cli('--check', '--file', file);
  assert.equal(preflight.status, 0, preflight.stderr);
  assert.match(preflight.stdout, /Preview/);
  assert.equal(existsSync(db), false);
  const empty = join(dir, 'absent', 'db.sqlite');
  const missing = run(empty, 'src/db/import-bundle.ts', '--check', '--file', file);
  assert.equal(missing.status, 1);
  assert.equal(existsSync(join(dir, 'absent')), false);
  assert.equal(run(db, 'src/db/init.ts').status, 0);
  for (const extra of [['--chekc'], ['--file', file], ['unexpected']]) {
    const result = cli('--file', file, ...extra);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(rows(), 0);
  }
  const privateText = 'synthetic-unpublished-fragment';
  for (const [source, expected] of [
    [`{"text":"${privateText}" "cards":[]}`, /JSON 语法错误.*第 1 行/],
    [`not-json-${privateText}`, /JSON 语法错误/],
    [
      JSON.stringify({ ...seed, [privateText]: true, cards: seed.cards.map((card) => ({ ...card, name: '' })) }),
      /\$\.cards\[0\]\.name/,
    ],
  ] as const) {
    writeFileSync(file, source);
    const rejected = cli('--file', file, '--check');
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, expected);
    assert(!rejected.stderr.includes(privateText));
    assert(rejected.stderr.trim().split('\n').length <= 14);
    assert.equal(rows(), 0);
  }
  writeFileSync(file, JSON.stringify({ ...seed, [privateText]: true }));
  const unknown = cli('--file', file);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /1 个未定义的字段/);
  assert(!unknown.stderr.includes(privateText));
  assert.equal(rows(), 0);
  writeFileSync(file, JSON.stringify(seed));
  const commit = cli('--file', file);
  assert.equal(commit.status, 0, commit.stderr);
  assert.equal(rows(), seed.cards.length);
  const writer = new Database(db);
  try {
    writer.pragma('wal_autocheckpoint=0');
    writer.prepare('UPDATE catalog SET group_code=?').run('another_group');
    writer.exec('BEGIN IMMEDIATE');
    const busy = cli('--file', file, '--check');
    assert.equal(busy.status, 1);
    assert.match(busy.stderr, /groupCode/);
    assert.ok(writer.inTransaction);
    writer.exec('ROLLBACK');
    writer.prepare('UPDATE catalog SET group_code=?').run(seed.groupCode);
    writer.exec('BEGIN IMMEDIATE');
    const concurrent = cli('--file', file, '--check');
    assert.equal(concurrent.status, 0, concurrent.stderr);
    assert.ok(writer.inTransaction);
  } finally {
    writer.close();
  }
});
