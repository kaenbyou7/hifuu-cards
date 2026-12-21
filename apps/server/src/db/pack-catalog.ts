import { drawScope } from './card-scope.js';
import {
  ACTIVE_CARD_SYSTEM,
  ARCHIVE_TIME_ZONE,
  CompositionSchema,
  type Composition,
  ACTIVE_SYSTEM_LOOKUP,
  IconNameSchema,
  getRarityTier,
  normalizeSearchTerm,
  RARITIES,
  SeedAchievementSchema,
  type AchievementRule,
  type PackDefinitionDTO,
  type PackFilterRule,
  type ShelfTier,
} from '@hifuu/shared';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { db, sqlite } from './client.js';
import { readStamp, type ReadStamp } from './read-stamp.js';
import { letterIndex } from './enclosures.js';
import { textSet } from './text-set.js';
import { achievements, catalog, cardTemplates, keywordIndex, members, packDefinitions } from './schema.js';

type PackRow = typeof packDefinitions.$inferSelect;

export function findFreeBasePack(packs: readonly PackRow[]): PackRow | undefined {
  return packs.find((pack) => pack.isFreeBase);
}

export function loadActivePackRows(): PackRow[] {
  return db.select().from(packDefinitions).where(eq(packDefinitions.active, true)).orderBy(packDefinitions.id).all();
}

export function mapPackRowToDTO(row: typeof packDefinitions.$inferSelect): PackDefinitionDTO {
  const weightsByCode = JSON.parse(row.weightsJson) as Record<string, number>;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    shelf: row.shelf as ShelfTier,
    cardsPerPack: row.cardsPerPack,
    weights: RARITIES.map((code) => weightsByCode[code] ?? 0),
    filter: JSON.parse(row.filterJson) as PackFilterRule,
    appearance: JSON.parse(row.appearanceJson),
    isFreeBase: row.active && row.isFreeBase,
  };
}

function themeFilter(theme: PackFilterRule['theme'], composition?: Composition) {
  if (!theme) return;
  const others = sql`json_array_length(${cardTemplates.coOwnerUinsJson})`;
  const occurredAt = sql`json_extract(${cardTemplates.archiveJson},'$.occurredAt')`;
  const spell = eq(cardTemplates.kind, 'spell');
  switch (theme) {
    case 'solo':
      return and(spell, sql`${others} = 0`);
    case 'chorus':
      return and(spell, sql`${others} >= 1`);
    case 'duet':
      return and(spell, sql`${others} = 1`);
    case 'parade':
      return and(spell, sql`${others} >= 3`);
    case 'saga':
      return and(spell, sql`json_array_length(${cardTemplates.archiveJson},'$.dialogue') >= 10`);
    case 'midnight':
      return and(spell, sql`length(${occurredAt}) > 10 and strftime('%H',${occurredAt},${ARCHIVE_TIME_ZONE}) < '04'`);
    case 'year2023':
      return and(spell, sql`strftime('%Y',${occurredAt},${ARCHIVE_TIME_ZONE}) = '2023'`);
    case 'pilgrimage':
      return composition
        ? sql`json_extract(${cardTemplates.appearanceJson},'$.composition') = ${composition}`
        : sql`json_extract(${cardTemplates.appearanceJson},'$.composition') is not null`;
  }
}

function packCandidateFilter(f: PackFilterRule, includeArchive: boolean, composition?: Composition) {
  return and(
    drawScope(includeArchive),
    themeFilter(f.theme, composition),
    f.kinds?.length ? inArray(cardTemplates.kind, textSet(f.kinds)) : undefined,
    f.onlyMemberCards ? eq(cardTemplates.isMemberCard, true) : undefined,
    f.tags?.length
      ? sql`exists (select 1 from json_each(${cardTemplates.tagsJson}) as tag
          where tag.value in ${textSet(f.tags)})`
      : undefined,
    f.onlyBots ? eq(members.isBot, true) : undefined,
    f.excludeBots ? eq(members.isBot, false) : undefined,
  );
}

export function loadCandidateCards(
  pack: PackDefinitionDTO,
  keyword?: string,
  includeArchive = false,
  composition?: Composition,
) {
  const f = pack.filter;
  const kw = f.keywordSearch && keyword ? normalizeSearchTerm(keyword) : undefined;
  // Both fields are folded on import. instr treats %, _ and backslashes literally.
  const matches = kw
    ? or(
        sql`instr(${cardTemplates.searchText}, ${kw})`,
        inArray(
          cardTemplates.id,
          db
            .select({ cardId: keywordIndex.cardId })
            .from(keywordIndex)
            .where(sql`instr(${keywordIndex.keyword}, ${kw})`),
        ),
      )
    : undefined;

  const candidates = db
    .select({
      id: cardTemplates.id,
      rarity: cardTemplates.rarity,
      memberUin: f.bondWeighted ? cardTemplates.memberUin : sql<string>`''`,
      coOwnerUinsJson: f.bondWeighted ? cardTemplates.coOwnerUinsJson : sql<string>`'[]'`,
    })
    .from(cardTemplates)
    .innerJoin(members, eq(cardTemplates.memberUin, members.uin))
    .where(and(packCandidateFilter(f, includeArchive, composition), matches))
    .all();

  const byTier: (typeof candidates)[] = Array.from({ length: ACTIVE_SYSTEM_LOOKUP.tierCount }, () => []);
  for (const candidate of candidates) byTier[getRarityTier(candidate.rarity)]?.push(candidate);
  return byTier;
}

function drawableCards(pack: PackDefinitionDTO, includeArchive: boolean, composition?: Composition) {
  const weightedCodes = RARITIES.filter((_, tier) => (pack.weights[tier] ?? 0) > 0);
  return and(
    packCandidateFilter(pack.filter, includeArchive, composition),
    inArray(cardTemplates.rarity, weightedCodes),
  );
}

// One public suggestion per serial, computed only when the catalog changes.
// Prefer focused pools, without claiming individual odds or exposing the
// tags, members or private card IDs which made a card eligible.
export function packHintsBySerial() {
  const hints = new Map<number, { name: string; size: number }>();
  for (const row of loadActivePackRows()) {
    const pack = mapPackRowToDTO(row);
    if (pack.filter.anomaly || pack.filter.theme === 'pilgrimage') continue;
    const cards = db
      .select({ serial: cardTemplates.serial })
      .from(cardTemplates)
      .innerJoin(members, eq(cardTemplates.memberUin, members.uin))
      .where(drawableCards(pack, false))
      .all();
    const hint = { name: pack.name, size: cards.length };
    for (const { serial } of cards) {
      const previous = hints.get(serial);
      if (!previous || hint.size < previous.size || (hint.size === previous.size && pack.isFreeBase))
        hints.set(serial, hint);
    }
  }
  return hints;
}

export function hasDrawableCards(pack: PackDefinitionDTO, includeArchive = false, composition?: Composition): boolean {
  if (pack.filter.anomaly) return letterIndex(includeArchive).available[pack.filter.anomaly];
  return Boolean(
    db
      .select({ id: cardTemplates.id })
      .from(cardTemplates)
      .innerJoin(members, eq(cardTemplates.memberUin, members.uin))
      .where(drawableCards(pack, includeArchive, composition))
      .get(),
  );
}

export function readAchievementRule(json: string): AchievementRule | null {
  try {
    return SeedAchievementSchema.shape.rule.safeParse(JSON.parse(json)).data ?? null;
  } catch {
    return null;
  }
}

export function findCatalogIssue(): string | null {
  const activePacks = db.select().from(packDefinitions).where(eq(packDefinitions.active, true)).all();
  if (activePacks.length === 0) return '卡池至少需要一个启用的卡包';
  if (!activePacks.some((pack) => pack.starterQuantity > 0)) return '卡池缺少新玩家初始卡包';
  if (db.select({ system: catalog.systemId }).from(catalog).get()?.system !== ACTIVE_CARD_SYSTEM.id)
    return '存档缺少当前体系的数据集绑定';
  if (activePacks.filter((pack) => pack.isFreeBase).length > 1) return '卡池最多只能设置一种自动恢复的基础包';
  const activePackIds = new Set(activePacks.map(({ id }) => id));

  for (const row of activePacks) {
    const pack = mapPackRowToDTO(row);
    if (pack.filter.theme === 'pilgrimage') {
      for (const composition of CompositionSchema.options) {
        if (!hasDrawableCards(pack, false, composition)) return `卡包 ${row.id} 缺少 ${composition} 的可抽取卡牌`;
      }
    }
    if (pack.filter.anomaly && !hasDrawableCards(pack)) return `卡包 ${row.id} 缺少可组成完整夹封的卡牌`;
    if (!hasDrawableCards(pack)) return `卡包 ${row.id} 没有正权重的可抽取卡牌`;
  }

  const rewards = db
    .select({
      id: achievements.id,
      packId: achievements.rewardPackId,
      rule: achievements.ruleJson,
      icon: achievements.icon,
    })
    .from(achievements)
    .where(eq(achievements.active, true))
    .all();
  for (const { id, packId, rule, icon } of rewards) {
    if (!IconNameSchema.safeParse(icon).success) return `成就 ${id} 的图标未收录`;
    if (!activePackIds.has(packId)) return `成就 ${id} 的奖励卡包 ${packId} 未启用`;
    if (!readAchievementRule(rule)) return `成就 ${id} 的规则无效`;
  }
  return null;
}

// Checking a rare tag can scan the whole catalog. Repeated readiness
// probes need only one boolean per unchanged database snapshot. Keep
// publication and preview validation unconditional, including on rollback.
export function createCatalogProbe() {
  let checked: { stamp: ReadStamp; ready: boolean } | undefined;
  const read = sqlite.transaction(() => {
    const stamp = readStamp();
    if (
      checked &&
      checked.stamp.local === stamp.local &&
      checked.stamp.external === stamp.external &&
      checked.stamp.fingerprint === stamp.fingerprint
    )
      return checked;
    return { stamp, ready: findCatalogIssue() === null };
  });
  return () => {
    if (sqlite.inTransaction) return findCatalogIssue() === null;
    checked = read();
    return checked.ready;
  };
}
