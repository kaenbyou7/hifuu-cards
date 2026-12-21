import { z } from 'zod';

// The browser disallows runtime code generation. Configure this before the
// first object schema is constructed, including schemas built during imports.
if (typeof document !== 'undefined') z.config({ jitless: true });

export { z };

// Text is stored both as SQLite TEXT and as JSON. Reject values which would
// be lost or altered across those boundaries before doing any import work.
export const sourceText = z
  .string()
  .refine((value) => value.isWellFormed() && !value.includes('\0'), '文字包含无效 Unicode 或空字符');
export const visibleText = sourceText
  .min(1)
  .refine(
    (value) => /[^\p{White_Space}\p{C}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u.test(value),
    '请输入可见文字',
  );
