import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { z } from 'zod';
import {
  ACTIVE_CARD_SYSTEM,
  BASE_REGEN_CAP,
  BASE_REGEN_INTERVAL_SEC,
  CRAFT_RULE_BY_SHELF,
  CraftPackSchema,
  LEVEL_CELLS,
  LEVEL_REFERENCE,
  MARKET_INTERVAL_MS,
  MARKET_SLOT_PICK_LIMIT,
  MAX_PACK_KEYWORD_LENGTH,
  OpenPackInputSchema,
  OpenPackSchema,
  PinLoginSchema,
  SalvageDuplicatesSchema,
  SeedBundleSchema,
  TOUHOU_SYSTEM_ID,
  applyXpGain,
  planPackTiers,
  advancePity,
  averagePackOdds,
  resolveLastTier,
  computeLevelWeights,
  createCardSystemLookup,
  createSalvageDuplicatesSchema,
  createSeedBundleSchema,
  createSeedCardSchema,
  extractGenericSearchText,
  formatOddsBreakdown,
  getBaseWeightsFull,
  getBaseWeightsStart,
  getCstDateString,
  getDisplayMonogram,
  getMarketSlotInfo,
  getRaritySpec,
  normalizeWeights,
  sanitizeDisplayText,
  getPrintExcerpt,
  PRINT_EXCERPT_UNITS,
  ExchangePacksSchema,
  LEVEL_SHARDS,
  levelRewards,
  touhouArchiveSchema,
  type CardSystemSpec,
  CARD_CODE_ALPHABET,
  normalizeCardInstanceCode,
  CARD_INSTANCE_CODE_EXAMPLE,
} from '@hifuu/shared';

const mutation = { requestId: crypto.randomUUID(), expectedUserUin: 'fixture' };
const submission = { ...mutation, intent: 'submit' };
const digests = (...codes: string[]) => Object.fromEntries(codes.map((code) => [code, 'a'.repeat(64)]));

describe('@hifuu/shared Touhou 4-tier (Easy/Normal/Hard/Lunatic) gacha-math & economy invariants', () => {
  it('requires one or two distinct choices, the displayed date and the base pack', () => {
    const order = { ...mutation, basePackId: 'base', slotId: 42 };
    for (const packIds of [['a'], ['b', 'a']]) assert.ok(ExchangePacksSchema.safeParse({ ...order, packIds }).success);
    for (const packIds of [[], ['a', 'a'], ['a', 'b', 'c']]) {
      assert.equal(ExchangePacksSchema.safeParse({ ...order, packIds }).success, false);
    }
    assert.equal(ExchangePacksSchema.safeParse({ ...mutation, packIds: ['a'] }).success, false);
  });

  it('rewards six distinct milestones per fifty levels and pays ordinary levels in shards', () => {
    assert.deepEqual(levelRewards(1, 51), { chestsGained: 6, levelShardsGained: 44 * LEVEL_SHARDS });
    assert.deepEqual(levelRewards(49, 50), { chestsGained: 1, levelShardsGained: 0 });
    assert.deepEqual(levelRewards(24, 26), { chestsGained: 1, levelShardsGained: 5 });
  });

  it('validates trimmed pack keywords against the shared length limit', () => {
    const keyword = 'w'.repeat(MAX_PACK_KEYWORD_LENGTH);
    assert.equal(OpenPackSchema.parse({ ...submission, packId: 'special', keyword: ` ${keyword} ` }).keyword, keyword);
    assert.equal(OpenPackSchema.safeParse({ ...submission, packId: 'special', keyword: `${keyword}w` }).success, false);
  });

  it('resolves the four Touhou difficulty codes by tier and code', () => {
    assert.equal(ACTIVE_CARD_SYSTEM.id, TOUHOU_SYSTEM_ID);
    for (const invalid of ['unknown', -1, 0.5, Number.NaN, ACTIVE_CARD_SYSTEM.rarities.length]) {
      assert.throws(() => getRaritySpec(invalid), RangeError);
    }
    const codes = ['E', 'N', 'H', 'L'];
    assert.deepEqual(
      ACTIVE_CARD_SYSTEM.rarities.map((r) => r.code),
      codes,
    );
    for (const [tier, code] of codes.entries()) {
      assert.equal(getRaritySpec(code).code, code);
      assert.equal(getRaritySpec(tier), getRaritySpec(code));
    }
  });

  it('normalizes positive, zero, and negative weight tuples safely', () => {
    assert.deepEqual(normalizeWeights([0, 0, -5, 0]), [0, 0, 0, 0]);

    const norm = normalizeWeights([4800, 3850, 1260, 90]);
    const sum = norm.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-12);
    assert.ok(Math.abs(norm[0]! - 0.48) < 1e-9);
    assert.ok(Math.abs(norm[3]! - 0.009) < 1e-9);
  });

  it('preserves relative weights even for small decimals, filtered tiers and a single remaining candidate', () => {
    const weights = [4, 3, 2, 1];
    for (const size of [
      [1, 1, 1, 1],
      [0, 1, 1, 0],
      [0, 0, 1, 1],
    ]) {
      for (const level of [1, 2, 40, 79, 80, 100, 120, 121]) {
        const user = { level, pitySoft: 0, pityHard: 0 };
        const ref = planPackTiers(user, weights, size)!.probabilities;
        for (const unit of [Number.MIN_VALUE, 1e-10, 1e-5, 0.5, 100, 1e15]) {
          const actual = planPackTiers(
            user,
            weights.map((w) => w * unit),
            size,
          )!.probabilities;
          assert.ok(actual.every((p, index) => Math.abs(p - ref[index]!) < 1e-12));
        }
      }
    }
    const due = { level: 1, pitySoft: 100, pityHard: 100 };
    const plan = planPackTiers(due, [1, 1, 4, 1], weights)!;
    assert.deepEqual(averagePackOdds(plan, 1), [0, 0, 0, 1]);
    assert.deepEqual(planPackTiers(due, [1e15, 0, 0, Number.MIN_VALUE], [0, 0, 0, 1])!.probabilities, [0, 0, 0, 1]);
    assert.equal(planPackTiers(due, [1, 0, 0, 0], [0, 1, 1, 1]), null);
    assert.equal(planPackTiers(due, [0, 0, 0, 0], weights), null);
  });

  it('interpolates base pack probabilities smoothly from Lv.1 to Lv.80 without runaway inflation', () => {
    const baseFull = getBaseWeightsFull(ACTIVE_CARD_SYSTEM);
    const baseStart = getBaseWeightsStart(ACTIVE_CARD_SYSTEM);

    const lv1 = computeLevelWeights(1, baseFull);
    const startExpected = normalizeWeights(baseStart);
    for (let i = 0; i < 4; i++) {
      assert.ok(Math.abs(lv1[i]! - startExpected[i]!) < 1e-9);
    }

    const lv80 = computeLevelWeights(LEVEL_REFERENCE, baseFull);
    const fullExpected = normalizeWeights(baseFull);
    for (let i = 0; i < 4; i++) {
      assert.ok(Math.abs(lv80[i]! - fullExpected[i]!) < 1e-9);
    }

    const lv40 = computeLevelWeights(40, baseFull);
    const lv120 = computeLevelWeights(120, baseFull);
    const lv200 = computeLevelWeights(200, baseFull);

    // Monotonic increase on Hard & Lunatic tiers from Lv.1 -> Lv.40 -> Lv.80 -> Lv.120, then exact asymptotic cap
    assert.ok(lv1[2]! < lv40[2]! && lv40[2]! < lv80[2]! && lv80[2]! < lv120[2]!);
    assert.ok(lv1[3]! < lv40[3]! && lv40[3]! < lv80[3]! && lv80[3]! < lv120[3]!);
    assert.deepEqual(lv120, lv200);
    // Single-card Lunatic rate on base pack stays bounded below 1.2% even at max prestige
    assert.ok(lv200[3]! < 0.012);
  });

  it('preserves zero-weight rarity floors on mid packs and locks Hard/Lunatic pack strictly at 88/12', () => {
    const normalUpLv50 = computeLevelWeights(50, [0, 8100, 1750, 150]);
    assert.equal(normalUpLv50[0], 0);
    assert.ok(normalUpLv50[1]! > 0);

    const goldLv1 = computeLevelWeights(1, [0, 0, 8800, 1200]);
    const goldLv150 = computeLevelWeights(150, [0, 0, 8800, 1200]);
    assert.deepEqual(goldLv1, [0, 0, 0.88, 0.12]);
    assert.deepEqual(goldLv150, [0, 0, 0.88, 0.12]);
  });

  it('resolves missing tiers and competing floors, and carries unmet counters across packs', () => {
    const { softTier, hardTier, softThreshold, hardThreshold } = ACTIVE_CARD_SYSTEM.pity;
    const due = { level: LEVEL_REFERENCE, pitySoft: softThreshold - 1, pityHard: hardThreshold - 1 };
    const weights = [1, 1, 1, 1];
    const both = planPackTiers(due, weights, weights)!;
    assert.equal(both.forcedTier, hardTier);
    assert.deepEqual(averagePackOdds(both, 1), [0, 0, 0, 1]);
    assert.equal(resolveLastTier(both, softTier, 0), hardTier);
    assert.equal(resolveLastTier(both, hardTier, 0), 0);
    assert.equal(averagePackOdds(both, 2)[hardTier], 0.53125);
    const noTop = planPackTiers(due, weights, [1, 1, 1, 0])!;
    assert.equal(noTop.forcedTier, softTier);
    assert.deepEqual(advancePity(noTop, due, softTier), { pitySoft: 0, pityHard: hardThreshold });
    const pending = { ...due, ...advancePity(noTop, due, softTier) };
    const next = planPackTiers(pending, weights, weights)!;
    assert.equal(resolveLastTier(next, -1, 0), hardTier);
    assert.deepEqual(advancePity(next, pending, hardTier), { pitySoft: 0, pityHard: 0 });
    assert.equal(planPackTiers({ ...due, pityHard: 0 }, weights, [1, 1, 0, 1])?.forcedTier, hardTier);
    const low = planPackTiers(due, [1, 1, 0, 0], weights)!;
    assert.deepEqual(averagePackOdds(low, 3), [0.5, 0.5, 0, 0]);
    assert.equal(resolveLastTier(low, -1, 0), 0);
    assert.equal(planPackTiers(due, [0, 0, 0, 1], [1, 1, 1, 0]), null);
  });

  it('guarantees a floor while preserving higher rolls in one-card and multi-card packs', () => {
    const { softThreshold } = ACTIVE_CARD_SYSTEM.pity;
    const user = { level: LEVEL_REFERENCE, pitySoft: softThreshold - 1, pityHard: 0 };
    const weights = [1, 1, 1, 1];
    const plan = planPackTiers(user, weights, weights)!;
    assert.deepEqual(averagePackOdds(plan, 1), [0, 0, 0.75, 0.25]);
    assert.equal(resolveLastTier(plan, -1, 3), 3);
    assert.equal(resolveLastTier(plan, -1, 0), 2);
    // Exhaustive frequency counts for every possible final floor, including
    // floors below the highest rarity in an alternative ruleset.
    for (let forcedTier = 1; forcedTier < weights.length; forcedTier++) {
      const rule = { ...plan, forcedTier };
      for (let size = 1; size <= 4; size++) {
        const combinations = weights.length ** size;
        const counts = weights.map(() => 0);
        for (let n = 0; n < combinations; n++) {
          const tiers = weights.slice(0, size).map((_, i) => Math.floor(n / weights.length ** i) % weights.length);
          const rolled = tiers.pop()!;
          const last = resolveLastTier(rule, Math.max(-1, ...tiers), rolled);
          assert.ok(last >= rolled);
          assert.ok(Math.max(last, ...tiers) >= forcedTier);
          for (const tier of [...tiers, last]) counts[tier] = (counts[tier] ?? 0) + 1;
        }
        for (const [i, probability] of averagePackOdds(rule, size).entries()) {
          assert.ok(Math.abs(probability - counts[i]! / (size * combinations)) < 1e-12);
        }
      }
    }
  });

  it('computes 25-cell level rollovers and odds labels accurately', () => {
    assert.equal(LEVEL_CELLS, 25);
    assert.deepEqual(applyXpGain(1, 0, 24), { level: 1, xpCells: 24, levelsGained: 0 });
    assert.deepEqual(applyXpGain(1, 24, 1), { level: 2, xpCells: 0, levelsGained: 1 });
    assert.deepEqual(applyXpGain(5, 10, 67), { level: 8, xpCells: 2, levelsGained: 3 });

    const breakdown = formatOddsBreakdown([0.64, 0.295, 0.061, 0.004]);
    assert.equal(breakdown.length, 4);
    assert.equal(breakdown[0]?.rarity, 'E');
    assert.equal(breakdown[0]?.probability, 0.64);
    assert.equal(breakdown[3]?.rarity, 'L');
    assert.equal(breakdown[3]?.probability, 0.004);
  });

  it('computes daily market slots and UTC+8 CST date boundaries deterministically', () => {
    assert.equal(MARKET_INTERVAL_MS, 24 * 3600 * 1000);
    assert.equal(MARKET_SLOT_PICK_LIMIT, 2);
    assert.equal(BASE_REGEN_CAP, 224);
    assert.equal(BASE_REGEN_INTERVAL_SEC, 5400);
    assert.equal(ACTIVE_CARD_SYSTEM.pity.softThreshold, 18);
    assert.equal(ACTIVE_CARD_SYSTEM.pity.hardThreshold, 60);
    assert.deepEqual(
      ACTIVE_CARD_SYSTEM.rarities.map((r) => r.salvageShards),
      [1, 4, 25, 100],
    );
    assert.deepEqual(
      ACTIVE_CARD_SYSTEM.rarities.map((r) => r.xpCharge),
      [1, 2, 6, 15],
    );
    assert.equal(CRAFT_RULE_BY_SHELF.gold.dailyLimit, 1);

    // 2026-12-09T15:59:59Z == 2026-12-09 23:59:59 CST
    const preMidnightUtc = Date.parse('2026-12-09T15:59:59.000Z');
    // 2026-12-09T16:00:00Z == 2026-12-10 00:00:00 CST
    const postMidnightUtc = Date.parse('2026-12-09T16:00:00.000Z');
    assert.equal(getCstDateString(preMidnightUtc), '2026-12-09');
    assert.equal(getCstDateString(postMidnightUtc), '2026-12-10');

    const slot = getMarketSlotInfo(postMidnightUtc + 5000);
    assert.equal(slot.secondsRemaining, 86395);
    assert.equal(slot.startsAt, postMidnightUtc);
    assert.equal(slot.weekStart, '2026-12-07');
    const monday = Date.parse('2027-01-03T16:00:00Z');
    assert.equal(getMarketSlotInfo(monday - 1).weekStart, '2026-12-28');
    assert.equal(getMarketSlotInfo(monday).weekStart, '2027-01-04');
    assert.equal(slot.endsAt - slot.startsAt, 24 * 3600 * 1000);
  });
});

describe('@hifuu/shared Touhou Chronicle DTO & v4.0 SeedBundle Zod schemas', () => {
  it('requires complete stored draw inputs while preserving the single-pack HTTP default', () => {
    const input = { packId: 'base' };
    assert.equal(OpenPackInputSchema.safeParse(input).success, false);
    assert.equal(OpenPackInputSchema.safeParse({ ...input, count: 1, requestId: 'unexpected' }).success, false);
    assert.deepEqual(OpenPackInputSchema.parse({ ...input, keyword: ' test ', count: 2 }), {
      ...input,
      keyword: 'test',
      count: 2,
    });
    assert.equal(
      OpenPackSchema.parse({
        ...input,
        ...submission,
      }).count,
      1,
    );
  });

  it('requires an explicit operation, UUID v4 and matching salvage selections', () => {
    const requestId = crypto.randomUUID();
    assert.equal(OpenPackSchema.safeParse({ ...mutation, packId: 'base' }).success, false);
    assert.equal(
      OpenPackSchema.safeParse({ ...submission, packId: 'base', requestId: '01234567-89ab-cdef-0123-456789abcdef' })
        .success,
      false,
    );
    assert.equal(SalvageDuplicatesSchema.safeParse({ ...mutation, rarities: ['H'] }).success, false);
    assert.equal(
      SalvageDuplicatesSchema.safeParse({ ...mutation, rarities: ['H', 'H'], previewDigests: digests('H') }).success,
      false,
    );
    assert.equal(OpenPackSchema.parse({ ...submission, packId: 'base', requestId }).requestId, requestId);
    assert.equal(OpenPackSchema.safeParse({ ...submission, packId: 'base', requestId: 'invalid' }).success, false);
    const rarities = Array(ACTIVE_CARD_SYSTEM.rarities.length + 1).fill('E');
    assert.equal(SalvageDuplicatesSchema.safeParse({ ...mutation, rarities }).success, false);
  });

  it('validates login PINs, salvage rarities, craft payloads, and generic search text extraction', () => {
    assert.equal(PinLoginSchema.safeParse({ nickname: ' 幻想绮行 ', pin: '0429' }).success, true);
    assert.equal(PinLoginSchema.safeParse({ nickname: '', pin: '1234' }).success, false);
    assert.equal(PinLoginSchema.safeParse({ nickname: 'a'.repeat(25), pin: '1234' }).success, false);
    assert.equal(PinLoginSchema.safeParse({ nickname: '旅人', pin: '123' }).success, false);
    assert.equal(PinLoginSchema.safeParse({ nickname: '旅人', pin: '12a4' }).success, false);

    assert.equal(SalvageDuplicatesSchema.safeParse({}).success, false);
    assert.equal(SalvageDuplicatesSchema.safeParse({ ...mutation, rarities: [] }).success, false);
    assert.equal(
      SalvageDuplicatesSchema.safeParse({ ...mutation, rarities: ['H', 'L'], previewDigests: digests('H', 'L') })
        .success,
      true,
    );
    assert.equal(SalvageDuplicatesSchema.safeParse({ ...mutation, rarities: ['E', 'INVALID'] }).success, false);
    assert.equal(SalvageDuplicatesSchema.safeParse({ ...mutation, rarities: ['SSR'] }).success, false);

    assert.equal(OpenPackSchema.safeParse({ ...submission, packId: 'base' }).success, true);
    assert.equal(
      CraftPackSchema.safeParse({
        ...mutation,
        basePackId: 'base',
        slotId: 42,
        expectedCostShards: 260,
        packId: 'gold_legend',
      }).success,
      true,
    );
    assert.equal(
      CraftPackSchema.safeParse({ ...mutation, basePackId: 'base', slotId: 42, expectedCostShards: 260, packId: '' })
        .success,
      false,
    );

    const search = extractGenericSearchText([
      '宇佐见莲子',
      {
        quoteText: '今晚去月面散步吧',
        partnerAvatarPath: 'm_demo.webp',
        partnerUin: 'm_secret_uin',
        mediaFile: 'sticker.gif',
      },
    ]);
    assert.equal(search.includes('今晚去月面散步吧'), true);
    assert.equal(search.includes('m_demo.webp'), false);
    assert.equal(search.includes('m_secret_uin'), false);
    assert.equal(search.includes('sticker.gif'), false);
  });

  it('validates Touhou character, co-op Last Word spell, 4-voice commentary quartet, Easter eggs, and theme BGM', () => {
    assert.equal(
      touhouArchiveSchema.safeParse({
        featuredCommentaryStyle: 'invalid_voice',
      }).success,
      false,
    );
    assert.equal(
      touhouArchiveSchema.safeParse({
        commentaries: { hifuu: '' },
      }).success,
      false,
    );

    const validBundle = {
      schemaVersion: '4.0' as const,
      systemId: TOUHOU_SYSTEM_ID,
      generatedAt: '2026-12-11T00:00:00+08:00',
      groupCode: 'hifuu',
      members: [
        { uin: 'm_renko', displayName: '宇佐见莲子' },
        { uin: 'm_maribel', displayName: '玛艾露贝莉' },
      ],
      packs: [
        {
          id: 'base',
          name: '幻想乡常驻符卡包',
          shelf: 'base',
          cardsPerPack: 5,
          weights: { E: 4800, N: 3850, H: 1260, L: 90 },
          starterQuantity: 12,
          isFreeBase: true,
        },
      ],
      cards: [
        {
          id: 'char_m_renko',
          serial: 1,
          kind: 'character',
          memberUin: 'm_renko',
          name: '宇佐见莲子',
          subtitle: '星辰测时者',
          summary: '看一眼星空就能报出时刻的秘封社员。',
          rarity: 'H',
          score: 162,
          tags: ['秘封俱乐部', '夜猫子'],
          archive: {
            zunTitle: '仰望星海的境界测时者',
            species: '人类 / 大学生',
            ability: '拥有看见星星就知道时间、看见月亮就知道地点程度的能力',
            dangerLevel: '低',
            humanFriendship: '极高',
            location: '京都的深夜咖啡馆',
            spellCardCount: 4,
            featuredCommentaryStyle: 'akyuu',
            commentaries: {
              hifuu: '梅莉：莲子，你又把群里的聊天记录画成星图了吗？',
              akyuu: '根据稗田家最新整理，这位观测者对凌晨三点的群聊活跃度有着惊人直觉。',
              omikuji: '大半夜不睡觉看星星，小心明天赛钱箱前打瞌睡。',
              omikujiFortune: '大吉',
              zun: '深夜喝着冰啤酒仰望星空，确实很容易冒出奇怪的灵感呢。',
            },
            easterEgg: {
              title: '秘封俱乐部观测记录',
              referenceWork: '《莲台野夜行》',
              note: '捏他自秘封俱乐部经典设定。',
            },
            themeBgm: {
              title: '卫星咖啡馆的凌晨四点 ～ Starry Chatlog',
              subtitle: 'Theme of Renko',
              note: '带有一点微醺和深夜群聊余韵的曲子。',
            },
          },
        },
        {
          id: 'spell_coop_001',
          serial: 2,
          kind: 'spell',
          memberUin: 'm_renko',
          coOwnerUins: ['m_maribel'],
          name: '终符「卫星咖啡馆的凌晨四点」',
          subtitle: '莲子 & 梅莉 协力符卡',
          summary: '两人凌晨四点同时在线触发的境界暴走。',
          rarity: 'L',
          score: 192,
          tags: ['协力符卡', '秘封彩蛋'],
          archive: {
            spellPrefix: '终符',
            spellName: '卫星咖啡馆的凌晨四点',
            isLastWord: true,
            ownerAliases: [
              { uin: 'm_renko', name: '宇佐见莲子' },
              { uin: 'm_maribel', name: '玛艾露贝莉' },
            ],
            dialogue: [
              { sender: '宇佐见莲子', text: '凌晨四点半，今天的境界波动格外清晰呢。' },
              { sender: '玛艾露贝莉', text: '与其观测结界，不如先把作业写完吧？', isHighlight: true },
            ],
            spellBonus: '1,200,000',
            spellHistory: '03/19',
            featuredCommentaryStyle: 'omikuji',
            commentaries: {
              hifuu: '莲子：你看，四点半的群聊流速比京都的星空还密呢。',
              akyuu: '极罕见的双人协力终符，记录于秘封档案馆核心卷宗。',
              omikuji: '两个熬夜修仙的家伙，签文给你个大吉赶紧去睡觉。',
              omikujiFortune: '大吉',
              zun: '两个人一边斗嘴一边喝麦酒的感觉非常棒，这也是终符的魅力吧。',
            },
            easterEgg: {
              referenceWork: '《卫星咖啡馆的露台》',
              note: '双人协力终符致敬秘封俱乐部经典专辑。',
            },
            incidentChronicle: '某日凌晨四点引发的深夜长聊异变，史称「咖啡馆夜话异变」。',
            records: [{ label: '参与连击', value: '42 楼' }],
          },
        },
      ],
      achievements: [
        {
          id: 'ach_1',
          rule: { type: 'pulls_gte', count: 1 },
          title: '初入档案馆',
          description: '完成首次抽卡',
          rewardPackId: 'base',
          rewardPackCount: 3,
          rewardShards: 30,
        },
      ],
    };

    const parsed = SeedBundleSchema.parse(validBundle);
    assert.equal(parsed.schemaVersion, '4.0');
    assert.equal(parsed.systemId, TOUHOU_SYSTEM_ID);
    assert.equal(parsed.cards.length, 2);
    assert.equal(parsed.achievements[0]?.rewardPackCount, 3);

    const weights = { E: 2, N: 1 };
    const stats = { validMsgs: 10 };
    const rule = { type: 'pulls_gte', count: 1 };
    const records = SeedBundleSchema.parse({
      ...validBundle,
      packs: [{ ...validBundle.packs[0], weights }],
      achievements: [{ ...validBundle.achievements[0], rule }],
    });
    assert.deepEqual(records.packs[0]?.weights, weights);
    assert.throws(() =>
      SeedBundleSchema.parse({
        ...validBundle,
        members: [{ ...validBundle.members[0], stats }, ...validBundle.members.slice(1)],
      }),
    );
    assert.deepEqual(records.achievements[0]?.rule, rule);

    // Reject 5-tier weights tuple under the active 4-tier Touhou system
    const bad5WeightPack = {
      ...validBundle,
      packs: [{ ...validBundle.packs[0]!, weights: [4800, 3100, 1650, 380, 70] }],
    };
    assert.equal(SeedBundleSchema.safeParse(bad5WeightPack).success, false);
  });

  it('keeps a whole grapheme at the print boundary or leaves it for the complete archive', () => {
    for (const cluster of ['𠮷', '🇨🇳', '👩🏻‍🚀', 'e\u0301', '👨‍👩‍👧‍👦']) {
      const fits = '甲'.repeat(PRINT_EXCERPT_UNITS - cluster.length) + cluster;
      assert.equal(getPrintExcerpt(fits), fits);
      assert.equal(getPrintExcerpt(`${fits}乙`), fits);
      for (let crossing = 1; crossing < cluster.length; crossing++) {
        const prefix = '月'.repeat(PRINT_EXCERPT_UNITS - crossing);
        assert.equal(getPrintExcerpt(`${prefix + cluster}星`), prefix);
      }
    }
  });

  it('sanitizes control chars, Bidi spoofing, zero-width fillers, and Zalgo while preserving CJK/JP/EN & Emoji ZWJ', () => {
    // Strip C0/C1 control chars, Bidi RLO (\u202E), ZWSP/BOM/Hangul filler
    assert.equal(sanitizeDisplayText('\u202E\u200B宇佐见\u0000\u0007莲子\uFEFF\u3164\u00AD\u2066'), '宇佐见莲子');
    // Invisible-only strings fall back cleanly
    assert.equal(sanitizeDisplayText('\u200B\u200C\u3164\u3000 \t\n', { fallback: '无名群友' }), '无名群友');
    // Preserve valid Emoji ZWJ ligatures while stripping dangling ZWJ around normal text
    assert.equal(sanitizeDisplayText('家庭 👨‍👩‍👧‍👦 与 🏳️‍🌈 正常\u200D文本'), '家庭 👨‍👩‍👧‍👦 与 🏳️‍🌈 正常文本');
    // Cap Zalgo combining marks to at most 2 per base char while preserving normal diacritics/kana
    const zalgo = `Z${'\u0301'.repeat(25)}a${'\u0327'.repeat(18)}lgo ｶﾞｷﾞｸﾞｹﾞｺﾞ café`;
    const cleanZalgo = sanitizeDisplayText(zalgo);
    assert.equal(cleanZalgo.includes('Z\u0301\u0301a\u0327\u0327lgo'), true);
    assert.equal(cleanZalgo.includes('café'), true);
    assert.equal(cleanZalgo.length < 40, true);
    // Single-line collapses newlines; multiline preserves paragraphs and collapses 3+ blank lines
    const spaces = ' '.repeat(40_000);
    assert.equal(sanitizeDisplayText('第一行\n\n\t第二行'), '第一行 第二行');
    assert.equal(
      sanitizeDisplayText(` 甲${spaces}乙 \t\u0085  \u3000丙\u2028\u2029 \n丁 \r\n`, { multiline: true }),
      `甲${spaces}乙\n丙\n\n丁`,
    );
    assert.equal(sanitizeDisplayText('第一段\r\n\r\n\r\n\r\n第二段', { multiline: true }), '第一段\n\n第二段');
    // Monogram handles astral CJK, emoji, ZWJ emoji, and invisible-only inputs without broken UTF-16 surrogates
    assert.equal(getDisplayMonogram('🌸樱花'), '🌸');
    assert.equal(getDisplayMonogram('👨‍👩‍👧‍👦家庭'), '👨‍👩‍👧‍👦');
    assert.equal(getDisplayMonogram('𠮷野家'), '𠮷');
    assert.equal(getDisplayMonogram('🇨🇳字'), '🇨🇳');
    assert.equal(getDisplayMonogram(' '), '');
    assert.equal(getDisplayMonogram('\u200B\u3164  ', '秘'), '秘');
  });
});

describe('Pluggable CardSystemSpec: Custom 5-tier system decoupling proof', () => {
  const CUSTOM_5TIER_SYSTEM: CardSystemSpec = {
    id: 'custom-five-tier-v1',
    name: '自定义五阶体系示例',
    rarities: [
      {
        code: 'C',
        xpCharge: 1,
        salvageShards: 1,
        baseWeightStart: 6000,
        baseWeightFull: 4600,
        defaultSalvage: true,
        isHighRarity: false,
        luckWeight: 0,
      },
      {
        code: 'U',
        xpCharge: 2,
        salvageShards: 3,
        baseWeightStart: 2800,
        baseWeightFull: 3100,
        defaultSalvage: true,
        isHighRarity: false,
        luckWeight: 0,
      },
      {
        code: 'R',
        xpCharge: 4,
        salvageShards: 10,
        baseWeightStart: 1000,
        baseWeightFull: 1750,
        defaultSalvage: true,
        isHighRarity: false,
        luckWeight: 0,
      },
      {
        code: 'SR',
        xpCharge: 8,
        salvageShards: 35,
        baseWeightStart: 180,
        baseWeightFull: 450,
        defaultSalvage: false,
        isHighRarity: true,
        luckWeight: 1,
      },
      {
        code: 'EX',
        xpCharge: 15,
        salvageShards: 100,
        baseWeightStart: 20,
        baseWeightFull: 100,
        defaultSalvage: false,
        isHighRarity: true,
        luckWeight: 3,
      },
    ],
    kinds: [
      {
        id: 'unit',
        searchAliases: ['角色卡', '角色'],
        defaultIsMemberCard: true,
      },
    ],
    pity: {
      softTier: 3,
      softThreshold: 20,
      hardTier: 4,
      hardThreshold: 65,
    },
  };

  it('runs 5-tier probability math, lookup tables, and Zod validation with zero engine edits', () => {
    const lookup = createCardSystemLookup(CUSTOM_5TIER_SYSTEM);
    assert.deepEqual(lookup.rarityCodes, ['C', 'U', 'R', 'SR', 'EX']);
    assert.deepEqual(lookup.highRarityCodes, ['SR', 'EX']);
    assert.deepEqual(lookup.defaultSalvageRarities, ['C', 'U', 'R']);
    assert.equal(lookup.maxTier, 4);

    const lv1 = computeLevelWeights(1, undefined, CUSTOM_5TIER_SYSTEM);
    const lv80 = computeLevelWeights(80, undefined, CUSTOM_5TIER_SYSTEM);
    assert.equal(lv1.length, 5);
    assert.ok(lv1[3]! < lv80[3]!);
    assert.ok(lv1[4]! < lv80[4]!);

    const lockedHigh = computeLevelWeights(120, [0, 0, 0, 8800, 1200], CUSTOM_5TIER_SYSTEM);
    assert.deepEqual(lockedHigh, [0, 0, 0, 0.88, 0.12]);

    const due = { level: LEVEL_REFERENCE, pitySoft: 19, pityHard: 64 };
    const five = planPackTiers(due, [1, 1, 1, 1, 1], [1, 1, 0, 0, 1], CUSTOM_5TIER_SYSTEM)!;
    assert.deepEqual(averagePackOdds(five, 1), [0, 0, 0, 0, 1]);
    const record = {
      id: 'a',
      serial: 1,
      kind: 'unit',
      memberUin: 'a',
      name: 'Test',
      rarity: 'EX',
      score: 1,
      archive: { custom: 123 },
    };
    const custom = z.strictObject({ custom: z.number().optional() }).default({});
    const customCard = createSeedCardSchema(CUSTOM_5TIER_SYSTEM, custom);
    assert.deepEqual(customCard.parse(record).archive.custom, record.archive.custom);
    assert.equal(customCard.safeParse({ ...record, archive: { other: 1 } }).success, false);
    assert.equal(
      createSeedCardSchema(ACTIVE_CARD_SYSTEM, touhouArchiveSchema).safeParse({
        ...record,
        rarity: 'E',
        kind: 'character',
      }).success,
      false,
    );
    const CustomBundleSchema = createSeedBundleSchema(CUSTOM_5TIER_SYSTEM, custom);
    const CustomSalvageSchema = createSalvageDuplicatesSchema(CUSTOM_5TIER_SYSTEM);
    assert.equal(
      CustomSalvageSchema.safeParse({ ...mutation, rarities: ['C', 'U'], previewDigests: digests('C', 'U') }).success,
      true,
    );
    assert.equal(CustomSalvageSchema.safeParse({ ...mutation, rarities: ['L'] }).success, false);
    assert.equal(
      CustomBundleSchema.safeParse({
        schemaVersion: '4.0',
        systemId: 'custom-five-tier-v1',
        generatedAt: '2026-12-11T00:00:00+08:00',
        groupCode: 'demo',
        members: [{ uin: 'm_1', displayName: 'Test' }],
        packs: [
          {
            id: 'base',
            name: 'Base',
            shelf: 'base',
            cardsPerPack: 5,
            weights: { C: 4600, U: 3100, R: 1750, SR: 450, EX: 100 },
            starterQuantity: 2,
            isFreeBase: true,
          },
        ],
        cards: [{ id: 'c_1', serial: 1, kind: 'unit', memberUin: 'm_1', name: 'Test', rarity: 'EX', score: 180 }],
      }).success,
      true,
    );
  });
});

const line = (time: string) => ({ dialogue: [{ sender: 'A', text: 'B', time }] });

describe('@hifuu/shared archive dates and commentary validation', () => {
  it('keeps calendar dates, absolute instants and dialogue clocks unambiguous', () => {
    for (const occurredAt of ['1970-01-01T00:08:00+08:00', '2026-12-10T20:05:09Z', '2024-02-29']) {
      assert.equal(touhouArchiveSchema.parse({ occurredAt }).occurredAt, occurredAt);
      assert.ok(touhouArchiveSchema.safeParse(line(occurredAt)).success);
    }
    for (const time of ['00:00', '23:59:58.120']) {
      assert.ok(touhouArchiveSchema.safeParse(line(time)).success);
      assert.ok(!touhouArchiveSchema.safeParse({ occurredAt: time }).success);
    }
    for (const time of [
      '24:00',
      '2026-02-30',
      '2026-02-30T00:00:00Z',
      '1234567890',
      '2000-01-01T12:00',
      '2026-12-10T20:05:09Z extra',
      '1970年01月01日 · 00:08:00(UTC+8)',
    ]) {
      assert.ok(!touhouArchiveSchema.safeParse(line(time)).success, time);
      assert.ok(!touhouArchiveSchema.safeParse({ occurredAt: time }).success, time);
    }
    assert.ok(!touhouArchiveSchema.safeParse({ occurredAt: 946684800 }).success);
  });

  it('keeps a single commentary source and rejects disconnected or empty selections', () => {
    const voices = { akyy: 'invalid' };
    const source = { commentaries: { hifuu: '一条评注' }, featuredCommentaryStyle: 'hifuu' };
    assert.deepEqual(touhouArchiveSchema.parse(source), source);
    for (const invalid of [
      { commentaries: voices },
      { commentaries: {} },
      { commentaries: { zun: '\u200B' } },
      { ...source, featuredCommentaryStyle: 'zun' },
      { ...source, featuredCommentary: '复制的旧评注' },
      { ...source, featuredFortune: '末吉' },
      { commentaries: { omikujiFortune: '末吉', akyuu: '评注' } },
      { extendedDialogue: [] },
      { dialogue: [{ sender: '阿甲', text: '正文', avatarUrl: '/avatars/custom.webp' }] },
    ])
      assert.equal(touhouArchiveSchema.safeParse(invalid).success, false);
    assert.ok(touhouArchiveSchema.safeParse({ commentaries: { omikuji: '签文', omikujiFortune: '大吉' } }).success);
  });
});

it('the shared short-code alphabet allows uniform byte masking and one canonical copy code', () => {
  const size = CARD_CODE_ALPHABET.length;
  assert.equal(new Set(CARD_CODE_ALPHABET).size, size);
  assert.ok(size > 1 && size <= 256 && (size & (size - 1)) === 0);
  const compact = CARD_INSTANCE_CODE_EXAMPLE.toLowerCase().replace('-', '');
  assert.equal(normalizeCardInstanceCode(compact), CARD_INSTANCE_CODE_EXAMPLE);
  assert.equal(normalizeCardInstanceCode(`${compact}X`), null);
  assert.equal(normalizeCardInstanceCode(`${compact.slice(0, -1)}!`), null);
});
