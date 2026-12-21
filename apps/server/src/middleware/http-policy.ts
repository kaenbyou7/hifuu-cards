import { createHash } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { env } from '../env.js';
import { apiFailure } from '../errors.js';

// The entry document contains two synchronous theme initializers. Hash their
// final, localized bytes so the first paint needs no extra script round trip.
export function documentPolicy(html: string) {
  const hashes = Array.from(
    html.matchAll(/<script>([\s\S]*?)<\/script>/g),
    ([, source]) =>
      `'sha256-${createHash('sha256')
        .update((source ?? '').replaceAll('\r\n', '\n'))
        .digest('base64')}'`,
  );
  return [
    "default-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    `script-src 'self' ${hashes.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    // The stylesheet embeds the small icon subset. All other fonts are local.
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self'",
  ].join('; ');
}

export const responsePolicy: MiddlewareHandler = async (c, next) => {
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Cross-Origin-Resource-Policy', 'same-origin');
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (env.secure) c.header('Strict-Transport-Security', 'max-age=31536000');
  c.header('Cache-Control', 'no-store');
  await next();
};

// Browser requests carrying ambient cookies must come from this deployment.
// A production API client can supply the configured Origin explicitly. Neither
// Host nor any proxy-supplied host header determines the permitted origin.
export const writePolicy: MiddlewareHandler = async (c, next) => {
  if (c.req.method === 'GET' || c.req.method === 'HEAD') return next();
  const origin = c.req.header('Origin');
  const site = c.req.header('Sec-Fetch-Site');
  const direct = !env.isProduction && origin === new URL(c.req.url).origin;
  if (
    (site !== undefined && site !== 'same-origin' && site !== 'none') ||
    (origin !== undefined && origin !== env.APP_ORIGIN && !direct) ||
    (env.isProduction && !origin && site !== 'same-origin')
  ) {
    return apiFailure(c, 'ORIGIN_NOT_ALLOWED');
  }
  if (c.req.raw.body && c.req.header('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    return apiFailure(c, 'UNSUPPORTED_MEDIA_TYPE');
  }
  return next();
};

export const limitBody = bodyLimit({
  maxSize: 16 * 1024,
  onError: (c) => apiFailure(c, 'PAYLOAD_TOO_LARGE'),
});
