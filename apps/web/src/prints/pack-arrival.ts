import { useCallback, useLayoutEffect, useRef } from 'react';
import { useReducedMotion } from '../theme/motion.js';

// Keep feedback on the actual thumbnail. A scrolled-out pack gets one
// turn when it comes into view, without moving the tray or the page.
export function usePackArrival() {
  const observe = useRef<((sample: HTMLElement) => void) | null>(null);
  const reduced = useReducedMotion();
  useLayoutEffect(() => {
    if (reduced) return;
    const pending = new Set<Element>();
    function clear(sample: Element) {
      visible.unobserve(sample);
      sample.removeAttribute('data-pack-arrival');
      sample.removeEventListener('animationend', finish);
      sample.removeEventListener('animationcancel', finish);
      pending.delete(sample);
    }
    function finish(event: Event) {
      if (event.target === event.currentTarget) clear(event.currentTarget as Element);
    }
    const visible = new IntersectionObserver(
      (entries) => {
        for (const { target, intersectionRatio } of entries) {
          if (!pending.has(target)) continue;
          if (!target.isConnected || document.hidden) {
            clear(target);
            continue;
          }
          if (intersectionRatio < 0.5) continue;
          visible.unobserve(target);
          target.addEventListener('animationend', finish);
          target.addEventListener('animationcancel', finish);
          target.setAttribute('data-pack-arrival', '');
        }
      },
      { threshold: 0.5 },
    );
    observe.current = (sample) => {
      for (const target of pending) {
        if (!target.isConnected) clear(target);
      }
      if (pending.has(sample)) return;
      pending.add(sample);
      visible.observe(sample);
    };
    return () => {
      visible.disconnect();
      for (const sample of pending) clear(sample);
      observe.current = null;
    };
  }, [reduced]);

  return useCallback((container: HTMLElement | null, ids: readonly string[]) => {
    if (!container || !observe.current || !ids.length || document.hidden) return;
    for (const sample of container.querySelectorAll<HTMLElement>('[data-pack-sample]')) {
      const id = sample.dataset.packSample;
      if (id && ids.includes(id)) observe.current(sample);
    }
  }, []);
}
