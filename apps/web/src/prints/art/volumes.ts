import { PACK, SNOW_SEAL_PATH, type Cover } from '../spec.js';
import {
  type Inks,
  type Plate,
  burst,
  clip,
  crop,
  crescent,
  emboss,
  grad,
  ink,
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
  varnish,
} from './engraving.js';

type Volume = Exclude<Cover, 'gate' | 'umbrella' | 'platform' | 'eclipse'>;
const ends = 'stroke-linecap="round" stroke-linejoin="round"';
const dot = 'stroke-dasharray="2 9" stroke-linecap="round"';

const foil = (d: string, w = 2) => line(d, metal, w, ends);
const portrait = (fill: string) =>
  path(
    'M-106 193C-103 85-76 75-29 53L-26 28C-41 17-55-10-54-42C-53-120 54-120 54-42Q55 4 26 28L29 53C76 75 103 85 106 193Z',
    fill,
  );
const frame = (color: string) => line('M-113 190V-35A113 113 0 0 1 113-35V190Z', color, 4);
const echo = (c: string) => repeat(7, (i) => ring(349, 409, 119 + i * 26, c, i === 5 ? 3 : 1.5));
const trails = (tint: string) =>
  repeat(18, (i) =>
    ring(
      538,
      202,
      69 + i * 24,
      tint,
      i % 4 === 0 ? 3 : 1.4,
      `stroke-dasharray="${60 + i * 12} 32 31 12" stroke-dashoffset="${i * i}"`,
    ),
  );
const tripod = (c: string) => line('M213 671L352 386L493 673M352 386V651', c, 20);
const scope = (body: string, shine: string) =>
  move(
    353,
    386,
    rect(-196, -17, 102, 34, body) +
      rect(-130, -33, 212, 66, body) +
      rect(-32, -53, 236, 106, body) +
      rect(175, -68, 38, 136, body, 'rx="6"') +
      line('M-117-23H-45M-17-40H165M157-52V53M-11-52V53M190-57V57', shine, 6) +
      ring(0, 0, 18, shine, 3),
    1,
    -31,
  );
const disc = (c: string) => round(352, 376, 174, c);
const wave = (tint: string) =>
  repeat(46, (i) => {
    const a = 20 + Math.sin(i * 0.78) ** 2 * 88 + Math.cos(i * 2.3) ** 4 * 28;
    return rect(i * 16 - 6, 391 - a, 5, a * 2, tint, 'rx="2"');
  });
const thread = (k: number) =>
  `M-30 ${180 + k * 44}C199 ${370 - k * 28} 90 ${665 - k * 18} 344 401S527 ${113 + k * 63} 755 ${520 - k * 31}`;
const dial = (c: string) => rect(348, 338, 216, 62, c, 'rx="6"');
const signal = (c: string) => repeat(4, (i) => ring(457, 235, 30 + i * 27, c, i === 0 ? 4 : 2.5));
const seats = (wood: string, cushion: string) =>
  move(
    352,
    392,
    burst(
      5,
      72,
      line('M-43-205V-151M43-205V-151', wood, 10) +
        line('M-56-201Q0-231 56-201', wood, 19, ends) +
        rect(-53, -166, 106, 56, wood, 'rx="14"') +
        rect(-44, -157, 88, 38, cushion, 'rx="8"'),
    ),
  );
const bowl = (c: string) => path('M235 404H469L441 592H263Z', c);
const shine = (c: string) => path('M167 292L346 160L167 389ZM227 537L537 313V375L269 563Z', c);
const water = (c: string) =>
  repeat(28, (i) => line(`M${76 + Math.sin(i * 3) * 58} ${391 + i * 9}h${512 + Math.sin(i) * 47}`, c, i % 5 ? 1.2 : 3));
// One sliver of light, two intersecting circular arcs. The dark
// limb fades into the sky instead of tracing a second bright rim.
const sliver = (c: string) => move(352, 387, path('M0-188A188 188 0 1 0 188 0A160 160 0 1 1 0-188Z', c), 1, -15);
const twinMoons = (a: string, b: string) =>
  move(298, 267, crescent(106, a), 1, 2) + move(401, 511, crescent(106, b), 1, 182);

// The lettering is applied later. Keep the entire writing surface clear
// even when there's no inscription (inventory and market samples).
const note = 'M-263-56L-231-76H230L263-53V55L230 76H-229L-263 53Z';
const label = ({ wash, accent, mid }: Inks, coating?: string) =>
  move(
    352,
    405,
    path(note, coating ? matte : '#fffae8') +
      line(note, coating ?? mid, 5) +
      (coating
        ? ''
        : line('M-234 36H234', wash, 1.5, dot) +
          repeat(2, (i) => round(i ? 237 : -237, 0, 8, accent) + ring(i ? 237 : -237, 0, 12, wash, 2))),
  );

// The illustration and its small spot plate share the same geometry. Keep
// the band around y=405 free for the handwritten wish and destination.
function picture(id: Volume, p: Inks): Plate {
  const { paper, light, wash, mid, deep, accent } = p;
  const cream = '#fff6dc';
  const shadow = '#121027';
  switch (id) {
    case 'portraits': {
      const windows = (spot: boolean) =>
        move(166, 397, frame(spot ? matte : wash) + portrait(spot ? matte : mid), 0.85, -9) +
        move(538, 397, frame(spot ? matte : wash) + portrait(spot ? matte : wash), 0.85, 9) +
        move(352, 389, portrait(spot ? matte : deep), 1.13) +
        move(352, 388, frame(spot ? metal : paper), 1.15) +
        line('M0 567Q354 634 704 567L704 653H0', spot ? matte : deep, 45) +
        star(352, 499, 46, spot ? metal : paper);
      return {
        color: round(352, 353, 221, light) + windows(false) + ring(352, 499, 58, light, 1.8, dot),
        finish: ring(352, 353, 221, varnish, 7) + windows(true),
      };
    }
    case 'voices': {
      const bubble = (x: number, y: number, s: number, angle: number, c: string, rev: boolean) => {
        const d = rev ? 'M64 54L100 96L34 69' : 'M-64 54L-100 96L-34 69';
        return move(
          x,
          y,
          path(d, c) +
            rect(-133, -69, 266, 138, c, 'rx="67"') +
            (c === matte ? '' : repeat(3, (i) => round(-51 + 51 * i, 0, 12, i === 2 ? accent : deep))),
          s,
          angle,
        );
      };
      const dialogue = (spot: boolean) =>
        bubble(256, 309, 1.23, -12, spot ? matte : paper, false) +
        bubble(450, 474, 1.12, 11, spot ? matte : light, true) +
        star(531, 248, 33, spot ? metal : cream) +
        star(144, 506, 24, spot ? metal : cream);
      return { color: op(0.43, echo(light)) + dialogue(false), finish: echo(varnish) + dialogue(true) };
    }
    case 'wish': {
      const tail = 'M130 147Q281 132 309 245C336 443 678 450 543 565Q470 626 314 552T-35 522';
      const knot = (spot: boolean) =>
        move(
          317,
          259,
          path('M0 0C-171-170-170 54 0 0C106-182 186-34 0 0', spot ? matte : accent) +
            path('M-12 0L-128 192L-73 169L-54 217L7 9L46 187L68 148L116 162L12-4', spot ? matte : accent) +
            round(0, 0, 22, spot ? matte : paper) +
            star(0, 0, 14, spot ? metal : accent),
          1,
          -9,
        );
      return {
        color:
          line(tail, paper, 7) +
          star(130, 147, 24, cream) +
          move(516, 221, crescent(85, paper), 1, 28) +
          knot(false) +
          move(231, 549, star(0, 0, 46, light) + star(0, 0, 28, cream) + ring(0, 0, 57, light, 2, dot)) +
          stars(39, 122, 626, 474, 96) +
          label(p),
        finish: foil(tail, 6) + star(130, 147, 24, metal) + knot(true) + star(231, 549, 46, metal) + label(p, varnish),
      };
    }
    case 'telescope': {
      return {
        color:
          op(0.56, trails(light)) +
          stars(0, 113, 704, 512, 156) +
          star(542, 202, 38, cream) +
          tripod(shadow) +
          scope(shadow, paper) +
          round(352, 389, 23, accent) +
          ring(352, 389, 15, paper, 3),
        finish: op(0.5, trails(varnish)) + star(542, 202, 38, metal) + tripod(matte) + scope(emboss, metal),
      };
    }
    case 'rift': {
      const rift = 'M-56 528C89 501 139 199 457 296Q614 335 749 170C605 632 295 417 196 489Q69 562-56 528Z';
      const watch = (x: number, y: number, s: number) =>
        move(
          x,
          y,
          path('M-65 0Q-2-56 65 0Q-1 57-65 0', paper) +
            round(0, 0, 25, accent) +
            round(0, 0, 13, shadow) +
            round(6, -8, 5, cream),
          s,
          -16,
        );
      const knots = (spot: boolean) =>
        repeat(2, (i) =>
          move(
            i ? 589 : 113,
            i ? 262 : 521,
            path('M0 0L-63-51L-70 47ZM0 0L74-44L69 42Z', spot ? matte : accent) + round(0, 0, 12, spot ? metal : paper),
            1,
            i ? 34 : 24,
          ),
        );
      return {
        color:
          move(358, 387, burst(32, 11.25, line('M0-139V-318', wash, 1.7))) +
          ring(358, 387, 227, light, 2) +
          path(rift, '#12091f') +
          line(rift, light, 5) +
          watch(208, 411, 0.65) +
          watch(354, 378, 1.12) +
          watch(496, 358, 0.55) +
          knots(false),
        finish:
          ring(358, 387, 227, varnish, 3) +
          path(rift, matte) +
          foil(rift, 5) +
          round(354, 378, 13, metal) +
          knots(true),
      };
    }
    case 'new-moon': {
      return {
        color:
          stars(33, 132, 633, 430, 99, '#d8e7f5') +
          ring(352, 387, 219, '#67748a', 1.5, dot) +
          round(352, 387, 188, '#0a0d17') +
          sliver('#f6f3e5') +
          star(510, 236, 27, cream) +
          star(546, 259, 8, cream),
        finish: ring(352, 387, 188, emboss, 6) + sliver(varnish) + star(510, 236, 27, metal),
      };
    }
    case 'mic': {
      const grille = repeat(7, (i) => line(`M-58 ${-72 + i * 23}h39m38 0h39`, deep, 10, ends));
      const mic =
        rect(-70, -131, 140, 235, paper, 'rx="65"') +
        grille +
        line('M-98 0V40A98 98 0 0 0 98 40V0M0 138V229M-62 229H62', paper, 14, ends);
      return {
        color:
          wave(wash) +
          disc(deep) +
          ring(352, 376, 182, light, 3) +
          move(352, 356, mic, 1.1) +
          round(352, 431, 9, accent),
        finish:
          op(0.4, wave(varnish)) +
          disc(matte) +
          ring(352, 376, 182, metal, 4) +
          move(352, 356, rect(-70, -131, 140, 235, emboss, 'rx="65"'), 1.1),
      };
    }
    case 'choir': {
      const song = (tint?: string) =>
        repeat(9, (i) =>
          line(thread(i), tint ?? (i % 3 === 1 ? paper : i % 3 === 0 ? accent : light), i === 3 ? 12 : 4),
        );
      const mouths = (spot: boolean) =>
        repeat(5, (i) =>
          move(
            96 + 128 * i,
            [213, 525, 394, 224, 491][i] ?? 0,
            path('M-24 30L-42 56L7 40', spot ? matte : paper) +
              round(0, 0, 42, spot ? matte : paper) +
              (spot ? '' : repeat(3, (j) => round(15 * j - 15, 0, 4.5, deep))),
            0.85 + (i % 2) * 0.42,
            i * 31 - 62,
          ),
        );
      return {
        color: op(0.42, ring(352, 390, 238, paper, 2, dot) + ring(352, 390, 246, paper)) + song() + mouths(false),
        finish: song(varnish) + foil(thread(3), 6) + mouths(true),
      };
    }
    case 'pair': {
      const umbrella = (fabric: string, trim: string) =>
        line('M0-88V147Q0 193 39 172L43 153', trim, 7, ends) +
        path('M-150 35Q-121-70 0-70Q121-70 150 35Q115 12 75 35Q39 12 0 35Q-39 12-75 35Q-115 12-150 35', fabric) +
        line('M-150 35Q-121-70 0-70Q121-70 150 35M-75 34Q-66-39 0-70Q66-39 75 34M0-70V35', trim, 2.4);
      const rain = repeat(54, (i) => line(`M${(i * 183) % 745} ${((i * 91) % 518) + 111}l-28 63`, paper, 1.8));
      return {
        color:
          op(0.56, rain) +
          round(370, 347, 189, light) +
          move(226, 338, umbrella(accent, paper), 1.1, -19) +
          move(479, 409, umbrella(deep, paper), 1.2, 21),
        finish: op(
          0.7,
          move(226, 338, umbrella(varnish, metal), 1.1, -19) + move(479, 409, umbrella(emboss, metal), 1.2, 21),
        ),
      };
    }
    case 'lanterns': {
      const cord = 'M2 137Q352 323 702 137';
      // Hang the distant pair first on both plates. The centre lantern
      // overlaps both of its neighbours and has to be printed last.
      const lights = (spot: boolean) =>
        [0, 6, 1, 5, 2, 4, 3]
          .map((i) => {
            const size = [0.6, 0.76, 0.86, 1.16, 0.86, 0.76, 0.6][i] ?? 1;
            const x = 70 + i * 94,
              t = (x - 2) / 700,
              y = 137 + 372 * t * (1 - t);
            const body = spot ? varnish : i % 2 ? light : accent;
            const ribs = spot ? metal : i % 2 ? accent : paper;
            const cap = (offset: number) =>
              rect(-29, offset, 58, 16, spot ? emboss : mid, 'rx="4"') +
              line(`M-25 ${offset + 8}h50`, spot ? metal : light, 3);
            return (
              line(`M${x} ${y}v${60 + (i % 2) * 37}`, spot ? emboss : paper, 2) +
              move(
                x,
                y + 60 + (i % 2) * 37,
                rect(-51, 0, 102, 164, body, 'rx="47"') +
                  repeat(7, (j) => line(`M-44 ${26 + j * 18}q44 9 88 0`, ribs, 2)) +
                  line('M0 167V210', ribs, 4) +
                  point(0, 202, 10, ribs) +
                  path('M-4 210H4L10 236H-10Z', spot ? varnish : accent) +
                  cap(-9) +
                  cap(155),
                size,
                (i - 3) * 3,
              )
            );
          })
          .join('');
      return {
        color: stars(16, 195, 672, 410, 130, light) + line(cord, paper, 3) + lights(false),
        finish: lights(true),
      };
    }
    case 'radio': {
      const body = (spot: boolean) =>
        line('M228 352L457 235', spot ? matte : paper, 9) +
        round(457, 235, 14, spot ? metal : light) +
        rect(94, 287, 516, 258, spot ? matte : deep, 'rx="30"') +
        rect(100, 279, 504, 258, spot ? matte : wash, 'rx="28"');
      return {
        color:
          op(0.6, signal(light)) +
          body(false) +
          rect(110, 290, 484, 236, deep, 'rx="20"') +
          round(226, 407, 98, mid) +
          repeat(13, (i) => {
            const d = Math.sqrt(90 ** 2 - ((i - 6) * 14) ** 2);
            return line(`M${226 - d} ${323 + i * 14}h${2 * d}`, light, 6, ends);
          }) +
          dial(paper) +
          repeat(24, (i) => rect(357 + i * 8.45, 338, 2, i % 4 === 0 ? 33 : 18, mid)) +
          rect(486, 338, 5, 62, accent) +
          repeat(3, (i) => round(383 + i * 72, 462, 26, light) + line(`M${383 + i * 72} 462l8-23`, deep, 4)),
        finish: signal(metal) + body(true) + dial(varnish) + ring(226, 407, 98, metal, 4),
      };
    }
    case 'scroll': {
      // Both bends have an inner radius of 28. Keep the imitation
      // writing on the straight runs so columns never bunch up.
      const strip = 'M145 210H479a80 80 0 0 1 0 160H225a80 80 0 0 0 0 160H537';
      const roller = (x: number, y: number, spot: boolean) =>
        move(
          x,
          y,
          rect(-14, -80, 28, 160, spot ? emboss : deep, 'rx="4"') +
            rect(-30, -61, 60, 122, spot ? varnish : accent, 'rx="7"') +
            line('M-22-50H22M-22 50H22M-16-39V39', spot ? metal : light, 5, ends),
        );
      const rollers = (spot: boolean) => roller(145, 210, spot) + roller(537, 530, spot);
      const text = (x: number, y: number) =>
        repeat(10, (i) =>
          line(
            `M${x + i * 27} ${y - 26}v${i % 3 === 0 ? 32 : 52}`,
            mid,
            7,
            i % 2 ? 'stroke-dasharray="9 7 14 6"' : 'stroke-dasharray="15 7 7 7"',
          ),
        );
      return {
        color:
          repeat(12, (i) => ring(372, 374, 101 + i * 13, wash, 1.5)) +
          line(strip, paper, 104) +
          line(strip, wash, 84) +
          line(strip, paper, 80) +
          text(202, 210) +
          text(226, 370) +
          text(225, 530) +
          rect(174, 507, 35, 41, accent, 'rx="3"') +
          line('M183 516H200V539H183ZM191 516V539', paper, 3) +
          rollers(false),
        finish: line(strip, emboss, 104) + rollers(true),
      };
    }
    case 'calendar':
    case 'day': {
      const old = id === 'calendar';
      const bound = repeat(
        6,
        (i) => round(210 + i * 57, 252, 13, deep) + line(`M${210 + i * 57} 198v54`, paper, 11, ends),
      );
      const date = old
        ? repeat(35, (i) =>
            rect(208 + (i % 7) * 43, 302 + Math.floor(i / 7) * 39, 27, 24, i % 7 === 0 ? accent : wash, 'rx="4"'),
          )
        : move(345, 397, round(0, 0, 61, accent) + burst(12, 30, line('M0-76V-96', accent, 7, ends)));
      const fold = 'M485 554V490H549Z';
      const leaf =
        path('M155 218H549V490L485 554H155Z', paper) +
        date +
        bound +
        path('M477 554L485 490V554Z', wash) +
        path(fold, light) +
        line('M485 554L549 490', mid, 2);
      const scraps = old
        ? ''
        : (
            [
              [73, 417, 28],
              [103, 535, -17],
              [224, 595, 14],
              [326, 587, -24],
              [437, 605, 10],
              [592, 552, 31],
              [634, 465, -26],
            ] as const
          )
            .map(([x, y, angle]) => move(x, y, rect(-19, -11, 38, 22, paper), 1, angle))
            .join('');
      return {
        color:
          move(352, 383, rect(-197, -167, 394, 336, deep), 1, 13) +
          move(352, 383, rect(-197, -167, 394, 336, light), 1, -8) +
          leaf +
          line('M155 276H549', mid, 5) +
          scraps,
        finish: line('M155 276H549', metal, 4) + op(0.55, path(fold, varnish)) + rect(155, 218, 394, 57, emboss),
      };
    }
    case 'atlas': {
      const points = [
        [87, 499],
        [203, 267],
        [311, 294],
        [410, 217],
        [609, 270],
        [551, 522],
        [352, 550],
      ] as const;
      const constellation = `M${points.join('L')}Z`;
      const rose = move(
        352,
        403,
        ring(0, 0, 222, light, 5) +
          markings(192, 72, paper, 6, 9, 23, 3) +
          burst(8, 45, (i) => path('M-27-36L0-186L27-36Z', i % 2 ? wash : light)),
      );
      return {
        color:
          repeat(8, (i) => line(`M${i * 115 - 100} 133L${i * 115 + 100} 664`, wash, 2)) +
          rose +
          line(constellation, paper, 3, dot) +
          points.map(([x, y]) => star(x, y, 16, cream)).join('') +
          label(p),
        finish: ring(352, 403, 222, metal, 4) + foil(constellation) + label(p, emboss),
      };
    }
    case 'chairs': {
      return {
        color:
          ring(352, 392, 241, light, 1, dot) +
          seats(paper, mid) +
          round(352, 392, 96, deep) +
          ring(352, 392, 88, light, 1.5) +
          move(
            352,
            392,
            rect(-36, -44, 72, 88, paper) +
              repeat(4, (i) => line(`M-21 ${-24 + i * 13}h42`, wash, 4)) +
              round(18, 27, 8, accent),
            1.12,
            17,
          ),
        finish: seats(emboss, varnish) + ring(352, 392, 88, metal, 4),
      };
    }
    case 'mirror': {
      const crack =
        'M374 146L301 321L372 394L289 455L329 511L303 611M372 394L425 356L481 398L547 339M289 455L228 449L155 489M301 321L218 265';
      const glass = 'M352 152L537 271V499L352 616L167 499V271Z';
      const pane = (detail: string) => clip('glass', path(glass, ink)) + crop('glass', detail);
      return {
        color:
          grad('facets', [mid, wash, paper, wash, mid].join(' '), 38) +
          ring(352, 385, 242, light, 1.5, dot) +
          path(glass, paint('facets')) +
          pane(op(0.77, shine(paper)) + line(crack, deep, 15, ends) + line(crack, paper, 3)) +
          line(glass, paper, 9) +
          repeat(6, (i) => move(i % 2 ? 632 : 72, 242 + 56 * i, path('M-22-15L22 0L0 46Z', light), 0.8, i * 40)),
        finish: pane(shine(varnish) + foil(crack, 6)) + line(glass, matte, 9),
      };
    }
    case 'twins': {
      return {
        color:
          stars(30, 129, 638, 447, 131, paper) +
          rect(0, 390, 704, 305, deep) +
          op(0.48, water(light)) +
          twinMoons(paper, light) +
          line('M0 388H704', paper, 4) +
          star(407, 202, 18, paper) +
          star(293, 575, 24, paper),
        finish: water(varnish) + foil('M0 388H704', 3) + twinMoons(varnish, varnish),
      };
    }
    case 'sticks': {
      const sticks = (c?: string) =>
        repeat(9, (i) =>
          move(
            352,
            508,
            rect(-14, -285 - (i % 3) * 24, 28, 320, c ?? (i === 6 ? deep : paper), 'rx="5"') +
              rect(-14, -281 - (i % 3) * 24, 28, 40, c ?? accent) +
              line('M0-182V-140', c ?? mid, 4),
            1,
            (i - 4) * 9,
          ),
        );
      const cup =
        bowl(accent) +
        path('M235 404L263 592H304L291 404Z', mid) +
        line('M241 430H463M257 571H447', light, 5) +
        move(352, 503, rect(-38, -38, 76, 76, paper), 1, 45) +
        point(352, 502, 31, accent);
      return {
        color: ring(352, 378, 207, paper, 2, dot) + round(352, 377, 189, light) + sticks() + cup,
        finish: sticks(emboss) + bowl(matte) + foil('M241 430H463M257 571H447', 6) + point(352, 502, 31, metal),
      };
    }
    case 'snow': {
      const flake = (c: string) =>
        burst(6, 60, line('M0-30V-171M-34-140L0-105L34-140M-29-97L0-70L29-97M-12-165L0-182L12-165L0-148Z', c, 8, ends));
      const ice = (c: string) =>
        move(
          352,
          383,
          burst(9, 40, (i) => move(0, -202, flake(c), 0.23, 20 * i)),
        );
      const six = (c: string) => line(SNOW_SEAL_PATH, c, 31, ends);
      return {
        color:
          stars(26, 130, 652, 440, 122, '#b3f8ff') +
          ice('#b9f2ff') +
          round(352, 383, 143, '#183865') +
          ring(352, 383, 147, '#86cdee', 3, dot) +
          six('#fcffff'),
        finish: ice(metal) + six(varnish),
      };
    }
  }
}

export function volume(id: Volume, p: Inks): Plate {
  const art = picture(id, p);
  // Both plates end at the same wave. Only the sky continues above
  // the illustration, through the tear line and into the sealed end.
  const waves = 'M0 566Q116 656 352 639T704 572';
  const window = clip('window', path(`${waves}V${PACK.seam + 12}H0Z`, ink));
  const scene = (layer: string) => window + crop('window', layer);
  const divider = 'M121 667Q245 690 315 673M389 673Q459 690 583 667';
  const moon = id === 'new-moon';
  const sky = moon ? '#10131c' : id === 'snow' ? '#23508c' : id === 'lanterns' ? '#200f25' : paint('sky');
  const sea = moon ? '#10131c' : id === 'snow' ? '#132644' : p.deep;
  const accent = moon ? '#c6ced9' : id === 'snow' ? '#99ebff' : p.light;
  const weave = repeat(7, (i) =>
    line(`M-50 ${855 + i * 12}Q196 ${741 + i * 14} 352 ${878 + i * 10}T754 ${816 + i * 10}`, accent, 1.4),
  );
  return {
    color:
      rect(0, 0, PACK.width, PACK.height, sky) +
      scene(art.color) +
      path(`${waves}V944H0Z`, sea) +
      op(0.2, weave) +
      line(divider, accent, 2) +
      star(352, 673, 20, accent) +
      repeat(2, (i) => point(i ? 382 : 322, 674, 6, accent)) +
      line('M123 903H581', accent, 1.2, dot),
    finish: scene(art.finish) + line(divider, metal, 2) + star(352, 673, 20, metal) + line('M123 903H581', emboss, 2),
  };
}
