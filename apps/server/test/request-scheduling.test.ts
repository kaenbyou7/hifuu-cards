import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import { mediaPreviewUrl } from '@hifuu/shared';
import { createRequestLifecycle } from '../src/middleware/requests.js';
import { createIsolatedTestContext } from './helpers/harness.js';

test('preview decoding can progress without blocking originals or a later cancellation', async () => {
  const lifecycle = createRequestLifecycle({ maxApi: 1, maxWaiting: 2 });
  const app = new Hono();
  const filled = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const entered: string[] = [];
  app.use('*', lifecycle.track);
  app.use('/image/:id', lifecycle.media);
  app.get('/image/:id', async (c) => {
    if (c.req.param('id') === 'original') return c.text('available');
    const id = c.req.param('id');
    entered.push(id);
    if (entered.length === 2) filled.resolve();
    await release.promise;
    if (id === '0') throw new Error('First response failed');
    return c.text(id);
  });
  app.onError((_error, c) => c.body(null, 500));
  const abort = new AbortController();
  const first = app.request(mediaPreviewUrl('/image/0'));
  const second = app.request(mediaPreviewUrl('/image/1'));
  await filled.promise;
  const cancelled = app.request(mediaPreviewUrl('/image/2'), { signal: abort.signal });
  const third = app.request(mediaPreviewUrl('/image/3'));
  try {
    assert.equal(await (await app.request('/image/original')).text(), 'available');
    assert.deepEqual(entered, ['0', '1']);
    abort.abort();
  } finally {
    release.resolve();
  }
  const replies = await Promise.all([first, second, cancelled, third]);
  assert.deepEqual(
    replies.map((res) => res.status),
    [500, 200, 503, 200],
  );
  assert.deepEqual(entered, ['0', '1', '3']);
  assert.equal(await (await app.request(mediaPreviewUrl('/image/4'))).text(), '4');
  await lifecycle.stop();
});

test('admission checks the current session before disclosing inventory and giftable copies', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { cookie, userUin } = await ctx.createPlayer('排队时退出');
  await ctx.mintCopies(userUin, ctx.seed.cards[0]!.id, 2);
  // Queue reads on both sides of logout. Each read authenticates when
  // admitted, even if all five calls were submitted in the same turn.
  const pair = () => [ctx.apiJson('/api/collection', { cookie }), ctx.apiJson('/api/gifts/eligible', { cookie })];
  const issued = pair();
  const logout = ctx.apiJson('/api/auth/logout', { method: 'POST', cookie });
  const waiting = pair();
  assert.equal((await logout).status, 200);
  for (const reply of await Promise.all(issued)) assert.equal(reply.status, 200);
  for (const reply of await Promise.all(waiting)) {
    assert.equal(reply.status, 401);
    assert.equal(reply.error.code, 'SESSION_EXPIRED');
  }
});

test('API saturation leaves probes available and a cancelled media request immediately frees its place', async () => {
  const life = createRequestLifecycle({ maxApi: 1, maxWaiting: 1 });
  const app = new Hono();
  const release = Promise.withResolvers<void>();
  const block = async () => {
    await release.promise;
    return new Response('done');
  };
  app.use('*', life.track);
  app.get('/api/health', (c) => c.text('ok'));
  app.get('/api/work', block);
  app.get('/image', life.media, block);
  const work = app.request('/api/work');
  const open = () => app.request(mediaPreviewUrl('/image'));
  const busy = [open(), open()];
  const controller = new AbortController();
  const cancelled = app.request(mediaPreviewUrl('/image'), { signal: controller.signal });
  try {
    assert.equal((await app.request('/api/work')).status, 503);
    assert.equal((await app.request('/api/health')).status, 200);
    assert.equal((await app.request('/api/health', { method: 'POST' })).status, 503);
    assert.equal(life.stats().mediaWaiting, 1);
    assert.equal((await open()).status, 503);
    controller.abort();
    assert.equal((await cancelled).status, 503);
    assert.equal(life.stats().mediaWaiting, 0);
    busy.push(open());
  } finally {
    release.resolve();
  }
  for (const reply of await Promise.all([...busy, work])) assert.equal(reply.status, 200);
  assert.equal((await app.request('/api/work')).status, 200);
  assert.deepEqual(life.stats(), { active: 0, api: 0, mediaWaiting: 0, overloaded: 4, throttled: 0 });
  await life.stop();
});

test('shutdown rejects all queued media before waiting for the active readers', async () => {
  const life = createRequestLifecycle({ maxApi: 1, maxWaiting: 2 });
  const release = Promise.withResolvers<void>();
  const app = new Hono();
  app.use('*', life.track, life.media);
  app.get('/image', async (c) => {
    await release.promise;
    return c.text('done');
  });
  const open = () => app.request(mediaPreviewUrl('/image'));
  const active = [open(), open()];
  const queued = [open(), open()];
  assert.equal(life.stats().mediaWaiting, 2);
  const stopped = life.stop();
  try {
    for (const res of await Promise.all(queued)) assert.equal(res.status, 503);
    assert.equal(life.stats().mediaWaiting, 0);
    assert.equal(life.stats().active, 2);
  } finally {
    release.resolve();
  }
  for (const res of await Promise.all(active)) assert.equal(res.status, 200);
  await stopped;
  assert.equal(life.stats().active, 0);
});
