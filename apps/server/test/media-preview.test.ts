import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mediaPreviewUrl } from '@hifuu/shared';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { createIsolatedTestContext } from './helpers/harness.js';
import { picture } from './helpers/pictures.js';

test('preview reads keep the full photo private and verify the published bytes even on cache hits', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { app, tmpDir, seed } = ctx;
  const { readManifest } = await import('../src/db/media-files.js');
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const { cookie } = await ctx.createPlayer('画中人');
  const url = '/memes/field.webp';
  const thumbnail = mediaPreviewUrl(url);
  const photoPath = join(tmpDir, 'memes', 'field.webp');
  const read = (path: string, etag?: string) =>
    app.request(path, { headers: { cookie, ...(etag ? { 'If-None-Match': etag } : {}) } });
  const original = await picture(960, 720, 1);
  const card = seed.cards.find((item) => item.kind === 'spell')!;
  card.mediaPath = 'field.webp';
  await assert.rejects(importSeedBundle(seed), /mediaPath.*field\.webp.*文件不存在/);
  writeFileSync(photoPath, await sharp(original).png().toBuffer());
  await assert.rejects(importSeedBundle(seed), /mediaPath.*field\.webp.*格式与扩展名不符/);
  writeFileSync(photoPath, original);
  assert.equal((await read(thumbnail)).status, 404);
  await importSeedBundle(seed);
  const manifest = ctx.sqlite.prepare<[], string>('select media_json from catalog').pluck().get();
  assert(manifest);
  const example = readManifest(manifest)[0]!;
  for (const change of [
    { width: undefined },
    { width: 8192, height: 8192 },
    { frames: 0 },
    { bytes: -1 },
    { sha256: 'invalid' },
  ]) {
    assert.throws(() => readManifest(JSON.stringify([{ ...example, ...change }])), /无效的素材清单/);
  }
  const replies = await Promise.all(Array.from({ length: 8 }, () => read(thumbnail)));
  const tag = replies[0]!.headers.get('ETag');
  assert.ok(tag);
  for (const reply of replies) {
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get('ETag'), tag);
    assert.equal(reply.headers.get('Content-Type'), 'image/webp');
    assert.equal(reply.headers.get('Cache-Control'), 'private, no-cache');
    assert.match(reply.headers.get('Content-Security-Policy') ?? '', /sandbox/);
  }
  const tiles = await Promise.all(replies.map(async (reply) => Buffer.from(await reply.arrayBuffer())));
  const tile = tiles[0]!;
  assert(tiles.every((bytes) => bytes.equals(tile)));
  const meta = await sharp(tile).metadata();
  assert.deepEqual([meta.width, meta.height], [320, 240]);
  assert(tile.length < original.length);
  assert.equal((await read(thumbnail, tag)).status, 304);
  const versioned = `${url}?v=${createHash('sha256').update(original).digest().subarray(0, 16).toString('base64url')}`;
  assert.equal((await read(mediaPreviewUrl(versioned), tag)).status, 304);
  assert.equal((await read(versioned)).status, 200);
  assert.equal((await read(`${url}?v=`)).status, 404);
  assert.equal((await app.request(versioned)).status, 401);
  assert.equal((await app.request(thumbnail, { headers: { 'If-None-Match': tag } })).status, 401);
  const full = await read(url, tag);
  assert.notEqual(full.headers.get('ETag'), tag);
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), original);
  const originalTag = full.headers.get('ETag');
  assert.ok(originalTag);
  assert.equal((await read(thumbnail, originalTag)).status, 200);
  assert.equal((await read(thumbnail, tag)).status, 304);
  assert.equal((await read(url, originalTag)).status, 304);
  // Keep the name but replace the file. Neither a new request nor a
  // conditional hit may return the old picture until explicitly published.
  writeFileSync(photoPath, await picture(480, 960, 2));
  assert.equal((await read(thumbnail, tag)).status, 404);
  assert.equal((await read(url, originalTag)).status, 404);
  assert.equal((await read(thumbnail)).status, 404);
  await importSeedBundle(seed);
  const next = await read(thumbnail, tag);
  assert.equal((await read(versioned)).status, 404);
  assert.equal((await read(mediaPreviewUrl(versioned), tag)).status, 404);
  assert.equal(next.status, 200);
  assert.notEqual(next.headers.get('ETag'), tag);
  const fresh = await sharp(Buffer.from(await next.arrayBuffer())).metadata();
  assert.deepEqual([fresh.width, fresh.height], [240, 480]);

  // Few bytes on the wire can still mean tens of MiB after decode.
  const banner = await sharp({ create: { width: 6000, height: 1000, channels: 3, background: '#679adf' } })
    .webp({ lossless: true })
    .toBuffer();
  assert(banner.length < 32 * 1024);
  writeFileSync(photoPath, banner);
  await importSeedBundle(seed);
  const reduced = await read(thumbnail);
  const image = await sharp(Buffer.from(await reduced.arrayBuffer())).metadata();
  assert.deepEqual([image.width, image.height], [1440, 240]);
  assert.deepEqual(Buffer.from(await (await read(url)).arrayBuffer()), banner);

  const small = '/memes/meme_fixture.webp';
  const tiny = await read(small);
  assert.equal(tiny.status, 200);
  const compact = await read(`${small}?preview=1`);
  assert.equal(compact.headers.get('ETag'), tiny.headers.get('ETag'));
  assert.deepEqual(await compact.arrayBuffer(), await tiny.arrayBuffer());
});
