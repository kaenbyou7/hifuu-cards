import { createHash } from 'node:crypto';
import { constants, lstatSync, type BigIntStats } from 'node:fs';
import { lstat, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MediaFilenameSchema } from '@hifuu/shared';
import { z } from 'zod';
import { env } from '../env.js';

const MAX_BYTES = 16 * 1024 * 1024;
export const MAX_PIXELS = 32_000_000;
export const MAX_EDGE = 8192;
export const MAX_FRAMES = 512;

const MediaEntrySchema = z
  .strictObject({
    folder: z.enum(['avatars', 'memes']),
    name: MediaFilenameSchema,
    bytes: z.int().positive().max(MAX_BYTES),
    width: z.int().positive().max(MAX_EDGE),
    height: z.int().positive().max(MAX_EDGE),
    frames: z.int().positive().max(MAX_FRAMES),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .refine((entry) => entry.width * entry.height * entry.frames <= MAX_PIXELS);
const ManifestSchema = z.array(MediaEntrySchema);
export type MediaEntry = z.infer<typeof MediaEntrySchema>;
export type Folder = MediaEntry['folder'];

export function readManifest(json: string) {
  const parsed = ManifestSchema.safeParse(JSON.parse(json));
  if (!parsed.success) throw new InvalidMedia('无效的素材清单');
  return parsed.data;
}

export class InvalidMedia extends Error {}

function mediaPath(folder: Folder, name: string) {
  return join(folder === 'avatars' ? env.avatarsDir : env.memesDir, name);
}

function stamp(stat: BigIntStats) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');
}

export async function sameFile(folder: Folder, name: string, verified: string) {
  const current = await lstat(mediaPath(folder, name), { bigint: true });
  return current.isFile() && stamp(current) === verified;
}

// Recheck directory entries as the last step of the publication transaction.
export function requireSameFile(folder: Folder, name: string, verified: string) {
  const current = lstatSync(mediaPath(folder, name), { bigint: true });
  if (!current.isFile() || stamp(current) !== verified) throw new InvalidMedia(`发布期间素材已变化 ${folder}/${name}`);
}

export async function load(folder: Folder, name: string) {
  if ((folder !== 'avatars' && folder !== 'memes') || !MediaFilenameSchema.safeParse(name).success) {
    throw new Error('无效的素材清单条目');
  }
  const file = mediaPath(folder, name);
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile()) throw new InvalidMedia('素材必须是普通文件');
    if (!stat.size || stat.size > MAX_BYTES) throw new InvalidMedia(`图片大小必须在 1 到 ${MAX_BYTES} 字节之间`);
    const content = await handle.readFile();
    const verified = stamp(stat);
    if (content.length !== Number(stat.size) || stamp(await handle.stat({ bigint: true })) !== verified)
      throw new InvalidMedia('读取期间图片发生变化');
    return { content, sha256: createHash('sha256').update(content).digest('hex'), verified };
  } finally {
    await handle.close();
  }
}

/* oxlint-disable no-await-in-loop -- Prevent unbounded image buffers when a whole gallery arrives. */
// The content was decoded before publication. A restore needs only byte verification.
export async function verifyMedia(manifest: string, outputDir?: string): Promise<void> {
  const entries = readManifest(manifest);
  for (const entry of entries) {
    const { sha256, content } = await load(entry.folder, entry.name);
    if (content.length !== entry.bytes || sha256 !== entry.sha256)
      throw new Error(`素材与清单不符 ${entry.folder}/${entry.name}`);
    if (outputDir) await writeFile(join(outputDir, entry.folder, entry.name), content, { flag: 'wx', mode: 0o600 });
  }
}
