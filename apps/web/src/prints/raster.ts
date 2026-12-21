import { loadPhoto } from './photos.js';
import { layouts } from './art/layouts.js';
import { master } from './art/master.js';
import { metal, varnish } from './art/engraving.js';
import { currentBudget, PACK_THUMB_WIDTH, rasterSize } from './quality.js';
import { CARD, paperFor, seedOf, type Paper, type Subject } from './spec.js';
import { brushFor, makeCanvas, paperGrain, texture } from './stock.js';
import { typeset } from './typeset.js';

export type Impression = {
  color: HTMLCanvasElement;
  finish: HTMLCanvasElement | null;
  paper: Paper;
  seed: number;
  grain: ReturnType<typeof paperGrain> | null;
};

type Plate = ImageBitmap | HTMLCanvasElement;
type Master = { color: Plate; finish: Plate | null };
const drawings = new Map<string, { pixels: number; value: Promise<Master>; miniature: boolean }>();
let usedPixels = 0;
let sleeve: string | undefined;
let reverse: string | undefined;

// Reading through a deck should not churn the shared reverse or the
// wrapper we are about to return to. Both still count against the same
// limit and can be evicted if the requested plate needs the space.
function reserve(pixels: number, budget: number) {
  if (pixels > budget) return false;
  for (const keepDesk of [true, false]) {
    for (const [key, entry] of drawings) {
      if (usedPixels + pixels <= budget) return true;
      if (keepDesk && (key === sleeve || key === reverse || entry.miniature)) continue;
      usedPixels -= entry.pixels;
      drawings.delete(key);
    }
  }
  return true;
}

async function rasterize(svg: string, width: number, height: number) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    if (typeof createImageBitmap === 'function') {
      // Flatten the vector layer once. A deferred canvas can replay its
      // entire drawing command list on every subsequent impression.
      try {
        return await createImageBitmap(img);
      } catch {
        // Some engines can draw a decoded SVG but cannot create its bitmap.
      }
    }
    const plate = makeCanvas(width, height);
    const ctx = brushFor(plate);
    ctx.drawImage(img, 0, 0);
    return plate;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Cache only empty plates. Player names, instance marks and private media
// belong to their own mounted view and never enter this cache.
function blank(paper: Paper, width: number, height: number, withFinish: boolean) {
  const key = [paper.illustration, paper.palette, paper.wrap, width, withFinish].join('/');
  if (withFinish && paper.wrap) sleeve = key;
  if (withFinish && paper.illustration === 'back') reverse = key;
  const hit = drawings.get(key);
  if (hit) {
    drawings.delete(key);
    drawings.set(key, hit);
    return hit.value;
  }
  const pixels = width * height * (withFinish ? 2 : 1);
  const cache = reserve(pixels, currentBudget().artPixels);
  const art = master(paper, width, height);
  const value = Promise.all([
    rasterize(art.color, width, height),
    withFinish ? rasterize(art.finish, width, height) : null,
  ])
    .then(([color, finish]) => ({ color, finish }))
    .catch((error) => {
      if (drawings.get(key)?.value === value) {
        drawings.delete(key);
        usedPixels -= pixels;
      }
      throw error;
    });
  if (cache) {
    usedPixels += pixels;
    drawings.set(key, { pixels, value, miniature: !!paper.wrap && width === PACK_THUMB_WIDTH });
  }
  return value;
}

// Use the tear animation to prepare the first face or visible thumbnails.
// No player content is held by the cache. A failed warm-up can retry at mount.
export function prepareDeal(subjects: Subject[], batch: boolean) {
  const budget = currentBudget();
  const width = batch ? budget.thumbWidth : budget.cardWidth;
  const papers = subjects.map(paperFor);
  let next = 0;
  let stopped = false;
  const advance = () => {
    const paper = papers[next++];
    if (!paper || stopped || document.hidden) return;
    const size = rasterSize(paper, width);
    void blank(paper, size.width, size.height, !batch)
      .then(() => requestAnimationFrame(advance))
      .catch(() => undefined);
  };
  requestAnimationFrame(advance);
  return () => {
    stopped = true;
  };
}

function stockFor(subject: Subject | null, paper: Paper) {
  const key = subject?.kind === 'card' ? (subject.code ?? subject.card.id) : subject?.pack.id;
  const seed = seedOf(key ?? paper.illustration);
  return { seed, grain: paperGrain(paper, seed) };
}

function compose(
  base: Master,
  scale: number,
  subject: Subject | null,
  paper: Paper,
  { gpu, target }: PrintOptions,
  image?: HTMLImageElement,
): Impression {
  const { seed, grain } = stockFor(subject, paper);
  const { width, height } = base.color;
  const color = target?.width === width && target.height === height ? target : makeCanvas(width, height);
  const finish = base.finish && makeCanvas(width, height);
  const ctx = brushFor(color);
  if (color === target) ctx.reset();
  const spot = finish && brushFor(finish);
  ctx.drawImage(base.color, 0, 0);
  if (base.finish && spot) {
    spot.drawImage(base.finish, 0, 0);
    // Front plates store coverage in alpha. Select the material channel on
    // the copy, never recolour the shared plate or the multichannel reverse.
    if (paper.palette === undefined) {
      spot.globalCompositeOperation = 'source-in';
      spot.fillStyle = paper.finish === 'varnish' ? varnish : metal;
      spot.fillRect(0, 0, width, height);
      spot.globalCompositeOperation = 'source-over';
    }
  }
  ctx.scale(scale, scale);
  spot?.scale(scale, scale);
  typeset(ctx, spot, subject, paper, image);
  if (!gpu) texture(ctx, grain);
  // Light passes through the unprinted band of tracing-paper sleeves. Keep
  // the type and sealed edges opaque so they retain their contrast.
  if (paper.wrap === 'glassine') {
    // The two bows on the rift flank a small clear window. Keep the
    // transmitted light centred between them, away from the printed knots.
    const rift = paper.illustration === 'rift';
    const tint = rift ? ctx.createRadialGradient(352, 562, 0, 352, 562, 104) : ctx.createLinearGradient(0, 458, 0, 669);
    tint.addColorStop(0, rift ? 'rgba(0,0,0,.29)' : 'transparent');
    // The second moon is printed across the translucent band. A denser
    // ink wash keeps the star chart on the insert from becoming a third moon.
    tint.addColorStop(0.48, paper.illustration === 'twins' ? 'rgba(0,0,0,.07)' : 'rgba(0,0,0,.29)');
    tint.addColorStop(1, 'transparent');
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = tint;
    ctx.fillRect(47, 458, 610, 211);
  }
  ctx.resetTransform();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(base.color, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  return { color, finish, paper, seed, grain: gpu ? grain : null };
}

// Print the continuous illustration once, then cut each physical card with
// the same die. Keep the centre corners and the outer corners at every zoom.
export function cutPanorama(spread: HTMLCanvasElement) {
  const width = spread.width / 2;
  return [0, width].map((x) => {
    const card = makeCanvas(width, spread.height);
    const ctx = brushFor(card);
    ctx.beginPath();
    ctx.roundRect(0, 0, width, card.height, (CARD.radius * width) / CARD.width);
    ctx.clip();
    ctx.drawImage(spread, -x, 0);
    return card;
  });
}

export interface PrintJob {
  subject: Subject | null;
  paper: Paper;
  width: number;
  withFinish: boolean;
  thumbnail?: HTMLElement;
}

// Only the mounted view keeps this renderer. Reuse its decoded image and
// blank plates when the player selects another copy of the same card.
interface PrintOptions {
  code?: string;
  gpu?: boolean;
  previous?: Impression | null;
  target?: HTMLCanvasElement;
}

export type RenderPrint = (options: PrintOptions) => Impression;

// A slow avatar or font must not hold up the cards. Paint with the monogram
// immediately and replace it in-place when the private image becomes available.
export async function preparePrint(job: PrintJob, signal: AbortSignal, ready: (render: RenderPrint) => void) {
  const { paper, subject, withFinish } = job;
  const { width, height, scale } = rasterSize(paper, job.width);
  const front = paper.illustration !== 'back' && subject?.kind === 'card' ? subject.card : null;
  const plate = blank(paper, width, height, withFinish);
  let image: HTMLImageElement | undefined;
  let repaint: (() => void) | undefined;
  const fetched =
    front &&
    paper.palette === undefined &&
    layouts[paper.illustration].portrait &&
    loadPhoto(front, job.thumbnail, signal, (photo) => {
      image = photo;
      repaint?.();
    });
  const base = await plate;
  if (signal.aborted) return;
  let reprint: Promise<void> | undefined;
  const render: RenderPrint = (options) => {
    const { code, gpu, previous } = options;
    const copy = subject?.kind === 'card' && code !== undefined ? { ...subject, code } : subject;
    // Only the reverse carries a printed serial. On a GPU front the unique
    // fibres and foil seed are uniforms. The canvas path bakes them into ink.
    if (gpu && front && previous?.grain) return { ...previous, ...stockFor(copy, paper) };
    const sheet = compose(base, scale, copy, paper, options, image);
    // Live surfaces first call render on a later frame. Only actual typesetting
    // reveals which glyphs are missing. Explicitly loading the whole stack
    // would also fetch CJK subsets on machines with matching local fonts.
    if (!reprint && !signal.aborted && document.fonts.status === 'loading') {
      reprint = document.fonts.ready.then(() => {
        if (!signal.aborted) ready(render);
        return undefined;
      });
    }
    return sheet;
  };
  repaint = () => ready(render);
  repaint();
  await fetched;
  // Synchronous thumbnails can be retained by a hidden page only after
  // the final face was painted. Live surfaces own their frame scheduling.
  await reprint;
}
