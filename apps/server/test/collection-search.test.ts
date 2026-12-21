import assert from 'node:assert/strict';
import { test } from 'node:test';
import { archiveSearchQuery, MAX_COLLECTION_SEARCH_LENGTH, sanitizeDisplayText } from '@hifuu/shared';
import { createIsolatedTestContext } from './helpers/harness.js';

test('search uses published hints, folded text and only the current player’s archive and available codes', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const seed = structuredClone(ctx.seed);
  const card = seed.cards[0]!;
  const hidden = seed.cards[1]!;
  const trap = seed.cards[2]!;
  seed.members[1]!.displayName = '合作者别称';
  card.tags.push('008', 'Ｆａｉｒｙ   Ring');
  const names = [
    '＃００８',
    'HF-NAME 雪',
    '№2',
    '「疾\u200b風」',
    '聽 "夜" 雨',
    `${'菖'.repeat(157)}E\u0301toile`,
    `👨${'\u200d👨'.repeat(100)}`,
  ];
  const labels = ['青\u200b空', '＂霧＂', `${'３'.repeat(159)}rd`, `${'星'.repeat(156)} E\u0301toile`];
  card.archive.nickHistory = names;
  card.tags.push(...labels);
  trap.tags.push('霧');
  trap.archive.nickHistory = ['聽 渡 "夜" 雨'];
  card.coOwnerUins = [hidden.memberUin];
  card.archive.dialogue = [{ sender: 'Étoile', text: '请发给我 紫月.PNG' }];
  hidden.unlockHint = '第９８７６天';
  hidden.name = '不可见标题';
  trap.tags.push('fairy');
  trap.summary = 'ring';
  await importSeedBundle(seed);
  const { cookie, userUin } = await ctx.createPlayer('检索测试');
  const copy = 'HF-HF789A';
  ctx.sqlite.transaction(() => {
    ctx.sqlite
      .prepare('INSERT INTO card_instances(code,card_id,owner_uin,created_at) VALUES(?,?,?,1)')
      .run(copy, card.id, userUin);
    ctx.sqlite
      .prepare('INSERT INTO user_cards(user_uin,card_id,first_obtained_at) VALUES(?,?,1)')
      .run(userUin, card.id);
  })();
  await ctx.mintCopies(userUin, trap.id, 1);
  const find = async (query: string) => {
    const result = await ctx.apiJson('/api/collection/search', { cookie, method: 'POST', json: { query } });
    assert.equal(result.status, 200, query);
    return result.read('collectionSearch').matches;
  };
  const cards = async (q: string) => (await find(q)).map((hit) => hit.serial);
  assert.deepEqual(await cards('不可见标题'), []);
  assert.deepEqual(await cards(card.unlockHint!), []);
  assert.deepEqual(await cards('#旧影'), [trap.serial]);
  assert.deepEqual(await cards('群员 合作者别称'), [card.serial]);
  assert.deepEqual(await cards('#群员 #旧影'), []);
  assert.deepEqual(await cards('管理组'), []);
  assert.deepEqual(
    (await cards('#01')).toSorted((a, b) => a - b),
    [1, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19],
  );
  assert.deepEqual(await cards('9876'), [hidden.serial]);
  assert.deepEqual(await cards('第9876天'), [hidden.serial]);
  assert.deepEqual(await cards('＃００２'), [hidden.serial]);
  assert.deepEqual(await cards('№2'), [hidden.serial]);
  assert.deepEqual(await cards('No.2'), [hidden.serial]);
  assert.deepEqual(await cards('E\u0301toile   紫月.png'), [card.serial]);
  assert.deepEqual(await cards('合作者别称'), [card.serial]);
  assert.deepEqual(await cards('#紫月'), []);
  assert.deepEqual(await cards(archiveSearchQuery('Fairy Ring', 'tag')), [card.serial]);
  assert.deepEqual(await cards(archiveSearchQuery('008', 'tag')), [card.serial]);
  assert.deepEqual(await cards('#008'), [seed.cards[7]!.serial]);
  for (const empty of ['  ', '""', '#"  "', '"   "']) assert.deepEqual(await cards(empty), []);
  for (const query of [copy.toLowerCase(), copy.replace('-', ''), copy.slice(3), `${copy.slice(0, 5)} #001`]) {
    assert.deepEqual(await find(query), [{ serial: card.serial, matchedInstanceCode: copy }]);
  }
  assert.equal((await ctx.apiJson('/api/collection/search?q=obsolete', { cookie })).status, 404);
  for (const json of [
    { q: 'x' },
    { query: 5 },
    { query: 'y'.repeat(MAX_COLLECTION_SEARCH_LENGTH + 1) },
    { query: '\ud83d' },
    { query: 'valid', extra: true },
  ]) {
    assert.equal((await ctx.apiJson('/api/collection/search', { cookie, method: 'POST', json })).status, 400);
  }
  for (const kind of ['tag', 'text'] as const) {
    const query = archiveSearchQuery(`a ${'🍎'.repeat(210)}`, kind);
    assert.ok(query.length <= MAX_COLLECTION_SEARCH_LENGTH && query.isWellFormed());
    for (const label of kind === 'tag' ? labels : names) {
      const linked = archiveSearchQuery(sanitizeDisplayText(label), kind);
      assert.deepEqual(await cards(linked), [card.serial], linked);
    }
  }
  assert.deepEqual(await cards('疾風'), [card.serial]);
  assert.deepEqual(await cards('青空'), [card.serial]);
  assert.deepEqual(await cards('#00 #001'), [card.serial]);
  assert.deepEqual(await cards('#001 #002'), []);
  assert.deepEqual(await cards(`#${'9'.repeat(140)}`), []);
  assert.deepEqual(await cards('HF-***'), []);
  const second = 'HF-HF789B';
  ctx.sqlite
    .prepare('INSERT INTO card_instances(code,card_id,owner_uin,created_at) VALUES(?,?,?,2)')
    .run(second, card.id, userUin);
  for (const query of ['HF-789 #001', 'HF-89A HF-89B', 'HF-789 疾風']) {
    assert.deepEqual(await find(query), [{ serial: card.serial, matchedInstanceCode: copy }]);
  }
  assert.deepEqual(await find('HF-89B HF-89A'), [{ serial: card.serial, matchedInstanceCode: second }]);
  const receiver = await ctx.createPlayer('检索接收人');
  const theirs = async () =>
    (
      await ctx.apiJson('/api/collection/search', {
        method: 'POST',
        cookie: receiver.cookie,
        json: { query: copy },
      })
    ).read('collectionSearch').matches;
  assert.deepEqual(await theirs(), []);
  const gift = await ctx.submit('/api/gifts/pack', {
    cookie,
    json: { intent: 'submit', cardId: card.id, instanceCode: copy },
  });
  assert.equal(gift.status, 201);
  const { code } = gift.read('packGift');
  assert.deepEqual(await find(copy), []);
  assert.deepEqual(await find('HF-89A HF-89B'), []);
  assert.deepEqual(await find('HF-789 #001'), [{ serial: card.serial, matchedInstanceCode: second }]);
  assert.deepEqual(await theirs(), []);
  assert.equal((await ctx.submit('/api/gifts/redeem', { cookie: receiver.cookie, json: { code } })).status, 200);
  assert.deepEqual(await find(copy), []);
  assert.deepEqual(await theirs(), [{ serial: card.serial, matchedInstanceCode: copy }]);
  const [duplicate] = await ctx.mintCopies(userUin, card.id, 1);
  assert.ok(duplicate);
  const { salvageCopiesTx } = await import('../src/services/card-inventory.js');
  ctx.sqlite.transaction(() => salvageCopiesTx(userUin, [duplicate], Math.floor(Date.now() / 1000)))();
  assert.deepEqual(await find(duplicate), []);

  const author = seed.members.find((member) => member.uin === trap.memberUin)!;
  author.role = 'owner';
  hidden.unlockHint = '入夜后起风';
  await importSeedBundle(seed, { check: true });
  assert.deepEqual(await cards('#群主'), []);
  await importSeedBundle(seed);
  assert.deepEqual(await cards('#旧影'), []);
  assert.deepEqual(await cards('#群主'), [trap.serial]);
  assert.deepEqual(await cards('入夜后'), [hidden.serial]);
  assert.deepEqual(await cards('第9876天'), []);
});
