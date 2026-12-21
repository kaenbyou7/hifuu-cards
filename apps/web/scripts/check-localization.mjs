import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inlineCopyOffsets } from './visible-text.mjs';

const webRoot = fileURLToPath(new URL('../', import.meta.url));
const sourceRoot = join(webRoot, 'src');
const failures = [];

function report(file, position, source, message) {
  const line = source.slice(0, position).split('\n').length;
  failures.push(`${relative(webRoot, file)}:${line} ${message}`);
}

for (const name of readdirSync(sourceRoot, { recursive: true })) {
  if (name.startsWith(join('i18n', 'locales') + sep)) continue;
  const file = join(sourceRoot, name);
  if (name.endsWith('.css')) {
    const source = readFileSync(file, 'utf8');
    const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
    for (const match of withoutComments.matchAll(/(?:^|[{;])\s*content\s*:\s*(['"])(.+?)\1/gm)) {
      report(file, match.index, source, 'Move generated text out of CSS and into a locale resource.');
    }
  }
  if (!/\.tsx?$/.test(name)) continue;
  const source = readFileSync(file, 'utf8');
  for (const position of inlineCopyOffsets(file, source)) {
    report(file, position, source, 'Move user-facing text into a locale resource.');
  }
}

for (const name of ['index.html', 'scripts/service-worker.js']) {
  const file = join(webRoot, name);
  const source = readFileSync(file, 'utf8');
  for (const match of source.matchAll(/<(title|h1|p|a|button)\b[^>]*>([^<]+)<\/\1>/g)) {
    const copy = match[2].trim();
    if (copy && !/^__HIFUU_[A-Z_]+__$/.test(copy) && !/^\$\{\w+\}$/.test(copy)) {
      report(file, match.index, source, 'Use the localized document template for static text.');
    }
  }
}

if (failures.length > 0) {
  process.stderr.write(`${failures.join('\n')}\n`);
  process.exitCode = 1;
}
