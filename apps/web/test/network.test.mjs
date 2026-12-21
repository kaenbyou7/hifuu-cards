import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { JSON_BYTES_HEADER } from '@hifuu/shared';
import { fetchJson, NETWORK_IDLE_MS } from '../src/lib/json-transport.ts';

function exchange(t, { onChunk, headers: responseHeaders } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const headers = Promise.withResolvers();
  let controller;
  const stream = new ReadableStream({
    start(source) {
      controller = source;
    },
  });
  const abort = new AbortController();
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => {
    signal.addEventListener('abort', () => headers.reject(signal.reason), { once: true });
    return headers.promise;
  });
  const result = fetchJson('/api/collection/index', { signal: abort.signal, onChunk });
  return {
    headers: async () => {
      headers.resolve(new Response(stream, { status: 200, headers: responseHeaders }));
      await setImmediate();
    },
    controller,
    result,
    abort,
    tick: (ms = NETWORK_IDLE_MS - 1) => t.mock.timers.tick(ms),
  };
}

test('an active download can span many request deadlines and split an emoji across chunks', async (t) => {
  const { headers, controller, result, tick } = exchange(t);
  tick();
  await headers();
  const bytes = new TextEncoder().encode('\ufeff{"name":"🌙月"}');
  for (const byte of bytes) {
    tick();
    controller.enqueue(Uint8Array.of(byte));
    await setImmediate();
  }
  controller.close();
  const { response, payload } = await result;
  assert.equal(response.status, 200);
  assert.deepEqual(payload, { name: '🌙月' });
});

test('download progress counts decoded bytes, ignoring compressed lengths and inconsistent totals', async (t) => {
  const progress = [];
  const { controller, headers, result } = exchange(t, {
    onChunk: (part) => progress.push(part),
    headers: { [JSON_BYTES_HEADER]: '5', 'Content-Length': '45', 'Content-Encoding': 'br' },
  });
  await headers();
  const bytes = new TextEncoder().encode('"🌙"');
  controller.enqueue(bytes.slice(0, 3));
  controller.enqueue(new Uint8Array());
  controller.enqueue(bytes.slice(3));
  controller.close();
  assert.equal((await result).payload, '🌙');
  assert.deepEqual(progress, [
    { received: 3, total: 5 },
    { received: 6, total: undefined },
  ]);
});

test('a stalled server times out before headers', async (t) => {
  const { result, tick } = exchange(t);
  tick(NETWORK_IDLE_MS);
  await assert.rejects(result, { name: 'TimeoutError' });
});

test('an interrupted body times out even if empty chunks arrive', async (t) => {
  const { headers, result, controller, tick } = exchange(t);
  await headers();
  controller.enqueue(Uint8Array.of(123));
  await setImmediate();
  tick();
  controller.enqueue(new Uint8Array());
  await setImmediate();
  tick(1);
  await assert.rejects(result, { name: 'TimeoutError' });
});

test('a WebKit JSON decoding error preserves a gateway timeout instead of reporting a disconnect', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 504 }));
  t.mock.method(Response.prototype, 'json', async function () {
    await this.text();
    throw new DOMException('Invalid JSON', 'SyntaxError');
  });
  const { response, payload } = await fetchJson('/api/gacha/chest/open', { method: 'POST' });
  assert.equal(response.status, 504);
  assert.equal(payload, null);
});

test('navigation, failed reads and malformed documents are distinct', async (t) => {
  await t.test('navigation', async (sub) => {
    const { headers, result, abort } = exchange(sub);
    await headers();
    abort.abort();
    await assert.rejects(result, { name: 'AbortError' });
  });
  await t.test('connection lost', async (sub) => {
    const { headers, result, controller } = exchange(sub);
    await headers();
    controller.enqueue(new TextEncoder().encode('{"ok":true}'));
    await setImmediate();
    controller.error(new TypeError('interrupted'));
    await assert.rejects(result, { name: 'TypeError' });
  });
  await t.test('a failing progress callback preserves its error', async (sub) => {
    const error = new Error('progress failed');
    const { headers, result, controller } = exchange(sub, {
      onChunk() {
        throw error;
      },
    });
    await headers();
    controller.enqueue(Uint8Array.of(91));
    await assert.rejects(result, error);
  });
  await t.test('a stream failure is distinct from a JSON syntax failure', async (sub) => {
    const { headers, result, controller } = exchange(sub);
    await headers();
    const error = new SyntaxError('body failed before parsing');
    controller.error(error);
    await assert.rejects(result, error);
  });
  await t.test('malformed JSON', async (sub) => {
    const { headers, result, controller } = exchange(sub);
    await headers();
    controller.enqueue(Uint8Array.of(123));
    controller.close();
    assert.equal((await result).payload, null);
  });
});
