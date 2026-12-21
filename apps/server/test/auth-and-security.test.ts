import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { createIsolatedTestContext } from './helpers/harness.js';

describe('Auth, Access Passcode, Member Claim Guard & Static Avatar Security', () => {
  let ctx: Awaited<ReturnType<typeof createIsolatedTestContext>>;

  before(async () => {
    ctx = await createIsolatedTestContext({ groupPasscode: 'moonlight-key' });
  });

  after(() => ctx?.cleanup());

  it('reports healthy WAL and readiness for an explicitly imported catalog', async () => {
    const res = await ctx.apiJson('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.read('health'), { status: 'healthy' });
    assert.equal(ctx.sqlite.pragma('journal_mode', { simple: true }), 'wal');
    assert.equal(ctx.sqlite.pragma('synchronous', { simple: true }), 2);
    assert.ok(Number(ctx.sqlite.pragma('wal_autocheckpoint', { simple: true })) > 0);
    assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM card_templates').pluck().get(), ctx.seed.cards.length);
    assert.deepEqual((await ctx.apiJson('/api/ready')).body, { ok: true, data: { status: 'ready' } });
  });

  it('rejects unauthenticated requests to protected API routes, /avatars/*, and /memes/*', async () => {
    for (const p of [
      '/api/auth/me',
      '/api/gacha/packs',
      '/api/market',
      '/api/collection',
      '/api/collection/index',
      '/api/gifts',
    ]) {
      const res = await ctx.apiJson(p);
      assert.equal(res.status, 401);
      assert.equal(res.error.code, 'UNAUTHORIZED');
    }
    const avRes = await ctx.app.request('/avatars/m_aaaaaaaa0001.webp');
    assert.equal(avRes.status, 401);
    const memeRes = await ctx.app.request('/memes/meme_fixture.webp');
    assert.equal(memeRes.status, 401);
  });

  it('discloses only the sign-in requirement on anonymous or expired sessions', async () => {
    for (const cookie of [undefined, 'hifuu_session=expired']) {
      const state = await ctx.apiJson('/api/auth/session', { method: 'POST', cookie });
      assert.equal(state.status, 200);
      assert.deepEqual(state.read('session'), { user: null, passcodeRequired: true });
      const scoped = await ctx.apiJson('/api/auth/session', {
        method: 'POST',
        cookie,
        headers: { 'X-Expected-User': 'later' },
      });
      assert.equal(scoped.status, 401);
    }

    const bad = await ctx.apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.1' },
      json: { allowCreate: true, nickname: '宇佐见莲子', pin: '1234', groupPasscode: 'wrong-key' },
    });
    assert.equal(bad.status, 401);
    assert.equal(bad.error.code, 'INVALID_GROUP_PASSCODE');
  });

  it('requires explicit permission to create an account when the client requests login only', async () => {
    const nickname = '合成首次登录';
    const request = (allowCreate?: boolean) =>
      ctx.apiJson('/api/auth/login', {
        method: 'POST',
        json: { nickname, pin: '0137', groupPasscode: 'moonlight-key', allowCreate },
      });

    assert.equal((await request()).status, 404);
    const missing = await request(false);
    assert.equal(missing.status, 404);
    assert.equal(missing.error.code, 'ACCOUNT_NOT_FOUND');
    assert.equal(missing.cookie, '');
    assert.equal((await ctx.apiJson('/api/auth/check-nickname')).status, 404);

    const created = await request(true);
    assert.equal(created.status, 200);
    assert.equal(created.read('login').isNewUser, true);
    const existing = await request(false);
    assert.equal(existing.status, 200);
    assert.equal(existing.read('login').isNewUser, false);
    assert.equal(existing.read('login').user.uin, created.read('login').user.uin);
  });

  it('keeps players independent from active, former and bot members', async () => {
    // Even an exact, unique nickname match creates an independent player.
    const activeLogin = await ctx.apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.2' },
      json: { allowCreate: true, nickname: '莲子', pin: '4321', groupPasscode: 'moonlight-key' },
    });
    assert.equal(activeLogin.status, 200);
    assert.equal(activeLogin.read('login').isNewUser, true);
    assert.match(activeLogin.read('login').user.uin, /^u_[0-9a-f]{16}$/);
    assert.ok(activeLogin.cookie.startsWith('hifuu_session='));

    // 2. Former member nickname ("旧史旅人", role='former') -> MUST NOT hijack m_aaaaaaaa0003!
    const formerLogin = await ctx.apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.3' },
      json: { allowCreate: true, nickname: '旧史旅人', pin: '1111', groupPasscode: 'moonlight-key' },
    });
    assert.equal(formerLogin.status, 200);
    assert.match(formerLogin.read('login').user.uin, /^u_[0-9a-f]{16}$/);

    // 3. Bot nickname ("馆藏观测灵", isBot=true) -> MUST NOT hijack m_aaaaaaaa0004!
    const botLogin = await ctx.apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.4' },
      json: { allowCreate: true, nickname: '馆藏观测灵', pin: '2222', groupPasscode: 'moonlight-key' },
    });
    assert.equal(botLogin.status, 200);
    assert.match(botLogin.read('login').user.uin, /^u_[0-9a-f]{16}$/);
  });

  it('verifies PINs, blocks brute-force PIN guessing with 429, and invalidates sessions on logout', async (t) => {
    await ctx.createPlayer('会话校验');
    // Re-login with right PIN succeeds
    const okLogin = await ctx.apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.5' },
      json: { allowCreate: false, nickname: '会话校验', pin: '2468', groupPasscode: 'moonlight-key' },
    });
    assert.equal(okLogin.status, 200);
    assert.equal(okLogin.read('login').isNewUser, false);
    const cookie = okLogin.cookie;

    // Serve valid hashed avatar & meme assets, and neutralize path traversal via path.basename
    const okAvatar = await ctx.app.request('/avatars/m_aaaaaaaa0001.webp', {
      headers: { cookie },
    });
    assert.equal(okAvatar.status, 200);
    assert.equal(okAvatar.headers.get('content-type'), 'image/webp');

    const okMeme = await ctx.app.request('/memes/meme_fixture.webp', {
      headers: { cookie },
    });
    assert.equal(okMeme.status, 200);
    assert.equal(okMeme.headers.get('content-type'), 'image/webp');

    const traversalProbe = await ctx.app.request('/avatars/..%2Fseed_bundle.json', {
      headers: { cookie },
    });
    assert.equal(traversalProbe.status, 404);

    const memeTraversalProbe = await ctx.app.request('/memes/..%2Fseed_bundle.json', {
      headers: { cookie },
    });
    assert.equal(memeTraversalProbe.status, 404);

    // An account has one failure budget, independent of request headers.
    for (let i = 0; i < 10; i++) {
      const fail = await ctx.apiJson('/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': `10.0.0.${i}` },
        json: { allowCreate: true, nickname: '会话校验', pin: '0000', groupPasscode: 'moonlight-key' },
      });
      assert.equal(fail.status, 401);
      assert.equal(fail.error.code, 'INVALID_PIN');
    }
    const rateLimited = await ctx.apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.99' },
      json: { allowCreate: true, nickname: '会话校验', pin: '0000', groupPasscode: 'moonlight-key' },
    });
    assert.equal(rateLimited.status, 429);
    assert.equal(rateLimited.error.code, 'TOO_MANY_ATTEMPTS');

    // Expired session rejection
    const { sessionDigest } = await import('../src/middleware/auth.js');
    const raw = cookie.split('=')[1]!;
    assert.equal(ctx.sqlite.prepare('SELECT 1 FROM sessions WHERE id=?').get(raw), undefined);
    const sessionId = sessionDigest(raw);
    ctx.db.update(ctx.schema.sessions).set({ expiresAt: 100 }).where(eq(ctx.schema.sessions.id, sessionId)).run();
    const expiredMe = await ctx.apiJson('/api/auth/me', { cookie });
    assert.equal(expiredMe.status, 401);
    assert.equal(expiredMe.error.code, 'SESSION_EXPIRED');
    const signIn = await ctx.apiJson('/api/auth/session', { method: 'POST', cookie });
    assert.deepEqual(signIn.read('session'), { user: null, passcodeRequired: true });

    const afterWindow = Date.now() + 60_001;
    t.mock.method(Date, 'now', () => afterWindow);
    // Fresh login then explicit logout deletes session row
    const relogin = await ctx.apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '10.0.0.6' },
      json: { allowCreate: false, nickname: '会话校验', pin: '2468', groupPasscode: 'moonlight-key' },
    });
    const cookie2 = relogin.cookie;
    const feed = await ctx.app.request('/api/social/feed/stream', { headers: { cookie: cookie2 } });
    const reader = feed.body!.getReader();
    try {
      assert.equal((await reader.read()).done, false);
      const logoutRes = await ctx.apiJson('/api/auth/logout', { method: 'POST', cookie: cookie2 });
      assert.equal(logoutRes.status, 200);
      assert.deepEqual(logoutRes.read('logout'), signIn.read('session'));
      const { sseHub } = await import('../src/services/sse-hub.js');
      assert.equal(sseHub.clientCount, 0);
      assert.equal((await reader.read()).done, true);
    } finally {
      await reader.cancel();
    }
    const afterLogout = await ctx.apiJson('/api/auth/me', { cookie: cookie2 });
    assert.equal(afterLogout.status, 401);
  });
});
