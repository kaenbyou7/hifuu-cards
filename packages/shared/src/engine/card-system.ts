// The draw engine needs only rules and stable IDs.
export interface RarityTierSpec {
  /** Stable rarity code stored on cards (e.g. 'N'/'SSR' or 'E'/'N'/'H'/'L'). */
  code: string;
  /** XP cells granted when pulling 1 card of this tier. */
  xpCharge: number;
  /** Archive shards yielded when salvaging 1 duplicate card of this tier. */
  salvageShards: number;
  /** Default Lv.1 relative weight on standard progression packs. */
  baseWeightStart: number;
  /** Default reference-level (Lv.80) relative weight on standard progression packs. */
  baseWeightFull: number;
  /** Pre-selected by default in the duplicate salvage workshop. */
  defaultSalvage: boolean;
  /** Broadcast pulls to global SSE feed and track on the Luck Leaderboard. */
  isHighRarity: boolean;
  /** Relative luck score weight on the Luck Leaderboard. */
  luckWeight: number;
}

export interface CardKindSpec {
  /** Category identifier stored on `card_templates.kind` (e.g. 'character', 'spell', 'meme'). */
  id: string;
  /** Search keywords for `#tag` and full-text filtering. */
  searchAliases: readonly string[];
  /** Whether cards of this kind default to counting as unlocking their primary member in the member checklist. */
  defaultIsMemberCard?: boolean;
}

export interface PitySpec {
  /** 0-based tier index guaranteed by soft pity (e.g. second-highest tier). */
  softTier: number;
  /** Number of packs without `tier >= softTier` that triggers soft pity. */
  softThreshold: number;
  /** 0-based tier index guaranteed by hard pity (e.g. highest tier). */
  hardTier: number;
  /** Number of packs without `tier >= hardTier` that triggers hard pity. */
  hardThreshold: number;
}

export interface CardSystemSpec {
  /** Unique identifier of the card system / design edition. */
  id: string;
  /** Display name of the card system. */
  name: string;
  /** Ordered rarity ladder from lowest tier (index 0) to highest tier (index K - 1). */
  rarities: readonly RarityTierSpec[];
  /** Supported card archetype / category definitions. */
  kinds: readonly CardKindSpec[];
  /** Soft & hard pity rules referencing indices in `rarities`. */
  pity: PitySpec;
  roleSearchTerms?: Readonly<Record<string, readonly string[]>>;
}

export interface CardSystemLookup {
  tierCount: number;
  maxTier: number;
  rarityCodes: readonly string[];
  tierByCode: ReadonlyMap<string, number>;
  kindById: ReadonlyMap<string, CardKindSpec>;
  highRarityCodes: readonly string[];
  defaultSalvageRarities: readonly string[];
}

export function createCardSystemLookup(spec: CardSystemSpec): CardSystemLookup {
  if (spec.rarities.length < 2) {
    throw new Error(`CardSystemSpec "${spec.id}" must define at least 2 rarity tiers`);
  }
  if (spec.kinds.length < 1) {
    throw new Error(`CardSystemSpec "${spec.id}" must define at least 1 card kind`);
  }
  const { softTier, hardTier, softThreshold, hardThreshold } = spec.pity;
  if (
    ![softTier, hardTier].every(Number.isInteger) ||
    softTier < 0 ||
    softTier > hardTier ||
    hardTier >= spec.rarities.length ||
    ![softThreshold, hardThreshold].every((n) => Number.isInteger(n) && n > 0)
  ) {
    throw new Error(`CardSystemSpec "${spec.id}" has invalid pity rules`);
  }

  const tierByCode = new Map<string, number>();
  const highRarityCodes: string[] = [];
  const defaultSalvageRarities: string[] = [];

  spec.rarities.forEach((r, idx) => {
    if (!r.code || tierByCode.has(r.code)) throw new Error(`Duplicate or empty rarity code: "${r.code}"`);
    if (![r.baseWeightStart, r.baseWeightFull].every((value) => Number.isFinite(value) && value > 0)) {
      throw new Error('Card system base weights must be finite and positive');
    }
    tierByCode.set(r.code, idx);
    if (r.isHighRarity) highRarityCodes.push(r.code);
    if (r.defaultSalvage) defaultSalvageRarities.push(r.code);
  });

  const kindById = new Map<string, CardKindSpec>();
  for (const k of spec.kinds) {
    if (!k.id || kindById.has(k.id)) throw new Error(`Duplicate or empty card kind: "${k.id}"`);
    kindById.set(k.id, k);
  }

  return {
    tierCount: spec.rarities.length,
    maxTier: spec.rarities.length - 1,
    rarityCodes: spec.rarities.map((r) => r.code),
    tierByCode,
    kindById,
    highRarityCodes,
    defaultSalvageRarities,
  };
}
