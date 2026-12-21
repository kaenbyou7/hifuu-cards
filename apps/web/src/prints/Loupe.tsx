import {
  useCallback,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { M3eIconButton } from '@m3e/react/icon-button';
import { formats, t } from '../i18n/index.js';
import { M3Icon } from '../components/m3/ExpressivePrimitives.js';
import { closeDialog, dismissDialog, handleDialogEscape } from '../lib/dialog.js';
import { StillPrint } from './Print.js';
import type { CardPrint } from './spec.js';

type Point = { x: number; y: number };
function measure(points: Map<number, Point>) {
  const [a, b] = points.values();
  if (!a) return null;
  if (!b) return { ...a, span: 0 };
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5, span: Math.hypot(a.x - b.x, a.y - b.y) };
}
const MIN = 1,
  MAX = 4;
const clamp = (position: number, limit: number) => Math.max(-limit, Math.min(limit, position));

export function Loupe({
  original,
  subject,
  back,
  panorama,
  close,
}: {
  original: RefObject<HTMLButtonElement | null>;
  subject: CardPrint;
  back: boolean;
  panorama: boolean;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const help = useId();
  const pointers = useRef(new Map<number, Point>());
  const initial = panorama ? MIN : 1.45;
  const transform = useRef({ x: 0, y: 0, scale: initial });
  const [scale, setScale] = useState(initial);

  // Work in visible CSS coordinates. Gestures update the composited layer,
  // without rasterising a new print at each intermediate magnification.
  const move = useCallback((factor = 1, dx = 0, dy = 0, anchor?: Point, step = false) => {
    const box = viewport.current;
    const sheet = mount.current;
    if (!sheet || !box) return;
    const state = transform.current;
    if (!step && anchor && sheet.hasAttribute('data-step')) {
      // Start direct manipulation at the currently visible frame even if
      // the previous button zoom has not yet reached its destination.
      const matrix = new DOMMatrixReadOnly(getComputedStyle(sheet).transform);
      state.x = matrix.e;
      state.y = matrix.f;
      state.scale = matrix.a;
    }
    const zoom = Math.min(MAX, Math.max(MIN, state.scale * factor));
    const rect = box.getBoundingClientRect();
    const ratio = zoom / state.scale;
    const cx = anchor ? anchor.x - rect.x - rect.width / 2 : 0;
    const cy = anchor ? anchor.y - rect.y - rect.height / 2 : 0;
    state.x = clamp(cx + (state.x - cx) * ratio + dx, Math.max(0, (sheet.offsetWidth * zoom - rect.width) / 2 + 8));
    state.y = clamp(cy + (state.y - cy) * ratio + dy, Math.max(0, (sheet.offsetHeight * zoom - rect.height) / 2 + 8));
    state.scale = zoom;
    sheet.toggleAttribute('data-step', step);
    sheet.style.transform = `translate3d(${state.x}px,${state.y}px,0) scale(${zoom})`;
    setScale(zoom);
  }, []);

  // Discrete commands ease to their target. Wheel, pinch and pan must
  // follow the contact point directly, including during an unfinished step.
  const step = (factor: number, x = 0, y = 0) => move(factor, x, y, undefined, true);

  useLayoutEffect(() => {
    const node = dialog.current;
    const box = viewport.current;
    if (!node || !box) return;
    node.showModal();
    const resize = new ResizeObserver(() => move());
    resize.observe(box);
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      event.preventDefault();
      move(Math.exp(-event.deltaY * 0.00175), 0, 0, { x: event.clientX, y: event.clientY });
    };
    box.addEventListener('wheel', wheel, { passive: false });
    const touches = pointers.current;
    return () => {
      resize.disconnect();
      box.removeEventListener('wheel', wheel);
      touches.clear();
      closeDialog(node);
    };
  }, [move]);

  function track(event: PointerEvent<HTMLDivElement>) {
    const touches = pointers.current;
    if (!touches.has(event.pointerId)) return;
    const before = measure(touches);
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const after = measure(touches);
    if (before && after)
      move(before.span && after.span ? after.span / before.span : 1, after.x - before.x, after.y - before.y, before);
  }

  function key(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    switch (event.key) {
      case '=':
      case '+':
        step(1.3);
        break;
      case '-':
        step(1 / 1.3);
        break;
      case 'ArrowLeft':
        step(1, 48);
        break;
      case 'ArrowRight':
        step(1, -48);
        break;
      case 'ArrowUp':
        step(1, 0, 48);
        break;
      case 'ArrowDown':
        step(1, 0, -48);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  return (
    <dialog
      className="print-loupe"
      ref={dialog}
      aria-label={t('print.zoom')}
      aria-describedby={help}
      onKeyDownCapture={handleDialogEscape}
      onKeyDown={key}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        dismissDialog(event.currentTarget, close);
      }}
    >
      <header>
        <M3eIconButton aria-label={t('print.closeZoom')} onClick={() => dismissDialog(dialog.current, close)}>
          <M3Icon name="close" />
        </M3eIconButton>
        <span className="m3-title-medium truncate">{panorama ? t('print.crossing') : subject.card.name}</span>
        <M3eIconButton aria-label={t('print.zoomOut')} disabled={scale <= MIN} onClick={() => step(1 / 1.3)}>
          <M3Icon name="remove" />
        </M3eIconButton>
        <output className="font-display m3-label-large">{formats.percent(scale)}</output>
        <M3eIconButton aria-label={t('print.zoomIn')} disabled={scale >= MAX} onClick={() => step(1.3)}>
          <M3Icon name="add" />
        </M3eIconButton>
      </header>
      <div
        ref={viewport}
        className="print-viewport"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onPointerMove={track}
        onLostPointerCapture={(e) => {
          pointers.current.delete(e.pointerId);
        }}
      >
        <div ref={mount} data-spread={panorama}>
          <StillPrint source={original} subject={subject} back={back} panorama={panorama} eager detail />
        </div>
      </div>
      <p id={help} className="m3-body-medium">
        {t('print.zoomHint')}
      </p>
    </dialog>
  );
}
