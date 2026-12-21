import { normalizeSearchTerm, type Composition, type PackDefinitionDTO } from '@hifuu/shared';
import { db } from '../db/client.js';
import { hasDrawableCards, loadCandidateCards } from '../db/pack-catalog.js';
import { catalog, memberBonds, type packDefinitions } from '../db/schema.js';
import type { TierPool } from './draw-rolls.js';
import { getCardOwnerUins } from './catalog-service.js';

function buildDrawPools(pack: PackDefinitionDTO, includeArchive: boolean, keyword?: string, composition?: Composition) {
  const byTier = loadCandidateCards(pack, keyword, includeArchive, composition);
  const weights = pack.filter.bondWeighted ? loadBondWeights() : undefined;
  return byTier.map((cards): TierPool => {
    const cumulative: number[] = [];
    if (weights?.size) {
      let total = 0;
      for (const card of cards) {
        let weight = 1;
        for (const id of getCardOwnerUins(card)) weight = Math.max(weight, weights.get(id) ?? 1);
        total += weight + 5;
        cumulative.push(total);
      }
    }
    return { ids: cards.map(({ id }) => id), cumulative };
  });
}

// Only import changes a pool. Its fingerprint and rows must be read within
// the same transaction. Never retain search terms, text, or player data.
let fingerprint: string | undefined;
const poolCache = new Map<string, TierPool[]>();
function baseDrawPools(pack: PackDefinitionDTO, includeArchive: boolean, composition?: Composition) {
  const stamp = db.select({ fingerprint: catalog.fingerprint }).from(catalog).get()?.fingerprint;
  if (stamp !== fingerprint) {
    poolCache.clear();
    fingerprint = stamp;
  }
  const key = JSON.stringify([includeArchive, pack.filter, composition]);
  const cached = poolCache.get(key);
  if (cached) return cached;
  const pools = buildDrawPools(pack, includeArchive, undefined, composition);
  const oldest = poolCache.keys().next().value;
  if (poolCache.size >= 48 && oldest !== undefined) poolCache.delete(oldest);
  poolCache.set(key, pools);
  return pools;
}

export function loadPackCandidates(
  row: typeof packDefinitions.$inferSelect,
  pack: PackDefinitionDTO,
  keyword?: string,
  composition?: Composition,
) {
  const includeArchive = !row.active && !hasDrawableCards(pack, false, composition);
  const base = baseDrawPools(pack, includeArchive, composition);
  if (!keyword || !pack.filter.keywordSearch || !normalizeSearchTerm(keyword)) return base;
  // Match only inside this pack. A wish never changes the tiers offered,
  // their probabilities or the distribution within any non-matching tier.
  const filtered = buildDrawPools(pack, includeArchive, keyword);
  return base.map((pool, tier) => {
    const match = filtered[tier];
    const keywordMatched = !!match?.ids.length;
    const { ids, cumulative } = keywordMatched ? match : pool;
    return { ids, cumulative, keywordMatched };
  });
}

// Players are independent from the roster. Use the same group-wide graph
// for everyone, even if a member happens to have a player-shaped ID.
function loadBondWeights() {
  const degree = new Map<string, number>();
  for (const { uinA, uinB, weight } of db.select().from(memberBonds).all()) {
    degree.set(uinA, (degree.get(uinA) ?? 0) + weight);
    degree.set(uinB, (degree.get(uinB) ?? 0) + weight);
  }
  return new Map(Array.from(degree, ([uin, total]) => [uin, Math.max(1, Math.round(Math.sqrt(total) * 2))]));
}
