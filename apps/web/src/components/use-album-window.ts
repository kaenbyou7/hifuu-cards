import type { CollectionEntry } from '../lib/collection-view.js';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

// All column counts divide the chunk size, so rows never straddle two grids.
export const CHUNK_SIZE = 12;
export const ALBUM_GAP = 12;
export const SUMMARY_MIN_REM = 6.5;
const OVERSCAN = 320;

type Chunk = CollectionEntry[];
type Frame = ReturnType<typeof initialFrame> & { bottomAt?: number };

function rootFontSize() {
  return Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
}

function initialFrame(chunks: Chunk[], width: number, height: number, rem = rootFontSize()) {
  // Estimate a short summary. Wrapped text is measured once mounted.
  const cols = Math.max(1, Math.min(3, Math.floor((width + ALBUM_GAP) / (18 * rem + ALBUM_GAP))));
  const row = SUMMARY_MIN_REM * rem + ALBUM_GAP;
  const offsets = [0];
  let top = 0;
  for (const chunk of chunks) {
    top += Math.ceil(chunk.length / cols) * row;
    offsets.push(top);
  }
  return { chunks, width, rem, cols, offsets, ...visibleRange(offsets, 0, height) };
}

// Only a newly measured height changes the prefix sums. Scrolling within a
// window does two binary searches and no work proportional to album size.
function measure(frame: Frame, nodes: Map<number, HTMLDivElement>) {
  const { offsets } = frame;
  let changes: Map<number, number> | undefined;
  for (const [i, node] of nodes) {
    const height = node.getBoundingClientRect().height;
    const before = offsets[i];
    const after = offsets[i + 1];
    if (height === 0 || before === undefined || after === undefined) continue;
    const delta = height + ALBUM_GAP - (after - before);
    if (Math.abs(delta) > 0.01) {
      changes ??= new Map();
      changes.set(i, delta);
    }
  }
  if (!changes) return offsets;
  let shift = 0;
  const result = [0];
  for (let i = 1; i < offsets.length; i++) {
    shift += changes.get(i - 1) ?? 0;
    result.push((offsets[i] ?? 0) + shift);
  }
  return result;
}

function chunkAt(offsets: number[], y: number) {
  let first = 0;
  let last = offsets.length - 2;
  while (first < last) {
    const mid = Math.ceil((first + last) / 2);
    if ((offsets[mid] ?? 0) > y) last = mid - 1;
    else first = mid;
  }
  return first;
}

function visibleRange(offsets: number[], top: number, height: number) {
  return {
    start: chunkAt(offsets, top - OVERSCAN),
    end: chunkAt(offsets, top + height + OVERSCAN),
  };
}

type Anchor = {
  chunk: number;
  index: number;
  serial: number;
  ratio: number;
  scrollTop: number;
  width: number;
};

function readAnchor(
  frame: Frame,
  nodes: Map<number, HTMLDivElement>,
  center: number,
  scrollTop: number,
  saved?: Anchor,
): Anchor | undefined {
  for (const [chunk, node] of nodes) {
    const bounds = node.getBoundingClientRect();
    if (center < bounds.top || center >= bounds.bottom + ALBUM_GAP) continue;
    for (let row = 0; row < node.childElementCount; row += frame.cols) {
      // Keep the same column through repeated column changes.
      const index = saved?.chunk === chunk && saved.index >= row && saved.index < row + frame.cols ? saved.index : row;
      const item = frame.chunks[chunk]?.[index]?.item;
      const rect = node.children[index]?.getBoundingClientRect();
      if (!item || !rect?.height || rect.bottom + ALBUM_GAP < center) continue;
      return {
        chunk,
        index,
        serial: item.card.serial,
        ratio: (center - rect.top) / rect.height,
        scrollTop,
        width: frame.width,
      };
    }
  }
  return undefined;
}

export function useAlbumWindow(entries: readonly CollectionEntry[]) {
  const chunks = useMemo(() => {
    const out: Chunk[] = [];
    for (let i = 0; i < entries.length; i += CHUNK_SIZE) out.push(entries.slice(i, i + CHUNK_SIZE));
    return out;
  }, [entries]);
  const containerRef = useRef<HTMLElement>(null);
  const chunkNodesRef = useRef(new Map<number, HTMLDivElement>());
  const anchor = useRef<Anchor | undefined>(undefined);
  const [frame, setFrame] = useState<Frame>(() => initialFrame(chunks, window.innerWidth, window.innerHeight));

  useLayoutEffect(() => {
    const container = containerRef.current;
    const scroller = document.getElementById('app-scroll-region');
    if (!container || !scroller || !chunks.length) return;
    const nodes = chunkNodesRef.current;

    const sync = (scroll: boolean) => {
      const width = container.clientWidth;
      if (!width) return;
      const height = scroller.clientHeight;
      const top = scroller.getBoundingClientRect().top;
      const center = top + height / 2;
      const previous = anchor.current;
      const relative = () => top - container.getBoundingClientRect().top;
      const rem = scroll ? frame.rem : rootFontSize();
      if (width !== frame.width || rem !== frame.rem || frame.chunks !== chunks) {
        const resized = initialFrame(chunks, width, height, rem);
        // Keep the same card mounted across rotation, including when the
        // Activity was hidden during resize. Pixel offsets alone lose the row.
        if (previous && chunks[previous.chunk]?.[previous.index]?.item.card.serial === previous.serial) {
          setFrame({
            ...resized,
            start: Math.max(0, previous.chunk - 1),
            end: Math.min(chunks.length - 1, previous.chunk + 1),
          });
        } else {
          anchor.current = undefined;
          setFrame({ ...resized, ...visibleRange(resized.offsets, relative(), height) });
        }
        return;
      }
      const offsets = scroll ? frame.offsets : measure(frame, nodes);
      const y = relative();
      anchor.current = y > 0 ? readAnchor(frame, nodes, center, scroller.scrollTop, previous) : undefined;
      const { start, end } = visibleRange(offsets, y, height);
      if (offsets === frame.offsets && start === frame.start && end === frame.end) return;
      // A jump to the last chunk can have no mounted anchor yet. Capture
      // the bottom edge before wrapped captions extend the scroll region.
      const bottomAt =
        end === chunks.length - 1 && y > 0 && scroller.scrollHeight - height - scroller.scrollTop <= 1
          ? scroller.scrollTop
          : undefined;
      const change = () => setFrame({ ...frame, offsets, start, end, bottomAt });
      // A scrollbar jump can skip the entire overscan area in one event.
      if (scroll && (start > frame.end || end < frame.start)) flushSync(change);
      else change();
    };

    const saved = anchor.current;
    const current = frame.chunks === chunks && frame.width === container.clientWidth;
    if (current && frame.bottomAt !== undefined && Math.abs(frame.bottomAt - scroller.scrollTop) < 1) {
      scroller.scrollTop = scroller.scrollHeight;
    } else if (
      current &&
      saved &&
      (saved.width !== frame.width || Math.abs(saved.scrollTop - scroller.scrollTop) < 1)
    ) {
      const node = nodes.get(saved.chunk)?.children[saved.index];
      if (node && chunks[saved.chunk]?.[saved.index]?.item.card.serial === saved.serial) {
        const rect = node.getBoundingClientRect();
        const center = scroller.getBoundingClientRect().top + scroller.clientHeight / 2;
        const delta = rect.top + rect.height * saved.ratio - center;
        if (Math.abs(delta) > 1) scroller.scrollTop += delta;
      }
    }
    sync(false);
    const onScroll = () => sync(true);
    scroller.addEventListener('scroll', onScroll, { passive: true });
    const observer = new ResizeObserver(() => sync(false));
    observer.observe(scroller);
    observer.observe(container);
    for (const node of nodes.values()) observer.observe(node);
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }, [chunks, frame]);

  return {
    chunks,
    containerRef,
    chunkNodesRef,
    cols: frame.cols,
    activeStart: frame.start,
    activeEnd: frame.end,
    offsets: frame.offsets,
  };
}
