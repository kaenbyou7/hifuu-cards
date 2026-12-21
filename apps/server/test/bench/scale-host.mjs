// Fork only. Never start a benchmark against a configured site or a real database.
if (!process.send || process.env.NODE_ENV !== 'test') throw new Error('Run via the scale benchmark');
const { monitorEventLoopDelay } = await import('node:perf_hooks');
const { serve } = await import('@hono/node-server');
const { createApp } = await import('../../dist/app.js');
const { sqlite } = await import('../../dist/db/client.js');
if (sqlite.prepare('SELECT group_code FROM catalog WHERE id=1').pluck().get() !== 'synthetic-scale') {
  throw new Error('Expected an isolated synthetic fixture');
}
const start = performance.now();
const app = await createApp();
console.log(JSON.stringify({ prepareServerMs: Math.round(performance.now() - start) }));
const delay = monitorEventLoopDelay({ resolution: 20 });
delay.enable();
const server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch }, ({ port }) => process.send(port));
process.once('disconnect', () => {
  const drained = app.dispose();
  server.close(async () => {
    await drained;
    delay.disable();
    console.log(
      JSON.stringify({
        serverPeakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024),
        loopDelayP99Ms: Math.round(delay.percentile(99) / 1e6),
        loopDelayMaxMs: Math.round(delay.max / 1e6),
      }),
    );
    sqlite.close();
  });
  server.closeAllConnections();
});
