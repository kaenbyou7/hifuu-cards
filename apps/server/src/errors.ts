import {
  API_ERROR_STATUS,
  GIFT_SERIAL_EXAMPLE,
  MIN_GIFTABLE_CARD_COPIES,
  type ApiErrorCode,
  type SalvagePreviewItemDTO,
} from '@hifuu/shared';
import type { Context } from 'hono';

// Human-readable fallback for non-web callers. The web client translates the stable code.
const messages: Record<ApiErrorCode, string> = {
  ACCOUNT_CHANGED: '登录账号已变化，请重新发起操作',
  ACCOUNT_NOT_FOUND: '未找到该昵称，请核对后登录或确认创建账号',
  ALREADY_CANCELLED: '该赠卡码已撤回',
  ALREADY_CLAIMED: '该赠卡码已被领取',
  ALREADY_CLAIMED_IN_SLOT: '今天已经换过这款卡包',
  CARD_NOT_OWNED: '尚未拥有该卡牌',
  CATALOG_NOT_READY: '卡池尚未就绪',
  RECEIPT_EXPIRED: '操作已完成，结果已过期，请刷新并核对库存',
  CODE_GENERATION_FAILED: '暂时无法生成赠卡码，请重试',
  WEEKLY_RESTOCK_LIMIT_REACHED: '本周额外基础包已换完',
  DAILY_CRAFT_LIMIT_REACHED: '该档位今日兑换次数已达上限',
  EMPTY_CARD_POOL: '当前卡包没有可抽取的卡牌',
  ORIGIN_NOT_ALLOWED: '请从本站页面提交操作',
  PAYLOAD_TOO_LARGE: '请求内容过长',
  UNSUPPORTED_MEDIA_TYPE: '请使用 JSON 提交请求',
  FORBIDDEN: '只有赠送者可以撤回这张赠卡',
  GIFT_CODE_ALREADY_CLAIMED: '该赠卡码已被领取',
  GIFT_CODE_CANCELLED: '该赠卡码已被发送者撤回',
  GIFT_CODE_NOT_FOUND: '赠卡码不存在，请检查是否粘贴完整',
  INSTANCE_NOT_OWNED: '这张卡牌副本已不可用，请重新选择',
  INSUFFICIENT_PACKS: '卡包不足，请按当前库存重新选择',
  INSUFFICIENT_SHARDS: '档案残页不足',
  INTERNAL_ERROR: '服务器内部错误，请稍后重试',
  INVALID_CODE_FORMAT: `赠卡码格式不正确（示例：${GIFT_SERIAL_EXAMPLE}）`,
  INVALID_GROUP_PASSCODE: '访问暗号不正确，请确认后重试',
  INVALID_INPUT: '输入格式无效，请检查后重试',
  INVALID_PIN: '密码不正确，请重试',
  MARKET_SLOT_CHANGED: '市场货架已刷新，请重新选择卡包',
  NEED_DUPLICATE: `同一图鉴编号至少有 ${MIN_GIFTABLE_CARD_COPIES} 张可用时才能赠送`,
  NOT_FOUND: '请求的接口不存在',
  NO_CHESTS_AVAILABLE: '暂时没有可领取的升级奖励',
  NO_DUPLICATES_TO_SALVAGE: '所选稀有度没有可分解的副本',
  NO_PACKS_CONFIGURED: '卡池尚未就绪',
  PACK_NOT_CRAFTABLE: '该卡包暂不支持残页兑换',
  PACK_NOT_FOUND: '未找到该卡包',
  PACK_NOT_ON_SHELF: '该卡包不在当前货架中',
  REQUEST_ID_CONFLICT: '该操作编号已用于另一笔请求',
  SALVAGE_PREVIEW_CHANGED: '可分解的副本或收益已变化，请重新确认',
  SERVICE_UNAVAILABLE: '服务暂时不可用，请稍后重试',
  SESSION_EXPIRED: '登录会话已过期，请重新登录',
  SLOT_PICK_LIMIT_REACHED: '今天的换包次数已用完',
  TOO_MANY_ATTEMPTS: '尝试过于频繁，请稍后重试',
  UNAUTHORIZED: '请先登录',
  USER_NOT_FOUND: '登录会话已失效，请重新登录',
};

export class DomainError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    readonly preview?: SalvagePreviewItemDTO[],
  ) {
    super(messages[code]);
  }
}

export function apiFailure(c: Context, code: ApiErrorCode, salvagePreview?: SalvagePreviewItemDTO[]) {
  return c.json({ ok: false, error: { code, message: messages[code], salvagePreview } }, API_ERROR_STATUS[code]);
}
