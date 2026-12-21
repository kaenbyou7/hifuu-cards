import { getSystemErrorMap } from 'node:util';
import Database from 'better-sqlite3';
import { ZodError } from 'zod';
import { env } from './env.js';

// A driver or filesystem error can include bound values, media filenames
// and its entire cause chain. Log only the failure category at runtime.
// Exercise the production path with the isolated server fixtures as well.
export function diagnostic(error: unknown) {
  if (env.NODE_ENV === 'development') return error;

  for (const cause of [error, error instanceof Error ? error.cause : undefined]) {
    if (cause instanceof Database.SqliteError) return cause.code;
    if (cause instanceof Error && 'errno' in cause && typeof cause.errno === 'number') {
      return getSystemErrorMap().get(cause.errno)?.[0] ?? 'SYSTEM_ERROR';
    }
  }
  if (error instanceof ZodError) return 'CONTRACT_ERROR';
  if (error instanceof TypeError) return 'TYPE_ERROR';
  if (error instanceof SyntaxError) return 'SYNTAX_ERROR';
  if (error instanceof RangeError) return 'RANGE_ERROR';
  return 'UNEXPECTED_ERROR';
}
