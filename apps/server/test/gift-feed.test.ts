import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FeedEventDTO } from '@hifuu/shared';
import { createIsolatedTestContext } from './helpers/harness.js';

// Fill a complete recent-history window without competing with unrelated
// claims. All gift timestamps are identical to exercise the tie-breaker.
test('keeps distinct public IDs for simultaneous gift events across live and recent feeds', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const sender = await ctx.createPlayer('同步赠送人');
  const receiver = await ctx.createPlayer('同步领取人');
  const cardId = ctx.seed.cards[0]!.id;
  const instances = await ctx.mintCopies(sender.userUin, cardId, 32);
  const { sseHub } = await import('../src/services/sse-hub.js');
  const events: FeedEventDTO[] = [];
  const unsubscribe = sseHub.subscribe(
    'fixture',
    (event) => events.push(event),
    () => {},
  );
  t.after(unsubscribe);
  const codes: string[] = [];
  const history = async (): Promise<FeedEventDTO[]> =>
    (await ctx.apiJson('/api/social/feed/recent', { cookie: sender.cookie })).read('recentFeed').events;
  assert.equal((await history()).filter((e) => e.actorUin === receiver.userUin).length, 0);
  for (const instanceCode of instances.slice(1)) {
    const pack = await ctx.submit('/api/gifts/pack', {
      cookie: sender.cookie,
      json: { intent: 'submit', cardId, instanceCode },
    });
    assert.equal(pack.status, 201);
    codes.push(pack.read('packGift').code);
    const claim = await ctx.submit('/api/gifts/redeem', {
      cookie: receiver.cookie,
      json: { code: pack.read('packGift').code },
    });
    assert.equal(claim.status, 200);
    if ([15, 20, 30, 31].includes(codes.length)) {
      assert.equal((await history()).filter((e) => e.actorUin === receiver.userUin).length, Math.min(30, codes.length));
    }
  }
  assert.equal(events.length, 31);
  assert.equal(events[0]!.createdAt, events[1]!.createdAt);
  assert.equal(new Set(events.map(({ id }) => id)).size, 31);
  assert.ok(events.every(({ id }) => Number.isSafeInteger(id) && id < 0));
  const recent = await history();
  for (const event of recent)
    assert.deepEqual(
      events.find(({ id }) => id === event.id),
      event,
    );
  const log = ctx.sqlite.prepare(`INSERT INTO pull_logs(user_uin, pack_id, card_id, rarity, created_at)
    VALUES(?, 'base', ?, 'L', ?)`);
  log.run(sender.userUin, cardId, Math.floor(now / 1000));
  log.run(sender.userUin, cardId, Math.floor(now / 1000) - 1);
  const mixed = await history();
  assert.equal(mixed[0]!.type, 'pull');
  assert.deepEqual(mixed.slice(1), recent.slice(0, 29));
  assert.deepEqual(await history(), mixed);
  for (const code of [...codes, ...instances]) assert.ok(!JSON.stringify([events, recent]).includes(code));
});
