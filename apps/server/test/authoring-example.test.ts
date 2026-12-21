import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SeedBundleSchema } from '@hifuu/shared';
import { createIsolatedTestContext } from './helpers/harness.js';

test('the standalone authoring example can be imported, opened and read without external media', async (t) => {
  const guide = readFileSync(new URL('../../../pipeline/README.md', import.meta.url), 'utf8');
  const json = /\x60{3}json\r?\n([\s\S]+?)\r?\n\x60{3}/.exec(guide)?.[1];
  assert.ok(json);
  const seed = SeedBundleSchema.parse(JSON.parse(json));
  const ctx = await createIsolatedTestContext({ catalog: { seed, writeMedia: () => {} } });
  t.after(ctx.cleanup);
  assert.equal((await ctx.apiJson('/api/ready')).status, 200);
  const player = await ctx.createPlayer('样例读者');
  const pack = seed.packs[0]!;
  const card = seed.cards[0]!;
  const response = await ctx.submit('/api/gacha/open', {
    cookie: player.cookie,
    json: { packId: pack.id, intent: 'submit' },
  });
  const opened = response.read('openPack');
  assert.equal(opened.user.packs[pack.id], pack.starterQuantity - 1);
  assert.equal(opened.cards[0]?.card.id, card.id);
  const detail = await ctx.apiJson(`/api/collection/${encodeURIComponent(card.id)}/detail`, {
    cookie: player.cookie,
  });
  const printed = detail.read('cardDetail');
  assert.equal(printed.card.archive.dialogue?.[1]?.text, card.archive.dialogue?.[1]?.text);
  assert.equal(printed.instances[0]?.code, opened.cards[0]?.instanceCode);
});
