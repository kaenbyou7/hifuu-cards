import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { AttemptWindow } from '../src/services/attempt-window.js';
import { createIsolatedTestContext } from './helpers/harness.js';

test('reservations are bounded and refunded individually even at the same instant', (t) => {
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  const window = new AttemptWindow(2);
  const refund = window.reserve('one');
  const delayed = window.reserve('one');
  assert.throws(() => window.reserve('one'), { code: 'TOO_MANY_ATTEMPTS' });
  window.reserve('two');
  refund();
  refund();
  window.reserve('one');
  assert.throws(() => window.reserve('one'), { code: 'TOO_MANY_ATTEMPTS' });
  now += 60_000;
  window.reserve('one');
  window.reserve('one');
  delayed();
  assert.throws(() => window.reserve('one'), { code: 'TOO_MANY_ATTEMPTS' });
});

test('new sources cannot displace live login budgets when the key table fills', (t) => {
  let now = 100;
  t.mock.method(Date, 'now', () => now);
  const window = new AttemptWindow(1);
  for (let i = 0; i < 4096; i++) window.reserve(String(i));
  assert.throws(() => window.reserve('new'), { code: 'TOO_MANY_ATTEMPTS' });
  assert.throws(() => window.reserve('0'), { code: 'TOO_MANY_ATTEMPTS' });
  now += 60_000;
  window.reserve('new');
});

test('only same-origin JSON changes state, public probes disclose no release or data, and private responses are never shared', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { app, sqlite, tmpDir, seed } = ctx;
  const { cookie, userUin } = await ctx.createPlayer('风铃');
  const headers = { 'Content-Type': 'application/json', cookie };
  await t.test('a burst leaves time for network events and probes between database reads', async () => {
    let completed = 0;
    const burst = Array.from({ length: 24 }, async () => {
      const response = await app.request('/api/market', { headers });
      assert.equal(response.status, 200);
      await response.arrayBuffer();
      completed++;
    });
    await burst[0];
    await setImmediate();
    assert.equal((await app.request('/api/health')).status, 200);
    assert.ok(completed > 0 && completed < burst.length);
    await Promise.all(burst);
    assert.equal(completed, burst.length);
  });
  const path = '/api/gacha/open';
  const input = { packId: 'base', intent: 'submit', requestId: crypto.randomUUID(), expectedUserUin: userUin };
  const json = JSON.stringify(input);
  const send = (body: string, extra: Record<string, string> = {}) =>
    app.request(path, { method: 'POST', body, headers: { ...headers, ...extra } });
  assert.equal((await send(json, { Origin: 'https://other.example.test' })).status, 403);
  assert.equal((await send(json, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await send(json, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await send(' '.repeat(17000) + json)).status, 413);
  assert.equal((await send(JSON.stringify({ ...input, count: 100 }))).status, 400);
  assert.equal((await send(JSON.stringify({ ...input, extra: 'obsolete' }))).status, 400);
  assert.equal(sqlite.prepare('SELECT count(*) FROM pull_logs').pluck().get(), 0);
  const ok = await send(json, { Origin: 'https://archive.example.test', 'Sec-Fetch-Site': 'same-origin' });
  assert.equal(ok.status, 200);
  assert.equal(sqlite.prepare('SELECT count(*) FROM pull_logs').pluck().get(), 5);
  for (const route of [
    '/api/health',
    '/api/ready',
    '/api/collection',
    '/api/auth/me',
    '/api/gifts',
    '/api/not-present',
  ]) {
    const response = await app.request(route, { headers });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  }
  if (existsSync(new URL('../../web/dist/index.html', import.meta.url))) {
    const home = await app.request('/');
    const csp = home.headers.get('content-security-policy');
    const html = await home.text();
    const entry = html.match(/<script [^>]*type="module"[^>]*src="([^"]+)"/)?.[1];
    assert.ok(entry);
    const preload = [...html.matchAll(/<link [^>]*rel="modulepreload"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(!preload.includes(entry), 'framework chunks must not import the application entry');
    assert.equal(new Set(preload).size, preload.length);
    assert.equal(home.headers.get('cache-control'), 'no-cache');
    assert.ok(csp);
    assert.ok(csp.includes("frame-ancestors 'none'") && csp.includes("script-src 'self' 'sha256-"));
    assert.ok(
      !csp
        .split(';')
        .find((rule) => rule.includes('script-src'))
        ?.includes('unsafe-inline'),
    );
  }

  const asset = seed.members[0]?.avatarPath;
  assert(asset);
  const file = join(tmpDir, 'avatars', asset);
  const bytes = readFileSync(file);
  const media = (name: string, extra: Record<string, string> = {}) =>
    app.request(`/avatars/${encodeURIComponent(name)}`, { headers: { cookie, ...extra } });
  const avatar = await media(asset);
  assert.equal(avatar.status, 200);
  assert.equal(avatar.headers.get('cache-control'), 'private, no-cache');
  assert.deepEqual(Buffer.from(await avatar.arrayBuffer()), bytes);
  const etag = avatar.headers.get('etag');
  assert(etag);
  const { readPublishedMedia } = await import('../src/db/media.js');
  assert.deepEqual(await readPublishedMedia('avatars', asset, false, undefined, etag), { etag, data: null });
  assert.equal((await media(asset, { 'If-None-Match': etag })).status, 304);
  assert.equal((await app.request(`/avatars/${asset}`, { headers: { 'If-None-Match': etag } })).status, 401);
  const staged = '未发布 100%.webp';
  copyFileSync(file, join(tmpDir, 'avatars', staged));
  assert.equal((await media(staged)).status, 404);
  writeFileSync(file, Buffer.alloc(bytes.length));
  assert.equal((await media(asset, { 'If-None-Match': etag })).status, 404);
  writeFileSync(file, 'not the published image');
  assert.equal((await media(asset)).status, 404);
  writeFileSync(file, bytes);
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const updated = structuredClone(seed);
  const member = updated.members.find((row) => row.avatarPath === asset);
  assert(member);
  member.avatarPath = staged;
  await importSeedBundle(updated, { check: true });
  assert.equal((await media(staged)).status, 404);
  await importSeedBundle(updated);
  assert.equal((await media(staged)).status, 200);
  const vector = 'verified.svg';
  writeFileSync(
    join(tmpDir, 'avatars', vector),
    '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="22" cy="22" r="20"/></svg>',
  );
  member.avatarPath = vector;
  await importSeedBundle(updated);
  const rendered = await media(vector);
  assert.equal(rendered.headers.get('content-type'), 'image/webp');
  assert.equal(rendered.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'; sandbox");
  assert.equal(Buffer.from(await rendered.arrayBuffer()).toString('ascii', 8, 12), 'WEBP');
  assert.equal((await media(vector, { 'If-None-Match': rendered.headers.get('etag')! })).status, 304);
  if (process.platform !== 'win32') {
    const link = 'link.webp';
    symlinkSync(file, join(tmpDir, 'avatars', link));
    member.avatarPath = link;
    await assert.rejects(importSeedBundle(updated), /无法验证图片/);
  }
});
