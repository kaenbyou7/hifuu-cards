import { regularCard } from '../db/card-scope.js';
import { createHash } from 'node:crypto';
import { MIN_GIFTABLE_CARD_COPIES, type ApiResponses, type GiftEligibleCard } from '@hifuu/shared';
import { asc, eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { availableCardInstances as copies, cardTemplates } from '../db/schema.js';

export const giftLabel = {
  id: cardTemplates.id,
  serial: cardTemplates.serial,
  name: cardTemplates.name,
  rarity: cardTemplates.rarity,
};

const decode = (value: string) => JSON.parse(value) as string[];
const orderedCodes = sql`json_group_array(${copies.code} ORDER BY ${copies.createdAt}, ${copies.code})`.mapWith(decode);

export function readGiftChoices(userUin: string): ApiResponses['giftEligibleCards'] {
  const eligible = db
    .select({ cardId: copies.cardId, codes: orderedCodes.as('codes') })
    .from(copies)
    .where(eq(copies.ownerUin, userUin))
    .groupBy(copies.cardId)
    .having(sql`count(*) >= ${MIN_GIFTABLE_CARD_COPIES}`)
    .as('eligible');
  const cards: GiftEligibleCard[] = db
    .select({ card: giftLabel, codes: eligible.codes })
    .from(eligible)
    .innerJoin(cardTemplates, eq(eligible.cardId, cardTemplates.id))
    .where(regularCard)
    .orderBy(asc(cardTemplates.serial))
    .all();
  return { revision: giftRevision(userUin, cards), cards };
}

function giftRevision(userUin: string, cards: GiftEligibleCard[]) {
  // Bind the exact ordered labels and available copies to this player.
  // Even an unchanged count can hide a transfer or a revised card name.
  return createHash('sha256')
    .update(JSON.stringify([userUin, cards]))
    .digest('hex');
}
