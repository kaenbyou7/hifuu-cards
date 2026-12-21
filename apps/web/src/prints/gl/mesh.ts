import { CARD, PACK, sequence } from '../spec.js';

export interface Mesh {
  vertices: Float32Array;
  indices: Uint16Array;
}

// XYZ, UV, outward normal. The same ring samples join face, bevel and cut
// edges. This keeps the laminated cross-section closed throughout a bend.
export const COMPONENTS = 8;
type Sample = [number, number, number, number, number, number, number, number];

class Geometry {
  vertices: number[] = [];
  indices: number[] = [];

  grid(columns: number, rows: number, vertex: (column: number, row: number) => Sample) {
    const start = this.vertices.length / COMPONENTS;
    for (let j = 0; j <= rows; j++) {
      for (let i = 0; i <= columns; i++) {
        this.vertices.push(...vertex(i, j));
        if (i === columns || j === rows) continue;
        const a = start + j * (columns + 1) + i;
        const b = a + columns + 1;
        this.indices.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }

  build(): Mesh {
    return { vertices: new Float32Array(this.vertices), indices: new Uint16Array(this.indices) };
  }
}

const bevel = CARD.thickness * 0.18;
const halfW = CARD.width / 2;
const halfH = CARD.height / 2;
const halfT = CARD.thickness / 2;
const dx = halfW - CARD.radius;
const dy = halfH - CARD.radius;
const fillet = CARD.radius - bevel;

function outline(i: number, j: number, columns: number, rows: number, arc: number) {
  const theta = (Math.max(-1, Math.min(1, (j < arc ? j - arc : Math.max(0, j - rows + arc)) / arc)) * Math.PI) / 2;
  const end = j < arc ? -dy : dy;
  const y =
    j >= arc && j <= rows - arc ? ((2 * (j - arc)) / (rows - arc * 2) - 1) * dy : end + Math.sin(theta) * fillet;
  const x = ((2 * i) / columns - 1) * (dx + Math.cos(theta) * fillet);
  const nx = (i === 0 ? -1 : 1) * Math.cos(theta);
  return { x, y, nx, ny: Math.sin(theta) };
}

export function cardMeshes(modest: boolean) {
  const cols = modest ? 14 : 30;
  const arc = modest ? 6 : 12;
  const rows = arc * 2 + (modest ? 12 : 24);
  const at = (i: number, j: number) => outline(i, j, cols, rows, arc);
  function face(front: boolean) {
    const mesh = new Geometry();
    const dir = front ? 1 : -1;
    mesh.grid(cols, rows, (i, j) => {
      const { x, y } = at(i, j);
      return [x, y, dir * halfT, 0.5 + (dir * x) / CARD.width, 0.5 + y / CARD.height, 0, 0, dir];
    });
    return mesh.build();
  }
  const boundary: ReturnType<typeof outline>[] = [];
  for (let i = 0; i < cols; i++) boundary.push(at(i, 0));
  for (let j = 0; j < rows; j++) boundary.push(at(cols, j));
  for (let i = cols; i > 0; i--) boundary.push(at(i, rows));
  for (let j = rows; j > 0; j--) boundary.push(at(0, j));
  const rim = new Geometry();
  const steps = modest ? 2 : 4;
  rim.grid(boundary.length, 2 * steps + 1, (i, j) => {
    const vertex = boundary[i % boundary.length];
    if (!vertex) throw new Error('MISSING_DIE_VERTEX');
    const { x, y, nx, ny } = vertex;
    const front = j <= steps;
    const angle = (((front ? j : 2 * steps + 1 - j) / steps) * Math.PI) / 2;
    const r = Math.sin(angle);
    const z = (front ? 1 : -1) * (halfT - bevel + Math.cos(angle) * bevel);
    return [
      x + nx * r * bevel,
      y + ny * r * bevel,
      z,
      i / boundary.length,
      z / halfT,
      nx * r,
      ny * r,
      (front ? 1 : -1) * Math.cos(angle),
    ];
  });
  return { front: face(true), back: face(false), rim: rim.build() };
}

// Both pieces use the same fracture line, including on the CPU fallback.
export const SEAM_SAMPLES = 128;
const fibers = sequence(95);
export const seam = Array.from(
  { length: SEAM_SAMPLES + 1 },
  (_, i) => PACK.seam + (i === 0 || i === SEAM_SAMPLES ? 0 : (fibers() - 0.5) * 6.5 + Math.sin(i * 0.37) * 1.4),
);

// A pouch has two skins, folded gussets and a pressed end. The two
// returns at the cut are deliberately separate: the cards exit between them.
// The vertex shader uses Z as signed depth and surface as panel, distance
// from the cut and turned-under lip fraction. Keep all seams registered.
export const PANEL = { face: 0, lining: 1, gusset: 2, edge: 3, lip: 4 } as const;
type Panel = (typeof PANEL)[keyof typeof PANEL];

export function wrapperMeshes(modest: boolean) {
  function piece(strip: boolean) {
    const geo = new Geometry();
    const body = modest ? 12 : 24;
    // Concentrate rows at the fracture and at both ends of the crimp.
    const nearCut = [0, 3, 9, 19, 36, 65];
    const crimp = PACK.height - PACK.crimp;
    const shoulder = crimp - 48;
    const levels = strip
      ? Array.from({ length: 9 }, (_, j) => j / 8)
      : [
          ...nearCut,
          ...Array.from({ length: body }, (_, j) => 195 + ((shoulder - 195) * j) / body),
          shoulder,
          crimp - 26,
          crimp - 16,
          crimp - 8,
          crimp,
          PACK.height,
        ];
    const rows = levels.length - 1;
    const folds = modest ? 6 : 10;
    function vertex(i: number, j: number, depth: number, panel: Panel, lip = 0): Sample {
      const cut = seam[i];
      const level = levels[j];
      if (cut === undefined || level === undefined) throw new Error('MISSING_SEAL_VERTEX');
      const u = i / SEAM_SAMPLES;
      let y = strip ? cut * level : j < nearCut.length ? cut + level : level;
      if ((strip && j === 0) || (!strip && j === rows)) y += (i % 2) * (strip ? 6.5 : -6.5);
      return [(u - 0.5) * PACK.width, y - PACK.height / 2, depth, u, y / PACK.height, panel, Math.abs(y - cut), lip];
    }
    geo.grid(SEAM_SAMPLES, rows, (i, j) => vertex(i, j, 1, PANEL.face));
    geo.grid(SEAM_SAMPLES, rows, (i, j) => vertex(i, j, -1, PANEL.lining));
    for (const end of [0, SEAM_SAMPLES]) {
      geo.grid(folds, rows, (i, j) => vertex(end, j, (2 * i) / folds - 1, PANEL.gusset));
    }
    geo.grid(SEAM_SAMPLES, folds, (i, j) => vertex(i, strip ? 0 : rows, (2 * j) / folds - 1, PANEL.edge));
    for (const depth of [-1, 1]) {
      geo.grid(SEAM_SAMPLES, 2, (i, j) => vertex(i, strip ? rows : 0, depth, PANEL.lip, j / 2));
    }
    return geo.build();
  }
  return { sleeve: piece(false), strip: piece(true) };
}
