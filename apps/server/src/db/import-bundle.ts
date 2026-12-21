import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { chronicleAchievements, chroniclePacks } from './chronicle.js';
import { storagePath } from '../env-file.js';
import { readSnapshot, describeInvalidSnapshot } from './seed-input.js';

export async function importSeedBundle(bundle: unknown, options: { check?: boolean } = {}) {
  const publisher = await import('./publication.js');
  return publisher.importSeedBundle(bundle, options);
}

if (import.meta.main) {
  z.config(z.locales.zhCN());
  let stage: string | undefined;
  let connection: Database.Database | undefined;
  try {
    const { values } = parseArgs({
      options: { file: { type: 'string', multiple: true }, check: { type: 'boolean' }, chronicle: { type: 'boolean' } },
    });
    const [file] = values.file ?? [];
    if (!file || values.file?.length !== 1)
      throw new Error('Usage: pnpm db:import --file <seed_bundle.json> [--check] [--chronicle]');
    const absolutePath = path.resolve(process.env.INIT_CWD || process.cwd(), file);
    const raw = readSnapshot(absolutePath);
    if (values.chronicle && raw && typeof raw === 'object' && !Array.isArray(raw)) {
      Object.assign(raw, { packs: chroniclePacks, achievements: chronicleAchievements });
    }
    const check = values.check ?? false;
    // This is a standalone CLI. Select the target before any module opens
    // the process-wide database. Never copy just the main file of a WAL DB.
    if (check) {
      stage = mkdtempSync(path.join(tmpdir(), 'hifuu-check-'));
      const copy = path.join(stage, 'preview.sqlite');
      const databasePath = storagePath('DATABASE_PATH');
      if (existsSync(databasePath)) {
        const source = new Database(databasePath, { readonly: true, fileMustExist: true });
        try {
          await source.backup(copy);
        } finally {
          source.close();
        }
      }
      process.env.DATABASE_PATH = copy;
    }
    connection = (await import('./client.js')).sqlite;
    const summary = await importSeedBundle(raw, { check });
    console.log(check ? '[db:import] Preview (rolled back)' : '[db:import] Imported', JSON.stringify(summary));
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error('[db:import]', error instanceof z.ZodError ? describeInvalidSnapshot(error) : error.message);
    process.exitCode = 1;
  } finally {
    connection?.close();
    if (stage) rmSync(stage, { recursive: true, force: true });
  }
}
