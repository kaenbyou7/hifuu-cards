// Leave room on a slow connection for the selected card and its archive.
// Started previews keep their progress. Only new background work waits
// while a print is loading. A selected preview can leave the queue at once.
const BACKGROUND_LIMIT = 2;
const waiting = new Set<() => void>();
let printing = 0;
let background = 0;

function drain() {
  for (const start of waiting) {
    if (printing || background >= BACKGROUND_LIMIT) break;
    start();
  }
}

type Priority = 'tile' | 'print';
type Photo = HTMLImageElement | undefined;
export type Transfer = { source: Promise<Photo>; promote?: () => void };

export function requestImage(url: string, signal: AbortSignal, priority: Priority) {
  const { promise: source, resolve } = Promise.withResolvers<Photo>();
  const transfer: Transfer = { source };
  const image = new Image();
  image.decoding = 'async';
  let state: 'queued' | Priority | 'done' = 'queued';

  function finish(photo?: HTMLImageElement) {
    if (state === 'done') return;
    if (state === 'queued') waiting.delete(start);
    else if (state === 'tile') background--;
    else printing--;
    state = 'done';
    delete transfer.promote;
    signal.removeEventListener('abort', cancel);
    if (!photo) image.removeAttribute('src');
    resolve(photo);
    // Let the rest of this unmount cancel its requests before refilling.
    if (waiting.size) queueMicrotask(drain);
  }
  // Removing src can stop the network request without settling decode().
  // Release the slot immediately, even if the browser never calls us back.
  function cancel() {
    finish();
  }
  function start(mode: Priority = 'tile') {
    waiting.delete(start);
    state = mode;
    if (state === 'tile') background++;
    else printing++;
    image.fetchPriority = state === 'tile' ? 'low' : 'high';
    image.src = url;
    void image.decode().then(() => finish(image), cancel);
  }
  if (signal.aborted) {
    cancel();
    return transfer;
  }
  signal.addEventListener('abort', cancel, { once: true });
  if (priority === 'print') start('print');
  else {
    transfer.promote = () => {
      if (state === 'queued') start('print');
      else if (state === 'tile') image.fetchPriority = 'high';
    };
    waiting.add(start);
    drain();
  }
  return transfer;
}
