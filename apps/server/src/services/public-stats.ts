import { publishedRegularCard } from '../db/card-scope.js';
import {
  ACTIVE_CARD_SYSTEM,
  ACTIVE_SYSTEM_LOOKUP,
  LEADERBOARD_LIMIT,
  type LeaderboardEntryDTO,
  type LeaderboardType,
} from '@hifuu/shared';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { availableCardInstances, cardTemplates, userCards, users } from '../db/schema.js';
import { publishedCardIndex } from './catalog-service.js';
import { publicAggregate } from './stats-cache.js';

type Rates = {
  cardsById: ReturnType<typeof publishedCardIndex>['cardsById'];
  indexRevision: string;
  revision: string;
  rates: number[];
  rateFor: (cardId: string) => number;
};
type Ownership = { players: number; counts: ReadonlyMap<string, number>; aligned: Rates };
const readOwnership = publicAggregate<Ownership>('changed_cards', (previous, changed) => {
  const players = db.select({ count: sql<number>`count(*)` }).from(users).get()?.count ?? 0;
  if (previous && previous.players === players && !changed.length) return previous;
  const counts = previous && !changed.length ? previous.counts : countOwners(previous?.counts, changed);
  const {
    data: { indexRevision },
    cardsById,
    revision,
  } = publishedCardIndex();
  const rateFor = (cardId: string) => (counts.get(cardId) ?? 0) / Math.max(1, players);
  return {
    players,
    counts,
    aligned: { cardsById, indexRevision, revision, rates: Array.from(cardsById.keys(), rateFor), rateFor },
  };
});

// One unlock per owner, enforced by the deferred print FK and last-copy
// guards. A new player alone only changes the denominator, not these counts.
function countOwners(previous: ReadonlyMap<string, number> | undefined, changed: readonly string[]) {
  const rows = db
    .select({ cardId: userCards.cardId, owners: sql<number>`count(*)` })
    .from(userCards)
    .where(previous ? sql`${userCards.cardId} IN (SELECT id FROM temp.changed_cards)` : undefined)
    .groupBy(userCards.cardId)
    .all();
  const counts = new Map(previous);
  for (const id of changed) counts.delete(id);
  for (const { cardId, owners } of rows) counts.set(cardId, owners);
  return counts;
}

export function withOwnershipRates<T>(consume: (values: Rates) => T) {
  return readOwnership(({ aligned }) => consume(aligned));
}

type PlayerTotals = { uniqueCards: number; totalScore: number; totalOwned: number; qtyByRarity: Map<string, number> };
type Rankings = { totals: ReadonlyMap<string, PlayerTotals>; boards: Record<LeaderboardType, LeaderboardEntryDTO[]> };
const withLeaderboards = publicAggregate<Rankings>('changed_players', (previous, changed) => {
  const allUsers = db.select({ uin: users.uin, displayName: users.displayName, level: users.level }).from(users).all();

  const totals = previous ? new Map(previous.totals) : new Map<string, PlayerTotals>();
  for (const id of changed) totals.delete(id);
  if (!previous || changed.length) fillTotals(totals, !!previous);
  return { totals, boards: rankPlayers(allUsers, totals) };
});

function fillTotals(byUser: Map<string, PlayerTotals>, partial: boolean) {
  // Aggregate the covering inventory index first. Ranking has no need
  // for favorite flags or acquisition timestamps from the private view.
  const copies = db
    .select({
      userUin: availableCardInstances.ownerUin,
      cardId: availableCardInstances.cardId,
      quantity: sql<number>`count(*)`.as('quantity'),
    })
    .from(availableCardInstances)
    .where(partial ? sql`${availableCardInstances.ownerUin} IN (SELECT id FROM temp.changed_players)` : undefined)
    .groupBy(availableCardInstances.ownerUin, availableCardInstances.cardId)
    .as('copies');
  const tierRows = db
    .select({
      userUin: copies.userUin,
      rarity: cardTemplates.rarity,
      uniqueInTier: sql<number>`count(*)`,
      scoreInTier: sql<number>`coalesce(sum(${cardTemplates.score}), 0)`,
      ownedInTier: sql<number>`coalesce(sum(${copies.quantity}), 0)`,
    })
    .from(copies)
    .innerJoin(cardTemplates, eq(copies.cardId, cardTemplates.id))
    .where(publishedRegularCard)
    .groupBy(copies.userUin, cardTemplates.rarity)
    .all();

  for (const r of tierRows) {
    const entry = byUser.get(r.userUin) ?? {
      uniqueCards: 0,
      totalScore: 0,
      totalOwned: 0,
      qtyByRarity: new Map<string, number>(),
    };
    entry.uniqueCards += r.uniqueInTier;
    entry.totalScore += r.scoreInTier;
    entry.totalOwned += r.ownedInTier;
    entry.qtyByRarity.set(r.rarity, r.ownedInTier);
    byUser.set(r.userUin, entry);
  }
}

const topCount = (entry: LeaderboardEntryDTO) => entry.highRarityCounts.at(-1)?.count ?? 0;

function rankPlayers(
  allUsers: Pick<LeaderboardEntryDTO, 'uin' | 'displayName' | 'level'>[],
  byUser: ReadonlyMap<string, PlayerTotals>,
) {
  const rows: LeaderboardEntryDTO[] = allUsers.map((u) => {
    const a = byUser.get(u.uin);
    const totalOwned = a?.totalOwned ?? 0;
    const held = (code: string) => a?.qtyByRarity.get(code) ?? 0;
    const weightedHigh = ACTIVE_CARD_SYSTEM.rarities.reduce((sum, spec) => sum + held(spec.code) * spec.luckWeight, 0);
    const luckIndex = totalOwned > 0 ? Math.round((weightedHigh / totalOwned) * 1000) / 10 : 0;
    const highRarityCounts = ACTIVE_SYSTEM_LOOKUP.highRarityCodes.map((rarity) => ({ rarity, count: held(rarity) }));

    return {
      uin: u.uin,
      displayName: u.displayName,
      level: u.level,
      uniqueCards: a?.uniqueCards ?? 0,
      totalScore: a?.totalScore ?? 0,
      highRarityCounts,
      luckIndex,
    };
  });

  const top = (compare: (a: LeaderboardEntryDTO, b: LeaderboardEntryDTO) => number) =>
    rows.toSorted((a, b) => compare(a, b) || a.uin.localeCompare(b.uin)).slice(0, LEADERBOARD_LIMIT);
  return {
    score: top((a, b) => b.totalScore - a.totalScore || b.uniqueCards - a.uniqueCards),
    luck: top((a, b) => b.luckIndex - a.luckIndex || topCount(b) - topCount(a)),
    collection: top((a, b) => b.uniqueCards - a.uniqueCards || b.totalScore - a.totalScore),
  };
}

export function leaderboard(type: LeaderboardType) {
  return withLeaderboards(({ boards }) => boards[type]);
}
