import { createHash } from 'node:crypto';
import { apiFailure } from '../errors.js';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { and, eq, gt } from 'drizzle-orm';
import { db } from '../db/client.js';
import { sessions } from '../db/schema.js';
import { sseHub } from '../services/sse-hub.js';
import { env } from '../env.js';

export const SESSION_COOKIE_NAME = env.secure ? '__Host-hifuu_session' : 'hifuu_session';

export function sessionDigest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export interface AuthContextVariables {
  sessionId: string;
  userUin: string;
}

export function readSession(c: Context): AuthContextVariables | 'UNAUTHORIZED' | 'SESSION_EXPIRED' | 'ACCOUNT_CHANGED' {
  const token = getCookie(c, SESSION_COOKIE_NAME);
  if (!token) {
    return 'UNAUTHORIZED';
  }

  const sessionId = sessionDigest(token);
  const now = Math.floor(Date.now() / 1000);
  const row = db
    .select({
      userUin: sessions.userUin,
    })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, now)))
    .get();

  if (!row) {
    return 'SESSION_EXPIRED';
  }

  // Never populate a previous tab's private caches with a different player's response.
  const expected = c.req.header('X-Expected-User');
  if (expected !== undefined && expected !== encodeURIComponent(row.userUin)) {
    return 'ACCOUNT_CHANGED';
  }

  return { userUin: row.userUin, sessionId };
}

export const requireAuth: MiddlewareHandler<{ Variables: AuthContextVariables }> = async (c, next) => {
  const result = readSession(c);
  if (typeof result === 'string') return apiFailure(c, result);
  c.set('userUin', result.userUin);
  c.set('sessionId', result.sessionId);
  return next();
};

// Opt in only on inventory writes. Collection search also uses POST.
export const notifyInventory: MiddlewareHandler<{ Variables: AuthContextVariables }> = async (c, next) => {
  await next();
  if (c.res.ok) sseHub.invalidateInventory(c.get('userUin'), c.get('sessionId'));
};
