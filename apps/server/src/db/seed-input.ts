import { readFileSync } from 'node:fs';
import type { z } from 'zod';

export function readSnapshot(file: string): unknown {
  // Accept a BOM, but never replace malformed bytes in identifiers or
  // excerpts. Let filesystem errors retain the path for the operator.
  const bytes = readFileSync(file);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new Error('快照包含无效的 UTF-8 编码', { cause: error });
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    // V8 can include a source excerpt in both the message and the stack.
    // Retain only numeric coordinates when the parser reports them.
    const at = /\(line (\d+) column (\d+)\)$/.exec(error.message);
    const location = at ? `（第 ${at[1]} 行，第 ${at[2]} 列）` : '';
    throw new Error(`快照 JSON 语法错误${location}`, { cause: error });
  }
}

const fraction = (iso: string) => /\.(\d+)/.exec(iso)?.[1] ?? '';

// Input timestamps are ISO date-times with explicit offsets. Compare
// absolute instants first, then keep fractions finer than Date's milliseconds.
// Python exports commonly use six decimal places.
export function isEarlierSnapshot(candidate: string, current: string) {
  const a = Date.parse(candidate);
  const b = Date.parse(current);
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('无法比较快照的 generatedAt');
  if (a !== b) return a < b;
  const left = fraction(candidate);
  const right = fraction(current);
  const width = Math.max(left.length, right.length);
  return left.padEnd(width, '0') < right.padEnd(width, '0');
}

const MAX_ISSUES = 12;
export function describeInvalidSnapshot(error: z.ZodError) {
  const issues = error.issues.slice(0, MAX_ISSUES).map((issue) => {
    const path = issue.path.map((key) => (typeof key === 'number' ? `[${key}]` : `.${String(key)}`)).join('');
    const reason = issue.code === 'unrecognized_keys' ? `存在 ${issue.keys.length} 个未定义的字段` : issue.message;
    return `  $${path}  ${reason}`;
  });
  const more = error.issues.length - issues.length;
  if (more) issues.push(`  另有 ${more} 项，修正后请重新预检`);
  return [`快照校验发现 ${error.issues.length} 项问题`, ...issues].join('\n');
}
