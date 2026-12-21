import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import { createIsolatedTestContext } from './helpers/harness.js';
import { picture } from './helpers/pictures.js';

test('the printed preview respects the stored orientation and uses only the first frame', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { app, tmpDir, seed } = ctx;
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const { cookie } = await ctx.createPlayer('折页');
  const [rotated, animated, square] = seed.cards.filter((item) => item.kind === 'spell');
  assert(rotated && animated && square);
  const oriented = await sharp(await picture(1280, 960, 6))
    .withMetadata({ orientation: 6 })
    .webp()
    .toBuffer();
  const area = 88 * 44 * 3;
  const frames = await sharp(Buffer.concat([Buffer.alloc(area, 32), Buffer.alloc(area, 211)]), {
    raw: { width: 88, height: 88, pageHeight: 44, channels: 3 },
  })
    .webp({ lossless: true, delay: [200, 200], loop: 0 })
    .toBuffer();
  const face = await picture(320, 320, 3);
  rotated.mediaPath = 'landscape.webp';
  animated.mediaPath = 'frames.webp';
  square.mediaPath = 'face.webp';
  writeFileSync(join(tmpDir, 'memes', rotated.mediaPath), oriented);
  writeFileSync(join(tmpDir, 'memes', animated.mediaPath), frames);
  writeFileSync(join(tmpDir, 'memes', square.mediaPath), face);
  await importSeedBundle(seed);
  const read = async (name: string, preview = true) => {
    const url = `/memes/${name}${preview ? '?preview=1' : ''}`;
    const reply = await app.request(url, { headers: { cookie } });
    assert.equal(reply.status, 200);
    return Buffer.from(await reply.arrayBuffer());
  };
  const portrait = await sharp(await read(rotated.mediaPath)).metadata();
  assert.deepEqual(
    [portrait.width, portrait.height, portrait.orientation, portrait.exif],
    [240, 320, undefined, undefined],
  );
  const still = sharp(await read(animated.mediaPath), { animated: true });
  const { data, info } = await still.raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [88, 44]);
  assert(data.every((value) => Math.abs(value - 32) < 4));
  const avatar = await sharp(await read(square.mediaPath)).metadata();
  assert.deepEqual([avatar.width, avatar.height], [288, 288]);
  assert.deepEqual(await read(rotated.mediaPath, false), oriented);
  assert.deepEqual(await read(animated.mediaPath, false), frames);
});
