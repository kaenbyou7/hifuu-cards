import { regularCard } from '../db/card-scope.js';
import { giftLabel, readGiftChoices } from '../services/gift-choices.js';
import { apiFailure, DomainError } from '../errors.js';
import {
  GIFT_ELIGIBILITY_BASE_HEADER,
  PackGiftSchema,
  GiftCodeMutationSchema,
  normalizeGiftSerialCode,
  type FeedEventDTO,
} from '@hifuu/shared';
import { Hono } from 'hono';
import { and, desc, eq, ne, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { db } from '../db/client.js';
import { cardInstances, cardTemplates, giftCodes, users } from '../db/schema.js';
import { notifyInventory, requireAuth, type AuthContextVariables } from '../middleware/auth.js';
import { sendInventory } from '../services/collection-responses.js';
import { loadPrintsByIds } from '../services/catalog-service.js';
import { packCopyTx, releaseGiftTx } from '../services/card-inventory.js';
import { AttemptWindow } from '../services/attempt-window.js';
import { env } from '../env.js';
import { settleUserSupplyTx } from '../services/player-service.js';
import { trackAchievementsTx } from '../services/achievements.js';
import { giftEvent, sseHub } from '../services/sse-hub.js';
import { runPlayerMutation } from '../services/player-mutation.js';

export const giftRoutes = new Hono<{ Variables: AuthContextVariables }>();
giftRoutes.use('*', requireAuth);

const failedCodes = new AttemptWindow(10);
const cancellations = new AttemptWindow(env.CANCEL_PER_MINUTE);

giftRoutes.get('/', (c) => {
  const userUin = c.get('userUin');
  const data = db.transaction((tx) => {
    const columns = {
      code: giftCodes.code,
      instanceCode: giftCodes.instanceCode,
      card: giftLabel,
      createdAt: giftCodes.createdAt,
    };
    const activeCodes = tx
      .select(columns)
      .from(giftCodes)
      .innerJoin(cardInstances, eq(giftCodes.instanceCode, cardInstances.code))
      .innerJoin(cardTemplates, eq(cardInstances.cardId, cardTemplates.id))
      .where(and(eq(giftCodes.senderUin, userUin), eq(giftCodes.status, 'active')))
      .orderBy(desc(giftCodes.createdAt), desc(giftCodes.code))
      .all();
    const sender = alias(users, 'sender');
    const history = tx
      .select({
        ...columns,
        senderUin: giftCodes.senderUin,
        senderName: sender.displayName,
        claimerUin: giftCodes.claimerUin,
        claimerName: users.displayName,
        status: giftCodes.status,
        resolvedAt: giftCodes.resolvedAt,
      })
      .from(giftCodes)
      .innerJoin(cardInstances, eq(giftCodes.instanceCode, cardInstances.code))
      .innerJoin(cardTemplates, eq(cardInstances.cardId, cardTemplates.id))
      .innerJoin(sender, eq(giftCodes.senderUin, sender.uin))
      .leftJoin(users, eq(giftCodes.claimerUin, users.uin))
      .where(
        and(ne(giftCodes.status, 'active'), or(eq(giftCodes.senderUin, userUin), eq(giftCodes.claimerUin, userUin))),
      )
      .orderBy(desc(giftCodes.resolvedAt), desc(giftCodes.createdAt), desc(giftCodes.code))
      .limit(50)
      .all();
    return { activeCodes, history };
  });
  return c.json({ ok: true, data });
});

giftRoutes.get('/eligible', async (c) => {
  const { revision, cards } = readGiftChoices(c.get('userUin'));
  if (c.req.header(GIFT_ELIGIBILITY_BASE_HEADER) === revision) {
    return c.json({ ok: true, data: { retained: revision } });
  }
  return sendInventory(c, { revision, cards });
});

giftRoutes.post('/pack', notifyInventory, async (c) => {
  const senderUin = c.get('userUin');
  const body = await c.req.json().catch(() => null);
  const parsed = PackGiftSchema.safeParse(body);
  if (!parsed.success) {
    return apiFailure(c, 'INVALID_INPUT');
  }

  const { cardId, instanceCode } = parsed.data;

  const out = runPlayerMutation(senderUin, 'gift-pack', parsed.data, [cardId, instanceCode], () => {
    const card = db
      .select(giftLabel)
      .from(cardTemplates)
      .where(and(eq(cardTemplates.id, cardId), regularCard))
      .get();
    if (!card) throw new DomainError('NEED_DUPLICATE');
    const packed = packCopyTx(senderUin, cardId, instanceCode, Math.floor(Date.now() / 1000));
    return { ...packed, card };
  });

  return c.json({ ok: true, data: out }, 201);
});

giftRoutes.post('/redeem', notifyInventory, async (c) => {
  const claimerUin = c.get('userUin');
  const body = await c.req.json().catch(() => null);
  const parsed = GiftCodeMutationSchema.safeParse(body);
  if (!parsed.success) {
    return apiFailure(c, 'INVALID_INPUT');
  }

  const normalizedCode = normalizeGiftSerialCode(parsed.data.code);
  if (!normalizedCode) {
    failedCodes.reserve(claimerUin);
    return apiFailure(c, 'INVALID_CODE_FORMAT');
  }

  const broadcasts: FeedEventDTO[] = [];
  const out = runPlayerMutation(claimerUin, 'gift-redeem', parsed.data, [normalizedCode], () => {
    const refund = failedCodes.reserve(claimerUin);
    const gift = db.select().from(giftCodes).where(eq(giftCodes.code, normalizedCode)).get();
    if (!gift) throw new DomainError('GIFT_CODE_NOT_FOUND');
    refund();
    if (gift.status === 'claimed') {
      throw new DomainError('GIFT_CODE_ALREADY_CLAIMED');
    }
    if (gift.status === 'cancelled') {
      throw new DomainError('GIFT_CODE_CANCELLED');
    }

    const now = Math.floor(Date.now() / 1000);

    const { cardId, isNew, quantityAfter } = releaseGiftTx(gift, claimerUin, now);
    const card = loadPrintsByIds([cardId]).get(cardId);
    const sender = db.select({ name: users.displayName }).from(users).where(eq(users.uin, gift.senderUin)).get();
    const reclaimedSelf = gift.senderUin === claimerUin;
    if (!sender || !card) throw new Error('Missing gift owner or card');

    if (!reclaimedSelf) {
      // A collection achievement may award the base above the normal cap.
      settleUserSupplyTx(claimerUin, now);
      const recipient = db.select({ name: users.displayName }).from(users).where(eq(users.uin, claimerUin)).get();
      if (!recipient) throw new Error('Missing gift recipient');
      broadcasts.push(
        giftEvent({
          code: gift.code,
          actorUin: claimerUin,
          actorName: recipient.name,
          rarity: card.rarity,
          cardId,
          cardName: card.name,
          senderName: sender.name,
          createdAt: now,
        }),
      );
    }
    return {
      reclaimedSelf,
      code: gift.code,
      card,
      instanceCode: gift.instanceCode,
      isNew,
      quantityAfter,
      senderName: sender.name,
      unlockedAchievements: reclaimedSelf ? [] : trackAchievementsTx(claimerUin, now)(),
    };
  });

  for (const event of broadcasts) sseHub.publish(event);
  return c.json({ ok: true, data: out });
});

giftRoutes.post('/cancel', notifyInventory, async (c) => {
  const actorUin = c.get('userUin');
  const body = await c.req.json().catch(() => null);
  const parsed = GiftCodeMutationSchema.safeParse(body);
  if (!parsed.success) return apiFailure(c, 'INVALID_INPUT');
  const normalizedCode = normalizeGiftSerialCode(parsed.data.code);
  if (!normalizedCode) return apiFailure(c, 'INVALID_CODE_FORMAT');

  const out = runPlayerMutation(actorUin, 'gift-cancel', parsed.data, [normalizedCode], () => {
    // Receipt replays are reads and must still resolve at the write limit.
    cancellations.reserve(actorUin);
    const gift = db.select().from(giftCodes).where(eq(giftCodes.code, normalizedCode)).get();
    if (!gift) throw new DomainError('GIFT_CODE_NOT_FOUND');
    if (gift.senderUin !== actorUin) throw new DomainError('FORBIDDEN');
    if (gift.status === 'claimed') throw new DomainError('ALREADY_CLAIMED');
    if (gift.status !== 'active') throw new DomainError('ALREADY_CANCELLED');

    const now = Math.floor(Date.now() / 1000);
    const { quantityAfter } = releaseGiftTx(gift, actorUin, now);

    return {
      code: gift.code,
      instanceCode: gift.instanceCode,
      quantityAfter,
      status: 'cancelled' as const,
    };
  });

  return c.json({ ok: true, data: out });
});
