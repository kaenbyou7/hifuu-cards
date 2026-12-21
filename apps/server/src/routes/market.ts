import { db } from '../db/client.js';
import { apiFailure } from '../errors.js';
import { ExchangePacksSchema, PricedMarketOrderSchema, CraftPackSchema, SalvageDuplicatesSchema } from '@hifuu/shared';
import { Hono } from 'hono';
import { notifyInventory, requireAuth, type AuthContextVariables } from '../middleware/auth.js';
import { exchangePacksForUser, restockForUser, craftPackForUser, getMarketStateForUser } from '../services/market.js';
import { salvageDuplicatesForUser } from '../services/salvage.js';

export const marketRoutes = new Hono<{ Variables: AuthContextVariables }>();
marketRoutes.use('*', requireAuth);

marketRoutes.get('/', (c) => {
  const userUin = c.get('userUin');
  return c.json({ ok: true, data: db.transaction(() => getMarketStateForUser(userUin)) });
});

marketRoutes.post('/exchange', notifyInventory, async (c) => {
  const parsed = ExchangePacksSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return apiFailure(c, 'INVALID_INPUT');
  return c.json({ ok: true, data: exchangePacksForUser(c.get('userUin'), parsed.data) });
});

marketRoutes.post('/restock', notifyInventory, async (c) => {
  const parsed = PricedMarketOrderSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return apiFailure(c, 'INVALID_INPUT');
  return c.json({ ok: true, data: restockForUser(c.get('userUin'), parsed.data) });
});

marketRoutes.post('/salvage', notifyInventory, async (c) => {
  const userUin = c.get('userUin');
  const parsed = SalvageDuplicatesSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return apiFailure(c, 'INVALID_INPUT');
  }

  const result = salvageDuplicatesForUser(userUin, parsed.data);
  return c.json({ ok: true, data: result });
});

marketRoutes.post('/craft', notifyInventory, async (c) => {
  const userUin = c.get('userUin');
  const body = await c.req.json().catch(() => null);
  const parsed = CraftPackSchema.safeParse(body);
  if (!parsed.success) {
    return apiFailure(c, 'INVALID_INPUT');
  }

  const result = craftPackForUser(userUin, parsed.data);
  return c.json({ ok: true, data: result });
});
