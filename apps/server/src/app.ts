import { diagnostic } from './diagnostics.js';
import { SCHEMA_VERSION } from './db/version.js';
import { apiFailure, DomainError } from './errors.js';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { ACTIVE_CARD_SYSTEM, ReceiptParamsSchema, SITE_DOCUMENT_PATHS } from '@hifuu/shared';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { routePath } from 'hono/route';
import { eq, lt } from 'drizzle-orm';
import { db, ensureSchema, sqlite } from './db/client.js';
import { MEDIA_VERSION, readPublishedMedia } from './db/media.js';
import { verifyMedia } from './db/media-files.js';
import { createCatalogProbe } from './db/pack-catalog.js';
import { catalog, packDefinitions, sessions, users } from './db/schema.js';
import { env } from './env.js';
import { documentPolicy, limitBody, responsePolicy, writePolicy } from './middleware/http-policy.js';
import { createRequestLifecycle, wantsPreview } from './middleware/requests.js';
import { sseHub } from './services/sse-hub.js';
import { requireAuth } from './middleware/auth.js';
import { authRoutes } from './routes/auth.js';
import { collectionRoutes } from './routes/collection.js';
import { gachaRoutes } from './routes/gacha.js';
import { giftRoutes } from './routes/gift.js';
import { marketRoutes } from './routes/market.js';
import { socialRoutes } from './routes/social.js';
import { leaderboard, withOwnershipRates } from './services/public-stats.js';
import { prepareCollectionIndex } from './services/collection-responses.js';
import { compactExpiredReceipts, readReceipt } from './services/player-mutation.js';

export const release = {
  revision: process.env.HIFUU_REVISION || 'local',
  sourceFingerprint: process.env.HIFUU_SOURCE || 'local',
  databaseVersion: SCHEMA_VERSION,
  systemId: ACTIVE_CARD_SYSTEM.id,
};

function pruneExpiredRecords() {
  try {
    const now = Math.floor(Date.now() / 1000);
    db.delete(sessions).where(lt(sessions.expiresAt, now)).run();
    compactExpiredReceipts(now);
  } catch (error) {
    console.warn('[maintenance] Session and receipt cleanup failed', diagnostic(error));
  }
}

// Let SQLite choose the join order from bounded index samples, including
// tables a newly opened connection hasn't touched yet. Never change a
// publication transaction or make the service unusable for stale statistics.
function optimizeQueries(onOpen = false) {
  try {
    sqlite.pragma(onOpen ? 'optimize=0x10002' : 'optimize');
  } catch (error) {
    console.warn('[maintenance] Could not refresh index statistics', diagnostic(error));
  }
}

export async function createApp() {
  ensureSchema();

  // Only an explicit import can publish a staged snapshot.
  pruneExpiredRecords();
  const cleanup = setInterval(() => {
    pruneExpiredRecords();
    optimizeQueries();
  }, 3600_000).unref();
  // External CLI imports verify their assets before committing. Verify the restored
  // manifest once on startup, and retry after repair without blocking every probe.
  let mediaIssue = false;
  async function checkRestore() {
    const snapshot = db.select({ media: catalog.mediaJson }).from(catalog).get();
    if (!snapshot) return;
    try {
      await verifyMedia(snapshot.media);
      mediaIssue = false;
    } catch (error) {
      mediaIssue = true;
      console.error('[ready] Media verification failed', diagnostic(error));
    }
  }
  await checkRestore();

  // Warm large shared reads before we start accepting requests. A new database
  // has no history to aggregate. User-specific data never enters this cache.
  if (!mediaIssue && db.select({ id: catalog.id }).from(catalog).get()) {
    optimizeQueries(true);
    prepareCollectionIndex();
    if (db.select({ id: users.uin }).from(users).get()) {
      leaderboard('collection');
      withOwnershipRates(() => undefined);
    }
  }

  const app = new Hono();
  const requests = createRequestLifecycle({ maxApi: env.MAX_API_REQUESTS, maxWaiting: env.MAX_MEDIA_WAITING });
  app.use('*', responsePolicy, requests.track);
  const gzipOrDeflate = compress();

  // Hono negotiates gzip and deflate for dynamic bodies and skips assets
  // that already have a precompressed representation.
  app.use('*', async (c, next) => {
    const p = c.req.path;
    if (
      p === '/api/social/feed/stream' ||
      p === '/api/health' ||
      p === '/api/gifts' ||
      (p.startsWith('/api/gifts/') && p !== '/api/gifts/eligible') ||
      p.startsWith('/api/receipts/gift-') ||
      p.startsWith('/api/auth/') ||
      p.startsWith('/avatars/') ||
      p.startsWith('/memes/') ||
      p.endsWith('.woff2')
    ) {
      await next();
      return;
    }
    return gzipOrDeflate(c, next);
  });

  // Global JSON error handler
  app.onError((err, c) => {
    if (err instanceof DomainError) return apiFailure(c, err.code, err.preview);
    const requestId = randomUUID();
    c.header('X-Request-ID', requestId);
    if (env.isProduction) {
      console.error(
        JSON.stringify({
          event: 'request_error',
          requestId,
          method: c.req.method,
          route: routePath(c),
          category: diagnostic(err),
        }),
      );
    } else console.error('[server] unhandled error', c.req.method, routePath(c), diagnostic(err));
    return apiFailure(c, 'INTERNAL_ERROR');
  });

  // Release identity is logged at startup. The public probes only signal health.
  app.get('/api/health', (c) => c.json({ ok: true, data: { status: 'healthy' } }));
  const catalogReady = createCatalogProbe();
  let rechecking: Promise<void> | undefined;
  app.get('/api/ready', async (c) => {
    try {
      if (mediaIssue) {
        rechecking ??= checkRestore().finally(() => {
          rechecking = undefined;
        });
        await rechecking;
      }
      if (!mediaIssue && catalogReady()) {
        return c.json({ ok: true, data: { status: 'ready' } });
      }
    } catch (error) {
      console.error('[ready] Catalog validation failed', diagnostic(error));
    }
    return apiFailure(c, 'CATALOG_NOT_READY');
  });

  app.use('/api/*', writePolicy, limitBody);
  app.use('/api/*', requests.admit, async (c, next) => {
    if (
      mediaIssue ||
      !db.select({ id: packDefinitions.id }).from(packDefinitions).where(eq(packDefinitions.active, true)).get()
    ) {
      return apiFailure(c, 'CATALOG_NOT_READY');
    }
    await next();
    return;
  });

  // API Routes
  app.get('/api/receipts/:action/:requestId', requireAuth, (c) => {
    c.header('Cache-Control', 'private, no-store');
    const parsed = ReceiptParamsSchema.safeParse(c.req.param());
    if (!parsed.success) return apiFailure(c, 'INVALID_INPUT');
    const userUin = c.get('userUin');
    if (!c.req.header('X-Expected-User')) {
      return apiFailure(c, 'ACCOUNT_CHANGED');
    }
    const { action, requestId } = parsed.data;
    return c.json({ ok: true, data: readReceipt(userUin, action, requestId) });
  });
  app.route('/api/auth', authRoutes);
  app.route('/api/gacha', gachaRoutes);
  app.route('/api/market', marketRoutes);
  app.route('/api/collection', collectionRoutes);
  app.route('/api/social', socialRoutes);
  app.route('/api/gifts', giftRoutes);
  app.all('/api/*', (c) => apiFailure(c, 'NOT_FOUND'));

  for (const folder of ['avatars', 'memes'] as const) {
    app.get(`/${folder}/:filename`, requests.media, requireAuth, async (c) => {
      const file = await readPublishedMedia(
        folder,
        c.req.param('filename'),
        wantsPreview(c),
        c.req.query(MEDIA_VERSION),
        c.req.header('If-None-Match'),
      );
      if (!file) return c.notFound();
      c.header('Cache-Control', 'private, no-cache');
      c.header('ETag', file.etag);
      c.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox");
      if (file.data === null || c.req.header('If-None-Match') === file.etag) return c.body(null, 304);
      c.header('Content-Type', file.mime);
      return c.body(file.data);
    });
    app.all(`/${folder}/*`, (c) => c.notFound());
  }

  // Serve built Vite SPA in production (single-container deployment)
  const webDistDir = path.resolve(env.repoRoot, 'apps/web/dist');
  const indexPath = path.join(webDistDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    const indexHtml = fs.readFileSync(indexPath, 'utf-8');
    const policy = documentPolicy(indexHtml);
    const assets = serveStatic({ root: path.relative(process.cwd(), webDistDir), precompressed: true });
    app.get(
      '/assets/*',
      async (c, next) => {
        await next();
        if (c.res.status === 200) {
          c.header('Cache-Control', 'public, max-age=31536000, immutable');
          c.header('Vary', 'Accept-Encoding');
        }
      },
      assets,
    );
    app.all('/assets/*', (c) => c.notFound());
    app.get('/licenses.txt', assets);
    app.get(
      '/sw.js',
      async (c, next) => {
        c.header('Cache-Control', 'no-cache');
        return next();
      },
      assets,
    );
    // Tabs and the reader use history state. Unknown paths are never app routes.
    app.on('GET', [...SITE_DOCUMENT_PATHS], (c) => {
      c.header('Cache-Control', 'no-cache');
      c.header('Content-Security-Policy', policy);
      return c.html(indexHtml);
    });
  }

  function dispose() {
    clearInterval(cleanup);
    const drained = requests.stop();
    sseHub.disconnectAll();
    return drained;
  }
  return Object.assign(app, { dispose, requestStats: requests.stats });
}
