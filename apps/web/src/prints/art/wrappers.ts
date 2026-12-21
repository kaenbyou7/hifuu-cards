import { volume } from './volumes.js';
import type { Cover, Wrap } from '../spec.js';
import {
  type Inks,
  type Plate,
  clip,
  crop,
  emboss,
  grad,
  gold,
  group,
  ink,
  ivory,
  line,
  metal,
  move,
  op,
  paint,
  path,
  point,
  rect,
  repeat,
  ring,
  star,
  stars,
  use,
  varnish,
} from './engraving.js';
import { cord, flowerBank, petals } from './motifs.js';
import { eclipse, parasols, shrine, train } from './scenery.js';

// The two half-tones on each pressure ridge share exactly one pitch with the die.
function ridges(top: boolean, paper: boolean) {
  const y = top ? 0 : 941;
  return (
    rect(0, y, 704, 60, paint('press')) +
    op(paper ? 0.14 : 1, rect(0, y, 704, 60, paint('folds'))) +
    line(`M0 ${y + 18}h704M0 ${y + 47}h704`, '#fff2e5', 1, 'opacity=".45"') +
    line(`M0 ${y + 21}h704M0 ${y + 50}h704`, ink, 2, 'opacity=".38"')
  );
}
function cuttingDie() {
  const zig = repeat(64, () => 'l5.5 6.5l5.5-6.5');
  const form = `M0 0${zig}V56Q693 73 700 91L692 97L699 103Q689 187 696 277Q700 317 696 435Q689 527 693 659L698 865Q691 917 704 944L704 1000${repeat(64, () => 'l-5.5 -6.5l-5.5 6.5')}V944Q12 889 7 799Q12 713 9 514Q7 459 10 209L6 102L12 97L4 91Q11 70 0 56Z`;
  return clip('packCut', path(form, ink));
}

const die = cuttingDie();
const cut = (layer: string) => die + crop('packCut', layer);

function pressPatterns(wrap: Wrap, p: Inks) {
  return [
    grad(
      'press',
      wrap === 'paper'
        ? [p.mid, p.deep, p.mid].join(' ')
        : '373349 1a1b33 42405c 1e1c32 292945 0c0c21 373955 121426 38364d 1b1b34 44415e',
      0,
    ),
    grad('fold', '000014/0.7 06001b/0.22 fffdf1/0.38 524568/0.23 07041c/0.4 fff7ca/0.1 060320/0.4', 0),
    grad(
      'gloss',
      '00051e/0.6/0 000016/0.41/.018 fffaea/.24/.036 12092b/.28/.05 fff3e7/.09/.09 ffe0da/0/.19 13062a/0/.4 fee4cb/.04/.49 13062a/0/.66 fff1dd/0/.85 fffde5/.17/.929 160d24/.28/.958 fff1dc/.26/.972 0f051e/.78/1',
      0,
    ),
    `<pattern id="folds" width="11" height="60" patternUnits="userSpaceOnUse">${rect(0, 0, 11, 60, paint('fold'))}</pattern>`,
  ].join('');
}

function garnishes(p: Inks, illustration: Cover) {
  if (illustration === 'platform') {
    return (
      op(0.74, line('M110 545L393 619L628 597M110 550L388 624L628 601', gold, 2)) +
      repeat(2, (i) =>
        move(
          i ? 612 : 81,
          634,
          line('M0 0V265M-33 26H33M-22 35H22', p.shade, 7) +
            use('mist', -75, 75, 0.6, 0, `color="${p.wash}"`) +
            star(0, 0, 19, ivory),
        ),
      )
    );
  }
  return [0, 704]
    .map((x, i) =>
      move(
        x,
        784,
        ring(0, 0, 126, gold, 1.5) +
          ring(0, 0, 118, gold, 1) +
          ring(0, 0, 104, gold, 1.8, 'stroke-dasharray="2 6"') +
          repeat(9, (k) =>
            move(0, 0, use('plum', 0, -91, 0.36, 1, `color="${k % 2 ? p.wash : p.light}"`), 1, (i ? -1 : 1) * k * 22.5),
          ),
      ),
    )
    .join('');
}

const illustrations = { gate: shrine, platform: train, umbrella: parasols, eclipse };

const edge = (tint: string) =>
  line('M43 109V915H661V109', tint, 1.4, 'opacity=".76"') +
  line('M50 109V907H654V109', tint, 0.95, 'opacity=".72"') +
  line('M0 61H704M0 938H704', tint, 2, 'opacity=".8"');

export function wrapper(illustration: Cover, wrap: Wrap, p: Inks): Plate {
  const classic =
    illustration === 'platform' || illustration === 'gate' || illustration === 'eclipse' || illustration === 'umbrella';
  const custom = classic ? undefined : volume(illustration, p);
  const art =
    custom?.color ??
    rect(0, 0, 704, 1000, ink) +
      (classic ? illustrations[illustration](p) : '') +
      rect(0, 584, 704, 152, paint('ink')) +
      rect(0, 730, 704, 260, '#0e0e1d') +
      op(0.1, rect(0, 665, 704, 282, paint('sea'))) +
      path('M0 508Q185 625 224 774Q166 661 0 631ZM704 486Q546 589 493 703Q554 615 704 587Z', '#171531') +
      cord(
        'M-28 567C155 604 215 677 117 829C30 966 59 758 207 895C265 952 467 966 511 881S690 657 734 797',
        '#cd2825',
      ) +
      line('M-10 521C246 618 140 737 219 855C238 883 293 934 398 909Q520 886 504 736T711 529', gold, 1.25) +
      (illustration === 'gate' ? flowerBank(704, 579) : garnishes(p, illustration)) +
      petals(37, 308, 723) +
      stars(144, 697, 415, 166, 18, gold) +
      group(use('mist', -62, 872, 0.8) + use('mist', 590, 894, 1.4), 'color="#8b593b"') +
      op(0.85, line('M0 900H139L162 923H542L565 900H704', gold, 1.4)) +
      star(351, 675, 19) +
      star(321, 674, 6) +
      star(381, 674, 6) +
      line('M243 675H306M398 675H461M129 863H202M502 863H575', gold, 1.6) +
      point(129, 863, 6) +
      point(575, 863, 6) +
      move(352, 750, star(-179, -12, 10) + star(179, -12, 10));
  const seal =
    line('M68 96H636', ivory, 2.3, 'stroke-dasharray="11 10" opacity=".86"') +
    path('M21 82L41 96L21 110H32L52 96L32 82ZM683 82L663 96L683 110H672L652 96L672 82Z', ivory);
  const crinkles = path(
    'M25 55Q57 80 36 202L26 143L2 59M680 54Q668 111 672 198Q673 144 704 61M701 943L632 937Q661 917 675 833Q668 925 701 943M5 938Q33 790 30 800Q27 926 69 940',
    '#fff0db',
    'opacity=".17"',
  );
  const paper = wrap === 'paper';
  const etch =
    illustration === 'eclipse'
      ? ring(352, 364, 241, metal, 3) + ring(352, 364, 153, metal, 2)
      : illustration === 'platform'
        ? ring(456, 315, 183, metal, 1.8)
        : illustration === 'gate'
          ? ring(352, 365, 228, metal, 3) + line('M163 317Q352 355 540 317', varnish, 8)
          : ring(202, 315, 218, metal, 4) + ring(528, 479, 153, metal, 2);
  return {
    color:
      pressPatterns(wrap, p) +
      cut(
        art +
          (custom ? '' : edge(gold)) +
          op(paper ? 0.27 : 1, crinkles + rect(0, 0, 704, 1000, paint('gloss'))) +
          ridges(true, paper) +
          ridges(false, paper) +
          seal,
      ),
    finish: cut(
      (custom ? custom.finish : edge(metal) + etch) +
        rect(0, 0, 704, 60, emboss) +
        rect(0, 940, 704, 60, emboss) +
        (custom ? '' : line('M243 675H306M398 675H461M129 863H202M502 863H575', metal, 2) + star(351, 675, 19, metal)),
    ),
  };
}
