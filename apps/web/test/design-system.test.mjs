import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../src/', import.meta.url);

test('type utilities do not override Material roles or bypass them in opening and market controls', () => {
  const utility =
    /(?:^|[\s:])(?:text-(?:xs|sm|base|lg|\d*xl|\[\d[^\]]+\])|font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black))(?=\s|$)/;
  for (const path of readdirSync(root, { recursive: true })) {
    if (!path.endsWith('.tsx')) continue;
    const code = readFileSync(new URL(path, root), 'utf8');
    const scoped = /^(?:opening|market)\/|^components\/(?:ResultHistory|PendingReceipt|PendingOperations)\.tsx$/.test(
      path,
    );
    for (const [, names] of code.matchAll(/className="([^"]+)"/g)) {
      if (scoped || /\bm3-(?:display|headline|title|body|label)-/.test(names))
        assert.doesNotMatch(names, utility, `${path} uses an ad hoc size or weight in "${names}"`);
    }
  }
});

test('every Material text role used in markup defines its four type tokens', () => {
  const roles = new Set();
  for (const path of readdirSync(root, { recursive: true })) {
    if (!path.endsWith('.tsx')) continue;
    const code = readFileSync(new URL(path, root), 'utf8');
    for (const [name] of code.matchAll(/\bm3-(?:display|headline|title|body|label)-[\w-]+/g)) roles.add(name);
  }
  const css = readFileSync(new URL('theme/typography.css', root), 'utf8');
  const tokens = readFileSync(new URL('theme/tokens.css', root), 'utf8').match(/:root\s*\{([^}]+)\}/)?.[1];
  assert.ok(roles.size);
  for (const role of roles) {
    const body = css.match(new RegExp(`\\.${role}\\s*\\{([^}]+)\\}`))?.[1];
    assert.ok(body, `Missing style for ${role}`);
    const key = role.slice(3).replace(/^(.+)-emphasized$/, 'emphasized-$1');
    for (const part of ['font-size', 'line-height', 'font-weight', 'tracking']) {
      const token = `--md-sys-typescale-${key}-${part}`;
      const hasDefault =
        body.includes(`var(${token},`) || (body.includes(`var(${token})`) && tokens?.includes(`${token}:`));
      assert.ok(hasDefault, `${role} lacks ${part} or its default`);
    }
  }
});
