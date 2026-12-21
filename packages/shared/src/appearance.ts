import { z, visibleText } from './validation.js';

// Only art direction travels in the catalog. Geometry, shaders, text and game
// rules each have their own owner. Omitted values use the renderer's defaults.
const palette = z.enum(['dawn', 'carmine', 'midnight', 'jade', 'wisteria', 'amber']);
const coordinate = z.number().min(0).max(1);

// These are works, not draft revisions or rarity tiers. Both card kinds
// can use any of the same plates, including the separate Scarlet remake.
export const CompositionSchema = z.enum([
  'th01',
  'th02',
  'th03',
  'th04',
  'th05',
  'th06',
  'th06nc',
  'th07',
  'th08',
  'th09',
  'th10',
  'th11',
  'th12',
  'th13',
  'th14',
  'th15',
  'th16',
  'th17',
  'th18',
  'th19',
  'th20',
]);

// Additional plates share a work with its base plate. This registry never
// participates in work selection or pilgrimage eligibility.
export const PLATE_WORKS = { 'spring-reply': 'th07' } as const satisfies Record<
  string,
  z.infer<typeof CompositionSchema>
>;
export type Plate = keyof typeof PLATE_WORKS;
export const CardAppearanceSchema = z
  .strictObject({
    composition: CompositionSchema.optional(),
    plate: z.enum(Object.keys(PLATE_WORKS) as Plate[]).optional(),
    stock: z.enum(['washi', 'cotton', 'black-core', 'gloss']).optional(),
    finish: z.enum(['gold', 'silver', 'varnish', 'prism', 'deboss']).optional(),
    focus: z.tuple([coordinate, coordinate]).optional(),
    panorama: z
      .strictObject({
        id: visibleText.trim().max(64),
        half: z.enum(['left', 'right']),
      })
      .optional(),
  })
  .refine(({ plate, composition }) => !plate || PLATE_WORKS[plate] === composition, {
    path: ['plate'],
    message: '印版必须属于指定作品',
  });

export type Composition = z.infer<typeof CompositionSchema>;

export function cardComposition(card: { kind: string; appearance: CardAppearance }): Composition {
  return card.appearance.composition ?? (card.kind === 'character' ? 'th07' : 'th08');
}

export const PackAppearanceSchema = z.strictObject({
  illustration: z
    .enum([
      'gate',
      'platform',
      'eclipse',
      'umbrella',
      'portraits',
      'voices',
      'wish',
      'telescope',
      'rift',
      'new-moon',
      'mic',
      'choir',
      'pair',
      'lanterns',
      'radio',
      'scroll',
      'calendar',
      'atlas',
      'chairs',
      'mirror',
      'twins',
      'day',
      'sticks',
      'snow',
    ])
    .optional(),
  palette: palette.optional(),
  wrap: z.enum(['foil', 'paper', 'glassine']).optional(),
});

export type CardAppearance = z.infer<typeof CardAppearanceSchema>;
export type PackAppearance = z.infer<typeof PackAppearanceSchema>;
export type PrintPalette = z.infer<typeof palette>;
