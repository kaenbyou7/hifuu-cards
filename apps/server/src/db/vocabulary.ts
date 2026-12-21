import type Database from 'better-sqlite3';
import { ACTIVE_CARD_SYSTEM, RARITIES, SHELF_TIERS } from '@hifuu/shared';

// These names and their values come from the build. Snapshot authors cannot
// register new codes. Retired cards and historical pulls retain their keys.
const vocabulary: Readonly<Record<string, readonly string[]>> = {
  card_kinds: ACTIVE_CARD_SYSTEM.kinds.map((kind) => kind.id),
  rarity_codes: RARITIES,
  pack_shelves: SHELF_TIERS,
};

export function registerVocabulary(connection: Database.Database) {
  for (const [table, codes] of Object.entries(vocabulary)) {
    const add = connection.prepare(`INSERT INTO ${table}(code) VALUES (?) ON CONFLICT(code) DO NOTHING`);
    for (const code of codes) add.run(code);
  }
}

export function checkVocabulary(connection: Database.Database) {
  for (const [table, codes] of Object.entries(vocabulary)) {
    const stored = connection.prepare<[], string>(`SELECT code FROM ${table}`).pluck().all();
    if (stored.some((code) => !codes.includes(code))) throw new Error(`当前程序不支持存档中的 ${table} 取值`);
  }
}
