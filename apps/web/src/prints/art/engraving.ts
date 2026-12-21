import type { PrintPalette } from '@hifuu/shared';
import { sequence } from '../spec.js';

// Only authored geometry and palette constants enter these fragments. All
// player text and photos are applied separately, after rasterisation.
export const gold = '#ebc183';
export const ivory = '#fff1c7';
export const ink = '#100f26';
export const red = '#e74330';
export const navy = '#1c2544';
export const cinn = '#ae251e';
export const metal = '#f00';
export const varnish = '#0f0';
export const emboss = '#00f';
// Wrapper coatings use premultiplied RGB. Opaque black knocks out all
// three channels underneath a foreground silhouette, including its edges.
export const matte = '#000';

export interface Inks {
  deep: string;
  mid: string;
  light: string;
  paper: string;
  accent: string;
  wash: string;
  shade: string;
}

export const inks: Record<PrintPalette, Inks> = {
  dawn: {
    deep: '#17142f',
    mid: '#473b6b',
    light: '#f5ac69',
    paper: '#fff1cb',
    accent: '#cc3422',
    wash: '#b46264',
    shade: '#764666',
  },
  carmine: {
    deep: '#2b0d20',
    mid: '#842134',
    light: '#ffb467',
    paper: '#ffe4ba',
    accent: '#e03720',
    wash: '#d44734',
    shade: '#7c1e2f',
  },
  midnight: {
    deep: '#0c142e',
    mid: '#233364',
    light: '#8fbdec',
    paper: '#d8edff',
    accent: '#b33139',
    wash: '#565d99',
    shade: '#343663',
  },
  jade: {
    deep: '#07252e',
    mid: '#125064',
    light: '#a6d5bd',
    paper: '#ffefca',
    accent: '#d75131',
    wash: '#409384',
    shade: '#196065',
  },
  wisteria: {
    deep: '#231332',
    mid: '#563571',
    light: '#ffb9ba',
    paper: '#f8dded',
    accent: '#b72a59',
    wash: '#ae6fae',
    shade: '#674181',
  },
  amber: {
    deep: '#301321',
    mid: '#6c3341',
    light: '#f9cf72',
    paper: '#fff1c8',
    accent: '#a62119',
    wash: '#c87531',
    shade: '#813329',
  },
};

export const f = (n: number) => Math.round(n * 100) / 100;
const radians = (angle: number) => (angle * Math.PI) / 180;
export const repeat = (n: number, draw: (i: number) => string) => Array.from({ length: n }, (_, i) => draw(i)).join('');
export const paint = (id: string) => `url(#${id})`;
export const foil = paint('foil');
export const path = (p: string, fill: string, extra = '') => `<path d="${p}" fill="${fill}" ${extra}/>`;
export const line = (p: string, color: string, width = 1, extra = '') =>
  path(p, 'none', `stroke="${color}" stroke-width="${width}" ${extra}`);
export const round = (x: number, y: number, r: number, c: string, extra = '') =>
  `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${c}" ${extra}/>`;
export const ring = (x: number, y: number, r: number, c = gold, w = 1, extra = '') =>
  round(x, y, r, 'none', `stroke="${c}" stroke-width="${w}" ${extra}`);
export const rect = (x: number, y: number, w: number, h: number, c: string, extra = '') =>
  `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${c}" ${extra}/>`;
export const group = (str: string, att = '') => `<g ${att}>${str}</g>`;
export const op = (a: number, str: string) => group(str, `opacity="${a}"`);
export const def = (name: string, str: string) => group(str, `id="${name}"`);
const transform = (x: number, y: number, s: number, a: number) =>
  `transform="translate(${f(x)} ${f(y)})${a ? ` rotate(${f(a)})` : ''}${s !== 1 ? ` scale(${s})` : ''}"`;
export const move = (x: number, y: number, str: string, s = 1, a = 0, attr = '') =>
  group(str, `${transform(x, y, s, a)} ${attr}`);
export const use = (name: string, x = 0, y = 0, s = 1, a = 0, attr = '') =>
  `<use href="#${name}" ${transform(x, y, s, a)} ${attr}/>`;
export function grad(id: string, stops: string, angle = 90) {
  const vector = `x1="0" y1="0" x2="${f(Math.cos(radians(angle)))}" y2="${f(Math.sin(radians(angle)))}"`;
  const tags = stops
    .replaceAll('#', '')
    .split(' ')
    .map((s, i, l) => {
      const [color, a = '1', p = i / (l.length - 1)] = s.split('/');
      return `<stop offset="${f(+p)}" stop-color="#${color}" stop-opacity="${a}"/>`;
    });
  return `<linearGradient id="${id}" ${vector}>${tags.join('')}</linearGradient>`;
}
export const burst = (n: number, step: number, inside: string | ((i: number) => string), start = 0) =>
  repeat(n, (i) => move(0, 0, typeof inside === 'function' ? inside(i) : inside, 1, start + i * step));
export const star = (x: number, y: number, size: number, color = gold, angle = 0) =>
  use('spark', x, y, size / 10, angle, `color="${color}"`);
export const point = (x: number, y: number, size: number, color = gold) =>
  use('four', x, y, size / 10, 0, `color="${color}"`);
export const clip = (id: string, shape: string) => `<clipPath id="${id}">${shape}</clipPath>`;
export const crop = (id: string, str: string) => group(str, `clip-path="url(#${id})"`);
export function stars(x: number, y: number, w: number, h: number, n: number, col = ivory) {
  const rnd = sequence(n * 1000 + x);
  return repeat(n, (i) => {
    const sx = x + rnd() * w,
      sy = y + rnd() * h,
      r = f(0.6 + rnd() * 1.8);
    return i % 16 === 0
      ? star(sx, sy, f(4 + rnd() * 6), col)
      : round(sx, sy, r, col, `opacity="${f(0.2 + rnd() * 0.8)}"`);
  });
}
export function markings(r: number, count: number, color: string, major = 6, short = 3, long = 11, w = 1.3) {
  let large = '',
    small = '';
  for (let i = 0; i < count; i++) {
    const a = radians((360 * i) / count),
      l = i % major === 0 ? long : short;
    const p = `M${f(r * Math.sin(a))} ${f(-r * Math.cos(a))}l${f(l * Math.sin(a))} ${f(-l * Math.cos(a))}`;
    if (i % major === 0) large += p;
    else small += p;
  }
  return line(large, color, w * 1.4) + line(small, color, w);
}

// A crescent bounded by two circular arcs of radii 100 and 93.
export function crescent(size: number, fill: string) {
  return move(0, 0, path('M0-100A100 100 0 1 0 96 28A93 93 0 0 1 0-100Z', fill), size / 100);
}

export type Plate = { color: string; finish: string };
