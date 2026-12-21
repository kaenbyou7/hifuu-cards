import { SNOW_SEAL_PATH, type Cover } from '../spec.js';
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
const echo = (c: string) => repeat(7, (i) => ring(349, 409, 147 + i * 31, c, i === 5 ? 3 : 1.5));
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
const wave = (tint: string) =>
  repeat(46, (i) => {
    const a = 20 + Math.sin(i * 0.78) ** 2 * 88 + Math.cos(i * 2.3) ** 4 * 28;
    return rect(i * 16 - 6, 391 - a, 5, a * 2, tint, 'rx="2"');
  });
const thread = (k: number) =>
  `M-30 ${180 + k * 44}C199 ${370 - k * 28} 90 ${665 - k * 18} 344 401S527 ${113 + k * 63} 755 ${520 - k * 31}`;
const signal = (c: string) => repeat(4, (i) => ring(457, 235, 42 + i * 46, c, i === 0 ? 4 : 2));
const seats = (c: string) =>
  move(
    352,
    392,
    burst(
      5,
      72,
      rect(-52, -212, 104, 18, c, 'rx="9"') +
        line('M-40-203V-148M40-203V-148', c, 6) +
        path('M-46-173H46L55-113H-55Z', c) +
        line('M-42-118V-91M42-118V-91', c, 7),
    ),
  );
const shine = (c: string) => path('M167 292L346 160L167 389ZM227 537L537 313V375L269 563Z', c);
const water = (c: string) =>
  repeat(28, (i) => line(`M${76 + Math.sin(i * 3) * 58} ${391 + i * 9}h${512 + Math.sin(i) * 47}`, c, i % 5 ? 1.2 : 3));
const twinMoons = (a: string, b: string) =>
  move(298, 267, crescent(117, a), 1, 2) + move(401, 511, crescent(117, b), 1, 182);

// The illustration and its small spot plate share the same geometry. Keep
// the band around y=405 free for the handwritten wish and destination.
function picture(id: Volume, p: Inks): Plate {
  const { paper, light, wash, mid, deep, accent } = p;
  const cream = '#fff6dc';
  const shadow = '#121027';
  const constellation = 'M92 451L219 278L315 332L410 217L609 294L492 452L352 550Z';
  const note = 'M-263-56L-231-76H230L263-53V55L230 76H-229L-263 53Z';
  const label = move(
    352,
    405,
    path(note, '#fffae8') +
      line('M-234 36H234', wash, 1.5, dot) +
      repeat(2, (i) => round(i ? 237 : -237, 0, 8, accent) + ring(i ? 237 : -237, 0, 12, wash, 2)),
  );
  switch (id) {
    case 'portraits': {
      const windows = (a: string, b: string, c: string) =>
        move(166, 397, frame(a) + portrait(a), 0.85, -9) +
        move(538, 397, frame(b) + portrait(b), 0.85, 9) +
        move(352, 389, frame(c) + portrait(c), 1.13);
      return {
        color:
          round(352, 353, 221, light) +
          windows(mid, wash, deep) +
          move(352, 388, frame(paper), 1.15) +
          line('M0 567Q354 634 704 567L704 653H0', deep, 45) +
          star(352, 499, 46, paper) +
          ring(352, 499, 58, light, 1.8, dot),
        finish: move(352, 388, frame(metal), 1.15) + star(352, 499, 46, metal) + ring(352, 353, 221, varnish, 7),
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
            repeat(3, (i) => round(-51 + 51 * i, 0, 12, i === 2 ? accent : deep)),
          s,
          angle,
        );
      };
      return {
        color:
          op(0.43, echo(light)) +
          bubble(256, 309, 1.23, -12, paper, false) +
          bubble(450, 474, 1.12, 11, light, true) +
          star(531, 248, 33, cream) +
          star(144, 506, 24, cream),
        finish: echo(varnish) + star(531, 248, 33, metal) + star(144, 506, 24, metal),
      };
    }
    case 'wish': {
      const tail = 'M70 31Q300 80 294 212C272 485 690 450 564 596Q492 680 314 552T-35 522';
      const knot = move(
        317,
        259,
        path('M0 0C-171-170-170 54 0 0C106-182 186-34 0 0', accent) +
          path('M-12 0L-128 192L-73 169L-54 217L7 9L46 187L68 148L116 162L12-4', accent) +
          round(0, 0, 22, paper) +
          star(0, 0, 14, accent),
        1,
        -9,
      );
      return {
        color:
          line(tail, paper, 7) +
          move(492, 300, crescent(130, paper), 1, 28) +
          knot +
          move(232, 512, star(0, 0, 66, light) + star(0, 0, 38, cream) + ring(0, 0, 97, light, 2, dot)) +
          stars(39, 122, 626, 474, 96) +
          label,
        finish: foil(tail, 6) + star(232, 512, 66, metal) + move(352, 405, line(note, varnish, 5)),
      };
    }
    case 'telescope': {
      return {
        color:
          op(0.56, trails(light)) +
          stars(0, 113, 704, 512, 156) +
          star(542, 202, 38, cream) +
          line('M213 671L352 386L493 673M352 386V651', shadow, 20) +
          scope(shadow, paper) +
          round(352, 389, 23, accent) +
          ring(352, 389, 15, paper, 3),
        finish: op(0.5, trails(varnish)) + star(542, 202, 38, metal) + scope(emboss, metal),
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
      const knots = repeat(2, (i) =>
        move(
          i ? 589 : 113,
          i ? 262 : 521,
          path('M0 0L-63-51L-70 47ZM0 0L74-44L69 42Z', accent) + round(0, 0, 12, paper),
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
          knots,
        finish: foil(rift, 5) + ring(358, 387, 227, varnish, 3) + round(354, 378, 13, metal),
      };
    }
    case 'new-moon': {
      const rim = 'M164 393A188 188 0 0 1 540 393A189 189 0 0 0 164 393';
      return {
        color:
          rect(0, 0, 704, 950, '#10131c') +
          stars(33, 153, 633, 490, 99, '#d8e7f5') +
          ring(352, 391, 211, '#556170', 1, dot) +
          round(352, 393, 188, '#070910') +
          ring(352, 393, 188, '#bfc6ce', 1.6) +
          path(rim, cream) +
          move(352, 393, crescent(188, '#f6f3e5'), 1, 8) +
          star(482, 258, 25, cream) +
          star(493, 282, 6, cream),
        finish:
          ring(352, 393, 188, emboss, 10) + move(352, 393, crescent(188, varnish), 1, 8) + star(482, 258, 25, metal),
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
          round(352, 376, 174, deep) +
          ring(352, 376, 182, light, 3) +
          move(352, 356, mic, 1.1) +
          round(352, 431, 9, accent),
        finish:
          op(0.4, wave(varnish)) +
          ring(352, 376, 182, metal, 4) +
          move(352, 356, rect(-70, -131, 140, 235, emboss, 'rx="65"'), 1.1),
      };
    }
    case 'choir': {
      const song = (tint?: string) =>
        repeat(9, (i) =>
          line(thread(i), tint ?? (i % 3 === 1 ? paper : i % 3 === 0 ? accent : light), i === 3 ? 12 : 4),
        );
      const mouths = repeat(5, (i) =>
        move(
          96 + 128 * i,
          [213, 525, 394, 224, 491][i] ?? 0,
          path('M-24 30L-42 56L7 40', paper) +
            round(0, 0, 42, paper) +
            repeat(3, (j) => round(15 * j - 15, 0, 4, deep)),
          0.85 + (i % 2) * 0.42,
          i * 31 - 62,
        ),
      );
      return {
        color: op(0.42, ring(352, 390, 238, paper, 2, dot) + ring(352, 390, 246, paper)) + song() + mouths,
        finish: song(varnish) + foil(thread(3), 6),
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
        finish: move(226, 338, umbrella(varnish, metal), 1.1, -19) + move(479, 409, umbrella(emboss, metal), 1.2, 21),
      };
    }
    case 'lanterns': {
      const cord = 'M2 137Q352 323 702 137';
      const lights = (spot: boolean) =>
        repeat(7, (i) => {
          const size = [0.6, 0.76, 0.86, 1.16, 0.86, 0.76, 0.6][i] ?? 1;
          const x = 52 + i * 100,
            t = (x - 2) / 700,
            y = 137 + 372 * t * (1 - t);
          const body = spot ? varnish : i % 2 ? light : accent;
          const ribs = spot ? metal : i % 2 ? accent : paper;
          return (
            line(`M${x} ${y}v${60 + (i % 2) * 37}`, spot ? emboss : paper, 2) +
            move(
              x,
              y + 60 + (i % 2) * 37,
              rect(-51, 0, 102, 164, body, 'rx="47"') +
                repeat(7, (j) => line(`M-48 ${26 + j * 18}q48 9 96 0`, ribs, 2)) +
                path('M-29-9H29V7H-29ZM-29 153H29V170H-29Z', shadow) +
                line('M0 169V209', ribs, 5) +
                point(0, 233, 11, ribs),
              size,
              (i - 3) * 3,
            )
          );
        });
      return {
        color:
          rect(0, 0, 704, 698, '#200f25') + stars(16, 195, 672, 438, 130, light) + line(cord, paper, 3) + lights(false),
        finish: lights(true),
      };
    }
    case 'radio': {
      const dial = (c: string) =>
        rect(348, 338, 216, 62, c, 'rx="6"') +
        repeat(24, (i) => rect(357 + i * 8.45, 338, 2, i % 4 === 0 ? 33 : 18, mid)) +
        rect(486, 334, 5, 73, accent);
      return {
        color:
          op(0.6, signal(light)) +
          line('M228 352L457 235', paper, 9) +
          round(457, 235, 14, light) +
          rect(94, 287, 516, 258, deep, 'rx="30"') +
          rect(100, 279, 504, 258, wash, 'rx="28"') +
          rect(110, 290, 484, 236, deep, 'rx="20"') +
          round(226, 407, 98, mid) +
          repeat(13, (i) => {
            const d = Math.sqrt(90 ** 2 - ((i - 6) * 14) ** 2);
            return line(`M${226 - d} ${323 + i * 14}h${2 * d}`, light, 6, ends);
          }) +
          dial(paper) +
          repeat(3, (i) => round(383 + i * 72, 462, 26, light) + line(`M${383 + i * 72} 462l8-23`, deep, 4)),
        finish: signal(metal) + dial(varnish) + ring(226, 407, 98, metal, 4),
      };
    }
    case 'scroll': {
      const strip = 'M61 209C187 93 757 338 466 370S-39 409 205 482S618 496 710 630';
      const paperTrail = (c: string) => line(strip, c, 104);
      return {
        color:
          repeat(17, (i) => ring(411, 391, 111 + i * 15, wash, 1.5)) +
          paperTrail(paper) +
          line(strip, mid, 21, 'stroke-dasharray="2 5 7 4 4 6 3 11"') +
          line(strip, accent, 6, 'stroke-dasharray="3 1 9 38"') +
          move(93, 193, rect(-24, -78, 48, 156, accent, 'rx="8"') + line('M-18-67V67', paper, 4), 1, 13),
        finish: paperTrail(emboss) + foil(strip, 2),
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
            rect(208 + (i % 7) * 43, 309 + Math.floor(i / 7) * 41, 27, 24, i % 7 === 0 ? accent : wash, 'rx="4"'),
          )
        : move(345, 397, round(0, 0, 61, accent) + burst(12, 30, line('M0-76V-96', accent, 7, ends)));
      const leaf = path('M155 218H549V475L472 554H155Z', paper) + path('M472 554V475H549', light) + date + bound;
      return {
        color:
          move(352, 383, rect(-197, -167, 394, 336, deep), 1, 13) +
          move(352, 383, rect(-197, -167, 394, 336, light), 1, -8) +
          leaf +
          line('M155 276H549', mid, 5) +
          (!old
            ? repeat(9, (i) => move(698 - i * 89, 584 + Math.sin(i) * 52, rect(-20, -13, 40, 26, paper), 1, i * 63))
            : ''),
        finish: line('M155 276H549', metal, 4) + path('M472 554V475H549', varnish) + rect(155, 218, 394, 57, emboss),
      };
    }
    case 'atlas': {
      const rose = move(
        352,
        403,
        ring(0, 0, 222, light, 3) +
          markings(197, 120, paper, 10, 5, 18, 2) +
          burst(8, 45, (i) => path('M-21-36L0-192L21-36Z', i % 2 ? wash : light)),
      );
      return {
        color:
          repeat(8, (i) => line(`M${i * 115 - 100} 63L${i * 115 + 100} 664`, wash, 2)) +
          rose +
          line(constellation, paper, 3, dot) +
          repeat(7, (i) =>
            star(
              [92, 219, 315, 410, 609, 492, 352][i] ?? 352,
              [451, 278, 332, 217, 294, 452, 550][i] ?? 352,
              16,
              cream,
            ),
          ) +
          label,
        finish: ring(352, 403, 222, metal, 4) + foil(constellation) + move(352, 405, line(note, emboss, 6)),
      };
    }
    case 'chairs': {
      return {
        color:
          ring(352, 392, 241, light, 1, dot) +
          seats(paper) +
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
        finish: seats(emboss) + ring(352, 392, 88, metal, 4),
      };
    }
    case 'mirror': {
      const crack =
        'M374 146L301 321L372 394L289 455L329 511L303 611M372 394L425 356L481 398L547 339M289 455L228 449L155 489M301 321L218 265';
      const glass =
        path('M352 152L537 271V499L352 616L167 499V271Z', paint('facets')) +
        line('M352 152L537 271V499L352 616L167 499V271Z', paper, 6);
      return {
        color:
          grad('facets', [mid, wash, paper, wash, mid].join(' '), 38) +
          ring(352, 385, 242, light, 1.5, dot) +
          glass +
          op(0.55, shine(paper)) +
          line(crack, deep, 17, ends) +
          line(crack, paper, 3) +
          repeat(6, (i) => move(i % 2 ? 601 : 100, 242 + 56 * i, path('M-22-15L22 0L0 46Z', light), 0.8, i * 40)),
        finish: shine(varnish) + foil(crack, 6),
      };
    }
    case 'twins': {
      return {
        color:
          stars(30, 129, 638, 447, 131, paper) +
          rect(0, 390, 704, 305, deep) +
          twinMoons(paper, light) +
          op(0.65, water(light)) +
          line('M0 388H704', paper, 4) +
          star(407, 202, 18, paper) +
          star(293, 575, 24, paper),
        finish: water(varnish) + foil('M0 388H704', 3) + twinMoons(metal, metal),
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
        path('M235 404H469L441 592H263Z', accent) +
        path('M235 404L263 592H304L291 404Z', mid) +
        line('M241 430H463M257 571H447', light, 5) +
        move(352, 503, rect(-38, -38, 76, 76, paper), 1, 45) +
        point(352, 502, 31, accent);
      return {
        color: ring(352, 378, 207, paper, 2, dot) + round(352, 377, 189, light) + sticks() + cup,
        finish: sticks(emboss) + foil('M241 430H463M257 571H447', 6) + point(352, 502, 31, metal),
      };
    }
    case 'snow': {
      const flake = (c: string) =>
        burst(6, 60, line('M0-30V-171M-34-140L0-105L34-140M-29-97L0-70L29-97M-12-165L0-182L12-165L0-148Z', c, 8, ends));
      const ice = (c: string) => repeat(9, (i) => move(352, 393, move(0, -205, flake(c), 0.29, 20 * i), 1, i * 40));
      const six = (c: string) => line(SNOW_SEAL_PATH, c, 31, ends);
      return {
        color:
          rect(0, 0, 704, 660, '#23508c') +
          stars(26, 112, 652, 501, 122, '#b3f8ff') +
          ice('#b9f2ff') +
          round(352, 393, 147, '#183865') +
          ring(352, 393, 151, '#86cdee', 3, dot) +
          six('#fcffff'),
        finish: ice(metal) + six(varnish),
      };
    }
  }
}

export function volume(id: Volume, p: Inks): Plate {
  const art = picture(id, p);
  const waves = 'M0 566Q116 656 352 639T704 572V944H0Z';
  const divider = 'M121 667Q245 690 315 673M389 673Q459 690 583 667';
  const moon = id === 'new-moon';
  const sea = moon ? '#10131c' : id === 'snow' ? '#132644' : p.deep;
  const accent = moon ? '#c6ced9' : id === 'snow' ? '#99ebff' : p.light;
  const weave = repeat(7, (i) =>
    line(`M-50 ${855 + i * 12}Q196 ${741 + i * 14} 352 ${878 + i * 10}T754 ${816 + i * 10}`, accent, 1.4),
  );
  return {
    color:
      rect(0, 0, 704, 1000, paint('sky')) +
      clip('window', rect(0, 105, 704, 580, ink)) +
      crop('window', art.color) +
      path(waves, sea) +
      op(0.2, weave) +
      line(divider, accent, 2) +
      star(352, 673, 20, accent) +
      repeat(2, (i) => point(i ? 382 : 322, 674, 6, accent)) +
      line('M123 903H581', accent, 1.2, dot),
    finish: art.finish + line(divider, metal, 2) + star(352, 673, 20, metal) + line('M123 903H581', emboss, 2),
  };
}
