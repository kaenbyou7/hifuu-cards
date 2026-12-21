import { ICON_NAMES } from '@hifuu/shared';
import { sql } from 'drizzle-orm';
import {
  foreignKey,
  index,
  uniqueIndex,
  integer,
  primaryKey,
  real,
  sqliteTable,
  sqliteView,
  text,
} from 'drizzle-orm/sqlite-core';

// ============================================================================
// 1. Static Content Tables (populated via import-bundle.ts)
// ============================================================================

export const catalog = sqliteTable('catalog', {
  id: integer('id').primaryKey(),
  groupCode: text('group_code').notNull(),
  systemId: text('system_id').notNull(),
  generatedAt: text('generated_at').notNull(),
  fingerprint: text('fingerprint').notNull(),
  mediaJson: text('media_json').notNull(),
});

export const cardKinds = sqliteTable('card_kinds', { code: text('code').primaryKey() });
export const rarityCodes = sqliteTable('rarity_codes', { code: text('code').primaryKey() });
export const packShelves = sqliteTable('pack_shelves', { code: text('code').primaryKey() });

export const members = sqliteTable('members', {
  uin: text('uin').primaryKey(),
  displayName: text('display_name').notNull(),
  role: text('role').notNull().default('member'),
  // Explicit whitelist flag; never guessed from nickname (see ADR-004 in docs/architecture-decisions.md)
  isBot: integer('is_bot', { mode: 'boolean' }).notNull().default(false),
  avatarPath: text('avatar_path'),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
});

// The envelope is used in draws and collection indexes. The private archive
// is read only for an owned card's detail response.
export const cardTemplates = sqliteTable(
  'card_templates',
  {
    id: text('id').primaryKey(),
    serial: integer('serial').notNull().unique(),
    kind: text('kind')
      .notNull()
      .references(() => cardKinds.code),
    isMemberCard: integer('is_member_card', { mode: 'boolean' }).notNull().default(false),
    memberUin: text('member_uin')
      .notNull()
      .references(() => members.uin),
    coOwnerUinsJson: text('co_owner_uins_json').notNull().default('[]'),
    name: text('name').notNull(),
    subtitle: text('subtitle'),
    summary: text('summary').notNull().default(''),
    rarity: text('rarity')
      .notNull()
      .references(() => rarityCodes.code),
    score: integer('score').notNull(),
    mediaPath: text('media_path'),
    tagsJson: text('tags_json').notNull().default('[]'),
    searchText: text('search_text').notNull().default(''),
    appearanceJson: text('appearance_json').notNull().default('{}'),
    unlockHint: text('unlock_hint'),
    eventId: text('event_id'),
    extraJson: text('extra_json'),
    archiveJson: text('archive_json').notNull().default('{}'),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [
    // Lead with the roster flag for its count. Leading with active instead
    // can drive the public rankings join from every template, indexing the
    // entire aggregated inventory in a temporary table on each cold read.
    index('idx_card_templates_roster').on(t.isMemberCard, t.active, t.extraJson, t.memberUin),
    index('idx_card_templates_progress').on(
      t.id,
      t.active,
      t.extraJson,
      t.rarity,
      t.score,
      t.memberUin,
      t.isMemberCard,
      t.kind,
    ),
    index('idx_card_templates_member').on(t.memberUin),
    index('idx_card_templates_kind').on(t.kind),
    index('idx_card_templates_rarity').on(t.rarity),
  ],
);

export const packDefinitions = sqliteTable('pack_definitions', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  shelf: text('shelf')
    .notNull()
    .references(() => packShelves.code),
  cardsPerPack: integer('cards_per_pack').notNull().default(5),
  weightsJson: text('weights_json').notNull(),
  filterJson: text('filter_json').notNull().default('{}'),
  appearanceJson: text('appearance_json').notNull().default('{}'),
  starterQuantity: integer('starter_quantity').notNull(),
  isFreeBase: integer('is_free_base', { mode: 'boolean' }).notNull().default(false),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
});

export const memberBonds = sqliteTable(
  'member_bonds',
  {
    uinA: text('uin_a')
      .notNull()
      .references(() => members.uin),
    uinB: text('uin_b')
      .notNull()
      .references(() => members.uin),
    weight: real('weight').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.uinA, t.uinB] })],
);

export const keywordIndex = sqliteTable(
  'keyword_index',
  {
    keyword: text('keyword').notNull(),
    cardId: text('card_id')
      .notNull()
      .references(() => cardTemplates.id),
  },
  (t) => [primaryKey({ columns: [t.keyword, t.cardId] })],
);

export const achievements = sqliteTable('achievements', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  icon: text('icon', { enum: ICON_NAMES }).notNull(),
  ruleJson: text('rule_json').notNull(),
  rewardPackId: text('reward_pack_id')
    .notNull()
    .references(() => packDefinitions.id),
  rewardPackCount: integer('reward_pack_count').notNull(),
  rewardShards: integer('reward_shards').notNull(),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
});

// ============================================================================
// 2. Player Runtime Tables (preserved across card pool updates)
// ============================================================================

export const users = sqliteTable(
  'users',
  {
    uin: text('uin').primaryKey(),
    displayName: text('display_name').notNull(),
    pinHash: text('pin_hash').notNull(),
    level: integer('level').notNull().default(1),
    xpCells: integer('xp_cells').notNull().default(0),
    chests: integer('chests').notNull().default(0),
    pitySoft: integer('pity_soft').notNull().default(0),
    pityHard: integer('pity_hard').notNull().default(0),
    shards: integer('shards').notNull().default(0),
    baseSpent: integer('base_spent').notNull().default(0),
    baseRegenAt: integer('base_regen_at').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [uniqueIndex('idx_users_display_name').on(sql`${t.displayName} COLLATE NOCASE`)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userUin: text('user_uin')
      .notNull()
      .references(() => users.uin, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_sessions_user').on(t.userUin), index('idx_sessions_expiry').on(t.expiresAt)],
);

export const userCards = sqliteTable(
  'user_cards',
  {
    userUin: text('user_uin')
      .notNull()
      .references(() => users.uin, { onDelete: 'cascade' }),
    cardId: text('card_id')
      .notNull()
      .references(() => cardTemplates.id),
    isFavorite: integer('is_favorite', { mode: 'boolean' }).notNull().default(false),
    firstObtainedAt: integer('first_obtained_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userUin, t.cardId] }), index('idx_user_cards_card').on(t.cardId)],
);

export const cardInstances = sqliteTable(
  'card_instances',
  {
    code: text('code').primaryKey(), // Reserved even after salvage.
    cardId: text('card_id').notNull(),
    ownerUin: text('owner_uin').notNull(),
    obtainedVia: text('obtained_via').notNull().default('pull'), // pull | gift
    salvagedAt: integer('salvaged_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    // structure.ts defers this reference until the acquisition transaction commits.
    foreignKey({ columns: [t.ownerUin, t.cardId], foreignColumns: [userCards.userUin, userCards.cardId] }).onDelete(
      'cascade',
    ),
    // Keep the deferred foreign key first, then live status and acquisition order.
    index('idx_card_instances_owner_card').on(t.ownerUin, t.cardId, t.salvagedAt, t.createdAt, t.code),
  ],
);

export const availableCardInstances = sqliteView('available_card_instances', {
  code: text('code').notNull(),
  cardId: text('card_id').notNull(),
  ownerUin: text('owner_uin').notNull(),
  obtainedVia: text('obtained_via').notNull(),
  createdAt: integer('created_at').notNull(),
}).existing();

export const ownedCards = sqliteView('owned_cards', {
  userUin: text('user_uin').notNull(),
  cardId: text('card_id').notNull(),
  quantity: integer('quantity').notNull(),
  isFavorite: integer('is_favorite', { mode: 'boolean' }).notNull(),
  firstObtainedAt: integer('first_obtained_at').notNull(),
}).existing();

export const userPacks = sqliteTable(
  'user_packs',
  {
    userUin: text('user_uin')
      .notNull()
      .references(() => users.uin, { onDelete: 'cascade' }),
    packId: text('pack_id')
      .notNull()
      .references(() => packDefinitions.id),
    quantity: integer('quantity').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userUin, t.packId] })],
);

export const mutationResults = sqliteTable(
  'mutation_results',
  {
    userUin: text('user_uin')
      .notNull()
      .references(() => users.uin, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    requestId: text('request_id').notNull(),
    inputJson: text('input_json'),
    resultJson: text('result_json'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userUin, t.action, t.requestId] }),
    index('idx_mutation_results_created').on(t.createdAt).where(sql`${t.resultJson} IS NOT NULL`),
  ],
);

export const marketClaims = sqliteTable(
  'market_claims',
  {
    userUin: text('user_uin')
      .notNull()
      .references(() => users.uin, { onDelete: 'cascade' }),
    slotId: integer('slot_id').notNull(),
    packId: text('pack_id')
      .notNull()
      .references(() => packDefinitions.id),
    claimedAt: integer('claimed_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userUin, t.slotId, t.packId] })],
);

export const craftClaims = sqliteTable(
  'craft_claims',
  {
    userUin: text('user_uin')
      .notNull()
      .references(() => users.uin, { onDelete: 'cascade' }),
    dateCst: text('date_cst').notNull(),
    tierGroup: text('tier_group').notNull(),
    quantity: integer('quantity').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userUin, t.dateCst, t.tierGroup] })],
);

export const userAchievements = sqliteTable(
  'user_achievements',
  {
    userUin: text('user_uin')
      .notNull()
      .references(() => users.uin, { onDelete: 'cascade' }),
    achievementId: text('achievement_id')
      .notNull()
      .references(() => achievements.id),
    unlockedAt: integer('unlocked_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userUin, t.achievementId] })],
);

export const pullLogs = sqliteTable(
  'pull_logs',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userUin: text('user_uin')
      .notNull()
      .references(() => users.uin, { onDelete: 'cascade' }),
    packId: text('pack_id')
      .notNull()
      .references(() => packDefinitions.id),
    cardId: text('card_id')
      .notNull()
      .references(() => cardTemplates.id),
    rarity: text('rarity')
      .notNull()
      .references(() => rarityCodes.code),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('idx_pull_logs_user').on(t.userUin), index('idx_pull_logs_recent').on(t.rarity, t.createdAt, t.id)],
);

// ============================================================================
// 3. One-Time Serial Gift Code Escrow Table
// ============================================================================

export const giftCodes = sqliteTable(
  'gift_codes',
  {
    code: text('code').primaryKey(), // High-entropy serial gift code: HIFUU-XXXX-XXXX-XXXX
    instanceCode: text('instance_code')
      .notNull()
      .references(() => cardInstances.code),
    senderUin: text('sender_uin')
      .notNull()
      .references(() => users.uin, { onDelete: 'cascade' }),
    claimerUin: text('claimer_uin').references(() => users.uin, { onDelete: 'set null' }),
    status: text('status').notNull().default('active'), // active | claimed | cancelled
    createdAt: integer('created_at').notNull(),
    resolvedAt: integer('resolved_at'),
  },
  (t) => [
    index('idx_gift_codes_sender').on(t.senderUin),
    index('idx_gift_codes_claimer').on(t.claimerUin),
    index('idx_gift_codes_recent').on(t.status, t.resolvedAt, t.code),
    index('idx_gift_codes_instance').on(t.instanceCode),
    uniqueIndex('idx_gift_codes_active').on(t.instanceCode).where(sql`${t.status} = 'active'`),
  ],
);
