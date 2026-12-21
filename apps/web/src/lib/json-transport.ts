import { JSON_BYTES_HEADER } from '@hifuu/shared';

// A large album can legitimately take longer than the deadline for an
// unresponsive server. Count inactivity before headers and between chunks.
export const NETWORK_IDLE_MS = 12_000;

export type DownloadProgress = { received: number; total?: number };
export type OnChunk = (progress: DownloadProgress) => void;
export type JsonRequestInit = RequestInit & { onChunk?: OnChunk };

export async function fetchJson(path: string, { onChunk, ...init }: JsonRequestInit) {
  const idle = new AbortController();
  const signal = init.signal ? AbortSignal.any([init.signal, idle.signal]) : idle.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const restart = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(new DOMException('', 'TimeoutError')), NETWORK_IDLE_MS);
  };
  restart();
  try {
    const response = await fetch(path, { ...init, signal });
    if (!response.body) return { response, payload: null };
    restart();
    let received = 0;
    const total = onChunk && Number(response.headers.get(JSON_BYTES_HEADER));
    // Observe progress without buffering a second copy of the text in JS.
    const meter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, out) {
        if (!chunk.byteLength) return;
        restart();
        if (onChunk && response.ok) {
          received += chunk.byteLength;
          onChunk({
            received,
            total: total && Number.isSafeInteger(total) && total >= received ? total : undefined,
          });
        }
        out.enqueue(chunk);
      },
    });
    const decode: Promise<unknown> = new Response(meter.readable).json().catch((error: unknown) => {
      // WebKit reports malformed JSON (including an empty gateway reply)
      // as a DOMException. Preserve the HTTP status for the write retry policy.
      if (error instanceof SyntaxError || (error instanceof DOMException && error.name === 'SyntaxError')) return null;
      throw error;
    });
    const transfer = response.body
      .pipeTo(meter.writable, { signal, preventAbort: true })
      .catch(async (error: unknown) => {
        // The transfer owns network errors. End the decoder normally so it
        // doesn't report a second failure for a cancelled or broken stream.
        // A progress handler failure can already have closed the meter.
        await meter.writable.close().catch(() => undefined);
        throw error;
      });
    const [, payload] = await Promise.all([transfer, decode]);
    signal.throwIfAborted();
    return { response, payload };
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
