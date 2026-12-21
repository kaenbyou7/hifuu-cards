// Original vector miniatures for the isolated demo catalog. No runtime dependency on a generator or remote images.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ink = '#252039';
const red = '#d83331';
const wheat = '#ffd37a';
const cream = '#fff5d9';

function svg(width: number, height: number, body: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <g stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;
}

function stars(count: number, w: number, h: number) {
  return Array.from(
    { length: count },
    (_, i) =>
      `<path fill="${cream}" transform="translate(${(i * 83 + 14) % w} ${(i * 47 + 21) % h}) scale(${i % 5 ? 0.35 : 0.9})" d="M0-9Q1-1 7 0Q1 1 0 9Q-1 1-7 0Q-1-1 0-9"/>`,
  ).join('');
}

function portrait(background: string, sun: string, body: string) {
  return svg(
    240,
    240,
    `<circle cx="120" cy="120" r="120" fill="${background}"/>
    <circle cx="120" cy="115" r="92" fill="${sun}"/>${stars(23, 234, 204)}${body}`,
  );
}

const cat = portrait(
  '#f6c46a',
  '#fff0bc',
  `
  <path fill="${ink}" d="M63 195L72 168Q24 151 46 99L39 49Q39 33 55 41L93 64Q114 57 144 63L180 37Q194 29 194 46L192 91Q223 152 168 174L188 216Q129 253 51 215Z"/>
  <path fill="#54517c" d="M53 84L48 50L78 70L59 94ZM158 69L185 46L182 88Z"/>
  <path fill="${cream}" d="M95 72Q104 132 55 148Q98 200 179 155Q125 134 128 89L112 99Z"/>
  <path fill="${wheat}" d="M99 73A19 19 0 1 0 136 72A24 24 0 1 1 99 73"/>
  <g fill="#fcbe57"><path d="M59 111Q79 100 93 115Q73 143 59 111M138 114Q149 97 172 106Q162 132 138 114"/></g>
  <path fill="${ink}" d="M75 104Q69 115 77 122Q82 113 75 104M155 102Q149 111 156 120Q162 111 155 102M105 128Q115 123 123 127L115 136Z"/>
  <g fill="none" stroke="${ink}" stroke-width="3.6"><path d="M115 133Q111 148 102 139M115 133Q120 147 128 137M60 128L21 123M60 135L22 143M174 127L213 119M174 133L215 140"/></g>
  <path fill="${red}" d="M61 167Q115 192 178 162L180 178Q122 210 61 182Z"/>
  <circle cx="119" cy="190" r="16" fill="${wheat}" stroke="${ink}" stroke-width="3"/>
  <path d="M107 189H131M119 198V205" stroke="#8c4233" stroke-width="3"/>`,
);

const rabbit = portrait(
  '#24747c',
  '#9adace',
  `
  <path d="M68 106C2 5 72-4 101 92L121 89C142-18 207 6 164 103C212 141 179 193 151 193L160 228Q113 243 66 224L80 189C42 176 32 131 68 106Z" fill="${cream}" stroke="${ink}" stroke-width="6"/>
  <path d="M77 88Q47 35 63 40L90 83M137 84Q151 31 160 42Q166 48 147 88" fill="#fb9992"/>
  <circle cx="88" cy="136" r="7" fill="${red}"/><circle cx="148" cy="136" r="7" fill="${red}"/>
  <path d="M111 150L124 159M124 150L111 159" fill="none" stroke="${ink}" stroke-width="4"/>
  <path d="M72 186Q128 200 167 179L170 197Q147 207 140 207L198 198L178 218L157 226L120 207Q96 210 67 203Z" fill="${red}"/>
  <path d="M179 93L184 79L189 93L204 100L189 105L184 120L179 105L165 100Z" fill="${wheat}"/>`,
);

const fish = portrait(
  '#18324a',
  '#236275',
  `
  <g fill="none" stroke="${cream}" stroke-width="2" opacity=".65">
    <circle cx="82" cy="94" r="62"/><circle cx="82" cy="94" r="50"/><circle cx="163" cy="146" r="51"/>
    <path d="M37 167Q166 210 186 70M15 164Q150 234 212 54"/></g>
  <g transform="rotate(32 120 120)">
    <path d="M115 148Q96 180 47 187Q62 209 100 195L130 165Q135 208 181 200Q155 190 158 145Z" fill="#ed6534"/>
    <path d="M83 105L36 116Q54 147 95 131M147 87L196 115Q160 134 145 121" fill="#fac571"/>
    <path d="M133 170C89 152 44 74 100 39C156 8 165 81 149 126Q142 157 148 167Z" fill="${cream}"/>
    <path d="M87 54Q111 13 141 53Q147 71 128 85Q90 93 87 54M101 130L149 92L153 117L118 151Z" fill="${red}"/>
    <circle cx="92" cy="58" r="5" fill="${ink}"/><circle cx="144" cy="49" r="5" fill="${ink}"/></g>
  <g fill="none" stroke="${wheat}" stroke-width="2"><circle cx="186" cy="37" r="7"/><circle cx="203" cy="57" r="4"/></g>`,
);

const crane = portrait(
  '#a93137',
  '#e36145',
  `
  <path fill="${cream}" d="M14 105L67 61L111 133L177 33L161 99L231 82L139 168L60 206L85 151L62 87Z"/>
  <path fill="#e6b267" d="M14 105L67 61L62 87ZM67 61L85 151L139 168ZM111 133L177 33L139 168Z"/>
  <path fill="${ink}" d="M60 206L85 151L139 168ZM161 99L139 168L231 82Z"/>
  <path fill="${wheat}" d="M67 62L61 87L84 150ZM139 168L161 99L177 33Z"/>
  <path stroke="${wheat}" stroke-width="2" fill="none" d="M9 115C32 211 194 231 226 104M12 139C114 238 200 203 214 70"/>`,
);

const lamp = portrait(
  '#1a1833',
  '#713145',
  `
  <path stroke="${ink}" stroke-width="8" d="M119 13V49M119 188V220"/>
  <rect x="84" y="36" width="72" height="163" rx="10" fill="${ink}"/>
  <rect x="58" y="50" width="124" height="136" rx="49" fill="#f24624" stroke="${ink}" stroke-width="5"/>
  <path fill="${wheat}" d="M101 51Q55 114 101 185L133 185Q167 126 132 51Z"/>
  <path stroke="#87251e" stroke-width="3" fill="none" d="M66 72Q120 82 171 72M60 92Q120 102 178 92M60 115Q120 125 178 115M60 138Q120 148 178 138M66 160Q120 170 171 160"/>
  <path fill="${ink}" d="M105 204L133 204L143 224L95 224Z"/>
  <path fill="${cream}" d="M94 106Q62 99 72 68Q75 88 94 86Z"/>`,
);

const pig = portrait(
  '#fff1d3',
  '#fff7e6',
  `
  <g transform="translate(6 -4)"><path d="M179 94Q224 70 199 59Q186 56 190 73Q201 84 209 64" fill="none" stroke="#efa48e" stroke-width="6"/>
  <path fill="#ffc6a1" d="M38 133C36 71 93 54 150 67C211 78 198 146 178 156V179Q162 194 152 177V162L106 170V189Q91 201 80 188V168L57 164V183Q42 190 37 179Z"/>
  <path fill="#f4958f" d="M55 92Q34 62 82 68ZM101 88Q147 62 131 112ZM126 160Q144 151 141 171Q132 191 122 174Z"/>
  <circle cx="56" cy="121" r="6" fill="${ink}"/><circle cx="102" cy="127" r="6" fill="${ink}"/>
  <ellipse cx="65" cy="141" rx="21" ry="15" fill="#f46b80"/>
  <path d="M56 138V144M70 139V145" stroke="${ink}" stroke-width="6"/></g>`,
);

export const portraits = { cat, rabbit, fish, crane, lamp, pig };

const station = svg(
  1680,
  180,
  `<path fill="#22274c" d="M0 0H1680V180H0Z"/>
  ${stars(118, 1680, 110)}<circle cx="1134" cy="92" r="77" fill="#ffdc9c"/>
  <path fill="#59516c" d="M0 100L750 71L968 139L1090 99L1180 155L1260 112L1450 125L1680 43V180H0Z"/>
  <path fill="#161736" d="M0 155H1680V180H0ZM1067 154V64H1075V154ZM1037 69V60H1109V69Z"/>
  <path fill="#cc4531" d="M1103 150V109Q1103 100 1116 99H1420V150Z"/>
  ${Array.from({ length: 15 }, (_, i) => `<rect x="${1111 + 21 * i}" y="110" width="12" height="18" fill="#ffda80"/>`).join('')}`,
);
const ribbon = svg(
  90,
  840,
  `<path fill="#1e2642" d="M0 0H90V840H0Z"/>${stars(103, 86, 812)}
  <path fill="none" stroke="#e63636" stroke-width="5" d="M26 0Q117 75 23 195T66 387T28 602T61 840"/>
  <circle cx="45" cy="492" r="39" fill="${wheat}"/><path d="M0 498L27 478L57 511L90 489V545H0Z" fill="${ink}"/>`,
);

export function writeDemoArt(root: string) {
  for (const folder of ['avatars', 'memes']) mkdirSync(join(root, folder), { recursive: true });
  for (const [key, image] of Object.entries(portraits)) {
    writeFileSync(join(root, 'avatars', `tsuki-${key}.svg`), image);
  }
  writeFileSync(join(root, 'memes', 'tsuki-station.svg'), station);
  writeFileSync(join(root, 'memes', 'tsuki-ribbon.svg'), ribbon);
}
