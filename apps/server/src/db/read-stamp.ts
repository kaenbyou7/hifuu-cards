import type { Statement } from 'better-sqlite3';
import { sqlite } from './client.js';

// Compare only on this connection. data_version observes other writers,
// total_changes observes this writer. Read inside the transaction that
// consumes the catalog so its fingerprint belongs to the same snapshot.
export type ReadStamp = { local: number; external: number; fingerprint: string | null };
let stampQuery: Statement<[], ReadStamp> | undefined;
export function readStamp(): ReadStamp {
  stampQuery ??= sqlite.prepare<[], ReadStamp>(`
    SELECT total_changes() AS local, data_version AS external,
      (SELECT fingerprint FROM catalog WHERE id=1) AS fingerprint
    FROM pragma_data_version
  `);
  const stamp = stampQuery.get();
  if (!stamp) throw new Error('Could not read SQLite version');
  return stamp;
}
