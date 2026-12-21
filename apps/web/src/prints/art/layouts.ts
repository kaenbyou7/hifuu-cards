import type { Design } from '../spec.js';

// Measurements live in the same 600 × 810 space as the plates.
function portrait(x: number, y: number, radius: number, ink: string, secondary: string) {
  return { portrait: { x, y, radius }, ink, secondary };
}

type Layout = ReturnType<typeof portrait> | { portrait: null; ink: string; secondary: string; serialInk: string };

export const layouts = {
  th01: portrait(165, 275, 96, '#4c2330', '#804355'),
  th02: portrait(145, 223, 91, '#34264e', '#675288'),
  th03: portrait(300, 235, 95, '#e6faf6', '#a0dae0'),
  th04: portrait(174, 254, 90, '#481e3a', '#864452'),
  th05: portrait(300, 216, 82, '#fff0db', '#efbdc6'),
  th06: portrait(177, 211, 91, '#4e2335', '#874354'),
  th06nc: portrait(146, 221, 88, '#492134', '#8c424d'),
  th07: portrait(165, 305, 98, '#1d3450', '#526882'),
  'spring-reply': { portrait: null, ink: '#201d35', secondary: '#ac2444', serialInk: '#81213b' },
  th08: portrait(316, 146, 90, '#3b2455', '#744b72'),
  th09: portrait(195, 215, 94, '#f5eefa', '#ccbee9'),
  th10: portrait(128, 185, 90, '#213847', '#65534e'),
  th11: portrait(134, 268, 79, '#fff1e7', '#efbca7'),
  th12: portrait(156, 149, 93, '#4e244f', '#854468'),
  th13: portrait(142, 178, 89, '#fff5e1', '#cfc8ed'),
  th14: portrait(144, 215, 90, '#fff1e6', '#ebb9c9'),
  th15: portrait(227, 258, 97, '#f6efff', '#dbc2ef'),
  th16: portrait(145, 124, 90, '#4e243c', '#925063'),
  th17: portrait(298, 199, 81, '#effffe', '#a4d4d4'),
  th18: portrait(209, 244, 82, '#f6fbff', '#b6c3ef'),
  th19: portrait(140, 193, 91, '#183f43', '#34645a'),
  th20: portrait(300, 192, 92, '#38235f', '#73578d'),
} as const satisfies Record<Design, Layout>;
