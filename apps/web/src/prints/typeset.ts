import {
  formatCardNumber,
  getDisplayMonogram,
  getPrintExcerpt,
  sanitizeDisplayText,
  type CollectionCardSummary,
} from '@hifuu/shared';
import { HIFUU_SEAL_GLYPH, HIFUU_WORDMARK } from '../assets/brand.js';
import { formats, locale, t } from '../i18n/index.js';
import { kindName, rarityName } from '../i18n/presentation.js';
import { type Inks, inks, ivory, metal } from './art/engraving.js';
import { layouts } from './art/layouts.js';
import { pictureCrop, seedOf, sequence, type Paper, type Subject } from './spec.js';

// Canvas font shorthand has no element to resolve CSS variables against.
// Both families are invariant across palettes. Read them on the first print,
// after the theme stylesheet is present, never in the measurement loop.
let fonts: { brush: string; sans: string } | undefined;
function printFonts() {
  if (fonts) return fonts;
  const root = getComputedStyle(document.documentElement);
  fonts = {
    brush: root.getPropertyValue('--hifuu-typeface-serif').trim(),
    sans: root.getPropertyValue('--md-ref-typeface-brand').trim(),
  };
  return fonts;
}

const segmenter = new Intl.Segmenter(locale, { granularity: 'grapheme' });

function characters(text: string) {
  const units: string[] = [];
  for (const part of segmenter.segment(text)) {
    units.push(part.segment);
    if (units.length === 64) break;
  }
  return units;
}

type Context = CanvasRenderingContext2D;
type Ink = string | CanvasGradient;
interface TypeStyle {
  align?: 'left' | 'right';
  spacing?: number;
  weight?: number;
  sans?: boolean;
  min?: number;
  foil?: boolean;
}

function titleInk(ctx: Context, x: number, y: number, span: number, paper: Paper, p: Inks) {
  const gradient = ctx.createLinearGradient(x - span * 0.47, y - span * 0.16, x + span * 0.47, y + span * 0.16);
  const colors =
    paper.finish === 'silver' || paper.finish === 'prism'
      ? ['#94accd', '#fffaf2', '#a7bbd3', '#ffffff', '#dcf9fe', '#adadce', '#e2f7ff']
      : ['#c29054', '#f7d897', '#ffefbd', '#cf9d61', '#fff1c0', '#e9be86', p.paper];
  colors.forEach((color, i) => {
    gradient.addColorStop(i / (colors.length - 1), color);
  });
  return gradient;
}

class Press {
  constructor(
    readonly ctx: Context,
    readonly spot: Context | null,
  ) {}

  // Shape whole runs for joining scripts and mixed-direction names. Never use
  // fillText's maxWidth overload, which browsers can satisfy by squeezing glyphs.
  text(content: string, x: number, y: number, width: number, size: number, ink: Ink, style: TypeStyle = {}) {
    if (!content) return 0;
    const units = characters(content);
    let text = units.join('');
    const measure = this.ctx;
    const minimum = style.min ?? size * 0.48;
    let spacing = style.spacing ?? 0;
    const { brush, sans } = printFonts();
    const type = () => `${style.weight ?? (style.sans ? 580 : 800)} ${size}px ${style.sans ? sans : brush}`;
    function widthOf(value: string) {
      const metrics = measure.measureText(value);
      return Math.max(metrics.width, metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight);
    }
    measure.save();
    measure.textAlign = 'center';
    measure.font = type();
    measure.letterSpacing = `${spacing}px`;
    let measured = widthOf(text);
    if (measured > width) {
      // Hinting and subpixel rounding can make a mathematically exact fit
      // overflow. Round down in paper units, then spend tracking before ink.
      const ratio = width / measured;
      size = Math.max(minimum, Math.floor(size * ratio));
      spacing *= ratio;
      measure.font = type();
      measure.letterSpacing = `${spacing}px`;
      measured = widthOf(text);
      if (measured > width && spacing > 0) {
        spacing = Math.max(0, spacing - Math.ceil((measured - width) / units.length));
        measure.letterSpacing = `${spacing}px`;
        measured = widthOf(text);
      }
    }
    if (text.length < content.length || measured > width) {
      const suffix = t('typography.ellipsis');
      let low = 0,
        high = units.length;
      while (low < high) {
        const mid = Math.ceil((high + low) / 2);
        if (widthOf(units.slice(0, mid).join('') + suffix) <= width) low = mid;
        else high = mid - 1;
      }
      text = units.slice(0, low).join('') + suffix;
      measured = widthOf(text);
    }
    const metrics = measure.measureText(text);
    const left = metrics.actualBoundingBoxLeft;
    const right = metrics.actualBoundingBoxRight;
    const center = x + (style.align === 'left' ? left : style.align === 'right' ? -right : (left - right) / 2);
    const baseline = y + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
    measure.restore();
    const write = (ctx: Context, color: Ink) => {
      ctx.save();
      ctx.font = type();
      ctx.letterSpacing = `${spacing}px`;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'center';
      ctx.fillStyle = color;
      ctx.fillText(text, center, baseline);
      ctx.restore();
    };
    write(measure, ink);
    if (this.spot && style.foil) write(this.spot, metal);
    return style.align ? left + right : measured;
  }

  // Tiny clear-coated dots in the upper arc of the reverse form a copy's
  // fingerprint. The same copy keeps its coordinates through a transfer.
  constellation(code: string) {
    const rng = sequence(seedOf(code));
    const points = Array.from({ length: 9 }, (_, i) => {
      const angle = (i - 4) * 0.19;
      const radius = 161 + rng() * 58;
      return { x: 300 + radius * Math.sin(angle), y: 405 - radius * Math.cos(angle), r: 1.5 + rng() * 2.4 };
    });
    const engrave = (ctx: Context, color: string, line: string) => {
      ctx.save();
      ctx.beginPath();
      for (const { x, y } of points) ctx.lineTo(x, y);
      ctx.lineWidth = 1.45;
      ctx.strokeStyle = line;
      ctx.stroke();
      ctx.fillStyle = color;
      for (const { x, y, r } of points) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };
    engrave(this.ctx, '#ffdeab', '#bb8c664f');
    if (this.spot) engrave(this.spot, metal, '#00ff00');
  }

  seal(x: number, y: number, width: number) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    const angle = 0.074;
    ctx.rotate(angle);
    ctx.scale(width / 40, width / 40);
    ctx.fillStyle = '#bd2529';
    ctx.fillRect(-20, -20, 40, 40);
    ctx.strokeStyle = '#fac88f';
    ctx.lineWidth = 1.45;
    ctx.strokeRect(-17, -17, 34, 34);
    if (this.spot) {
      this.spot.save();
      this.spot.translate(x, y);
      this.spot.rotate(angle);
      this.spot.fillStyle = '#00ff00';
      this.spot.fillRect(-width / 2, -width / 2, width, width);
      this.spot.restore();
    }
    this.text(HIFUU_SEAL_GLYPH, 0, 0, 31, 27, '#ffe8c0');
    ctx.restore();
  }

  photo(card: CollectionCardSummary, image: HTMLImageElement | undefined, x: number, y: number, r: number) {
    const ctx = this.ctx;
    const disc = new Path2D();
    disc.arc(x, y, r, 0, 2 * Math.PI);
    ctx.save();
    ctx.clip(disc);
    if (this.spot) {
      this.spot.save();
      this.spot.globalCompositeOperation = 'destination-out';
      this.spot.clip(disc);
      this.spot.fillRect(x - r, y - r, r * 2, r * 2);
      this.spot.restore();
    }
    if (image?.naturalWidth && image.naturalHeight) {
      const crop = pictureCrop(image.naturalWidth, image.naturalHeight, 1, card.appearance.focus);
      ctx.drawImage(image, crop.x, crop.y, crop.w, crop.h, x - r, y - r, r * 2, r * 2);
    } else {
      ctx.fillStyle = ivory;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      this.text(getDisplayMonogram(card.name, HIFUU_SEAL_GLYPH), x, y, r * 1.52, r * 1.08, '#2c1836');
    }
    ctx.restore();
  }
}

const small: TypeStyle = { weight: 600, spacing: 3, sans: true };

// A shelf sample has no wish or destination yet. Print its device in the
// same pass as the inscription so the two can never overlap or get cached.
function sleeveEmblem(ctx: Context, design: 'wish' | 'atlas', p: Inks) {
  const stamp = (mark: Path2D, color: string) => {
    ctx.fillStyle = color;
    ctx.fill(mark);
  };
  ctx.save();
  ctx.translate(352, 396);
  stamp(new Path2D('M-188 0L-85-4L-72 0L-85 4ZM188 0L85-4L72 0L85 4Z'), p.deep);
  if (design === 'wish') {
    stamp(new Path2D('M-51-19L-35 0L-51 19L-67 0ZM51-19L35 0L51 19L67 0Z'), p.deep);
    stamp(new Path2D('M0-45Q5-6 38 0Q5 6 0 41Q-5 6-38 0Q-5-6 0-45Z'), p.accent);
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, 35, 0, 2 * Math.PI);
    ctx.lineWidth = 5;
    ctx.strokeStyle = p.mid;
    ctx.stroke();
    stamp(new Path2D('M-39 34L-10-11L10 11Z'), p.deep);
    stamp(new Path2D('M39-34L-10-11L10 11Z'), p.accent);
  }
  ctx.restore();
}

export function typeset(
  ctx: Context,
  spot: Context | null,
  subject: Subject | null,
  paper: Paper,
  image?: HTMLImageElement,
) {
  const press = new Press(ctx, spot);
  const brand = (x: number, y: number, size: number, color: string) =>
    press.text(HIFUU_WORDMARK, x, y, size * 16, size, color, { ...small, spacing: size * 0.34 });
  if (paper.illustration === 'panorama') {
    press.text(t('print.crossing'), 600, 674, 200, 60, ivory, { spacing: 16, foil: true });
    press.seal(701, 677, 30);
    return;
  }
  if (paper.illustration === 'back') {
    brand(300, 53, 16, ivory);
    const code = subject?.kind === 'card' && subject.code;
    if (code) {
      press.text(code, 300, 757, 210, 18, ivory, small);
      press.constellation(code);
    } else {
      ctx.save();
      ctx.translate(600, 810);
      ctx.rotate(Math.PI);
      brand(300, 53, 16, ivory);
      ctx.restore();
    }
    return;
  }
  if (!subject) return;
  if (subject.kind === 'pack') {
    if (!paper.wrap) return;
    const label = subject.inscription && sanitizeDisplayText(subject.inscription, { fallback: '' });
    if (label) {
      press.text(label, 352, 405, 402, 48, '#252644', { spacing: 2, min: 22 });
    } else if (paper.illustration === 'wish' || paper.illustration === 'atlas') {
      sleeveEmblem(ctx, paper.illustration, inks[paper.palette]);
    }
    const mark =
      paper.finish === 'deboss'
        ? '#f4f2e8'
        : paper.finish === 'varnish'
          ? inks[paper.palette].paper
          : titleInk(ctx, 352, 760, 384, paper, inks[paper.palette]);
    const name = sanitizeDisplayText(subject.pack.name, { fallback: t('nav.draw') });
    const w = press.text(name, 352, 760, 344, 128, mark, { spacing: 13, min: 42, foil: true });
    press.seal(352 + w / 2 + 25, 783, 34);
    brand(352, 864, 20, ivory);
    return;
  }
  if (paper.wrap) return;
  const { card } = subject;
  const layout = layouts[paper.illustration];
  const { ink, secondary } = layout;
  const character = card.kind === 'character';
  const copy = card.inscription;
  const subtitle = character && card.subtitle ? getPrintExcerpt(card.subtitle) : '';
  const heading = sanitizeDisplayText(copy?.heading || subtitle) || kindName(card.kind);
  const name = sanitizeDisplayText(card.name, { fallback: t('card.unnamed') });
  const number = formatCardNumber(card);
  const tier = rarityName(card.rarity);

  if (!layout.portrait) {
    // The fan guard limits the heading. Centre the name between the
    // left edge and the hanging cord, independent of the title length.
    const edition = t('card.serialAndRarity', { serial: number, rarity: tier });
    press.text(heading, 37, 583, 180, 24, secondary, { weight: 600, spacing: 6, align: 'left', min: 16 });
    press.text(name, 160, 664, 270, 81, ink, { weight: 600, spacing: 6, min: 28 });
    press.text(edition, 37, 746, 260, 22, layout.serialInk, { weight: 500, spacing: 3, align: 'left' });
    return;
  }
  const { x, y, radius } = layout.portrait;
  press.photo(card, image, x, y, radius);

  // Fit the right-hand pair first. Both the separator and the free space
  // for the heading depend on the actual glyphs in the current language.
  const right = { ...small, align: 'right', spacing: 2, min: 13 } as const;
  const rarity = press.text(tier, 548, 592, 96, 16, secondary, right);
  const dot = 548 - rarity - 14;
  const serial = press.text(number, dot - 14, 592, 132, 16, secondary, right);
  ctx.save();
  ctx.beginPath();
  ctx.arc(dot, 593, 1.8, 0, Math.PI * 2);
  ctx.fillStyle = secondary;
  ctx.fill();
  ctx.restore();

  press.text(heading, 48, 592, dot - 14 - serial - 20 - 48, 21, secondary, { ...small, align: 'left', min: 16 });
  press.text(name, 46, 640, 502, 43, ink, { spacing: 3, min: 26, align: 'left' });

  const owners = copy?.owners?.map((value) => sanitizeDisplayText(value)).filter(Boolean);
  const rows = [
    [
      character ? t('print.ability') : t('print.owners'),
      character ? sanitizeDisplayText(copy?.ability) : formats.list(owners ?? []),
    ],
    [
      character ? t('print.profile') : t('print.excerpt'),
      sanitizeDisplayText(copy?.excerpt || getPrintExcerpt(card.summary)),
    ],
  ] as const;
  let labelWidth = 44;
  for (const [i, [label, text]] of rows.entries()) {
    if (!text) continue;
    const width = press.text(label, 48, 696 + 34 * i, 94, 20, ink, { ...small, align: 'left', spacing: 2, min: 16 });
    labelWidth = Math.max(labelWidth, width);
  }
  const start = 48 + labelWidth + 18;
  for (const [i, [, text]] of rows.entries()) {
    press.text(text, start, 696 + 34 * i, 548 - start, 21, ink, { align: 'left', sans: true, min: 17, weight: 470 });
  }
}
