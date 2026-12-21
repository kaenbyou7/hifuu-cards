import { createHash } from 'node:crypto';
import { mediaFormat, mediaPreviewBound } from '@hifuu/shared';
import type { MediaEntry } from './media-files.js';

const CACHE_BYTES = 16 * 1024 * 1024;
const CACHE_ENTRIES = 2048;

type Preview = { data: Uint8Array<ArrayBuffer>; etag: string; mime: string };

async function downsample(source: Buffer, limitInputPixels: number, bound: number): Promise<Preview> {
  const { default: sharp } = await import('sharp');
  // The original has already been decoded during publication and matched
  // against the manifest again. One still frame suffices for a printed tile.
  const bytes = await sharp(source, { limitInputPixels })
    .autoOrient()
    .resize({ width: bound, height: bound, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80, effort: 2 })
    .toBuffer();
  const digest = createHash('sha256').update(bytes).digest('hex');
  return { data: Uint8Array.from(bytes), etag: `"${digest}"`, mime: 'image/webp' };
}

// Derive the print hint and rendition decision from the verified dimensions.
// A highly compressed file can still decode to millions of pixels.
export function previewBound(entry: MediaEntry) {
  if (mediaFormat(entry.name) === 'svg') return undefined;
  const limit = mediaPreviewBound(entry.width, entry.height);
  return entry.frames > 1 || Math.max(entry.width, entry.height) > limit ? limit : undefined;
}

// Bound both bytes and entry count. Share in-flight work by verified
// content hash. Each publication owns a distinct cache.
export function createPreviewCache(limitInputPixels: number) {
  const cache = new Map<string, Preview>();
  const pending = new Map<string, Promise<Preview>>();
  let bytes = 0;
  function keep(key: string, preview: Preview) {
    cache.set(key, preview);
    bytes += preview.data.length;
    for (const [hash, entry] of cache) {
      if (bytes <= CACHE_BYTES && cache.size <= CACHE_ENTRIES) break;
      bytes -= entry.data.length;
      cache.delete(hash);
    }
    return preview;
  }
  return (hash: string, source: Buffer, bound: number) => {
    const cached = cache.get(hash);
    if (cached !== undefined) {
      cache.delete(hash);
      cache.set(hash, cached);
      return cached;
    }
    const active = pending.get(hash);
    if (active) return active;
    const task = downsample(source, limitInputPixels, bound)
      .then((result) => keep(hash, result))
      .finally(() => pending.delete(hash));
    pending.set(hash, task);
    return task;
  };
}
