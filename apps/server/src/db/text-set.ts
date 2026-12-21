import { sql } from 'drizzle-orm';

// One bound parameter, even when a catalog or inventory exceeds SQLite's
// variable limit. Use as the right-hand side of IN or NOT IN.
export function textSet(values: readonly string[]) {
  return sql`(SELECT value FROM json_each(${JSON.stringify(values)}))`;
}
