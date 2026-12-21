import { invalidConfiguration, repoRoot, storagePath } from './env-file.js';
import { MAX_GROUP_PASSCODE_LENGTH } from '@hifuu/shared';
import { z } from 'zod';

const limit = (fallback: number) => z.coerce.number().int().min(1).max(100_000).default(fallback);

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  TRUST_PROXY_IP: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  HOST: z.string().trim().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOGIN_PER_MINUTE: limit(600),
  LOGIN_PER_SOURCE: limit(120),
  MAX_PIN_CHECKS: limit(4),
  MAX_SESSIONS: limit(4096),
  MAX_SESSIONS_PER_PLAYER: limit(8),
  MAX_STREAMS: limit(256),
  MAX_STREAMS_PER_PLAYER: limit(6),
  MAX_API_REQUESTS: limit(1024),
  // One cold gallery wave in bench:media is 100 readers × 6 previews.
  MAX_MEDIA_WAITING: limit(600),
  SEARCH_PER_MINUTE: limit(120),
  CANCEL_PER_MINUTE: limit(30),
  APP_ORIGIN: z
    .url({ protocol: /^https?$/ })
    .refine((value) => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return url.href === `${url.origin}/`;
    }, 'APP_ORIGIN 只允许 HTTP 或 HTTPS 来源，不包含路径、用户信息或参数')
    .default('http://127.0.0.1:5173')
    .transform((value) => new URL(value).origin),
  GROUP_PASSCODE: z.string().trim().max(MAX_GROUP_PASSCODE_LENGTH).default(''),
});

const result = EnvSchema.safeParse(process.env);
if (!result.success) invalidConfiguration([...new Set(result.error.issues.map((issue) => String(issue.path[0])))]);
const parsed = result.data;
const origin = new URL(parsed.APP_ORIGIN);
const secure = parsed.NODE_ENV === 'production' && origin.protocol === 'https:';
if (parsed.NODE_ENV === 'production' && !secure && !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) {
  invalidConfiguration(['APP_ORIGIN']);
}

export const env = {
  ...parsed,
  secure,
  repoRoot,
  databasePath: storagePath('DATABASE_PATH'),
  avatarsDir: storagePath('AVATARS_DIR'),
  memesDir: storagePath('MEMES_DIR'),
  groupPasscode: parsed.GROUP_PASSCODE,
  passcodeRequired: parsed.GROUP_PASSCODE.length > 0,
  isProduction: parsed.NODE_ENV === 'production',
} as const;
