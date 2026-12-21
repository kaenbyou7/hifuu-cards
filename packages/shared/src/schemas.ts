import { normalizeCardInstanceCode } from './identifiers.js';
import { graphemePrefix, sanitizeDisplayText } from './text-sanitize.js';
import { MediaFilenameSchema } from './media.js';
import { ICON_NAMES } from './icons.js';
import { sourceText, visibleText, z } from './validation.js';
import { CardAppearanceSchema, CompositionSchema, PackAppearanceSchema } from './appearance.js';
import { ACTIVE_CARD_SYSTEM, touhouArchiveSchema } from './card-systems/active.js';
import type { CardSystemSpec } from './engine/card-system.js';
import { MARKET_SLOT_PICK_LIMIT, MAX_CARDS_PER_PACK, MAX_PACKS_PER_OPEN } from './gacha-math.js';
import { SHELF_TIERS } from './types.js';

export const SEED_VERSION = '4.0';
export const IconNameSchema = z.enum(ICON_NAMES);
export const ShelfTierSchema = z.enum(SHELF_TIERS);

export function createRaritySchema(system: CardSystemSpec = ACTIVE_CARD_SYSTEM) {
  const codes = system.rarities.map((r) => r.code);
  return z.enum(codes, {
    message: `稀有度必须属于 [${codes.join(', ')}]`,
  });
}

export function createCardKindSchema(system: CardSystemSpec = ACTIVE_CARD_SYSTEM) {
  const kinds = system.kinds.map((k) => k.id);
  return z.enum(kinds, {
    message: `卡牌类别必须属于 [${kinds.join(', ')}]`,
  });
}

export const AnomalySchema = z.enum(['gathering', 'testimony', 'doubles', 'oneDay', 'fortune', 'nine']);
export type Anomaly = z.infer<typeof AnomalySchema>;
export function enclosureSize(type: Anomaly) {
  return type === 'nine' ? 9 : 6;
}

function createPackFilterSchema(system: CardSystemSpec) {
  return z
    .strictObject({
      kinds: z.array(createCardKindSchema(system)).optional(),
      tags: z.array(visibleText).optional(),
      onlyMemberCards: z.boolean().optional(),
      onlyBots: z.boolean().optional(),
      excludeBots: z.boolean().optional(),
      bondWeighted: z.boolean().optional(),
      keywordSearch: z.boolean().optional(),
      theme: z.enum(['solo', 'chorus', 'duet', 'parade', 'midnight', 'saga', 'year2023', 'pilgrimage']).optional(),
      anomaly: AnomalySchema.optional(),
    })
    .refine(({ onlyBots, excludeBots }) => !(onlyBots && excludeBots), {
      path: ['excludeBots'],
      message: '不能同时仅抽取和排除机器人',
    });
}
export const PackFilterSchema = createPackFilterSchema(ACTIVE_CARD_SYSTEM);

// Route identifiers must survive a browser URL, JS record keys and SQLite TEXT unchanged.
const stableId = visibleText
  .max(128)
  .refine(
    (id) =>
      id === id.trim() &&
      !/[/\\?#\p{Cc}]/u.test(id) &&
      !['.', '..', 'prototype'].includes(id) &&
      !Object.hasOwn(Object.prototype, id),
    '无效的稳定标识',
  );
const memberId = stableId.refine((id) => !/^\d+$/.test(id), '请使用数据集内的成员标识');

export const MAX_PACK_KEYWORD_LENGTH = 32;
const mentionText = visibleText.trim().refine((s) => {
  const key = normalizeSearchTerm(s);
  return key.length > 0 && !key.startsWith('@');
}, '请输入不带 @ 前缀的提及文字');
export const WishMentionSchema = z.strictObject({
  name: mentionText.max(MAX_PACK_KEYWORD_LENGTH - 1),
  aliases: z.array(mentionText.max(MAX_PACK_KEYWORD_LENGTH)).optional(),
});
export const CardExtraSchema = z.strictObject({
  number: z.int().positive(),
  when: WishMentionSchema.extend({ type: z.literal('wish-mention'), packId: stableId }),
  reply: visibleText.trim().max(100),
});
export type CardExtra = z.infer<typeof CardExtraSchema>;

export const SeedMemberSchema = z.strictObject({
  uin: memberId,
  displayName: visibleText.trim(),
  role: z.enum(['member', 'owner', 'admin', 'former']).default('member'),
  isBot: z.boolean().default(false),
  avatarPath: MediaFilenameSchema.nullable().optional(),
});

// A catalog must specify its archive shape. Never discard an edition's
// static type or silently accept arbitrary keys through a record fallback.
interface Archive {
  [key: string]: unknown;
  relatedCardIds?: string[];
  ownerAliases?: { uin: string }[];
}
export function createSeedCardSchema<A extends Archive>(system: CardSystemSpec, archive: z.ZodType<A>) {
  const rarityCheck = createRaritySchema(system);
  const kindCheck = createCardKindSchema(system);

  return z.strictObject({
    id: stableId,
    serial: z.number().int().min(1),
    kind: kindCheck,
    isMemberCard: z.boolean().optional(),
    memberUin: memberId,
    coOwnerUins: z.array(memberId).optional(),
    name: visibleText,
    subtitle: sourceText.nullable().optional(),
    summary: sourceText.default(''),
    rarity: rarityCheck,
    score: z.number().int().min(0).max(9999),
    mediaPath: MediaFilenameSchema.nullable().optional(),
    tags: z.array(visibleText).default([]),
    unlockHint: visibleText.trim().max(100).optional(),
    eventId: stableId.optional(),
    appearance: CardAppearanceSchema.optional(),
    extra: CardExtraSchema.optional(),
    archive,
  });
}

// Leave addition headroom in a JS-safe player balance when several
// achievements unlock on the same draw or are combined with saved stock.
const grantAmount = z.int32().nonnegative();

export function createSeedPackSchema(system: CardSystemSpec = ACTIVE_CARD_SYSTEM) {
  const weight = z.number().min(0).max(Number.MAX_SAFE_INTEGER);
  return z
    .strictObject({
      id: stableId,
      name: visibleText,
      description: sourceText.default(''),
      shelf: ShelfTierSchema,
      cardsPerPack: z.number().int().min(1).max(MAX_CARDS_PER_PACK).default(5),
      starterQuantity: grantAmount.default(0),
      weights: z.partialRecord(createRaritySchema(system), weight),
      filter: createPackFilterSchema(system).default({}),
      appearance: PackAppearanceSchema.optional(),
      isFreeBase: z.boolean().default(false),
    })
    .superRefine((pack, ctx) => {
      const { anomaly, theme, keywordSearch } = pack.filter;
      if (anomaly) {
        if (
          Object.keys(pack.filter).length !== 1 ||
          Object.keys(pack.weights).length ||
          pack.cardsPerPack !== enclosureSize(anomaly) ||
          pack.starterQuantity ||
          pack.isFreeBase ||
          pack.shelf !== 'special'
        )
          ctx.addIssue({
            code: 'custom',
            message: '异变包只接受固定张数、独立规则、空权重和特殊货架，不能用作初始或补给包',
          });
      } else if (!Object.values(pack.weights).some((value) => (value ?? 0) > 0)) {
        ctx.addIssue({ code: 'custom', path: ['weights'], message: '卡包至少需要一个正权重' });
      }
      if (theme === 'pilgrimage' && keywordSearch)
        ctx.addIssue({ code: 'custom', path: ['filter'], message: '巡礼包不能同时许愿' });
    });
}

export const SeedBondSchema = z.strictObject({
  uinA: memberId,
  uinB: memberId,
  weight: z.number().min(0).max(Number.MAX_SAFE_INTEGER),
});

export const SeedKeywordSchema = z.strictObject({
  keyword: visibleText.trim(),
  cardId: stableId,
});

function createAchievementRuleSchema(system: CardSystemSpec) {
  const count = z.number().int().positive();
  return z.discriminatedUnion('type', [
    z.strictObject({
      type: z.enum(['pulls_gte', 'unique_members_gte', 'collect_bots', 'non_member_cards_gte', 'unique_cards_gte']),
      count,
    }),
    z.strictObject({ type: z.literal('kind_cards_gte'), count, kind: createCardKindSchema(system) }),
  ]);
}

function createSeedAchievementSchema(system: CardSystemSpec) {
  return z.strictObject({
    id: stableId,
    title: visibleText,
    description: visibleText,
    icon: IconNameSchema.default('trophy'),
    rule: createAchievementRuleSchema(system),
    rewardPackId: stableId,
    rewardPackCount: grantAmount.positive().default(1),
    rewardShards: grantAmount.default(0),
  });
}

export const SeedAchievementSchema = createSeedAchievementSchema(ACTIVE_CARD_SYSTEM);
export type AchievementRule = z.infer<typeof SeedAchievementSchema.shape.rule>;

export function createSeedBundleSchema<A extends Archive>(system: CardSystemSpec, archive: z.ZodType<A>) {
  return z
    .strictObject({
      schemaVersion: z.literal(SEED_VERSION),
      systemId: z.literal(system.id),
      generatedAt: z.iso.datetime({ offset: true }),
      groupCode: stableId,
      members: z.array(SeedMemberSchema),
      packs: z.array(createSeedPackSchema(system)).min(1, '卡池至少需要一个卡包'),
      cards: z.array(createSeedCardSchema(system, archive)).min(1, '卡池至少需要一张卡牌'),
      bonds: z.array(SeedBondSchema).default([]),
      keywords: z.array(SeedKeywordSchema).default([]),
      achievements: z.array(createSeedAchievementSchema(system)).default([]),
    })
    .superRefine((bundle, ctx) => {
      const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
      const unique = <K extends string | number>(table: string, column: string, values: K[]) => {
        const keys = new Set<K>();
        values.forEach((key, i) => {
          if (keys.has(key)) issue([table, i, column], '与包内已有记录重复');
          keys.add(key);
        });
        return keys;
      };
      const members = unique(
        'members',
        'uin',
        bundle.members.map((m) => m.uin),
      );
      const cards = unique(
        'cards',
        'id',
        bundle.cards.map((c) => c.id),
      );
      const packs = unique(
        'packs',
        'id',
        bundle.packs.map((p) => p.id),
      );
      unique(
        'cards',
        'serial',
        bundle.cards.map((c) => c.serial),
      );
      unique(
        'achievements',
        'id',
        bundle.achievements.map((a) => a.id),
      );
      unique(
        'keywords',
        'keyword',
        bundle.keywords.map((k) => JSON.stringify([normalizeSearchTerm(k.keyword), k.cardId])),
      );
      unique(
        'bonds',
        'uinB',
        bundle.bonds.map((b) => JSON.stringify([b.uinA, b.uinB].toSorted())),
      );

      const checkMember = (uin: string, path: (string | number)[]) => {
        if (!members.has(uin)) issue(path, '成员不在本次导入包内');
      };
      const numbers = new Set<number>();
      const mentions = new Set<string>();
      const plates = new Set<string>();
      const hidden = new Set(bundle.cards.filter((c) => c.extra).map((c) => c.id));
      const wishPacks = new Set(bundle.packs.filter((p) => p.filter.keywordSearch).map((p) => p.id));
      const panoramaHalves = new Set<string>();
      bundle.cards.forEach((card, i) => {
        if (card.extra) {
          const { number, when } = card.extra;
          if (numbers.has(number)) issue(['cards', i, 'extra', 'number'], '番外编号重复');
          numbers.add(number);
          if (!wishPacks.has(when.packId)) issue(['cards', i, 'extra', 'when', 'packId'], '番外需要支持关键词的卡包');
          for (const term of [when.name, ...(when.aliases ?? [])]) {
            const key = JSON.stringify([when.packId, normalizeSearchTerm(term)]);
            if (mentions.has(key)) issue(['cards', i, 'extra', 'when'], '同一个卡包内的提及或别名重复');
            mentions.add(key);
          }
          if (card.unlockHint) issue(['cards', i, 'unlockHint'], '番外不能有公开提示');
        }
        const plate = card.appearance?.plate;
        if (plate) {
          if (plates.has(plate)) issue(['cards', i, 'appearance', 'plate'], '专属印版只能用于一张卡');
          plates.add(plate);
        }
        const links = card.archive.relatedCardIds;
        if (links) {
          const linked = new Set<string>();
          links.forEach((id, j) => {
            const path = ['cards', i, 'archive', 'relatedCardIds', j];
            if (!cards.has(id)) issue(path, '关联卡牌不在本次导入包内');
            else if (id === card.id) issue(path, '不能关联自身');
            else if (hidden.has(id)) issue(path, '不能在关联卡中公开番外 ID');
            else if (linked.has(id)) issue(path, '关联卡牌重复');
            linked.add(id);
          });
        }
        const panel = card.appearance?.panorama;
        if (panel) {
          const key = JSON.stringify([panel.id, panel.half]);
          if (panoramaHalves.has(key)) issue(['cards', i, 'appearance', 'panorama'], '同一幅合绘的同侧只能指定一张卡');
          panoramaHalves.add(key);
        }
        checkMember(card.memberUin, ['cards', i, 'memberUin']);
        const owners = new Set([card.memberUin]);
        card.coOwnerUins?.forEach((uin, j) => {
          const path = ['cards', i, 'coOwnerUins', j];
          checkMember(uin, path);
          if (owners.has(uin)) issue(path, '共同归属重复');
          owners.add(uin);
        });
        const aliases = card.archive.ownerAliases;
        if (aliases) {
          const seen = new Set<string>();
          aliases.forEach(({ uin }, j) => {
            const path = ['cards', i, 'archive', 'ownerAliases', j, 'uin'];
            if (!owners.has(uin)) issue(path, '历史别名需要属于这张卡的成员');
            if (seen.has(uin)) issue(path, '同一成员的历史别名重复');
            seen.add(uin);
          });
        }
      });
      bundle.bonds.forEach(({ uinA, uinB }, i) => {
        checkMember(uinA, ['bonds', i, 'uinA']);
        checkMember(uinB, ['bonds', i, 'uinB']);
        if (uinA === uinB) issue(['bonds', i, 'uinB'], '羁绊需要两位不同的成员');
      });
      bundle.keywords.forEach(({ cardId }, i) => {
        if (!cards.has(cardId)) issue(['keywords', i, 'cardId'], '卡牌不在本次导入包内');
      });
      const enclosures = bundle.packs.filter((p) => p.filter.anomaly);
      if (
        enclosures.length &&
        (enclosures.length !== AnomalySchema.options.length ||
          new Set(enclosures.map((p) => p.filter.anomaly)).size !== enclosures.length ||
          !bundle.packs.some((p) => p.isFreeBase))
      )
        issue(['packs'], '夹封需要一个补给包和每种异变各一包');
      bundle.achievements.forEach(({ rewardPackId }, i) => {
        if (enclosures.some((p) => p.id === rewardPackId))
          issue(['achievements', i, 'rewardPackId'], '成就不能奖励异变包');
        if (!packs.has(rewardPackId)) issue(['achievements', i, 'rewardPackId'], `奖励卡包 ${rewardPackId} 未启用`);
      });
      if (!bundle.packs.some((pack) => pack.starterQuantity > 0))
        issue(['packs'], '至少一种卡包需要设置新玩家的初始数量');
      const firstBase = bundle.packs.findIndex((p) => p.isFreeBase);
      bundle.packs.forEach((pack, i) => {
        if (pack.isFreeBase && i !== firstBase)
          issue(['packs', i, 'isFreeBase'], '卡池最多只能设置一种自动恢复的基础包');
      });
    });
}

export const SeedBundleSchema = createSeedBundleSchema(ACTIVE_CARD_SYSTEM, touhouArchiveSchema.default({}));
export type SeedBundle = z.infer<typeof SeedBundleSchema>;

const NON_SEARCHABLE_KEY_RE = /(?:File(?:name)?|Path|Url|Uin|Ids?|Key|featuredCommentaryStyle|unlockHint)$/i;

/**
 * Search prose, not stable keys, private filenames or the selected voice ID.
 */
export function extractGenericSearchText(parts: readonly unknown[]): string {
  const collected: string[] = [];
  const visit = (val: unknown, key?: string) => {
    if (val == null) return;
    if (key && NON_SEARCHABLE_KEY_RE.test(key)) return;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed) collected.push(trimmed);
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) visit(item);
      return;
    }
    if (typeof val === 'object') {
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        visit(v, k);
      }
    }
  };
  for (const p of parts) visit(p);
  return collected.join(' ');
}

// Store a folded search index without altering what the card displays.
export function normalizeSearchTerm(value: string) {
  return sanitizeDisplayText(value).normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
}

// Request DTO Schemas
export const MAX_GROUP_PASSCODE_LENGTH = 64;
export const MAX_NICKNAME_LENGTH = 24;
export const LOGIN_PIN_LENGTH = 4;
export const MAX_COLLECTION_SEARCH_LENGTH = 160;
export const CollectionSearchSchema = z.strictObject({
  query: z
    .string()
    .max(MAX_COLLECTION_SEARCH_LENGTH)
    .refine((value) => value.isWellFormed()),
});

// A nickname or spell name can itself look like a serial, tag or copy
// code. Quote the entire label and budget for both delimiters. Plain tags
// keep the compact syntax only when folding and clipping leave it unambiguous.
export function archiveSearchQuery(label: string, kind: 'text' | 'tag'): string {
  const term = sanitizeDisplayText(label);
  const prefix = kind === 'tag' ? '#' : '';
  const limit = MAX_COLLECTION_SEARCH_LENGTH - prefix.length;
  if (kind === 'tag') {
    const plain = graphemePrefix(term, limit);
    if (plain && !/[\s"]|^\d+$/u.test(normalizeSearchTerm(plain))) return `#${plain}`;
  }
  // An exceptionally long ZWJ sequence might fill the entire field.
  const literal = graphemePrefix(term, limit - 2) || term[Symbol.iterator]().next().value || '';
  return `${prefix}"${literal}"`;
}

const LOGIN_PIN_RE = new RegExp(`^\\d{${LOGIN_PIN_LENGTH}}$`);
export const PinLoginSchema = z.strictObject({
  nickname: z
    .string()
    .trim()
    .min(1, '请输入你的昵称')
    .max(MAX_NICKNAME_LENGTH, `昵称最多 ${MAX_NICKNAME_LENGTH} 个字符`)
    .refine((name) => name.isWellFormed() && name === sanitizeDisplayText(name)),
  pin: z.string().trim().regex(LOGIN_PIN_RE, `请输入 ${LOGIN_PIN_LENGTH} 位数字密码`),
  groupPasscode: z.string().trim().max(MAX_GROUP_PASSCODE_LENGTH).optional(),
  allowCreate: z.boolean().optional(),
});
export type PinLoginRequest = z.infer<typeof PinLoginSchema>;

export const PlayerMutationSchema = z.strictObject({
  requestId: z.uuidv4(),
  expectedUserUin: z.string().min(1).max(128),
});
export type PlayerMutationRequest = z.infer<typeof PlayerMutationSchema>;

// Consumption is always explicit. Looking up an existing receipt is a separate GET.
const SubmissionSchema = PlayerMutationSchema.extend({ intent: z.literal('submit') });
export type SubmissionRequest = z.infer<typeof SubmissionSchema>;
// Short operations can be reconciled without serving historical balances or gift codes.
export const StatusReceiptActionSchema = z.enum([
  'open-chest',
  'market-exchange',
  'market-restock',
  'craft-pack',
  'salvage',
  'gift-cancel',
  'gift-redeem',
]);
export type StatusReceiptAction = z.infer<typeof StatusReceiptActionSchema>;
export const ReceiptStatusSchema = z.strictObject({ status: z.enum(['committed', 'unknown']) });
export const ReceiptParamsSchema = z.object({
  action: z.union([z.enum(['open-pack', 'gift-pack']), StatusReceiptActionSchema]),
  requestId: PlayerMutationSchema.shape.requestId,
});
// A stored intent must specify the quantity. Only the HTTP endpoint permits omission for one pack.
export const OpenPackInputSchema = z.strictObject({
  composition: CompositionSchema.optional(),
  packId: stableId,
  keyword: z
    .string()
    .trim()
    .max(MAX_PACK_KEYWORD_LENGTH)
    .refine((value) => value.isWellFormed())
    .optional(),
  count: z.number().int().min(1).max(MAX_PACKS_PER_OPEN),
});
export type OpenPackInput = z.infer<typeof OpenPackInputSchema>;

export const OpenPackSchema = SubmissionSchema.extend({
  ...OpenPackInputSchema.shape,
  count: OpenPackInputSchema.shape.count.default(1),
});

export const OpenChestSchema = PlayerMutationSchema.extend({ mode: z.enum(['one', 'all']) });

// Never charge a different base pack or spend a new day's allowance from a stale screen.
export const MarketOrderSchema = PlayerMutationSchema.extend({
  slotId: z.int().nonnegative(),
  basePackId: stableId,
});
export const ExchangePacksSchema = MarketOrderSchema.extend({
  packIds: z
    .array(stableId)
    .min(1)
    .max(MARKET_SLOT_PICK_LIMIT)
    .refine((ids) => new Set(ids).size === ids.length),
});
export type MarketOrder = z.infer<typeof MarketOrderSchema>;
export type ExchangePacksRequest = z.infer<typeof ExchangePacksSchema>;

export function createSalvageDuplicatesSchema(system: CardSystemSpec = ACTIVE_CARD_SYSTEM) {
  const rarityCheck = createRaritySchema(system);
  return PlayerMutationSchema.extend({
    rarities: z.array(rarityCheck).min(1).max(system.rarities.length),
    previewDigests: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/)),
  }).refine(
    ({ rarities, previewDigests }) =>
      new Set(rarities).size === rarities.length &&
      Object.keys(previewDigests).length === rarities.length &&
      rarities.every((code) => Object.hasOwn(previewDigests, code)),
  );
}

export const SalvageDuplicatesSchema = createSalvageDuplicatesSchema(ACTIVE_CARD_SYSTEM);
export type SalvageRequest = z.infer<typeof SalvageDuplicatesSchema>;

// The server still sets the price. Refuse a stale quote after a catalogue
// change rather than charging a different amount from the displayed one.
export const PricedMarketOrderSchema = MarketOrderSchema.extend({
  expectedCostShards: z.int().positive(),
});
export type PricedMarketOrder = z.infer<typeof PricedMarketOrderSchema>;
export const CraftPackSchema = PricedMarketOrderSchema.extend({
  packId: stableId,
});

export type CraftPackRequest = z.infer<typeof CraftPackSchema>;

export const ToggleFavoriteSchema = z.strictObject({
  favorite: z.boolean(),
  expectedUserUin: PlayerMutationSchema.shape.expectedUserUin,
});

export const PackGiftInputSchema = z.strictObject({
  cardId: stableId,
  instanceCode: z.string().transform(normalizeCardInstanceCode).pipe(z.string()),
});
export type PackGiftInput = z.infer<typeof PackGiftInputSchema>;
export const PackGiftSchema = SubmissionSchema.extend(PackGiftInputSchema.shape);

export const GiftCodeMutationSchema = PlayerMutationSchema.extend({
  code: z.string().trim().min(1, '请输入序列号').max(64),
});
