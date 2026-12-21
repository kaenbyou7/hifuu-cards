import {
  CARD_CODE_ALPHABET,
  CARD_INSTANCE_CODE_LENGTH,
  CARD_INSTANCE_CODE_PREFIX,
  CARD_SERIAL_MIN_DIGITS,
  formatCardInstanceCode,
  normalizeSearchTerm,
  type CollectionSearchHit,
} from '@hifuu/shared';

const codePrefix = CARD_INSTANCE_CODE_PREFIX;
const fullCode = new RegExp(`^[${CARD_CODE_ALPHABET}]{${CARD_INSTANCE_CODE_LENGTH}}$`);
const compactCode = new RegExp(`^${codePrefix}([${CARD_CODE_ALPHABET}]{2,${CARD_INSTANCE_CODE_LENGTH}})$`);
const serialPrefix = /^(?:#|no\.?)(\d+)$/;

// An unpadded number is exact. A leading zero may also begin the
// printed form of a serial, e.g. #01 covers #001 and #010 through #019.
export type SerialSelection = { value: number; prefix?: [number, number] };
function serialSelection(digits: string): SerialSelection {
  const value = Number(digits);
  if (!digits.startsWith('0') || digits.length >= CARD_SERIAL_MIN_DIGITS) return { value };
  const power = 10 ** (CARD_SERIAL_MIN_DIGITS - digits.length);
  return { value, prefix: [value * power, (value + 1) * power - 1] };
}

function matchesSerial(serial: number, { value, prefix }: SerialSelection) {
  return serial === value || (!!prefix && serial >= prefix[0] && serial <= prefix[1]);
}

export type Term =
  | { kind: 'serial'; serial: SerialSelection }
  | { kind: 'tag'; text: string }
  | { kind: 'code'; suffix: string }
  | { kind: 'text'; text: string; serial?: SerialSelection; code?: string };

function classify(text: string): Term {
  const digits = serialPrefix.exec(text)?.[1];
  if (digits) return { kind: 'serial', serial: serialSelection(digits) };
  if (text.startsWith('#')) return { kind: 'tag', text: text.slice(1) };
  const upper = text.toUpperCase();
  if (upper === codePrefix || upper.startsWith(`${codePrefix}-`))
    return { kind: 'code', suffix: upper.slice(codePrefix.length + 1) };
  const suffix = compactCode.exec(upper)?.[1];
  // A code body can itself start with HF. Prefer the complete
  // body over treating it as a partial, compact code.
  if (suffix && !fullCode.test(upper)) return { kind: 'code', suffix };
  return {
    kind: 'text',
    text,
    serial: /^\d+$/.test(text) ? serialSelection(text) : undefined,
    code: fullCode.test(upper) ? upper : undefined,
  };
}

// A single quoted phrase or tag is literal. Unquoted words use AND.
export function parseSearch(query: string): Term[] {
  const text = normalizeSearchTerm(query);
  if (!text) return [];
  const quoted = /^(#)?"(.*)"$/u.exec(text);
  if (quoted) {
    const literal = quoted[2]?.trim();
    if (!literal) return [];
    return quoted[1] ? [{ kind: 'tag', text: literal }] : [{ kind: 'text', text: literal }];
  }
  return [...new Set(text.split(' '))].map(classify);
}

// When several copy terms match, open the reader on the first requested
// available copy. Each term can refer to a different copy of the same card.
export function matchCopies(
  terms: readonly Term[],
  serial: number,
  copies: readonly string[],
): CollectionSearchHit | null {
  let matchedInstanceCode: string | null = null;
  for (const term of terms) {
    if (term.kind === 'code' && term.suffix) {
      const copy = copies.find((code) => code.slice(codePrefix.length + 1).includes(term.suffix));
      if (!copy) return null;
      matchedInstanceCode ??= copy;
    }
    if (term.kind === 'text' && term.code && !(term.serial && matchesSerial(serial, term.serial))) {
      const code = formatCardInstanceCode(term.code);
      if (copies.includes(code)) matchedInstanceCode ??= code;
    }
  }
  return { serial, matchedInstanceCode };
}

export function matchesPublicEntry(terms: readonly Term[], serial: number, hint?: string) {
  return terms.every((term) => {
    if (term.kind === 'serial') return matchesSerial(serial, term.serial);
    if (term.kind !== 'text') return false;
    return (term.serial && matchesSerial(serial, term.serial)) || !!hint?.includes(term.text);
  });
}
