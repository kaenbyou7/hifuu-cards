// Firefox may reuse a failed image (even a 503 with no-store) on later
// attempts. Keep one replacement URL per failed source until sign-out.
// No image bytes, player or session identifiers are stored here.
const replacements = new Map<string, string>();
let nextRetry = 0;

export function clearImageRetries() {
  replacements.clear();
}

export function imageSource(src: string) {
  return replacements.get(src) ?? src;
}

export function imageFailed(src: string, failedUrl: string) {
  // Several views can report the same failed response in any order.
  const current = imageSource(src);
  if (current !== failedUrl) return current;
  const url = new URL(src, document.baseURI);
  url.searchParams.set('retry', String(++nextRetry));
  replacements.set(src, url.href);
  return url.href;
}
