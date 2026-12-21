import { kindMessage, rarityAppearance } from '../card-content/catalog.js';
import {
  ARCHIVE_UTC_OFFSET,
  getRaritySpec,
  getRarityTier,
  graphemePrefix,
  type ApiResponses,
  type FeedEventDTO,
  type OpenPackResponse,
  type PackDefinitionDTO,
  type Rarity,
  type UnlockedAchievementDTO,
  type UserSummaryDTO,
} from '@hifuu/shared';
import { formats, t } from './index.js';

export function formatLevelRewards({ levelsGained, chestsGained, levelShardsGained }: OpenPackResponse): string {
  const rewards = [];
  if (levelShardsGained) rewards.push(t('draw.levelShards', { count: levelShardsGained }));
  if (chestsGained) rewards.push(t('draw.levelChests', { count: chestsGained }));
  return t('draw.levels', { levels: levelsGained, rewards: formats.list(rewards) });
}

export function rarityName(rarity: Rarity | number): string {
  const code = typeof rarity === 'number' ? getRaritySpec(rarity).code : rarity;
  return t(rarityAppearance(code).message);
}

export function kindName(kind: string): string {
  return t(kindMessage(kind));
}

export function isPackAvailable(pack: PackDefinitionDTO): boolean {
  return !pack.unavailableCode;
}

export function formatCollectionProgress(user: UserSummaryDTO): string {
  return t('collection.fullProgress', {
    owned: user.uniqueCards,
    total: user.totalCards,
    members: user.uniqueMembers,
    totalMembers: user.totalMembers,
  });
}

export function formatPackQuantities(items: readonly { pack: PackDefinitionDTO; quantity: number }[]) {
  return formats.list(
    items.map(({ pack, quantity }) => t('typography.itemQuantity', { item: pack.name, count: quantity })),
  );
}

export function formatChestReward(rewards: ApiResponses['openChest']['rewards']) {
  const count = rewards.reduce((sum, item) => sum + item.quantity, 0);
  const packs = formatPackQuantities(rewards);
  // Keep the total intact. Truncate only names, never a quantity or its closing quote.
  const preview = packs.length <= 36 ? packs : formats.list(rewards.map(({ pack }) => pack.name));
  const detail = preview.length <= 36 ? preview : graphemePrefix(preview, 32) + t('typography.ellipsis');
  return {
    summary: t('typography.titleAndDetail', { title: t('chest.summary', { count }), detail }),
    history: t('chest.received', { packs }),
  };
}

export function formatAchievementRewards(achievements: readonly UnlockedAchievementDTO[]) {
  return achievements
    .map(({ title, rewardPackName, rewardPackCount, rewardShards }) =>
      t('rewards.achievement', {
        title,
        pack: rewardPackName,
        count: rewardPackCount,
        bonus: rewardShards > 0 ? t('rewards.bonusShards', { count: rewardShards }) : '',
      }),
    )
    .join('\n');
}

export function formatFeedAction(event: FeedEventDTO, card = event.cardName): string {
  if (event.type === 'gift') {
    if (!card) return t('feed.giftUnknownAction');
    return event.senderName
      ? t('feed.giftAction', { sender: event.senderName, card })
      : t('feed.giftCardAction', { card });
  }
  if (!card) return t('feed.pullUnknownAction');
  return t('feed.pullAction', { card });
}

export function formatFeedEvent(event: FeedEventDTO): string {
  const card =
    event.cardName && event.rarity
      ? t('card.rarityAndName', { rarity: event.rarity, name: event.cardName })
      : event.cardName;
  return t('feed.announcement', { player: event.actorName, action: formatFeedAction(event, card) });
}

export function formatPity(odds: ApiResponses['odds']) {
  const { pityGuaranteedRarity: guaranteed } = odds;
  const highest = odds.odds.at(-1)?.rarity;
  const floor = (code: string) =>
    code === highest ? rarityName(code) : t('draw.pityFloor', { rarity: rarityName(code) });
  const forcedTier = guaranteed ? getRarityTier(guaranteed) : -1;
  const progress = (code: string, missed: number, limit: number) => {
    const rarity = floor(code);
    if (missed + 1 >= limit && forcedTier < getRarityTier(code)) {
      return t('draw.pityDeferred', { rarity, missed });
    }
    return missed ? t('draw.pityProgress', { rarity, missed, limit }) : t('draw.pityStart', { rarity, limit });
  };
  return {
    next: guaranteed
      ? t(guaranteed === highest ? 'draw.pityNext' : 'draw.pityNextMinimum', {
          rarity: rarityName(guaranteed),
        })
      : null,
    soft: progress(odds.pitySoftRarity, odds.pitySoft, odds.pitySoftThreshold),
    hard: progress(odds.pityHardRarity, odds.pityHard, odds.pityHardThreshold),
  };
}

export function formatArchiveDate(raw: Parameters<typeof formats.archiveDate>[0]) {
  const date = formats.archiveDate(raw);
  if (!date) return null;
  return {
    calendar: date.calendar,
    clock: date.time ? t('date.cardTime', { time: date.time, zone: ARCHIVE_UTC_OFFSET }) : undefined,
  };
}
