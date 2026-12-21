import { z } from './validation.js';

// One bounded rendition for small card surfaces. The unqualified URL
// serves the full image. SVG input is rasterized for both URLs.
export const MEDIA_PREVIEW = { parameter: 'preview', value: '1', baseEdge: 288 } as const;

// A tile can print a near-square crop from a very wide or tall photo.
// Budget for the short side of the crop, with an absolute limit for strips.
export function mediaPreviewBound(width: number, height: number) {
  const aspect = Math.max(width, height) / Math.min(width, height);
  return Math.min(1440, Math.max(MEDIA_PREVIEW.baseEdge, Math.round(240 * aspect)));
}

export function mediaPreviewUrl(url: string) {
  return `${url}${url.includes('?') ? '&' : '?'}${MEDIA_PREVIEW.parameter}=${MEDIA_PREVIEW.value}`;
}

const formats = new Map([
  ['webp', 'webp'],
  ['gif', 'gif'],
  ['jpg', 'jpeg'],
  ['jpeg', 'jpeg'],
  ['png', 'png'],
  ['svg', 'svg'],
]);

/** The input pipeline and HTTP reader must agree on extensions and decoder names. */
export function mediaFormat(name: string): string | undefined {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return undefined;
  return formats.get(name.slice(dot + 1).toLowerCase());
}

export const MediaFilenameSchema = z
  .string()
  .min(1)
  .refine(
    (name) => name === name.trim() && name.isWellFormed() && !/[/\\?#\p{Cc}]/u.test(name) && !!mediaFormat(name),
    '请填写单个图片文件名',
  );
