import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useReducedMotion } from '../theme/motion.js';

// Observe the natural inner block, animate only the outer one. This works
// for asynchronous content and doesn't require interpolating to "auto".
// Keep this away from virtual lists, continuously resizing and sticky views.
export function SizeTransition({
  children,
  slot,
  className,
}: {
  children: ReactNode;
  slot?: string;
  className?: string;
}) {
  const inner = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const content = inner.current;
    const frame = content?.parentElement;
    if (reduced || !content || !frame) return;
    let last: ResizeObserverSize | undefined;
    let current: Animation | undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const next = entry.borderBoxSize[0];
      if (!next) return;
      const before = last;
      last = next;
      if (!before || !next.inlineSize || Math.abs(before.inlineSize - next.inlineSize) > 1 || document.hidden) {
        current?.cancel();
        return;
      }
      if (Math.abs(before.blockSize - next.blockSize) < 1) return;
      // A quick reversal starts at the visible height, even inside a
      // dialog whose entrance transform is still running.
      const from = current?.playState === 'running' ? parseFloat(getComputedStyle(frame).height) : before.blockSize;
      current?.cancel();
      current = frame.animate(
        { height: [`${from}px`, `${next.blockSize}px`], overflow: ['clip', 'clip'] },
        { id: 'content-height', duration: 205, easing: 'cubic-bezier(.2,0,0,1)' },
      );
    });
    observer.observe(content, { box: 'border-box' });
    return () => {
      observer.disconnect();
      current?.cancel();
    };
  }, [reduced]);

  return (
    <div slot={slot} className="min-w-0">
      <div className={className} ref={inner}>
        {children}
      </div>
    </div>
  );
}
