import { diagnostic } from '../diagnostics.js';
import { apiFailure, DomainError } from '../errors.js';
import { env } from '../env.js';
import { ACTIVE_CARD_SYSTEM, LeaderboardTypeSchema, type FeedEventDTO } from '@hifuu/shared';
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { desc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { db } from '../db/client.js';
import { cardInstances, cardTemplates, giftCodes, pullLogs, sessions, users } from '../db/schema.js';
import { requireAuth, type AuthContextVariables } from '../middleware/auth.js';
import { leaderboard } from '../services/public-stats.js';
import { giftEvent, pullEvent, sseHub } from '../services/sse-hub.js';

export const socialRoutes = new Hono<{ Variables: AuthContextVariables }>();
socialRoutes.use('*', requireAuth);

socialRoutes.get('/leaderboard', (c) => {
  const parsed = LeaderboardTypeSchema.safeParse(c.req.query('type') ?? 'collection');
  if (!parsed.success) throw new DomainError('INVALID_INPUT');
  const type = parsed.data;
  return c.json({ ok: true, data: { type, entries: leaderboard(type) } });
});

const FEED_LIMIT = 30;

function recentEvents() {
  const highRarities = ACTIVE_CARD_SYSTEM.rarities.filter((tier) => tier.isHighRarity).map((tier) => tier.code);
  // Limit each indexed rarity before merging. An IN query would collect and
  // sort every matching historical pull to find the newest thirty rows.
  const rows = highRarities
    .flatMap((rarity) =>
      db
        .select({
          id: pullLogs.id,
          actorUin: pullLogs.userUin,
          actorName: users.displayName,
          cardId: pullLogs.cardId,
          cardName: cardTemplates.name,
          rarity: pullLogs.rarity,
          createdAt: pullLogs.createdAt,
        })
        .from(pullLogs)
        .innerJoin(users, eq(pullLogs.userUin, users.uin))
        .innerJoin(cardTemplates, eq(pullLogs.cardId, cardTemplates.id))
        .where(eq(pullLogs.rarity, rarity))
        .orderBy(desc(pullLogs.createdAt), desc(pullLogs.id))
        .limit(FEED_LIMIT)
        .all(),
    )
    .toSorted((a, b) => b.createdAt - a.createdAt || b.id - a.id);

  const pullEvents = rows.map(pullEvent);
  const sender = alias(users, 'sender');
  const giftEvents = db
    .select({
      code: giftCodes.code,
      senderName: sender.displayName,
      actorUin: users.uin,
      actorName: users.displayName,
      cardId: cardInstances.cardId,
      cardName: cardTemplates.name,
      rarity: cardTemplates.rarity,
      resolvedAt: giftCodes.resolvedAt,
    })
    .from(giftCodes)
    .innerJoin(cardInstances, eq(giftCodes.instanceCode, cardInstances.code))
    .innerJoin(cardTemplates, eq(cardInstances.cardId, cardTemplates.id))
    .innerJoin(sender, eq(giftCodes.senderUin, sender.uin))
    .innerJoin(users, eq(giftCodes.claimerUin, users.uin))
    .where(eq(giftCodes.status, 'claimed'))
    .orderBy(desc(giftCodes.resolvedAt), desc(giftCodes.code))
    .limit(FEED_LIMIT)
    .all()
    .map(({ resolvedAt, ...fields }) => giftEvent({ ...fields, createdAt: resolvedAt ?? 0 }));

  const events = [...pullEvents, ...giftEvents]
    // Stable sort retains pulls before gifts and each query's tie breaker.
    .toSorted((a, b) => b.createdAt - a.createdAt)
    .slice(0, FEED_LIMIT);

  return events;
}

socialRoutes.get('/feed/recent', (c) => {
  const events = db.transaction(recentEvents);
  return c.json({ ok: true, data: { events } });
});

socialRoutes.get('/feed/stream', (c) => {
  const sessionId = c.get('sessionId');
  const player = c.get('userUin');
  if (!sseHub.canSubscribe(player, env.MAX_STREAMS, env.MAX_STREAMS_PER_PLAYER))
    return apiFailure(c, 'SERVICE_UNAVAILABLE');
  c.header('X-Accel-Buffering', 'no');
  return streamSSE(c, async (stream) => {
    let finish!: () => void;
    const disconnected = new Promise<void>((resolve) => {
      finish = resolve;
    });
    // History is read from the database. A slow live reader needs only the
    // newest signal of each kind, never an unbounded queue of pending writes.
    type Message = { event: FeedEventDTO['type'] | 'inventory'; id?: string; data: string };
    const pending = new Map<Message['event'], Message>();
    function enqueue(message: Message) {
      pending.set(message.event, message);
      flush();
    }
    let writing = false;
    function flush() {
      if (writing || stream.aborted) return;
      const event = pending.values().next().value;
      if (!event) return;
      pending.delete(event.event);
      write(event);
    }
    function write(message: { event: string; id?: string; data: string }) {
      writing = true;
      void stream.writeSSE(message).then(
        () => {
          writing = false;
          return flush();
        },
        () => stream.abort(),
      );
    }
    const unsubscribe = sseHub.subscribe(
      sessionId,
      (event) => enqueue({ event: event.type, id: String(event.id), data: JSON.stringify(event) }),
      () => stream.abort(),
      player,
      () => enqueue({ event: 'inventory', data: 'changed' }),
    );
    stream.onAbort(finish);
    if (stream.aborted) finish();

    const keepAlive = setInterval(() => {
      try {
        const session = db
          .select({ expiresAt: sessions.expiresAt })
          .from(sessions)
          .where(eq(sessions.id, sessionId))
          .get();
        if (session && session.expiresAt > Math.floor(Date.now() / 1000)) {
          if (writing) return;
          write({ event: 'ping', data: String(Date.now()) });
          return;
        }
      } catch (error) {
        console.error('[feed] session check failed', diagnostic(error));
      }
      stream.abort();
    }, 25_000);

    try {
      write({ event: 'ready', data: JSON.stringify({ connectedAt: Date.now() }) });
      await disconnected;
    } finally {
      clearInterval(keepAlive);
      unsubscribe();
    }
  });
});
