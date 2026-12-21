import { diagnostic } from './diagnostics.js';
import { statSync } from 'node:fs';
import { activePinChecks } from './routes/auth.js';
import { sseHub } from './services/sse-hub.js';
import { serve } from '@hono/node-server';
import { createApp, release } from './app.js';
import { sqlite } from './db/client.js';
import { env } from './env.js';

console.log(JSON.stringify({ event: 'release', ...release }));
const app = await createApp();

function reportUsage() {
  let walBytes: number | undefined;
  try {
    walBytes = statSync(`${env.databasePath}-wal`, { throwIfNoEntry: false })?.size ?? 0;
  } catch {
    // A failed sample must not take the service down.
  }
  console.log(
    JSON.stringify({
      event: 'usage',
      ...app.requestStats(),
      pinChecks: activePinChecks(),
      streams: sseHub.clientCount,
      rssBytes: process.memoryUsage.rss(),
      walBytes,
    }),
  );
}
const metrics = setInterval(reportUsage, 60_000).unref();

const server = serve(
  {
    fetch: app.fetch,
    port: env.PORT,
    hostname: env.HOST,
  },
  (info) => {
    console.log(JSON.stringify({ event: 'listening', port: info.port, mode: env.NODE_ENV }));
    reportUsage();
  },
);

let shuttingDown = false;
const shutdown = (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(metrics);
  console.log(JSON.stringify({ event: 'shutdown', signal, ...app.requestStats() }));
  // Drain normal requests. A stalled HTTP body must not hold a deployment open indefinitely.
  const deadline = setTimeout(() => {
    console.error(JSON.stringify({ event: 'shutdown_timeout', ...app.requestStats() }));
    process.exitCode = 1;
    if ('closeAllConnections' in server) server.closeAllConnections();
  }, 8000).unref();
  const drained = app.dispose();
  server.close(async (error) => {
    await drained;
    clearTimeout(deadline);
    if (error) {
      console.error(JSON.stringify({ event: 'shutdown_error', category: diagnostic(error) }));
      process.exitCode = 1;
    }
    sqlite.close();
    console.log(JSON.stringify({ event: 'closed', ...app.requestStats() }));
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
