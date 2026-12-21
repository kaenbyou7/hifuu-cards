import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { type AchievementProgressDTO, type SeedBundle, SeedBundleSchema } from '@hifuu/shared';
import { buildSyntheticSeedBundle, writeSyntheticMedia } from './helpers/harness.js';

const seed = buildSyntheticSeedBundle();
const first = seed.achievements[0]!;
const bond = seed.bonds[0]!;
const keyword = { keyword: 'Test', cardId: seed.cards[0]!.id };
const withRule = (rule: unknown) => ({ achievements: [{ ...first, rule }] });
const invalid: [string, object][] = [
  ['members.0.displayName', { members: [{ ...seed.members[0], displayName: '\u200b\u3164' }] }],
  ['members.0.displayName', { members: [{ ...seed.members[0], displayName: 'name\0tail' }] }],
  ['members.0.uin', { members: [{ ...seed.members[0], uin: 'toString' }] }],
  ['cards.0.name', { cards: [{ ...seed.cards[0], name: '\ud800' }] }],
  ['cards.0.tags.0', { cards: [{ ...seed.cards[0], tags: ['  '] }] }],
  [
    'cards.0.archive.dialogue.0.text',
    { cards: [{ ...seed.cards[0], archive: { dialogue: [{ sender: '月', text: '\u2800' }] } }] },
  ],
  ['packs.0.name', { packs: [{ ...seed.packs[0], name: '\ufeff\u2060' }] }],
  ['packs.0.id', { packs: [{ ...seed.packs[0], id: 'hasOwnProperty' }] }],
  ['schemaVersion', { schemaVersion: '1.0' }],
  ['schemaVersion', { schemaVersion: '2.0' }],
  ['schemaVersion', { schemaVersion: '3.0' }],
  ['packs', { packs: seed.packs.map((p) => ({ ...p, starterQuantity: 0 })) }],
  ['packs.0.starterQuantity', { packs: [{ ...seed.packs[0], starterQuantity: 2 ** 31 }] }],
  ['achievements.0.rewardPackCount', { achievements: [{ ...first, rewardPackCount: 2 ** 31 }] }],
  ['achievements.0.rewardShards', { achievements: [{ ...first, rewardShards: Number.MAX_SAFE_INTEGER }] }],
  ['packs.0.weights', { packs: [{ ...seed.packs[0], weights: [1, 1, 1, 1] }] }],
  ['packs.0.weights', { packs: [{ ...seed.packs[0], weights: { Z: 1 } }] }],
  ['packs.0.filter', { packs: [{ ...seed.packs[0], filter: { rarities: ['H'] } }] }],
  ['packs.0.filter.excludeBots', { packs: [{ ...seed.packs[0], filter: { onlyBots: true, excludeBots: true } }] }],
  ['achievements.0.rewardPackId', { achievements: [{ ...first, rewardPackId: undefined }] }],
  ['packs.0', { packs: [{ ...seed.packs[0], accentToken: 'primary' }] }],
  ['packs.0.appearance.wrap', { packs: [{ ...seed.packs[0], appearance: { wrap: 'unsupported' } }] }],
  ['members.0.uin', { members: [{ ...seed.members[0], uin: '123456789' }] }],
  ['cards.0.coOwnerUins.0', { cards: [{ ...seed.cards[0], coOwnerUins: [seed.cards[0]?.memberUin] }] }],
  [
    'cards.0.archive.ownerAliases.0.uin',
    { cards: [{ ...seed.cards[0], archive: { ownerAliases: [{ uin: seed.cards[1]?.memberUin, name: '错位' }] } }] },
  ],
  [
    'cards.0.archive.ownerAliases.1.uin',
    {
      cards: [
        {
          ...seed.cards[0],
          archive: {
            ownerAliases: [
              { uin: seed.cards[0]?.memberUin, name: '甲' },
              { uin: seed.cards[0]?.memberUin, name: '乙' },
            ],
          },
        },
      ],
    },
  ],
  ['cards.0.eventId', { cards: [{ ...seed.cards[0], eventId: '  ' }] }],
  ['cards.0.unlockHint', { cards: [{ ...seed.cards[0], unlockHint: 'x'.repeat(101) }] }],
  ['cards.0.archive.relatedCardIds.0', { cards: [{ ...seed.cards[0], archive: { relatedCardIds: ['unknown'] } }] }],
  [
    'cards.0.archive.relatedCardIds.0',
    { cards: [{ ...seed.cards[0], archive: { relatedCardIds: [seed.cards[0]!.id] } }] },
  ],
  [
    'cards.0.archive.relatedCardIds.1',
    {
      cards: [{ ...seed.cards[0], archive: { relatedCardIds: [seed.cards[1]!.id, seed.cards[1]!.id] } }, seed.cards[1]],
    },
  ],
  ['cards.0.appearance', { cards: [{ ...seed.cards[0], appearance: { shader: 'not-allowed' } }] }],
  ['cards.0.appearance.focus.1', { cards: [{ ...seed.cards[0], appearance: { focus: [0, 1.1] } }] }],
  ['cards.0.appearance.finish', { cards: [{ ...seed.cards[0], appearance: { finish: 'exotic' } }] }],
  [
    'cards.1.appearance.panorama',
    {
      cards: seed.cards
        .slice(0, 2)
        .map((card) => ({ ...card, appearance: { panorama: { id: 'test', half: 'left' } } })),
    },
  ],
  ['systemId', { systemId: undefined }],
  ['systemId', { systemId: 'other' }],
  ['cards.0', { cards: [{ ...seed.cards[0], layer: 'member' }] }],
  ['achievements.0.icon', { achievements: [{ ...first, icon: 'missing_icon' }] }],
  ['achievements.0.rule.type', withRule({ type: 'scene_cards_gte', count: 1 })],
  ['members.1.uin', { members: [seed.members[0], seed.members[0]] }],
  ['cards.1.id', { cards: [seed.cards[0], { ...seed.cards[0], serial: 2 }] }],
  ['cards.1.serial', { cards: [seed.cards[0], { ...seed.cards[0], id: 'other' }] }],
  ['packs.1.id', { packs: [seed.packs[1], seed.packs[1]] }],
  ['packs.1.isFreeBase', { packs: [seed.packs[0], { ...seed.packs[1], isFreeBase: true }] }],
  ['achievements.1.id', { achievements: [first, first] }],
  ['cards.0.memberUin', { members: seed.members.slice(1) }],
  ['cards.0.coOwnerUins.0', { cards: [{ ...seed.cards[0], coOwnerUins: ['orphan'] }] }],
  ['bonds.0.uinA', { bonds: [{ ...bond, uinA: 'orphan' }] }],
  ['bonds.0.uinB', { bonds: [{ ...bond, uinB: bond.uinA }] }],
  ['bonds.1.uinB', { bonds: [bond, { ...bond, uinA: bond.uinB, uinB: bond.uinA }] }],
  ['keywords.0.cardId', { keywords: [{ ...keyword, cardId: 'orphan' }] }],
  ['keywords.1.keyword', { keywords: [keyword, { ...keyword, keyword: 'test' }] }],
  ['keywords.1.keyword', { keywords: [keyword, { ...keyword, keyword: ' ＴＥＳＴ ' }] }],
  ['keywords.0.keyword', { keywords: [{ ...keyword, keyword: '    ' }] }],
  ['bonds.0', { bonds: [{ ...bond, replyCount: 5 }] }],
  ['achievements.0.rewardPackId', { packs: [seed.packs[0]] }],
  ['achievements.0.rule.type', withRule({ type: 'unknown', count: 1 })],
  ['achievements.0.rule.kind', withRule({ type: 'kind_cards_gte', count: 1, kind: 'absent' })],
  ['achievements.0.rule.kind', withRule({ type: 'kind_cards_gte', count: 1 })],
  ...[0, -1, 1.5, undefined, '10', null].map((count): [string, object] => [
    'achievements.0.rule.count',
    withRule({ type: 'pulls_gte', count }),
  ]),
];

test('invalid snapshots identify offending fields and cannot change empty or live databases', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hifuu-import-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_PATH = join(dir, 'gacha.sqlite');
  process.env.AVATARS_DIR = join(dir, 'avatars');
  process.env.MEMES_DIR = join(dir, 'memes');
  process.env.GROUP_PASSCODE = '';
  const { sqlite } = await import('../src/db/client.js');
  const { createApp } = await import('../src/app.js');
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  writeSyntheticMedia(dir, seed);
  const app = await createApp();
  const checkRejected = async (status: number) => {
    const changes = sqlite.prepare('SELECT total_changes()').pluck();
    const before = changes.get();
    for (const [path, patch] of invalid) {
      const input = { ...seed, ...patch };
      const result = SeedBundleSchema.safeParse(input);
      assert.ok(
        result.error?.issues.some((issue) => issue.path.join('.') === path),
        path,
      );
      await assert.rejects(() => importSeedBundle(input));
    }
    assert.equal(changes.get(), before);
    const ready = await app.request('/api/ready');
    assert.equal(ready.status, status);
    assert.equal(ready.headers.get('cache-control'), 'no-store');
    assert.equal('release' in (await ready.json()), false);
  };
  try {
    await checkRejected(503);
    assert.equal((await app.request('/api/auth/login', { method: 'POST' })).status, 503);
    assert.equal(sqlite.prepare('SELECT count(*) FROM users').pluck().get(), 0);
    const rules: SeedBundle['achievements'][number]['rule'][] = [
      { type: 'pulls_gte', count: 5 },
      { type: 'collect_bots', count: 1 },
      { type: 'non_member_cards_gte', count: 2 },
      { type: 'unique_cards_gte', count: 3 },
      { type: 'unique_members_gte', count: 1 },
      { type: 'kind_cards_gte', kind: 'spell', count: 4 },
    ];
    const bundle = { ...seed, achievements: rules.map((rule) => ({ ...first, rule, id: rule.type })) };
    const summary = await importSeedBundle(bundle);
    const count = (table: string) => sqlite.prepare(`SELECT count(*) FROM ${table}`).pluck().get();
    assert.deepEqual(summary, {
      fingerprint: summary.fingerprint,
      basePackId: 'base',
      media: 6,
      members: count('members'),
      cards: count('card_templates'),
      packs: count('pack_definitions'),
      achievements: count('achievements'),
      bonds: count('member_bonds'),
      keywords: count('keyword_index'),
    });
    const login = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nickname: 'fixture', allowCreate: true, pin: '2468' }),
    });
    const headers = { cookie: login.headers.getSetCookie()[0]!.split(';')[0]!, 'content-type': 'application/json' };
    const expectedUserUin = (await login.json()).data.user.uin;
    const open = () =>
      app.request('/api/gacha/open', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          intent: 'submit',
          packId: 'base',
          requestId: crypto.randomUUID(),
          expectedUserUin,
        }),
      });
    const stock = sqlite.prepare('SELECT pack_id, quantity FROM user_packs ORDER BY pack_id');
    const before = stock.all();
    for (const edit of [
      "UPDATE achievements SET rule_json = '{}'",
      "UPDATE achievements SET icon = 'missing_icon'",
      'UPDATE pack_definitions SET active = 0 WHERE id IN (SELECT reward_pack_id FROM achievements)',
    ]) {
      sqlite.exec(edit);
      assert.equal((await app.request('/api/ready')).status, 503);
      assert.equal((await open()).status, 503);
      assert.deepEqual(stock.all(), before);
      assert.equal(count('user_achievements'), 0);
      assert.equal(count('pull_logs'), 0);
      await importSeedBundle(bundle);
    }
    assert.throws(() => sqlite.exec("UPDATE achievements SET reward_pack_id = 'missing'"), /FOREIGN KEY/);
    assert.throws(() => sqlite.exec('UPDATE achievements SET reward_pack_count = 0'), /CHECK/);
    assert.throws(() => sqlite.exec('UPDATE achievements SET reward_shards = -1'), /CHECK/);
    const opened = await open();
    assert.equal(opened.status, 200);
    await checkRejected(200);
    const market = await app.request('/api/market', { headers });
    const progress: AchievementProgressDTO[] = (await market.json()).data.achievements;
    assert.equal(progress.length, rules.length);
    for (const row of progress) {
      assert.ok(Number.isInteger(row.progress) && row.progress >= 0 && row.progress <= row.target);
      assert.equal(row.target, rules.find((rule) => rule.type === row.id)!.count);
    }
    assert.equal(progress.find((row) => row.id === 'pulls_gte')!.progress, 5);
    const unlocked = sqlite.prepare(
      'SELECT id, serial FROM card_templates JOIN user_cards ON card_id = id ORDER BY id',
    );
    const locked = unlocked.all();
    assert.ok(locked.length > 0);
    await importSeedBundle({ ...bundle, cards: bundle.cards.map((card) => ({ ...card, serial: card.serial + 100 })) });
    assert.deepEqual(unlocked.all(), locked);
    sqlite.exec(`UPDATE achievements SET rule_json = '{"type":"pulls_gte","count":"bad"}'`);
    assert.equal((await app.request('/api/ready')).status, 503);
    await importSeedBundle(seed);
    assert.equal((await app.request('/api/ready')).status, 200);
    const history: AchievementProgressDTO[] = (await (await app.request('/api/market', { headers })).json()).data
      .achievements;
    assert.ok(history.some((row) => row.id === 'pulls_gte' && row.unlocked && row.progress === 1 && row.target === 1));
  } finally {
    await app.dispose();
    sqlite.close();
  }
});
