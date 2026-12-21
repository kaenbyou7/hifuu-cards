import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eq } from 'drizzle-orm';
import { createIsolatedTestContext } from './helpers/harness.js';

test('large filters and ordered participants fit in a single SQLite query each', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const { loadActivePackRows, loadCandidateCards, mapPackRowToDTO } = await import('../src/db/pack-catalog.js');
  const { mapCardRowToDTO } = await import('../src/services/catalog-service.js');
  const seed = structuredClone(ctx.seed);
  const card = seed.cards[0]!;
  const count = 33_000;
  const ids = Array.from({ length: count }, (_, i) => `访客("${count - i}")`);
  for (const uin of ids) seed.members.push({ uin, displayName: uin, role: 'member', isBot: false });
  card.coOwnerUins = ids;
  const tag = '星 "轨", %_';
  card.tags.push(tag);
  const base = seed.packs.find(({ id }) => id === 'base')!;
  base.filter = { kinds: Array<string>(count).fill(card.kind), tags: [...ids, tag] };
  await importSeedBundle(seed);

  const pack = mapPackRowToDTO(loadActivePackRows().find(({ id }) => id === base.id)!);
  const candidates = loadCandidateCards(pack).flat();
  assert.deepEqual(
    candidates.map(({ id }) => id),
    [card.id],
  );
  const { cardTemplates } = ctx.schema;
  const row = ctx.db.select().from(cardTemplates).where(eq(cardTemplates.id, card.id)).get()!;
  const detail = mapCardRowToDTO(row);
  assert.deepEqual(
    detail.archive.owners.map(({ uin }) => uin),
    [card.memberUin, ...ids],
  );
});
