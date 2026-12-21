import { attachMentions, grantReplyTx, resolveWish } from './wish-extras.js';
import { DomainError } from '../errors.js';
import {
  ACTIVE_CARD_SYSTEM,
  type Composition,
  levelRewards,
  milestoneShelf,
  comparePackShelves,
  averagePackOdds,
  formatOddsBreakdown,
  getRaritySpec,
  type ApiResponses,
  type PackGrant,
  type FeedEventDTO,
  type OpenPackResponse,
  type PackDefinitionDTO,
  type PlayerMutationRequest,
  type PulledCardResult,
  type SubmissionRequest,
  type ShelfTier,
  type UnlockedAchievementDTO,
  type UserSummaryDTO,
} from '@hifuu/shared';
import { and, eq, exists, gt, or, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { hasDrawableCards, loadActivePackRows, mapPackRowToDTO } from '../db/pack-catalog.js';
import { packDefinitions, pullLogs, userPacks, users } from '../db/schema.js';
import { loadPrintsByIds } from './catalog-service.js';
import { loadPackCandidates } from './draw-pool.js';
import { packTierPlan, pickWeightedIndex, rollPacks, type RolledCard } from './draw-rolls.js';
import { letterIndex } from '../db/enclosures.js';
import { rollLetters } from './letter-rolls.js';
import { trackAchievementsTx, unlockedIds } from './achievements.js';
import { createMintBatchTx } from './card-inventory.js';
import { addPacksTx } from '../db/pack-supply.js';
import { consumePacksTx, getUserSummary, settleUserSupplyTx } from './player-service.js';
import { runPlayerMutation } from './player-mutation.js';
import { pullEvent, sseHub } from './sse-hub.js';

function availablePackRows(userUin: string, packId?: string) {
  const owned = exists(
    db
      .select({ packId: userPacks.packId })
      .from(userPacks)
      .where(and(eq(userPacks.userUin, userUin), eq(userPacks.packId, packDefinitions.id), gt(userPacks.quantity, 0))),
  );
  return db
    .select()
    .from(packDefinitions)
    .where(
      and(
        packId === undefined ? undefined : eq(packDefinitions.id, packId),
        or(eq(packDefinitions.active, true), owned),
      ),
    );
}

export function getAvailablePacks(userUin: string): PackDefinitionDTO[] {
  const rows = availablePackRows(userUin).all();
  const packs = rows.map((row) => {
    const pack = mapPackRowToDTO(row);
    if (row.active) return pack;
    if (!hasDrawableCards(pack, true)) {
      pack.unavailableCode = 'EMPTY_CARD_POOL';
    }
    return pack;
  });
  attachMentions(packs, userUin);
  return packs;
}

export function getPackOdds(userUin: string, packId: string, composition?: Composition) {
  return db.transaction(() => readPackOdds(userUin, packId, composition));
}

function checkChoice(pack: PackDefinitionDTO, composition?: Composition) {
  if ((pack.filter.theme === 'pilgrimage') !== Boolean(composition)) throw new DomainError('INVALID_INPUT');
}

function readPackOdds(userUin: string, packId: string, composition?: Composition) {
  const packRow = availablePackRows(userUin, packId).get();
  if (!packRow) throw new DomainError('PACK_NOT_FOUND');
  const user = db.select().from(users).where(eq(users.uin, userUin)).get();
  if (!user) throw new DomainError('USER_NOT_FOUND');
  const pack = mapPackRowToDTO(packRow);
  checkChoice(pack, composition);
  if (pack.filter.anomaly) throw new DomainError('INVALID_INPUT');
  const byTier = loadPackCandidates(packRow, pack, undefined, composition);
  const owned = new Set(unlockedIds(userUin));
  const ids = byTier.flatMap((pool, tier) => ((pack.weights[tier] ?? 0) > 0 ? pool.ids : []));
  const plan = packTierPlan(
    pack,
    user,
    byTier.map((pool) => pool.ids.length),
  );
  const { softTier, hardTier } = plan;
  const { softThreshold, hardThreshold } = ACTIVE_CARD_SYSTEM.pity;

  return {
    poolSize: ids.length,
    missing: ids.filter((id) => !owned.has(id)).length,
    level: user.level,
    pitySoft: user.pitySoft,
    pitySoftThreshold: softThreshold,
    pitySoftRarity: getRaritySpec(softTier).code,
    pityHard: user.pityHard,
    pityHardThreshold: hardThreshold,
    pityHardRarity: getRaritySpec(hardTier).code,
    pityGuaranteedRarity: plan.forcedTier < 0 ? null : getRaritySpec(plan.forcedTier).code,
    odds: formatOddsBreakdown(averagePackOdds(plan, pack.cardsPerPack)),
  };
}

function preparePullLog() {
  return db
    .insert(pullLogs)
    .values({
      userUin: sql.placeholder('userUin'),
      packId: sql.placeholder('packId'),
      cardId: sql.placeholder('cardId'),
      rarity: sql.placeholder('rarity'),
      createdAt: sql.placeholder('createdAt'),
    })
    .prepare();
}
let pullLog: ReturnType<typeof preparePullLog> | undefined;

// Fetch unique prints once, then mint and award in the original order.
// Checking achievements after each pack preserves the single-pack timeline.
function issuePacksTx(
  user: Pick<UserSummaryDTO, 'uin' | 'displayName'>,
  packId: string,
  packs: readonly RolledCard[][],
  now: number,
) {
  const prints = loadPrintsByIds([...new Set(packs.flatMap((pack) => pack.map(({ id }) => id)))]);
  const afterPack = trackAchievementsTx(user.uin, now);
  const mint = createMintBatchTx(user.uin);
  const cards: PulledCardResult[] = [];
  const unlockedAchievements: UnlockedAchievementDTO[] = [];
  let highlight: FeedEventDTO | undefined;
  pullLog ??= preparePullLog();

  for (const pack of packs) {
    const issued: PulledCardResult[] = [];
    for (const { id, spec, keywordMatched } of pack) {
      const card = prints.get(id);
      if (!card || card.rarity !== spec.code) throw new DomainError('EMPTY_CARD_POOL');
      issued.push({
        card,
        ...mint(id, now),
        xpGained: spec.xpCharge,
        ...(keywordMatched !== undefined && { keywordMatched }),
      });

      const logged = pullLog.run({ userUin: user.uin, packId, cardId: id, rarity: card.rarity, createdAt: now });
      if (logged.changes !== 1) throw new Error('MISSING_PULL_LOG');
      if (spec.isHighRarity) {
        // The full sequence is already durable in pull_logs at commit.
        // Only the last high-rarity pull needs to signal this transaction.
        highlight = pullEvent({
          id: Number(logged.lastInsertRowid),
          actorUin: user.uin,
          actorName: user.displayName,
          rarity: card.rarity,
          cardId: id,
          cardName: card.name,
          createdAt: now,
        });
      }
    }
    cards.push(...issued);
    unlockedAchievements.push(...afterPack(issued));
  }
  return { cards, unlockedAchievements, highlight };
}

export function openPackForUser(
  userUin: string,
  packId: string,
  keyword: string | undefined,
  operation: SubmissionRequest,
  count = 1,
  composition?: Composition,
): OpenPackResponse {
  let broadcast: FeedEventDTO | undefined;
  const input = [packId, keyword ?? '', count, composition ?? ''];
  const result = runPlayerMutation(userUin, 'open-pack', operation, input, () => {
    const packRow = availablePackRows(userUin, packId).get();
    if (!packRow) throw new DomainError('PACK_NOT_FOUND');
    const pack = mapPackRowToDTO(packRow);
    const now = Math.floor(Date.now() / 1000);
    const user = db.select().from(users).where(eq(users.uin, userUin)).get();
    if (!user) throw new DomainError('USER_NOT_FOUND');

    checkChoice(pack, composition);
    if (keyword && (pack.filter.anomaly || composition)) throw new DomainError('INVALID_INPUT');
    const enclosure = consumePacksTx(userUin, pack, count, now);
    const owned = new Set(unlockedIds(userUin));
    const wish = packRow.active ? resolveWish(pack, keyword) : undefined;
    const roll: ReturnType<typeof rollPacks> & Pick<OpenPackResponse, 'reveals'> = pack.filter.anomaly
      ? rollLetters(user, letterIndex(!packRow.active && !hasDrawableCards(pack)), pack.filter.anomaly, count, owned)
      : rollPacks(user, pack, loadPackCandidates(packRow, pack, wish?.when.name ?? keyword, composition), count, owned);
    const { packs, progress } = roll;
    const { cards, unlockedAchievements, highlight } = issuePacksTx(user, pack.id, packs, now);
    // A reply belongs to the request, outside the per-pack roll and its
    // XP, pity, public log, achievement and feed accounting.
    const extras = wish && !owned.has(wish.id) ? grantReplyTx(userUin, wish, now) : undefined;
    broadcast = highlight;
    const { level, xpCells, pitySoft, pityHard } = progress;
    const { chestsGained, levelShardsGained } = levelRewards(user.level, level);
    db.update(users)
      .set({
        level,
        xpCells,
        pitySoft,
        pityHard,
        chests: user.chests + chestsGained,
        // Achievements may already have credited shards in this transaction.
        shards: sql`${users.shards} + ${levelShardsGained}`,
      })
      .where(eq(users.uin, userUin))
      .run();

    return {
      packId: pack.id,
      packsOpened: count,
      ...(keyword ? { keyword } : {}),
      ...(composition && { composition }),
      ...(enclosure && { enclosure }),
      ...(roll.reveals && { reveals: roll.reveals }),
      ...(extras && { extras }),
      cards,
      levelsGained: level - user.level,
      chestsGained,
      levelShardsGained,
      unlockedAchievements,
      user: getUserSummary(userUin, now),
    };
  });

  if (broadcast) sseHub.publish(broadcast);
  return result;
}

// Compact catalogs may omit a milestone shelf. Roll the substitute
// shelf first, so adding a pack to a shelf never raises its probability.
const alternateShelves = [
  { shelf: 'normal', weight: 40 },
  { shelf: 'blue', weight: 30 },
  { shelf: 'special', weight: 15 },
  { shelf: 'purple', weight: 12 },
  { shelf: 'gold', weight: 3 },
] as const satisfies readonly { shelf: Exclude<ShelfTier, 'base'>; weight: number }[];
const alternateWeights = alternateShelves.map(({ weight }) => weight);

function pickRandomPack(list: PackDefinitionDTO[] | undefined) {
  return list?.[Math.floor(Math.random() * list.length)];
}

export function openChestForUser(
  userUin: string,
  mode: 'all' | 'one',
  operation: PlayerMutationRequest,
): ApiResponses['openChest'] {
  return runPlayerMutation(userUin, 'open-chest', operation, [mode], () => {
    const user = db.select().from(users).where(eq(users.uin, userUin)).get();
    if (!user) throw new DomainError('USER_NOT_FOUND');
    if (user.chests <= 0) throw new DomainError('NO_CHESTS_AVAILABLE');
    // A compact catalogue may award the base pack. Pay out accrued stock
    // first so a chest above the regeneration cap is still an extra pack.
    const now = Math.floor(Date.now() / 1000);
    settleUserSupplyTx(userUin, now);

    // A custom refill pack may occupy any shelf. Only award it when it is
    // the sole choice. For an empty substitute shelf keep the ID-order rule.
    const allPacks = loadActivePackRows()
      .map(mapPackRowToDTO)
      .filter((pack) => !pack.filter.anomaly);
    const rewardsPool = allPacks.filter((pack) => !pack.isFreeBase);
    const byShelf = Map.groupBy(rewardsPool, (pack) => pack.shelf);
    const fallback = rewardsPool[0] ?? allPacks[0];
    if (!fallback) throw new DomainError('NO_PACKS_CONFIGURED');

    const chestsToOpen = mode === 'one' ? 1 : user.chests;
    const rewardMap = new Map<string, PackGrant>();

    // Ordinary levels already paid shards. Reconstruct only the unclaimed
    // milestones, including a single gold award for a shared multiple.
    const pending: ShelfTier[] = [];
    for (let level = user.level; level > 1 && pending.length < user.chests; level--) {
      const shelf = milestoneShelf(level);
      if (shelf) pending.push(shelf);
    }
    if (pending.length !== user.chests) throw new Error('Invalid milestone count');

    for (const shelf of pending.toReversed().slice(0, chestsToOpen)) {
      let chosen = pickRandomPack(byShelf.get(shelf));
      if (!chosen) {
        const alternate = alternateShelves[pickWeightedIndex(alternateWeights)];
        if (!alternate) throw new Error('Invalid chest shelf roll');
        chosen = pickRandomPack(byShelf.get(alternate.shelf)) ?? fallback;
      }

      const prev = rewardMap.get(chosen.id);
      if (prev) {
        prev.quantity++;
      } else {
        rewardMap.set(chosen.id, { pack: chosen, quantity: 1 });
      }
    }

    db.update(users)
      .set({ chests: user.chests - chestsToOpen })
      .where(eq(users.uin, userUin))
      .run();

    for (const item of rewardMap.values()) {
      addPacksTx(userUin, item.pack.id, item.quantity);
    }

    const rewards = Array.from(rewardMap.values()).toSorted((a, b) => comparePackShelves(a.pack, b.pack));
    return {
      rewards,
      user: getUserSummary(userUin, now),
    };
  });
}
