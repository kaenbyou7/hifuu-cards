import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import type { FeedEventDTO } from '@hifuu/shared';
import { giftEvent, pullEvent, sseHub } from '../src/services/sse-hub.js';
import { createIsolatedTestContext } from './helpers/harness.js';

let ctx: Awaited<ReturnType<typeof createIsolatedTestContext>>;
before(async () => {
  ctx = await createIsolatedTestContext();
});
after(() => ctx?.cleanup());

test('one committed batch signals the most recent highlight once, even across a replay', async (t) => {
  const { cookie, userUin } = await ctx.createPlayer('连开播报');
  const packId = 'purple_star';
  ctx.sqlite
    .prepare('INSERT OR REPLACE INTO user_packs (user_uin, pack_id, quantity) VALUES (?,?,6)')
    .run(userUin, packId);
  const sent = t.mock.method(sseHub, 'publish');
  const signals: FeedEventDTO[] = [];
  t.after(
    sseHub.subscribe(
      'observer',
      (event) => signals.push(event),
      () => {},
    ),
  );
  const json = { packId, count: 6, intent: 'submit', requestId: randomUUID(), expectedUserUin: userUin };
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await ctx.apiJson('/api/gacha/open', { method: 'POST', cookie, json })).status, 200);
  }
  const { events } = (await ctx.apiJson('/api/social/feed/recent', { cookie })).read('recentFeed');
  // Other players may have already drawn a highlight in the shared test catalog.
  assert.equal(events.filter((event) => event.actorUin === userUin).length, 18);
  assert.equal(sent.mock.callCount(), 1);
  assert.deepEqual(signals, [events[0]]);
});

function watch(session: string) {
  const ids: number[] = [];
  sseHub.subscribe(
    session,
    (event) => ids.push(event.id),
    () => {},
  );
  return ids;
}

test('live pulls keep the first and trailing signal for current listeners while gifts bypass the wait', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => sseHub.disconnectAll());
  const fields = { actorUin: 'author', actorName: '值夜', cardName: '初冬', createdAt: 1 };
  const pull = (id: number) => sseHub.publish(pullEvent({ ...fields, id }));
  const reader = watch('beginning');
  const gone = watch('leaving');
  pull(1);
  for (let id = 2; id <= 40; id++) pull(id);
  const gift = giftEvent({ ...fields, code: 'demo' });
  sseHub.publish(gift);
  assert.deepEqual(reader, [1, gift.id]);
  sseHub.disconnectSession('leaving');
  const late = watch('late');
  t.mock.timers.tick(1000);
  assert.deepEqual(reader, [1, gift.id, 40]);
  assert.deepEqual(gone, [1, gift.id]);
  assert.deepEqual(late, []);
  pull(41);
  pull(42);
  t.mock.timers.tick(1000);
  assert.equal(late.at(-1), 42);
  pull(43);
  pull(44);
  sseHub.disconnectAll();
  const next = watch('next');
  pull(45);
  assert.deepEqual(next, [45]);
  t.mock.timers.tick(1000);
  assert.deepEqual(next, [45]);
});

test('only other logins of the same player receive inventory invalidations on successful writes', async (t) => {
  const { sessionDigest } = await import('../src/middleware/auth.js');
  const { cookie, userUin } = await ctx.createPlayer('跨设备');
  const writer = sessionDigest(cookie.split('=')[1]!);
  const refreshes: string[] = [];
  for (const session of [writer, 'second', 'stranger']) {
    t.after(
      sseHub.subscribe(
        session,
        () => {},
        () => {},
        session === 'stranger' ? 'other-player' : userUin,
        () => refreshes.push(session),
      ),
    );
  }
  const open = (packId: string) => ctx.submit('/api/gacha/open', { cookie, json: { intent: 'submit', packId } });
  assert.notEqual((await open('no-such-pack')).status, 200);
  assert.deepEqual(refreshes, []);
  assert.equal((await open('base')).status, 200);
  assert.deepEqual(refreshes, ['second']);
});
