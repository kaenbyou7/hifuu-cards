import { apiFailure, DomainError } from '../errors.js';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { isIP } from 'node:net';
import { getConnInfo } from '@hono/node-server/conninfo';
import { AttemptWindow } from '../services/attempt-window.js';
import { PinLoginSchema } from '@hifuu/shared';
import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { eq, sql } from 'drizzle-orm';
import { db, sqlite } from '../db/client.js';
import { sessions, users } from '../db/schema.js';
import { env } from '../env.js';
import {
  readSession,
  requireAuth,
  SESSION_COOKIE_NAME,
  sessionDigest,
  type AuthContextVariables,
} from '../middleware/auth.js';
import { createPlayerTx, getUserSummary, settlePlayerSupplyAndRead } from '../services/player-service.js';
import { sseHub } from '../services/sse-hub.js';

const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const loginRequests = new AttemptWindow(env.LOGIN_PER_MINUTE);
const sourceRequests = new AttemptWindow(env.LOGIN_PER_SOURCE);
const sourceFailures = new AttemptWindow(40);
const pinFailures = new AttemptWindow(10);
const registrations = new AttemptWindow(40);
let pinChecks = 0;

export function activePinChecks() {
  return pinChecks;
}
const cookieOptions = {
  httpOnly: true,
  sameSite: 'Lax',
  secure: env.secure,
  path: '/',
} as const;

const scryptAsync = promisify(crypto.scrypt);

async function hashPinAsync(pin: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(pin, salt, 32)) as Buffer;
  return `${salt}:${derived.toString('hex')}`;
}

async function verifyPinAsync(pin: string, stored: string): Promise<boolean> {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const actual = (await scryptAsync(pin, salt, 32)) as Buffer;
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function verifyGroupPasscode(input?: string): boolean {
  if (!env.passcodeRequired) return true;
  const provided = Buffer.from((input ?? '').trim());
  const expected = Buffer.from(env.groupPasscode);
  return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
}

function findUserByNickname(nickname: string): typeof users.$inferSelect | undefined {
  const normalized = nickname.trim();
  if (!normalized) return undefined;
  return db.select().from(users).where(sql`${users.displayName} = ${normalized} COLLATE NOCASE`).get();
}

function issueSessionTx(userUin: string) {
  const now = Math.floor(Date.now() / 1000);
  // Make room only after successful authentication. A rejected login rolls
  // back the retirements too. rowid orders sessions issued in the same second.
  const retired = sqlite
    .prepare<[string, number, number], { id: string }>(`
    DELETE FROM sessions WHERE id IN (
      SELECT id FROM sessions WHERE user_uin = ? AND expires_at > ?
      ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?
    ) RETURNING id`)
    .all(userUin, now, env.MAX_SESSIONS_PER_PLAYER - 1);
  if (sqlite.prepare('SELECT 1 FROM sessions WHERE expires_at > ? LIMIT 1 OFFSET ?').get(now, env.MAX_SESSIONS - 1))
    throw new DomainError('SERVICE_UNAVAILABLE');
  const token = crypto.randomBytes(32).toString('hex');
  db.insert(sessions)
    .values({
      id: sessionDigest(token),
      userUin,
      expiresAt: now + SESSION_TTL_SECONDS,
      createdAt: now,
    })
    .run();

  return { token, retired };
}

export const authRoutes = new Hono<{ Variables: AuthContextVariables }>();

// Render the complete sign-in form on the first response. No extra config
// request or transient anonymous error on a new or expired session.
const signedOut = { user: null, passcodeRequired: env.passcodeRequired };
authRoutes.post('/session', (c) => {
  const session = readSession(c);
  if (typeof session !== 'string') {
    return c.json({ ok: true, data: { user: settlePlayerSupplyAndRead(session.userUin) } });
  }
  if (session === 'ACCOUNT_CHANGED' || c.req.header('X-Expected-User') !== undefined) return apiFailure(c, session);
  return c.json({ ok: true, data: signedOut });
});

authRoutes.post('/login', async (c) => {
  const realIp = env.TRUST_PROXY_IP && c.req.header('X-Real-IP');
  if (env.TRUST_PROXY_IP && (!realIp || !isIP(realIp))) return apiFailure(c, 'INVALID_INPUT');
  const client = realIp || (c.env ? getConnInfo(c).remote.address : undefined) || 'local';
  // These budgets count every outcome, including an unknown nickname and a
  // successful login. A single exhausted source cannot spend the global budget.
  sourceRequests.reserve(client);
  loginRequests.reserve('all');
  const body = await c.req.json().catch(() => null);
  const parsed = PinLoginSchema.safeParse(body);
  if (!parsed.success) {
    return apiFailure(c, 'INVALID_INPUT');
  }

  const { nickname, pin, groupPasscode, allowCreate = false } = parsed.data;
  if (pinChecks >= env.MAX_PIN_CHECKS) return apiFailure(c, 'SERVICE_UNAVAILABLE');
  const refundSource = sourceFailures.reserve(client);
  if (!verifyGroupPasscode(groupPasscode)) return apiFailure(c, 'INVALID_GROUP_PASSCODE');

  // Finish scrypt before locking the writer. Recheck identity in the transaction.
  const before = findUserByNickname(nickname);
  if (!before && !allowCreate) {
    refundSource();
    return apiFailure(c, 'ACCOUNT_NOT_FOUND');
  }
  let hash: string;
  pinChecks++;
  try {
    if (before) {
      const refundPin = pinFailures.reserve(before.uin);
      if (!(await verifyPinAsync(pin, before.pinHash))) return apiFailure(c, 'INVALID_PIN');
      refundPin();
      hash = before.pinHash;
    } else {
      registrations.reserve(client);
      hash = await hashPinAsync(pin);
    }
  } finally {
    pinChecks--;
  }
  refundSource();
  const { token, retired, user } = sqlite
    .transaction(() => {
      const current = findUserByNickname(nickname);
      if (current?.uin !== before?.uin || current?.pinHash !== before?.pinHash)
        throw new DomainError('ACCOUNT_CHANGED');
      const uin = current?.uin ?? `u_${crypto.randomBytes(8).toString('hex')}`;
      if (!current) createPlayerTx(uin, nickname, hash);
      return { ...issueSessionTx(uin), user: settlePlayerSupplyAndRead(uin) };
    })
    .immediate();
  for (const { id } of retired) sseHub.disconnectSession(id);
  setCookie(c, SESSION_COOKIE_NAME, token, { ...cookieOptions, maxAge: SESSION_TTL_SECONDS });
  return c.json({ ok: true, data: { user, isNewUser: !before } });
});

authRoutes.get('/me', requireAuth, (c) => {
  const userUin = c.get('userUin');
  return c.json({ ok: true, data: { user: db.transaction(() => getUserSummary(userUin)) } });
});

authRoutes.post('/logout', requireAuth, (c) => {
  const sessionId = c.get('sessionId');
  db.delete(sessions).where(eq(sessions.id, sessionId)).run();
  sseHub.disconnectSession(sessionId);
  deleteCookie(c, SESSION_COOKIE_NAME, cookieOptions);
  return c.json({ ok: true, data: signedOut });
});
