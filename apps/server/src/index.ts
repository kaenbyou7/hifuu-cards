import { writeSync } from 'node:fs';
import { SCHEMA_VERSION, UnsupportedDatabaseVersion } from './db/version.js';

// Install before loading the environment or opening SQLite. Either can fail
// with an error containing paths, SQL or configuration values. Never resume
// application work after a fatal error or rely on pending asynchronous I/O.
function fatal(event: string, error: unknown): never {
  try {
    const version =
      error instanceof UnsupportedDatabaseVersion && Number.isInteger(error.version)
        ? { databaseVersion: error.version, expectedVersion: SCHEMA_VERSION }
        : undefined;
    writeSync(2, `${JSON.stringify({ level: 'fatal', event, ...version })}\n`);
  } finally {
    process.exit(1);
  }
}

process.once('uncaughtException', (error, origin) => fatal(origin, error));
process.once('unhandledRejection', (error) => fatal('unhandledRejection', error));
await import('./server.js');
