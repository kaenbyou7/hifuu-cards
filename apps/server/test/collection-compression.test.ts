import assert from 'node:assert/strict';
import { gunzipSync, inflateSync } from 'node:zlib';
import { test } from 'node:test';
import { JSON_BYTES_HEADER } from '@hifuu/shared';
import { createIsolatedTestContext } from './helpers/harness.js';

test('compressed collections and duplicate pickers remain private, fresh and separately negotiated', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const a = await ctx.createPlayer('压缩甲');
  const b = await ctx.createPlayer('压缩乙');
  const get = (cookie: string, path: string, accept = 'br, gzip') =>
    ctx.app.request(`/api/${path}`, { headers: { cookie, 'Accept-Encoding': accept } });
  const empty = await get(a.cookie, 'gifts/eligible');
  assert.equal(empty.headers.get('content-encoding'), null);
  const text = await empty.text();
  assert.deepEqual(JSON.parse(text).data.cards, []);
  assert.equal(Number(empty.headers.get(JSON_BYTES_HEADER)), Buffer.byteLength(text));
  for (const [i, { id }] of ctx.seed.cards.entries()) {
    await ctx.mintCopies(i % 2 ? a.userUin : b.userUin, id, 24);
  }
  for (const path of ['collection', 'gifts/eligible']) {
    assert.equal((await get('', path)).status, 401);
    const readers = [a, b];
    const originals = await Promise.all(
      readers.map(async ({ cookie }) => (await get(cookie, path, 'identity')).text()),
    );
    assert.notEqual(originals[0], originals[1]);
    for (const [accept, encoding, unpack] of [
      ['gzip, br', 'gzip', gunzipSync],
      ['br;q=0, *;q=1', 'gzip', gunzipSync],
      ['deflate, br;q=0.5', 'deflate', inflateSync],
    ] as const) {
      await Promise.all(
        readers.map(async ({ cookie }, i) => {
          const variant = await get(cookie, path, accept);
          assert.equal(variant.headers.get('cache-control'), 'no-store');
          assert.match(variant.headers.get('vary')!, /accept-encoding/i);
          assert.equal(variant.headers.get('etag'), null);
          assert.equal(variant.headers.get('content-encoding'), encoding);
          assert.equal(Number(variant.headers.get(JSON_BYTES_HEADER)), Buffer.byteLength(originals[i]!));
          assert.equal(unpack(await variant.bytes()).toString(), originals[i]);
        }),
      );
    }
    await ctx.mintCopies(a.userUin, ctx.seed.cards[1]!.id, 1);
    const fresh = await get(a.cookie, path);
    assert.notEqual(gunzipSync(await fresh.bytes()).toString(), originals[0]);
  }
});
