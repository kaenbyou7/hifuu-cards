import { ACTIVE_CARD_SYSTEM } from './card-systems/active.js';
import type { CardSystemSpec } from './engine/card-system.js';
import type { Rarity, ShelfTier } from './types.js';

/**
 * Design-agnostic Gacha Progression, N-Tier Probability Interpolation, Market & Crafting Math.
 * Works identically for 4-tier (e.g. Touhou E/N/H/L), 5-tier (N/R/SR/SSR/UR), or any K-tier CardSystemSpec.
 */
export const LEVEL_CELLS = 25;
export const LEVEL_REFERENCE = 80;
export const CHEST_MILESTONES = { purple: 10, gold: 25 } as const;

export const LEVEL_SHARDS = 5;

export function milestoneShelf(level: number): 'purple' | 'gold' | null {
  if (level % CHEST_MILESTONES.gold === 0) return 'gold';
  return level % CHEST_MILESTONES.purple === 0 ? 'purple' : null;
}

// Pending chests are always the most recent milestones, claimed oldest first.
export function levelRewards(startLevel: number, endLevel: number) {
  let chestsGained = 0;
  for (let level = startLevel + 1; level <= endLevel; level++) {
    if (milestoneShelf(level)) chestsGained++;
  }
  return { chestsGained, levelShardsGained: (endLevel - startLevel - chestsGained) * LEVEL_SHARDS };
}

export const BASE_REGEN_INTERVAL_SEC = 90 * 60;
export const BASE_REGEN_CAP = (14 * 24 * 60 * 60) / BASE_REGEN_INTERVAL_SEC;
export const NOVELTY_RATE = 0.6;
export const FIRST_ENCLOSURE = 9;
export const ENCLOSURE_INTERVAL = 28;
export const MAX_CARDS_PER_PACK = 10;
export const MAX_PACKS_PER_OPEN = 20;

export const MARKET_SLOT_PICK_LIMIT = 2;
export const MARKET_BANK_DAYS = 14;
export const MARKET_SHELF_SIZE = 4;
export const WEEKLY_RESTOCK = { limit: 6, costShards: 15 } as const;

const SHELF_PRIORITY: Record<ShelfTier, number> = { gold: 5, purple: 4, special: 3, blue: 2, normal: 1, base: 0 };

export function comparePackShelves(a: { shelf: ShelfTier }, b: { shelf: ShelfTier }): number {
  return SHELF_PRIORITY[b.shelf] - SHELF_PRIORITY[a.shelf];
}

export const MIN_GIFTABLE_CARD_COPIES = 2;

export const CRAFT_TIER_GROUPS = ['normal', 'blue_special', 'purple', 'gold'] as const;
export type CraftTierGroup = (typeof CRAFT_TIER_GROUPS)[number];

export const CRAFT_RULE_BY_SHELF: Record<
  Exclude<ShelfTier, 'base'>,
  { costShards: number; tierGroup: CraftTierGroup; dailyLimit: number | null }
> = {
  normal: { costShards: 15, tierGroup: 'normal', dailyLimit: null },
  blue: { costShards: 35, tierGroup: 'blue_special', dailyLimit: 5 },
  special: { costShards: 35, tierGroup: 'blue_special', dailyLimit: 5 },
  purple: { costShards: 90, tierGroup: 'purple', dailyLimit: 2 },
  gold: { costShards: 260, tierGroup: 'gold', dailyLimit: 1 },
};

export function getBaseWeightsStart(system: CardSystemSpec = ACTIVE_CARD_SYSTEM): number[] {
  return system.rarities.map((r) => r.baseWeightStart);
}

export function getBaseWeightsFull(system: CardSystemSpec = ACTIVE_CARD_SYSTEM): number[] {
  return system.rarities.map((r) => r.baseWeightFull);
}

export function normalizeWeights(weights: readonly number[]): number[] {
  const safe = weights.map((value) => Math.max(0, value));
  const sum = safe.reduce((acc, value) => acc + value, 0);
  // An empty pool has no odds. Never invent a first-tier candidate.
  return sum > 0 ? safe.map((value) => value / sum) : safe;
}

/**
 * Interpolate the starting multiplier towards 1 at the reference level.
 * Ratios must survive a change in the unit used to express every weight.
 * Only configured weights decide whether the pack is locked at high tiers.
 */
export function computeLevelWeights(
  level: number,
  packBaseWeights?: readonly number[],
  system: CardSystemSpec = ACTIVE_CARD_SYSTEM,
  tierSizes?: readonly number[],
): number[] {
  const configured = packBaseWeights ?? getBaseWeightsFull(system);
  const targets = normalizeWeights(
    system.rarities.map((_, i) => (tierSizes && (tierSizes[i] ?? 0) <= 0 ? 0 : (configured[i] ?? 0))),
  );
  if (configured.slice(0, system.pity.softTier).every((weight) => weight <= 0)) return targets;

  const lv = Math.max(1, Math.floor(level));
  const k = 0.045;
  const t = (1 - Math.exp(-k * Math.min(lv - 1, LEVEL_REFERENCE - 1))) / (1 - Math.exp(-k * (LEVEL_REFERENCE - 1)));
  const extra = Math.max(0, Math.min(lv - LEVEL_REFERENCE, 40));
  const firstBoosted = Math.max(1, targets.length - 3);
  const span = Math.max(1, targets.length - firstBoosted - 1);

  return normalizeWeights(
    system.rarities.map(({ baseWeightStart, baseWeightFull }, i) => {
      const multiplier = (baseWeightStart / baseWeightFull) ** (1 - t);
      const rate = i < firstBoosted ? 0 : 0.002 + (0.003 * (i - firstBoosted)) / span;
      return (targets[i] ?? 0) * multiplier * (1 + extra * rate);
    }),
  );
}

type PityCounters = { pitySoft: number; pityHard: number };

export function planPackTiers(
  user: PityCounters & { level: number },
  weights: readonly number[],
  tierSizes: readonly number[],
  system: CardSystemSpec = ACTIVE_CARD_SYSTEM,
) {
  const eligible = computeLevelWeights(user.level, weights, system, tierSizes);
  if (!eligible.some((weight) => weight > 0)) return null;
  const { softTier, hardTier, softThreshold, hardThreshold } = system.pity;
  const due = (threshold: number, counter: number, floor: number) =>
    counter + 1 < threshold ? -1 : eligible.findIndex((weight, tier) => weight > 0 && tier >= floor);
  // If the hard floor is unavailable the soft floor can still be guaranteed.
  const forcedTier = Math.max(due(hardThreshold, user.pityHard, hardTier), due(softThreshold, user.pitySoft, softTier));
  return { probabilities: eligible, forcedTier, softTier, hardTier };
}

type PackTierPlan = NonNullable<ReturnType<typeof planPackTiers>>;

// Only an entirely below-floor pack changes. Preserve the chance of every
// higher tier, even in a single-card pack. The preview is per card.
export function averagePackOdds({ probabilities, forcedTier }: PackTierPlan, size: number): number[] {
  if (forcedTier < 0) return probabilities;
  const miss = probabilities.slice(0, forcedTier).reduce((sum, weight) => sum + weight, 0);
  const adjustment = miss ** (size - 1) / size;
  // A one-card floor can otherwise exceed 1 by one rounding unit.
  return normalizeWeights(
    probabilities.map((p, tier) => {
      if (tier < forcedTier) return p * (1 - adjustment);
      return tier === forcedTier ? p + miss * adjustment : p;
    }),
  );
}

export function resolveLastTier(plan: PackTierPlan, highestPrevious: number, rolled: number): number {
  return highestPrevious < plan.forcedTier ? Math.max(rolled, plan.forcedTier) : rolled;
}

export function advancePity(plan: PackTierPlan, user: PityCounters, highestTier: number): PityCounters {
  return {
    pitySoft: highestTier >= plan.softTier ? 0 : user.pitySoft + 1,
    pityHard: highestTier >= plan.hardTier ? 0 : user.pityHard + 1,
  };
}

export function getOddsFractionDigits(probability: number): 0 | 1 | 2 {
  if (probability === 0) return 0;
  return probability < 0.01 ? 2 : 1;
}

export function formatOddsBreakdown(
  probs: readonly number[],
  system: CardSystemSpec = ACTIVE_CARD_SYSTEM,
): Array<{ rarity: Rarity; probability: number }> {
  return system.rarities.map((spec, idx) => {
    const p = probs[idx] ?? 0;
    return {
      rarity: spec.code,
      probability: p,
    };
  });
}

export function applyXpGain(
  currentLevel: number,
  currentCells: number,
  gainedCells: number,
): { level: number; xpCells: number; levelsGained: number } {
  const total = currentCells + gainedCells;
  const levelsGained = Math.floor(total / LEVEL_CELLS);
  return {
    level: currentLevel + levelsGained,
    xpCells: total % LEVEL_CELLS,
    levelsGained,
  };
}
