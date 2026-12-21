import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { Hono } from 'hono';
import { createRequestLifecycle } from '../src/middleware/requests.js';
import { createIsolatedTestContext } from './helpers/harness.js';

test('shutdown stops admission before queued requests can reach storage or reopen a stream', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { cookie } = await ctx.createPlayer('停服演练');
  const { sseHub } = await import('../src/services/sse-hub.js');
  const stream = '/api/social/feed/stream';
  const headers = { cookie };
  const active = await ctx.app.request(stream, { headers });
  const reader = active.body!.getReader();
  t.after(() => reader.cancel());
  assert.equal((await reader.read()).done, false);
  assert.equal(sseHub.clientCount, 1);

  const queued = Array.from({ length: 12 }, () => ctx.apiJson('/api/collection', { cookie }));
  const joining = ctx.app.request(stream, { headers });
  const closing = ctx.app.dispose();
  const later = await ctx.apiJson('/api/auth/session', { method: 'POST', cookie });
  assert.equal(later.status, 503);
  for (const reply of await Promise.all(queued)) {
    assert.equal(reply.status, 503);
    assert.equal(reply.error.code, 'SERVICE_UNAVAILABLE');
  }
  assert.equal((await joining).status, 503);
  await closing;
  assert.equal((await reader.read()).done, true);
  assert.equal(sseHub.clientCount, 0);
  await ctx.app.dispose();
});

test('shutdown waits for an already admitted handler even when its client disconnects', async () => {
  const lifecycle = createRequestLifecycle({ maxApi: 1, maxWaiting: 1 });
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const app = new Hono();
  app.use('*', lifecycle.track, lifecycle.admit);
  app.post('/write', async (c) => {
    started.resolve();
    await finish.promise;
    return c.text('committed');
  });
  const client = new AbortController();
  const pending = app.request('/write', { method: 'POST', signal: client.signal });
  await started.promise;
  client.abort();
  const closing = lifecycle.stop();
  try {
    assert.equal(await Promise.race([closing.then(() => 'closed'), setImmediate('pending')]), 'pending');
    assert.equal((await app.request('/write', { method: 'POST' })).status, 503);
  } finally {
    finish.resolve();
  }
  assert.equal(await (await pending).text(), 'committed');
  await closing;
});
