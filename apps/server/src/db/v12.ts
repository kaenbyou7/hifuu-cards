import type Database from 'better-sqlite3';

// Persistent storage contract. Keep this baseline independent of live game
// constants. Validate content limits at publication, never in generated DDL.
export function createV12Base(connection: Database.Database): void {
  const instancePattern = `HF-${'[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]'.repeat(6)}`;
  connection.exec(`
    CREATE TABLE schema_extensions (
      step INTEGER PRIMARY KEY CHECK (step >= 1),
      name TEXT UNIQUE NOT NULL
    ) STRICT;

    CREATE TABLE catalog (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      group_code TEXT NOT NULL,
      system_id TEXT NOT NULL,
      generated_at TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      media_json TEXT NOT NULL
    ) STRICT;

    CREATE TABLE card_kinds (code TEXT PRIMARY KEY NOT NULL) STRICT, WITHOUT ROWID;
    CREATE TABLE rarity_codes (code TEXT PRIMARY KEY NOT NULL) STRICT, WITHOUT ROWID;
    CREATE TABLE pack_shelves (code TEXT PRIMARY KEY NOT NULL) STRICT, WITHOUT ROWID;

    CREATE TABLE members (
      uin TEXT PRIMARY KEY NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      is_bot INTEGER NOT NULL DEFAULT 0 CHECK (is_bot IN (0,1)),
      avatar_path TEXT,
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
    ) STRICT;

    CREATE TABLE card_templates (
      id TEXT PRIMARY KEY NOT NULL,
      serial INTEGER NOT NULL UNIQUE CHECK (serial > 0),
      kind TEXT NOT NULL REFERENCES card_kinds(code),
      is_member_card INTEGER NOT NULL DEFAULT 0 CHECK (is_member_card IN (0,1)),
      member_uin TEXT NOT NULL REFERENCES members(uin),
      co_owner_uins_json TEXT NOT NULL DEFAULT '[]',
      name TEXT NOT NULL,
      subtitle TEXT,
      summary TEXT NOT NULL DEFAULT '',
      rarity TEXT NOT NULL REFERENCES rarity_codes(code),
      score INTEGER NOT NULL,
      media_path TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      search_text TEXT NOT NULL DEFAULT '',
      appearance_json TEXT NOT NULL DEFAULT '{}',
      unlock_hint TEXT,
      event_id TEXT,
      archive_json TEXT NOT NULL DEFAULT '{}',
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
    ) STRICT;
    CREATE INDEX idx_card_templates_member ON card_templates(member_uin);
    CREATE INDEX idx_card_templates_kind ON card_templates(kind);
    CREATE INDEX idx_card_templates_rarity ON card_templates(rarity);

    CREATE TABLE pack_definitions (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      shelf TEXT NOT NULL REFERENCES pack_shelves(code),
      cards_per_pack INTEGER NOT NULL DEFAULT 5 CHECK (cards_per_pack >= 1),
      weights_json TEXT NOT NULL,
      filter_json TEXT NOT NULL DEFAULT '{}',
      appearance_json TEXT NOT NULL DEFAULT '{}',
      is_free_base INTEGER NOT NULL DEFAULT 0 CHECK (is_free_base IN (0,1)),
      starter_quantity INTEGER NOT NULL CHECK (starter_quantity >= 0),
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
    ) STRICT;

    CREATE TABLE member_bonds (
      uin_a TEXT NOT NULL REFERENCES members(uin),
      uin_b TEXT NOT NULL REFERENCES members(uin),
      weight REAL NOT NULL DEFAULT 0 CHECK (weight >= 0),
      PRIMARY KEY (uin_a, uin_b)
    ) STRICT;

    CREATE TABLE keyword_index (
      keyword TEXT NOT NULL,
      card_id TEXT NOT NULL REFERENCES card_templates(id),
      PRIMARY KEY (keyword, card_id)
    ) STRICT;

    CREATE TABLE achievements (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      icon TEXT NOT NULL,
      rule_json TEXT NOT NULL,
      reward_pack_id TEXT NOT NULL REFERENCES pack_definitions(id),
      reward_pack_count INTEGER NOT NULL CHECK (reward_pack_count >= 1),
      reward_shards INTEGER NOT NULL CHECK (reward_shards >= 0),
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
    ) STRICT;

    CREATE TABLE users (
      uin TEXT PRIMARY KEY NOT NULL,
      display_name TEXT NOT NULL,
      pin_hash TEXT NOT NULL,
      level INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1),
      xp_cells INTEGER NOT NULL DEFAULT 0 CHECK (xp_cells >= 0),
      chests INTEGER NOT NULL DEFAULT 0 CHECK (chests >= 0),
      base_spent INTEGER NOT NULL DEFAULT 0 CHECK (base_spent >= 0),
      pity_soft INTEGER NOT NULL DEFAULT 0 CHECK (pity_soft >= 0),
      pity_hard INTEGER NOT NULL DEFAULT 0 CHECK (pity_hard >= 0),
      shards INTEGER NOT NULL DEFAULT 0 CHECK (shards BETWEEN 0 AND ${Number.MAX_SAFE_INTEGER}),
      base_regen_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    ) STRICT;

    CREATE UNIQUE INDEX idx_users_display_name ON users(display_name COLLATE NOCASE);

    CREATE TABLE sessions (
      id TEXT PRIMARY KEY NOT NULL,
      user_uin TEXT NOT NULL REFERENCES users(uin) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX idx_sessions_user ON sessions(user_uin);
    CREATE INDEX idx_sessions_expiry ON sessions(expires_at);

    CREATE TABLE user_cards (
      user_uin TEXT NOT NULL REFERENCES users(uin) ON DELETE CASCADE,
      card_id TEXT NOT NULL REFERENCES card_templates(id),
      is_favorite INTEGER NOT NULL DEFAULT 0 CHECK (is_favorite IN (0,1)),
      first_obtained_at INTEGER NOT NULL,
      PRIMARY KEY (user_uin, card_id)
    ) STRICT, WITHOUT ROWID;

    CREATE INDEX idx_user_cards_card ON user_cards(card_id);

    CREATE TABLE card_instances (
      code TEXT PRIMARY KEY NOT NULL CHECK (instr(code,char(0)) = 0 AND code GLOB '${instancePattern}'),
      card_id TEXT NOT NULL,
      owner_uin TEXT NOT NULL,
      obtained_via TEXT NOT NULL DEFAULT 'pull' CHECK (obtained_via IN ('pull','gift')),
      salvaged_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY(owner_uin, card_id) REFERENCES user_cards(user_uin, card_id)
        ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
    ) STRICT;
    CREATE INDEX idx_card_instances_owner_card ON card_instances(
      owner_uin, card_id, salvaged_at, created_at, code
    );

    CREATE TABLE user_packs (
      user_uin TEXT NOT NULL REFERENCES users(uin) ON DELETE CASCADE,
      pack_id TEXT NOT NULL REFERENCES pack_definitions(id),
      quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity BETWEEN 0 AND ${Number.MAX_SAFE_INTEGER}),
      PRIMARY KEY (user_uin, pack_id)
    ) STRICT;

    CREATE TABLE market_claims (
      user_uin TEXT NOT NULL REFERENCES users(uin) ON DELETE CASCADE,
      slot_id INTEGER NOT NULL,
      pack_id TEXT NOT NULL REFERENCES pack_definitions(id),
      claimed_at INTEGER NOT NULL,
      PRIMARY KEY (user_uin, slot_id, pack_id)
    ) STRICT;

    CREATE TABLE craft_claims (
      user_uin TEXT NOT NULL REFERENCES users(uin) ON DELETE CASCADE,
      date_cst TEXT NOT NULL,
      tier_group TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity BETWEEN 0 AND ${Number.MAX_SAFE_INTEGER}),
      PRIMARY KEY (user_uin, date_cst, tier_group)
    ) STRICT;

    CREATE TABLE user_achievements (
      user_uin TEXT NOT NULL REFERENCES users(uin) ON DELETE CASCADE,
      achievement_id TEXT NOT NULL REFERENCES achievements(id),
      unlocked_at INTEGER NOT NULL,
      PRIMARY KEY (user_uin, achievement_id)
    ) STRICT;

    CREATE TABLE pull_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_uin TEXT NOT NULL REFERENCES users(uin) ON DELETE CASCADE,
      pack_id TEXT NOT NULL REFERENCES pack_definitions(id),
      card_id TEXT NOT NULL REFERENCES card_templates(id),
      rarity TEXT NOT NULL REFERENCES rarity_codes(code),
      created_at INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX idx_pull_logs_user ON pull_logs(user_uin);
    CREATE INDEX idx_pull_logs_recent ON pull_logs(rarity, created_at, id);

    CREATE TABLE gift_codes (
      code TEXT PRIMARY KEY NOT NULL,
      instance_code TEXT NOT NULL REFERENCES card_instances(code),
      sender_uin TEXT NOT NULL REFERENCES users(uin) ON DELETE CASCADE,
      claimer_uin TEXT REFERENCES users(uin) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','claimed','cancelled')),
      created_at INTEGER NOT NULL,
      resolved_at INTEGER,
      CHECK ((status = 'active') = (resolved_at IS NULL)),
      CHECK (claimer_uin IS NULL OR (status = 'claimed' AND claimer_uin != sender_uin))
    ) STRICT;
    CREATE INDEX idx_gift_codes_sender ON gift_codes(sender_uin);
    CREATE INDEX idx_gift_codes_claimer ON gift_codes(claimer_uin);
    CREATE INDEX idx_gift_codes_recent ON gift_codes(status, resolved_at, code);
    CREATE INDEX idx_gift_codes_instance ON gift_codes(instance_code);
    CREATE UNIQUE INDEX idx_gift_codes_active ON gift_codes(instance_code) WHERE status = 'active';

    CREATE TABLE mutation_results (
      user_uin TEXT NOT NULL REFERENCES users(uin) ON DELETE CASCADE,
      action TEXT NOT NULL,
      request_id TEXT NOT NULL,
      input_json TEXT,
      result_json TEXT,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_uin, action, request_id)
    ) STRICT;
    CREATE INDEX idx_mutation_results_created ON mutation_results(created_at) WHERE result_json IS NOT NULL;

    CREATE VIEW available_card_instances AS
      SELECT code, card_id, owner_uin, obtained_via, created_at
      FROM card_instances AS ci
      WHERE salvaged_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM gift_codes WHERE instance_code = ci.code AND status = 'active'
      );

    CREATE VIEW owned_cards AS
      SELECT uc.user_uin, uc.card_id, uc.is_favorite, uc.first_obtained_at,
          (SELECT count(*) FROM available_card_instances ci
           WHERE ci.owner_uin = uc.user_uin AND ci.card_id = uc.card_id) AS quantity
      FROM user_cards uc;

    CREATE TRIGGER gift_requires_duplicate AFTER INSERT ON gift_codes
    BEGIN
      SELECT RAISE(ABORT, 'INSTANCE_NOT_OWNED') WHERE NEW.status != 'active' OR NOT EXISTS (
        SELECT 1 FROM card_instances
        WHERE code = NEW.instance_code AND owner_uin = NEW.sender_uin AND salvaged_at IS NULL
      );
      SELECT RAISE(ABORT, 'LAST_CARD_COPY') WHERE NOT EXISTS (
        SELECT 1 FROM available_card_instances
        WHERE owner_uin = NEW.sender_uin
          AND card_id = (SELECT card_id FROM card_instances WHERE code = NEW.instance_code)
      );
    END;

    CREATE TRIGGER gift_resolves_once BEFORE UPDATE OF status, sender_uin, instance_code ON gift_codes
    WHEN OLD.status != 'active' OR NEW.status = 'active'
      OR OLD.instance_code != NEW.instance_code OR OLD.sender_uin != NEW.sender_uin
    BEGIN
      SELECT RAISE(ABORT, 'INVALID_GIFT_CHANGE');
    END;

    CREATE TRIGGER guard_print_identity BEFORE UPDATE ON card_instances
    WHEN OLD.salvaged_at IS NOT NULL OR NEW.created_at != OLD.created_at
      OR NEW.card_id != OLD.card_id OR NEW.code != OLD.code
      OR EXISTS (SELECT 1 FROM gift_codes WHERE instance_code = OLD.code AND status = 'active')
    BEGIN
      SELECT RAISE(ABORT, 'INVALID_PRINT_CHANGE');
    END;

    CREATE TRIGGER unlock_requires_copy AFTER INSERT ON user_cards
    WHEN NOT EXISTS (
      SELECT 1 FROM available_card_instances
      WHERE owner_uin = NEW.user_uin AND card_id = NEW.card_id
    )
    BEGIN
      SELECT RAISE(ABORT, 'MISSING_CARD_COPY');
    END;
  `);

  const removesLastCopy = `
    OLD.salvaged_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM available_card_instances
      WHERE owner_uin = OLD.owner_uin AND card_id = OLD.card_id AND code != OLD.code
    )`;
  connection.exec(`
    CREATE TRIGGER protect_last_card_instance_delete BEFORE DELETE ON card_instances
    WHEN EXISTS (SELECT 1 FROM users WHERE uin = OLD.owner_uin)
    BEGIN
      SELECT RAISE(ABORT, 'LAST_CARD_COPY') WHERE ${removesLastCopy};
      SELECT RAISE(ABORT, 'INVALID_PRINT_CHANGE');
    END;

    CREATE TRIGGER protect_last_card_instance_update
    BEFORE UPDATE OF owner_uin, card_id, salvaged_at ON card_instances
    WHEN (NEW.owner_uin != OLD.owner_uin OR NEW.card_id != OLD.card_id
      OR NEW.salvaged_at IS NOT NULL)
      AND ${removesLastCopy}
    BEGIN
      SELECT RAISE(ABORT, 'LAST_CARD_COPY');
    END;
  `);
}

// Append steps. Never rewrite a released step. Fresh and populated files
// traverse the same DDL so both end up with exactly the same definitions.
export const additions = [
  {
    name: 'card-extras',
    sql: `
    ALTER TABLE card_templates ADD COLUMN extra_json TEXT CHECK (extra_json IS NULL OR (
        json_valid(extra_json) AND json_type(extra_json, '$.number') IS 'integer'
        AND json_extract(extra_json, '$.number') > 0
      ));

    CREATE UNIQUE INDEX idx_card_templates_extra ON card_templates(json_extract(extra_json, '$.number'))
      WHERE extra_json IS NOT NULL;
    CREATE INDEX idx_card_templates_roster ON card_templates(is_member_card, active, extra_json, member_uin);
    CREATE INDEX idx_card_templates_progress ON card_templates(
      id, active, extra_json, rarity, score, member_uin, is_member_card, kind
    );

    CREATE TRIGGER protect_extra_copy BEFORE INSERT ON card_instances
    WHEN EXISTS (SELECT 1 FROM card_instances WHERE owner_uin = NEW.owner_uin AND card_id = NEW.card_id)
      AND EXISTS (SELECT 1 FROM card_templates WHERE id = NEW.card_id AND extra_json IS NOT NULL)
    BEGIN
      SELECT RAISE(ABORT, 'DUPLICATE_EXTRA');
    END;
    `,
  },
] as const;

export function extendV12(connection: Database.Database, from: number, through: number) {
  for (let index = from; index < through; index++) {
    const step = additions[index];
    if (!step) throw new Error('未知的 SQLite 存档扩展');
    connection.exec(step.sql);
    connection.prepare('INSERT INTO schema_extensions(step, name) VALUES (?, ?)').run(index + 1, step.name);
  }
}
