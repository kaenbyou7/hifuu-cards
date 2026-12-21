import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { assembleCollection, normalizeGiftSerialCode } from '@hifuu/shared';
import { after, before, describe, it } from 'node:test';
import { createIsolatedTestContext } from './helpers/harness.js';

describe('Collection Redaction, Gift Serial Escrow/Redeem/Cancel, FK Salvage Safety & Social Feed', () => {
  let ctx: Awaited<ReturnType<typeof createIsolatedTestContext>>;

  before(async () => {
    ctx = await createIsolatedTestContext();
  });

  after(() => ctx?.cleanup());

  it('redacts unowned card payloads/details in /api/collection, gates /:cardId/detail, and protects favorite toggle', async () => {
    const { cookie: aliceCookie, userUin: aliceUin } = await ctx.createPlayer('初始图鉴');
    const inventory = (await ctx.apiJson('/api/collection', { cookie: aliceCookie })).read('collection');
    const index = (await ctx.apiJson('/api/collection/index', { cookie: aliceCookie })).read('collectionIndex');
    assert.deepEqual(inventory.cards, []);
    const col = assembleCollection(index, inventory)!;
    assert.equal(col.cards.length, ctx.seed.cards.length);

    assert.equal(index.entries[0]!.unlockHint, ctx.seed.cards[0]?.unlockHint);
    assert.equal('unlockHint' in col.cards[1]!, false);
    for (const entry of col.cards) {
      assert.equal('eventId' in entry, false);
      assert.equal(entry.owned, false);
      assert.equal(typeof entry.ownershipRate, 'number');
      assert.equal('name' in entry.card, false);
      assert.equal('archive' in entry.card, false);
      assert.equal('summary' in entry.card, false);
      assert.equal('subtitle' in entry.card, false);
      assert.equal('tags' in entry.card, false);
      assert.equal('searchText' in entry.card, false);
      assert.equal('hasDetail' in entry.card, false);
    }

    assert.equal('members' in col, false);
    assert.ok(
      col.cards.every(
        (row: { card: object }) =>
          !('memberUin' in row.card || 'coOwnerUins' in row.card || 'isMemberCard' in row.card),
      ),
    );

    // Unowned detail endpoint MUST reject with 404 CARD_NOT_OWNED
    const unownedDetail = await ctx.apiJson('/api/collection/member_m_aaaaaaaa0001/detail', {
      cookie: aliceCookie,
    });
    assert.equal(unownedDetail.status, 404);
    assert.equal(unownedDetail.error.code, 'CARD_NOT_OWNED');

    const favUnowned = await ctx.apiJson('/api/collection/member_m_aaaaaaaa0001/favorite', {
      method: 'PATCH',
      cookie: aliceCookie,
      json: { favorite: true, expectedUserUin: aliceUin },
    });
    assert.equal(favUnowned.status, 404);
    assert.equal(favUnowned.error.code, 'CARD_NOT_OWNED');
  });

  it('executes full gift code escrow, fuzzy normalization, 403 third-party cancel defense, achievement unlock, and post-gift FK-safe salvage', async () => {
    const { cookie: bobCookie } = await ctx.createPlayer('魔理沙访客');
    const { cookie: aliceCookie, userUin: aliceUin } = await ctx.createPlayer('爱丽丝馆员');
    const sseMod = await import('../src/services/sse-hub.js');

    // Unit-check fuzzy gift code normalizer
    assert.equal(normalizeGiftSerialCode('  hifuu - 2345_6789—abcd  '), 'HIFUU-2345-6789-ABCD');
    assert.equal(normalizeGiftSerialCode('23456789abcd'), 'HIFUU-2345-6789-ABCD');
    assert.equal(normalizeGiftSerialCode('HIFUU-0000-1111-OOOO'), null); // 0/1/O excluded

    // Seed Alice with 1 single card (cannot gift!), 1 co-op card with extended detail, and 3 copies of bot UR card
    const singleCardId = 'member_m_aaaaaaaa0005';
    const detailCardId = 'member_m_aaaaaaaa0001';
    const coopCardId = 'coop_hifuu_club';
    const botCardId = 'member_m_aaaaaaaa0004';
    const [singleCode] = await ctx.mintCopies(aliceUin, singleCardId, 1);
    for (const id of [detailCardId, coopCardId]) await ctx.mintCopies(aliceUin, id, 1);
    const [botCode1, botCode2, botCode3] = await ctx.mintCopies(aliceUin, botCardId, 3);
    assert.ok(botCode1 && botCode2 && botCode3);

    // Owned detail endpoint returns hydrated asset URLs inside opaque detail JSON
    const ownedDetail = await ctx.apiJson(`/api/collection/${detailCardId}/detail`, {
      cookie: aliceCookie,
    });
    assert.equal(ownedDetail.status, 200);
    const ownedList = (await ctx.apiJson('/api/collection', { cookie: aliceCookie })).read('collection').cards;
    const printed = ownedList.find((entry: { card: { id: string } }) => entry.card.id === detailCardId);
    assert.ok(printed);
    assert.equal(printed.eventId, 'observatory');
    assert.equal('unlockHint' in printed, false);
    const data = ownedDetail.read('cardDetail');
    assert.ok(data.firstObtainedAt && data.firstObtainedAt > 0);
    assert.equal(printed.firstObtainedAt, data.firstObtainedAt);
    assert.equal(data.instances[0]?.obtainedVia, 'pull');
    const detail = data.card.archive;
    assert.match(detail.dialogue?.[0]?.avatarUrl ?? '', /^\/avatars\/m_aaaaaaaa0002\.webp\?v=[A-Za-z0-9_-]{22}$/);
    assert.match(
      (await ctx.apiJson('/api/collection/coop_hifuu_club/detail', { cookie: aliceCookie })).read('cardDetail').card
        .mediaUrl ?? '',
      /^\/memes\/meme_fixture\.webp\?v=[A-Za-z0-9_-]{22}$/,
    );
    assert.ok(detail.commentaries?.zun && detail.featuredCommentaryStyle);
    assert.ok(detail.commentaries[detail.featuredCommentaryStyle]);
    assert.equal('featuredCommentary' in detail, false);
    assert.equal(detail.quoteText, ctx.seed.cards.find((card) => card.id === detailCardId)?.archive.quoteText);
    const search = await ctx.apiJson('/api/collection/search', {
      method: 'POST',
      json: { query: '夜晚散步配啤酒' },
      cookie: aliceCookie,
    });
    assert.deepEqual(search.read('collectionSearch').matches, [
      { serial: printed.card.serial, matchedInstanceCode: null },
    ]);
    const lockedSearch = await ctx.apiJson('/api/collection/search', {
      method: 'POST',
      json: { query: '夜晚散步配啤酒' },
      cookie: bobCookie,
    });
    assert.deepEqual(lockedSearch.read('collectionSearch').matches, []);

    const eligible = await ctx.apiJson('/api/gifts/eligible', { cookie: aliceCookie });
    assert.equal(eligible.status, 200);
    assert.deepEqual(
      eligible.read('giftEligibleCards').cards.map((entry: { card: { id: string } }) => entry.card.id),
      [botCardId],
    );
    assert.deepEqual(eligible.read('giftEligibleCards').cards[0]?.codes, [botCode1, botCode2, botCode3]);

    // Favorite toggle on owned card works
    const favOk = await ctx.apiJson(`/api/collection/${singleCardId}/favorite`, {
      method: 'PATCH',
      cookie: aliceCookie,
      json: { favorite: true, expectedUserUin: aliceUin },
    });
    assert.equal(favOk.status, 200);
    assert.equal(favOk.read('toggleFavorite').isFavorite, true);
    const mark = (cookie: string, json: object) =>
      ctx.apiJson(`/api/collection/${singleCardId}/favorite`, {
        method: 'PATCH',
        cookie,
        json,
      });
    assert.equal((await mark(aliceCookie, { favorite: false })).status, 400);
    const mismatch = await mark(bobCookie, { favorite: false, expectedUserUin: aliceUin });
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.error.code, 'ACCOUNT_CHANGED');
    assert.deepEqual((await mark(aliceCookie, { favorite: true, expectedUserUin: aliceUin })).body, favOk.body);
    const privateRead = await ctx.apiJson('/api/collection', {
      cookie: bobCookie,
      headers: { 'X-Expected-User': encodeURIComponent(aliceUin) },
    });
    assert.equal(privateRead.status, 409);
    assert.equal(privateRead.error.code, 'ACCOUNT_CHANGED');

    // Cannot pack a card with quantity === 1 -> 409 NEED_DUPLICATE
    const singlePack = await ctx.submit('/api/gifts/pack', {
      cookie: aliceCookie,
      json: { intent: 'submit', cardId: singleCardId, instanceCode: singleCode },
    });
    assert.equal(singlePack.status, 409);
    assert.equal(singlePack.error.code, 'NEED_DUPLICATE');

    // Pack specific instance `botCode3` for Bob, and `botCode2` to test cancel
    const packedForCancel = await ctx.submit('/api/gifts/pack', {
      cookie: aliceCookie,
      json: { intent: 'submit', cardId: botCardId, instanceCode: botCode2 },
    });
    assert.equal(packedForCancel.status, 201);

    // Bob trying to cancel Alice's gift code MUST get 403 FORBIDDEN!
    const bobCancel = await ctx.submit('/api/gifts/cancel', {
      json: { code: packedForCancel.read('packGift').code },
      cookie: bobCookie,
    });
    assert.equal(bobCancel.status, 403);
    assert.equal(bobCancel.error.code, 'FORBIDDEN');

    // Alice cancels packedForCancel cleanly -> quantity returns to 3
    const aliceCancel = await ctx.submit('/api/gifts/cancel', {
      json: { code: packedForCancel.read('packGift').code },
      cookie: aliceCookie,
    });
    assert.equal(aliceCancel.status, 200);
    assert.equal(aliceCancel.read('cancelGift').quantityAfter, 3);

    // Pack `botCode3` and capture live SSE event when Bob redeems with lowercase/unhyphenated paste!
    const packedForBob = await ctx.submit('/api/gifts/pack', {
      cookie: aliceCookie,
      json: { intent: 'submit', cardId: botCardId, instanceCode: botCode3 },
    });
    assert.equal(packedForBob.status, 201);
    const fuzzyPaste = packedForBob.read('packGift').code.replace(/-/g, ' ').toLowerCase();

    const feed = await ctx.app.request('/api/social/feed/stream', { headers: { cookie: aliceCookie } });
    const reader = feed.body!.getReader();
    const decoder = new TextDecoder();
    const ready = await reader.read();
    assert.match(decoder.decode(ready.value), /event: ready/);
    let redeemRes: Awaited<ReturnType<typeof ctx.submit>>;
    try {
      redeemRes = await ctx.submit('/api/gifts/redeem', {
        cookie: bobCookie,
        json: { code: fuzzyPaste },
      });
      const broadcast = await reader.read();
      assert.match(decoder.decode(broadcast.value), /event: gift/);
    } finally {
      await reader.cancel();
    }

    assert.equal(redeemRes.status, 200);
    assert.equal(redeemRes.read('redeemGift').reclaimedSelf, false);
    assert.equal(redeemRes.read('redeemGift').instanceCode, botCode3);
    assert.equal(redeemRes.read('redeemGift').isNew, true);
    const print = redeemRes.read('redeemGift').card;
    for (const field of ['payload', 'detail', 'archive', 'nick', 'score', 'tags']) {
      assert.equal(field in print, false, field);
    }
    // Redeeming the bot UR card unlocks `ach_bots_1` (`灵体观测者`) and returns it in HTTP response!
    assert.equal(
      redeemRes.read('redeemGift').unlockedAchievements.some((a) => a.id === 'ach_bots_1'),
      true,
    );
    assert.equal(sseMod.sseHub.clientCount, 0);

    // Double-claiming same gift code fails with 409 GIFT_CODE_ALREADY_CLAIMED
    const doubleClaim = await ctx.submit('/api/gifts/redeem', {
      cookie: bobCookie,
      json: { code: packedForBob.read('packGift').code },
    });
    assert.equal(doubleClaim.status, 409);
    assert.equal(doubleClaim.error.code, 'GIFT_CODE_ALREADY_CLAIMED');

    // Alice still owns botCode1 + botCode2 (botCode2 has a historical 'cancelled' row in gift_codes!).
    // Salvaging Alice's extra Lunatic duplicate MUST succeed cleanly without a SQLite Foreign Key error!
    const fkSafeSalvage = await ctx.submit('/api/market/salvage', {
      cookie: aliceCookie,
      json: await ctx.salvageInput(aliceCookie, ['L']),
    });
    assert.equal(fkSafeSalvage.status, 200);
    assert.equal(fkSafeSalvage.read('salvageDuplicates').salvagedCards, 1);
    assert.equal(botCode1.startsWith('HF-'), true);
    const gifting = await ctx.apiJson('/api/gifts', { cookie: aliceCookie });
    assert.equal(gifting.status, 200);
    assert.ok(
      gifting
        .read('gifts')
        .history.some(
          (entry: { instanceCode: string; status: string }) =>
            entry.instanceCode === botCode2 && entry.status === 'cancelled',
        ),
    );
    const collection = await ctx.apiJson('/api/collection', { cookie: aliceCookie });
    const ownedBot = collection
      .read('collection')
      .cards.find((entry: { card: { id: string } }) => entry.card.id === botCardId);
    assert.ok(ownedBot);
    assert.equal(ownedBot.quantity, 1);
    assert.equal('instances' in ownedBot, false);
    assert.equal('ownerUins' in ownedBot.card, false);
    assert.equal('coOwnerUins' in ownedBot.card, false);
    assert.equal('archive' in ownedBot.card, false);
    assert.equal('searchText' in ownedBot.card, false);
    const botDetail = await ctx.apiJson(`/api/collection/${botCardId}/detail`, { cookie: aliceCookie });
    assert.deepEqual(
      botDetail.read('cardDetail').instances.map(({ code }: { code: string }) => code),
      [botCode1],
    );
    const codeSearch = await ctx.apiJson('/api/collection/search', {
      method: 'POST',
      json: { query: botCode1 },
      cookie: aliceCookie,
    });
    assert.deepEqual(codeSearch.read('collectionSearch').matches, [
      { serial: ownedBot.card.serial, matchedInstanceCode: botCode1 },
    ]);
    const coop = collection
      .read('collection')
      .cards.find((entry: { card: { id: string } }) => entry.card.id === 'coop_hifuu_club');
    assert.ok(coop);
    assert.equal(coop.card.memberUin, 'm_aaaaaaaa0001');
    assert.deepEqual(coop.card.coOwnerUins, ['m_aaaaaaaa0002']);
    assert.ok(gifting.read('gifts').history.every(({ card }: { card: object }) => !('archive' in card)));
  });

  it('presents the same co-owners in the catalog and archive even when display data conflicts', async (t) => {
    const { cookie: aliceCookie, userUin: aliceUin } = await ctx.createPlayer('共有人');
    const cardId = 'coop_hifuu_club';
    await ctx.mintCopies(aliceUin, cardId, 1);
    const archive = ctx.sqlite.prepare('SELECT archive_json FROM card_templates WHERE id = ?').pluck().get(cardId);
    t.after(() => {
      ctx.sqlite.prepare('UPDATE card_templates SET archive_json = ? WHERE id = ?').run(archive, cardId);
    });
    const unexpected = 'm_aaaaaaaa0005';
    ctx.sqlite
      .prepare(
        "UPDATE card_templates SET archive_json = json_set(archive_json, '$.ownerAliases', json(?)) WHERE id = ?",
      )
      .run(
        JSON.stringify([
          { uin: 'm_aaaaaaaa0001', name: '历史昵称' },
          { uin: unexpected, name: '无关成员' },
        ]),
        cardId,
      );

    const detail = (await ctx.apiJson(`/api/collection/${cardId}/detail`, { cookie: aliceCookie })).read('cardDetail');
    assert.equal(detail.card.memberUin, 'm_aaaaaaaa0001');
    assert.deepEqual(detail.card.coOwnerUins, ['m_aaaaaaaa0002']);
    const { owners } = detail.card.archive;
    assert.deepEqual(
      owners.map((owner) => owner.uin),
      [detail.card.memberUin, ...detail.card.coOwnerUins],
    );
    assert.equal(owners[0]?.name, '历史昵称');
    assert.ok(!owners.some((owner) => owner.name === '无关成员'));
  });

  it('returns accurate leaderboards, persisted gift feed events, and rate-limits invalid gift code brute-forcing', async () => {
    const { cookie: aliceCookie, userUin: aliceUin } = await ctx.createPlayer('排行赠送人');
    const { cookie: bobCookie, userUin: bobUin } = await ctx.createPlayer('排行领取人');
    const cardId = 'spell_quote_2009';
    const [instanceCode] = await ctx.mintCopies(aliceUin, cardId, 2);
    const packed = await ctx.submit('/api/gifts/pack', {
      cookie: aliceCookie,
      json: { intent: 'submit', cardId, instanceCode },
    });
    assert.equal(packed.status, 201);
    const claim = await ctx.submit('/api/gifts/redeem', {
      cookie: bobCookie,
      json: { code: packed.read('packGift').code },
    });
    assert.equal(claim.status, 200);
    for (const boardType of ['collection', 'score', 'luck']) {
      const lb = await ctx.apiJson(`/api/social/leaderboard?type=${boardType}`, { cookie: aliceCookie });
      assert.equal(lb.status, 200);
      const entries = lb.read('leaderboard').entries;
      for (const uin of [aliceUin, bobUin]) {
        const matches = entries.filter((entry) => entry.uin === uin);
        assert.equal(matches.length, 1);
        assert.equal(matches[0]?.uniqueCards, 1);
        assert.equal(matches[0]?.highRarityCounts.length, 2);
      }
    }

    const feed = await ctx.apiJson('/api/social/feed/recent', { cookie: aliceCookie });
    assert.equal(feed.status, 200);
    assert.equal(
      feed.read('recentFeed').events.some((e) => e.type === 'gift' && e.actorUin === bobUin && e.cardId === cardId),
      true,
    );

    // 10 invalid gift code redeem attempts -> 400/404, 11th -> 429 TOO_MANY_ATTEMPTS
    for (let i = 0; i < 10; i++) {
      const bad = await ctx.submit('/api/gifts/redeem', {
        cookie: bobCookie,
        json: { code: 'HIFUU-2345-6789-ZZZZ' },
      });
      assert.equal(bad.status, 404);
    }
    const limited = await ctx.submit('/api/gifts/redeem', {
      cookie: bobCookie,
      json: { code: 'HIFUU-2345-6789-ZZZZ' },
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.error.code, 'TOO_MANY_ATTEMPTS');
  });
  it('prevents competing gifts and salvage from removing the last available copy for either player', async () => {
    const { cookie: aliceCookie, userUin: aliceUin } = await ctx.createPlayer('赠礼并发');
    const cardId = 'spell_quote_2009';
    const [first, second] = await ctx.mintCopies(aliceUin, cardId, 2);
    assert.ok(first && second);
    const pack = (instanceCode: string, cookie: string) =>
      ctx.submit('/api/gifts/pack', {
        json: { intent: 'submit', cardId, instanceCode },
        cookie,
      });
    const salvage = async (cookie: string) =>
      ctx.submit('/api/market/salvage', {
        json: await ctx.salvageInput(cookie, ['N']),
        cookie,
      });

    const attempts = await Promise.all([pack(first, aliceCookie), pack(second, aliceCookie)]);
    assert.deepEqual(attempts.map(({ status }) => status).toSorted(), [201, 409]);
    const packed = attempts.find(({ status }) => status === 201)!.read('packGift');
    const kept = packed.instanceCode === first ? second : first;

    // A card in escrow counts for neither player's available inventory.
    const market = await ctx.apiJson('/api/market', { cookie: aliceCookie });
    assert.equal(
      market.read('market').salvagePreview.find(({ rarity }: { rarity: string }) => rarity === 'N')?.duplicateCount,
      0,
    );
    assert.equal((await salvage(aliceCookie)).error.code, 'NO_DUPLICATES_TO_SALVAGE');
    assert.equal((await pack(kept, aliceCookie)).error.code, 'NEED_DUPLICATE');
    assert.equal(
      (await ctx.apiJson('/api/gifts/eligible', { cookie: aliceCookie })).read('giftEligibleCards').cards.length,
      0,
    );

    const recipientLogin = await ctx.apiJson('/api/auth/login', {
      method: 'POST',
      json: { allowCreate: true, nickname: '首次领取的玩家', pin: '1234' },
    });
    const recvCookie = recipientLogin.cookie;
    const claimed = await ctx.submit('/api/gifts/redeem', { json: { code: packed.code }, cookie: recvCookie });
    assert.equal(claimed.read('redeemGift').isNew, true);
    assert.equal((await salvage(recvCookie)).error.code, 'NO_DUPLICATES_TO_SALVAGE');
    assert.equal((await pack(packed.instanceCode, recvCookie)).error.code, 'NEED_DUPLICATE');

    for (const statement of [
      'DELETE FROM card_instances WHERE code = ?',
      'UPDATE card_instances SET salvaged_at = 102 WHERE code = ?',
      "INSERT INTO gift_codes(code,instance_code,sender_uin,created_at) SELECT 'invalid escrow',code,owner_uin,1 FROM card_instances WHERE code=?",
      "UPDATE card_instances SET owner_uin = 'another-owner' WHERE code = ?",
      `INSERT OR REPLACE INTO card_instances
       SELECT code, card_id, 'another-owner', obtained_via,
         salvaged_at, created_at FROM card_instances WHERE code = ?`,
    ]) {
      assert.throws(() => ctx.sqlite.prepare(statement).run(packed.instanceCode), /LAST_CARD_COPY/);
    }
    for (const [cookie, code] of [
      [aliceCookie, kept],
      [recvCookie, packed.instanceCode],
    ] as const) {
      const detail = await ctx.apiJson(`/api/collection/${cardId}/detail`, { cookie });
      assert.equal(detail.status, 200);
      assert.deepEqual(
        detail.read('cardDetail').instances.map((item: { code: string }) => item.code),
        [code],
      );
    }
  });

  it('shares public aggregates only until a local or external write, with private inventory read separately', async () => {
    const { leaderboard, withOwnershipRates } = await import('../src/services/public-stats.js');
    const p = await ctx.createPlayer('统计读者');
    const cardId = ctx.seed.cards[0]!.id;
    const initialRanking = leaderboard('collection');
    assert.equal(leaderboard('collection'), initialRanking);
    assert.equal(initialRanking.find((row) => row.uin === p.userUin)?.uniqueCards, 0);
    const rates = () => withOwnershipRates((values) => values);
    const oldRates = rates();
    assert.equal(rates(), oldRates);
    await ctx.mintCopies(p.userUin, cardId, 2);
    assert.equal(leaderboard('collection').find((row) => row.uin === p.userUin)?.uniqueCards, 1);
    assert.ok(rates().rateFor(cardId) > oldRates.rateFor(cardId));
    const listing = await ctx.apiJson('/api/collection', { cookie: p.cookie });
    assert.ok(!('members' in listing.read('collection')));
    assert.equal(listing.read('collection').cards.length, 1);
    const level = () => leaderboard('score').find((row) => row.uin === p.userUin)?.level;
    assert.equal(level(), 1);
    const external = new Database(ctx.sqlite.name);
    try {
      external.prepare('UPDATE users SET level=7 WHERE uin=?').run(p.userUin);
    } finally {
      external.close();
    }
    assert.equal(level(), 7);
    assert.throws(
      ctx.sqlite.transaction(() => {
        ctx.sqlite.prepare('UPDATE users SET level=8 WHERE uin=?').run(p.userUin);
        assert.equal(level(), 8);
        throw new Error('rollback');
      }),
      /rollback/,
    );
    assert.equal(level(), 7);
  });
});
