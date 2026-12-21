import { assembleCollection, responses, BASE_REGEN_INTERVAL_SEC } from '@hifuu/shared';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, it } from 'node:test';
import { SEED_VERSION, SeedBundleSchema, TOUHOU_SYSTEM_ID } from '@hifuu/shared';

const touhouBundle = {
  schemaVersion: SEED_VERSION,
  systemId: TOUHOU_SYSTEM_ID,
  generatedAt: '2026-12-11T00:00:00+08:00',
  groupCode: 'fixture',
  members: [{ uin: 'fixture-member', displayName: 'Fixture member' }],
  packs: [
    {
      id: 'base',
      name: 'Fixture Touhou Pack',
      shelf: 'base' as const,
      cardsPerPack: 5,
      weights: { E: 0, N: 0, H: 10, L: 0 },
      starterQuantity: 12,
      filter: { kinds: ['character'], tags: ['fixture-tag'] },
      isFreeBase: true,
    },
  ],
  cards: [
    {
      id: 'fixture-touhou-card',
      serial: 1,
      kind: 'character',
      memberUin: 'fixture-member',
      name: 'Fixture Touhou Member',
      subtitle: '观测者',
      summary: '用于校验东方四阶体系导入与校验的合成卡片。',
      rarity: 'H',
      score: 160,
      tags: ['fixture-tag'],
      archive: {
        zunTitle: '幻想乡边界的合成观测者',
        ability: '拥有稳定通过兼容性测试程度的能力',
        featuredCommentaryStyle: 'hifuu' as const,
        commentaries: {
          hifuu: '莲子：这条合成记录看起来很整齐呢。',
          akyuu: '求闻史纪测试条目。',
          omikuji: '大吉 · 诸事顺利。',
          omikujiFortune: '大吉',
          zun: '测试全绿时喝一杯啤酒最舒服了。',
        },
        easterEgg: {
          referenceWork: '《东方永夜抄》',
          note: '用于校验东方彩蛋字段结构。',
        },
      },
    },
  ],
};

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hifuu-catalog-'));
let client: typeof import('../src/db/client.js');

before(async () => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_PATH = path.join(tmpDir, 'catalog.sqlite');
  process.env.AVATARS_DIR = path.join(tmpDir, 'avatars');
  process.env.MEMES_DIR = path.join(tmpDir, 'memes');
  client = await import('../src/db/client.js');
});

after(() => {
  client?.sqlite.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

it('binds one card system per catalog and stores only stable rarity codes', async () => {
  const { sqlite } = client;
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const { findCatalogIssue } = await import('../src/db/pack-catalog.js');
  const { loadPrintsByIds } = await import('../src/services/catalog-service.js');

  assert.equal((await importSeedBundle(touhouBundle)).cards, 1);
  assert.equal(findCatalogIssue(), null);
  const importedSerial = loadPrintsByIds(['fixture-touhou-card']).get('fixture-touhou-card')?.serial;
  assert.equal(importedSerial, 1);
  await importSeedBundle(touhouBundle);
  assert.equal(loadPrintsByIds(['fixture-touhou-card']).get('fixture-touhou-card')?.serial, importedSerial);
  const { weights_json, filter_json } = sqlite
    .prepare('SELECT weights_json, filter_json FROM pack_definitions WHERE id = ?')
    .get('base') as {
    weights_json: string;
    filter_json: string;
  };
  assert.deepEqual(JSON.parse(weights_json), { E: 0, N: 0, H: 10, L: 0 });
  assert.deepEqual(JSON.parse(filter_json), { kinds: ['character'], tags: ['fixture-tag'] });

  for (const table of ['card_templates', 'pull_logs']) {
    assert.equal(sqlite.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = 'tier'").get(table), undefined);
  }
  assert.equal(sqlite.prepare('SELECT system_id FROM catalog').pluck().get(), TOUHOU_SYSTEM_ID);
  for (const table of ['card_templates', 'pack_definitions']) {
    assert.equal(sqlite.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name='system_id'").get(table), undefined);
  }
  const card = loadPrintsByIds(['fixture-touhou-card']).get('fixture-touhou-card');
  assert.equal(card?.rarity, 'H');
  assert.ok(card && !('tier' in card) && !('systemId' in card));
});

it('validates the active Touhou system, pack bounds, and Touhou archives before import', async () => {
  const valid = SeedBundleSchema.parse(touhouBundle);
  assert.equal(SeedBundleSchema.safeParse({ ...valid, systemId: 'other' }).success, false);
  assert.equal(
    SeedBundleSchema.safeParse({
      ...valid,
      cards: [{ ...valid.cards[0], archive: { dialogue: { length: 1 } } }],
    }).success,
    false,
  );
  assert.equal(
    SeedBundleSchema.safeParse({
      ...valid,
      cards: [
        { ...valid.cards[0], archive: { featuredCommentaryStyle: 'akyuu', commentaries: { hifuu: '另一则评注' } } },
      ],
    }).success,
    false,
  );
  assert.equal(
    SeedBundleSchema.safeParse({
      ...valid,
      packs: [{ ...valid.packs[0], filter: { minTier: 99 } }],
    }).success,
    false,
  );
});

it('grants and replenishes a custom base pack and keeps same-system retired packs and gifts usable', async (t) => {
  const { sqlite } = client;
  const { createApp } = await import('../src/app.js');
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const base = { ...touhouBundle.packs[0]!, id: 'fixture-custom-base' };
  const retiredPack = {
    ...base,
    id: 'fixture-retired-pack',
    starterQuantity: 3,
    shelf: 'normal',
    cardsPerPack: 1,
    isFreeBase: false,
    filter: { tags: ['retiring'] },
  };
  const archivedCard = {
    ...touhouBundle.cards[0]!,
    id: 'fixture-retired-card',
    serial: 2,
    name: 'Archived fixture',
    tags: ['retiring'],
  };
  await importSeedBundle({ ...touhouBundle, packs: [base, retiredPack], cards: [...touhouBundle.cards, archivedCard] });
  const app = await createApp();
  t.after(app.dispose);
  const accounts = new Map<string, string>();
  const post = (route: string, data: object, cookie = '') =>
    app.request(route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify(
        cookie ? { ...data, expectedUserUin: accounts.get(cookie), requestId: crypto.randomUUID() } : data,
      ),
    });
  const login = async (nickname: string) => {
    const res = await post('/api/auth/login', { nickname, pin: '2601', allowCreate: true });
    assert.equal(res.status, 200);
    const { data } = await res.json();
    const cookie = res.headers.getSetCookie()[0]!.split(';')[0]!;
    accounts.set(cookie, data.user.uin);
    return { user: data.user, cookie };
  };
  const sender = await login('Fixture archive sender');
  const recipient = await login('Fixture archive holder');
  assert.equal(sender.user.basePackId, base.id);
  assert.equal(sender.user.packs[base.id], 12);
  assert.equal(sender.user.packs[retiredPack.id], 3);
  sqlite.prepare('UPDATE user_packs SET quantity=1 WHERE user_uin = ?').run(recipient.user.uin);
  const restarted = await createApp();
  t.after(restarted.dispose);
  const recovered = await restarted.request('/api/auth/me', { headers: { cookie: recipient.cookie } });
  assert.equal((await recovered.json()).data.user.packs[base.id], 1);
  sqlite
    .prepare('UPDATE users SET base_regen_at = ? WHERE uin = ?')
    .run(Math.floor(Date.now() / 1000) - BASE_REGEN_INTERVAL_SEC - 1, sender.user.uin);
  const replenished = await post('/api/auth/session', {}, sender.cookie);
  assert.equal((await replenished.json()).data.user.packs[base.id], 13);
  const baseOdds = await app.request(`/api/gacha/odds?packId=${base.id}`, { headers: { cookie: sender.cookie } });
  assert.equal((await baseOdds.json()).data.packId, base.id);

  const pulled = await post('/api/gacha/open', { intent: 'submit', packId: retiredPack.id, count: 2 }, sender.cookie);
  assert.equal(pulled.status, 200);
  const printed = (await pulled.json()).data.cards[0].instanceCode;
  const packed = await post(
    '/api/gifts/pack',
    { intent: 'submit', cardId: archivedCard.id, instanceCode: printed },
    sender.cookie,
  );
  assert.equal(packed.status, 201);
  const { code, instanceCode } = (await packed.json()).data;
  await importSeedBundle({ ...touhouBundle, packs: [base] });
  assert.equal((await app.request('/api/ready')).status, 200);

  const odds = await app.request(`/api/gacha/odds?packId=${retiredPack.id}`, { headers: { cookie: sender.cookie } });
  assert.equal(odds.status, 200);
  const archivedPull = await post('/api/gacha/open', { intent: 'submit', packId: retiredPack.id }, sender.cookie);
  assert.equal(archivedPull.status, 200);
  assert.equal((await archivedPull.json()).data.cards[0].card.id, archivedCard.id);

  const recipientRequest = (route: string) => app.request(route, { headers: { cookie: recipient.cookie } });
  const listing = async () =>
    assembleCollection(
      responses.collectionIndex.parse((await (await recipientRequest('/api/collection/index')).json()).data),
      responses.collection.parse((await (await recipientRequest('/api/collection')).json()).data),
    )!;
  assert.ok(!(await listing()).cards.some((item) => item.owned && item.card.id === archivedCard.id));
  const received = await post('/api/gifts/redeem', { code }, recipient.cookie);
  assert.equal(received.status, 200);
  const { cards } = await listing();
  const archived = cards.find((item) => item.owned && item.card.id === archivedCard.id);
  assert.ok(archived);
  assert.equal(archived.archived, true);
  assert.equal(archived.quantity, 1);
  assert.equal(cards.filter((item: { archived?: boolean }) => !item.archived).length, 1);
  const search = await app.request('/api/collection/search', {
    method: 'POST',
    headers: { cookie: recipient.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ query: instanceCode }),
  });
  assert.deepEqual((await search.json()).data.matches, [
    { serial: archived.card.serial, matchedInstanceCode: instanceCode },
  ]);
  const detail = await recipientRequest(`/api/collection/${archivedCard.id}/detail`);
  assert.equal(detail.status, 200);
  assert.equal((await detail.json()).data.instances[0].code, instanceCode);
});
