import { t } from '../i18n/index.js';
import { type Pose, Movement, type ViewState } from './motion.js';
import { currentBudget, PrintViewport } from './quality.js';
import { preparePrint, type Impression, type RenderPrint } from './raster.js';
import { BACK, CAMERA, cardDistance, paperFor, type Subject, type WrapperPrint } from './spec.js';
import { brushFor, makeCanvas } from './stock.js';
import { exchangeSleeve, foldedSleeve } from './sleeve.js';
import { mountStudio } from './gl/studio.js';

type Draw = Parameters<Parameters<typeof mountStudio>[0]['paint']>[0];
function sheen(spot: HTMLCanvasElement) {
  const canvas = makeCanvas(spot.width, spot.height);
  const ctx = brushFor(canvas);
  const gradient = ctx.createLinearGradient(0, 0, spot.width, spot.height * 0.38);
  gradient.addColorStop(0, 'transparent');
  gradient.addColorStop(0.33, '#ffedbf9c');
  gradient.addColorStop(0.48, 'transparent');
  gradient.addColorStop(0.72, '#fff4dab3');
  gradient.addColorStop(1, 'transparent');
  ctx.drawImage(spot, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

// The same print doubles as a first paint, a still under a modal and a
// complete view if WebGL is unavailable or lost.
function fallback(host: HTMLElement) {
  let current: Impression | undefined;
  const plane = document.createElement('span');
  plane.className = 'print-plane';
  let sleeve: ReturnType<typeof foldedSleeve> | undefined;
  const reflection = document.createElement('span');
  reflection.className = 'print-reflection';
  host.append(plane);
  return (sheet: Impression | null, pose: Pose, reverse: boolean, lit: boolean, count: number, insert?: Impression) => {
    if (!sheet) {
      current = undefined;
      sleeve = undefined;
      plane.textContent = t('print.unavailable');
      host.style.removeProperty('--print-view');
      return;
    }
    if (current !== sheet) {
      current = sheet;
      plane.replaceChildren(sheet.color, reflection);
      reflection.replaceChildren();
      if (sheet.paper.wrap) sleeve = foldedSleeve(plane, sheet, count);
    }
    if (lit && sheet.finish && !reflection.firstChild) reflection.append(sheen(sheet.finish));
    reflection.hidden = !lit;
    if (lit) reflection.style.opacity = String(1 - pose.turnArc);
    const yaw = pose.yaw - (reverse ? Math.PI : 0);
    const scale = sheet.paper.wrap ? 1 : 1 / cardDistance(yaw, pose.pitch);
    const view = `perspective(${CAMERA * 100}cqi) scale3d(${scale},${scale},${scale}) rotateX(${pose.pitch}rad) rotateY(${yaw}rad)`;
    host.style.setProperty('--print-view', view);
    sleeve?.(pose, insert);
  };
}

// A previous sheet is reusable only within this side and preparation.
// A new plate, a late image or a font change always invalidates the ink.
function printLayer() {
  let render: RenderPrint | undefined;
  let printedCode: string | undefined;
  // Undefined is still loading. Null is a failed side, never show its opposite.
  let sheet: Impression | null | undefined;
  return {
    prepare(next?: RenderPrint) {
      render = next;
      sheet = next ? undefined : null;
    },
    read(code?: string, gpu = false) {
      if (render && (!sheet || printedCode !== code || (sheet.grain && !gpu))) {
        try {
          sheet = render({ code, gpu, previous: sheet });
          printedCode = code;
        } catch (error) {
          if (import.meta.env.DEV) console.warn('Unable to compose print', error);
          render = undefined;
          sheet = null;
        }
      }
      return sheet;
    },
  };
}

// An Activity can keep one flat proof in its own component. Drop the
// finish map, textures, decoded assets and renderer on disconnect.
export type Proof = {
  id: string;
  back: boolean;
  color: HTMLCanvasElement;
  paper: Impression['paper'];
};

export function createSurface(
  host: HTMLElement,
  initialSubject: Subject,
  initial: ViewState,
  onPackPaint?: (id: string) => void,
  proof?: Proof,
) {
  const card = initialSubject.kind === 'card';
  let target = initialSubject;
  let pendingSleeve: { pack: WrapperPrint['pack']; render?: RenderPrint } | undefined;
  let displayedPack: WrapperPrint['pack'] | undefined;
  const live = card ? host : document.createElement('span');
  if (!card) {
    live.className = 'sleeve-live';
    host.append(live);
  }
  const fallbackPaint = fallback(live);
  const id = initialSubject.kind === 'card' ? initialSubject.card.id : initialSubject.pack.id;
  let visibleSheet: Impression | null = null;
  if (proof?.id === id && proof.back === initial.back) {
    visibleSheet = { ...proof, grain: null, finish: null, seed: 0 };
  }
  let stopExchange: (() => void) | undefined;
  let code: string | undefined;
  let insert: Impression | undefined;
  let face = printLayer();
  let reverse = printLayer();
  let displayedCard = initialSubject.kind === 'card' ? initialSubject.card : undefined;
  let nextCode: string | undefined;
  let cardChange: Animation | undefined;
  let draw: Draw = null;
  let mode = initial;
  let off = false;
  let granted = false;
  let lease: (() => void) | undefined;
  let controller: AbortController | undefined;
  const viewport = new PrintViewport();
  let textureWidth = 0;
  let requestedWidth = 0;
  const motion = new Movement(initial, (pose, moving) => {
    if (!card && !mode.reduced) {
      // Broad faces need a wider sweep to reveal the pleat. Settle the
      // pocket straight over the insert before the stack changes hands.
      pose.yaw = (pose.yaw * 1.4 - 0.095) * (1 - pose.slip);
      const opening = Math.min(1, pose.tear * 1.6);
      pose.pitch = (pose.pitch * 0.8 * (1 - opening) - 0.29 * opening) * (1 - pose.slip);
    }
    const replacement = pendingSleeve;
    const previousId = displayedPack?.id;
    if (replacement) {
      pendingSleeve = undefined;
      if (displayedPack && previousId !== replacement.pack.id) {
        stopExchange?.();
        const old = face.read(undefined, !!draw);
        if (old && replacement.render && !mode.reduced && mode.wrap === 'sealed' && !document.hidden) {
          try {
            // WebGL clears its drawing buffer after composition. Redraw
            // once immediately before copying, never retain every frame.
            const gpu = host.dataset.renderer === 'webgl2';
            if (!gpu || draw?.(old, insert ?? null, pose, viewport.width(requestedWidth), displayedPack.cardsPerPack)) {
              stopExchange = exchangeSleeve(live, gpu, () => {
                stopExchange = undefined;
              });
            }
          } catch (error) {
            if (import.meta.env.DEV) console.warn('Skipping sleeve transition', error);
          }
        }
      }
      face.prepare(replacement.render);
      displayedPack = replacement.pack;
    }
    // On a covered card give the numbered back its own frame. Finish
    // the hidden ink on the next one, or immediately on a fast handoff.
    const turned = card && Math.cos(pose.yaw) < 0;
    const backFirst = turned && mode.back && !granted && !host.dataset.side;
    const front = backFirst ? undefined : face.read(code, !!draw);
    const back = card ? reverse.read(code, !!draw) : insert;
    const sheet = turned ? back : front;
    if (sheet === undefined) {
      if (visibleSheet && !host.dataset.renderer) {
        const count = initialSubject.kind === 'pack' ? initialSubject.pack.cardsPerPack : 1;
        fallbackPaint(visibleSheet, pose, turned, false, count, insert);
        host.dataset.renderer = 'canvas';
        host.dataset.side = turned ? 'back' : 'front';
      }
      return;
    }
    visibleSheet = sheet;
    const quantity = displayedPack?.cardsPerPack ?? 1;
    let gpu = false;
    if (draw && front && (!card || back)) {
      try {
        gpu = draw(front, back ?? null, pose, viewport.width(requestedWidth), quantity);
      } catch (error) {
        if (import.meta.env.DEV) console.warn('Using still print', error);
        draw = null;
      }
    }
    if (!gpu) {
      const visible = sheet?.grain ? (turned ? reverse : face).read(code) : sheet;
      fallbackPaint(visible ?? null, pose, turned, mode.lit, quantity, insert);
    }
    const renderer = gpu ? 'webgl2' : 'canvas';
    const side = turned ? 'back' : 'front';
    if (host.dataset.renderer !== renderer) host.dataset.renderer = renderer;
    if (host.dataset.side !== side) host.dataset.side = side;
    if (backFirst) motion.invalidate();
    if (replacement && previousId !== replacement.pack.id) onPackPaint?.(replacement.pack.id);
    viewport.observe(requestedWidth, gpu && moving ? performance.now() : undefined);
  });

  function changeCard() {
    motion.resetCard(mode);
    motion.paint();
    cardChange?.cancel();
    if (mode.reduced || document.hidden) return;
    cardChange = live.animate(
      { translate: ['3% 0', '0 0'], opacity: [0.86, 1] },
      { id: 'card-change', duration: 210, easing: 'cubic-bezier(.2,0,0,1)' },
    );
  }

  function prepare(subject: Subject, width: number) {
    controller?.abort();
    pendingSleeve = undefined;
    if (!width) return;
    controller = new AbortController();
    const signal = controller.signal;
    const paper = paperFor(subject);
    function load(isBack: boolean, accept: (render?: RenderPrint) => void) {
      const update = (render?: RenderPrint) => {
        if (!signal.aborted) accept(render);
      };
      void preparePrint({ subject, paper: isBack ? BACK : paper, width, withFinish: true }, signal, update).catch(() =>
        update(),
      );
    }
    if (subject.kind === 'pack') {
      load(false, (render) => {
        pendingSleeve = { pack: subject.pack, render };
        motion.invalidate();
      });
      return;
    }

    // Stage replacement plates together. First mount is progressive so a
    // slow face never delays a dealt card's concealed reverse.
    const next = subject.card;
    const changing = next !== displayedCard;
    const frontLayer = changing ? printLayer() : face;
    const backLayer = changing ? printLayer() : reverse;
    const waiting = new Set([frontLayer, backLayer]);
    function receive(isBack: boolean) {
      const layer = isBack ? backLayer : frontLayer;
      return (render?: RenderPrint) => {
        layer.prepare(render);
        waiting.delete(layer);
        if (face === frontLayer) {
          motion.invalidate();
          return;
        }
        if (waiting.size) return;
        const turn = displayedCard?.id !== next.id;
        displayedCard = next;
        face = frontLayer;
        reverse = backLayer;
        code = nextCode;
        if (turn) changeCard();
        else motion.invalidate();
      };
    }
    load(initial.back, receive(initial.back));
    load(!initial.back, receive(!initial.back));
  }
  const resize = () => {
    const width = host.clientWidth;
    if (!width) return;
    const budget = currentBudget();
    requestedWidth = Math.min(budget.maxViewportWidth, Math.round(width * budget.ratio));
    viewport.observe(requestedWidth);
    motion.invalidate();
    const next = card
      ? budget.cardWidth
      : Math.min(budget.maxTextureWidth, Math.max(320, Math.ceil(requestedWidth / 160) * 160));
    if (textureWidth === next) return;
    textureWidth = next;
    prepare(target, textureWidth);
  };
  const size = new ResizeObserver(resize);
  size.observe(host);
  if (visibleSheet) motion.paint();
  let visible = false;
  const synchronize = () => {
    if (off || !visible || !granted || document.hidden) {
      stopExchange?.();
      lease?.();
      lease = undefined;
      return;
    }
    if (lease) return;
    lease = mountStudio({
      host: live,
      paint(next) {
        draw = next;
        if (off) return;
        if (!next && host.dataset.renderer === 'webgl2') motion.paint();
        else motion.invalidate();
      },
    });
  };
  const observer = new IntersectionObserver((entries) => {
    visible = !!entries.at(-1)?.isIntersecting;
    synchronize();
  });
  observer.observe(host);
  document.addEventListener('visibilitychange', synchronize);
  return {
    motion,
    select(next: Subject) {
      if (target.kind === 'pack' && next.kind === 'pack') {
        if (target.pack === next.pack && target.inscription === next.inscription) return;
        if (target.pack.id !== next.pack.id) motion.resetSeal();
      } else if (target.kind === 'card' && next.kind === 'card' && target.card === next.card) return;
      target = next;
      prepare(target, textureWidth);
    },
    set(view: ViewState, active: boolean, imprint?: string, contents?: Impression) {
      if (view.reduced || view.wrap !== 'sealed') stopExchange?.();
      if (view.reduced) cardChange?.cancel();
      insert = contents;
      nextCode = imprint;
      mode = view;
      if (target.kind === 'pack' || displayedCard?.id === target.card.id) {
        code = imprint;
        motion.set(view);
      }
      granted = active;
      synchronize();
    },
    dispose() {
      off = true;
      cardChange?.cancel();
      stopExchange?.();
      controller?.abort();
      document.removeEventListener('visibilitychange', synchronize);
      observer.disconnect();
      size.disconnect();
      lease?.();
      motion.stop();
      const printed = displayedCard?.id ?? displayedPack?.id ?? id;
      const saved = visibleSheet && {
        id: printed,
        back: host.dataset.side === 'back',
        color: visibleSheet.color,
        paper: visibleSheet.paper,
      };
      host.replaceChildren();
      host.style.removeProperty('--print-view');
      delete host.dataset.renderer;
      delete host.dataset.side;
      return saved ?? undefined;
    },
  };
}
