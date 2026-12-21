export const CARD_SERIAL_MIN_DIGITS = 3;
export const CARD_INSTANCE_CODE_PREFIX = 'HF';
export const CARD_INSTANCE_CODE_LENGTH = 6;
export const CARD_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const INSTANCE_CODE_RE = new RegExp(
  `^${CARD_INSTANCE_CODE_PREFIX}-?([${CARD_CODE_ALPHABET}]{${CARD_INSTANCE_CODE_LENGTH}})$`,
  'i',
);

export function formatCardInstanceCode(body: string): string {
  return `${CARD_INSTANCE_CODE_PREFIX}-${body}`;
}

export function normalizeCardInstanceCode(raw: string): string | null {
  const body = INSTANCE_CODE_RE.exec(raw.trim())?.[1];
  return body ? formatCardInstanceCode(body.toUpperCase()) : null;
}

export const GIFT_CODE_PREFIX = 'HIFUU';
const GIFT_CODE_GROUP_LENGTH = 4;
export const GIFT_CODE_BODY_LENGTH = GIFT_CODE_GROUP_LENGTH * 3;
const GIFT_CODE_BODY_RE = new RegExp(`^[${CARD_CODE_ALPHABET}]{${GIFT_CODE_BODY_LENGTH}}$`);

export function formatCardSerial(serial: number): string {
  return `#${String(serial).padStart(CARD_SERIAL_MIN_DIGITS, '0')}`;
}

export function formatMention(name: string) {
  return `@${name}`;
}

export function formatExtraNumber(number: number) {
  return `EX-${String(number).padStart(2, '0')}`;
}

export function formatCardNumber(card: { serial: number; extraNumber?: number }) {
  return card.extraNumber === undefined ? formatCardSerial(card.serial) : formatExtraNumber(card.extraNumber);
}

/** Formats a gift-code body that has already been generated or validated. */
export function formatGiftSerial(body: string): string {
  const parts = [GIFT_CODE_PREFIX];
  for (let index = 0; index < body.length; index += GIFT_CODE_GROUP_LENGTH) {
    parts.push(body.slice(index, index + GIFT_CODE_GROUP_LENGTH));
  }
  return parts.join('-');
}

export const CARD_SERIAL_EXAMPLE = formatCardSerial(1);
export const CARD_INSTANCE_CODE_EXAMPLE = formatCardInstanceCode('X'.repeat(CARD_INSTANCE_CODE_LENGTH));
export const GIFT_SERIAL_EXAMPLE = formatGiftSerial('X'.repeat(GIFT_CODE_BODY_LENGTH));

/** Accepts pasted gift codes with optional prefixes and common separator variants. */
export function normalizeGiftSerialCode(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[\s\-_–—\u200B-\u200D\uFEFF]/g, '');
  const body = cleaned.startsWith(GIFT_CODE_PREFIX) ? cleaned.slice(GIFT_CODE_PREFIX.length) : cleaned;
  return GIFT_CODE_BODY_RE.test(body) ? formatGiftSerial(body) : null;
}
