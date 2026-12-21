import type Database from 'better-sqlite3';

// SQLite refreshes its own sqlite_stat tables as the database grows.
// Compare all other objects, including the persistent AUTOINCREMENT sequence.
export function snapshotStructure(db: Database.Database) {
  return db.prepare("SELECT type, name, sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_stat*' ORDER BY name").all();
}

// Compare logical contents through rollback, restart and restore even if
// SQLite chooses a different scan order, including WITHOUT ROWID tables.
// Only for tiny isolated fixtures. Keep column names in assertion diffs.
export function snapshotRows(db: Database.Database) {
  const tables = db
    .prepare<[], string>(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_stat*' ORDER BY name",
    )
    .pluck()
    .all();
  return Object.fromEntries(
    tables.map((name) => {
      const select = `SELECT * FROM "${name.replaceAll('"', '""')}"`;
      const order = db
        .prepare(select)
        .columns()
        .map((_, i) => i + 1)
        .join(',');
      return [name, db.prepare(`${select} ORDER BY ${order}`).all()] as const;
    }),
  );
}
