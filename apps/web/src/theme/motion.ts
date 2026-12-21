import { useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from 'react';

export const EFFECTS_STIFFNESS = 800;
const reducedMotionQuery = '(prefers-reduced-motion: reduce)';

export function subscribeMotion(change: () => void) {
  const preference = window.matchMedia(reducedMotionQuery);
  preference.addEventListener('change', change);
  return () => preference.removeEventListener('change', change);
}

// A retained MediaQueryList in WebKit can still report the previous value
// until the next rendering step. A click or a response can arrive first.
export const prefersReducedMotion = () =>
  typeof window === 'undefined' || window.matchMedia(reducedMotionQuery).matches;

export function useReducedMotion() {
  return useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => true);
}

// A filter or sort can keep every DOM node. Acknowledge the committed
// change without remounting focused controls, cached rows or canvases.
export function useContentChange(target: RefObject<HTMLElement | null>, value: unknown) {
  const previous = useRef(value);
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    const changed = !Object.is(previous.current, value);
    previous.current = value;
    const element = target.current;
    if (!changed || reduced || document.hidden || !element || document.querySelector('dialog:modal')) return;
    const animation = element.animate(
      { opacity: [0.86, 1], translate: ['0 3px', '0 0'] },
      {
        id: 'content-change',
        duration: 170,
        easing: 'ease-out',
      },
    );
    return () => animation.cancel();
  }, [target, value, reduced]);
}

/** Sample the slow effects spring over a fixed interval for progress indicators. */
export function effectsProgress(progress: number, durationMs: number) {
  if (progress >= 1 || durationMs <= 0) return 1;
  const endpoint = (Math.sqrt(EFFECTS_STIFFNESS) * durationMs) / 1000;
  const t = Math.max(0, progress) * endpoint;
  return (1 - (1 + t) * Math.exp(-t)) / (1 - (1 + endpoint) * Math.exp(-endpoint));
}
