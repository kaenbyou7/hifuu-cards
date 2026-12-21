import { createHash } from 'node:crypto';
import {
  CRAFT_RULE_BY_SHELF,
  MARKET_SHELF_SIZE,
  MARKET_BANK_DAYS,
  MARKET_SLOT_PICK_LIMIT,
  WEEKLY_RESTOCK,
  comparePackShelves,
  getMarketSlotInfo,
  type CraftCatalogItemDTO,
  type CraftPackRequest,
  type ExchangePacksRequest,
  type MarketOrder,
  type PricedMarketOrder,
  type MarketStateDTO,
  type PackDefinitionDTO,
  type ShelfTier,
} from '@hifuu/shared';
import { and, eq, sql } from 'drizzle-orm';
import { DomainError } from '../errors.js';
import { db } from '../db/client.js';
import { findFreeBasePack, loadActivePackRows, mapPackRowToDTO } from '../db/pack-catalog.js';
import { craftClaims, marketClaims, users } from '../db/schema.js';
import { getAchievementsProgressForUser } from './achievements.js';
import { runPlayerMutation } from './player-mutation.js';
import { addPacksTx, baseSupply } from '../db/pack-supply.js';
import { consumePacksTx, getUserSummary, settleUserSupplyTx } from './player-service.js';
import { getSalvagePreviewForUser } from './salvage.js';

type Craftable = PackDefinitionDTO & { shelf: Exclude<ShelfTier, 'base'> };
const WEEKLY_GROUP = 'base';

function marketCatalog() {
  const rows = loadActivePackRows();
  const base = findFreeBasePack(rows);
  const packs = rows
    .map(mapPackRowToDTO)
    .filter((pack): pack is Craftable => !pack.isFreeBase && !pack.filter.anomaly && pack.shelf !== 'base');
  return { packs, base: base && mapPackRowToDTO(base) };
}

// Rank a stable set of ids for the whole group. Reordering an import cannot
// change today's picks. Premium shelves stay exclusive to crafting and rewards.
function dailyShelf(userUin: string, packs: Craftable[], slotId: number) {
  const featured = packs
    .filter(({ shelf }) => shelf !== 'gold' && shelf !== 'purple')
    .map((pack) => ({ pack, key: createHash('sha256').update(`${slotId}:${pack.id}`).digest('hex') }))
    .toSorted((a, b) => a.key.localeCompare(b.key))
    .slice(0, MARKET_SHELF_SIZE);

  // The public shelf rotates today. Debit the oldest unspent daily
  // allowance, preserving distinct picks within that pair even over midnight.
  const player = db.select({ createdAt: users.createdAt }).from(users).where(eq(users.uin, userUin)).get();
  if (!player) throw new DomainError('USER_NOT_FOUND');
  const first = Math.max(
    slotId - MARKET_BANK_DAYS + 1,
    Math.min(slotId, getMarketSlotInfo(player.createdAt * 1000).slotId),
  );
  const claims = db
    .select({ id: marketClaims.packId, day: marketClaims.slotId })
    .from(marketClaims)
    .where(and(eq(marketClaims.userUin, userUin), sql`${marketClaims.slotId} between ${first} and ${slotId}`))
    .all();
  const byDay = Map.groupBy(claims, (c) => c.day);
  let allowanceDay = first;
  let taken = new Set<string>();
  for (; allowanceDay <= slotId; allowanceDay++) {
    taken = new Set(byDay.get(allowanceDay)?.map((c) => c.id));
    if (taken.size < MARKET_SLOT_PICK_LIMIT && featured.some(({ pack }) => !taken.has(pack.id))) break;
  }
  const items = featured.map(({ pack }) => ({ pack, claimed: taken.has(pack.id) }));
  const reservePicks = Math.max(0, slotId - allowanceDay) * Math.min(MARKET_SLOT_PICK_LIMIT, items.length);
  return {
    allowanceDay,
    state: {
      slotId,
      reservePicks,
      slotPickLimit: MARKET_SLOT_PICK_LIMIT,
      slotPickedCount: taken.size,
      remainingPicks: Math.max(
        0,
        Math.min(MARKET_SLOT_PICK_LIMIT - taken.size, items.filter((i) => !i.claimed).length),
      ),
      items,
    },
  };
}

function used(userUin: string, date: string, group: string) {
  return (
    db
      .select({ count: craftClaims.quantity })
      .from(craftClaims)
      .where(and(eq(craftClaims.userUin, userUin), eq(craftClaims.dateCst, date), eq(craftClaims.tierGroup, group)))
      .get()?.count ?? 0
  );
}

function recordUse(userUin: string, dateCst: string, tierGroup: string) {
  db.insert(craftClaims)
    .values({ userUin, dateCst, tierGroup, quantity: 1 })
    .onConflictDoUpdate({
      target: [craftClaims.userUin, craftClaims.dateCst, craftClaims.tierGroup],
      set: { quantity: sql`${craftClaims.quantity} + 1` },
    })
    .run();
}

export function getMarketStateForUser(userUin: string): MarketStateDTO {
  const nowMs = Date.now();
  const slot = getMarketSlotInfo(nowMs);
  const { base, packs } = marketCatalog();
  const user = db
    .select({ shards: users.shards, clock: users.baseRegenAt })
    .from(users)
    .where(eq(users.uin, userUin))
    .get();
  if (!user) throw new DomainError('USER_NOT_FOUND');
  const supply = base && baseSupply(userUin, base.id, user.clock, Math.floor(nowMs / 1000));
  const counts = db
    .select()
    .from(craftClaims)
    .where(and(eq(craftClaims.userUin, userUin), eq(craftClaims.dateCst, slot.date)))
    .all();
  const byGroup = new Map(counts.map((r) => [r.tierGroup, r.quantity]));
  const craftCatalog: CraftCatalogItemDTO[] = packs.toSorted(comparePackShelves).map((pack) => {
    const rule = CRAFT_RULE_BY_SHELF[pack.shelf];
    const claimedToday = byGroup.get(rule.tierGroup) ?? 0;
    return {
      pack,
      costShards: rule.costShards,
      dailyLimit: rule.dailyLimit,
      tierGroup: rule.tierGroup,
      claimedToday,
      remainingToday: rule.dailyLimit === null ? null : Math.max(0, rule.dailyLimit - claimedToday),
    };
  });

  return {
    ...dailyShelf(userUin, packs, slot.slotId).state,
    secondsRemaining: slot.secondsRemaining,
    base: base && supply ? { pack: base, quantity: supply.quantity, nextRegenInSec: supply.nextRegenInSec } : null,
    weekly: {
      ...WEEKLY_RESTOCK,
      remaining: Math.max(0, WEEKLY_RESTOCK.limit - used(userUin, slot.weekStart, WEEKLY_GROUP)),
    },
    shards: user.shards,
    salvagePreview: getSalvagePreviewForUser(userUin),
    craftCatalog,
    achievements: getAchievementsProgressForUser(userUin),
  };
}

// Invoked inside the receipt transaction, after replay and account checks.
function prepareOrder(order: MarketOrder) {
  const nowMs = Date.now();
  const slot = getMarketSlotInfo(nowMs);
  const { base, packs } = marketCatalog();
  if (order.slotId !== slot.slotId || !base || order.basePackId !== base.id)
    throw new DomainError('MARKET_SLOT_CHANGED');
  const now = Math.floor(nowMs / 1000);
  return { base, packs, slot, now };
}

export function exchangePacksForUser(userUin: string, order: ExchangePacksRequest) {
  const { packIds, slotId, basePackId } = order;
  return runPlayerMutation(userUin, 'market-exchange', order, [slotId, basePackId, ...packIds], () => {
    const { base, packs, now } = prepareOrder(order);
    const { state: shelf, allowanceDay } = dailyShelf(userUin, packs, slotId);
    const received = packIds.map((packId) => {
      const item = shelf.items.find(({ pack }) => pack.id === packId);
      if (!item) throw new DomainError('PACK_NOT_ON_SHELF');
      if (item.claimed) throw new DomainError('ALREADY_CLAIMED_IN_SLOT');
      return { pack: item.pack, quantity: 1 };
    });
    if (received.length > shelf.remainingPicks) throw new DomainError('SLOT_PICK_LIMIT_REACHED');
    const enclosure = consumePacksTx(userUin, base, received.length, now);
    for (const { pack } of received) {
      db.insert(marketClaims).values({ userUin, slotId: allowanceDay, packId: pack.id, claimedAt: now }).run();
      addPacksTx(userUin, pack.id, 1);
    }
    return {
      received,
      ...(enclosure && { enclosure }),
      baseSpent: received.length,
      user: getUserSummary(userUin, now),
    };
  });
}

function spendShards(userUin: string, cost: number, expectedCost: number) {
  if (cost !== expectedCost) throw new DomainError('MARKET_SLOT_CHANGED');
  const debit = db
    .update(users)
    .set({ shards: sql`${users.shards} - ${cost}` })
    .where(and(eq(users.uin, userUin), sql`${users.shards} >= ${cost}`))
    .run();
  if (!debit.changes) throw new DomainError('INSUFFICIENT_SHARDS');
}

export function restockForUser(userUin: string, order: PricedMarketOrder) {
  const { slotId, basePackId, expectedCostShards } = order;
  return runPlayerMutation(userUin, 'market-restock', order, [slotId, basePackId, expectedCostShards], () => {
    const { base, now, slot } = prepareOrder(order);
    if (used(userUin, slot.weekStart, WEEKLY_GROUP) >= WEEKLY_RESTOCK.limit) {
      throw new DomainError('WEEKLY_RESTOCK_LIMIT_REACHED');
    }
    spendShards(userUin, WEEKLY_RESTOCK.costShards, expectedCostShards);
    recordUse(userUin, slot.weekStart, WEEKLY_GROUP);
    settleUserSupplyTx(userUin, now, base.id);
    addPacksTx(userUin, base.id, 1);
    return { pack: base, costShards: WEEKLY_RESTOCK.costShards, user: getUserSummary(userUin, now) };
  });
}

export function craftPackForUser(userUin: string, order: CraftPackRequest) {
  const { packId, slotId, basePackId, expectedCostShards } = order;
  return runPlayerMutation(userUin, 'craft-pack', order, [slotId, basePackId, packId, expectedCostShards], () => {
    const { base, packs, slot, now } = prepareOrder(order);
    const pack = packs.find((item) => item.id === packId);
    if (!pack) throw new DomainError('PACK_NOT_CRAFTABLE');
    const { tierGroup, dailyLimit, costShards } = CRAFT_RULE_BY_SHELF[pack.shelf];
    if (dailyLimit !== null && used(userUin, slot.date, tierGroup) >= dailyLimit) {
      throw new DomainError('DAILY_CRAFT_LIMIT_REACHED');
    }
    const enclosure = consumePacksTx(userUin, base, 1, now);
    spendShards(userUin, costShards, expectedCostShards);
    recordUse(userUin, slot.date, tierGroup);
    addPacksTx(userUin, packId, 1);
    return { pack, costShards, ...(enclosure && { enclosure }), baseSpent: 1, user: getUserSummary(userUin, now) };
  });
}
