import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import {
  ACTIVE_CARD_SYSTEM,
  CRAFT_RULE_BY_SHELF,
  MARKET_SLOT_PICK_LIMIT,
  WEEKLY_RESTOCK,
  BASE_REGEN_CAP,
  BASE_REGEN_INTERVAL_SEC,
  getMarketSlotInfo,
  type MarketStateDTO,
} from '@hifuu/shared';
import { and, eq } from 'drizzle-orm';
import { createIsolatedTestContext } from './helpers/harness.js';

const order = () => ({ slotId: getMarketSlotInfo().slotId, basePackId: 'base' });
const refill = () => ({ ...order(), expectedCostShards: WEEKLY_RESTOCK.costShards });
const craftOrder = (packId: string, shelf: keyof typeof CRAFT_RULE_BY_SHELF) => ({
  ...order(),
  packId,
  expectedCostShards: CRAFT_RULE_BY_SHELF[shelf].costShards,
});

describe('Market 4-Pick-2 Rotation, Duplicate Salvage, Daily Craft Limits & Achievements', () => {
  let ctx: Awaited<ReturnType<typeof createIsolatedTestContext>>;

  before(async () => {
    ctx = await createIsolatedTestContext();
  });

  after(() => ctx?.cleanup());

  const market = async (cookie: string): Promise<MarketStateDTO> =>
    (await ctx.apiJson('/api/market', { cookie })).read('market');
  const shelf = async (cookie: string) => (await market(cookie)).base!;

  it('gives everyone the same daily selection, exchanges one for one, and never duplicates a pick', async () => {
    const { cookie: mainCookie } = await ctx.createPlayer('今日挑选');
    const other = await ctx.createPlayer('同一货架');
    const mkt = await market(mainCookie);
    assert.equal(mkt.items.length, 4);
    assert.deepEqual(mkt.items, (await market(other.cookie)).items);
    assert.equal(mkt.remainingPicks, MARKET_SLOT_PICK_LIMIT);
    assert.ok(mkt.items.every(({ pack }) => !pack.isFreeBase && !['purple', 'gold'].includes(pack.shelf)));
    const [first, second, third] = mkt.items.map(({ pack }) => pack.id) as [string, string, string];
    const exchange = (...packIds: string[]) =>
      ctx.submit('/api/market/exchange', { cookie: mainCookie, json: { ...order(), packIds } });
    assert.equal((await exchange(first, first)).status, 400);
    assert.equal((await exchange(first, 'base')).error.code, 'PACK_NOT_ON_SHELF');
    assert.equal((await market(mainCookie)).slotPickedCount, 0);
    const single = await exchange(first);
    assert.equal(single.status, 200);
    assert.equal(single.read('exchangePacks').user.packs.base, mkt.base!.quantity - 1);
    assert.equal((await exchange(first)).error.code, 'ALREADY_CLAIMED_IN_SLOT');
    assert.equal((await exchange(second, third)).error.code, 'SLOT_PICK_LIMIT_REACHED');
    assert.equal((await exchange(second)).status, 200);
    assert.equal((await exchange(third)).error.code, 'SLOT_PICK_LIMIT_REACHED');
    assert.equal((await market(mainCookie)).base!.quantity, mkt.base!.quantity - 2);
    assert.equal((await market(other.cookie)).remainingPicks, 2);
    for (const old of ['claim', 'claim-all']) {
      assert.equal((await ctx.submit(`/api/market/${old}`, { cookie: mainCookie })).status, 404);
    }
  });

  it('rejects stale slots and unfunded batches, then spends newly regenerated stock atomically', async (t) => {
    const { sqlite } = ctx;
    const { cookie, userUin } = await ctx.createPlayer('换包边界');
    let now = getMarketSlotInfo().endsAt - 1;
    t.mock.method(Date, 'now', () => now);
    const initial = await market(cookie);
    assert.equal(initial.secondsRemaining, 1);
    now++;
    const next = await market(cookie);
    assert.equal(next.slotId, initial.slotId + 1);
    const packIds = next.items.slice(0, 2).map(({ pack }) => pack.id);
    const exchange = (slotId: number) =>
      ctx.submit('/api/market/exchange', { cookie, json: { ...order(), packIds, slotId } });
    sqlite.prepare("UPDATE user_packs SET quantity=1 WHERE user_uin=? AND pack_id='base'").run(userUin);
    sqlite.prepare('UPDATE users SET base_regen_at=? WHERE uin=?').run(now / 1000, userUin);
    assert.equal((await exchange(initial.slotId)).error.code, 'MARKET_SLOT_CHANGED');
    assert.equal((await exchange(next.slotId)).error.code, 'INSUFFICIENT_PACKS');
    assert.equal((await market(cookie)).remainingPicks, 2);
    now += BASE_REGEN_INTERVAL_SEC * 1000;
    assert.equal((await market(cookie)).base!.quantity, 2);
    assert.equal((await ctx.apiJson('/api/auth/me', { cookie })).read('player').user.packs.base, 1);
    sqlite.exec('SAVEPOINT shelf');
    try {
      sqlite.exec('DROP TABLE craft_claims; DROP TABLE user_achievements');
      const result = await exchange(next.slotId);
      assert.equal(result.status, 200);
      assert.equal(result.read('exchangePacks').baseSpent, 2);
      assert.equal(result.read('exchangePacks').user.packs.base, undefined);
      assert.deepEqual(
        result.read('exchangePacks').received.map(({ pack }: { pack: { id: string } }) => pack.id),
        packIds,
      );
    } finally {
      sqlite.exec('ROLLBACK TO shelf; RELEASE shelf');
    }
  });

  it('only the weekly offer adds packs, limits concurrent purchases and resets on Monday in Beijing', async (t) => {
    let now = Date.parse('2026-12-20T15:59:59Z');
    t.mock.method(Date, 'now', () => now);
    const { cookie, userUin } = await ctx.createPlayer('周一零点');
    const { sqlite } = ctx;
    sqlite.prepare("UPDATE user_packs SET quantity=0 WHERE user_uin=? AND pack_id='base'").run(userUin);
    const buy = (requestId = randomUUID()) =>
      ctx.submit('/api/market/restock', { cookie, json: { ...refill(), requestId } });
    assert.equal((await buy()).error.code, 'INSUFFICIENT_SHARDS');
    sqlite.prepare('UPDATE users SET shards=1000 WHERE uin=?').run(userUin);
    const craft = () => ctx.submit('/api/market/craft', { cookie, json: craftOrder('normal_meme', 'normal') });
    assert.equal((await craft()).error.code, 'INSUFFICIENT_PACKS');
    assert.equal((await market(cookie)).shards, 1000);
    const stale = await ctx.submit('/api/market/restock', { cookie, json: { ...refill(), expectedCostShards: 1 } });
    assert.equal(stale.error.code, 'MARKET_SLOT_CHANGED');
    assert.equal((await market(cookie)).weekly.remaining, WEEKLY_RESTOCK.limit);
    const id = randomUUID();
    const first = await buy(id);
    assert.equal(first.status, 200);
    assert.deepEqual((await buy(id)).body, first.body);
    assert.equal((await craft()).status, 200);
    assert.equal((await market(cookie)).base!.quantity, 0);
    const attempts = await Promise.all(Array.from({ length: 6 }, () => buy()));
    assert.equal(attempts.filter(({ status }) => status === 200).length, 5);
    assert.equal(attempts.find(({ status }) => status === 409)?.error.code, 'WEEKLY_RESTOCK_LIMIT_REACHED');
    const end = await market(cookie);
    assert.equal(end.weekly.remaining, 0);
    assert.equal(end.base!.quantity, 5);
    assert.equal(end.shards, 1000 - 6 * WEEKLY_RESTOCK.costShards - CRAFT_RULE_BY_SHELF.normal.costShards);
    now += 1000;
    assert.equal((await market(cookie)).weekly.remaining, 6);
    assert.equal((await buy()).status, 200);
    now += 86400_000;
    assert.equal((await market(cookie)).weekly.remaining, 5);
  });

  it('supports a full week of active play without turning exchanges or shards into unlimited packs', async (t) => {
    let now = Date.parse('2026-12-13T15:00:00Z'); // Sunday 23:00 in Shanghai
    t.mock.method(Date, 'now', () => now);
    const player = await ctx.createPlayer('一周试玩');
    const cookie = player.cookie;
    ctx.sqlite.prepare('UPDATE user_packs SET quantity=0 WHERE user_uin=?').run(player.userUin);
    ctx.sqlite.prepare('UPDATE users SET shards=10000 WHERE uin=?').run(player.userUin);
    const open = (packId: string, count: number) =>
      ctx.submit('/api/gacha/open', {
        cookie,
        json: { intent: 'submit', packId, count },
      });
    let opened = 0;
    for (let day = 0; day < 7; day++) {
      now += 86_400_000;
      const stock = await market(cookie);
      assert.equal(stock.base!.quantity, 16);
      const packIds = stock.items.slice(0, 2).map(({ pack }) => pack.id);
      const trade = await ctx.submit('/api/market/exchange', { cookie, json: { ...order(), packIds } });
      assert.equal(trade.status, 200);
      assert.equal(trade.read('exchangePacks').user.packs.base, 14);
      for (const packId of packIds) {
        const theme = await open(packId, 1);
        assert.equal(theme.status, 200);
        opened += theme.read('openPack').packsOpened;
      }
      const regular = await open('base', 14);
      assert.equal(regular.status, 200);
      opened += regular.read('openPack').packsOpened;
      const extra = await ctx.submit('/api/market/restock', { cookie, json: refill() });
      if (day < 6) {
        assert.equal(extra.status, 200);
        opened += (await open('base', 1)).read('openPack').packsOpened;
      } else {
        assert.equal(extra.error.code, 'WEEKLY_RESTOCK_LIMIT_REACHED');
      }
      assert.equal((await open('base', 1)).error.code, 'INSUFFICIENT_PACKS');
    }
    assert.equal(opened, 118);
  });

  it('unlocks multi-pack + shard achievements once and never double-grants on subsequent pulls', async () => {
    const { cookie: mainCookie } = await ctx.createPlayer('成就检查');
    const beforeMe = (await ctx.apiJson('/api/auth/me', { cookie: mainCookie })).read('player').user;
    const prevMemePacks = beforeMe.packs.normal_meme ?? 0;

    // First pull triggers ach_first_pull: normal_meme x3 + 30 shards
    const p1 = await ctx.submit('/api/gacha/open', {
      cookie: mainCookie,
      json: { intent: 'submit', packId: 'base' },
    });
    assert.equal(p1.status, 200);
    const firstAch = p1.read('openPack').unlockedAchievements.find((a) => a.id === 'ach_first_pull');
    assert.ok(firstAch, 'Expected ach_first_pull on first pull');
    assert.equal(firstAch.rewardPackCount, 3);
    assert.equal(firstAch.rewardShards, 30);
    assert.equal(p1.read('openPack').user.packs.normal_meme, prevMemePacks + 3);
    assert.ok(p1.read('openPack').user.shards >= 30);

    // Second pull must NOT re-trigger ach_first_pull
    const p2 = await ctx.submit('/api/gacha/open', {
      cookie: mainCookie,
      json: { intent: 'submit', packId: 'base' },
    });
    assert.equal(p2.status, 200);
    assert.equal(
      p2.read('openPack').unlockedAchievements.some((a) => a.id === 'ach_first_pull'),
      false,
    );
  });

  it('salvages duplicates while preserving single copies, earliest HF code, favorites, and unselected Hard/Lunatic tiers', async () => {
    // Deterministically seed 3 copies of an Easy card, 3 copies of a favorited Normal card, and 2 copies of a Lunatic card
    const easyCardId = 'member_m_aaaaaaaa0005'; // E (tier 0, 1 shard each)
    const normalCardId = 'spell_quote_2009'; // N (tier 1, 4 shards each) - we will mark favorite!
    const lunaticCardId = 'member_m_aaaaaaaa0002'; // L (tier 3, 100 shards each)

    const login = await ctx.apiJson('/api/auth/login', {
      method: 'POST',
      json: { allowCreate: true, nickname: '分解测试玩家', pin: '8888' },
    });
    assert.equal(login.status, 200);
    const cookie = login.cookie;
    const userUin = login.read('login').user.uin;

    const [earliestEasyCode, ...retired] = await ctx.mintCopies(userUin, easyCardId, 3);
    await ctx.mintCopies(userUin, normalCardId, 3);
    await ctx.mintCopies(userUin, lunaticCardId, 2);
    ctx.db
      .update(ctx.schema.userCards)
      .set({ isFavorite: true })
      .where(and(eq(ctx.schema.userCards.userUin, userUin), eq(ctx.schema.userCards.cardId, normalCardId)))
      .run();

    const malformed = await ctx.submit('/api/market/salvage', {
      cookie,
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    assert.equal(malformed.status, 400);

    const { salvagePreview } = await market(cookie);
    const easy = ctx.seed.cards.find(({ id }) => id === easyCardId)!;
    assert.deepEqual(salvagePreview.find(({ rarity }) => rarity === 'E')?.cards, [
      { serial: easy.serial, name: easy.name, keptCode: earliestEasyCode, duplicateCount: 2 },
    ]);
    assert.deepEqual(salvagePreview.find(({ rarity }) => rarity === 'N')?.cards, []);

    // Salvaging the UI's default selection ['E', 'N'] must:
    // - Burn 2 extra copies of easyCardId (+2 shards) and KEEP earliestEasyCode!
    // - Skip normalCardId completely because isFavorite === true!
    // - Skip lunaticCardId completely because 'L' is not in ['E', 'N']!
    const salv1 = await ctx.submit('/api/market/salvage', {
      cookie,
      json: await ctx.salvageInput(cookie, ['E', 'N']),
    });
    assert.equal(salv1.status, 200);
    assert.equal(salv1.read('salvageDuplicates').salvagedCards, 2);
    assert.equal(salv1.read('salvageDuplicates').shardsGained, 2);
    assert.equal(salv1.read('salvageDuplicates').user.shards, 2);

    const remainingEasy = ctx.db
      .select()
      .from(ctx.schema.availableCardInstances)
      .where(
        and(
          eq(ctx.schema.availableCardInstances.ownerUin, userUin),
          eq(ctx.schema.availableCardInstances.cardId, easyCardId),
        ),
      )
      .all();
    assert.equal(remainingEasy.length, 1);
    assert.equal(remainingEasy[0]?.code, earliestEasyCode);
    const retiredAt = ctx.sqlite.prepare('SELECT salvaged_at FROM card_instances WHERE code=?').pluck();
    for (const code of retired) {
      assert.equal(typeof retiredAt.get(code), 'number');
      const results = await ctx.apiJson('/api/collection/search', { cookie, method: 'POST', json: { query: code } });
      assert.deepEqual(results.read('collectionSearch').matches, []);
      for (const query of [
        'UPDATE card_instances SET salvaged_at = NULL WHERE code=?',
        'UPDATE card_instances SET created_at = 0 WHERE code=?',
        'DELETE FROM card_instances WHERE code=?',
        'INSERT OR REPLACE INTO card_instances SELECT code,card_id,owner_uin,obtained_via,NULL,created_at FROM card_instances WHERE code=?',
      ]) {
        assert.throws(() => ctx.sqlite.prepare(query).run(code), /INVALID_PRINT_CHANGE/);
      }
    }

    const remainingFavNormal = ctx.db
      .select()
      .from(ctx.schema.ownedCards)
      .where(and(eq(ctx.schema.ownedCards.userUin, userUin), eq(ctx.schema.ownedCards.cardId, normalCardId)))
      .get();
    assert.equal(remainingFavNormal?.quantity, 3);

    // Re-running ['E', 'N'] now has 0 eligible duplicates -> 409 NO_DUPLICATES_TO_SALVAGE
    const salvEmpty = await ctx.submit('/api/market/salvage', {
      cookie,
      json: await ctx.salvageInput(cookie, ['E', 'N']),
    });
    assert.equal(salvEmpty.status, 409);
    assert.equal(salvEmpty.error.code, 'NO_DUPLICATES_TO_SALVAGE');

    // Explicitly opting into ['L'] salvages the 1 extra Lunatic duplicate for +100 shards (leaving 1 copy)
    const salvLunatic = await ctx.submit('/api/market/salvage', {
      cookie,
      json: await ctx.salvageInput(cookie, ['L']),
    });
    assert.equal(salvLunatic.status, 200);
    assert.equal(salvLunatic.read('salvageDuplicates').salvagedCards, 1);
    assert.equal(salvLunatic.read('salvageDuplicates').shardsGained, 100);
    assert.equal(salvLunatic.read('salvageDuplicates').user.shards, 102);
  });

  it('binds salvage to the selected copies, unit proceeds and account, then replays before rechecking stock', async () => {
    const a = await ctx.createPlayer('确认测试甲');
    const b = await ctx.createPlayer('确认测试乙');
    const cardId = ctx.seed.cards.find((card) => card.rarity === 'E')?.id;
    const other = ctx.seed.cards.find((card) => card.rarity === 'N')?.id;
    const tier = ACTIVE_CARD_SYSTEM.rarities.find((item) => item.code === 'E');
    assert.ok(cardId && other && tier);
    const codes = await ctx.mintCopies(a.userUin, cardId, 3);
    // Transfer the newer copy so its timestamp cannot tie the one we expect to keep.
    const [, otherCopy] = await ctx.mintCopies(b.userUin, cardId, 2);
    const available = () =>
      ctx.sqlite
        .prepare('SELECT code FROM available_card_instances WHERE owner_uin=? AND card_id=? ORDER BY code')
        .pluck()
        .all(a.userUin, cardId);
    const preview = () => ctx.salvageInput(a.cookie, ['E']);
    const submit = (json: object) =>
      ctx.submit('/api/market/salvage', {
        cookie: a.cookie,
        json: { requestId: randomUUID(), expectedUserUin: a.userUin, ...json },
      });
    const conflict = async (input: object) => {
      const initial = available();
      const response = await submit(input);
      assert.equal(response.status, 409);
      assert.equal(response.error.code, 'SALVAGE_PREVIEW_CHANGED');
      assert.ok(response.error.salvagePreview?.length);
      assert.deepEqual(available(), initial);
      assert.equal(ctx.sqlite.prepare('SELECT shards FROM users WHERE uin=?').pluck().get(a.userUin), 0);
    };

    const original = await preview();
    assert.equal((await submit({ rarities: ['E'] })).error.code, 'INVALID_INPUT');
    assert.equal((await submit({ ...original, expectedUserUin: b.userUin })).error.code, 'ACCOUNT_CHANGED');
    assert.equal((await submit({ ...original, previewDigests: {} })).status, 400);
    await conflict(await ctx.salvageInput(b.cookie, ['E']));
    const pack = (cookie: string, instanceCode: string) =>
      ctx.submit('/api/gifts/pack', {
        cookie,
        json: { intent: 'submit', cardId, instanceCode },
      });
    assert.ok(codes[2] && otherCopy);
    const sealed = await pack(a.cookie, codes[2]);
    assert.equal(sealed.status, 201);
    await conflict(original);
    const fewer = await preview();
    const incoming = await pack(b.cookie, otherCopy);
    const received = await ctx.submit('/api/gifts/redeem', {
      cookie: a.cookie,
      json: { code: incoming.read('packGift').code },
    });
    assert.equal(received.status, 200);
    assert.equal(available().length, 3);
    await conflict(fewer);
    await conflict(original); // Same count, different instance.
    const replacement = await preview();
    const favorite = (value: boolean) =>
      ctx.apiJson(`/api/collection/${cardId}/favorite`, {
        method: 'PATCH',
        cookie: a.cookie,
        json: { favorite: value, expectedUserUin: a.userUin },
      });
    assert.equal((await favorite(true)).status, 200);
    await conflict(replacement);
    const starred = await preview();
    assert.equal((await favorite(false)).status, 200);
    await conflict(starred);
    const unit = tier.salvageShards;
    try {
      Object.assign(tier, { salvageShards: unit + 1 });
      await conflict(replacement);
    } finally {
      Object.assign(tier, { salvageShards: unit });
    }
    await ctx.mintCopies(a.userUin, other, 2); // Outside the selected tier.
    const request = { ...replacement, requestId: randomUUID() };
    const [success, replay] = await Promise.all([submit(request), submit(request)]);
    assert.equal(success.status, 200);
    assert.deepEqual(replay.body, success.body);
    assert.equal(success.read('salvageDuplicates').shardsGained, 2 * unit);
    assert.deepEqual(available(), [codes[0]]);
    assert.equal((await submit({ ...original, requestId: request.requestId })).error.code, 'REQUEST_ID_CONFLICT');
    const second = await submit(replacement);
    assert.equal(second.status, 409);
    assert.equal(second.error.code, 'SALVAGE_PREVIEW_CHANGED');
    assert.equal(ctx.sqlite.prepare('SELECT shards FROM users WHERE uin=?').pluck().get(a.userUin), 2 * unit);

    assert.equal((await submit({ rarities: ['E'], requestId: request.requestId })).status, 400);
  });

  it('enforces shard balance checks, non-craftable base pack guard, and daily CST craft caps on purple & gold packs', async () => {
    const { cookie: mainCookie, userUin: mainPlayer } = await ctx.createPlayer('碎片检查');
    // Base pack is not craftable -> 404 PACK_NOT_CRAFTABLE
    const craftBase = await ctx.submit('/api/market/craft', {
      cookie: mainCookie,
      json: craftOrder('base', 'normal'),
    });
    assert.equal(craftBase.status, 404);
    assert.equal(craftBase.error.code, 'PACK_NOT_CRAFTABLE');

    const initial = (await market(mainCookie)).base!.quantity;
    const lackGold = await ctx.submit('/api/market/craft', {
      cookie: mainCookie,
      json: craftOrder('gold_legend', 'gold'),
    });
    assert.equal(lackGold.status, 409);
    assert.equal(lackGold.error.code, 'INSUFFICIENT_SHARDS');

    assert.equal((await market(mainCookie)).base!.quantity, initial);

    // Grant 1,000 shards to test daily CST limits: gold = 1/day, purple = 2/day shared
    ctx.db.update(ctx.schema.users).set({ shards: 1000 }).where(eq(ctx.schema.users.uin, mainPlayer)).run();

    const stale = await ctx.submit('/api/market/craft', {
      cookie: mainCookie,
      json: craftOrder('gold_legend', 'normal'),
    });
    assert.equal(stale.error.code, 'MARKET_SLOT_CHANGED');
    assert.equal((await market(mainCookie)).base!.quantity, initial);
    const goldRequest = {
      method: 'POST',
      cookie: mainCookie,
      json: { ...craftOrder('gold_legend', 'gold'), requestId: randomUUID() },
    };
    const g1 = await ctx.submit('/api/market/craft', goldRequest);
    assert.equal(g1.status, 200);
    assert.equal(g1.read('craftPack').user.shards, 1000 - CRAFT_RULE_BY_SHELF.gold.costShards);
    assert.equal(g1.read('craftPack').user.packs.base, initial - 1);
    const goldRetry = await ctx.submit('/api/market/craft', goldRequest);
    assert.equal(goldRetry.status, 200);
    assert.deepEqual(goldRetry.body, g1.body);

    const g2 = await ctx.submit('/api/market/craft', {
      cookie: mainCookie,
      json: craftOrder('gold_legend', 'gold'),
    });
    assert.equal(g2.status, 409);
    assert.equal(g2.error.code, 'DAILY_CRAFT_LIMIT_REACHED');

    // Purple shared limit = 2/day across purple_moments + purple_star
    assert.equal(
      (await ctx.submit('/api/market/craft', { cookie: mainCookie, json: craftOrder('purple_moments', 'purple') }))
        .status,
      200,
    );
    assert.equal(
      (await ctx.submit('/api/market/craft', { cookie: mainCookie, json: craftOrder('purple_star', 'purple') })).status,
      200,
    );
    const p3 = await ctx.submit('/api/market/craft', {
      cookie: mainCookie,
      json: craftOrder('purple_moments', 'purple'),
    });
    assert.equal(p3.status, 409);
    assert.equal(p3.error.code, 'DAILY_CRAFT_LIMIT_REACHED');
  });

  it('settles accrued base supply before crediting a gift achievement above the cap', async (t) => {
    const { importSeedBundle } = await import('../src/db/import-bundle.js');
    t.after(async () => {
      await importSeedBundle(ctx.seed);
    });
    const achievement = {
      ...ctx.seed.achievements[0]!,
      rule: { type: 'unique_cards_gte', count: 1 },
      rewardPackId: 'base',
      rewardPackCount: 3,
    };
    await importSeedBundle({ ...ctx.seed, achievements: [achievement] });
    const sender = await ctx.createPlayer('送出成就');
    const receiver = await ctx.createPlayer('领取成就');
    const cardId = ctx.seed.cards[0]!.id;
    const [instanceCode] = await ctx.mintCopies(sender.userUin, cardId, 2);
    const packed = await ctx.submit('/api/gifts/pack', {
      cookie: sender.cookie,
      json: { intent: 'submit', cardId, instanceCode },
    });
    // The session remains valid while the base stock would have filled up.
    const later = Date.now() + BASE_REGEN_CAP * BASE_REGEN_INTERVAL_SEC * 1000;
    t.mock.method(Date, 'now', () => later);
    const code = packed.read('packGift').code;
    const redeemed = await ctx.submit('/api/gifts/redeem', { cookie: receiver.cookie, json: { code } });
    assert.equal(redeemed.read('redeemGift').unlockedAchievements[0]?.rewardPackCount, 3);
    const stock = await market(receiver.cookie);
    assert.equal(stock.base!.quantity, BASE_REGEN_CAP + 3);
    assert.equal(stock.base!.nextRegenInSec, null);
  });

  it('pays the old shelf once at publication and never runs the clock while supply is disabled', async (t) => {
    const { importSeedBundle } = await import('../src/db/import-bundle.js');
    t.after(async () => {
      await importSeedBundle(ctx.seed);
    });
    const anchor = Math.floor(Date.now() / 1000);
    let now = anchor;
    t.mock.method(Date, 'now', () => now * 1000);
    const pending = await ctx.createPlayer('换版前半程');
    const full = await ctx.createPlayer('换版前满仓');
    const old = ctx.seed.packs.find((p) => p.isFreeBase)!;
    const next = { ...old, id: 'new_base' };
    const changed = { ...ctx.seed, packs: [next], achievements: [] };
    const disabled = { ...changed, packs: [{ ...next, isFreeBase: false }] };
    ctx.sqlite
      .prepare("UPDATE user_packs SET quantity=? WHERE user_uin=? AND pack_id='base'")
      .run(BASE_REGEN_CAP, full.userUin);
    const packs = async (cookie: string) => (await ctx.apiJson('/api/auth/me', { cookie })).read('player').user.packs;
    const start = await packs(pending.cookie);
    now += BASE_REGEN_INTERVAL_SEC + 125;
    await importSeedBundle(changed, { check: true });
    assert.deepEqual(await packs(pending.cookie), start);
    await importSeedBundle(ctx.seed);
    assert.deepEqual(await packs(pending.cookie), start);
    await importSeedBundle(changed);
    assert.equal((await packs(pending.cookie)).base, old.starterQuantity + 1);
    assert.equal((await packs(full.cookie)).base, BASE_REGEN_CAP);
    assert.equal((await shelf(pending.cookie)).nextRegenInSec, BASE_REGEN_INTERVAL_SEC - 125);
    assert.equal((await shelf(full.cookie)).nextRegenInSec, BASE_REGEN_INTERVAL_SEC);
    now += BASE_REGEN_INTERVAL_SEC - 125;
    await importSeedBundle(disabled);
    assert.equal((await packs(pending.cookie)).new_base, 1);
    assert.equal((await packs(full.cookie)).new_base, undefined);
    now += 5 * BASE_REGEN_INTERVAL_SEC;
    const offline = await ctx.createPlayer('停用期间');
    now += 5 * BASE_REGEN_INTERVAL_SEC;
    await importSeedBundle(changed);
    for (const [cookie, quantity] of [
      [pending.cookie, 1],
      [full.cookie, 0],
      [offline.cookie, next.starterQuantity],
    ] as const) {
      const restarted = await shelf(cookie);
      assert.equal(restarted.quantity, quantity);
      assert.equal(restarted.nextRegenInSec, BASE_REGEN_INTERVAL_SEC);
    }
    now += BASE_REGEN_INTERVAL_SEC;
    assert.equal((await shelf(full.cookie)).quantity, 1);
    const open = await ctx.submit('/api/gacha/open', {
      cookie: pending.cookie,
      json: { intent: 'submit', packId: 'base' },
    });
    const current = open.read('openPack').user;
    assert.equal(current.packs.base, old.starterQuantity);
    assert.equal(current.packs.new_base, 2);
  });

  it('retires missing catalog entries while allowing players to open owned packs', async (t) => {
    const { importSeedBundle } = await import('../src/db/import-bundle.js');
    t.after(async () => {
      await importSeedBundle(ctx.seed);
    });
    const { cookie: mainCookie, userUin: mainPlayer } = await ctx.createPlayer('停用保留');
    const first = await ctx.submit('/api/gacha/open', {
      cookie: mainCookie,
      json: { intent: 'submit', packId: 'base' },
    });
    const firstDraw = first.read('openPack');
    assert.ok(firstDraw.unlockedAchievements.some(({ id }) => id === 'ach_first_pull'));
    // A character in this draw can independently unlock a gold reward.
    const awardedGold = firstDraw.user.packs.gold_legend ?? 0;
    ctx.db
      .update(ctx.schema.users)
      .set({ shards: CRAFT_RULE_BY_SHELF.gold.costShards })
      .where(eq(ctx.schema.users.uin, mainPlayer))
      .run();
    const crafted = await ctx.submit('/api/market/craft', {
      cookie: mainCookie,
      json: craftOrder('gold_legend', 'gold'),
    });
    assert.equal(crafted.read('craftPack').user.packs.gold_legend, awardedGold + 1);
    await importSeedBundle({
      ...ctx.seed,
      packs: ctx.seed.packs.filter((pack) => pack.id !== 'gold_legend'),
      achievements: [],
    });

    const marketResponse = await ctx.apiJson('/api/market', { cookie: mainCookie });
    assert.equal(marketResponse.status, 200);
    assert.ok(
      !marketResponse
        .read('market')
        .craftCatalog.some((item: { pack: { id: string } }) => item.pack.id === 'gold_legend'),
    );
    assert.ok(
      ctx.db
        .select()
        .from(ctx.schema.achievements)
        .all()
        .every((achievement) => !achievement.active),
    );
    assert.ok(
      ctx.db
        .select()
        .from(ctx.schema.userAchievements)
        .where(eq(ctx.schema.userAchievements.userUin, mainPlayer))
        .all()
        .some(({ achievementId }) => achievementId === 'ach_first_pull'),
    );

    const opened = await ctx.submit('/api/gacha/open', {
      cookie: mainCookie,
      json: { intent: 'submit', packId: 'gold_legend' },
    });
    assert.equal(opened.status, 200);
    assert.equal(opened.read('openPack').user.packs.gold_legend ?? 0, awardedGold);

    await assert.rejects(() => importSeedBundle({ ...ctx.seed, cards: [], keywords: [] }), /至少需要一张卡牌/);
    assert.equal((await ctx.apiJson('/api/health')).status, 200);
    assert.equal((await ctx.apiJson('/api/ready')).status, 200);
    assert.equal(ctx.db.select().from(ctx.schema.cardTemplates).all().length, ctx.seed.cards.length);
  });

  it('rejects unplayable packs and missing rewards without replacing the active catalog', async (t) => {
    const { importSeedBundle } = await import('../src/db/import-bundle.js');
    t.after(async () => {
      await importSeedBundle(ctx.seed);
    });
    const { cookie: mainCookie } = await ctx.createPlayer('概率检查');
    const pack = ctx.seed.packs.find(({ id }) => id === 'base')!;
    const unplayable = { ...pack, filter: { tags: ['synthetic-missing-tag'] } };
    await assert.rejects(() => importSeedBundle({ ...ctx.seed, packs: [unplayable], achievements: [] }), /没有正权重/);
    await assert.rejects(
      () =>
        importSeedBundle({
          ...ctx.seed,
          achievements: [{ ...ctx.seed.achievements[0]!, rewardPackId: 'missing-pack' }],
        }),
      /奖励卡包 missing-pack 未启用/,
    );
    assert.equal((await ctx.apiJson('/api/ready')).status, 200);
    assert.equal((await ctx.apiJson('/api/gacha/odds?packId=base', { cookie: mainCookie })).status, 200);

    // Readiness must also reject a pack damaged after publication.
    ctx.sqlite
      .prepare("UPDATE pack_definitions SET filter_json = ? WHERE id = 'base'")
      .run(JSON.stringify(unplayable.filter));
    assert.equal((await ctx.apiJson('/api/ready')).status, 503);
    assert.equal((await ctx.apiJson('/api/health')).status, 200);
  });
  it('gives gold priority at level 50 and uses the ordinary draw when milestone shelves are absent', async (t) => {
    const { importSeedBundle } = await import('../src/db/import-bundle.js');
    t.after(async () => {
      await importSeedBundle(ctx.seed);
    });
    const player = await ctx.createPlayer('升级奖励');
    async function open(level: number) {
      ctx.db.update(ctx.schema.users).set({ level, chests: 1 }).where(eq(ctx.schema.users.uin, player.userUin)).run();
      const reply = await ctx.submit('/api/gacha/chest/open', { cookie: player.cookie, json: { mode: 'one' } });
      assert.equal(reply.status, 200);
      assert.equal(reply.read('openChest').user.chests, 0);
      return reply.read('openChest').rewards[0]!.pack;
    }
    assert.equal((await open(10)).shelf, 'purple');
    assert.equal((await open(25)).shelf, 'gold');
    assert.equal((await open(50)).shelf, 'gold');
    const base = ctx.seed.packs.find((pack) => pack.id === 'base')!;
    const compact = { ...ctx.seed, packs: [base], achievements: [] };
    assert.equal((await importSeedBundle(compact, { check: true })).basePackId, 'base');
    const disabled = { ...compact, packs: [{ ...base, isFreeBase: false }] };
    assert.equal((await importSeedBundle(disabled, { check: true })).basePackId, null);
    await importSeedBundle(compact);
    ctx.sqlite
      .prepare('UPDATE users SET base_regen_at=? WHERE uin=?')
      .run(Math.floor(Date.now() / 1000) - BASE_REGEN_CAP * BASE_REGEN_INTERVAL_SEC, player.userUin);
    for (const level of [10, 25, 50]) {
      const pack = await open(level);
      assert.equal(pack.id, 'base');
      assert.equal(pack.isFreeBase, true);
    }
    const stock = (await market(player.cookie)).base!;
    assert.equal(stock.quantity, BASE_REGEN_CAP + 3);
    assert.equal(stock.nextRegenInSec, null);
  });

  it('keeps the market readable and skips trading when there is no base pack', async (t) => {
    const { importSeedBundle } = await import('../src/db/import-bundle.js');
    t.after(async () => {
      await importSeedBundle(ctx.seed);
    });
    const normal = ctx.seed.packs.find((pack) => pack.shelf === 'normal')!;
    await importSeedBundle({ ...ctx.seed, packs: [normal], achievements: [] });
    const player = await ctx.createPlayer('未设基础包');
    const state = await market(player.cookie);
    assert.equal(state.base, null);
    assert.equal(state.items.length, 1);
    assert.equal(state.remainingPicks, 1);
    assert.ok(state.salvagePreview.length);
    const exchange = await ctx.submit('/api/market/exchange', {
      cookie: player.cookie,
      json: { ...order(), packIds: [normal.id] },
    });
    assert.equal(exchange.error.code, 'MARKET_SLOT_CHANGED');
    assert.equal((await market(player.cookie)).slotPickedCount, 0);
  });

  it('supports compact catalogs and custom base ids without trading the base for itself', async (t) => {
    const { importSeedBundle } = await import('../src/db/import-bundle.js');
    t.after(async () => {
      await importSeedBundle(ctx.seed);
    });
    const base = { ...ctx.seed.packs.find((p) => p.isFreeBase)!, id: 'refill', shelf: 'normal' as const };
    await importSeedBundle({ ...ctx.seed, packs: [base], achievements: [] });
    const player = await ctx.createPlayer('自定义基础包');
    const state = await market(player.cookie);
    assert.equal(state.base?.pack.id, 'refill');
    assert.deepEqual(state.items, []);
    assert.equal(state.remainingPicks, 0);
    assert.deepEqual(state.craftCatalog, []);
    assert.equal(
      (await ctx.submit('/api/market/restock', { cookie: player.cookie, json: refill() })).error.code,
      'MARKET_SLOT_CHANGED',
    );
  });

  it('reserves the automatic refill pack for catalogs without other chest rewards', async (t) => {
    const { importSeedBundle } = await import('../src/db/import-bundle.js');
    t.after(async () => {
      await importSeedBundle(ctx.seed);
    });
    const refillPack = { ...ctx.seed.packs.find((p) => p.isFreeBase)!, id: 'refill', shelf: 'purple' as const };
    const blue = ctx.seed.packs.find((p) => p.shelf === 'blue')!;
    await importSeedBundle({ ...ctx.seed, packs: [refillPack, blue], achievements: [] });
    const player = await ctx.createPlayer('自动补给与奖励');
    ctx.db.update(ctx.schema.users).set({ level: 10, chests: 1 }).where(eq(ctx.schema.users.uin, player.userUin)).run();
    const reply = await ctx.submit('/api/gacha/chest/open', { cookie: player.cookie, json: { mode: 'one' } });
    assert.equal(reply.status, 200);
    assert.equal(reply.read('openChest').rewards[0]!.pack.id, blue.id);
  });
});
