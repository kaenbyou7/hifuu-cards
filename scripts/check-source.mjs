// Inspect the exact archive contents before installing dependencies. Never log file contents.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const code = /^(apps\/(web|server)|packages\/shared|scripts|pipeline)\/[\w./-]+\.(tsx?|m?js|py|css|glsl|sh)$/;
const metadata = /^(?:(?:apps\/(?:web|server)|packages\/shared)\/)?(?:package|tsconfig(?:\.base|\.check)?)\.json$/;
const documentation = /^(?:(?:docs|\.github|pipeline)\/(?:[\w-]+\/)*)?[\w-]+\.md$/;
// Only the synthetic capture and the reproducible icon subset are binary.
// Verify every byte before exempting these files from text inspection.
const reviewedBinaries = new Map([
  [
    'apps/web/src/assets/material-symbols-rounded-subset.woff2',
    '7bedb08e544681a863525819c45a13699791cebe19d22094abb21736e7cb16f0',
  ],
  ['docs/preview/opening.jpg', 'd67676bd3b6fc5275936afcafe6a616c6b2b850e0093f8c7801a3916f28bc990'],
]);
const special = new Set([
  ...reviewedBinaries.keys(),
  '.dockerignore',
  '.editorconfig',
  '.gitattributes',
  '.env.example',
  '.gitignore',
  '.oxlintrc.json',
  'LICENSE',
  'NOTICE',
  'licenses/GPL-3.0',
  'licenses/LGPL-3.0',
  'biome.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'ruff.toml',
  'deploy/Dockerfile',
  'deploy/docker-compose.yml',
  'deploy/build-release.sh',
  'apps/web/index.html',
  'apps/web/scripts/requirements-icons.txt',
  'apps/web/src/assets/mark.svg',
  'apps/web/src/prints/art/faces/spring-reply.svg',
  'apps/web/src/prints/art/faces/spring-reply.spot.svg',
]);

export function isBuildInput(name) {
  if (
    /(^|\/)(?:\.git|\.env|node_modules|dist|data|avatars|memes|raw|input|output|backups?|hifuu-private|secrets?)(\/|$)/i.test(
      name,
    )
  )
    return false;
  return (
    special.has(name) ||
    /^apps\/web\/src\/prints\/art\/faces\/th(?:0[1-9]|06nc|1[0-9]|20)(?:\.spot)?\.svg$/.test(name) ||
    code.test(name) ||
    metadata.test(name) ||
    documentation.test(name) ||
    /^\.github\/[\w./-]+\.ya?ml$/.test(name)
  );
}

// Inspect assignments as text, including overridden and shell-exported
// values. Parsing a final environment would miss an earlier literal.
function containsPasscode(text) {
  for (const [, assigned] of text.matchAll(/^[\t ]*(?:#[\t ]*)?(?:export[\t ]+)?GROUP_PASSCODE[\t ]*=(.*)$/gm)) {
    const value = assigned.trim();
    if (value && value !== "''" && value !== '""') return true;
  }
  return false;
}

export function inspectSource(root) {
  const files = [];
  const utf8 = new TextDecoder('utf-8', { fatal: true });
  function visit(prefix) {
    for (const entry of readdirSync(join(root, prefix))) {
      const name = prefix + entry;
      const file = join(root, name);
      const stat = lstatSync(file);
      if (stat.isDirectory()) {
        visit(`${name}/`);
        continue;
      }
      if (!stat.isFile() || !isBuildInput(name)) throw new Error(`Unreviewed release input: ${name}`);
      if (stat.size > 2 * 1024 * 1024) throw new Error(`Unexpectedly large source: ${name}`);
      const expected = reviewedBinaries.get(name);
      const bytes = readFileSync(file);
      if (expected) {
        const digest = createHash('sha256').update(bytes).digest('hex');
        if (digest !== expected) throw new Error(`Review binary before releasing: ${name}`);
      } else {
        // Decode strictly and consume the optional leading BOM before matching assignments.
        let text;
        try {
          text = utf8.decode(bytes);
        } catch (cause) {
          throw new Error(`Invalid UTF-8 in ${name}`, { cause });
        }
        if (
          text.includes('\0') ||
          containsPasscode(text) ||
          /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\/(?:home|Users)\/[^/\s]+\/|(?:ghp_|github_pat_|npm_)[a-zA-Z0-9_]{30,}/m.test(
            text,
          )
        )
          throw new Error(`Check private content in ${name}`);
      }
      files.push(name);
    }
  }
  visit('');
  return files;
}
if (import.meta.main) {
  const root = process.argv[2];
  if (!root) throw new Error('Pass the newly unpacked source directory');
  const files = inspectSource(resolve(root));
  for (const name of [
    'LICENSE',
    'NOTICE',
    '.env.example',
    'package.json',
    'pnpm-lock.yaml',
    'README.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
  ]) {
    if (!files.includes(name)) throw new Error(`Missing release input: ${name}`);
  }
  console.log(`[release] checked ${files.length} source files`);
}
