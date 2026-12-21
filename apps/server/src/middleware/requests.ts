import { setImmediate } from 'node:timers/promises';
import type { Context, MiddlewareHandler } from 'hono';
import { MEDIA_PREVIEW } from '@hifuu/shared';
import { apiFailure } from '../errors.js';

export function wantsPreview(c: Context) {
  return c.req.query(MEDIA_PREVIEW.parameter) === MEDIA_PREVIEW.value;
}

export function createRequestLifecycle({ maxApi, maxWaiting }: { maxApi: number; maxWaiting: number }) {
  let stopping = false;
  let active = 0;
  let api = 0;
  let queued = 0;
  let overloaded = 0;
  let throttled = 0;
  const drained = Promise.withResolvers<void>();
  let nextTurn = Promise.resolve();

  // A socket can close before a queued handler, a body read or a PIN
  // check finishes. Keep storage available until the handlers settle.
  const track: MiddlewareHandler = async (c, next) => {
    if (stopping) return apiFailure(c, 'SERVICE_UNAVAILABLE');
    const path = c.req.path;
    const probe =
      (c.req.method === 'GET' || c.req.method === 'HEAD') && (path === '/api/health' || path === '/api/ready');
    const bounded = !probe && (path === '/api' || path.startsWith('/api/'));
    if (bounded && api >= maxApi) {
      overloaded++;
      return apiFailure(c, 'SERVICE_UNAVAILABLE');
    }
    if (bounded) api++;
    active++;
    try {
      return await next();
    } finally {
      active--;
      if (bounded) api--;
      if (c.res.status === 429) throttled++;
      if (c.res.status === 503) overloaded++;
      if (stopping && !active) drained.resolve();
    }
  };

  // Queue before authenticating. A waiting request must not retain
  // an earlier authorization decision across a sign-out. Limit each kind
  // independently so decoding previews cannot delay original image reads.
  function limit(capacity: number): MiddlewareHandler {
    const waiting = new Set<(granted: boolean) => void>();
    const cancelAll = () => {
      for (const wake of waiting) wake(false);
    };
    cancelQueues.push(cancelAll);
    return async (c, next) => {
      const { signal } = c.req.raw;
      if (stopping || signal.aborted) return apiFailure(c, 'SERVICE_UNAVAILABLE');
      if (capacity) capacity--;
      else {
        if (waiting.size >= maxWaiting) return apiFailure(c, 'SERVICE_UNAVAILABLE');
        const granted = await new Promise<boolean>((resolve) => {
          const cancel = () => wake(false);
          function wake(ok: boolean) {
            signal.removeEventListener('abort', cancel);
            waiting.delete(wake);
            queued--;
            resolve(ok);
          }
          queued++;
          waiting.add(wake);
          signal.addEventListener('abort', cancel, { once: true });
        });
        if (!granted) return apiFailure(c, 'SERVICE_UNAVAILABLE');
      }
      try {
        if (stopping || c.req.raw.signal.aborted) return apiFailure(c, 'SERVICE_UNAVAILABLE');
        return await next();
      } finally {
        const wake = waiting.values().next().value;
        if (wake) wake(true);
        else capacity++;
      }
    };
  }
  const cancelQueues: (() => void)[] = [];
  const originals = limit(4);
  const previews = limit(2);
  const media: MiddlewareHandler = (c, next) => (wantsPreview(c) ? previews(c, next) : originals(c, next));

  // Space synchronous SQLite operations across event-loop turns. Only
  // admission waits here, never a request body, a transaction or a stream.
  const admit: MiddlewareHandler = async (c, next) => {
    nextTurn = nextTurn.then(() => setImmediate());
    await nextTurn;
    if (stopping || c.req.raw.signal.aborted) return apiFailure(c, 'SERVICE_UNAVAILABLE');
    return next();
  };

  function stop() {
    stopping = true;
    for (const cancel of cancelQueues) cancel();
    if (!active) drained.resolve();
    return drained.promise;
  }

  const stats = () => ({ active, api, mediaWaiting: queued, throttled, overloaded });
  return { track, media, admit, stop, stats };
}
