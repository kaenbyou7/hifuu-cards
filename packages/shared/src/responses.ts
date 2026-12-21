import { ACTIVE_SYSTEM_LOOKUP } from './card-systems/active.js';
import { RARITIES } from './types.js';
import { z } from './validation.js';
import { touhouArchiveResponse } from './card-systems/touhou-content.js';
import { CardAppearanceSchema, CompositionSchema, PackAppearanceSchema } from './appearance.js';
import {
  CRAFT_TIER_GROUPS,
  LEVEL_SHARDS,
  MAX_CARDS_PER_PACK,
  MAX_PACKS_PER_OPEN,
  MIN_GIFTABLE_CARD_COPIES,
} from './gacha-math.js';
import {
  createCardKindSchema,
  createRaritySchema,
  IconNameSchema,
  AnomalySchema,
  enclosureSize,
  PackFilterSchema,
  WishMentionSchema,
  ShelfTierSchema,
} from './schemas.js';

export type ResponseSchema<T> = z.ZodType<T>;

const id = z.string().min(1);
const count = z.int().nonnegative();
const rarity = createRaritySchema();
const positive = z.int().positive();
const fraction = z.number().min(0).max(1);
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const counts = z.record(id, count);
const nullableText = z.string().nullable();

const progress = z.object({
  level: positive,
  pitySoft: count,
  pitySoftThreshold: positive,
  pitySoftRarity: rarity,
  pityHard: count,
  pityHardThreshold: positive,
  pityHardRarity: rarity,
});
const user = progress.extend({
  uin: id,
  // Older, already committed receipts predate the publication marker.
  catalogRevision: revision.optional(),
  displayName: id,
  xpCells: count,
  xpMaxCells: positive,
  chests: count,
  shards: count,
  basePackCap: positive,
  basePackId: id.nullable(),
  basePackNextRegenInSec: count.nullable(),
  uniqueCards: count,
  totalCards: count,
  uniqueMembers: count,
  totalMembers: count,
  packs: counts,
});
export type UserSummaryDTO = z.infer<typeof user>;

const pack = z
  .strictObject({
    id,
    name: id,
    description: z.string(),
    shelf: ShelfTierSchema,
    cardsPerPack: positive.max(MAX_CARDS_PER_PACK),
    weights: z.array(z.number().nonnegative()).length(RARITIES.length),
    filter: PackFilterSchema,
    mentions: z.array(WishMentionSchema).nonempty().optional(),
    appearance: PackAppearanceSchema,
    isFreeBase: z.boolean(),
    unavailableCode: z.literal('EMPTY_CARD_POOL').optional(),
  })
  .refine((p) => Boolean(p.filter.anomaly) !== p.weights.some((w) => w > 0));
const grant = z.object({ pack, quantity: positive });
const achievement = z.object({
  id,
  title: id,
  description: z.string(),
  icon: IconNameSchema,
  rewardPackId: id,
  rewardPackName: id,
  rewardPackCount: positive,
  rewardShards: count,
});
const achievementProgress = achievement.extend({
  progress: count,
  target: positive,
  unlocked: z.boolean(),
  unlockedAt: count.nullable(),
});
export type PackFilterRule = z.infer<typeof PackFilterSchema>;
export type PackDefinitionDTO = z.infer<typeof pack>;
export type PackGrant = z.infer<typeof grant>;
export type UnlockedAchievementDTO = z.infer<typeof achievement>;
export type AchievementProgressDTO = z.infer<typeof achievementProgress>;

// List responses keep unowned data separate from full card payloads.
const redacted = z.strictObject({
  serial: positive,
  kind: createCardKindSchema(),
  rarity,
});
const summary = redacted.extend({
  extraNumber: positive.optional(),
  id,
  name: id,
  isMemberCard: z.boolean(),
  memberUin: id,
  coOwnerUins: z.array(id).nonempty().optional(),
  subtitle: nullableText.optional(),
  summary: z.string(),
  inscription: z
    .strictObject({
      heading: z.string().optional(),
      ability: z.string().optional(),
      owners: z.array(z.string()).optional(),
      excerpt: z.string().optional(),
    })
    .optional(),
  avatarUrl: nullableText,
  mediaUrl: nullableText,
  printPreview: z.enum(['tile', 'progressive']).optional(),
  appearance: CardAppearanceSchema,
});
const card = summary.extend({
  score: count,
  tags: z.array(z.string()),
  archive: touhouArchiveResponse,
  eventId: id.optional(),
  active: z.boolean(),
});
const instance = z.object({ code: id, createdAt: count, obtainedVia: z.enum(['pull', 'gift']) });
const publishedEdition = z.strictObject({ card: redacted, unlockHint: id.optional(), packHint: id.optional() });
const ownedEdition = z
  .strictObject({
    card: summary,
    // Roster order follows memberUin, then coOwnerUins. Historical bylines
    // remain on the print, so two aliases need not create two people.
    ownerNames: z.array(id).nonempty(),
    characterAliases: z.array(id).nonempty().optional(),
    archiveDay: z.iso.date().optional(),
    fortune: id.optional(),
    quantity: positive,
    isFavorite: z.boolean(),
    eventId: id.optional(),
    firstObtainedAt: count.nullable(),
    offIndex: z.strictObject({ active: z.boolean(), rate: fraction }).optional(),
  })
  .refine(({ card: print, ownerNames }) => ownerNames.length === 1 + (print.coOwnerUins?.length ?? 0));
const printCursor = z.string().regex(/^(?:0|[1-9][0-9]{0,9})\.[0-9a-f]{64}$/);
const stockItem = z.strictObject({ serial: positive, quantity: positive, isFavorite: z.boolean() });
const match = z.strictObject({ serial: positive, matchedInstanceCode: nullableText });
export type RedactedCardSummary = z.infer<typeof redacted>;
export type CollectionCardSummary = z.infer<typeof summary>;
export type CardTemplateDTO = z.infer<typeof card>;
export type CardInstanceDTO = z.infer<typeof instance>;
export type CollectionSearchHit = z.infer<typeof match>;

const printed = summary.extend({ isBot: z.boolean(), active: z.boolean() });
const pulled = z.object({
  card: printed,
  instanceCode: id,
  isNew: z.boolean(),
  quantityAfter: positive,
  xpGained: count,
  // Absent without a wish, and on receipts saved before match reporting.
  keywordMatched: z.boolean().optional(),
});
const extraPull = pulled.extend({
  card: printed.extend({ extraNumber: positive }),
  reply: id,
  isNew: z.literal(true),
  quantityAfter: z.literal(1),
  xpGained: z.literal(0),
});
const revelation = z.discriminatedUnion('anomaly', [
  z.strictObject({ anomaly: z.literal('oneDay'), date: z.iso.date() }),
  z.strictObject({ anomaly: z.literal('fortune'), lucky: z.boolean() }),
  z.strictObject({ anomaly: AnomalySchema.exclude(['oneDay', 'fortune']) }),
]);
const openPack = z
  .object({
    packId: id,
    packsOpened: positive.max(MAX_PACKS_PER_OPEN),
    keyword: z.string().optional(),
    composition: CompositionSchema.optional(),
    enclosure: id.optional(),
    reveals: z.array(revelation).optional(),
    cards: z.array(pulled).nonempty(),
    extras: z.array(extraPull).length(1).optional(),
    levelsGained: count,
    chestsGained: count,
    levelShardsGained: count,
    unlockedAchievements: z.array(achievement),
    user,
  })
  .refine(
    ({ cards, packsOpened, levelsGained, chestsGained, levelShardsGained, reveals }) =>
      (!reveals ||
        (reveals.length === packsOpened &&
          reveals.every(
            (r) => r.anomaly === reveals[0]?.anomaly && cards.length === enclosureSize(r.anomaly) * packsOpened,
          ))) &&
      cards.length % packsOpened === 0 &&
      cards.length <= packsOpened * MAX_CARDS_PER_PACK &&
      levelShardsGained === (levelsGained - chestsGained) * LEVEL_SHARDS,
  );
const giftLabel = summary.pick({ id: true, serial: true, name: true, rarity: true });
const activeGift = z.object({ code: id, card: giftLabel, instanceCode: id, createdAt: count });
const giftHistory = activeGift.extend({
  senderUin: id,
  senderName: id,
  claimerUin: id.nullable(),
  claimerName: nullableText,
  status: z.enum(['claimed', 'cancelled']),
  resolvedAt: count.nullable(),
});
const eligible = z.object({
  card: giftLabel,
  codes: z
    .array(id)
    .min(MIN_GIFTABLE_CARD_COPIES)
    .refine((codes) => new Set(codes).size === codes.length),
});
const packGift = activeGift.extend({ remainingQuantity: positive });
export type PulledCardResult = z.infer<typeof pulled>;
export type OpenPackResponse = z.infer<typeof openPack>;
export type GiftEligibleCard = z.infer<typeof eligible>;
export type PackGiftResultDTO = z.infer<typeof packGift>;

const craftItem = z.object({
  pack,
  costShards: count,
  tierGroup: z.enum(CRAFT_TIER_GROUPS),
  dailyLimit: count.nullable(),
  claimedToday: count,
  remainingToday: count.nullable(),
});
const preview = z
  .object({
    rarity,
    duplicateCount: count,
    cards: z.array(z.object({ serial: positive, name: id, keptCode: id, duplicateCount: positive })),
    shardsPerCard: count,
    totalShards: count,
    digest: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .refine(
    (item) =>
      item.totalShards === item.duplicateCount * item.shardsPerCard &&
      item.cards.reduce((sum, entry) => sum + entry.duplicateCount, 0) === item.duplicateCount,
  );
const market = z.object({
  slotId: count,
  secondsRemaining: count,
  slotPickLimit: positive,
  slotPickedCount: count,
  remainingPicks: count,
  reservePicks: count,
  shards: count,
  base: z.object({ pack, quantity: count, nextRegenInSec: count.nullable() }).nullable(),
  weekly: z.object({ limit: positive, remaining: count, costShards: positive }),
  items: z.array(z.object({ pack, claimed: z.boolean() })),
  salvagePreview: z.array(preview),
  craftCatalog: z.array(craftItem),
  achievements: z.array(achievementProgress),
});
export type MarketStateDTO = z.infer<typeof market>;
export type CraftCatalogItemDTO = z.infer<typeof craftItem>;
export type SalvagePreviewItemDTO = z.infer<typeof preview>;

export const LEADERBOARD_LIMIT = 50;
export const LeaderboardTypeSchema = z.enum(['collection', 'score', 'luck']);
function orderedRarities(codes: readonly string[]) {
  return (entries: { rarity: string }[]) =>
    entries.length === codes.length && entries.every((entry, i) => entry.rarity === codes[i]);
}
const highRarity = z.object({ rarity, count });
const leaderboardEntry = z.object({
  uin: id,
  displayName: id,
  level: positive,
  uniqueCards: count,
  totalScore: count,
  highRarityCounts: z.array(highRarity).refine(orderedRarities(ACTIVE_SYSTEM_LOOKUP.highRarityCodes)),
  luckIndex: z.number().nonnegative(),
});
export const FeedEventSchema = z.object({
  id: z.int(),
  type: z.enum(['pull', 'gift']),
  actorUin: id,
  actorName: id,
  rarity: rarity.optional(),
  cardId: id.optional(),
  cardName: id.optional(),
  senderName: id.optional(),
  createdAt: count,
});
export type LeaderboardType = z.infer<typeof LeaderboardTypeSchema>;
export type LeaderboardEntryDTO = z.infer<typeof leaderboardEntry>;
export type LeaderboardHighRarityCountDTO = z.infer<typeof highRarity>;
export type FeedEventDTO = z.infer<typeof FeedEventSchema>;

// The wire contract is identical for the ordinary and time-sliced readers.
function collectionReads(rows: <T>(item: z.ZodType<T>) => z.ZodType<T[]>) {
  return {
    collectionIndex: z.strictObject({ indexRevision: revision, entries: rows(publishedEdition) }),
    collection: z.strictObject({
      indexRevision: revision,
      revision,
      printCursor,
      cards: rows(ownedEdition),
      rates: rows(fraction),
      retained: z
        .strictObject({ from: printCursor, stock: rows(stockItem).refine((items) => items.length > 0) })
        .optional(),
    }),
    collectionSearch: z.strictObject({ revision, matches: rows(match) }),
    giftEligibleCards: z.strictObject({ revision, cards: rows(eligible) }),
  };
}

const signedOut = z.strictObject({ user: z.null(), passcodeRequired: z.boolean() });
const player = z.strictObject({ user });

export const responses = {
  session: z.union([player, signedOut]),
  player,
  login: z.object({ user, isNewUser: z.boolean() }),
  logout: signedOut,
  packs: z.object({ packs: z.array(pack) }),
  odds: progress.extend({
    pityGuaranteedRarity: rarity.nullable(),
    poolSize: positive,
    missing: count,
    packId: id,
    odds: z.array(z.object({ rarity, probability: fraction })).refine(orderedRarities(RARITIES)),
  }),
  openPack,
  openChest: z.object({
    user,
    rewards: z
      .array(grant)
      .nonempty()
      .refine((items) => new Set(items.map((item) => item.pack.id)).size === items.length),
  }),
  market,
  exchangePacks: z
    .object({ received: z.array(grant).nonempty(), baseSpent: positive, enclosure: id.optional(), user })
    .refine((r) => r.received.length === r.baseSpent && r.received.every((item) => item.quantity === 1)),
  restock: z.object({ pack, costShards: positive, user }),
  salvageDuplicates: z.object({ salvagedCards: positive, shardsGained: count, byRarity: counts, user }),
  craftPack: z.object({ pack, costShards: positive, baseSpent: z.literal(1), enclosure: id.optional(), user }),
  ...collectionReads((item) => z.array(item)),
  cardDetail: z.object({
    revision,
    cardId: id,
    firstObtainedAt: count.nullable(),
    card,
    instances: z.array(instance),
  }),
  toggleFavorite: z.object({ cardId: id, isFavorite: z.boolean() }),
  leaderboard: z.object({ type: LeaderboardTypeSchema, entries: z.array(leaderboardEntry).max(LEADERBOARD_LIMIT) }),
  recentFeed: z.object({ events: z.array(FeedEventSchema) }),
  gifts: z.object({ activeCodes: z.array(activeGift), history: z.array(giftHistory) }),
  packGift,
  redeemGift: z.object({
    reclaimedSelf: z.boolean(),
    code: id,
    card: printed,
    instanceCode: id,
    isNew: z.boolean(),
    quantityAfter: positive,
    senderName: id,
    unlockedAchievements: z.array(achievement),
  }),
  cancelGift: z.object({ code: id, instanceCode: id, quantityAfter: positive, status: z.literal('cancelled') }),
};
// An ordinary GET always returns the full resource. Only a caller holding
// the exact previous list may receive confirmation that it still applies.
export const GIFT_ELIGIBILITY_BASE_HEADER = 'X-Gift-Eligibility-Base';
function eligibilityRead(schema: typeof responses.giftEligibleCards) {
  return z.union([schema, z.strictObject({ retained: revision })]);
}
export const GiftEligibilityReadSchema = eligibilityRead(responses.giftEligibleCards);

// Large JSON responses have already been decoded by the time Zod sees
// them. Give the UI a turn before validating large lists, and again after
// roughly half a 60 Hz frame. Only completed lists leave this boundary.
export function cooperativeCollectionReads(pause: () => Promise<void>) {
  const batch = 512;
  function rows<T>(item: z.ZodType<T>): z.ZodType<T[]> {
    const list = z.array(item);
    return z.transform(async (value, ctx) => {
      if (!Array.isArray(value)) {
        ctx.issues.push({ code: 'custom', input: undefined, message: 'Expected collection list' });
        return z.NEVER;
      }
      const out: T[] = [];
      if (value.length > batch * 2) await pause();
      let start = performance.now();
      for (let i = 0; i < value.length; i += batch) {
        const chunk = list.safeParse(value.length <= batch ? value : value.slice(i, i + batch));
        if (!chunk.success) {
          ctx.issues.push({ code: 'custom', input: undefined, message: 'Invalid collection entry' });
          return z.NEVER;
        }
        out.push(...chunk.data);
        if (performance.now() - start >= 8) {
          // oxlint-disable-next-line no-await-in-loop -- Yield before processing another batch on the main thread.
          await pause();
          start = performance.now();
        }
      }
      return out;
    });
  }
  const { giftEligibleCards, ...rest } = collectionReads(rows);
  return { ...rest, giftEligibleCards: eligibilityRead(giftEligibleCards) };
}

export type ApiResponses = { [K in keyof typeof responses]: z.infer<(typeof responses)[K]> };
export type CardDetailDTO = ApiResponses['cardDetail'];

const stored = { 'open-pack': openPack, 'gift-pack': packGift };
export type ReceiptResults = { [K in keyof typeof stored]: z.infer<(typeof stored)[K]> };
export const receiptResults: { [A in keyof ReceiptResults]: ResponseSchema<ReceiptResults[A]> } = stored;
export function receiptSchema<A extends keyof ReceiptResults>(action: A) {
  const result: ResponseSchema<ReceiptResults[A]> = receiptResults[action];
  return z.discriminatedUnion('status', [
    z.object({ status: z.literal('unknown') }),
    z.object({ status: z.literal('committed'), result }),
  ]);
}
export type MutationReceipt<A extends keyof ReceiptResults> = z.infer<ReturnType<typeof receiptSchema<A>>>;

// Fetch exposes decoded JSON chunks. Content-Length may describe compressed bytes.
export const JSON_BYTES_HEADER = 'X-Json-Bytes';

export const ApiEnvelopeSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({ ok: z.literal(false), error: z.object({ code: id, salvagePreview: z.array(preview).optional() }) }),
]);
