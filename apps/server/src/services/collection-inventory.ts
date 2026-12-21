import { createHash } from 'node:crypto';
import type { ApiResponses } from '@hifuu/shared';
import { asc, eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { ownedCards } from '../db/schema.js';
import { preparePrints } from './catalog-service.js';
import { withOwnershipRates } from './public-stats.js';

type Inventory = ApiResponses['collection'];
type Holding = Pick<typeof ownedCards.$inferSelect, 'cardId' | 'quantity' | 'isFavorite' | 'firstObtainedAt'>;

// Unlocks are permanent. A cursor can identify an unchanged prefix, never
// authorize a read. An out-of-order unlock or a restored snapshot that differs
// from the browser's copy invalidates the prefix without a second request.
function matchPrints(userUin: string, revision: string, indexed: Holding[], base?: string) {
  const digest = createHash('sha256').update(JSON.stringify([userUin, revision]));
  const prefix = Number(base?.split('.', 1)[0]);
  let reuse = 0;
  for (const [i, row] of indexed.entries()) {
    digest.update(JSON.stringify([row.cardId, row.firstObtainedAt]));
    if (i + 1 === prefix && base === `${prefix}.${digest.copy().digest('hex')}`) reuse = prefix;
  }
  return { printCursor: `${indexed.length}.${digest.digest('hex')}`, reuse };
}

function loadCards(
  pending: Map<string, Holding>,
  preview: ReturnType<typeof preparePrints>,
  offIndexRate: (id: string) => number | undefined,
): Inventory['cards'] {
  return Array.from(pending.values(), ({ cardId, quantity, isFavorite, firstObtainedAt }) => {
    const item = preview(cardId);
    if (!item) throw new Error('Missing collection print');
    const rate = offIndexRate(cardId);
    return {
      card: item.card,
      ownerNames: item.ownerNames,
      characterAliases: item.characterAliases,
      archiveDay: item.archiveDay,
      fortune: item.fortune,
      quantity,
      isFavorite,
      firstObtainedAt,
      eventId: item.eventId,
      offIndex: rate === undefined ? undefined : { active: item.active, rate },
    };
  });
}

export function readCollection(userUin: string, base?: string): Inventory {
  return withOwnershipRates(({ cardsById, indexRevision, revision, rates, rateFor }) => {
    const rows = db
      .select({
        cardId: ownedCards.cardId,
        quantity: ownedCards.quantity,
        isFavorite: ownedCards.isFavorite,
        firstObtainedAt: ownedCards.firstObtainedAt,
      })
      .from(ownedCards)
      .where(eq(ownedCards.userUin, userUin))
      .orderBy(asc(ownedCards.firstObtainedAt), asc(ownedCards.cardId))
      .all();
    const pending = new Map<string, Holding>();
    const indexed = [];
    for (const row of rows) {
      pending.set(row.cardId, row);
      const serial = cardsById.get(row.cardId)?.serial;
      if (serial !== undefined) indexed.push({ ...row, serial });
    }
    const { printCursor, reuse } = matchPrints(userUin, revision, indexed, base);
    const stock = indexed.slice(0, reuse).map(({ cardId, serial, quantity, isFavorite }) => {
      pending.delete(cardId);
      return { serial, quantity, isFavorite };
    });
    // Always include retained extras and retired editions. They are outside the published index.
    const preview = preparePrints(pending.keys(), revision);
    const cards = loadCards(pending, preview, (id) => (cardsById.has(id) ? undefined : rateFor(id)));
    return {
      indexRevision,
      revision,
      printCursor,
      rates,
      cards,
      retained: base && reuse ? { from: base, stock } : undefined,
    };
  });
}
