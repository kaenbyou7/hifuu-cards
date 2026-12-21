import { sequence } from '../spec.js';
import {
  type Plate,
  burst,
  crescent,
  def,
  f,
  foil,
  gold,
  group,
  ink,
  ivory,
  line,
  markings,
  metal,
  move,
  op,
  paint,
  path,
  point,
  rect,
  ring,
  round,
  repeat,
  star,
  stars,
  use,
} from './engraving.js';
import { cord, crane, flowerBank, gate, petals, trim } from './motifs.js';
import { peak, sideTrees } from './scenery.js';

function fans(color: string) {
  return burst(
    16,
    22.5,
    line('M0-153Q-48-188 0-243Q48-188 0-153M0-98L0-229', color, 1.25) +
      path('M0-231L-5-218L0-198L5-218Z', color) +
      point(0, -177, 5, color),
  );
}
export function back(): Plate {
  const base =
    rect(0, 0, 600, 810, paint('jade')) +
    op(0.12, rect(0, 0, 600, 810, paint('sea'))) +
    stars(33, 42, 532, 726, 96, gold) +
    op(0.36, ring(300, 405, 361, gold, 1.4) + ring(300, 405, 369, gold, 1));
  const half =
    path('M68-18Q300 205 532-18Z', ink) +
    line('M116-12Q300 204 484-12M126-9Q300 188 474-9M47 18Q300 322 553 18', gold, 1.4) +
    line('M6 292Q38 130 172 88M594 292Q562 130 428 88', gold, 1.5) +
    line('M6 308Q36 137 182 94M594 308Q564 137 418 94', gold, 1.3) +
    star(300, 112, 20, ivory) +
    star(90, 112, 13) +
    star(510, 112, 13) +
    star(173, 120, 5) +
    star(427, 120, 5);
  const wheel =
    ring(0, 0, 269, gold, 1.6) +
    ring(0, 0, 260, gold, 2.8) +
    markings(248, 144, gold, 6, 3, 9) +
    round(0, 0, 225, '#161932') +
    op(0.4, ring(0, 0, 222, gold, 1.4)) +
    op(0.8, fans(gold)) +
    ring(0, 0, 150, gold, 2.5) +
    ring(0, 0, 145, ivory, 1) +
    ring(0, 0, 134, gold, 2.2, 'stroke-dasharray="1.5 8.5"') +
    burst(8, 45, star(0, -255, 17, ivory)) +
    burst(4, 90, ring(0, -116, 216, '#dc613a', 2), 45) +
    burst(4, 90, ring(0, -116, 222, gold, 1), 45) +
    round(0, 0, 121, ink, `stroke="${gold}" stroke-width="2"`) +
    stars(-72, -72, 144, 144, 18, gold) +
    crescent(87, foil) +
    star(30, -28, 43, ivory) +
    star(-1, 11, 11) +
    star(70, 3, 8) +
    point(66, -63, 6);
  return {
    color:
      base +
      half +
      move(600, 810, half, 1, 180) +
      move(300, 405, wheel) +
      use('knot', 300, 144, 0.78) +
      use('knot', 300, 666, 0.78, 180) +
      trim(gold),
    finish:
      trim(metal) +
      move(300, 405, crescent(87, metal) + ring(0, 0, 260, metal, 3) + fans(metal) + star(30, -28, 43, metal)),
  };
}
export function panorama(): Plate {
  const rnd = sequence(1819);
  return {
    color:
      `<defs>${def('crane', crane())}</defs>` +
      rect(0, 0, 1200, 810, ink) +
      rect(0, 0, 1200, 576, paint('night')) +
      stars(0, 0, 1200, 458, 224) +
      move(
        327,
        292,
        ring(0, 0, 216, gold, 1.6) +
          markings(211, 108, gold, 3, 2, 9) +
          ring(0, 0, 235, gold, 1) +
          ring(0, 0, 163, ivory, 1) +
          crescent(194, paint('moon')) +
          burst(8, 45, star(0, -235, 16, ivory)) +
          star(99, -115, 34, ivory) +
          star(63, -132, 10, ivory) +
          star(70, -89, 7, ivory),
      ) +
      move(
        909,
        287,
        ring(0, 0, 231, gold, 1) +
          markings(208, 108, gold, 3, 2, 9) +
          ring(0, 0, 198, gold, 1.8) +
          op(0.72, burst(36, 10, point(0, -231, 6))) +
          op(
            0.85,
            line('M-159-36l56-101 101 31 70-38 61 103 60 12M-2-106L19 30 129-41L95 36L19 30L-159-36', gold, 1.6),
          ) +
          (
            [
              [-159, -36],
              [-103, -137],
              [-2, -106],
              [68, -144],
              [129, -41],
              [189, -29],
              [19, 30],
              [95, 36],
            ] as const
          )
            .map(([x, y], i) => star(x, y, i % 3 === 0 ? 25 : 13, ivory))
            .join(''),
      ) +
      group(
        use('mist', -65, 213, 1.03) +
          use('mist', 316, 427, 1.24) +
          use('mist', 948, 182, 0.55) +
          use('mist', 720, 354, 0.7),
        'color="#f9c37f" opacity=".82"',
      ) +
      move(
        -35,
        47,
        peak(416, 47, 0.72, '#cd8c74', 1) +
          peak(454, 71, 0.73, '#764762', 0.1) +
          peak(478, 65, 0.51, '#4b405f', 1.4) +
          peak(494, 61, 0.82, '#322d51', 0.35),
        1.03,
      ) +
      rect(0, 552, 1200, 258, paint('lake')) +
      repeat(163, (i) => {
        const row = rnd(),
          xx = i < 113 ? 314 + (rnd() - 0.5) * (1 - row * 0.3) * 391 : rnd() * 1150;
        return line(
          `M${f(xx)} ${f(552 + row ** 1.5 * 214)}h${f(rnd() * 75 + 3)}`,
          i % 6 ? gold : ivory,
          f(1 + rnd() * 3),
          `opacity="${f(1 - row * 0.9)}"`,
        );
      }) +
      path('M0 457L289 552H744L1200 492V570H0Z', '#242044') +
      move(906, 333, gate()) +
      move(58, 34, sideTrees(156, 486, 0.8, '#18192f')) +
      sideTrees(150, 474, 1.72, ink) +
      repeat(23, (i) => use('pine', 1202 - i * 9, 552, f(rnd() * 0.38 + 1.56 - i * 0.07), 1, 'color="#101023"')) +
      path(
        'M0 484Q173 542 235 614L171 604L273 687L-7 787ZM1200 511L1027 563L1115 577L930 634L1093 609L965 770L1200 794Z',
        ink,
      ) +
      path('M0 659Q391 841 839 718Q1080 647 1211 673V820H0Z', ink) +
      op(0.18, rect(0, 735, 1200, 76, paint('sea'))) +
      line('M-52 158Q297-26 652 214T1252 110', gold, 1) +
      cord(
        'M-55 74C241-30 57 574 408 300C544 194 560 150 687 205C948 318 445 476 1062 298Q1135 269 1255 111',
        '#f6452e',
      ) +
      use('crane', 393, 312, 1.02, 10) +
      use('crane', 671, 203, 0.41, -8) +
      use('crane', 1086, 301, 0.62, 4) +
      flowerBank(1200, 594) +
      petals(62, 146, 729, 1200) +
      line('M42 42H1158V768H42Z', gold, 1.4) +
      line('M48 48H1152V762H48Z', gold, 1) +
      [48, 1152].map((x) => star(x, 48, 20) + star(x, 762, 20)).join(''),
    finish: move(327, 292, crescent(194, metal)) + ring(909, 287, 198, metal, 2),
  };
}
