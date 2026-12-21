import { type MouseEvent, type PointerEvent, type RefObject, useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { Touch } from './motion.js';

type Press = {
  start: number;
  id: number;
  box: DOMRect;
  anchorX: number;
  anchorY: number;
  phase: 'tap' | 'moved' | 'dragging';
};
type Pointer = PointerEvent<HTMLElement>;

const TAP_SLOP = 7;

// Follow the vertical leg in steps larger than the tap tolerance. Once a
// horizontal pull starts, both preview and release use the same fixed anchor.
function trackPull(press: Press, { clientX, clientY }: Pointer) {
  const dx = clientX - press.anchorX;
  if (press.phase !== 'dragging') {
    const dy = clientY - press.anchorY;
    if (Math.hypot(dx, dy) <= TAP_SLOP) return;
    if (Math.abs(dx) <= Math.abs(dy)) {
      press.phase = 'moved';
      press.anchorX = clientX;
      press.anchorY = clientY;
      return;
    }
    press.phase = 'dragging';
  }
  return dx / press.box.width;
}

// A drag never produces a second tap. Vertical scrolling, pinch gestures,
// interrupted capture and short pulls cannot commit an action.
export function usePrintGesture(
  surface: RefObject<Touch | null>,
  {
    onTap,
    onDrag,
    onRelease,
    onCancel,
    disabled = false,
  }: {
    onTap: () => void;
    onDrag?: (distance: number) => void;
    onRelease?: (distance: number) => void;
    onCancel?: () => void;
    disabled?: boolean;
  },
) {
  const press = useRef<Press | null>(null);
  const ignoreClick = useRef(false);
  const cancel = () => {
    if (!press.current) return;
    press.current = null;
    ignoreClick.current = true;
    surface.current?.tilt(0, 0);
    onCancel?.();
  };
  // Capture can outlive a disabled button, e.g. when a keyboard action
  // replaces a sleeve while the pointer is still down.
  const cancelPress = useEffectEvent(cancel);
  useLayoutEffect(() => {
    if (disabled) cancelPress();
  }, [disabled]);
  return {
    onPointerDown(event: Pointer) {
      if (disabled || !event.isPrimary || event.button !== 0 || press.current) {
        cancel();
        return;
      }
      const el = event.currentTarget;
      ignoreClick.current = false;
      press.current = {
        start: event.timeStamp,
        id: event.pointerId,
        anchorX: event.clientX,
        anchorY: event.clientY,
        box: el.getBoundingClientRect(),
        phase: 'tap',
      };
      el.setPointerCapture(event.pointerId);
    },
    onPointerMove(event: Pointer) {
      if (disabled || !event.isPrimary) return;
      const start = press.current;
      if (!start && event.pointerType === 'touch') return;
      const box = start?.box ?? event.currentTarget.getBoundingClientRect();
      if (start) {
        const distance = trackPull(start, event);
        if (start.phase !== 'tap' && onDrag) {
          if (distance !== undefined) onDrag(distance);
          return;
        }
      }
      const x = ((event.clientX - box.left) / box.width) * 2 - 1;
      const y = ((event.clientY - box.top) / box.height) * 2 - 1;
      surface.current?.tilt(x, y, start && start.phase !== 'tap' ? 0.75 : 0);
    },
    onPointerLeave() {
      if (!press.current) surface.current?.tilt(0, 0);
    },
    onPointerUp(event: Pointer) {
      const start = press.current;
      if (!start || event.pointerId !== start.id) return;
      if (disabled) {
        cancel();
        return;
      }
      press.current = null;
      surface.current?.tilt(0, 0);
      const distance = trackPull(start, event);
      ignoreClick.current = start.phase !== 'tap' || event.timeStamp - start.start > 800;
      if (ignoreClick.current && onRelease) {
        if (distance !== undefined) onRelease(distance);
        else onCancel?.();
      }
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onClick(event: MouseEvent<HTMLElement>) {
      if (!disabled && (!ignoreClick.current || event.detail === 0)) onTap();
      ignoreClick.current = false;
    },
  };
}
