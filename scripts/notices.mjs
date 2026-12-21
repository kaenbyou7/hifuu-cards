import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const web = join(root, 'apps/web');
const server = join(root, 'apps/server');
const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n').trim();
const project = [read(join(root, 'NOTICE')), read(join(root, 'LICENSE'))].join('\n\n');

// Vite sees only imports that reach the final module graph. M3E also ships
// prebundled code, so retain notices for the entire production closure.
function installedPackages(cwd) {
  const args = ['licenses', 'list', '--prod', '--json'];
  const cli = process.env.npm_execpath;
  const runWithNode = cli && /\.[cm]?js$/.test(cli);
  const output = execFileSync(runWithNode ? process.execPath : 'pnpm', runWithNode ? [cli, ...args] : args, {
    cwd,
    encoding: 'utf8',
  });
  const dirs = new Set();
  for (const pkg of Object.values(JSON.parse(output)).flat()) {
    for (const path of pkg.paths) dirs.add(resolve(cwd, path));
  }
  return [...dirs];
}

function licenseFor(dir, name, version) {
  if (name.startsWith('@img/sharp-libvips-')) {
    return [
      `https://github.com/lovell/sharp-libvips/tree/v${version}`,
      read(join(dir, 'README.md')),
      read(join(dir, 'versions.json')),
      read(join(root, 'licenses/LGPL-3.0')),
      read(join(root, 'licenses/GPL-3.0')),
    ].join('\n\n');
  }
  // The registry tarballs for these two libraries omit the upstream license.
  if (name === 'drizzle-orm') return read(join(root, 'LICENSE'));
  if (name === '@lit-labs/ssr-dom-shim') return read(join(web, 'node_modules/lit/LICENSE'));
  if (name === 'vite') return read(join(dir, 'LICENSE.md')).split('\n# Licenses of bundled dependencies')[0].trim();
  const texts = readdirSync(dir)
    .filter((file) => /^(?:license|copying|notice|copyrightnotice)(?:\.(?:md|txt))?$/i.test(file))
    .toSorted()
    .map((file) => read(join(dir, file)));
  if (name === 'better-sqlite3') {
    texts.push('SQLite is in the public domain. https://www.sqlite.org/copyright.html');
  }
  if (!texts.length) throw new Error(`Missing license for ${name}@${version}`);
  return texts.join('\n\n');
}

function emit(destination, directories, bundled = []) {
  const packages = new Map();
  for (const dir of directories) {
    const { name, version, license } = JSON.parse(read(join(dir, 'package.json')));
    if (!name || !version || typeof license !== 'string') throw new Error(`Missing package metadata for ${name}`);
    const key = `${name}@${version}`;
    const text = licenseFor(dir, name, version);
    if (!text || (packages.has(key) && packages.get(key).text !== text)) throw new Error(`Check notices for ${key}`);
    packages.set(key, { label: `${key} (${license})`, text });
  }
  for (const item of bundled) {
    const key = `${item.name}@${item.version}`;
    if (!packages.has(key)) throw new Error(`Bundle contains an unlisted dependency ${key}`);
  }
  const groups = new Map();
  for (const key of [...packages.keys()].toSorted()) {
    const { label, text } = packages.get(key);
    if (!groups.has(text)) groups.set(text, []);
    groups.get(text).push(label);
  }
  const sections = [project];
  for (const [text, names] of groups) sections.push(`${names.join('\n')}\n\n${text}`);
  const divider = '='.repeat(72);
  writeFileSync(join(destination, 'dist/licenses.txt'), `${sections.join(['', '', divider, '', ''].join('\n'))}\n`);
  console.log(`[licenses] ${destination === web ? 'web' : 'server'} · ${packages.size} packages`);
}

const shared = installedPackages(join(root, 'packages/shared'));
const fromVite = createRequire(realpathSync(join(web, 'node_modules/vite/package.json')));
emit(
  web,
  [
    ...installedPackages(web),
    ...shared,
    ...['material-symbols', 'tailwindcss', 'vite'].map((name) => join(web, 'node_modules', name)),
    dirname(fromVite.resolve('rolldown/package.json')),
  ],
  JSON.parse(read(join(web, 'dist/.vite/bundle-licenses.json'))),
);
emit(server, [...installedPackages(server), ...shared]);
