import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AchievementRule } from '@hifuu/shared';
import { buildSyntheticSeedBundle, createIsolatedTestContext, writeSyntheticMedia } from './helpers/harness.js';

test('progress covers all rule types as only roster and then only pull goals remain', async (t) => {
  const seed = buildSyntheticSeedBundle();
  const rules: AchievementRule[] = [
    { type: 'unique_cards_gte', count: 2 },
    { type: 'non_member_cards_gte', count: 1 },
    { type: 'kind_cards_gte', kind: 'spell', count: 1 },
    { type: 'unique_members_gte', count: 2 },
    { type: 'collect_bots', count: 1 },
    { type: 'pulls_gte', count: 1 },
  ];
  const reward = seed.achievements[0]!;
  seed.achievements = rules.map((rule) => ({ ...reward, id: rule.type, rule }));
  const isBot = (uin: string) => seed.members.some((m) => m.uin === uin && m.isBot);
  const humans = seed.cards.filter((c) => c.isMemberCard && !isBot(c.memberUin));
  const person = humans[0]!;
  const bot = seed.cards.find((c) => c.isMemberCard && isBot(c.memberUin))!;
  const spell = seed.cards.find((c) => c.kind === 'spell' && !c.coOwnerUins?.length)!;
  spell.memberUin = bot.memberUin;
  const ctx = await createIsolatedTestContext({
    catalog: { seed, writeMedia: (dir) => writeSyntheticMedia(dir, seed) },
  });
  t.after(ctx.cleanup);
  const { userUin, cookie } = await ctx.createPlayer('钟楼');
  const { trackAchievementsTx, getAchievementsProgressForUser } = await import('../src/services/achievements.js');
  const grant = ctx.sqlite.transaction((owner = userUin) => trackAchievementsTx(owner, 1234)().map(({ id }) => id));
  const counts = (owner = userUin) =>
    Object.fromEntries(getAchievementsProgressForUser(owner).map((a) => [a.id, a.progress]));
  await ctx.mintCopies(userUin, person.id, 2);
  await ctx.mintCopies(userUin, spell.id, 3);
  assert.deepEqual(counts(), {
    unique_cards_gte: 2,
    non_member_cards_gte: 1,
    kind_cards_gte: 1,
    unique_members_gte: 1,
    collect_bots: 0,
    pulls_gte: 0,
  });
  assert.deepEqual(grant(), ['kind_cards_gte', 'non_member_cards_gte', 'unique_cards_gte']);
  assert.equal(counts().unique_members_gte, 1);
  await ctx.mintCopies(userUin, bot.id, 2);
  assert.equal(counts().collect_bots, 1);
  assert.deepEqual(grant(), ['collect_bots', 'unique_members_gte']);
  assert.equal(counts().pulls_gte, 0);
  const draw = await ctx.submit('/api/gacha/open', { cookie, json: { packId: 'base', intent: 'submit' } });
  assert.equal(draw.status, 200);
  assert.ok(getAchievementsProgressForUser(userUin).every((row) => row.unlocked && row.progress === row.target));
  assert.deepEqual(grant(), []);

  // After the ordinary roster goal, a bot's spell still cannot count
  // as its character. Pull progress is independent of both queries.
  const other = (await ctx.createPlayer('月台')).userUin;
  for (const card of [person, humans[1]!, spell]) await ctx.mintCopies(other, card.id, 1);
  assert.deepEqual(grant(other), ['kind_cards_gte', 'non_member_cards_gte', 'unique_cards_gte', 'unique_members_gte']);
  assert.equal(counts(other).collect_bots, 0);

  // The role changes without changing a public entry or moving a card.
  // A dry run must leave both projections and existing awards intact.
  const { importSeedBundle } = await import('../src/db/import-bundle.js');
  const index = async () => {
    const response = await ctx.app.request('/api/collection/index', { headers: { cookie } });
    assert.equal(response.status, 200);
    return response.text();
  };
  const initial = await index();
  const reclassified = {
    ...seed,
    members: seed.members.map((member) => (member.uin === person.memberUin ? { ...member, isBot: true } : member)),
  };
  await importSeedBundle(reclassified, { check: true });
  assert.equal(counts(other).collect_bots, 0);
  await importSeedBundle(reclassified);
  assert.equal(await index(), initial);
  assert.equal(counts(other).collect_bots, 1);
  await importSeedBundle(seed);
  assert.equal(counts(other).collect_bots, 0);
  assert.equal(counts().collect_bots, 1);
  await ctx.mintCopies(other, bot.id, 2);
  assert.equal(counts(other).collect_bots, 1);
  assert.deepEqual(grant(other), ['collect_bots']);
  assert.equal(counts(other).pulls_gte, 0);
});
