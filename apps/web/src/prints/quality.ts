import { CARD, PACK, PANORAMA, type Paper } from './spec.js';

export const PACK_THUMB_WIDTH = 88;

export interface DeviceHints {
  concurrency: number;
  memory?: number;
  saveData?: boolean;
  pixelRatio: number;
}

export function renderingBudget(hints: DeviceHints) {
  const modest = hints.saveData || (hints.memory ?? Infinity) <= 4 || (hints.concurrency > 0 && hints.concurrency <= 4);
  return {
    modest,
    ratio: modest ? Math.min(hints.pixelRatio, 1.3) : Math.min(2.25, Math.max(1.8, hints.pixelRatio)),
    // Stable plate sizes let the reverse visible through the opening become
    // the same print used in the deck. Only the viewport follows resizes.
    cardWidth: modest ? 480 : 960,
    maxTextureWidth: modest ? 840 : 1520,
    maxViewportWidth: modest ? 680 : 1320,
    artPixels: modest ? 3_000_000 : 10_000_000,
    thumbWidth: modest ? 200 : 320,
  };
}
export function currentBudget() {
  const browser = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return renderingBudget({
    concurrency: browser.hardwareConcurrency,
    memory: browser.deviceMemory,
    saveData: browser.connection?.saveData,
    pixelRatio: window.devicePixelRatio || 1,
  });
}

// Observe the last eight moving frames of this surface. A slow upload or
// an idle gap must not permanently lower quality. Keep an absolute limit
// so resizing a previously large surface cannot scale a small one twice.
export class PrintViewport {
  private limit = Infinity;
  private previous: number | undefined;
  private intervals: boolean[] = [];

  width(requested: number) {
    return Math.min(requested, this.limit);
  }

  observe(requested: number, time?: number) {
    const last = this.previous;
    this.previous = time;
    if (last === undefined || time === undefined || time - last >= 300) {
      this.intervals.length = 0;
      return;
    }
    const slow = time - last > 36;
    this.intervals.push(slow);
    if (this.intervals.length > 8) this.intervals.shift();
    const width = this.width(requested);
    if (slow && width > 380 && this.intervals.filter(Boolean).length >= 4) {
      this.limit = Math.max(380, Math.round(width * 0.72));
      this.intervals.length = 0;
    }
  }
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

// Quantize only a single scale. Avoid rounded, independent X/Y dimensions at
// fractional DPR, and let nearby window widths share a cached print master.
export function rasterSize(paper: Paper, requested: number) {
  const size = paper.wrap ? PACK : paper.illustration === 'panorama' ? PANORAMA : CARD;
  const step = size.width / gcd(size.width, size.height);
  const width = Math.max(step, Math.ceil(requested / step) * step);
  return { width, height: (width * size.height) / size.width, scale: width / size.width };
}
