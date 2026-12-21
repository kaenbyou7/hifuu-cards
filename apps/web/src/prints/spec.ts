import {
  cardComposition,
  type CardAppearance,
  type Plate,
  type CollectionCardSummary,
  type PackAppearance,
  type PackDefinitionDTO,
  type PrintPalette,
} from '@hifuu/shared';

// A single cutting die. All other dimensions, including folds, bevels and paper
// thickness, are given in the same design units. Screen pixels are chosen later.
export const CAMERA = 6.5; // eye distance, in widths of the object
export const CARD = { width: 600, height: 810, radius: 29, thickness: 10 };
export const PACK = { width: 704, height: 1000, seam: 96, crimp: 60, margin: 50 };
export const TEAR = { travel: 1.08, bend: 0.33, drop: 77 };
export const INSERT = {
  x: (PACK.width - CARD.width) / 2,
  y: (PACK.seam + PACK.height - PACK.crimp - CARD.height) / 2,
};
export const PANORAMA = { width: CARD.width * 2, height: CARD.height };

// Clearance for the folded sides and the lining, on each side of the stack.
export const packHalfDepth = (count: number) => (CARD.thickness * count) / 2 + 14;
const step = { x: CARD.thickness * 0.6, y: CARD.thickness * 0.76 };
// Fit the full pile, including the small fan at the corners. Centre the
// remaining cards without resizing the top card or moving the controls.
export function pileLayout(initial: number, visible: number) {
  const rise = Math.max(step.x / CARD.width, step.y / CARD.height) * 1.25;
  const inset = 50 * (initial - visible) * rise;
  return {
    width: `${100 / (1 + (initial - 1) * rise)}%`,
    translate: `${inset}% ${inset}%`,
  };
}
export const printLayout = {
  '--print-ratio': CARD.width / CARD.height,
  '--wrapper-ratio': PACK.width / PACK.height,
  '--print-radius': `${(100 * CARD.radius) / CARD.width}% / ${(100 * CARD.radius) / CARD.height}%`,
  '--sheet-step-x': `${(100 * step.x) / CARD.width}%`,
  '--sheet-step-y': `${(100 * step.y) / CARD.height}%`,
  '--sheet-angle': '0.12deg',
  '--core-width': `${(100 * CARD.thickness) / CARD.width}cqi`,
  '--pair-core-width': `${(100 * CARD.thickness) / PANORAMA.width}cqi`,
  '--cut-radius-y': `${(100 * CARD.radius) / CARD.height}%`,
};

export type CardPrint = {
  kind: 'card';
  card: CollectionCardSummary;
  code?: string;
};
// The numeral on the snow seal turns through half a revolution at reveal.
export const SNOW_SEAL_PATH = 'M275 436A77 77 0 1 0 429 436A77 77 0 1 0 275 436Q271 276 429 252';
export type WrapperPrint = { kind: 'pack'; pack: PackDefinitionDTO; inscription?: string };
export type Subject = CardPrint | WrapperPrint;
export type Design = NonNullable<CardAppearance['composition']> | Plate;
export type Cover = NonNullable<PackAppearance['illustration']>;
export type Stock = NonNullable<CardAppearance['stock']>;
export type Finish = NonNullable<CardAppearance['finish']>;
export type Wrap = NonNullable<PackAppearance['wrap']>;
export type Paper = {
  stock: Stock;
  finish: Finish;
} & (
  | { illustration: Design; palette?: never; wrap?: never }
  | { illustration: Cover; palette: PrintPalette; wrap: Wrap }
  | { illustration: 'back' | 'panorama'; palette: PrintPalette; wrap?: never }
);

const shelves: Record<PackDefinitionDTO['shelf'], [Cover, PrintPalette, Wrap]> = {
  base: ['gate', 'dawn', 'foil'],
  normal: ['umbrella', 'carmine', 'paper'],
  blue: ['platform', 'midnight', 'glassine'],
  purple: ['eclipse', 'wisteria', 'foil'],
  gold: ['gate', 'amber', 'foil'],
  special: ['umbrella', 'jade', 'paper'],
};

export function paperFor(subject: Subject): Paper {
  if (subject.kind === 'pack') {
    const [art, palette, wrap] = shelves[subject.pack.shelf];
    const spec = subject.pack.appearance;
    const surface = spec.wrap ?? wrap;
    return {
      illustration: spec.illustration ?? art,
      palette: spec.palette ?? palette,
      stock: surface === 'paper' ? 'washi' : 'gloss',
      finish:
        spec.illustration === 'new-moon'
          ? 'deboss'
          : surface === 'glassine' || spec.illustration === 'snow'
            ? 'silver'
            : surface === 'paper'
              ? 'varnish'
              : 'prism',
      wrap: surface,
    };
  }
  const spec = subject.card.appearance;
  return {
    illustration: spec.plate ?? cardComposition(subject.card),
    stock: spec.stock ?? 'cotton',
    finish: spec.finish ?? 'varnish',
  };
}

// Identical backs keep the next card secret until it is turned over.
export const BACK = {
  illustration: 'back',
  palette: 'midnight',
  stock: 'black-core',
  finish: 'gold',
} satisfies Paper;

export function seedOf(key: string) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return hash >>> 0;
}

export function sequence(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Leave the controls clear of a tilted corner. Perspective divides each
// rotated vertex by (distance - Z / focalLength). Opposite corners have
// the same absolute X/Y extent, so two corners and |Z| bound all four.
export function cardDistance(yaw: number, pitch: number) {
  const sy = Math.sin(yaw);
  const sx = Math.sin(pitch);
  const cy = Math.cos(yaw);
  const cx = Math.cos(pitch);
  const aspect = CARD.width / CARD.height;
  let distance = 1;
  for (const sign of [-1, 1]) {
    const y = sy * sx * aspect + sign * cx;
    const z = (-sy * cx + (sign * sx) / aspect) / 2;
    distance = Math.max(distance, Math.max(Math.abs(cy), Math.abs(y)) / 1.035 + Math.abs(z) / CAMERA);
  }
  return distance;
}

// Fit the image into a cutout using a single scale. Centre the requested
// source point, clamping it only when the cutout would include empty paper.
export function pictureCrop(
  width: number,
  height: number,
  ratio: number,
  focus: readonly [number, number] = [0.5, 0.5],
) {
  const w = Math.min(width, height * ratio);
  const h = w / ratio;
  return {
    x: Math.max(0, Math.min(width - w, width * focus[0] - w / 2)),
    y: Math.max(0, Math.min(height - h, height * focus[1] - h / 2)),
    w,
    h,
  };
}
