import { sequence, type Paper } from './spec.js';

export function makeCanvas(width: number, height: number) {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return element;
}

export function brushFor(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('CANVAS_NOT_AVAILABLE');
  return ctx;
}

export function copyPixels(source: HTMLCanvasElement) {
  const canvas = makeCanvas(source.width, source.height);
  brushFor(canvas).drawImage(source, 0, 0);
  return canvas;
}

// Printed grain is fixed in object space. A tiled random field provides the
// smallest specks. Threads cross the tile seam and reappear on the other edge.
const fibers = new Map<boolean, HTMLCanvasElement>();
export function grain(washi: boolean) {
  const cached = fibers.get(washi);
  if (cached) return cached;
  const size = 384;
  const tile = makeCanvas(size, size);
  const ctx = brushFor(tile);
  const pixels = ctx.createImageData(size, size);
  const rng = sequence(67844);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const value = (rng() + rng() - 1) * 192 + 128;
    pixels.data[i] = value;
    pixels.data[i + 1] = value;
    pixels.data[i + 2] = value;
    pixels.data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  for (let i = 0; i < (washi ? 1650 : 480); i++) {
    const x = rng() * size,
      y = rng() * size;
    const angle = rng() * Math.PI;
    const length = 2 + rng() ** 2 * (washi ? 64 : 15);
    const dx = Math.cos(angle) * length,
      dy = Math.sin(angle) * length;
    ctx.lineWidth = 0.5 + rng() * 1.4;
    ctx.strokeStyle = i % 3 ? 'rgba(255,251,225,.38)' : 'rgba(35,25,24,.28)';
    ctx.beginPath();
    for (const ox of [0, dx > 0 ? -size : size]) {
      for (const oy of [0, -size]) {
        ctx.moveTo(x + ox, y + oy);
        ctx.quadraticCurveTo(x + ox + dx * 0.5 + 3, y + oy + dy * 0.5 - 3, x + ox + dx, y + oy + dy);
      }
    }
    ctx.stroke();
  }
  fibers.set(washi, tile);
  return tile;
}

// Prepare both public paper tiles while the initial game data arrives.
// Each uses its own frame. An earlier real print can still fill the cache
// first, and an unavailable canvas must not prevent signing in.
export function preparePaperGrain() {
  if (fibers.size === 2) return;
  let frame = requestAnimationFrame(function warm() {
    try {
      if (!fibers.has(false)) {
        grain(false);
        frame = requestAnimationFrame(warm);
      } else {
        grain(true);
      }
    } catch (error) {
      if (import.meta.env.DEV) console.warn('Unable to prepare paper grain', error);
    }
  });
  return () => cancelAnimationFrame(frame);
}

const opacity = { washi: 0.225, cotton: 0.17, 'black-core': 0.12, gloss: 0.067 };

export function paperGrain(paper: Paper, seed: number) {
  const random = sequence(seed);
  const tile = grain(paper.stock === 'washi');
  return { tile, x: random() * tile.width, y: random() * tile.height, strength: opacity[paper.stock] };
}

export function texture(ctx: CanvasRenderingContext2D, layer: ReturnType<typeof paperGrain>) {
  const pattern = ctx.createPattern(layer.tile, 'repeat');
  if (!pattern) return;
  ctx.save();
  ctx.globalCompositeOperation = 'soft-light';
  ctx.globalAlpha = layer.strength;
  ctx.translate(-layer.x, -layer.y);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, 1800, 1540);
  ctx.restore();
}
