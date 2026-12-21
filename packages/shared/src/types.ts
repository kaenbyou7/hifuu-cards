import { ACTIVE_CARD_SYSTEM, ACTIVE_SYSTEM_LOOKUP } from './card-systems/active.js';
import type { CardKindSpec, CardSystemSpec, RarityTierSpec } from './engine/card-system.js';

export type Rarity = string;

export const RARITIES: readonly string[] = ACTIVE_SYSTEM_LOOKUP.rarityCodes;

export function getRarityTier(code: string, system: CardSystemSpec = ACTIVE_CARD_SYSTEM): number {
  const tier =
    system === ACTIVE_CARD_SYSTEM
      ? ACTIVE_SYSTEM_LOOKUP.tierByCode.get(code)
      : system.rarities.findIndex((r) => r.code === code);
  if (tier === undefined || tier < 0) throw new RangeError(`Unknown rarity "${code}" in ${system.id}`);
  return tier;
}

export function getRaritySpec(
  codeOrTier: string | number,
  system: CardSystemSpec = ACTIVE_CARD_SYSTEM,
): RarityTierSpec {
  const tier = typeof codeOrTier === 'string' ? getRarityTier(codeOrTier, system) : codeOrTier;
  const spec = system.rarities[tier];
  if (!spec) throw new RangeError(`Unknown tier ${tier} in ${system.id}`);
  return spec;
}

export function getCardKindSpec(kindId: string, system: CardSystemSpec = ACTIVE_CARD_SYSTEM): CardKindSpec {
  const kind =
    system === ACTIVE_CARD_SYSTEM
      ? ACTIVE_SYSTEM_LOOKUP.kindById.get(kindId)
      : system.kinds.find((k) => k.id === kindId);
  if (!kind) throw new RangeError(`Unknown card kind "${kindId}" in ${system.id}`);
  return kind;
}

export const SHELF_TIERS = ['base', 'normal', 'blue', 'purple', 'gold', 'special'] as const;
export type ShelfTier = (typeof SHELF_TIERS)[number];
