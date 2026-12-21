import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { testReply } from './reply.js';
import { ACTIVE_CARD_SYSTEM, SEED_VERSION, type Rarity, type SeedBundle } from '@hifuu/shared';

function makeQuartet(topic: string, fortune = '中吉') {
  return {
    hifuu: `莲子：${topic}这段记录，梅莉你快看！`,
    akyuu: `求闻史纪收录：${topic}。`,
    omikuji: `${fortune} · ${topic}，记得往赛钱箱多投点。`,
    omikujiFortune: fortune,
    zun: `聊到${topic}的时候，来一杯冰啤酒最合适了。`,
  };
}

export function buildSyntheticSeedBundle(): SeedBundle {
  const members: SeedBundle['members'] = [
    {
      uin: 'm_aaaaaaaa0001',
      displayName: '宇佐见莲子',
      role: 'member',
      isBot: false,
      avatarPath: 'm_aaaaaaaa0001.webp',
    },
    {
      uin: 'm_aaaaaaaa0002',
      displayName: '玛艾露贝莉',
      role: 'admin',
      isBot: false,
      avatarPath: 'm_aaaaaaaa0002.webp',
    },
    {
      uin: 'm_aaaaaaaa0003',
      displayName: '旧史旅人',
      role: 'former',
      isBot: false,
      avatarPath: 'm_aaaaaaaa0003.webp',
    },
    {
      uin: 'm_aaaaaaaa0004',
      displayName: '馆藏观测灵',
      role: 'member',
      isBot: true,
      avatarPath: 'm_aaaaaaaa0004.webp',
    },
    {
      uin: 'm_aaaaaaaa0005',
      displayName: '星象记录员',
      role: 'member',
      isBot: false,
      avatarPath: 'm_aaaaaaaa0005.webp',
    },
  ];

  const rarities: Rarity[] = ['E', 'N', 'H', 'L'];
  const scores: Record<string, number> = { E: 95, N: 120, H: 158, L: 185 };

  const cards: SeedBundle['cards'] = [
    {
      id: 'member_m_aaaaaaaa0001',
      serial: 1,
      kind: 'character',
      isMemberCard: true,
      memberUin: 'm_aaaaaaaa0001',
      name: '宇佐见莲子',
      subtitle: '星辰测时者',
      summary: '看一眼星空就能报出时刻的秘封社员。',
      rarity: 'H',
      score: 158,
      tags: ['常驻活跃', '夜猫子', '表情达人'],
      unlockHint: '她习惯在夜里抬头看表。',
      eventId: 'observatory',
      archive: {
        zunTitle: '仰望星海的境界测时者',
        species: '人类 / 大学生',
        ability: '拥有看见星星就知道时间程度的能力',
        dangerLevel: '低',
        humanFriendship: '极高',
        location: '京都的深夜咖啡馆',
        spellCardCount: 9,
        quoteText: '今晚去月面散步吧',
        occurredAt: '2026-10-01T22:15:00+08:00',
        featuredCommentaryStyle: 'akyuu',
        commentaries: {
          hifuu: '梅莉：莲子又在算星图了。',
          akyuu: '求闻史纪记载的秘封社员。',
          omikuji: '宜夜观天象。',
          omikujiFortune: '中吉',
          zun: '夜晚散步配啤酒最棒了。',
        },
        easterEgg: {
          title: '秘封观测者',
          referenceWork: '《莲台野夜行》',
          note: '夜晚观星测时的经典设定。',
        },
        dialogue: [{ sender: '梅莉', text: '今夜的星图', avatarPath: 'm_aaaaaaaa0002.webp' }],
      },
    },
    {
      id: 'member_m_aaaaaaaa0002',
      serial: 2,
      kind: 'character',
      isMemberCard: true,
      memberUin: 'm_aaaaaaaa0002',
      name: '玛艾露贝莉',
      subtitle: '境界窥视者',
      summary: '总能在梦境深处看见竹林与神社的秘封社员。',
      rarity: 'L',
      score: 186,
      tags: ['管理组', '高光常客', '长文输出'],
      archive: {
        zunTitle: '窥视梦境结界的秘封少女',
        species: '人类 / 境界观测者',
        ability: '拥有看见境界程度的能力',
        dangerLevel: '中',
        humanFriendship: '高',
        location: '现实与梦境的缝隙',
        spellCardCount: 9,
        quoteText: '星海孤本只在此处留存',
        occurredAt: '2026-10-02T01:40:00+08:00',
        featuredCommentaryStyle: 'hifuu',
        commentaries: makeQuartet('境界窥视', '大吉'),
        easterEgg: {
          referenceWork: '《梦违科学世纪》',
          note: '境界的另一侧似乎连着幻想乡。',
        },
        themeBgm: {
          title: '梦境与现世的茶会 ～ Border Archive',
          note: '带着轻微梦幻感的秘封主题曲。',
        },
      },
    },
    {
      id: 'member_m_aaaaaaaa0003',
      serial: 3,
      kind: 'character',
      isMemberCard: true,
      memberUin: 'm_aaaaaaaa0003',
      name: '旧史旅人',
      subtitle: '远行旧影',
      summary: '留在秘封旧卷中的历史身影。',
      rarity: 'N',
      score: 128,
      tags: ['高光常客'],
      eventId: 'observatory',
      archive: {
        zunTitle: '远行旧卷的留影者',
        species: '前群友 / 史书旧影',
        ability: '拥有在旧日聊天记录中反复被后人提及程度的能力',
        quoteText: '山水有相逢',
        commentaries: { akyuu: '虽已远行，旧日记录仍保存于馆藏之中。' },
      },
    },
    {
      id: 'member_m_aaaaaaaa0004',
      serial: 4,
      kind: 'character',
      isMemberCard: true,
      memberUin: 'm_aaaaaaaa0004',
      name: '馆藏观测灵',
      subtitle: '赛博守夜灵',
      summary: '驻守档案馆的赛博灵体。',
      rarity: 'L',
      score: 184,
      tags: ['馆藏灵体', '常驻活跃'],
      archive: {
        zunTitle: '永不下线的电子式神',
        species: '式神 / 赛博灵体',
        ability: '拥有全天候秒回群友指令程度的能力',
        quoteText: '今日运势大吉',
        featuredCommentaryStyle: 'omikuji',
        commentaries: makeQuartet('全天候式神值守', '大吉'),
        easterEgg: {
          note: '24 小时永不掉线的赛博守夜人。',
        },
      },
    },
    {
      id: 'member_m_aaaaaaaa0005',
      serial: 5,
      kind: 'character',
      isMemberCard: true,
      memberUin: 'm_aaaaaaaa0005',
      name: '星象记录员',
      subtitle: '静默观星客',
      summary: '低调潜水记录星象的馆员。',
      rarity: 'E',
      score: 94,
      tags: ['潜水观察', '日常冒泡'],
      archive: {
        zunTitle: '静默观星的潜水众',
        species: '人类 / 潜水员',
        ability: '拥有在最恰当的时机冒出一个表情包程度的能力',
        quoteText: '今晚云层很薄',
        commentaries: { zun: '安安静静在角落喝茶看大家聊天也不错嘛。' },
      },
    },
    // Multi-owner co-op spell card belonging simultaneously to Renko & Maribel
    {
      id: 'coop_hifuu_club',
      serial: 6,
      kind: 'spell',
      isMemberCard: false,
      memberUin: 'm_aaaaaaaa0001',
      coOwnerUins: ['m_aaaaaaaa0002'],
      name: '秘符「秘封俱乐部深夜茶会」',
      subtitle: '莲子 & 梅莉 协力',
      summary: '两人共同署名的协力符卡名场面。',
      rarity: 'H',
      score: 164,
      mediaPath: 'meme_fixture.webp',
      tags: ['协力符卡', '常驻活跃', '高光常客'],
      archive: {
        spellPrefix: '秘符',
        spellName: '秘封俱乐部深夜茶会',
        dialogue: [
          { sender: '宇佐见莲子', text: '深夜的红茶配星图刚刚好。', avatarPath: 'm_aaaaaaaa0001.webp' },
          {
            sender: '玛艾露贝莉',
            text: '这可是我们两个人的专属协力符卡！',
            avatarPath: 'm_aaaaaaaa0002.webp',
            isHighlight: true,
          },
        ],
        spellBonus: '640,000',
        spellHistory: '12/18',
        featuredCommentaryStyle: 'hifuu',
        commentaries: {
          hifuu: '莲子 & 梅莉：这可是我们两个人的专属协力卡！',
          akyuu: '双人协力发动的珍贵茶会符卡。',
          omikuji: '半夜喝茶容易失眠，不过签运不错。',
          omikujiFortune: '大吉',
          zun: '深夜茶会要是换成啤酒会更有氛围吧。',
        },
      },
    },
  ];

  // Add spell cards (quote & meme modes) across all 4 Touhou rarities so every pack filter & tier has candidates
  let serial = 7;
  for (const mode of ['quote', 'meme'] as const) {
    for (const rarity of rarities) {
      for (let idx = 1; idx <= 2; idx++) {
        const seq = 2000 + serial;
        const ownerUin = idx === 1 ? 'm_aaaaaaaa0001' : 'm_aaaaaaaa0002';
        const ownerName = idx === 1 ? '宇佐见莲子' : '玛艾露贝莉';
        cards.push({
          id: `spell_${mode}_${seq}`,
          serial,
          kind: 'spell',
          isMemberCard: false,
          memberUin: ownerUin,
          name: `${mode === 'meme' ? '图符' : '言符'}「${mode === 'meme' ? '表情咏唱' : '日常茶话'}${rarity}${idx}」`,
          subtitle: ownerName,
          summary: `秘封俱乐部第${serial}次茶话记录`,
          rarity,
          score: scores[rarity] ?? 100,
          mediaPath: mode === 'meme' ? 'meme_fixture.webp' : null,
          tags: ['常驻活跃', '夜猫子', '表情达人', '高光常客', '长文输出', '管理组', '日常冒泡'],
          archive: {
            spellPrefix: mode === 'meme' ? '图符' : '言符',
            spellName: `${mode === 'meme' ? '表情咏唱' : '日常茶话'}${rarity}${idx}`,
            isLastWord: rarity === 'L' && idx === 2,
            quoteText: `秘封俱乐部第${serial}次茶话记录`,
            chantCount: mode === 'meme' ? 12 + serial : undefined,
            occurredAt: '2026-11-10',
            commentaries: { akyuu: `秘封俱乐部第${serial}次茶话记录的简要评注。` },
          },
        });
        serial++;
      }
    }
  }

  const packs: SeedBundle['packs'] = [
    {
      id: 'base',
      starterQuantity: 12,
      name: '基础卡包',
      description: '常驻补给包，随时间自动恢复库存。',
      shelf: 'base',
      cardsPerPack: 5,
      weights: { E: 4800, N: 3850, H: 1260, L: 90 },
      filter: {},
      isFreeBase: true,
    },
    {
      id: 'normal_scenes',
      starterQuantity: 3,
      name: '专属符卡包',
      description: '专属符卡与名场面合集。',
      shelf: 'normal',
      cardsPerPack: 5,
      weights: { E: 4600, N: 3900, H: 1380, L: 120 },
      filter: { kinds: ['spell'] },
      isFreeBase: false,
    },
    {
      id: 'normal_meme',
      starterQuantity: 0,
      name: '表情整活包',
      description: '整活主题包。',
      shelf: 'normal',
      cardsPerPack: 5,
      weights: { E: 4600, N: 3900, H: 1380, L: 120 },
      filter: { tags: ['表情达人'] },
      isFreeBase: false,
    },
    {
      id: 'blue_active',
      starterQuantity: 0,
      name: '常驻熟面孔包',
      description: '必出 Normal 及以上。',
      shelf: 'blue',
      cardsPerPack: 5,
      weights: { E: 0, N: 8100, H: 1750, L: 150 },
      filter: {},
      isFreeBase: false,
    },
    {
      id: 'purple_moments',
      starterQuantity: 0,
      name: '群史符卡高阶包',
      description: '必出 Hard 或 Lunatic 专属符卡。',
      shelf: 'purple',
      cardsPerPack: 3,
      weights: { E: 0, N: 0, H: 9200, L: 800 },
      filter: { kinds: ['spell'] },
      isFreeBase: false,
    },
    {
      id: 'purple_star',
      starterQuantity: 0,
      name: '高光风云包',
      description: '必出 Hard 或 Lunatic 高光卡。',
      shelf: 'purple',
      cardsPerPack: 3,
      weights: { E: 0, N: 0, H: 9200, L: 800 },
      filter: {},
      isFreeBase: false,
    },
    {
      id: 'gold_legend',
      starterQuantity: 0,
      name: '境界终符包',
      description: '必出 Hard 或 Lunatic。',
      shelf: 'gold',
      cardsPerPack: 1,
      weights: { E: 0, N: 0, H: 8800, L: 1200 },
      filter: {},
      isFreeBase: false,
    },
    {
      id: 'special_bond',
      starterQuantity: 1,
      name: '缘分加成包',
      description: '按社交羁绊加权。',
      shelf: 'special',
      cardsPerPack: 3,
      weights: { E: 3600, N: 4400, H: 1820, L: 180 },
      filter: { bondWeighted: true },
      isFreeBase: false,
    },
    {
      id: 'special_keyword',
      starterQuantity: 1,
      name: '关键词许愿包',
      description: '按关键词定向寻觅。',
      shelf: 'special',
      cardsPerPack: 3,
      weights: { E: 4200, N: 4500, H: 1240, L: 60 },
      filter: { keywordSearch: true },
      isFreeBase: false,
    },
  ];

  const achievements: SeedBundle['achievements'] = [
    {
      id: 'ach_first_pull',
      title: '初入档案馆',
      description: '完成首次抽卡。',
      icon: 'playing_cards',
      rule: { type: 'pulls_gte', count: 1 },
      rewardPackId: 'normal_meme',
      rewardPackCount: 3,
      rewardShards: 30,
    },
    {
      id: 'ach_bots_1',
      title: '灵体观测者',
      description: '点亮 1 位馆藏灵体。',
      icon: 'auto_awesome',
      rule: { type: 'collect_bots', count: 1 },
      rewardPackId: 'gold_legend',
      rewardPackCount: 2,
      rewardShards: 200,
    },
  ];

  return {
    schemaVersion: SEED_VERSION,
    systemId: ACTIVE_CARD_SYSTEM.id,
    generatedAt: '2026-12-11T00:00:00+08:00',
    groupCode: 'hifuu',
    members,
    packs,
    cards,
    bonds: [
      {
        uinA: 'm_aaaaaaaa0001',
        uinB: 'm_aaaaaaaa0002',
        weight: 180,
      },
    ],
    keywords: [
      // Lunatic-only keyword used to verify anti-exploit tier locking in special_keyword!
      { keyword: '星海孤本', cardId: 'member_m_aaaaaaaa0002' },
      { keyword: '茶话', cardId: 'spell_quote_2007' },
    ],
    achievements,
  };
}

// 1x1 valid WebP fixture bytes for avatar & meme endpoint testing
const TINY_WEBP_BYTES = Buffer.from('524946461a000000574542505650384c0d0000002f00000010071011118888fe0700', 'hex');

export function writeSyntheticMedia(root: string, seed = buildSyntheticSeedBundle()) {
  const avatarsDir = path.join(root, 'avatars');
  const memesDir = path.join(root, 'memes');
  fs.mkdirSync(avatarsDir, { recursive: true });
  fs.mkdirSync(memesDir, { recursive: true });
  for (const m of seed.members) {
    if (m.avatarPath) {
      fs.writeFileSync(path.join(avatarsDir, m.avatarPath), TINY_WEBP_BYTES);
    }
  }
  fs.writeFileSync(path.join(memesDir, 'meme_fixture.webp'), TINY_WEBP_BYTES);
}

export interface CatalogFixture {
  seed: SeedBundle;
  writeMedia: (dir: string) => void;
}

export async function createIsolatedTestContext(
  opts: { groupPasscode?: string; catalog?: CatalogFixture; production?: boolean } = {},
) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hifuu-server-test-'));
  const dbPath = path.join(tmpDir, 'gacha.sqlite');
  const avatarsDir = path.join(tmpDir, 'avatars');
  const memesDir = path.join(tmpDir, 'memes');
  fs.mkdirSync(avatarsDir, { recursive: true });
  fs.mkdirSync(memesDir, { recursive: true });

  const seed = opts.catalog?.seed ?? buildSyntheticSeedBundle();
  if (opts.catalog) opts.catalog.writeMedia(tmpDir);
  else writeSyntheticMedia(tmpDir, seed);

  process.env.NODE_ENV = opts.production ? 'production' : 'test';
  process.env.APP_ORIGIN = 'https://archive.example.test';
  process.env.DATABASE_PATH = dbPath;
  process.env.AVATARS_DIR = avatarsDir;
  process.env.MEMES_DIR = memesDir;
  process.env.GROUP_PASSCODE = opts.groupPasscode ?? '';

  const clientMod = await import('../../src/db/client.js');
  const appMod = await import('../../src/app.js');
  const schemaMod = await import('../../src/db/schema.js');
  const { importSeedBundle } = await import('../../src/db/import-bundle.js');
  await importSeedBundle(seed);
  const app = await appMod.createApp();

  const players = new Map<string, string>();

  async function apiJson(reqPath: string, init: RequestInit & { cookie?: string; json?: unknown } = {}) {
    const headers = new Headers(init.headers);
    if (init.cookie) headers.set('cookie', init.cookie);
    let bodyPayload = init.body;
    if (init.json !== undefined) {
      headers.set('content-type', 'application/json');
      bodyPayload = JSON.stringify(init.json);
    }
    const res = await app.request(reqPath, {
      ...init,
      headers,
      body: bodyPayload,
    });
    const cookie = res.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const reply = testReply(res, cookie, await res.json());
    if (reqPath === '/api/auth/login' && res.ok && cookie) {
      players.set(cookie, reply.read('login').user.uin);
    }
    return reply;
  }

  function submit(route: string, init: Parameters<typeof apiJson>[1] = {}) {
    return apiJson(route, {
      ...init,
      method: 'POST',
      json: {
        requestId: crypto.randomUUID(),
        expectedUserUin: players.get(init.cookie ?? ''),
        ...(init.json as object),
      },
    });
  }

  async function createPlayer(nickname: string) {
    const reply = await apiJson('/api/auth/login', {
      method: 'POST',
      json: { nickname, pin: '2468', allowCreate: true, groupPasscode: opts.groupPasscode },
    });
    const { status, cookie } = reply;
    if (status !== 200 || !cookie) throw new Error(`Synthetic login failed (${status})`);
    return { cookie, userUin: reply.read('login').user.uin };
  }

  async function mintCopies(userUin: string, cardId: string, count: number) {
    const { createMintBatchTx } = await import('../../src/services/card-inventory.js');
    return clientMod.sqlite
      .transaction(() => {
        const mint = createMintBatchTx(userUin);
        return Array.from({ length: count }, (_, index) => mint(cardId, index + 1).instanceCode);
      })
      .immediate();
  }

  async function salvageInput(cookie: string, rarities: string[]) {
    const reply = await apiJson('/api/market', { cookie });
    const selected = reply.read('market').salvagePreview.filter(({ rarity }) => rarities.includes(rarity));
    return { rarities, previewDigests: Object.fromEntries(selected.map(({ rarity, digest }) => [rarity, digest])) };
  }

  async function cleanup() {
    await app.dispose();
    clientMod.sqlite.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return {
    app,
    db: clientMod.db,
    sqlite: clientMod.sqlite,
    schema: schemaMod,
    seed,
    tmpDir,
    apiJson,
    submit,
    createPlayer,
    mintCopies,
    salvageInput,
    cleanup,
  };
}
