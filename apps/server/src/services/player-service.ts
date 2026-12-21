import { publishedRegularCard } from '../db/card-scope.js';
import { createHash } from 'node:crypto';
import { DomainError } from '../errors.js';
import {
  ACTIVE_CARD_SYSTEM,
  FIRST_ENCLOSURE,
  ENCLOSURE_INTERVAL,
  BASE_REGEN_CAP,
  BASE_REGEN_INTERVAL_SEC,
  LEVEL_CELLS,
  getRaritySpec,
  type PackDefinitionDTO,
  type UserSummaryDTO,
} from '@hifuu/shared';
import { and, eq, gte, sql } from 'drizzle-orm';
import { db, sqlite } from '../db/client.js';
import { addPacksTx, baseSupply } from '../db/pack-supply.js';
import { findFreeBasePack, loadActivePackRows, mapPackRowToDTO } from '../db/pack-catalog.js';
import { cardTemplates, userCards, userPacks, users } from '../db/schema.js';
import { publishedCardIndex } from './catalog-service.js';

export function consumePacksTx(
  userUin: string,
  { id: packId, isFreeBase }: Pick<PackDefinitionDTO, 'id' | 'isFreeBase'>,
  count: number,
  nowSec: number,
) {
  if (isFreeBase) settleUserSupplyTx(userUin, nowSec, packId, count);
  else settleUserSupplyTx(userUin, nowSec);
  const debit = db
    .update(userPacks)
    .set({ quantity: sql`${userPacks.quantity} - ${count}` })
    .where(and(eq(userPacks.userUin, userUin), eq(userPacks.packId, packId), gte(userPacks.quantity, count)))
    .run();
  if (!debit.changes) throw new DomainError('INSUFFICIENT_PACKS');
  if (!isFreeBase) return;
  const letters = loadActivePackRows()
    .map(mapPackRowToDTO)
    .filter((p) => p.filter.anomaly);
  if (!letters.length) return;
  const spent = db
    .update(users)
    .set({ baseSpent: sql`${users.baseSpent} + ${count}` })
    .where(eq(users.uin, userUin))
    .returning({ total: users.baseSpent })
    .get();
  if (!spent) throw new DomainError('USER_NOT_FOUND');
  // Each request spends at most 20, so it can cross at most one threshold.
  const since = spent.total - FIRST_ENCLOSURE;
  if (since < 0 || since % ENCLOSURE_INTERVAL >= count) return;
  const draw = Math.floor(since / ENCLOSURE_INTERVAL);
  const cycle = Math.floor(draw / letters.length);
  // Stable shuffled bag. Only the monotonic debit count needs persisting.
  const bag = letters
    .map((pack) => ({
      id: pack.id,
      key: createHash('sha256')
        .update(JSON.stringify([userUin, cycle, pack.filter.anomaly]))
        .digest('hex'),
    }))
    .toSorted((a, b) => a.key.localeCompare(b.key));
  const letter = bag[draw % letters.length];
  if (!letter) throw new Error('Missing enclosure');
  addPacksTx(userUin, letter.id, 1);
  return letter.id;
}

export function settleUserSupplyTx(
  userUin: string,
  nowSec: number,
  baseId = findFreeBasePack(loadActivePackRows())?.id,
  spendingBase = 0,
): void {
  if (!baseId) return;
  const user = db.select({ clock: users.baseRegenAt }).from(users).where(eq(users.uin, userUin)).get();
  if (!user) throw new DomainError('USER_NOT_FOUND');
  const { quantity, gained, baseRegenAt } = baseSupply(userUin, baseId, user.clock, nowSec);
  if (gained) addPacksTx(userUin, baseId, gained);
  // A paused clock has no live deadline. Resume from the debit that
  // actually drops below the cap, even when the previous visit was days ago.
  const remaining = quantity - spendingBase;
  if (baseRegenAt !== user.clock && (gained > 0 || remaining < BASE_REGEN_CAP)) {
    db.update(users).set({ baseRegenAt }).where(eq(users.uin, userUin)).run();
  }
}

export function createPlayerTx(uin: string, displayName: string, pinHash: string) {
  const now = Math.floor(Date.now() / 1000);
  db.insert(users)
    .values({
      uin,
      displayName,
      pinHash,
      level: 1,
      xpCells: 0,
      chests: 0,
      pitySoft: 0,
      pityHard: 0,
      shards: 0,
      baseRegenAt: now,
      createdAt: now,
    })
    .run();

  const grants = loadActivePackRows().filter((pack) => pack.starterQuantity > 0);
  if (!grants.length) throw new DomainError('CATALOG_NOT_READY');
  for (const { id: packId, starterQuantity: quantity } of grants) {
    db.insert(userPacks).values({ userUin: uin, packId, quantity }).run();
  }
}

export function getUserSummary(uin: string, nowSec = Math.floor(Date.now() / 1000)): UserSummaryDTO {
  const user = db.select().from(users).where(eq(users.uin, uin)).get();
  if (!user) throw new DomainError('USER_NOT_FOUND');

  // Unlocks are permanent. Counting editions and characters needs no copy
  // quantities, escrow state, or per-instance rows.
  const owned = db
    .select({
      cards: sql<number>`count(*)`,
      members: sql<number>`count(distinct ${cardTemplates.memberUin}) filter (where ${cardTemplates.isMemberCard})`,
    })
    .from(userCards)
    .innerJoin(cardTemplates, eq(userCards.cardId, cardTemplates.id))
    .where(and(eq(userCards.userUin, uin), publishedRegularCard))
    .get();

  const { totalMembers, cardsById, revision } = publishedCardIndex();
  const packRows = db
    .select()
    .from(userPacks)
    .where(and(eq(userPacks.userUin, uin), sql`${userPacks.quantity} > 0`))
    .all();

  const packs: Record<string, number> = Object.create(null);
  for (const row of packRows) {
    packs[row.packId] = row.quantity;
  }

  const basePackId = findFreeBasePack(loadActivePackRows())?.id ?? null;
  const basePackNextRegenInSec =
    basePackId && (packs[basePackId] ?? 0) < BASE_REGEN_CAP
      ? Math.max(0, BASE_REGEN_INTERVAL_SEC - Math.max(0, nowSec - (user.baseRegenAt || nowSec)))
      : null;

  const { softTier, softThreshold, hardTier, hardThreshold } = ACTIVE_CARD_SYSTEM.pity;

  return {
    uin: user.uin,
    catalogRevision: revision,
    displayName: user.displayName,
    level: user.level,
    xpCells: user.xpCells,
    xpMaxCells: LEVEL_CELLS,
    chests: user.chests,
    pitySoft: user.pitySoft,
    pitySoftThreshold: softThreshold,
    pitySoftRarity: getRaritySpec(softTier).code,
    pityHard: user.pityHard,
    pityHardThreshold: hardThreshold,
    pityHardRarity: getRaritySpec(hardTier).code,
    shards: user.shards,
    basePackCap: BASE_REGEN_CAP,
    basePackId,
    basePackNextRegenInSec,
    uniqueCards: owned?.cards ?? 0,
    totalCards: cardsById.size,
    uniqueMembers: owned?.members ?? 0,
    totalMembers,
    packs,
  };
}

export function settlePlayerSupplyAndRead(uin: string): UserSummaryDTO {
  return sqlite
    .transaction(() => {
      const now = Math.floor(Date.now() / 1000);
      settleUserSupplyTx(uin, now);
      return getUserSummary(uin, now);
    })
    .immediate();
}
