import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { NETWORK_IDLE_MS } from '../../../web/src/lib/json-transport.js';
import type { serveScaleFixture } from './scale-fixture.js';
export type Player = Awaited<ReturnType<typeof serveScaleFixture>>['players'][number];
export const times = (samples: number[]) => {
  const sorted = samples.toSorted((a, b) => a - b);
  const pct = (p: number) => Math.round(sorted[Math.ceil(sorted.length * p) - 1] ?? 0);
  return { requests: sorted.length, p50: pct(0.5), p95: pct(0.95), max: pct(1) };
};
export function headerTimings(samples: number[]) {
  return {
    headersMs: times(samples),
    beyondBrowserTimeout: samples.filter((ms) => ms >= NETWORK_IDLE_MS).length,
  };
}

type Activity = (p: Player, i: number) => Promise<void>;
type Stagger = (index: number) => number;
type HeaderSamples = Map<string, number[]>;

function summarizeHeaders(samples?: HeaderSamples) {
  if (!samples?.size) return {};
  const combined = headerTimings([...samples.values()].flat());
  if (samples.size === 1) return combined;
  return {
    ...combined,
    byRoute: Object.fromEntries(Array.from(samples, ([name, values]) => [name, headerTimings(values)])),
  };
}

export async function wave(label: string, jobs: Player[], task: Activity, headers?: HeaderSamples, stagger?: Stagger) {
  const start = performance.now();
  const duration = await Promise.all(
    jobs.map(async (p, i) => {
      if (stagger) await wait(stagger(i));
      const sent = performance.now();
      await task(p, i);
      return performance.now() - sent;
    }),
  );
  const elapsedMs = Math.round(performance.now() - start);
  console.log(
    JSON.stringify({
      label,
      ...times(duration),
      elapsedMs,
      ...summarizeHeaders(headers),
    }),
  );
}

export function scaleClient(origin: string) {
  const base = `${origin}/api/`;
  // A single player action can include multiple parallel or sequential HTTP
  // calls. Only an individual request can hit the browser's idle deadline.
  let measuring: HeaderSamples | undefined;
  async function measuredWave(label: string, jobs: Player[], task: Activity, stagger?: Stagger) {
    assert(!measuring, 'Finish the previous wave before starting another on this client');
    measuring = new Map();
    try {
      await wave(label, jobs, task, measuring, stagger);
    } finally {
      measuring = undefined;
    }
  }
  async function send(
    p: Player,
    route: string,
    body?: object,
    expected: number | number[] = 200,
    headers: Record<string, string> = {},
  ) {
    const start = performance.now();
    const response = await fetch(base + route, {
      headers: {
        // Use the same accepted formats for loopback and HTTPS.
        'accept-encoding': 'br, gzip, deflate',
        ...headers,
        cookie: p.cookie,
        'X-Expected-User': encodeURIComponent(p.uin),
        'content-type': 'application/json',
      },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(90000),
    });
    if (measuring) {
      const elapsed = performance.now() - start;
      // Keep cursors and other query values out of the report.
      const path = new URL(response.url).pathname;
      const samples = measuring.get(path) ?? [];
      samples.push(elapsed);
      measuring.set(path, samples);
    }
    const bytes = await response.bytes();
    assert(
      Array.isArray(expected) ? expected.includes(response.status) : response.status === expected,
      `${route}: ${response.status}`,
    );
    return bytes;
  }
  const read = (route: string, body?: object) => async (p: Player) => {
    const bytes = await send(p, route, body);
    assert(bytes.length > 0);
  };
  return { base, send, read, wave: measuredWave };
}
export type ScaleClient = ReturnType<typeof scaleClient>;
