import {
  type Folder,
  type MediaEntry,
  InvalidMedia,
  load,
  MAX_EDGE,
  MAX_FRAMES,
  MAX_PIXELS,
  readManifest,
  requireSameFile,
  sameFile,
} from './media-files.js';
import { mediaFormat, MediaFilenameSchema, type CollectionCardSummary, type SeedBundle } from '@hifuu/shared';
import { db, sqlite } from './client.js';
import { createPreviewCache, previewBound } from './preview.js';
import { catalog } from './schema.js';

function collectReferences(seed: SeedBundle) {
  const refs = new Map<string, { folder: Folder; name: string; location: string }>();
  const add = (folder: Folder, name: string | null | undefined, location: string) => {
    if (name == null) return;
    if (!MediaFilenameSchema.safeParse(name).success) throw new Error(`${location} 图片文件名无效`);
    refs.set(`${folder}/${name}`, { folder, name, location });
  };
  function collect(value: unknown, location: string) {
    if (!value || typeof value !== 'object') return;
    for (const [key, field] of Object.entries(value)) {
      const path = `${location}.${key}`;
      if (key === 'avatarPath' && typeof field === 'string') add('avatars', field, path);
      else collect(field, path);
    }
  }
  // Only removed templates still need their old references. A single JSON
  // parameter avoids SQLite's bind limit. Stream archived text one row at a time.
  const retiredMembers = sqlite.prepare<[string], { uin: string; avatar: string | null }>(`
    SELECT uin, avatar_path AS avatar FROM members
    WHERE avatar_path IS NOT NULL AND uin NOT IN (SELECT value FROM json_each(?)) ORDER BY uin`);
  for (const row of retiredMembers.iterate(JSON.stringify(seed.members.map(({ uin }) => uin)))) {
    add('avatars', row.avatar, `members[${row.uin}].avatarPath`);
  }
  const retiredCards = sqlite.prepare<[string], { id: string; media: string | null; archive: string }>(`
    SELECT id, media_path AS media, archive_json AS archive FROM card_templates
    WHERE id NOT IN (SELECT value FROM json_each(?)) ORDER BY id`);
  for (const row of retiredCards.iterate(JSON.stringify(seed.cards.map(({ id }) => id)))) {
    add('memes', row.media, `cards[${row.id}].mediaPath`);
    collect(JSON.parse(row.archive), `cards[${row.id}].archive`);
  }
  seed.members.forEach((member, i) => {
    add('avatars', member.avatarPath, `members[${i}].avatarPath`);
  });
  seed.cards.forEach((card, i) => {
    add('memes', card.mediaPath, `cards[${i}].mediaPath`);
    collect(card.archive, `cards[${i}].archive`);
  });
  return refs;
}

function mediaProblem(cause: unknown) {
  if (cause instanceof InvalidMedia) return cause.message;
  // Keep raw decoder output and absolute host paths out of import logs.
  const code = cause instanceof Error && 'code' in cause ? cause.code : undefined;
  if (code === 'ENOENT') return '文件不存在';
  if (code === 'EACCES' || code === 'EPERM') return '没有读取权限';
  if (code === 'ELOOP') return '不支持符号链接';
  return '无法读取或解码图片';
}

/* oxlint-disable no-await-in-loop -- Prevent unbounded image buffers when a whole gallery arrives. */
// Decode sequentially outside the SQLite writer transaction to bound peak memory.
export async function checkMedia(seed: SeedBundle) {
  const { default: sharp } = await import('sharp');
  const manifest: MediaEntry[] = [];
  const stamps: { folder: Folder; name: string; verified: string }[] = [];
  for (const { folder, name, location } of collectReferences(seed).values()) {
    try {
      const { content, sha256, verified } = await load(folder, name);
      const image = sharp(content, { animated: true, failOn: 'warning', limitInputPixels: MAX_PIXELS });
      const info = await image.metadata();
      if (info.format !== mediaFormat(name)) throw new InvalidMedia('格式与扩展名不符');
      const frameHeight = info.pageHeight ?? info.height;
      const frames = info.pages ?? 1;
      if (
        info.width > MAX_EDGE ||
        frameHeight > MAX_EDGE ||
        frames > MAX_FRAMES ||
        info.width * frameHeight * frames > MAX_PIXELS
      )
        throw new InvalidMedia(`图片每边最多 ${MAX_EDGE} 像素，最多 ${MAX_FRAMES} 帧，合计最多 ${MAX_PIXELS} 像素`);
      await image.resize(1, 1).raw().toBuffer();
      manifest.push({ folder, name, bytes: content.length, width: info.width, height: frameHeight, frames, sha256 });
      stamps.push({ folder, name, verified });
    } catch (cause) {
      throw new Error(`${location} 无法验证图片 ${folder}/${name}（${mediaProblem(cause)}）`, { cause });
    }
  }
  return {
    manifest,
    checkUnchanged() {
      for (const { folder, name, verified } of stamps) requireSameFile(folder, name, verified);
    },
  };
}

// Read once per batch inside the transaction that selected the cards.
// New bytes at an old path must change the URL even if all text is equal.
export const MEDIA_VERSION = 'v';
// On slow links an extra transfer helps a large illustration, but just
// competes with small originals that are already one short request away.
const PROGRESSIVE_BYTES = 64 * 1024;
type Resource = {
  original?: { verified: string; etag: string };
  thumbnail?: { verified: string; etag: string };
  entry: MediaEntry;
  version: string;
  url: string;
  bound: number | undefined;
  printPreview: CollectionCardSummary['printPreview'];
};
export type MediaLookup = (folder: Folder, name?: string | null) => Pick<Resource, 'url' | 'printPreview'> | undefined;

function publication(fingerprint: string, json: string) {
  const entries = new Map<string, Resource>();
  for (const entry of readManifest(json)) {
    // URL identity only. File integrity and HTTP validators use the full digest.
    const version = Buffer.from(entry.sha256.slice(0, 32), 'hex').toString('base64url');
    const bound = previewBound(entry);
    entries.set(`${entry.folder}/${entry.name}`, {
      entry,
      version,
      bound,
      printPreview: !bound ? undefined : entry.bytes >= PROGRESSIVE_BYTES ? 'progressive' : 'tile',
      url: `/${entry.folder}/${encodeURIComponent(entry.name)}?${MEDIA_VERSION}=${version}`,
    });
  }
  const lookup: MediaLookup = (folder, name) => {
    if (!name) return undefined;
    const resource = entries.get(`${folder}/${name}`);
    if (!resource) throw new InvalidMedia('素材不在已发布清单中');
    return resource;
  };
  return { fingerprint, entries, lookup, preview: createPreviewCache(MAX_PIXELS) };
}

let published: ReturnType<typeof publication> | undefined;
function currentPublication() {
  const stamp = db.select({ fingerprint: catalog.fingerprint }).from(catalog).get()?.fingerprint;
  if (!stamp) return undefined;
  if (stamp !== published?.fingerprint) {
    const json = db.select({ media: catalog.mediaJson }).from(catalog).get()?.media;
    if (!json) throw new InvalidMedia('缺少素材清单');
    published = publication(stamp, json);
  }
  return published;
}

export function publishedMedia() {
  const media = currentPublication();
  if (!media) throw new InvalidMedia('缺少已发布卡池');
  return media.lookup;
}

// A complete snapshot is the allow-list, including media needed by retired
// editions. Serving from a directory alone would also expose staged files.
export async function readPublishedMedia(
  folder: Folder,
  name: string,
  small: boolean,
  version?: string,
  validator?: string,
) {
  const media = db.transaction(currentPublication);
  const resource = media?.entries.get(`${folder}/${name}`);
  const format = mediaFormat(name);
  if (!media || !resource || !format || (version !== undefined && resource.version !== version)) return null;
  const { entry } = resource;
  try {
    const bound = small ? resource.bound : undefined;
    const variant = bound ? 'thumbnail' : 'original';
    const previous = resource[variant];
    // Validators belong to each rendition, even after its bytes leave the LRU.
    // Only confirm an unchanged source. Always hash it before sending bytes.
    if (previous && validator === previous.etag && (await sameFile(folder, name, previous.verified)))
      return { etag: previous.etag, data: null };
    const { content, sha256, verified } = await load(folder, name);
    if (content.length !== entry.bytes || sha256 !== entry.sha256) return null;
    // SVG remains a valid offline input, but never send an active document.
    const renderBound = format === 'svg' ? Math.max(entry.width, entry.height) : bound;
    const result = renderBound
      ? await media.preview(sha256, content, renderBound)
      : { data: content, etag: `"${sha256}"`, mime: `image/${format}` };
    resource[variant] = { verified, etag: result.etag };
    return result;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (error instanceof InvalidMedia || code === 'ENOENT' || code === 'ELOOP') return null;
    throw error;
  }
}
