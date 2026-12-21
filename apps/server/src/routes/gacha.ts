import { apiFailure } from '../errors.js';
import { CompositionSchema, OpenChestSchema, OpenPackSchema } from '@hifuu/shared';
import { Hono } from 'hono';
import { notifyInventory, requireAuth, type AuthContextVariables } from '../middleware/auth.js';
import { db } from '../db/client.js';
import { getAvailablePacks, getPackOdds, openChestForUser, openPackForUser } from '../services/gacha-service.js';

export const gachaRoutes = new Hono<{ Variables: AuthContextVariables }>();
gachaRoutes.use('*', requireAuth);

gachaRoutes.get('/packs', (c) => {
  const packs = db.transaction(() => getAvailablePacks(c.get('userUin')));
  return c.json({ ok: true, data: { packs } });
});

gachaRoutes.get('/odds', (c) => {
  const userUin = c.get('userUin');
  const packId = c.req.query('packId');
  if (!packId) return apiFailure(c, 'INVALID_INPUT');
  const choice = CompositionSchema.optional().safeParse(c.req.query('composition'));
  if (!choice.success) return apiFailure(c, 'INVALID_INPUT');
  const oddsData = getPackOdds(userUin, packId, choice.data);
  return c.json({
    ok: true,
    data: {
      packId,
      ...oddsData,
    },
  });
});

gachaRoutes.post('/open', notifyInventory, async (c) => {
  const userUin = c.get('userUin');
  const body = await c.req.json().catch(() => null);
  const parsed = OpenPackSchema.safeParse(body);
  if (!parsed.success) {
    return apiFailure(c, 'INVALID_INPUT');
  }

  const { packId, keyword, count, composition, ...operation } = parsed.data;
  const result = openPackForUser(userUin, packId, keyword, operation, count, composition);
  return c.json({ ok: true, data: result });
});

gachaRoutes.post('/chest/open', notifyInventory, async (c) => {
  const userUin = c.get('userUin');
  const parsed = OpenChestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return apiFailure(c, 'INVALID_INPUT');
  }
  const result = openChestForUser(userUin, parsed.data.mode, parsed.data);
  return c.json({ ok: true, data: result });
});
