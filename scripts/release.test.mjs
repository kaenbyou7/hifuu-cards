import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inspectSource, isBuildInput } from './check-source.mjs';

test('the Docker and source allowlists include every entry script read by Vite', () => {
  const config = readFileSync(new URL('../apps/web/vite.config.ts', import.meta.url), 'utf8');
  const rules = readFileSync(new URL('../.dockerignore', import.meta.url), 'utf8').split(/\r?\n/);
  const scripts = Array.from(config.matchAll(/new URL\(['"]\.\/(scripts\/[^'"]+\.js)['"]/g), ([, path]) => path);
  assert.ok(scripts.includes('scripts/entry-language.js'));
  for (const script of scripts) {
    const path = `apps/web/${script}`;
    assert.ok(isBuildInput(path), path);
    assert.ok(rules.includes(`!${path}`), path);
  }
});

test('release inputs exclude raw exports, local configuration and generated files', () => {
  for (const path of [
    '.env',
    'apps/server/.env.local',
    'apps/web/dist/app.js',
    'apps/server/test/export.json',
    'data/gacha.sqlite',
    'pipeline/raw/conversation.md',
    'pipeline/backups/chat.md',
    'pipeline/hifuu-private/ledger.md',
    'packages/shared/src/data/messages.ts',
    'pipeline/input/archive.zip',
    'apps/web/src/assets/avatar.jpg',
    'apps/web/src/prints/art/faces/portrait.svg',
    'apps/web/src/prints/art/faces/th21.svg',
    'apps/web/src/prints/art/faces/th06nc.png',
    'apps/web/src/prints/art/faces/spring-reply.preview.svg',
    'deploy/secret.pem',
    'docs/preview/personal.jpg',
  ]) {
    assert.equal(isBuildInput(path), false, path);
  }
  for (const path of [
    '.env.example',
    '.gitattributes',
    'apps/server/src/app.ts',
    'apps/web/src/App.tsx',
    'apps/web/src/prints/art/faces/th01.svg',
    'apps/web/src/prints/art/faces/th06nc.spot.svg',
    'apps/web/src/prints/art/faces/th20.spot.svg',
    'apps/web/src/prints/art/faces/spring-reply.svg',
    'apps/web/src/prints/art/faces/spring-reply.spot.svg',
    'docs/README.md',
  ]) {
    assert.equal(isBuildInput(path), true, path);
  }
});

test('release inspection checks file contents and refuses symlinks without following them', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hifuu-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, '.env.example');
  for (const text of ['GROUP_PASSCODE=\n', 'GROUP_PASSCODE=  \r\n', "export GROUP_PASSCODE=''"]) {
    writeFileSync(file, text);
    assert.deepEqual(inspectSource(dir), ['.env.example']);
  }
  for (const text of [
    'GROUP_PASSCODE=sample',
    '\uFEFFGROUP_PASSCODE=sample',
    '# GROUP_PASSCODE=sample',
    "export GROUP_PASSCODE='' GROUP_PASSCODE=sample",
    '  GROUP_PASSCODE = sample\r\nGROUP_PASSCODE=\r\n',
    "export GROUP_PASSCODE='sample'",
    '  export\tGROUP_PASSCODE = "sample"',
    'GROUP_PASSCODE=""sample',
    ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
    'abc\0xyz',
  ]) {
    writeFileSync(file, text);
    assert.throws(() => inspectSource(dir), /private content/);
  }
  rmSync(file);
  symlinkSync('absent', file);
  assert.throws(() => inspectSource(dir), /Unreviewed release input/);
});

test('text inputs are UTF-8 and every binary asset must match the reviewed copy', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hifuu-preview-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const text = join(dir, 'README.md');
  writeFileSync(text, Uint8Array.of(0xff));
  assert.throws(() => inspectSource(dir), /UTF-8.*README\.md/);
  rmSync(text);
  for (const [folder, filename] of [
    ['docs/preview', 'opening.jpg'],
    ['apps/web/src/assets', 'material-symbols-rounded-subset.woff2'],
  ]) {
    mkdirSync(join(dir, folder), { recursive: true });
    const binary = join(dir, folder, filename);
    writeFileSync(binary, 'replaced');
    assert.throws(() => inspectSource(dir), /Review binary/);
    rmSync(binary);
  }
});
