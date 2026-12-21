import { apiFailure } from '../errors.js';
import {
  CollectionSearchSchema,
  ToggleFavoriteSchema,
  type CardDetailDTO,
  COLLECTION_BASE_HEADER,
} from '@hifuu/shared';
import { sendCollectionIndex, sendInventory } from '../services/collection-responses.js';
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { cardTemplates, ownedCards, userCards } from '../db/schema.js';
import { notifyInventory, requireAuth, type AuthContextVariables } from '../middleware/auth.js';
import { mapCardRowToDTO, publishedCardIndex } from '../services/catalog-service.js';
import { loadAvailableInstances } from '../services/card-inventory.js';
import { readCollection } from '../services/collection-inventory.js';
import { searchCollection } from '../services/collection-search.js';
import { AttemptWindow } from '../services/attempt-window.js';
import { env } from '../env.js';

const searches = new AttemptWindow(env.SEARCH_PER_MINUTE);
export const collectionRoutes = new Hono<{ Variables: AuthContextVariables }>();
collectionRoutes.use('*', requireAuth);

collectionRoutes.get('/index', sendCollectionIndex);

collectionRoutes.get('/', (c) => {
  const data = readCollection(c.get('userUin'), c.req.header(COLLECTION_BASE_HEADER));
  return sendInventory(c, data);
});

// Search can contain chat excerpts and instance codes. Keep both out of URLs.
collectionRoutes.post('/search', async (c) => {
  searches.reserve(c.get('userUin'));
  const parsed = CollectionSearchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return apiFailure(c, 'INVALID_INPUT');
  const data = searchCollection(c.get('userUin'), parsed.data.query);
  return c.json({ ok: true, data });
});

collectionRoutes.get('/:cardId/detail', (c) => {
  const userUin = c.get('userUin');
  const cardId = c.req.param('cardId');
  const data = db.transaction((tx): CardDetailDTO | null => {
    const row = tx
      .select({ card: cardTemplates, firstObtainedAt: ownedCards.firstObtainedAt })
      .from(ownedCards)
      .innerJoin(cardTemplates, eq(ownedCards.cardId, cardTemplates.id))
      .where(and(eq(ownedCards.userUin, userUin), eq(ownedCards.cardId, cardId)))
      .get();
    if (!row) return null;
    return {
      revision: publishedCardIndex().revision,
      cardId,
      firstObtainedAt: row.firstObtainedAt,
      card: mapCardRowToDTO(row.card),
      instances: loadAvailableInstances(userUin, cardId).get(cardId) ?? [],
    };
  });
  if (!data) return apiFailure(c, 'CARD_NOT_OWNED');
  return c.json({ ok: true, data });
});

collectionRoutes.patch('/:cardId/favorite', notifyInventory, async (c) => {
  const userUin = c.get('userUin');
  const cardId = c.req.param('cardId');
  const body = await c.req.json().catch(() => null);
  const parsed = ToggleFavoriteSchema.safeParse(body);
  if (!parsed.success) {
    return apiFailure(c, 'INVALID_INPUT');
  }

  if (parsed.data.expectedUserUin !== userUin) {
    return apiFailure(c, 'ACCOUNT_CHANGED');
  }

  const owned = db.transaction((tx) => {
    const existing = tx
      .select({ cardId: ownedCards.cardId })
      .from(ownedCards)
      .where(and(eq(ownedCards.userUin, userUin), eq(ownedCards.cardId, cardId)))
      .get();
    if (!existing) return false;

    tx.update(userCards)
      .set({ isFavorite: parsed.data.favorite })
      .where(and(eq(userCards.userUin, userUin), eq(userCards.cardId, cardId)))
      .run();
    return true;
  });
  if (!owned) {
    return apiFailure(c, 'CARD_NOT_OWNED');
  }

  return c.json({ ok: true, data: { cardId, isFavorite: parsed.data.favorite } });
});
