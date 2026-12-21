import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIsolatedTestContext } from './helpers/harness.js';

test('budgets count all login outcomes, bound live state and recover without a restart', async (t) => {
  Object.assign(process.env, {
    LOGIN_PER_MINUTE: '8',
    LOGIN_PER_SOURCE: '7',
    MAX_PIN_CHECKS: '1',
    MAX_SESSIONS: '3',
    MAX_SESSIONS_PER_PLAYER: '2',
    MAX_STREAMS: '2',
    MAX_STREAMS_PER_PLAYER: '1',
    SEARCH_PER_MINUTE: '2',
    CANCEL_PER_MINUTE: '1',
    TRUST_PROXY_IP: 'true',
  });
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const login = (nickname: string, allowCreate = true, address = '192.0.2.1', pin = '2468') =>
    ctx.apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'X-Real-IP': address },
      json: { nickname, pin, allowCreate },
    });
  assert.equal((await login('无效代理', false, 'invalid')).status, 400);
  assert.equal((await login('未注册', false)).error.code, 'ACCOUNT_NOT_FOUND');
  const original = await login('测试玩家');
  const stream = (cookie: string) => ctx.app.request('/api/social/feed/stream', { headers: { cookie } });
  const live = (await stream(original.cookie)).body!.getReader();
  assert.equal((await live.read()).done, false);
  const other = await login('测试玩家');
  assert.equal((await stream(other.cookie)).status, 503);
  assert.equal((await login('测试玩家', false, '192.0.2.1', '0000')).error.code, 'INVALID_PIN');
  const current = await login('测试玩家');
  const { cookie } = current;
  assert.equal((await live.read()).done, true);
  assert.equal((await ctx.apiJson('/api/auth/me', { cookie: original.cookie })).status, 401);
  assert.equal((await ctx.apiJson('/api/auth/me', { cookie: other.cookie })).status, 200);
  const visitor = await login('测试访客');
  assert.equal(visitor.status, 200);
  assert.equal((await login('超出总量')).status, 503);
  assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM users').pluck().get(), 2);
  assert.equal((await login('未注册', false)).status, 429);
  assert.equal((await login('未注册', false, '192.0.2.2')).error.code, 'ACCOUNT_NOT_FOUND');
  assert.equal((await login('未注册', false, '192.0.2.3')).status, 429);
  assert.equal((await ctx.apiJson('/api/auth/logout', { method: 'POST', cookie: other.cookie })).status, 200);
  now += 60_001;
  const guest = await login('新玩家');
  assert.equal(guest.status, 200);
  const a = await stream(cookie);
  const b = await stream(visitor.cookie);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal((await stream(guest.cookie)).status, 503);
  await a.body!.cancel();
  await b.body!.cancel();
  const reopened = await stream(guest.cookie);
  assert.equal(reopened.status, 200);
  await reopened.body!.cancel();

  const search = (query: string, session = cookie) =>
    ctx.apiJson('/api/collection/search', {
      method: 'POST',
      cookie: session,
      json: { query },
    });
  const words = Array.from({ length: 13 }, (_, i) => `test${i}`).join(' ');
  assert.equal((await search(words)).status, 400);
  assert.equal((await search(`"${words}"`)).status, 200);
  assert.equal((await search('another')).status, 429);
  assert.equal((await search('another', guest.cookie)).status, 200);
  const cardId = ctx.seed.cards[0]!.id;
  const [instanceCode] = await ctx.mintCopies(current.read('login').user.uin, cardId, 2);
  const giftId = crypto.randomUUID();
  const gift = await ctx.submit('/api/gifts/pack', {
    cookie,
    json: { cardId, instanceCode, requestId: giftId, intent: 'submit' },
  });
  const code = gift.read('packGift').code;
  for (const path of ['/api/gifts', `/api/receipts/gift-pack/${giftId}`]) {
    const res = await ctx.app.request(path, {
      headers: { cookie, 'Accept-Encoding': 'gzip', 'X-Expected-User': current.read('login').user.uin },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-encoding'), null);
    assert.ok((await res.text()).includes(code));
  }
  const cancel = (requestId: string) => ctx.submit('/api/gifts/cancel', { cookie, json: { code, requestId } });
  const id = crypto.randomUUID();
  assert.equal((await cancel(id)).status, 200);
  assert.equal((await cancel(crypto.randomUUID())).status, 429);
  assert.equal((await cancel(id)).status, 200);
  now += 60_001;
  assert.equal((await search('another')).status, 200);
  assert.equal((await cancel(crypto.randomUUID())).error.code, 'ALREADY_CANCELLED');
  assert.equal((await ctx.apiJson('/api/auth/logout', { method: 'POST', cookie: visitor.cookie })).status, 200);
  const raced = await Promise.all([login('测试玩家'), login('测试玩家')]);
  assert.deepEqual(raced.map(({ status }) => status).toSorted(), [200, 503]);
  assert.equal((await login('测试玩家')).status, 200);
  assert.ok(ctx.app.requestStats().throttled >= 4);
  assert.ok(ctx.app.requestStats().overloaded >= 4);
});
