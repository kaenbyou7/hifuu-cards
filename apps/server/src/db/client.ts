import fs from 'node:fs';
import path from 'node:path';
import { prepareSchema, isEmptyDatabase } from './structure.js';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { env } from '../env.js';
import * as schema from './schema.js';

function openDatabase() {
  fs.mkdirSync(path.dirname(env.databasePath), { recursive: true });
  // Check existing files before opening a writer or changing persistent journal mode.
  if (fs.existsSync(env.databasePath)) {
    const existing = new Database(env.databasePath, { readonly: true });
    try {
      isEmptyDatabase(existing);
    } finally {
      existing.close();
    }
  }
  const connection = new Database(env.databasePath);
  connection.pragma('busy_timeout = 5000');
  connection.pragma('journal_mode = WAL');
  // Sync each acknowledged inventory change and receipt, including between WAL checkpoints.
  connection.pragma('synchronous = FULL');
  connection.pragma('foreign_keys = ON');
  connection.pragma('recursive_triggers = ON');
  return connection;
}

export const sqlite = openDatabase();
export const db = drizzle(sqlite, { schema });

// Application startup, db:init and import all use this single entry point (ADR-002).
export function ensureSchema(createMediaDirectories = true): void {
  if (createMediaDirectories) {
    fs.mkdirSync(env.avatarsDir, { recursive: true });
    fs.mkdirSync(env.memesDir, { recursive: true });
  }
  prepareSchema(sqlite);
}
