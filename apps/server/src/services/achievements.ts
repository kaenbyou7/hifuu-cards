import {
  IconNameSchema,
  type AchievementProgressDTO,
  type AchievementRule,
  type PulledCardResult,
  type UnlockedAchievementDTO,
} from '@hifuu/shared';
import { and, eq, isNull, isNotNull, or, sql } from 'drizzle-orm';
import { DomainError } from '../errors.js';
import { db, sqlite } from '../db/client.js';
import { readAchievementRule } from '../db/pack-catalog.js';
import { achievements, packDefinitions, pullLogs, userAchievements, users } from '../db/schema.js';
import { addPacksTx } from '../db/pack-supply.js';
import { publishedCardIndex } from './catalog-service.js';

// All player-specific state comes from this transaction. Read a single
// column from the unlock key, never a copy count or a private card archive.
export function unlockedIds(userUin: string, candidates?: string) {
  if (candidates === undefined) {
    return sqlite.prepare<[string], string>('SELECT card_id FROM user_cards WHERE user_uin = ?').pluck().all(userUin);
  }
  // A character-only rule can check the relevant catalog IDs against the
  // compound primary key. Do not scan a large album to find a single bot.
  return sqlite
    .prepare<[string, string], string>(
      `SELECT value FROM json_each(?) AS candidate
       WHERE EXISTS (
         SELECT 1 FROM user_cards WHERE user_uin = ? AND card_id = candidate.value
       )`,
    )
    .pluck()
    .all(candidates, userUin);
}

function computeUserCollectionMetrics(userUin: string, rules: readonly AchievementRule[]) {
  const cardRules = rules.filter((rule) => rule.type !== 'pulls_gte');
  const totalPulls =
    cardRules.length === rules.length
      ? 0
      : (db.select({ c: sql<number>`count(*)` }).from(pullLogs).where(eq(pullLogs.userUin, userUin)).get()?.c ?? 0);
  const index = cardRules.length ? publishedCardIndex() : undefined;
  const memberSet = new Set<string>();
  const botSet = new Set<string>();
  const byKind = new Map<string, number>();
  const metrics = { totalPulls, uniqueCards: 0, memberSet, botSet, nonMemberCards: 0, byKind, addCard };

  function addCard(id: string) {
    const card = index?.cardsById.get(id);
    if (!card) return; // A retired unlock remains owned but cannot advance a goal.
    metrics.uniqueCards++;
    byKind.set(card.kind, (byKind.get(card.kind) ?? 0) + 1);
    if (card.character) {
      memberSet.add(card.character.memberUin);
      if (card.character.isBot) botSet.add(card.character.memberUin);
    } else {
      metrics.nonMemberCards++;
    }
  }

  if (index) {
    // Every unfinished rule must be covered by the same starting set.
    const botsOnly = cardRules.every((rule) => rule.type === 'collect_bots');
    const membersOnly = cardRules.every((rule) => rule.type === 'unique_members_gte' || rule.type === 'collect_bots');
    const ids = index.characterIdsJson;
    for (const id of unlockedIds(userUin, botsOnly ? ids.bots : membersOnly ? ids.members : undefined)) addCard(id);
  }
  return metrics;
}

function progressOf(rule: AchievementRule, metrics: ReturnType<typeof computeUserCollectionMetrics>): number {
  switch (rule.type) {
    case 'pulls_gte':
      return metrics.totalPulls;
    case 'unique_members_gte':
      return metrics.memberSet.size;
    case 'collect_bots':
      return metrics.botSet.size;
    case 'non_member_cards_gte':
      return metrics.nonMemberCards;
    case 'kind_cards_gte':
      return metrics.byKind.get(rule.kind) ?? 0;
    case 'unique_cards_gte':
      return metrics.uniqueCards;
  }
}

function loadAchievements(userUin: string, view: 'pending' | 'progress') {
  const active = eq(achievements.active, true);
  const rows = db
    .select({
      id: achievements.id,
      title: achievements.title,
      description: achievements.description,
      icon: achievements.icon,
      rewardPackId: achievements.rewardPackId,
      rewardPackName: packDefinitions.name,
      rewardPackCount: achievements.rewardPackCount,
      rewardShards: achievements.rewardShards,
      ruleJson: achievements.ruleJson,
      enabled: achievements.active,
      packActive: packDefinitions.active,
      unlockedAt: userAchievements.unlockedAt,
    })
    .from(achievements)
    .innerJoin(packDefinitions, eq(packDefinitions.id, achievements.rewardPackId))
    .leftJoin(
      userAchievements,
      and(eq(userAchievements.userUin, userUin), eq(userAchievements.achievementId, achievements.id)),
    )
    .where(
      view === 'pending'
        ? and(active, isNull(userAchievements.unlockedAt))
        : or(active, isNotNull(userAchievements.unlockedAt)),
    )
    .orderBy(achievements.id)
    .all();
  return rows.map(({ ruleJson, enabled, packActive, unlockedAt, ...reward }) => {
    const rule = readAchievementRule(ruleJson);
    if ((enabled && (!rule || !packActive)) || !IconNameSchema.safeParse(reward.icon).success)
      throw new DomainError('CATALOG_NOT_READY');
    return { reward, rule, unlockedAt };
  });
}

// Initialize before the first pack and advance after each pack, preserving
// unlock order. A gift calls this after the transfer with no additional pulls.
export function trackAchievementsTx(userUin: string, nowSec: number) {
  const pending = new Map<string, { reward: UnlockedAchievementDTO; rule: AchievementRule }>();
  for (const { reward, rule } of loadAchievements(userUin, 'pending')) {
    if (rule) pending.set(reward.id, { reward, rule });
  }
  if (!pending.size) return () => [];

  const metrics = computeUserCollectionMetrics(
    userUin,
    Array.from(pending.values(), ({ rule }) => rule),
  );
  return (pulls: readonly PulledCardResult[] = []): UnlockedAchievementDTO[] => {
    if (!pending.size) return [];
    metrics.totalPulls += pulls.length;
    for (const { card, isNew } of pulls) {
      if (isNew) metrics.addCard(card.id);
    }

    const newlyUnlocked: UnlockedAchievementDTO[] = [];
    let totalShardBonus = 0;

    for (const [id, { reward, rule }] of pending) {
      if (progressOf(rule, metrics) < rule.count) continue;

      // A conflict means our transaction no longer owns this unlock. Never pay twice.
      db.insert(userAchievements).values({ userUin, achievementId: id, unlockedAt: nowSec }).run();
      addPacksTx(userUin, reward.rewardPackId, reward.rewardPackCount);
      totalShardBonus += reward.rewardShards;
      pending.delete(id);
      newlyUnlocked.push(reward);
    }

    if (totalShardBonus > 0) {
      db.update(users)
        .set({ shards: sql`${users.shards} + ${totalShardBonus}` })
        .where(eq(users.uin, userUin))
        .run();
    }

    return newlyUnlocked;
  };
}

export function getAchievementsProgressForUser(userUin: string): AchievementProgressDTO[] {
  const rows = loadAchievements(userUin, 'progress');
  const pending = rows.flatMap(({ rule, unlockedAt }) => (unlockedAt === null && rule ? [rule] : []));
  const metrics = computeUserCollectionMetrics(userUin, pending);
  return rows.map(({ reward, rule, unlockedAt }) => {
    // A historical unlock remains complete even if the qualifying cards have retired.
    // A retired rule may be unreadable. In that case only the unlock itself is known.
    const target = rule?.count ?? 1;
    const unlocked = unlockedAt !== null;
    let progress = target;
    if (!unlocked && rule) {
      progress = Math.min(target, progressOf(rule, metrics));
    }
    return Object.assign(reward, { progress, target, unlocked, unlockedAt });
  });
}
