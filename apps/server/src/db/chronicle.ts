import {
  enclosureSize,
  type Anomaly,
  type PackAppearance,
  type PackFilterRule,
  type SeedBundle,
  type ShelfTier,
} from '@hifuu/shared';

// Optional edition preset. No player identities, private text or media here.
type Pack = SeedBundle['packs'][number];
type Cover = NonNullable<PackAppearance['illustration']>;
const ordinary = { E: 4780, N: 3850, H: 1260, L: 110 };
const weights = {
  base: ordinary,
  normal: ordinary,
  special: ordinary,
  blue: { N: 76, H: 22, L: 2 },
  purple: { H: 94, L: 6 },
  gold: { L: 100 },
};

function cover(illustration: Cover, palette: PackAppearance['palette'], wrap: PackAppearance['wrap'] = 'paper') {
  return { illustration, palette, wrap };
}
function pack(
  id: string,
  name: string,
  description: string,
  appearance: PackAppearance,
  filter: PackFilterRule,
  shelf: ShelfTier = 'normal',
  cardsPerPack = 8,
  starterQuantity = 0,
): Pack {
  return {
    id,
    name,
    description,
    appearance,
    filter,
    shelf,
    cardsPerPack,
    starterQuantity,
    isFreeBase: shelf === 'base',
    weights: filter.anomaly ? {} : weights[shelf],
  };
}

function letter(id: string, anomaly: Anomaly, clue: string, appearance: PackAppearance) {
  return pack(id, '无名夹封', clue, appearance, { anomaly }, 'special', enclosureSize(anomaly));
}

export const chroniclePacks = [
  pack(
    'chronicle',
    '秘封纪事',
    '全卡池。末班车停靠的站台，偶尔会多出一封信。',
    cover('platform', 'midnight', 'foil'),
    {},
    'base',
    10,
    16,
  ),
  pack(
    'portraits',
    '群友列传',
    '只收录角色卡。同一个人，也有许多种模样。',
    cover('portraits', 'jade'),
    { kinds: ['character'] },
    'normal',
    8,
    8,
  ),
  pack(
    'episodes',
    '夜话拾遗',
    '只收录符卡。那些被楼上楼下接住的话。',
    cover('voices', 'carmine'),
    { kinds: ['spell'] },
    'normal',
    8,
    6,
  ),
  pack(
    'wish',
    '幻想祈愿',
    '在封套上写下心愿。各稀有度优先抽取含有这些文字的卡。',
    cover('wish', 'dawn', 'glassine'),
    { keywordSearch: true },
    'special',
    4,
    4,
  ),
  pack(
    'stargaze',
    '星见之夜',
    '只收录 Normal 及以上的卡。请在晴朗的夜晚开封。',
    cover('telescope', 'midnight', 'foil'),
    {},
    'blue',
    6,
    2,
  ),
  pack(
    'boundary',
    '境界之隙',
    '只收录 Hard 和 Lunatic。缝隙的另一头也有人在看。',
    cover('rift', 'wisteria', 'glassine'),
    {},
    'purple',
    2,
  ),
  pack('eternal', '永夜秘藏', '月亮隐去时，只留一张 Lunatic。', cover('new-moon', 'midnight', 'paper'), {}, 'gold', 1),
  pack('solo', '独白残响', '仅有一人署名的符卡。话筒没有关。', cover('mic', 'wisteria'), { theme: 'solo' }),
  pack('chorus', '众声回廊', '两人或更多人共同署名的符卡。', cover('choir', 'jade', 'foil'), { theme: 'chorus' }),
  pack('duet', '二人结界', '恰好两人署名的符卡。伞下容不下第三人。', cover('pair', 'dawn', 'glassine'), {
    theme: 'duet',
  }),
  pack('parade', '百鬼夜行', '至少四人参与的符卡。远处还有灯火。', cover('lanterns', 'carmine', 'foil'), {
    theme: 'parade',
  }),
  pack('midnight', '零时放送', '收录北京时间零点至凌晨四点前的符卡。', cover('radio', 'midnight'), {
    theme: 'midnight',
  }),
  pack('saga', '此事说来话长', '原文至少有十行对话的符卡。请自备茶水。', cover('scroll', 'amber'), { theme: 'saga' }),
  pack('yearbook', '旧历第一卷', '收录 2023 年的符卡。', cover('calendar', 'carmine'), { theme: 'year2023' }),
  pack(
    'pilgrimage',
    '幻想巡礼',
    '选一部作品，整包只抽取对应卡面的角色卡和符卡。',
    cover('atlas', 'jade', 'glassine'),
    { theme: 'pilgrimage' },
    'special',
  ),
  letter('letter-01', 'gathering', '椅子有五把。谁来记会议纪要？', cover('chairs', 'amber')),
  letter('letter-02', 'testimony', '镜面裂开以后，证词也分成了两份。', cover('mirror', 'wisteria', 'foil')),
  letter('letter-03', 'doubles', '今夜有两个月亮。', cover('twins', 'midnight', 'glassine')),
  letter('letter-04', 'oneDay', '撕下一页，今天就不会结束。', cover('day', 'jade')),
  letter('letter-05', 'fortune', '摇一摇，听听哪支签在响。', cover('sticks', 'carmine', 'paper')),
  letter('letter-06', 'nine', '好像拿反了。', cover('snow', 'dawn', 'foil')),
];

type Achievement = SeedBundle['achievements'][number];
function milestones(
  type: 'pulls_gte' | 'unique_members_gte' | 'unique_cards_gte' | 'character' | 'spell',
  label: string,
  list: [number, string, string][],
): Achievement[] {
  return list.map(([count, title, rewardPackId]) => ({
    id: `${type}-${count}`,
    title,
    description: label.replace('{}', String(count)),
    icon: 'trophy',
    rule: type === 'character' || type === 'spell' ? { type: 'kind_cards_gte', count, kind: type } : { type, count },
    rewardPackId,
    rewardPackCount: 1,
    rewardShards: 0,
  }));
}

export const chronicleAchievements = [
  ...milestones('pulls_gte', '累计抽取 {} 张卡。', [
    [1, '初入幻想乡', 'wish'],
    [500, '不眠的夜话', 'stargaze'],
    [2500, '秘封活动记录', 'boundary'],
    [10000, '幻想乡年代记', 'eternal'],
  ]),
  ...milestones('unique_members_gte', '收集 {} 位不同群友的角色卡。', [
    [10, '似曾相识', 'chorus'],
    [50, '博丽神社的宴会', 'portraits'],
    [100, '百鬼夜行', 'wish'],
    [150, '幻想乡大结界', 'boundary'],
    [195, '一个都不能少', 'eternal'],
  ]),
  ...milestones('unique_cards_gte', '解锁 {} 个不同编号。', [
    [100, '散落的残页', 'solo'],
    [1000, '幻想乡缘起', 'stargaze'],
    [3000, '求闻史纪', 'boundary'],
    [6000, '求闻口授', 'boundary'],
    [10000, '万象森罗', 'eternal'],
  ]),
  ...milestones('character', '解锁 {} 种角色卡。', [
    [100, '人里见闻', 'portraits'],
    [500, '千面之人', 'boundary'],
    [1000, '众生百相', 'eternal'],
  ]),
  ...milestones('spell', '解锁 {} 种符卡。', [
    [500, '符卡宣言', 'episodes'],
    [2500, '弹幕收集者', 'stargaze'],
    [7500, '无尽的异变', 'boundary'],
  ]),
];
