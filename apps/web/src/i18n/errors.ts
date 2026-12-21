import {
  isApiErrorCode,
  type ApiErrorCode,
  GIFT_SERIAL_EXAMPLE,
  LOGIN_PIN_LENGTH,
  MIN_GIFTABLE_CARD_COPIES,
} from '@hifuu/shared';
import type { MessageKey } from './catalog.js';
import { formats, t } from './index.js';

const messages = {
  ACCOUNT_CHANGED: 'errors.accountChanged',
  ACCOUNT_NOT_FOUND: 'errors.accountNotFound',
  ALREADY_CANCELLED: 'errors.giftAlreadyCancelled',
  ALREADY_CLAIMED: 'errors.cannotRetract',
  ALREADY_CLAIMED_IN_SLOT: 'errors.packAlreadyClaimed',
  NOT_FOUND: 'errors.notFound',
  CARD_NOT_OWNED: 'errors.cardNotOwned',
  CATALOG_NOT_READY: 'errors.catalogNotReady',
  CODE_GENERATION_FAILED: 'errors.giftBusy',
  EMPTY_CARD_POOL: 'errors.emptyCardPool',
  ORIGIN_NOT_ALLOWED: 'errors.origin',
  PAYLOAD_TOO_LARGE: 'errors.invalidInput',
  UNSUPPORTED_MEDIA_TYPE: 'errors.invalidInput',
  FORBIDDEN: 'errors.cancelForbidden',
  GIFT_CODE_ALREADY_CLAIMED: 'errors.giftClaimed',
  GIFT_CODE_CANCELLED: 'errors.giftCancelled',
  GIFT_CODE_NOT_FOUND: 'errors.giftNotFound',
  INSTANCE_NOT_OWNED: 'errors.instanceNotOwned',
  INSUFFICIENT_PACKS: 'errors.noPacks',
  INSUFFICIENT_SHARDS: 'errors.insufficientShards',
  INTERNAL_ERROR: 'errors.internal',
  INVALID_GROUP_PASSCODE: 'errors.invalidPasscode',
  INVALID_INPUT: 'errors.invalidInput',
  MARKET_SLOT_CHANGED: 'errors.marketSlotChanged',
  NO_CHESTS_AVAILABLE: 'errors.noChests',
  NO_DUPLICATES_TO_SALVAGE: 'errors.noSalvage',
  NO_PACKS_CONFIGURED: 'errors.catalogNotReady',
  PACK_NOT_CRAFTABLE: 'errors.packNotCraftable',
  PACK_NOT_FOUND: 'errors.packNotFound',
  PACK_NOT_ON_SHELF: 'errors.packNotOnShelf',
  SALVAGE_PREVIEW_CHANGED: 'errors.salvageChanged',
  RECEIPT_EXPIRED: 'errors.receiptExpired',
  REQUEST_ID_CONFLICT: 'errors.requestConflict',
  SERVICE_UNAVAILABLE: 'errors.serviceUnavailable',
  SESSION_EXPIRED: 'errors.sessionExpired',
  WEEKLY_RESTOCK_LIMIT_REACHED: 'errors.weeklyLimit',
  SLOT_PICK_LIMIT_REACHED: 'errors.marketLimit',
  USER_NOT_FOUND: 'errors.sessionExpired',
  UNAUTHORIZED: 'errors.unauthorized',
  DAILY_CRAFT_LIMIT_REACHED: 'errors.craftLimit',
  INVALID_PIN: 'errors.invalidPin',
  INVALID_CODE_FORMAT: 'errors.invalidGiftCode',
  NEED_DUPLICATE: 'errors.giftRequiresDuplicate',
  TOO_MANY_ATTEMPTS: 'errors.tooManyAttempts',
} as const satisfies Record<ApiErrorCode, MessageKey>;

export function formatApiError(code: string, path: string): string {
  if (!isApiErrorCode(code)) return t('network.httpError');
  const key = messages[code];
  switch (key) {
    case 'errors.unauthorized':
      return t(key, { name: t('brand.name') });
    case 'errors.craftLimit':
      return t(key, { time: formats.dailyResetTime() });
    case 'errors.invalidPin':
      return t(key, { digits: LOGIN_PIN_LENGTH });
    case 'errors.invalidGiftCode':
      return t(key, { example: GIFT_SERIAL_EXAMPLE });
    case 'errors.giftRequiresDuplicate':
      return t(key, { minimum: MIN_GIFTABLE_CARD_COPIES });
    case 'errors.tooManyAttempts':
      return t(path.startsWith('/api/gifts/') ? 'errors.tooManyGiftAttempts' : key);
    default:
      return t(key);
  }
}
