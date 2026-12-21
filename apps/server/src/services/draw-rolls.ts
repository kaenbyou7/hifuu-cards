import {
  advancePity,
  NOVELTY_RATE,
  getRarityTier,
  applyXpGain,
  getRaritySpec,
  planPackTiers,
  resolveLastTier,
  type PackDefinitionDTO,
  type RarityTierSpec,
  type UserSummaryDTO,
} from '@hifuu/shared';
import { DomainError } from '../errors.js';

export interface TierPool {
  ids: readonly string[];
  cumulative: readonly number[];
  keywordMatched?: boolean;
}

export interface RolledCard {
  id: string;
  spec: RarityTierSpec;
  keywordMatched?: boolean;
}

export function pickWeightedIndex(weights: readonly number[]): number {
  const total = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (total <= 0) return 0;
  let r = Math.random() * total;
  let lastPositive = 0;
  for (let i = 0; i < weights.length; i++) {
    const weight = weights[i] ?? 0;
    if (weight <= 0) continue;
    lastPositive = i;
    r -= weight;
    if (r < 0) return i;
  }
  return lastPositive;
}

function pickCard(pool: TierPool | undefined) {
  if (!pool?.ids.length) throw new DomainError('EMPTY_CARD_POOL');
  const { ids, cumulative } = pool;
  const total = cumulative.at(-1);
  let index = 0;
  if (!total) {
    index = Math.floor(Math.random() * ids.length);
  } else {
    const roll = Math.random() * total;
    let end = ids.length - 1;
    while (index < end) {
      const mid = (index + end) >>> 1;
      if ((cumulative[mid] ?? 0) > roll) end = mid;
      else index = mid + 1;
    }
  }
  const id = ids[index];
  if (!id) throw new DomainError('EMPTY_CARD_POOL');
  return id;
}

export function packTierPlan(
  pack: PackDefinitionDTO,
  user: Pick<UserSummaryDTO, 'level' | 'pitySoft' | 'pityHard'>,
  tierSizes: readonly number[],
) {
  const plan = planPackTiers(user, pack.weights, tierSizes);
  if (!plan) throw new DomainError('EMPTY_CARD_POOL');
  return plan;
}

// Keep every first discovery. Replace only duplicates, using the exact
// tier and effective (including keyword) pool of the slot being replaced.
export function protectDiscoveries(cards: RolledCard[], pools: readonly TierPool[], owned: Set<string>) {
  const duplicates: RolledCard[] = [];
  for (const card of cards) {
    if (owned.has(card.id)) duplicates.push(card);
    else owned.add(card.id);
  }
  let needed = Math.ceil(cards.length * NOVELTY_RATE) - (cards.length - duplicates.length);
  while (needed > 0 && duplicates.length) {
    const [slot] = duplicates.splice(Math.floor(Math.random() * duplicates.length), 1);
    if (!slot) break;
    const pool = pools[getRarityTier(slot.spec.code)];
    if (!pool) continue;
    // Weighted reservoir sampling needs no filtered copy of a large pool.
    let total = 0;
    let next: string | undefined;
    for (const [i, id] of pool.ids.entries()) {
      if (owned.has(id)) continue;
      const weight = (pool.cumulative[i] ?? 1) - (pool.cumulative[i - 1] ?? 0);
      total += weight;
      if (Math.random() * total < weight) next = id;
    }
    if (next) {
      slot.id = next;
      owned.add(next);
      needed--;
    }
  }
}

// Each pack starts with the level and pity earned in the previous one.
// Nothing here mutates inventory or depends on the storage order of prints.
export function rollPacks(
  user: Pick<UserSummaryDTO, 'level' | 'xpCells' | 'pitySoft' | 'pityHard'>,
  pack: PackDefinitionDTO,
  candidates: readonly TierPool[],
  count: number,
  owned: Set<string>,
) {
  const tierSizes = candidates.map((pool) => pool.ids.length);
  const packs: RolledCard[][] = [];
  let progress = { level: user.level, xpCells: user.xpCells, pitySoft: user.pitySoft, pityHard: user.pityHard };
  for (let index = 0; index < count; index++) {
    const plan = packTierPlan(pack, progress, tierSizes);
    const cards: RolledCard[] = [];
    let highestTier = -1;
    let totalXp = 0;
    for (let i = 0; i < pack.cardsPerPack; i++) {
      const rolled = pickWeightedIndex(plan.probabilities);
      const tier = i === pack.cardsPerPack - 1 ? resolveLastTier(plan, highestTier, rolled) : rolled;
      highestTier = Math.max(highestTier, tier);
      const spec = getRaritySpec(tier);
      totalXp += spec.xpCharge;
      const pool = candidates[tier];
      cards.push({ id: pickCard(pool), spec, keywordMatched: pool?.keywordMatched });
    }
    protectDiscoveries(cards, candidates, owned);
    packs.push(cards);
    const { level, xpCells } = applyXpGain(progress.level, progress.xpCells, totalXp);
    progress = { level, xpCells, ...advancePity(plan, progress, highestTier) };
  }
  return { packs, progress };
}
