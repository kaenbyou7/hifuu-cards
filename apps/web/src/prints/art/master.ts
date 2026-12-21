import { CARD, PACK, PANORAMA, type Paper } from '../spec.js';
import { back, panorama } from './crossing.js';
import { clip, crop, ink, inks, rect } from './engraving.js';
import { lights, motifs } from './motifs.js';
import { wrapper } from './wrappers.js';

// Keep the vector sources available from startup. Decode only requested
// sizes into the bounded plate cache, without a request on first reveal.
const faces = import.meta.glob<string>('./faces/*.svg', { query: '?raw', import: 'default', eager: true });

export function master(spec: Paper, width: number, height: number) {
  const key = spec.illustration;
  const dimensions = `width="${width}" height="${height}"`;
  if (spec.palette === undefined) {
    const read = (suffix: string) => {
      const svg = faces[`./faces/${key}${suffix}.svg`];
      if (!svg) throw new Error('MISSING_CARD_PLATE');
      return svg.replace('<svg ', `<svg ${dimensions} `);
    };
    return { color: read(''), finish: read('.spot') };
  }
  const palette = inks[spec.palette];
  const size = spec.wrap ? PACK : key === 'panorama' ? PANORAMA : CARD;
  const layers = spec.wrap ? wrapper(spec.illustration, spec.wrap, palette) : key === 'panorama' ? panorama() : back();
  const die = clip('die', rect(0, 0, CARD.width, CARD.height, ink, `rx="${CARD.radius}"`));
  const shapes = motifs(palette, spec.palette === 'dawn', layers.color.includes('#lily'));
  const plate = (body: string, defs: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" ${dimensions} viewBox="0 0 ${size.width} ${size.height}" preserveAspectRatio="xMidYMid meet"><defs>${die}${defs}</defs>${size === CARD ? crop('die', body) : body}</svg>`;
  return { color: plate(layers.color, shapes), finish: plate(layers.finish, lights) };
}
