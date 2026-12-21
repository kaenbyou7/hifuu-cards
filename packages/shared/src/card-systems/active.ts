import { createCardSystemLookup, type CardSystemSpec } from '../engine/card-system.js';
import { TOUHOU_SYSTEM_ID } from './touhou-content.js';

export const ACTIVE_CARD_SYSTEM: CardSystemSpec = {
  id: TOUHOU_SYSTEM_ID,
  name: '秘封幻想符卡录',
  rarities: [
    {
      code: 'E',
      xpCharge: 1,
      salvageShards: 1,
      baseWeightStart: 6400,
      baseWeightFull: 4800,
      defaultSalvage: true,
      isHighRarity: false,
      luckWeight: 0,
    },
    {
      code: 'N',
      xpCharge: 2,
      salvageShards: 4,
      baseWeightStart: 2950,
      baseWeightFull: 3850,
      defaultSalvage: true,
      isHighRarity: false,
      luckWeight: 0,
    },
    {
      code: 'H',
      xpCharge: 6,
      salvageShards: 25,
      baseWeightStart: 610,
      baseWeightFull: 1260,
      defaultSalvage: false,
      isHighRarity: true,
      luckWeight: 1,
    },
    {
      code: 'L',
      xpCharge: 15,
      salvageShards: 100,
      baseWeightStart: 40,
      baseWeightFull: 90,
      defaultSalvage: false,
      isHighRarity: true,
      luckWeight: 3,
    },
  ],
  kinds: [
    {
      id: 'character',
      searchAliases: ['群友角色卡', '角色', '角色卡', '人物', '求闻史纪', '群友', '本尊'],
      defaultIsMemberCard: true,
    },
    {
      id: 'spell',
      searchAliases: ['专属符卡', '符卡', '终符', 'last word', '协力', '协力符卡', '语录', '对话', '表情包', '名场面'],
      defaultIsMemberCard: false,
    },
  ],
  pity: {
    softTier: 2, // Hard (H)
    softThreshold: 18,
    hardTier: 3, // Lunatic (L)
    hardThreshold: 60,
  },
  roleSearchTerms: {
    owner: ['群主'],
    admin: ['管理员', '管理'],
    bot: ['赛博灵体', 'bot', '机器人'],
    former: ['史书旧影', '旧影', '前群友'],
    member: ['群员'],
  },
};

export const ACTIVE_SYSTEM_LOOKUP = createCardSystemLookup(ACTIVE_CARD_SYSTEM);

export {
  TOUHOU_COMMENTARY_STYLES,
  TOUHOU_SYSTEM_ID,
  touhouArchiveSchema,
  type TouhouArchive,
  type TouhouCommentaryStyle,
  type TouhouDialogueLine,
} from './touhou-content.js';
