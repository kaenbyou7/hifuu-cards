import { mediaPreviewUrl } from '@hifuu/shared';
import { onlineManager } from '@tanstack/react-query';
import { imageFailed, imageSource } from '../lib/image-retry.js';
import { requestImage, type Transfer } from './photo-source.js';
import type { CardPrint } from './spec.js';

type Card = CardPrint['card'];
// A study opened from a tile can continue to use its in-flight or decoded
// photograph while the original arrives. No sharing by URL across accounts.
export const thumbnails = new WeakMap<Card, HTMLElement>();
// Let the DOM slot own completed pixels across a hidden Activity. Never
// retain a decoded picture for the lifetime of the whole draw result.
type Preview = { card: Card; transfer: Transfer; ready?: HTMLImageElement };
const previews = new WeakMap<HTMLElement, Preview>();

// The browser can deliver the error after it announces reconnection.
// Listen from the start, then retry only if this attempt actually failed.
function nextConnection(signal: AbortSignal) {
  const { promise, resolve } = Promise.withResolvers<void>();
  const finish = () => {
    unsubscribe();
    signal.removeEventListener('abort', finish);
    resolve();
  };
  const unsubscribe = onlineManager.subscribe((online) => {
    if (online) finish();
  });
  signal.addEventListener('abort', finish, { once: true });
  return { ready: promise, finish };
}

async function request(url: string, card: Card, signal: AbortSignal, tile?: HTMLElement) {
  while (!signal.aborted) {
    const source = imageSource(url);
    const retry = nextConnection(signal);
    const transfer = requestImage(source, signal, tile ? 'tile' : 'print');
    const preview: Preview = { card, transfer };
    if (tile) previews.set(tile, preview);
    // oxlint-disable-next-line no-await-in-loop -- A single in-flight image for this view.
    const photo = await transfer.source;
    if (photo && !signal.aborted) {
      retry.finish();
      preview.ready = photo;
      return photo;
    }
    if (tile && previews.get(tile) === preview) previews.delete(tile);
    if (!signal.aborted) imageFailed(url, source);
    // oxlint-disable-next-line no-await-in-loop -- Never poll a broken image.
    await retry.ready;
  }
  return undefined;
}

type Paint = (image: HTMLImageElement) => void;

// The study and its loupe show the very same card object. Share the best
// pixels so far and the transfer, only while at least one view is mounted.
const studies = new WeakMap<Card, ReturnType<typeof study>>();

function study(card: Card, url: string, preview?: Preview) {
  const controller = new AbortController();
  const readers = new Set<Paint>();
  let latest: HTMLImageElement | undefined;
  const ready = printPhoto(card, url, preview, controller.signal, (image) => {
    latest = image;
    for (const paint of readers) paint(image);
  });
  return (signal: AbortSignal, paint: Paint) => {
    readers.add(paint);
    signal.addEventListener(
      'abort',
      () => {
        readers.delete(paint);
        if (!readers.size) {
          studies.delete(card);
          controller.abort();
        }
      },
      { once: true },
    );
    if (latest) paint(latest);
    return ready;
  };
}

export async function loadPhoto(card: Card, thumbnail: HTMLElement | undefined, signal: AbortSignal, paint: Paint) {
  const url = card.mediaUrl ?? card.avatarUrl;
  if (!url || !/^\/(?:avatars|memes)\//.test(url) || signal.aborted) return;
  const tile = thumbnail ?? thumbnails.get(card);
  const entry = tile && previews.get(tile);
  const preview = entry?.card === card ? entry : undefined;
  if (thumbnail) {
    const photo =
      preview?.ready ?? (await request(card.printPreview ? mediaPreviewUrl(url) : url, card, signal, thumbnail));
    if (photo && !signal.aborted) paint(photo);
    return;
  }
  let show = studies.get(card);
  if (!show) {
    show = study(card, url, preview);
    studies.set(card, show);
  }
  return show(signal, paint);
}

async function printPhoto(card: Card, url: string, preview: Preview | undefined, signal: AbortSignal, paint: Paint) {
  if (preview?.ready) {
    paint(preview.ready);
    if (!card.printPreview) return;
  }
  let interim = preview?.ready ? undefined : preview?.transfer;
  interim?.promote?.();
  if (interim && !card.printPreview) {
    // The thumbnail is already downloading the original. If the tile
    // disappears while we wait, take ownership of a fresh request.
    const shared = await interim.source;
    if (signal.aborted) return;
    if (shared) {
      paint(shared);
      return;
    }
    interim = undefined;
  }
  // A dealt card or an album entry has no gallery tile to
  // borrow. A small preview can be ready seconds before a large original.
  let stop: AbortController | undefined;
  if (!preview && card.printPreview === 'progressive') {
    stop = new AbortController();
    interim = requestImage(imageSource(mediaPreviewUrl(url)), AbortSignal.any([signal, stop.signal]), 'print');
  }
  let finished = false;
  void interim?.source.then((photo) => {
    if (photo && !finished && !signal.aborted) paint(photo);
    return undefined;
  });
  const full = await request(url, card, signal);
  finished = true;
  stop?.abort();
  if (full && !signal.aborted) paint(full);
}
