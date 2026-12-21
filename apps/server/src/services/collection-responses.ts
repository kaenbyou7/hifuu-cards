import { JSON_BYTES_HEADER, type ApiResponses } from '@hifuu/shared';
import type { Context, Handler } from 'hono';
import { db } from '../db/client.js';
import { publishedCardIndex } from './catalog-service.js';

type Index = ApiResponses['collectionIndex'];
const prepared = new WeakMap<Index, ReturnType<typeof json>>();

function json(data: Index | ApiResponses['collection' | 'giftEligibleCards']) {
  return Buffer.from(JSON.stringify({ ok: true, data }));
}

// The common HTTP middleware handles compression. The progress indicator
// needs the original UTF-8 byte length, even when Content-Length is removed.
function send(c: Context, body: ReturnType<typeof json>) {
  c.header('Content-Type', 'application/json');
  c.header('Content-Length', String(body.byteLength));
  c.header(JSON_BYTES_HEADER, String(body.byteLength));
  return c.body(body);
}

// Only the redacted catalog is shared. A private response is always
// serialized from the current reader's snapshot.
export function prepareCollectionIndex() {
  const data = db.transaction(publishedCardIndex).data;
  const payload = prepared.get(data) ?? json(data);
  prepared.set(data, payload);
  return { data, payload };
}

export const sendCollectionIndex: Handler = (c) => {
  const { data, payload } = prepareCollectionIndex();
  const tag = `W/"${data.indexRevision}"`;
  c.header('Cache-Control', 'private, no-cache');
  c.header('ETag', tag);
  c.header('Vary', 'Accept-Encoding');
  if (c.req.header('If-None-Match') === tag) return c.body(null, 304);
  return send(c, payload);
};

export function sendInventory(c: Context, data: ApiResponses['collection' | 'giftEligibleCards']) {
  c.header('Vary', 'Accept-Encoding');
  return send(c, json(data));
}
