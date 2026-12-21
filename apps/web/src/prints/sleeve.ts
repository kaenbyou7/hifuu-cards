import { seam, SEAM_SAMPLES } from './gl/mesh.js';
import type { Pose } from './motion.js';
import type { Impression } from './raster.js';
import { CARD, PACK, INSERT, TEAR, packHalfDepth } from './spec.js';
import { copyPixels } from './stock.js';

const percent = (n: number, size: number) => `${(100 * n) / size}%`;
const width = (units: number) => `${(100 * units) / PACK.width}cqi`;

function cut(amount = 0, direction = 1) {
  return seam
    .map((y, i) => {
      const u = i / SEAM_SAMPLES;
      const free = amount * TEAR.travel - (direction > 0 ? u : 1 - u);
      const t = Math.min(1, Math.max(0, free / TEAR.bend));
      return `${100 * u}% ${percent(y + TEAR.drop * t * t * (3 - 2 * t), PACK.height)}`;
    })
    .join(',');
}
const fracture = cut();

// Keep only the outgoing frame. The new sleeve can use the same WebGL
// canvas immediately. The folded fallback can hand over its original DOM.
export function exchangeSleeve(live: HTMLElement, gpu: boolean, finished: () => void) {
  const outgoing = document.createElement('span');
  outgoing.className = 'sleeve-away';
  // The incoming pack can add or remove a keyword field. Preserve the
  // departing print's physical size while its container reflows.
  outgoing.style.width = getComputedStyle(live).width;
  outgoing.style.aspectRatio = String(PACK.width / PACK.height);
  if (gpu) {
    const stage = live.querySelector<HTMLCanvasElement>('.print-gpu');
    if (!stage) return;
    const frame = copyPixels(stage);
    frame.className = 'sleeve-frame';
    frame.style.width = stage.style.width;
    frame.style.height = stage.style.height;
    outgoing.append(frame);
  } else {
    const plane = live.querySelector<HTMLElement>('.print-plane');
    if (!plane?.firstChild) return;
    const saved = plane.cloneNode(false) as HTMLElement;
    saved.append(...plane.childNodes);
    outgoing.style.setProperty('--print-view', live.style.getPropertyValue('--print-view'));
    outgoing.append(saved);
  }
  const leave = outgoing.animate(
    [
      { transform: 'none', opacity: 1 },
      { transform: 'translate(-10%, 1%) rotate(-3deg) scale(.96)', opacity: 1, offset: 0.56 },
      { transform: 'translate(-13%, 2%) rotate(-4deg) scale(.93)', opacity: 0 },
    ],
    { duration: 275, fill: 'forwards' },
  );
  const enter = live.animate(
    [
      { transform: 'translate(103%, -3%) rotate(5deg) scale(.965)', opacity: 0 },
      { transform: 'translate(76%, -2.5%) rotate(4deg) scale(.98)', opacity: 1, offset: 0.22 },
      { transform: 'none', opacity: 1 },
    ],
    { duration: 335, easing: 'cubic-bezier(.23,.75,.26,1)', id: 'sleeve-exchange' },
  );
  // Printing the incoming sleeve can take longer than the whole transition.
  // Hold the first pose until the next frame, after both surfaces are ready.
  leave.pause();
  enter.pause();
  const start = requestAnimationFrame(() => {
    leave.play();
    enter.play();
  });
  const clear = () => {
    cancelAnimationFrame(start);
    enter.removeEventListener('finish', clear);
    enter.removeEventListener('cancel', clear);
    enter.cancel();
    leave.cancel();
    outgoing.remove();
    finished();
  };
  live.before(outgoing);
  enter.addEventListener('finish', clear);
  enter.addEventListener('cancel', clear);
  return clear;
}

// The no-WebGL path uses the same cutting line and depth. Keep the rear,
// side folds and detached strip in separate planes around the printed back.
export function foldedSleeve(plane: HTMLElement, sheet: Impression, count: number) {
  const lip = copyPixels(sheet.color);
  const flap = document.createElement('span');
  const pocket = document.createElement('span');
  const rear = document.createElement('span');
  const liner = document.createElement('span');
  const contents = document.createElement('span');
  const face = sheet.color;
  const thickness = packHalfDepth(count);
  plane.style.setProperty('--pouch-depth', width(thickness));
  plane.dataset.wrap = sheet.paper.wrap;
  pocket.className = 'sleeve-pocket';
  flap.className = 'sleeve-strip';
  rear.className = 'sleeve-rear';
  liner.className = 'sleeve-liner';
  face.className = 'sleeve-front';
  contents.className = 'sleeve-contents';
  const base = percent(PACK.height - PACK.crimp, PACK.height);
  const opening = percent(PACK.seam, PACK.height);
  pocket.style.setProperty('--seal-start', opening);
  pocket.style.setProperty('--seal-end', base);
  rear.style.clipPath = `polygon(0 ${base}, ${fracture}, 100% ${base})`;
  lip.style.clipPath = `polygon(0 0, ${fracture}, 100% 0)`;
  flap.append(lip);
  pocket.append(rear, liner, face);
  plane.replaceChildren(pocket, contents, flap);
  let previousBack: Impression | undefined;
  let lastCut = -1;
  return (pose: Pose, back?: Impression) => {
    const { tear, direction, slip } = pose;
    if (lastCut !== direction * tear) {
      plane.style.setProperty('--tear', String(tear));
      lastCut = direction * tear;
      const torn = tear ? cut(tear, direction) : fracture;
      face.style.clipPath = `polygon(0 100%, ${torn}, 100% 100%)`;
      liner.style.clipPath = `polygon(0 19%, ${torn}, 100% 19%)`;
      pocket.style.setProperty('--left-tear', String(direction > 0 ? tear : 0));
      pocket.style.setProperty('--right-tear', String(direction < 0 ? tear : 0));
    }
    if (back && previousBack !== back && (tear > 0 || sheet.paper.wrap === 'glassine')) {
      previousBack = back;
      const first = copyPixels(back.color);
      first.style.left = percent(INSERT.x, PACK.width);
      first.style.top = percent(INSERT.y, PACK.height);
      first.style.width = percent(CARD.width, PACK.width);
      first.style.height = percent(CARD.height, PACK.height);
      contents.replaceChildren(first);
      const edge = Math.min(4, 20 / count);
      first.style.boxShadow = Array.from(
        { length: count - 1 },
        (_, i) => `0 -${width((i + 1) * edge)} 0 ${i % 2 === 0 ? '#e0c797' : '#54412c'}`,
      ).join(',');
    }
    pocket.style.setProperty('--fall', `${slip * 110}%`);
    lip.style.transformOrigin = `${direction > 0 ? 100 : 0}% ${opening}`;
    lip.style.transform = `translateY(${-slip * 40}%) rotate(${direction * tear * 5}deg)`;
  };
}
