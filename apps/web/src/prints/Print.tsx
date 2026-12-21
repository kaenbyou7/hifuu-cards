import {
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
  type RefObject,
} from 'react';
import { useReducedMotion } from '../theme/motion.js';
import { t } from '../i18n/index.js';
import type { Touch, Unwrap } from './motion.js';
import { BACK, CARD, INSERT, PACK, PANORAMA, paperFor, type Subject, type WrapperPrint } from './spec.js';
import { type Proof, createSurface } from './surface.js';
import { thumbnails } from './photos.js';
import { copyPixels } from './stock.js';
import { currentBudget, PACK_THUMB_WIDTH } from './quality.js';
import { cutPanorama, preparePrint, type Impression } from './raster.js';
import './print.css';

export type { Touch };

const cardRatio = `${CARD.width} / ${CARD.height}`;
const packRatio = `${PACK.width} / ${PACK.height}`;
const spreadRatio = `${PANORAMA.width} / ${PANORAMA.height}`;

// A copy code changes the imprint, not the card's artwork or its surface.
function useSubject(value: Subject | null) {
  const card = value?.kind === 'card' ? value.card : null;
  const pack = value?.kind === 'pack' ? value.pack : null;
  const inscription = value?.kind === 'pack' ? value.inscription : undefined;
  const stable = useMemo<Subject | null>(
    () => (card ? { kind: 'card', card } : pack ? { kind: 'pack', pack, inscription } : null),
    [card, pack, inscription],
  );
  return { stable, code: value?.kind === 'card' ? value.code : undefined };
}

// Reuse pixels only from a currently mounted thumbnail of this exact
// card object. The results gallery owns the thumbnail until hidden.
function thumbnail(subject: Subject): Proof | undefined {
  if (subject.kind !== 'card') return;
  const preview = thumbnails.get(subject.card)?.querySelector('canvas');
  if (!preview) return;
  return { id: subject.card.id, back: false, color: copyPixels(preview), paper: paperFor(subject) };
}

// Each interactive surface owns a short-lived imperative view. Painting a
// pointer or animation frame never schedules a React render.
export function PhysicalPrint({
  subject,
  back = false,
  lit = false,
  wrap = 'sealed',
  active = true,
  insert,
  onPackPaint,
  ref,
}: {
  subject: Subject;
  back?: boolean;
  lit?: boolean;
  wrap?: Unwrap;
  active?: boolean;
  insert?: Impression;
  onPackPaint?: (id: string) => void;
  ref?: Ref<Touch>;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const view = useRef<ReturnType<typeof createSurface> | null>(null);
  const proof = useRef<Proof | undefined>(undefined);
  const { stable, code } = useSubject(subject);
  // Card turns and sleeve changes share their respective live surfaces.
  const surfaceKey = subject.kind;
  const reduced = useReducedMotion();
  useImperativeHandle(
    ref,
    () => ({
      tilt: (x, y, p) => view.current?.motion.tilt(x, y, p),
      peel: (amount, dir) => view.current?.motion.peel(amount, dir),
    }),
    [],
  );
  const painted = useEffectEvent((id: string) => onPackPaint?.(id));
  const mount = useEffectEvent((node: HTMLElement) => {
    const initial = { back, lit, wrap, reduced };
    const controller = createSurface(
      node,
      stable ?? subject,
      { ...initial, wrap: wrap === 'pulling' ? 'sealed' : wrap },
      painted,
      proof.current ?? (!back ? thumbnail(subject) : undefined),
    );
    proof.current = undefined;
    controller.set(initial, active, code, insert);
    return controller;
  });
  useLayoutEffect(() => {
    if (!host.current || !surfaceKey) return;
    const next = mount(host.current);
    view.current = next;
    return () => {
      view.current = null;
      proof.current = next.dispose();
    };
  }, [surfaceKey]);
  useLayoutEffect(() => {
    if (stable) view.current?.select(stable);
    view.current?.set({ back, lit, wrap, reduced }, active, code, insert);
  }, [stable, back, lit, wrap, reduced, active, code, insert]);
  return (
    <span
      ref={host}
      className="physical-print"
      aria-hidden="true"
      data-stock={subject.kind}
      style={{ aspectRatio: subject.kind === 'card' ? cardRatio : packRatio }}
    />
  );
}

const insertStyle: CSSProperties = {
  left: `${(INSERT.x / PACK.width) * 100}%`,
  top: `${(INSERT.y / PACK.height) * 100}%`,
  width: `${(CARD.width / PACK.width) * 100}%`,
};

// Reuse the one neutral print for the cavity, the CSS fallback and the
// handoff into the deck. The desk only needs the landing bounds and canvas.
export function PackPrint({
  inscription,
  pack,
  onPaint,
  phase,
  insertRef,
  ref,
}: {
  inscription?: string;
  pack: WrapperPrint['pack'];
  onPaint: (id: string) => void;
  phase: Unwrap;
  insertRef: Ref<HTMLSpanElement>;
  ref: Ref<Touch>;
}) {
  const [contents, setContents] = useState<Impression>();
  return (
    <>
      <span className="pack-insert" style={insertStyle} ref={insertRef}>
        <CardStack count={pack.cardsPerPack} onPrint={setContents} />
      </span>
      <PhysicalPrint
        ref={ref}
        insert={contents}
        subject={{ kind: 'pack', pack, inscription }}
        wrap={phase}
        onPackPaint={onPaint}
      />
    </>
  );
}

// One painted back, with a separate cut and a laminated edge for every
// sheet behind it. Hidden copies need neither a texture nor a GL context.
export function CardStack({ count, onPrint }: { count: number; onPrint?: (sheet: Impression) => void }) {
  return (
    <>
      <StackEdges count={count} />
      <StillPrint back large eager onPrint={onPrint} />
    </>
  );
}

export function StackEdges({ count }: { count: number }) {
  return Array.from({ length: count - 1 }, (_, i) => {
    const depth = count - 1 - i;
    return <span key={depth} className="stack-leaf" style={{ '--sheet': depth } as CSSProperties} />;
  });
}

// Pace raster work across frames even when a batch fills the viewport.
const queue = new Set<() => void>();
let scheduled = 0;
function drain() {
  const next = queue.values().next().value;
  if (next) {
    queue.delete(next);
    next();
  }
  scheduled = queue.size ? requestAnimationFrame(drain) : 0;
}

export function StillPrint({
  subject = null,
  panorama = false,
  back = false,
  eager = false,
  large = false,
  detail = false,
  miniature = false,
  source,
  onPrint,
}: {
  subject?: Subject | null;
  panorama?: boolean;
  back?: boolean;
  eager?: boolean;
  large?: boolean;
  detail?: boolean;
  miniature?: boolean;
  source?: RefObject<HTMLButtonElement | null>;
  onPrint?: (sheet: Impression) => void;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const { stable, code } = useSubject(subject);
  const isPack = stable?.kind === 'pack';
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || eager || back || stable?.kind !== 'card') return;
    thumbnails.set(stable.card, el);
    return () => {
      if (thumbnails.get(stable.card) === el) thumbnails.delete(stable.card);
    };
  }, [eager, back, stable]);

  // An Activity disconnects effects without unmounting the DOM. Keep a
  // completed impression with its slot, never in the shared plate cache.
  const job = useMemo(
    () => ({ stable, code, panorama, back, large, detail, miniature, onPrint }),
    [stable, code, panorama, back, large, detail, miniature, onPrint],
  );
  const complete = useRef<typeof job | null>(null);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || (job === complete.current && el.firstChild)) return;
    complete.current = null;
    // The magnifier starts from the paper already on screen, including
    // both independently cut halves. Never borrow the opposite side.
    if (source?.current && !el.firstChild) {
      const selector = job.panorama
        ? '.still-print > canvas'
        : job.back
          ? '[data-side="back"] .print-plane > canvas'
          : '[data-side="front"] .print-plane > canvas';
      const canvases = source.current.querySelectorAll<HTMLCanvasElement>(selector);
      if (canvases.length) {
        const proofs = Array.from(canvases, copyPixels);
        for (const canvas of proofs) canvas.className = 'print-proof';
        el.replaceChildren(...proofs);
      }
    }
    let transfer: AbortController | undefined;
    const stop = () => {
      queue.delete(start);
      transfer?.abort();
      transfer = undefined;
    };
    const start = () => {
      transfer = new AbortController();
      const { signal } = transfer;
      const budget = currentBudget();
      const paper = job.panorama
        ? { ...BACK, illustration: 'panorama' as const, palette: 'dawn' as const }
        : job.stable && !job.back
          ? paperFor(job.stable)
          : BACK;
      const width = job.panorama
        ? budget.modest
          ? 960
          : 1600
        : job.miniature
          ? PACK_THUMB_WIDTH
          : job.detail
            ? budget.maxTextureWidth
            : job.large
              ? budget.cardWidth
              : budget.thumbWidth;
      void preparePrint(
        { subject: job.stable, paper, width, withFinish: job.large && job.back, thumbnail: eager ? undefined : el },
        signal,
        (render) => {
          // Late fonts and portraits repaint this exact thumbnail. Replacing its
          // canvas would restart the entrance animation and detach the visible pixels.
          const existing = el.firstElementChild;
          const target =
            !job.panorama &&
            !job.onPrint &&
            existing instanceof HTMLCanvasElement &&
            !existing.classList.contains('print-proof')
              ? existing
              : undefined;
          const sheet = render({ code: job.code, target });
          const { color } = sheet;
          job.onPrint?.(sheet);
          if (job.panorama) el.replaceChildren(...cutPanorama(color));
          else if (color !== existing) el.replaceChildren(color);
        },
      )
        .then(() => {
          if (!signal.aborted) complete.current = job;
          return undefined;
        })
        .catch(() => {
          if (!signal.aborted && !el.firstChild) el.textContent = t('print.unavailable');
        });
    };
    const observer = new IntersectionObserver(
      (entries) => {
        // A fast scroll can leave dozens of large files ahead of the
        // one the player opened. Keep painted pixels, cancel unfinished
        // requests and allow the slot to resume on its next appearance.
        if (!entries.at(-1)?.isIntersecting) {
          stop();
          return;
        }
        if (transfer || complete.current === job) return;
        queue.add(start);
        if (!scheduled) scheduled = requestAnimationFrame(drain);
      },
      { rootMargin: '180px' },
    );
    if (eager) start();
    else observer.observe(el);
    return () => {
      observer.disconnect();
      observer.takeRecords();
      stop();
    };
  }, [job, eager, source]);
  return (
    <span
      ref={host}
      key={panorama ? 'panorama' : stable?.kind === 'card' ? stable.card.id : stable?.pack.id}
      className="still-print"
      aria-hidden="true"
      data-preview={!eager || undefined}
      data-stock={panorama ? 'spread' : isPack ? 'pack' : 'card'}
      style={{ aspectRatio: panorama ? spreadRatio : isPack ? packRatio : cardRatio }}
    />
  );
}
