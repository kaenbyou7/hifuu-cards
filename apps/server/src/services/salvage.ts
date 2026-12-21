import { publishedRegularCard } from '../db/card-scope.js';
import { DomainError } from '../errors.js';
import { createHash } from 'node:crypto';
import { ACTIVE_CARD_SYSTEM, RARITIES, type SalvagePreviewItemDTO, type SalvageRequest } from '@hifuu/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { availableCardInstances, cardTemplates, userCards, users } from '../db/schema.js';
import { salvageCopiesTx } from './card-inventory.js';
import { runPlayerMutation } from './player-mutation.js';
import { settlePlayerSupplyAndRead } from './player-service.js';

// One ordered read fixes both the retained copy and the exact set to consume.
// The UI can inspect the retained codes. The write still accepts only a
// digest and recomputes the exact plan inside its transaction.
function planSalvage(userUin: string) {
  const available = availableCardInstances;
  const rows = db
    .select({
      cardId: userCards.cardId,
      code: available.code,
      rarity: cardTemplates.rarity,
      serial: cardTemplates.serial,
      name: cardTemplates.name,
    })
    .from(userCards)
    .innerJoin(cardTemplates, eq(userCards.cardId, cardTemplates.id))
    .innerJoin(available, and(eq(available.ownerUin, userCards.userUin), eq(available.cardId, userCards.cardId)))
    .where(and(eq(userCards.userUin, userUin), publishedRegularCard, eq(userCards.isFavorite, false)))
    .orderBy(asc(userCards.cardId), asc(available.createdAt), asc(available.code))
    .all();

  type Retained = SalvagePreviewItemDTO['cards'][number];
  const byRarity = new Map<string, { cards: Retained[]; copies: Array<[string, string]> }>();
  let kept: Retained | undefined;
  let previous: string | undefined;
  for (const { cardId, code, rarity, serial, name } of rows) {
    if (!kept || previous !== cardId) {
      previous = cardId;
      kept = { serial, name, keptCode: code, duplicateCount: 0 };
      continue;
    }
    const group = byRarity.get(rarity) ?? { cards: [], copies: [] };
    if (!kept.duplicateCount) group.cards.push(kept);
    kept.duplicateCount++;
    group.copies.push([cardId, code]);
    byRarity.set(rarity, group);
  }
  return ACTIVE_CARD_SYSTEM.rarities.map(({ code: rarity, salvageShards: shardsPerCard }) => {
    const { copies, cards } = byRarity.get(rarity) ?? { cards: [], copies: [] };
    const digest = createHash('sha256')
      .update(JSON.stringify([userUin, rarity, shardsPerCard, cards, copies]))
      .digest('hex');
    const preview: SalvagePreviewItemDTO = {
      rarity,
      digest,
      cards,
      shardsPerCard,
      duplicateCount: copies.length,
      totalShards: copies.length * shardsPerCard,
    };
    return { preview, copies };
  });
}

export function getSalvagePreviewForUser(userUin: string) {
  return planSalvage(userUin).map(({ preview }) => preview);
}

export function salvageDuplicatesForUser(userUin: string, operation: SalvageRequest) {
  const { previewDigests } = operation;
  const rarities = operation.rarities.toSorted();
  const input = rarities.flatMap((rarity) => [rarity, previewDigests[rarity] ?? '']);
  return runPlayerMutation(userUin, 'salvage', operation, input, () => {
    const plan = planSalvage(userUin);
    const selected = plan.filter(({ preview }) => rarities.includes(preview.rarity));
    if (selected.some(({ preview }) => preview.digest !== previewDigests[preview.rarity])) {
      throw new DomainError(
        'SALVAGE_PREVIEW_CHANGED',
        plan.map(({ preview }) => preview),
      );
    }

    const codes = selected.flatMap(({ copies }) => copies.map(([, code]) => code));
    if (!codes.length) throw new DomainError('NO_DUPLICATES_TO_SALVAGE');
    salvageCopiesTx(userUin, codes, Math.floor(Date.now() / 1000));
    const shardsGained = selected.reduce((sum, { preview }) => sum + preview.totalShards, 0);
    const byRarity = Object.fromEntries(RARITIES.map((rarity) => [rarity, 0]));
    for (const { preview } of selected) byRarity[preview.rarity] = preview.duplicateCount;
    db.update(users)
      .set({ shards: sql`${users.shards} + ${shardsGained}` })
      .where(eq(users.uin, userUin))
      .run();
    return { salvagedCards: codes.length, shardsGained, byRarity, user: settlePlayerSupplyAndRead(userUin) };
  });
}
