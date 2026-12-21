import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { z } from 'zod';
import { createIsolatedTestContext } from './helpers/harness.js';

test('blank storage paths fail at startup without opening a database or exposing other settings', () => {
  for (const field of ['DATABASE_PATH', 'AVATARS_DIR', 'MEMES_DIR']) {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', "await import('./src/env.ts')"],
      {
        cwd: new URL('../', import.meta.url),
        env: {
          ...process.env,
          NODE_ENV: 'test',
          GROUP_PASSCODE: 'private-value',
          [field]: field === 'DATABASE_PATH' ? '' : '  ',
        },
        encoding: 'utf8',
      },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`configuration_error.*${field}`));
    assert.doesNotMatch(result.stderr, /private-value/);
  }
});

test('production validates browser provenance, protects the session and redacts diagnostics', async (t) => {
  process.env.TRUST_PROXY_IP = 'false';
  const ctx = await createIsolatedTestContext({ production: true });
  t.after(ctx.cleanup);
  const origin = 'https://archive.example.test';
  const login = (headers: Record<string, string>) =>
    ctx.app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ nickname: '运行检查', pin: '2468', allowCreate: true }),
    });
  ctx.app.get('/diagnostic/:private', () => {
    throw new TypeError('private-message');
  });
  assert.equal((await login({})).status, 403);
  assert.equal((await login({ Origin: 'null', 'Sec-Fetch-Site': 'same-origin' })).status, 403);
  assert.equal((await login({ Origin: origin, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  const res = await login({ Origin: origin });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000');
  const cookie = res.headers.get('set-cookie')!;
  assert.match(cookie, /^__Host-hifuu_session=/);
  assert.doesNotMatch(cookie, /Domain=/i);
  for (const field of ['Path=/', 'Secure', 'HttpOnly', 'SameSite=Lax']) assert.ok(cookie.split('; ').includes(field));
  const logout = await ctx.app.request('/api/auth/logout', {
    method: 'POST',
    headers: { 'Sec-Fetch-Site': 'same-origin', cookie: cookie.split(';')[0]! },
  });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie')!, /^__Host-hifuu_session=.*Max-Age=0/);
  const logs: string[] = [];
  t.mock.method(console, 'error', (line: string) => logs.push(line));
  const error = await ctx.app.request('/diagnostic/private-value?code=private-code');
  assert.equal(error.status, 500);
  const requestId = error.headers.get('x-request-id');
  assert.ok(requestId);
  assert.deepEqual(
    logs.map((line) => JSON.parse(line)),
    [{ event: 'request_error', requestId, method: 'GET', route: '/diagnostic/:private', category: 'TYPE_ERROR' }],
  );
  const { diagnostic } = await import('../src/diagnostics.js');
  for (const [cause, category] of [
    [new SyntaxError('private-value'), 'SYNTAX_ERROR'],
    [new RangeError('private-value'), 'RANGE_ERROR'],
    [new Error('private-value', { cause: Object.assign(new Error(), { errno: -2 }) }), 'ENOENT'],
    [new z.ZodError([]), 'CONTRACT_ERROR'],
    ['private-value', 'UNEXPECTED_ERROR'],
  ] as const)
    assert.equal(diagnostic(cause), category);

  await t.test('the entry point drains on SIGTERM and never prints rejected values or exception messages', async () => {
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const address = probe.address();
    assert.ok(address && typeof address !== 'string');
    probe.close();
    await once(probe, 'close');
    const start = (action: string, appOrigin = origin) => {
      const child = spawnSync(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', `await import('./src/index.ts');${action}`],
        {
          cwd: new URL('../', import.meta.url),
          env: { ...process.env, HOST: '127.0.0.1', PORT: String(address.port), APP_ORIGIN: appOrigin },
          encoding: 'utf8',
          timeout: 10_000,
          killSignal: 'SIGKILL',
        },
      );
      assert.ifError(child.error);
      assert.doesNotMatch(child.stderr + child.stdout, /private-value/);
      return child;
    };
    const invalid = start('', 'http://private-value.example.test');
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /configuration_error.*APP_ORIGIN/);
    for (const [event, action] of [
      ['uncaughtException', "setImmediate(() => { throw new Error('private-value') })"],
      ['unhandledRejection', "void Promise.reject(new Error('private-value'))"],
    ] as const) {
      const child = start(action);
      assert.equal(child.status, 1);
      assert.deepEqual(JSON.parse(child.stderr), { level: 'fatal', event });
    }
    const child = start("setImmediate(() => process.kill(process.pid, 'SIGTERM'))", 'http://127.0.0.1');
    assert.equal(child.status, 0, child.stderr);
    const events = child.stdout
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.deepEqual(
      events.map((record) => record.event),
      ['release', 'listening', 'usage', 'shutdown', 'closed'],
    );
    const usage = events[2];
    for (const field of ['active', 'mediaWaiting', 'pinChecks', 'streams', 'throttled', 'overloaded'])
      assert.equal(usage[field], 0);
    assert.ok(usage.rssBytes > 0 && usage.walBytes >= 0);
  });
});
