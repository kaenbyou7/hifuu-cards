import { snapshotRows } from './helpers/snapshot.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import {
  ACTIVE_CARD_SYSTEM,
  BASE_REGEN_CAP,
  BASE_REGEN_INTERVAL_SEC,
  CHEST_MILESTONES,
  LEVEL_SHARDS,
  LEVEL_CELLS,
  MAX_PACKS_PER_OPEN,
  getRaritySpec,
  getRarityTier,
} from '@hifuu/shared';
import { and, eq } from 'drizzle-orm';
import { createIsolatedTestContext } from './helpers/harness.js';

const { softThreshold, hardThreshold, softTier, hardTier } = ACTIVE_CARD_SYSTEM.pity;

const pullSummary = (card: { card: { id: string }; isNew: boolean; quantityAfter: number }) => [
  card.card.id,
  card.isNew,
  card.quantityAfter,
];

describe('Gacha Economy: Timed Base Regen, Anti-Exploit Wish & Dual Pity', () => {
  let ctx: Awaited<ReturnType<typeof createIsolatedTestContext>>;

  before(async () => {
    ctx = await createIsolatedTestContext();
  });

  after(() => ctx?.cleanup());

  it('grants 17 starter packs, exhausts finite base packs at 0, and rejects unknown pack odds with 404', async () => {
    const { cookie: mainCookie, userUin: mainPlayer } = await ctx.createPlayer('初始库存');
    const me = (await ctx.apiJson('/api/auth/me', { cookie: mainCookie })).read('player').user;
    assert.equal(me.packs.base, 12);
    assert.equal(me.packs.normal_scenes, 3);
    assert.equal(me.packs.special_bond, 1);
    assert.equal(me.packs.special_keyword, 1);

    assert.equal((await ctx.apiJson('/api/gacha/odds', { cookie: mainCookie })).status, 400);
    const badOdds = await ctx.apiJson('/api/gacha/odds?packId=nonexistent_pack', { cookie: mainCookie });
    assert.equal(badOdds.status, 404);
    assert.equal(badOdds.error.code, 'PACK_NOT_FOUND');

    const goldOdds = await ctx.apiJson('/api/gacha/odds?packId=gold_legend', { cookie: mainCookie });
    assert.equal(goldOdds.status, 200);
    assert.equal(goldOdds.read('odds').pitySoftThreshold, softThreshold);
    assert.equal(goldOdds.read('odds').pityHardThreshold, hardThreshold);
    assert.equal(goldOdds.read('odds').pitySoftRarity, getRaritySpec(softTier).code);
    assert.equal(goldOdds.read('odds').pityHardRarity, getRaritySpec(hardTier).code);

    // Consume all 12 starter base packs
    for (let i = 0; i < 12; i++) {
      const request = {
        method: 'POST',
        cookie: mainCookie,
        json: { intent: 'submit', packId: 'base', requestId: randomUUID(), expectedUserUin: mainPlayer },
      };
      const pull = await ctx.submit('/api/gacha/open', request);
      assert.equal(pull.status, 200);
      assert.equal(pull.read('openPack').cards.length, 5);
      if (i === 0) {
        const retry = await ctx.submit('/api/gacha/open', request);
        assert.equal(retry.status, 200);
        assert.deepEqual(retry.body, pull.body);
        const switchedAccount = await ctx.submit('/api/gacha/open', {
          ...request,
          json: { ...request.json, expectedUserUin: 'other-player' },
        });
        assert.equal(switchedAccount.status, 409);
        assert.equal(switchedAccount.error.code, 'ACCOUNT_CHANGED');
      }
    }

    // 13th open must fail with 409 INSUFFICIENT_PACKS
    const exhausted = await ctx.submit('/api/gacha/open', {
      cookie: mainCookie,
      json: { intent: 'submit', packId: 'base' },
    });
    assert.equal(exhausted.status, 409);
    assert.equal(exhausted.error.code, 'INSUFFICIENT_PACKS');
  });

  it('preserves elapsed time across midnight, caps after two weeks and never grants a login bonus', async (t) => {
    const { cookie: mainCookie, userUin: mainPlayer } = await ctx.createPlayer('跨天恢复');
    let clock = Date.now();
    t.mock.method(Date, 'now', () => clock);
    const sync = async () =>
      (await ctx.apiJson('/api/auth/session', { method: 'POST', cookie: mainCookie })).read('player').user;
    const anchor = Math.floor(clock / 1000);
    ctx.db.update(ctx.schema.users).set({ baseRegenAt: anchor }).where(eq(ctx.schema.users.uin, mainPlayer)).run();
    ctx.sqlite.prepare("UPDATE user_packs SET quantity=0 WHERE user_uin=? AND pack_id='base'").run(mainPlayer);
    clock += (2 * BASE_REGEN_INTERVAL_SEC + 300) * 1000;
    const summary = (await ctx.apiJson('/api/auth/me', { cookie: mainCookie })).read('player').user;
    assert.equal(summary.packs.base ?? 0, 0);
    const early = await sync();
    assert.equal(early.packs.base, 2);
    assert.equal(early.basePackNextRegenInSec, BASE_REGEN_INTERVAL_SEC - 300);
    clock = (anchor + 86400) * 1000;
    assert.equal((await sync()).packs.base, 16);
    clock += 13 * 86400_000;
    const full = await sync();
    assert.equal(full.packs.base, BASE_REGEN_CAP);
    assert.equal(full.basePackNextRegenInSec, null);
    clock += 86400_000;
    assert.deepEqual((await sync()).packs, full.packs);
    assert.equal('dailySupplyNotice' in full, false);
  });

  it('does not rewrite a full clock on re-entry and starts the next interval exactly when spending below the cap', async (t) => {
    const { cookie, userUin } = await ctx.createPlayer('暂停计时');
    const anchor = Math.floor(Date.now() / 1000);
    let seconds = anchor + 2 * 86400;
    t.mock.method(Date, 'now', () => seconds * 1000);
    ctx.sqlite.prepare('UPDATE users SET base_regen_at=? WHERE uin=?').run(anchor, userUin);
    ctx.sqlite
      .prepare("UPDATE user_packs SET quantity=? WHERE user_uin=? AND pack_id='base'")
      .run(BASE_REGEN_CAP + 1, userUin);
    const sync = async () => (await ctx.apiJson('/api/auth/session', { method: 'POST', cookie })).read('player').user;
    const changes = () => ctx.sqlite.prepare('SELECT total_changes()').pluck().get();
    const initialWrites = changes();
    assert.equal((await sync()).basePackNextRegenInSec, null);
    seconds += 86400;
    assert.equal((await sync()).packs.base, BASE_REGEN_CAP + 1);
    assert.equal(changes(), initialWrites);
    const spend = async () =>
      (await ctx.submit('/api/gacha/open', { cookie, json: { packId: 'base', intent: 'submit' } })).read('openPack')
        .user;
    const full = await spend();
    assert.equal(full.packs.base, BASE_REGEN_CAP);
    assert.equal(full.basePackNextRegenInSec, null);
    seconds += 86400;
    const started = await spend();
    assert.equal(started.packs.base, BASE_REGEN_CAP - 1);
    assert.equal(started.basePackNextRegenInSec, BASE_REGEN_INTERVAL_SEC);
    seconds += BASE_REGEN_INTERVAL_SEC - 1;
    assert.equal((await sync()).basePackNextRegenInSec, 1);
    seconds++;
    assert.equal((await sync()).packs.base, BASE_REGEN_CAP);
  });

  it('credits shards alongside achievements and issues milestone chests only, oldest first', async (t) => {
    const player = await ctx.createPlayer('里程碑');
    const { users } = ctx.schema;
    ctx.db.update(users).set({ level: 19, xpCells: 0 }).where(eq(users.uin, player.userUin)).run();
    t.mock.method(Math, 'random', () => 0.999999);
    const result = await ctx.submit('/api/gacha/open', {
      cookie: player.cookie,
      json: { intent: 'submit', packId: 'base', count: 3 },
    });
    const { user, levelShardsGained, chestsGained, levelsGained, unlockedAchievements } = result.read('openPack');
    assert.equal(levelsGained, 9);
    assert.equal(chestsGained, 2);
    assert.equal(user.chests, 2);
    assert.equal(levelShardsGained, 7 * LEVEL_SHARDS);
    assert.equal(
      user.shards,
      levelShardsGained +
        unlockedAchievements.reduce((sum: number, a: { rewardShards: number }) => sum + a.rewardShards, 0),
    );
    const claim = (mode: string) => ctx.submit('/api/gacha/chest/open', { cookie: player.cookie, json: { mode } });
    assert.equal((await claim('one')).read('openChest').rewards[0]!.pack.shelf, 'purple');
    assert.equal((await claim('all')).read('openChest').rewards[0]!.pack.shelf, 'gold');
    assert.equal((await claim('one')).error.code, 'NO_CHESTS_AVAILABLE');
  });

  it('keeps roll order in the inventory transaction, pull log and receipt', async (test) => {
    const { cookie, userUin } = await ctx.createPlayer('合成抽取顺序');
    // First roll picks the top tier. All subsequent rolls pick the lowest.
    let first = true;
    test.mock.method(Math, 'random', () => {
      if (!first) return 0;
      first = false;
      return 0.999999;
    });
    const request = { cookie, json: { intent: 'submit', packId: 'base', requestId: randomUUID() } };
    const opened = await ctx.submit('/api/gacha/open', request);
    assert.equal(opened.status, 200);
    const expected = ['L', 'E', 'E', 'E', 'E'];
    assert.deepEqual(
      opened.read('openPack').cards.map(({ card }: { card: { rarity: string } }) => card.rarity),
      expected,
    );
    const replay = await ctx.submit('/api/gacha/open', request);
    assert.deepEqual(replay.body, opened.body);
    const log = ctx.sqlite.prepare('SELECT rarity FROM pull_logs WHERE user_uin = ? ORDER BY id').pluck().all(userUin);
    assert.deepEqual(log, expected);
  });

  it('matches a maximum batch against individual packs, safely replays it and rejects stale quantities', async (test) => {
    const loginPlayer = (nickname: string) =>
      ctx.apiJson('/api/auth/login', { method: 'POST', json: { allowCreate: true, nickname, pin: '1234' } });
    const [batch, singles] = await Promise.all([loginPlayer('合成批量抽卡'), loginPlayer('合成逐包抽卡')]);
    assert.equal(batch.status, 200);
    assert.equal(singles.status, 200);
    const batchUser = batch.read('login').user.uin;
    const { userPacks } = ctx.schema;
    const cardsPerPack = ctx.seed.packs.find((pack) => pack.id === 'base')!.cardsPerPack;
    const totalCards = MAX_PACKS_PER_OPEN * cardsPerPack;
    for (const login of [batch, singles]) {
      const uin = login.read('login').user.uin;
      ctx.db
        .update(userPacks)
        .set({ quantity: MAX_PACKS_PER_OPEN + 9 })
        .where(and(eq(userPacks.userUin, uin), eq(userPacks.packId, 'base')))
        .run();
      ctx.db
        .update(ctx.schema.users)
        .set({ pitySoft: softThreshold - 1, pityHard: hardThreshold - 2, xpCells: LEVEL_CELLS - 1 })
        .where(eq(ctx.schema.users.uin, uin))
        .run();
    }
    const now = Date.now();
    test.mock.method(Date, 'now', () => now);
    // First force both floors. The remaining rolls exercise varied tiers,
    // repeat copies, level changes and achievement boundaries.
    let next = 0;
    // Discovery protection can consume extra rolls. Use the same infinite
    // stream for both runs and compare where they stop.
    test.mock.method(Math, 'random', () => {
      const i = next++;
      return i < cardsPerPack * 12 ? 0 : ((i * 73) % 101) / 101;
    });

    const requestId = randomUUID();
    const open = (cookie: string, count?: number, id = randomUUID()) =>
      ctx.submit('/api/gacha/open', {
        cookie,
        json: { intent: 'submit', packId: 'base', count, requestId: id },
      });
    const [result, replay] = await Promise.all([
      open(batch.cookie, MAX_PACKS_PER_OPEN, requestId),
      open(batch.cookie, MAX_PACKS_PER_OPEN, requestId),
    ]);
    assert.equal(result.status, 200);
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.body, result.body);
    const opened = result.read('openPack');
    const batchRolls = next;
    assert.equal(opened.packsOpened, MAX_PACKS_PER_OPEN);
    assert.equal(opened.cards.length, totalCards);
    assert.equal(new Set(opened.cards.map((card: { instanceCode: string }) => card.instanceCode)).size, totalCards);
    assert.equal(opened.cards[cardsPerPack - 1]?.card.rarity, 'H');
    assert.equal(opened.cards[cardsPerPack * 2 - 1]?.card.rarity, 'L');
    assert.equal(opened.user.packs.base, 9);
    assert.equal(opened.user.packs.normal_scenes, 3);

    const individualPulls = [];
    const rewards = [];
    let levelsGained = 0;
    let lastUser = singles.read('login').user;
    next = 0;
    for (let index = 0; index < MAX_PACKS_PER_OPEN; index++) {
      const single = await open(singles.cookie);
      assert.equal(single.status, 200);
      individualPulls.push(...single.read('openPack').cards.map(pullSummary));
      rewards.push(...single.read('openPack').unlockedAchievements);
      levelsGained += single.read('openPack').levelsGained;
      lastUser = single.read('openPack').user;
    }
    assert.equal(next, batchRolls);
    assert.deepEqual(opened.cards.map(pullSummary), individualPulls);
    assert.deepEqual(opened.unlockedAchievements, rewards);
    assert.deepEqual(opened.user.packs, lastUser.packs);
    assert.equal(opened.levelsGained, levelsGained);
    for (const key of ['level', 'xpCells', 'chests', 'pitySoft', 'pityHard', 'shards'] as const) {
      assert.equal(opened.user[key], lastUser[key], key);
    }

    const mismatch = await open(batch.cookie, 2, requestId);
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.error.code, 'REQUEST_ID_CONFLICT');
    const stale = await open(batch.cookie, 10);
    assert.equal(stale.status, 409);
    assert.equal(stale.error.code, 'INSUFFICIENT_PACKS');
    const oversized = await open(batch.cookie, MAX_PACKS_PER_OPEN + 1);
    assert.equal(oversized.status, 400);
    const batchLogs = ctx.db.select().from(ctx.schema.pullLogs).where(eq(ctx.schema.pullLogs.userUin, batchUser)).all();
    assert.equal(batchLogs.length, totalCards);
    assert.equal((await ctx.apiJson('/api/auth/me', { cookie: batch.cookie })).read('player').user.packs.base, 9);
  });

  it('rolls back inventory, progression, rewards and receipt if the second pack fails', async () => {
    const { sqlite } = ctx;
    const { userUin } = await ctx.createPlayer('Abort');
    const { openPackForUser } = await import('../src/services/gacha-service.js');
    const snapshot = () => snapshotRows(sqlite);
    const initialState = snapshot();
    sqlite.exec(`CREATE TEMP TRIGGER stop_batch BEFORE INSERT ON pull_logs
      WHEN (SELECT count(*) FROM pull_logs WHERE user_uin=NEW.user_uin) = 5
      BEGIN SELECT RAISE(ABORT, 'SECOND_PACK'); END`);
    try {
      assert.throws(
        () =>
          openPackForUser(
            userUin,
            'base',
            undefined,
            { intent: 'submit', requestId: randomUUID(), expectedUserUin: userUin },
            2,
          ),
        /SECOND_PACK/,
      );
      assert.deepEqual(snapshot(), initialState);
    } finally {
      sqlite.exec('DROP TRIGGER stop_batch');
    }
  });

  it('only selects a keyword match inside the rolled or guaranteed tier', async (t) => {
    const { cookie: mainCookie, userUin: mainPlayer } = await ctx.createPlayer('限定卡池');
    // Force the bottom of the distribution before and during hard pity.
    t.mock.method(Math, 'random', () => 0);
    ctx.db
      .update(ctx.schema.userPacks)
      .set({ quantity: 3 })
      .where(and(eq(ctx.schema.userPacks.userUin, mainPlayer), eq(ctx.schema.userPacks.packId, 'special_keyword')))
      .run();

    // SQL wildcard characters and a keyword matching only L cannot upgrade the roll.
    for (const keyword of ['%_\\_%', '星海孤本']) {
      const res = await ctx.submit('/api/gacha/open', {
        cookie: mainCookie,
        json: { intent: 'submit', packId: 'special_keyword', keyword },
      });
      assert.equal(res.status, 200);
      assert.deepEqual(
        res.read('openPack').cards.map((c) => c.card.rarity),
        ['E', 'E', 'E'],
      );
    }

    ctx.db
      .update(ctx.schema.users)
      .set({ pitySoft: 0, pityHard: hardThreshold - 1 })
      .where(eq(ctx.schema.users.uin, mainPlayer))
      .run();

    const snipeRes = await ctx.submit('/api/gacha/open', {
      cookie: mainCookie,
      json: { intent: 'submit', packId: 'special_keyword', keyword: '星海孤本' },
    });
    assert.equal(snipeRes.status, 200);
    const { cards } = snipeRes.read('openPack');
    assert.deepEqual(
      cards.map((c) => c.card.rarity),
      ['E', 'E', 'L'],
    );
    assert.equal(cards[2]?.card.id, 'member_m_aaaaaaaa0002');
    assert.equal(snipeRes.read('openPack').user.pityHard, 0);
    assert.equal(snipeRes.read('openPack').user.pitySoft, 0);
  });

  it('enforces independent soft pity and both milestone chest rewards', async () => {
    const { cookie: mainCookie, userUin: mainPlayer } = await ctx.createPlayer('保底计数');
    // 1. Only soft pity is due. The pack must contain a qualifying card and reset the counter.
    ctx.db
      .update(ctx.schema.users)
      .set({ pitySoft: softThreshold - 1, pityHard: 5 })
      .where(eq(ctx.schema.users.uin, mainPlayer))
      .run();

    const softPityPull = await ctx.submit('/api/gacha/open', {
      cookie: mainCookie,
      json: { intent: 'submit', packId: 'base' },
    });
    assert.equal(softPityPull.status, 200);
    assert.equal(
      softPityPull.read('openPack').cards.some((c) => getRarityTier(c.card.rarity) >= softTier),
      true,
    );
    assert.equal(softPityPull.read('openPack').user.pitySoft, 0);

    // 2. Purple milestone chest -> guaranteed Purple Epic pack
    ctx.db
      .update(ctx.schema.users)
      .set({ level: CHEST_MILESTONES.purple, chests: 1 })
      .where(eq(ctx.schema.users.uin, mainPlayer))
      .run();
    const invalidMode = await ctx.submit('/api/gacha/chest/open', { cookie: mainCookie, json: { mode: 'invalid' } });
    assert.equal(invalidMode.status, 400);
    const purpleChest = await ctx.submit('/api/gacha/chest/open', {
      cookie: mainCookie,
      json: { mode: 'one' },
    });
    assert.equal(purpleChest.status, 200);
    assert.equal(purpleChest.read('openChest').rewards[0]!.pack.shelf, 'purple');

    // 3. Gold milestone chest -> guaranteed Gold Legend pack
    ctx.db
      .update(ctx.schema.users)
      .set({ level: CHEST_MILESTONES.gold, chests: 1 })
      .where(eq(ctx.schema.users.uin, mainPlayer))
      .run();
    const goldChest = await ctx.submit('/api/gacha/chest/open', {
      cookie: mainCookie,
      json: { mode: 'one' },
    });
    assert.equal(goldChest.status, 200);
    assert.equal(goldChest.read('openChest').rewards[0]!.pack.id, 'gold_legend');
  });
});
