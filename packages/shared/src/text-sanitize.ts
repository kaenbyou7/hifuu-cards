/**
 * Defensive Unicode display-text sanitization for real-world chat-log cards.
 *
 * Neutralizes:
 * - C0 / C1 / DEL control characters (`U+0000..U+001F`, `U+007F..U+009F`)
 * - Bidi override / embedding / isolate spoofing characters (e.g. RLO `U+202E`)
 * - Stray invisible / zero-width / blank-filler characters (`U+200B`, `U+200C`, `U+FEFF`, `U+00AD`, `U+3164`, `U+FFA0`, etc.)
 *   while preserving valid Emoji ZWJ (`U+200D`) ligatures (e.g. `👨‍👩‍👧‍👦`, `🏳️‍🌈`)
 * - Zalgo combining-mark vertical explosion (caps consecutive `\p{M}` marks to 2 per base character)
 * - Exotic Unicode spaces (`U+3000`, `U+00A0`, etc.) so invisible-only fields cleanly trigger fallbacks
 */

// Convert line breaks and visual spacing before removing the remaining
// controls, bidi overrides, invisible joiners, and blank filler characters.
const LINE_BREAKS = /\r\n?|[\n\u0085\u2028\u2029]/g;
const SPACING = /[\t\v\f\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
const STRIPPED =
  /(?!\n)\p{Cc}|[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|[\u034f\u00ad\u115f\u1160\u180e\u200b\u200c\u2060-\u2064\u3164\ufeff\uffa0]|[\u17b4-\u17b5]/gu;
const NEEDS_MARK_CHECK = /[\u200d\p{M}]/u;
const COMBINING_MARK_RE = /^\p{M}$/u;
const EXTENDED_PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/u;

function isEmojiZwjNeighbor(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return cp === 0xfe0f || (cp >= 0x1f3fb && cp <= 0x1f3ff) || EXTENDED_PICTOGRAPHIC_RE.test(ch);
}

export interface SanitizeTextOptions {
  /** Preserve line breaks (collapsing 3+ newlines into 2). Defaults to `false` (single-line). */
  multiline?: boolean;
  /** Optional fallback returned when the sanitized string is empty. */
  fallback?: string;
}

export function sanitizeDisplayText(raw: string | null | undefined, options: SanitizeTextOptions = {}): string {
  const { multiline = false, fallback = '' } = options;
  if (!raw) return fallback;

  const filtered = raw
    .replace(LINE_BREAKS, multiline ? '\n' : ' ')
    .replace(SPACING, ' ')
    .replace(STRIPPED, '');
  let text = NEEDS_MARK_CHECK.test(filtered) ? cleanMarks(filtered) : filtered;
  if (multiline) {
    // Trim each line independently. Searching for a newline after every
    // suffix of a long run of spaces takes quadratic time on pasted logs.
    text = text
      .split('\n')
      .map((line) => line.trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n');
  } else {
    text = text.replace(/ {2,}/g, ' ');
  }
  return text.trim() || fallback;
}

// Preserve Emoji ZWJ between pictographs, cap combining runs and dedupe VS15/16.
function cleanMarks(text: string) {
  const filtered = Array.from(text);
  const out: string[] = [];
  let combiningStreak = 0;
  let lastChar = '';

  for (let i = 0; i < filtered.length; i++) {
    const ch = filtered[i] ?? '';
    const cp = ch.codePointAt(0) ?? 0;

    if (cp === 0x200d) {
      const next = filtered[i + 1];
      if (lastChar && next && isEmojiZwjNeighbor(lastChar) && isEmojiZwjNeighbor(next)) {
        out.push(ch);
        lastChar = ch;
        combiningStreak = 0;
      }
      continue;
    }

    if ((cp === 0xfe0e || cp === 0xfe0f) && lastChar === ch) {
      continue;
    }

    if (COMBINING_MARK_RE.test(ch)) {
      if (!lastChar || lastChar === ' ' || lastChar === '\n') continue;
      if (combiningStreak >= 2) continue;
      combiningStreak++;
      out.push(ch);
      lastChar = ch;
      continue;
    }

    combiningStreak = 0;
    out.push(ch);
    lastChar = ch;
  }

  return out.join('');
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// Excerpts travel with every owned card. A grapheme can cross the
// UTF-16 budget, so cut before the cluster containing the first omitted unit.
export const PRINT_EXCERPT_UNITS = 64;
export function getPrintExcerpt(text: string): string {
  return graphemePrefix(text, PRINT_EXCERPT_UNITS);
}

export function graphemePrefix(text: string, maxUnits: number): string {
  if (text.length <= maxUnits) return text;
  const omitted = graphemes.segment(text).containing(maxUnits);
  return text.slice(0, omitted?.index);
}

// Use the same grapheme boundary rules as the print typesetter. The caller
// supplies a brand mark or localized fallback for missing display text.
export function getDisplayMonogram(raw: string | null | undefined, fallback = ''): string {
  return graphemes.segment(sanitizeDisplayText(raw)).containing(0)?.segment ?? fallback;
}
