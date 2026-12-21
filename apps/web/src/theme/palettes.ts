import type { ThemeVariant } from '@m3e/web/theme';

export const PALETTE_KEY = 'hifuu_palette';
export const THEME_KEY = 'hifuu_theme';

// The order is shared by all palette buttons. Keep ids stable when tuning the colors.
export const PALETTES = [
  { id: 'violet', seed: '#6150AC', variant: 'fidelity' },
  { id: 'teal', seed: '#188567', variant: 'content' },
  { id: 'rose', seed: '#AC3569', variant: 'content' },
  { id: 'blue', seed: '#1972B0', variant: 'vibrant' },
  { id: 'gold', seed: '#9D651F', variant: 'fidelity' },
  { id: 'silver', seed: '#516478', variant: 'neutral' },
] as const satisfies readonly { id: string; seed: string; variant: ThemeVariant }[];

export type Palette = (typeof PALETTES)[number];
export const DEFAULT_PALETTE = PALETTES[0];

export function resolvePalette(saved: string | null): Palette {
  return PALETTES.find((palette) => palette.id === saved) ?? DEFAULT_PALETTE;
}

export function nextPalette(current: Palette): Palette {
  const index = PALETTES.findIndex((palette) => palette.id === current.id);
  return PALETTES[index + 1] ?? DEFAULT_PALETTE;
}
