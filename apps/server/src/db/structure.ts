import { ACTIVE_CARD_SYSTEM } from '@hifuu/shared';
import { additions, createV12Base, extendV12 } from './v12.js';
import { checkVocabulary } from './vocabulary.js';
import Database from 'better-sqlite3';
import { SCHEMA_VERSION, UnsupportedDatabaseVersion } from './version.js';

// Derive the expected definitions from the same DDL as a fresh file. Matching
// names alone would accept a no-op trigger or an index over the wrong columns.
function readDefinitions(connection: Database.Database) {
  const rows = connection
    .prepare(`SELECT type, name, sql FROM sqlite_schema
    WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*'`)
    .all() as Array<{ type: string; name: string; sql: string }>;
  return new Map(rows.map(({ type, name, sql }) => [`${type}:${name}`, sql.replace(/\s+/g, ' ')]));
}

const expected = new Map<number, Map<string, string>>();
function expectedDefinitions(revision: number) {
  const cached = expected.get(revision);
  if (cached) return cached;
  const reference = new Database(':memory:');
  try {
    createV12Base(reference);
    extendV12(reference, 0, revision);
    const definitions = readDefinitions(reference);
    expected.set(revision, definitions);
    return definitions;
  } finally {
    reference.close();
  }
}

// Inspect without writing. A missing object is only an unapplied addition
// when the recorded prefix and the entire earlier schema both agree.
function inspect(connection: Database.Database): number | null {
  const version = connection.pragma('user_version', { simple: true });
  if (
    version === 0 &&
    !connection.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get() &&
    connection.pragma('application_id', { simple: true }) === 0
  )
    return null;
  if (version !== SCHEMA_VERSION) {
    throw new UnsupportedDatabaseVersion(Number(version));
  }
  const actual = readDefinitions(connection);
  if (actual.get('table:schema_extensions') !== expectedDefinitions(0).get('table:schema_extensions'))
    throw new Error('SQLite 存档结构不完整，缺少扩展记录');
  const steps = connection
    .prepare<[], { step: number; name: string }>('SELECT step, name FROM schema_extensions ORDER BY step')
    .all();
  if (steps.some(({ step, name }, index) => step !== index + 1 || additions[index]?.name !== name))
    throw new Error('SQLite 存档扩展记录不连续或需要更新的程序');
  const definitions = expectedDefinitions(steps.length);
  for (const [name, definition] of definitions) {
    if (actual.get(name) !== definition) throw new Error(`SQLite 存档结构不完整或与当前版本不匹配 ${name}`);
  }
  if (actual.size !== definitions.size) throw new Error('SQLite 存档结构包含未识别的对象');
  const binding = connection
    .prepare<[], { system: string }>('SELECT system_id AS system FROM catalog WHERE id=1')
    .get();
  if (
    !binding &&
    connection
      .prepare(`
    SELECT 1 FROM card_templates UNION ALL SELECT 1 FROM pack_definitions
    UNION ALL SELECT 1 FROM members UNION ALL SELECT 1 FROM users LIMIT 1
  `)
      .get()
  )
    throw new Error('存档缺少数据集绑定');
  if (binding && binding.system !== ACTIVE_CARD_SYSTEM.id)
    throw new Error(`存档包含其他卡牌体系，只接受 ${ACTIVE_CARD_SYSTEM.id}。`);
  checkVocabulary(connection);
  return steps.length;
}

export function isEmptyDatabase(connection: Database.Database) {
  return connection.transaction(() => inspect(connection) === null)();
}

export function prepareSchema(connection: Database.Database) {
  connection
    .transaction(() => {
      const revision = inspect(connection);
      if (revision === additions.length) return;
      if (revision === null) {
        createV12Base(connection);
        connection.pragma(`user_version = ${SCHEMA_VERSION}`);
      }
      extendV12(connection, revision ?? 0, additions.length);
      if (inspect(connection) !== additions.length) throw new Error('SQLite 存档扩展未完成');
    })
    .immediate();
}
