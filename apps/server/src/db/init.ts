import { SCHEMA_VERSION } from './version.js';
import { ensureSchema, sqlite } from './client.js';
import { env } from '../env.js';

ensureSchema();
const mode = sqlite.pragma('journal_mode', { simple: true });
console.log(`[db:init] Schema v${SCHEMA_VERSION} ready at ${env.databasePath} (journal_mode=${String(mode)})`);
sqlite.close();
