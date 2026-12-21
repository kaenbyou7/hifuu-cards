import { HIFUU_SEAL_GLYPH } from '../../assets/brand.js';
import { sequence } from '../spec.js';
import {
  type Inks,
  burst,
  cinn,
  def,
  f,
  gold,
  grad,
  ink,
  ivory,
  line,
  move,
  navy,
  path,
  rect,
  red,
  repeat,
  round,
  star,
  use,
} from './engraving.js';

function wavePattern() {
  const curve = repeat(6, (i) => `M${-30 + 5 * i} 0a${30 - 5 * i} ${30 - 5 * i} 0 0 1 ${60 - 10 * i} 0`);
  return `<pattern id="sea" width="60" height="30" patternUnits="userSpaceOnUse">${def('shell', line(curve, gold, 1.25))}${use('shell', 60)}${use('shell', 30, 15)}${use('shell', 0, 30)}${use('shell', 60, 30)}${use('shell', 30, 45)}</pattern>`;
}
function knot() {
  return (
    path('M-3 0L-4 37L-16 46L-8 52L-19 77L-5 68L-6 104L3 104L2 68L16 77L7 52L16 45L4 36L4 0Z', cinn) +
    line(
      'M-4 0C-40-65-79-6-47 10Q-31 18-1 0Q39-61 58-18 58-4C54 24 16 5 2-2C-13-20-17-34 0-46C19-31 13-12 1 2',
      gold,
      7,
    ) +
    line(
      'M-4 0C-40-65-79-6-47 10Q-31 18-1 0Q39-61 58-18 58-4C54 24 16 5 2-2C-13-20-17-34 0-46C19-31 13-12 1 2',
      cinn,
      3,
    ) +
    round(0, 0, 9, red) +
    star(0, 0, 8, ivory)
  );
}
function lily() {
  // Lycoris: six recurved corollas, fine stamens and long swept anthers.
  const bloom =
    path(
      'M0 2Q-4-25-27-28C-56-33-27-64-23-40Q-32-61-41-44C-48-28-5-45 0 2 M1 3C-2-13-2-20-13-39C-29-74 14-75 4-52C8-74-24-65-10-49Q3-27 1 3 M0 1C-2-21 13-25 11-43C9-68 54-53 32-40C48-55 12-59 17-39Q17-26 0 1 M0 0Q14-40 38-30C68-21 40-8 35-15C45-6 59-29 36-24Q16-26 0 0',
      'currentColor',
    ) +
    path('M-1-1Q-26-33-39-13Q-30-25-14-4L0 0Q31-23 30-6Q29-19 16-15L1 0', '#ff6646') +
    (
      [
        [-55, -64],
        [9, -81],
        [40, -71],
        [71, -47],
      ] as const
    )
      .map(([x, y], i) => {
        return (
          line(`M0 0Q${i * 9 - 20} -56 ${x} ${y}`, i % 2 ? '#f57551' : '#ed4337', 1.65) +
          line(`M${x - 3} ${y + 2}l6 -4`, i % 2 ? '#ffbe78' : '#fa5441', 3)
        );
      })
      .join('');
  return (
    repeat(6, (i) => {
      const angle = (i - 2.5) * 55;
      return move(0, 0, line('M0 0Q-5-24 0-39', '#a22426', 4) + move(0, -39, bloom, 0.88, i % 2 ? 12 : -7), 1, angle);
    }) + round(0, 0, 6, '#ffb163')
  );
}
function clouds() {
  return path(
    'M0 15C-9 15-9 5 0 5H33C38 5 37-1 32-1H15C7-1 6-11 15-11H67C75-11 75-20 67-20H58C50-20 50-29 58-29H172C183-29 183-18 174-18H133C127-18 128-11 133-11H202C212-11 212 0 202 0H104C99 0 99 6 104 6H147C155 6 155 15 147 15Z',
    'currentColor',
  );
}
export const lights = [
  def('spark', path('M0-11C.8-2 1.6-1 8 0C1 1 1 3 0 11C-1 2-1 1-8 0C-1-1-1-2 0-11', 'currentColor')),
  def('four', path('M0-10L3-3L8 0L3 3L0 10L-3 3L-8 0L-3-3Z', 'currentColor')),
].join('');
export function motifs(p: Inks, isDawn: boolean, withLilies: boolean) {
  return [
    grad('foil', 'b17a46 f7cf87 fff4c7 d7a962 fce6ad c59058 fff4bc', 25),

    grad('paperGold', '966237 f0cb76 a37140 b3864f f5d592 976337', 33),
    grad('night', isDawn ? '111127 172040 373863 82546a d47861 f7be77' : [p.deep, p.mid, p.wash, p.light].join(' ')),
    grad(
      'lake',
      isDawn ? 'ffd08b b75f57 764554 34304d 201c39 101127' : [p.light, p.wash, p.shade, p.mid, p.deep].join(' '),
    ),
    grad('moon', 'fffced fff6d0 ffe0a1 efaf60'),

    grad('ink', '0f1026/0 0e0d1f/0.95 0e0e1d'),
    grad(
      'sheet',
      isDawn ? 'ecdcbf fff7db fff8e1 f8e0b8 e5b378' : [p.light, p.paper, 'fff9e9', p.paper, p.light].join(' '),
    ),
    grad('jade', '262141 121b39 1b314b 131630 211e3a', 52),
    grad('sky', [p.deep, p.mid, p.shade, p.wash, p.light].join(' ')),
    grad('velvet', [p.deep, p.mid, p.deep].join(' '), 48),
    grad('silk', [p.deep, p.mid, p.wash, p.accent, p.shade, p.deep].join(' '), 65),
    grad('cbg', '583759 281831 171228 140e1c 2e1129', 25),
    wavePattern(),
    lights,
    def('plum', burst(5, 72, path('M0 0C-33-21-19-57 0-45C17-56 32-25 0 0', 'currentColor')) + round(0, 0, 9, ivory)),
    def('mist', clouds()),
    withLilies ? def('lily', lily()) : '',
    def('knot', knot()),
    def('pine', pine()),
    def(
      'banner',
      path('M0 0L14 3L9 15L17 19L8 35L14 42L1 58L-2 45L-8 39L-2 24L-9 19Z', ivory) +
        line('M9 15L1 13M8 35L-1 28', '#af8050', 1.6),
    ),
    def(
      'seal',
      rect(-19, -19, 38, 38, '#bb2723', 'rx="4"') +
        rect(-16, -16, 32, 32, 'none', 'rx="2" stroke="#f5bd88" stroke-width="1.5"') +
        `<text x="0" y="10" fill="#ffe1aa" text-anchor="middle" font-size="28" font-family="serif">${HIFUU_SEAL_GLYPH}</text>`,
    ),
  ].join('');
}

export function gate() {
  return (
    path('M-191-11Q0 26 191-11L181 9Q0 38-182 9Z', ink) +
    path('M-188-9Q0 27 188-9L176-14Q0 13-176-14Z', '#302038') +
    line('M-183-13Q0 18 183-13', cinn, 3) +
    path('M-168 14Q0 38 168 14L150 29L-150 29Z', '#cc2d1e') +
    [-1, 1]
      .map((side) =>
        move(
          side * 110,
          0,
          path(`M-11 20h22L${15 + 10 * side} 206h-30Z`, '#831e20') +
            path(`M-7 22h11L${9 + 10 * side} 206h-14Z`, '#eb3b1d') +
            path('M-16 20h32l-4 14h-24Z', ink) +
            path(`M${-15 + 9 * side} 182h30l${side * 4} 26h-34Z`, ink),
        ),
      )
      .join('') +
    rect(-156, 57, 312, 14, '#861926') +
    rect(-156, 56, 312, 9, '#e53920') +
    rect(-9, 27, 18, 31, cinn) +
    rect(-16, 24, 32, 40, ink, 'stroke="#b57a37" stroke-width="2"') +
    use('seal', 0, 44, 0.6) +
    line('M-108 76Q0 130 108 76', '#933727', 6) +
    line('M-108 75Q0 129 108 75', '#f09a45', 4, 'stroke-dasharray="3 3"') +
    [-75, -29, 22, 68]
      .map((x, i) => use('banner', x, 99 - x * x * 0.0022, 0.52, 12 - i * 6, 'stroke="#ac6942" stroke-width="1"'))
      .join('') +
    path('M-162 203H162L184 210H-184Z', navy) +
    rect(-202, 210, 404, 7, ink)
  );
}
function pine() {
  return path(
    'M0-103C-3-61-9-15-3 0L6 0Q-2-49 0-103 M0-105L-8-77L-4-78L-17-57L-8-60L-26-39L-9-42L-33-21L-13-23L-38-9Q-23-13-17-11Q-4-17-1-14Q7-16 15-14L42-10L19-23L31-21L12-41L27-38L9-58L18-55L5-77L9-75Z',
    'currentColor',
  );
}
export function cord(start: string, c: string) {
  return line(start, '#390f22', 9) + line(start, c, 6.2) + line(start, '#ff9c61', 1.6, 'stroke-dasharray="10 15"');
}
export function petals(n: number, start: number, end: number, width = 704) {
  const rnd = sequence(844 + n);
  return repeat(n, (i) => {
    let x = rnd() * width;
    const y = rnd() * (end - start) + start;
    if (width === 600 && Math.hypot(x - 300, y - 315) < 164) x = x < 300 ? 75 + rnd() * 42 : 483 + rnd() * 42;
    if (y > 645 && width === 1200 && x > 470 && x < 730) x = x - 286;
    if (y > 645 && width > 650 && x > 186 && x < 517) x = x < 352 ? x - 145 : x + 135;
    return move(
      x,
      y,
      path('M0 0C-3-6-3-13 9-20C9-16 17-4 0 0', i % 5 ? '#e53c2c' : '#ffcb78'),
      f(0.3 + rnd() * 0.78),
      rnd() * 360,
    );
  });
}
export function flowerBank(w: number, top: number, type = 0) {
  const positions: [number, number, number][] = type
    ? [
        [1, 127, 1],
        [74, 158, 0.74],
        [w + 5, 135, 1],
        [w - 41, 49, 0.69],
        [33, 54, 0.56],
      ]
    : [
        [2, 176, 1.15],
        [100, 138, 0.71],
        [47, 64, 0.93],
        [w - 98, 166, 0.78],
        [w - 22, 104, 1.08],
        [w + 4, 3, 0.7],
        [w - 105, 90, 0.52],
      ];
  return move(
    0,
    top,
    positions
      .map(([x, y]) => {
        const dir = x > w / 2 ? -1 : 1;
        return (
          line(`M${x} ${y}q${6 * dir} 80 ${-78 * dir} 263`, '#ae4932', 4) +
          line(`M${x + 3} ${y}q${6 * dir} 80 ${-78 * dir} 263`, gold, 1.6)
        );
      })
      .join('') +
      positions
        .map(([x, y, s], i) =>
          use(
            'lily',
            x,
            y,
            s,
            11 - i * 18,
            `color="${['#bd1f2f', '#dd292a', '#fc4025', '#b21627', '#f33224', '#b6232a', '#ed4428'][i]}"`,
          ),
        )
        .join(''),
  );
}
export function trim(color: string) {
  const corner =
    line('M0 77V22Q22 22 22 0H77M8 89V37Q37 37 37 8H89', color, 2) +
    path('M2 2H16A14 14 0 0 1 2 16Z', color) +
    star(37, 37, 14, color);
  return (
    rect(16, 16, 568, 778, 'none', `stroke="${color}" stroke-width="1.6" rx="12"`) +
    rect(23, 23, 554, 764, 'none', `stroke="${color}" stroke-width="1" rx="7"`) +
    (
      [
        [16, 16],
        [584, 16],
        [584, 794],
        [16, 794],
      ] as const
    )
      .map(([x, y], i) => move(x, y, corner, 1, i * 90))
      .join('')
  );
}
export function crane() {
  return (
    path('M-123-117L-20-60L-19-80L6-52L140-95L54-23L35-16L6 4L-24 1L-67-79L-80-91L-122-80L-90-111Z', ivory) +
    path('M-89-110L-81-91L-123-80Z', '#e65237') +
    path('M-81-91L-89-110L-24 1Z', '#b9713f') +
    path('M-24 1L-21-79L7-54L6 4Z', '#e7a455') +
    path('M-13-26L-2-111L11-56L93-145L31-31L6 4Z', '#f6c678') +
    path('M8-39L93-145L26-33Z', '#fdf1c2') +
    path('M6 4L26-33L140-95L35-16Z', '#d58944') +
    path('M-24 1L-2-111L-8-26L6 4Z', ivory) +
    path('M-9-25L16-39L6 4Z', '#b52a20') +
    line('M-24 1L-9-25L27-33M26-33L33-16', ivory, 1.4)
  );
}
