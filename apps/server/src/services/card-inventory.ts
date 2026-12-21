import { DomainError } from '../errors.js';
import { randomBytes } from 'node:crypto';
import {
  CARD_CODE_ALPHABET,
  CARD_INSTANCE_CODE_LENGTH,
  formatCardInstanceCode,
  GIFT_CODE_BODY_LENGTH,
  formatGiftSerial,
  MIN_GIFTABLE_CARD_COPIES,
  type CardInstanceDTO,
} from '@hifuu/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { textSet } from '../db/text-set.js';
import { availableCardInstances, cardInstances, giftCodes, userCards } from '../db/schema.js';

export function loadAvailableInstances(userUin: string, onlyCard?: string): Map<string, CardInstanceDTO[]> {
  const rows = db
    .select({
      cardId: availableCardInstances.cardId,
      code: availableCardInstances.code,
      createdAt: availableCardInstances.createdAt,
      obtainedVia: availableCardInstances.obtainedVia,
    })
    .from(availableCardInstances)
    .where(
      and(
        eq(availableCardInstances.ownerUin, userUin),
        onlyCard === undefined ? undefined : eq(availableCardInstances.cardId, onlyCard),
      ),
    )
    .orderBy(asc(availableCardInstances.createdAt), asc(availableCardInstances.code))
    .all();

  const byCard = new Map<string, CardInstanceDTO[]>();
  for (const { cardId, ...row } of rows) {
    const instance = { ...row, obtainedVia: row.obtainedVia as CardInstanceDTO['obtainedVia'] };
    const group = byCard.get(cardId);
    if (group) group.push(instance);
    else byCard.set(cardId, [instance]);
  }
  return byCard;
}

function prepareAcquisition() {
  const user = sql.placeholder('user');
  const card = sql.placeholder('card');
  const now = sql.placeholder('now');
  const mint = db
    .insert(cardInstances)
    .values({
      code: sql.placeholder('code'),
      cardId: card,
      ownerUin: user,
      createdAt: now,
    })
    .onConflictDoNothing({ target: cardInstances.code })
    .prepare();
  const record = db
    .insert(userCards)
    .values({ userUin: user, cardId: card, firstObtainedAt: now })
    .onConflictDoNothing({ target: [userCards.userUin, userCards.cardId] })
    .prepare();
  const count = db
    .select({ quantity: sql<number>`count(*)` })
    .from(availableCardInstances)
    .where(and(eq(availableCardInstances.ownerUin, user), eq(availableCardInstances.cardId, card)))
    .prepare();
  return { mint, record, count };
}

let preparedAcquisition: ReturnType<typeof prepareAcquisition> | undefined;
function acquisitionQueries() {
  preparedAcquisition ??= prepareAcquisition();
  return preparedAcquisition;
}

// Call after minting, receiving or reclaiming a copy, in the same write transaction.
function recordCardAcquisitionTx(user: string, card: string, now: number) {
  const queries = acquisitionQueries();
  // A copy can arrive before its unlock. The deferred key and the inverse
  // insert check in SQLite require both records by the end of the transaction.
  const isNew = queries.record.run({ user, card, now }).changes === 1;
  // The deferred key forbids earlier committed copies without an unlock.
  // Each acquisition records its unlock immediately, before the next one.
  // The INSERT trigger has already checked that this first copy is usable.
  if (isNew) return { isNew, quantityAfter: 1 };
  const { quantity = 0 } = queries.count.get({ user, card }) ?? {};
  if (quantity < 1) throw new Error('CARD_INSTANCE_NOT_AVAILABLE');
  return { isNew, quantityAfter: quantity };
}

function randomCodeBody(length: number): string {
  return Array.from(randomBytes(length), (byte) =>
    CARD_CODE_ALPHABET.charAt(byte & (CARD_CODE_ALPHABET.length - 1)),
  ).join('');
}

function issueCode(ownerUin: string, cardId: string, now: number) {
  for (let attempt = 0; attempt < 16; attempt++) {
    const instanceCode = formatCardInstanceCode(randomCodeBody(CARD_INSTANCE_CODE_LENGTH));
    const result = acquisitionQueries().mint.run({ code: instanceCode, user: ownerUin, card: cardId, now });
    if (result.changes === 1) return instanceCode;
  }
  throw new Error('FAILED_TO_MINT_UNIQUE_CARD_CODE');
}

// Scope this to one player's uninterrupted run of mints in one write
// transaction. Only the first copy needs an unlock and an inventory read.
// Counts include earlier rolls, never copies on hold or already retired.
export function createMintBatchTx(ownerUin: string) {
  const quantities = new Map<string, number>();
  return function mint(cardId: string, now: number) {
    const instanceCode = issueCode(ownerUin, cardId, now);
    const previous = quantities.get(cardId);
    const acquisition =
      previous === undefined
        ? recordCardAcquisitionTx(ownerUin, cardId, now)
        : { isNew: false, quantityAfter: previous + 1 };
    quantities.set(cardId, acquisition.quantityAfter);
    return { instanceCode, ...acquisition };
  };
}

export function packCopyTx(senderUin: string, cardId: string, instanceCode: string, now: number) {
  const { quantity = 0 } = acquisitionQueries().count.get({ user: senderUin, card: cardId }) ?? {};
  if (quantity < MIN_GIFTABLE_CARD_COPIES) throw new DomainError('NEED_DUPLICATE');
  // The picker pins an exact copy even in automatic mode. Never substitute
  // a different print when the selected one is no longer available.
  const copies = availableCardInstances;
  const target = db
    .select({ code: copies.code })
    .from(copies)
    .where(and(eq(copies.code, instanceCode), eq(copies.ownerUin, senderUin), eq(copies.cardId, cardId)))
    .get();
  if (!target) throw new DomainError('INSTANCE_NOT_OWNED');

  for (let attempt = 0; attempt < 16; attempt++) {
    const code = formatGiftSerial(randomCodeBody(GIFT_CODE_BODY_LENGTH));
    const inserted = db
      .insert(giftCodes)
      .values({
        code,
        instanceCode: target.code,
        senderUin,
        createdAt: now,
      })
      .onConflictDoNothing({ target: giftCodes.code })
      .run();
    if (!inserted.changes) continue;
    return { code, instanceCode: target.code, remainingQuantity: quantity - 1, createdAt: now };
  }
  throw new DomainError('CODE_GENERATION_FAILED');
}

export function releaseGiftTx(gift: typeof giftCodes.$inferSelect, recipient: string, now: number) {
  const reclaim = recipient === gift.senderUin;
  // End the hold before moving the copy. Either both writes commit with
  // the unlock and receipt, or the sender can still reclaim the same print.
  const resolved = db
    .update(giftCodes)
    .set({
      status: reclaim ? 'cancelled' : 'claimed',
      claimerUin: reclaim ? null : recipient,
      resolvedAt: now,
    })
    .where(and(eq(giftCodes.code, gift.code), eq(giftCodes.status, 'active')))
    .run();
  if (resolved.changes !== 1) throw new DomainError('INSTANCE_NOT_OWNED');
  const released = db
    .update(cardInstances)
    .set({ ownerUin: recipient, ...(reclaim ? {} : { obtainedVia: 'gift' }) })
    .where(
      and(
        eq(cardInstances.code, gift.instanceCode),
        eq(cardInstances.ownerUin, gift.senderUin),
        isNull(cardInstances.salvagedAt),
      ),
    )
    .returning({ cardId: cardInstances.cardId })
    .get();
  if (!released) throw new DomainError('INSTANCE_NOT_OWNED');
  return { cardId: released.cardId, ...recordCardAcquisitionTx(recipient, released.cardId, now) };
}

export function salvageCopiesTx(ownerUin: string, codes: string[], now: number) {
  // An issued code stays reserved, including on old draws and gift receipts.
  const retired = db
    .update(cardInstances)
    .set({ salvagedAt: now })
    .where(
      and(
        eq(cardInstances.ownerUin, ownerUin),
        isNull(cardInstances.salvagedAt),
        inArray(cardInstances.code, textSet(codes)),
      ),
    )
    .run();
  if (retired.changes !== codes.length) throw new DomainError('INSTANCE_NOT_OWNED');
}
