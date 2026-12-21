import { sequence } from '../spec.js';
import {
  type Inks,
  burst,
  crescent,
  f,
  gold,
  group,
  ink,
  ivory,
  line,
  markings,
  matte,
  metal,
  move,
  op,
  paint,
  path,
  point,
  rect,
  repeat,
  ring,
  round,
  star,
  stars,
  use,
  varnish,
} from './engraving.js';
import { gate } from './motifs.js';

export function peak(base: number, height: number, scale: number, color: string, offset = 0) {
  const rnd = sequence(base * 103);
  let y = 0,
    p = `M-50 700`;
  for (let i = -4; i <= 93; i++) {
    y = y * 0.47 + (rnd() - 0.5) * 14;
    p += `L${i * 8} ${f(base - height * (0.55 * Math.sin(i * 0.17 * scale + offset) + 0.23 * Math.cos(i * 0.31 * scale + 1 + offset) + 0.08 * Math.sin(i * 1.8 * scale)) + y)}`;
  }
  return path(`${p}L800 700Z`, color);
}
function hillside(p: Inks) {
  return (
    peak(425, 36, 0.8, p.wash, 1) +
    peak(459, 45, 0.7, p.shade, -0.3) +
    peak(487, 56, 0.64, p.mid, 1.6) +
    peak(507, 38, 1.1, p.deep, 0.9)
  );
}
export function sideTrees(w: number, y: number, s: number, col: string) {
  const rnd = sequence(w * 13 + y);
  return repeat(31, () => {
    const x = w * rnd(),
      z = (1 - x / w) * s + rnd() * s * 0.4;
    return use('pine', x, y + x * 0.18, f(z), rnd() * 10 - 5, `color="${col}"`);
  });
}
function water(y: number) {
  const rnd = sequence(y);
  return (
    rect(0, y, 704, 267, paint('lake')) +
    group(
      repeat(96, (i) => {
        const xx = rnd() - 0.5,
          yy = rnd() ** 1.7,
          r = (1 - yy) * 190 + 34;
        return line(
          `M${f(352 + xx * r * 2)} ${f(yy * 147 + y)}h${f((1 - Math.abs(xx)) * rnd() * r * 0.6 + 6)}`,
          i % 4 === 0 ? ivory : '#ffbd6a',
          f(rnd() * 3 + 0.6),
        );
      }),
      'opacity=".88"',
    ) +
    path(`M223 ${y}h24l15 77h-15l-8-23 3 35-10-49ZM455 ${y}h24l-9 71 1-31-13 25Z`, '#75152b') +
    repeat(55, (i) => {
      const x = i % 2 ? 236 : 466;
      return line(
        `M${f(x - 25 + rnd() * 34)} ${f(y + 5 + rnd() ** 2 * 86)}h${f(6 + rnd() * 46)}`,
        i % 3 ? '#b64d49' : '#f8a064',
        f(rnd() * 4 + 0.5),
      );
    }) +
    repeat(42, (i) =>
      line(
        `M${f(rnd() * 790 - 90)} ${f(y + rnd() * 133)}h${f(28 + rnd() * 114)}`,
        i % 2 ? '#573558' : '#ffb572',
        f(1 + rnd() * 2),
        'opacity=".7"',
      ),
    )
  );
}
// Only the exposed crown catches light. Stop short of the clouds,
// overhead wires and treeline crossing the lower part of each circle.
function crown(x: number, y: number, radius: number, width: number, span: number) {
  const arc = (Math.PI * radius * span) / 180;
  return move(
    x,
    y,
    ring(0, 0, radius, metal, width, `stroke-dasharray="${f(arc)} ${f(2 * Math.PI * radius)}" stroke-linecap="round"`),
    1,
    -90 - span / 2,
  );
}

export function shrine(p: Inks, spot = false) {
  if (spot) return crown(352, 365, 228, 3, 138) + line('M163 317Q352 355 540 317', varnish, 8);
  const rnd = sequence(1105);
  return (
    rect(0, 0, 704, 1000, ink) +
    rect(0, 45, 704, 523, paint('night')) +
    stars(14, 105, 677, 352, 92) +
    move(
      352,
      365,
      ring(0, 0, 235, gold, 1.3) +
        ring(0, 0, 228, gold, 2) +
        op(0.78, markings(217, 120, gold, 5, 3, 9, 1.5)) +
        round(0, 0, 207, paint('moon')) +
        ring(0, 0, 200, '#edbd77', 1.8) +
        round(0, 0, 190, 'none', 'stroke="#ecb967" stroke-dasharray="1 8" stroke-width="1.3"') +
        burst(12, 30, round(0, -235, 3, gold), 15) +
        burst(8, 45, star(0, -235, 13, ivory)),
    ) +
    op(
      0.38,
      group(
        use('mist', 72, 324, 0.74) +
          use('mist', 289, 245, 0.54) +
          use('mist', 322, 270, 1) +
          use('mist', 223, 339, 0.7),
        'color="#f5bc6a"',
      ),
    ) +
    op(
      0.8,
      group(use('mist', -30, 289, 0.97) + use('mist', 519, 376, 1.3) + use('mist', 481, 299, 0.45), 'color="#f4b071"'),
    ) +
    line('M0 210Q129 153 218 187M704 214Q570 170 479 188', gold, 1.4) +
    star(118, 192, 12) +
    star(557, 188, 7) +
    op(0.68, ring(352, 365, 314, ivory, 1, 'stroke-dasharray="3 8"')) +
    hillside(p) +
    group(use('mist', -92, 471, 1) + use('mist', 523, 492, 1), 'color="#d5937b"') +
    sideTrees(185, 495, 0.86, '#212343') +
    move(
      704,
      0,
      repeat(40, () => {
        const x = 240 * rnd();
        return use('pine', -x, 488 + x * 0.3, f((1 - x / 240) * 1.05 + rnd() * 0.3), 0, 'color="#22233e"');
      }),
    ) +
    path('M-1 478Q109 503 263 542H478Q644 466 706 492V620H-1Z', '#22233e') +
    water(539) +
    move(352, 327, gate()) +
    path('M0 488Q41 483 104 523L242 558H0ZM704 469L681 496L642 487L540 553L704 548Z', ink) +
    sideTrees(121, 523, 1.32, ink) +
    [0, 27, 39, 72, 91, 100, 116]
      .map((z, i) => use('pine', 704 - z, 552, 1.5 - 0.17 * i, 1, 'color="#111127"'))
      .join('')
  );
}

export function train(p: Inks, spot = false) {
  if (spot) return crown(456, 315, 183, 1.8, 110) + star(456, 122, 14, metal);
  const sky =
    rect(0, 0, 704, 700, paint('night')) +
    stars(0, 0, 704, 440, 100) +
    round(456, 315, 172, paint('moon')) +
    ring(456, 315, 183, ivory, 1.2) +
    op(0.64, ring(456, 315, 193, gold, 2, 'stroke-dasharray="1 6"')) +
    star(456, 122, 14) +
    star(649, 315, 15) +
    star(263, 315, 11) +
    group(
      use('mist', 83, 293, 0.8) + use('mist', 502, 273, 1.2) + use('mist', -42, 351, 1.2) + use('mist', 402, 367, 1.4),
      `color="${p.light}" opacity=".86"`,
    ) +
    peak(404, 63, 0.79, p.wash, 1.1) +
    peak(425, 48, 1.17, p.shade, 1.3) +
    peak(492, 65, 0.94, p.deep);
  const carriage =
    path('M0 0Q0-8 7-8H208Q215-8 215 0V66H0Z', ink) +
    rect(3, 3, 209, 52, p.accent) +
    rect(3, 41, 209, 5, ivory) +
    repeat(
      8,
      (i) =>
        rect(15 + i * 24, 12, 18, 21, ink, 'rx="2"') +
        rect(16 + i * 24, 13, 16, 16, i === 4 ? p.mid : ivory) +
        line(`M${16 + i * 24} 18h16`, gold),
    ) +
    repeat(2, (i) => round(i * 160 + 24, 65, 12, ink) + ring(i * 160 + 24, 65, 8, p.shade, 3));
  const bridge =
    rect(0, 0, 724, 12, ink) +
    rect(0, 14, 724, 4, ink) +
    repeat(6, (i) =>
      move(
        i * 124,
        18,
        path('M0 180V0H125V180H115V75A52 52 0 0 0 11 75V180Z', ink) +
          line('M5 165V67A57 57 0 0 1 119 67V168', p.mid, 3),
      ),
    );
  const pole =
    path('M-5 303V0H5V303ZM-46 22H46V28H-46ZM-34 54H34V58H-34Z', ink) +
    repeat(4, (i) => rect(24 * i - 36, 14, 6, 10, ink));
  return (
    sky +
    move(
      -29,
      469,
      rect(-8, 1, 740, 240, paint('lake')) +
        move(
          -119,
          -72,
          repeat(3, (i) => move(218 * i, 0, carriage)),
        ) +
        move(
          535,
          -72,
          path('M0-6Q63-7 76 8L106 51L105 69H0Z', ink) +
            path('M3 3H68L96 52H3Z', p.accent) +
            path('M16 11H66L79 32H16Z', ivory) +
            line('M7 44H85', ivory, 4) +
            round(95, 50, 6, ivory) +
            path('M104 48L208 35V64L104 54Z', ivory, 'opacity=".45"'),
        ) +
        bridge,
      1,
      3,
    ) +
    move(114, 212, pole, 1.1) +
    move(260, 279, pole, 0.74) +
    line(
      'M-10 166Q69 223 114 239Q178 282 260 294Q429 373 751 297M-10 197Q52 239 88 238Q185 312 239 293Q460 363 751 281',
      ink,
      2.3,
    ) +
    move(0, 400, sideTrees(135, 139, 1.27, ink)) +
    move(594, 458, sideTrees(152, 86, 1.34, ink))
  );
}

function astrolabe(radius: number, color = gold) {
  const web =
    op(0.75, burst(6, 30, ring(0, -112, 122, color, 1.2), 15)) +
    burst(3, 120, line('M0-214L184 107H-184Z', color, 1.2)) +
    ring(0, 0, 248, color, 3) +
    ring(0, 0, 238, color, 1.5) +
    ring(0, 0, 220, color, 1.4) +
    markings(240, 180, color, 5, 4, 16, 1.2) +
    burst(12, 30, star(0, -248, 12, ivory)) +
    burst(12, 30, point(0, -220, 6, color), 15) +
    line('M-262 0H262M0-262V262', color, 1.2);
  return move(0, 0, web, radius / 248);
}

export function eclipse(p: Inks, spot = false) {
  if (spot) return crown(352, 364, 241, 3, 209) + crown(352, 364, 153, 2, 246);
  const rnd = sequence(84669);
  return (
    rect(0, 0, 704, 700, paint('sky')) +
    op(
      0.56,
      repeat(300, () => {
        const x = rnd() * 712;
        return round(x, 426 - x * 0.24 + (rnd() + rnd() + rnd() - 1.5) * 102, 1 + rnd() * 2, ivory);
      }),
    ) +
    stars(12, 104, 680, 400, 184) +
    move(
      352,
      364,
      astrolabe(241) +
        round(0, 0, 159, p.deep) +
        ring(0, 0, 153, ivory, 2) +
        stars(-99, -99, 198, 198, 48) +
        crescent(127, paint('moon')) +
        star(43, -36, 44, ivory) +
        star(13, 25, 17) +
        star(89, -42, 7) +
        op(0.85, burst(24, 15, point(0, -180, 7, ivory))),
    ) +
    peak(531, 77, 0.7, p.shade) +
    peak(568, 88, 0.89, p.mid) +
    peak(584, 43, 0.79, p.deep) +
    move(24, 0, sideTrees(156, 588, 1.3, ink)) +
    move(504, 0, sideTrees(230, 562, 1.12, ink))
  );
}

function umbrella(p: Inks) {
  return (
    rect(-8, -9, 16, 435, ink) +
    rect(3, 0, 3, 424, gold) +
    round(0, 0, 222, p.accent) +
    round(0, 0, 196, p.wash) +
    burst(
      32,
      11.25,
      path('M0 0L0-223L44-220Z', p.deep, 'opacity=".3"') +
        path('M0 0L0-222L16-222Z', p.light, 'opacity=".48"') +
        line('M0 0L0-226', ink, 3) +
        line('M2 0L2-218', gold, 1.2),
    ) +
    ring(0, 0, 210, p.deep, 3) +
    ring(0, 0, 201, ivory, 2) +
    ring(0, 0, 165, gold, 4) +
    ring(0, 0, 158, ivory, 1.5) +
    ring(0, 0, 84, ink, 3) +
    burst(16, 22.5, use('plum', 0, -182, 0.26, 24, `color="${ivory}"`), 5.625) +
    round(0, 0, 26, p.deep) +
    round(0, 0, 15, gold) +
    round(0, 0, 9, ink)
  );
}

export function parasols(p: Inks, spot = false) {
  const canopy = (inks: Inks) => (spot ? round(0, 0, 222, matte) + ring(0, 0, 201, metal, 3) : umbrella(inks));
  const groupOfThree =
    move(219, 332, canopy(p), 0.92, -36) +
    move(528, 479, canopy({ ...p, accent: p.wash, wash: p.mid }), 0.76, 18) +
    move(346, 532, canopy(p), 0.36, 12);
  if (spot) return groupOfThree;
  const rnd = sequence(888);
  return (
    rect(0, 0, 704, 727, paint('velvet')) +
    op(0.26, rect(0, 0, 704, 633, paint('sea'))) +
    round(463, 284, 168, paint('moon')) +
    ring(463, 284, 179, ivory, 1.5) +
    group(use('mist', 511, 326, 1.1) + use('mist', -14, 257, 1.3), `color="${p.wash}"`) +
    hillside(p) +
    repeat(88, () => {
      const x = rnd() * 764;
      return line(`M${f(x)} ${f(92 + rnd() * 418)}l-35 109`, ivory, rnd() + 0.6, 'opacity=".24"');
    }) +
    groupOfThree
  );
}
