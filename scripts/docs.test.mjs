import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');
const guides = readdirSync(join(root, 'docs')).filter((name) => name.endsWith('.md'));
const documents = [
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  '.github/PULL_REQUEST_TEMPLATE.md',
  'pipeline/README.md',
  ...guides.map((name) => join('docs', name)),
];

test('every guide is reachable and local documentation links resolve in a source archive', () => {
  const index = read('docs/README.md');
  for (const name of guides) {
    if (name !== 'README.md') assert.ok(index.includes(`](${name})`), name);
  }

  for (const file of documents) {
    const text = read(file).replace(/^\x60{3}.*?^\x60{3}/gms, '');
    for (const [, link] of text.matchAll(/(?:\]\(|<img\s+src=")([^\s")]+)/g)) {
      if (/^(https?:|mailto:)/.test(link)) continue;
      const [name, fragment] = decodeURIComponent(link).split('#');
      const target = name ? resolve(root, dirname(file), name) : join(root, file);
      assert.ok(target.startsWith(root) && existsSync(target), `${file} → ${link}`);
      if (!fragment) continue;
      // The guides link only to simple, unique headings.
      const headings = readFileSync(target, 'utf8').matchAll(/^#+ (.+)$/gm);
      const anchors = [...headings].map(([, title]) =>
        title
          .toLowerCase()
          .replace(/[^\p{L}\p{N}_ -]/gu, '')
          .replaceAll(' ', '-'),
      );
      assert.ok(anchors.includes(fragment), `${file} → ${link}`);
    }
  }
});

test('documented pnpm scripts exist in the indicated workspace', () => {
  const scripts = new Map();
  for (const directory of ['.', 'apps/web', 'apps/server', 'packages/shared']) {
    const manifest = JSON.parse(read(join(directory, 'package.json')));
    scripts.set(directory === '.' ? '' : manifest.name, manifest.scripts);
  }
  const command = /\bpnpm (?:--filter (\S+) )?([a-z][a-z0-9:-]*)\b/g;
  for (const file of documents) {
    for (const [, scope = '', name] of read(file).matchAll(command)) {
      assert.ok(scripts.has(scope), `${file} → ${scope}`);
      if (['audit', 'exec', 'install'].includes(name)) continue;
      assert.ok(Object.hasOwn(scripts.get(scope), name), `${file} → ${scope} ${name}`);
    }
  }
});
