import { readStamp, type ReadStamp } from '../db/read-stamp.js';
import { sqlite } from '../db/client.js';

// Connection-local change sets have the lifetime of the two caches. SQLite
// rolls back the marks with the mutation, including writes made through SQL
// directly. Nothing in the save file or the import CLI depends on a cache.
// Unlocks are permanent for the life of an account. Duplicates, gifts held
// in escrow and salvage affect ranking but leave the ownership rate alone.
const markPlayer = (row: 'OLD' | 'NEW') => `
    INSERT INTO changed_players VALUES (${row}.owner_uin) ON CONFLICT DO NOTHING;
  `;
const markCard = (row: 'OLD' | 'NEW') => `
    INSERT INTO changed_cards VALUES (${row}.card_id) ON CONFLICT DO NOTHING;
  `;

let tracking = false;
function trackInventory() {
  if (tracking) return;
  sqlite.exec(`
    CREATE TEMP TABLE changed_players (id TEXT PRIMARY KEY) WITHOUT ROWID;
    CREATE TEMP TABLE changed_cards (id TEXT PRIMARY KEY) WITHOUT ROWID;
    CREATE TEMP TRIGGER public_stats_unlock AFTER INSERT ON main.user_cards
      BEGIN ${markCard('NEW')} END;
    CREATE TEMP TRIGGER public_stats_forget AFTER DELETE ON main.user_cards
      BEGIN ${markCard('OLD')} END;
    CREATE TEMP TRIGGER public_stats_pack AFTER INSERT ON main.gift_codes
      BEGIN INSERT INTO changed_players VALUES (NEW.sender_uin) ON CONFLICT DO NOTHING; END;
    CREATE TEMP TRIGGER public_stats_release AFTER UPDATE OF status ON main.gift_codes
      BEGIN INSERT INTO changed_players VALUES (OLD.sender_uin) ON CONFLICT DO NOTHING; END;
    CREATE TEMP TRIGGER public_stats_remove_gift AFTER DELETE ON main.gift_codes WHEN OLD.status='active'
      BEGIN INSERT INTO changed_players VALUES (OLD.sender_uin) ON CONFLICT DO NOTHING; END;
    CREATE TEMP TRIGGER public_stats_mint AFTER INSERT ON main.card_instances
      BEGIN ${markPlayer('NEW')} END;
    CREATE TEMP TRIGGER public_stats_remove AFTER DELETE ON main.card_instances
      BEGIN ${markPlayer('OLD')} END;
    CREATE TEMP TRIGGER public_stats_move
      AFTER UPDATE OF owner_uin, card_id, salvaged_at ON main.card_instances
      BEGIN ${markPlayer('OLD')} ${markPlayer('NEW')} END;
  `);
  tracking = true;
}

type Changes = 'changed_players' | 'changed_cards';

// A different SQLite connection (e.g. the seed importer) cannot populate these
// temporary tables. Rebuild from the current read snapshot after such a commit.
// Consume private data in that same snapshot but never place it in the cache.
export function publicAggregate<T>(changes: Changes, load: (previous: T | undefined, changed: readonly string[]) => T) {
  let cache: { stamp: ReadStamp; value: T } | undefined;
  return function read<R>(consume: (value: T) => R): R {
    if (sqlite.inTransaction) return consume(load(undefined, []));
    trackInventory();
    const loaded = sqlite.transaction(() => {
      const stamp = readStamp();
      const known =
        cache && cache.stamp.external === stamp.external && cache.stamp.fingerprint === stamp.fingerprint
          ? cache
          : undefined;
      if (known?.stamp.local === stamp.local) return { next: known, result: consume(known.value) };
      const dirty = sqlite.prepare<[], string>(`SELECT id FROM temp.${changes}`).pluck().all();
      const value = load(known?.value, dirty);
      if (dirty.length) sqlite.exec(`DELETE FROM temp.${changes}`);
      const next = { value, stamp: readStamp() };
      return { next, result: consume(next.value) };
    })();
    cache = loaded.next;
    return loaded.result;
  };
}
