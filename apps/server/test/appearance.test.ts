import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assembleCollection, PRINT_EXCERPT_UNITS, type CardAppearance } from '@hifuu/shared';
import { createIsolatedTestContext } from './helpers/harness.js';

test('art direction travels with owned cards and packs, independently of search, odds and receipt history', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const { getAvailablePacks } = await import('../src/services/gacha-service.js');
  const { loadCandidateCards } = await import('../src/db/pack-catalog.js');
  const { userUin, cookie } = await ctx.createPlayer('Artist');
  const { seed } = ctx;
  const card = seed.cards[0]!;
  const pack = seed.packs.find((entry) => entry.id === 'base')!;
  const prefix = '雨'.repeat(PRINT_EXCERPT_UNITS - 1);
  card.subtitle = `${prefix}e\u0301往后`;
  card.summary = `${prefix}👩🏻‍🚀只有在完整档案里才读得到`;
  card.archive.profileBio = `${prefix}e\u0301完整小传`;
  card.tags.push('print-test');
  pack.filter = { tags: ['print-test'], keywordSearch: true };
  const collection = async () =>
    assembleCollection(
      (await ctx.apiJson('/api/collection/index', { cookie })).read('collectionIndex'),
      (await ctx.apiJson('/api/collection', { cookie })).read('collection'),
    )!.cards.find((item) => item.card.serial === card.serial)!;
  const text = () => ctx.sqlite.prepare('SELECT search_text FROM card_templates WHERE id = ?').pluck().get(card.id);
  const odds = async () => (await ctx.apiJson('/api/gacha/odds?packId=base', { cookie })).read('odds');
  const first = await importSeedBundle(seed);
  const originalText = text();
  const originalOdds = await odds();
  const appearance: CardAppearance = {
    composition: 'th06nc',
    stock: 'black-core',
    finish: 'prism',
    focus: [0, 1],
    panorama: { id: 'print-pair', half: 'left' },
  };
  card.appearance = appearance;
  pack.appearance = { illustration: 'platform', palette: 'amber', wrap: 'paper' };
  const preview = await importSeedBundle(seed, { check: true });
  assert.deepEqual(preview.changes?.updated, [card.id]);
  assert.notEqual(preview.fingerprint, first.fingerprint);
  assert.deepEqual(getAvailablePacks(userUin).find((entry) => entry.id === pack.id)!.appearance, {});
  await importSeedBundle(seed);
  assert.equal(text(), originalText);
  assert.deepEqual(await odds(), originalOdds);
  const saved = getAvailablePacks(userUin).find((entry) => entry.id === pack.id)!;
  assert.deepEqual(saved.appearance, pack.appearance);
  assert.equal(loadCandidateCards(saved, 'th06nc').flat().length, 0);
  const hidden = await collection();
  assert.ok(!hidden.owned && !('appearance' in hidden.card) && !('inscription' in hidden.card));
  assert.equal(
    (await ctx.apiJson('/api/collection/search', { cookie, method: 'POST', json: { query: 'th06nc' } })).read(
      'collectionSearch',
    ).matches.length,
    0,
  );

  const requestId = crypto.randomUUID();
  const opened = await ctx.submit('/api/gacha/open', {
    cookie,
    json: { requestId, intent: 'submit', packId: pack.id },
  });
  assert.equal(opened.status, 200);
  const result = opened.read('openPack');
  assert.deepEqual(result.cards[0]?.card.appearance, appearance);
  assert.ok(result.cards[0]);
  assert.ok(!('archive' in result.cards[0].card));
  assert.ok(!('detail' in result.cards[0].card));
  const item = await collection();
  assert.ok(item.owned);
  assert.deepEqual(item.card.appearance, appearance);
  for (const printed of [item.card, result.cards[0].card]) {
    assert.equal(printed.summary, prefix);
    assert.equal(printed.subtitle, prefix);
    assert.equal(printed.inscription?.heading, card.archive.zunTitle);
    assert.equal(printed.inscription?.ability, card.archive.ability);
    assert.equal(printed.inscription?.excerpt, prefix);
    assert.equal(printed.inscription?.owners, undefined);
  }
  const code = result.cards[0]!.instanceCode;
  const gift = await ctx.submit('/api/gifts/pack', {
    cookie,
    json: { intent: 'submit', cardId: card.id, instanceCode: code },
  });
  const recipient = await ctx.createPlayer('Viewer');
  const claimed = await ctx.submit('/api/gifts/redeem', {
    cookie: recipient.cookie,
    json: { code: gift.read('packGift').code },
  });
  assert.equal(claimed.status, 200);
  assert.equal(claimed.read('redeemGift').instanceCode, code);
  assert.deepEqual(claimed.read('redeemGift').card?.appearance, appearance);
  assert.deepEqual(claimed.read('redeemGift').card?.inscription, item.card.inscription);

  card.appearance = { finish: 'silver' };
  await importSeedBundle(seed);
  const detail = await ctx.apiJson(`/api/collection/${card.id}/detail`, { cookie: recipient.cookie });
  assert.deepEqual(detail.read('cardDetail').card.appearance, card.appearance);
  assert.equal(detail.read('cardDetail').card.summary, card.summary);
  assert.equal(detail.read('cardDetail').card.subtitle, card.subtitle);
  assert.deepEqual(detail.read('cardDetail').card.inscription, item.card.inscription);
  assert.equal(detail.read('cardDetail').card.archive.profileBio, card.archive.profileBio);
  assert.equal(detail.read('cardDetail').instances[0]?.code, code);
  assert.ok('archive' in detail.read('cardDetail').card);
  const receipt = await ctx.apiJson(`/api/receipts/open-pack/${requestId}`, {
    cookie,
    headers: { 'X-Expected-User': userUin },
  });
  assert.deepEqual(receipt.read('openReceipt'), { status: 'committed', result });

  await t.test('spell credits follow owner order and retain the same aliases when a quotation is missing', async () => {
    const spell = seed.cards.find(({ kind, coOwnerUins }) => kind === 'spell' && coOwnerUins?.length)!;
    const partner = spell.coOwnerUins![0]!;
    spell.archive = {
      spellPrefix: '合符',
      ownerAliases: [
        { uin: partner, name: 'Then' },
        { uin: spell.memberUin, name: 'Now', avatarPath: seed.members[1]!.avatarPath! },
      ],
    };
    await importSeedBundle(seed);
    await ctx.mintCopies(userUin, spell.id, 1);
    const cards = (await ctx.apiJson('/api/collection', { cookie })).read('collection').cards;
    const printed = cards.find((entry) => entry.card.id === spell.id)!.card;
    const full = (await ctx.apiJson(`/api/collection/${spell.id}/detail`, { cookie })).read('cardDetail').card;
    assert.deepEqual(printed.inscription, { heading: '合符', owners: ['Now', 'Then'] });
    assert.deepEqual(printed.inscription, full.inscription);
    assert.equal(printed.avatarUrl, full.archive.owners[0]!.avatarUrl);
    assert.ok(!('archive' in printed));
  });
});
