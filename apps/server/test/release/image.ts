// Run after verifying and loading the archive. Never mount a host directory or publish a port.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ACTIVE_CARD_SYSTEM } from '@hifuu/shared';
import Database from 'better-sqlite3';
import { SCHEMA_VERSION } from '../../src/db/version.js';
import { buildSyntheticSeedBundle, writeSyntheticMedia } from '../helpers/harness.js';
import { testReply } from '../helpers/reply.js';
import { snapshotRows } from '../helpers/snapshot.js';

const manifest = process.argv[2];
assert.ok(manifest);
const [revision, sourceFingerprint, imageId] = readFileSync(manifest, 'utf8').trim().split('\n');
assert.ok(imageId);
const image = imageId;
assert.ok(/^sha256:[0-9a-f]{64}$/.test(image));
const release = { revision, sourceFingerprint, databaseVersion: SCHEMA_VERSION, systemId: ACTIVE_CARD_SYSTEM.id };
const docker = (...args: string[]) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 30000,
  }).trim();
const labels = JSON.parse(docker('image', 'inspect', image, '--format', '{{json .Config.Labels}}'));
assert.equal(labels['org.opencontainers.image.revision'], revision);
assert.equal(labels['io.hifuu.source'], sourceFingerprint);

const seed = buildSyntheticSeedBundle();
// Draw the same synthetic ID so both snapshots contain a transferable copy.
const fixture = seed.cards[0]!;
fixture.tags.push('release-fixture');
seed.packs.find((pack) => pack.id === 'base')!.filter = { tags: ['release-fixture'] };
const dir = mkdtempSync(join(tmpdir(), 'hifuu-image-'));
const database = '/app/data/gacha.sqlite';
const ids: string[] = [];
writeSyntheticMedia(dir, seed);

const sandbox = [
  '--network=none',
  '--init',
  '--read-only',
  '--security-opt=no-new-privileges:true',
  '--cap-drop=ALL',
  '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=256m,mode=1777',
];
const client = readFileSync(new URL('./probe.mjs', import.meta.url), 'utf8');
const sessions = new Map<string, string>();
function start(snapshot?: string) {
  const id = docker('create', ...sandbox, '--volume', '/app/data', image);
  ids.push(id);
  // Create data as the same unprivileged user that will serve it. No host mounts.
  const files = snapshot ? ['gacha.sqlite', 'avatars', 'memes'] : ['avatars', 'memes'];
  const archive = execFileSync('tar', ['-cf', '-', '-C', snapshot ?? dir, ...files]);
  execFileSync(
    'docker',
    [
      'run',
      '--rm',
      '-i',
      ...sandbox,
      '--volumes-from',
      id,
      image,
      'tar',
      '-xf',
      '-',
      '--no-same-owner',
      '--no-overwrite-dir',
      '-C',
      '/app/data',
    ],
    { input: archive, timeout: 30000 },
  );
  docker('start', id);
  return id;
}

function get(id: string, path: string, status: number, body?: object) {
  const response: { cookie: string; status: number; body: string } = JSON.parse(
    execFileSync('docker', ['exec', '-i', id, 'node', '--input-type=module', '--eval', client], {
      input: JSON.stringify({ path, cookie: sessions.get(id) ?? '', body }),
      timeout: 20000,
      encoding: 'utf8',
    }),
  );
  sessions.set(id, response.cookie);
  const bytes = Buffer.from(response.body, 'base64');
  assert.equal(response.status, status, `${path} ${bytes.toString('utf8', 0, 250)}`);
  return bytes;
}

function request(id: string, path: string, status: number, body?: object) {
  const bytes = get(id, `/api/${path}`, status, body);
  return testReply(new Response(bytes, { status }), sessions.get(id) ?? '', JSON.parse(bytes.toString()));
}

function checkAssets(id: string, authenticated: boolean) {
  for (const resource of [`avatars/${seed.members[0]!.avatarPath}`, 'memes/meme_fixture.webp']) {
    const bytes = get(id, `/${resource}`, authenticated ? 200 : 401);
    if (authenticated) assert.deepEqual(bytes, readFileSync(join(dir, resource)));
  }
}

function checkBoot(id: string, expected: number) {
  request(id, 'health', 200).read('health');
  const logs = docker('logs', id);
  assert.ok(logs.includes(JSON.stringify({ event: 'release', ...release })));
  assert.match(logs, /"event":"usage".*"rssBytes":\d+/);
  assert.equal(docker('exec', id, 'printenv', 'SQLITE_TMPDIR'), '/tmp');
  assert.equal(docker('exec', id, 'id', '-u'), '1000');
  docker('exec', id, 'sh', '-ec', 'test ! -w /app && test -w /app/data && test -s apps/server/dist/licenses.txt');
  docker(
    'exec',
    id,
    'sh',
    '-ec',
    'test -s /usr/local/LICENSE; test ! -d /usr/local/include/node; for tool in npm npx pnpm; do test -z "$(command -v "$tool")"; done',
  );
  const notices = get(id, '/licenses.txt', 200).toString();
  assert.match(notices, /material-symbols/);
  assert.doesNotMatch(notices, /better-sqlite3/);
  const app = get(id, '/', 200).toString();
  assert.match(app, /<script type="module"/);
  for (const [, file] of app.matchAll(/(?:href|src)="(\/assets\/[^"]+)"/g)) {
    assert.ok(file);
    assert.ok(get(id, file, 200).length);
  }
  const ready = request(id, 'ready', expected);
  if (expected === 200) ready.read('ready');
  else assert.equal(ready.error.code, 'CATALOG_NOT_READY');
}

function stop(id: string) {
  docker('stop', '--time', '30', id);
  assert.equal(docker('wait', id), '0');
  assert.match(docker('logs', id), /"event":"closed","active":0/);
}

function importSnapshot(id: string, bundle: object, valid: boolean) {
  const result = spawnSync(
    'docker',
    [
      'exec',
      '-i',
      id,
      'sh',
      '-ec',
      'cat > /tmp/input.json && node apps/server/dist/db/import-bundle.js --file /tmp/input.json',
    ],
    {
      encoding: 'utf8',
      input: JSON.stringify(bundle),
      timeout: 30000,
    },
  );
  if (valid) assert.equal(result.status, 0, result.stderr);
  else {
    assert.equal(result.status, 1);
    assert.match(result.stderr, /schemaVersion|与包内已有记录重复/);
  }
}

function backup(id: string, name: string) {
  const path = join(dir, `${name}-${id.slice(0, 12)}`);
  docker('exec', id, 'node', 'apps/server/dist/db/backup.js', '--dir', `/tmp/${name}`);
  mkdirSync(path);
  const archive = execFileSync('docker', ['exec', id, 'tar', '-cf', '-', '-C', `/tmp/${name}`, '.']);
  execFileSync('tar', ['-xf', '-', '--no-same-owner', '-C', path], { input: archive });
  const db = new Database(join(path, 'gacha.sqlite'), { readonly: true });
  try {
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    assert.equal(db.pragma('user_version', { simple: true }), release.databaseVersion);
    return { path, rows: snapshotRows(db) };
  } finally {
    db.close();
  }
}

try {
  const id = start();
  checkBoot(id, 503);
  importSnapshot(id, { ...seed, schemaVersion: '2.0' }, false);
  request(id, 'ready', 503);
  importSnapshot(id, seed, true);
  assert.equal(request(id, 'ready', 200).read('ready').status, 'ready');
  checkAssets(id, false);
  const login = request(id, 'auth/login', 200, { nickname: 'Release', pin: '2468', allowCreate: true });
  const expectedUserUin = login.read('login').user.uin;
  checkAssets(id, true);
  const draw = (target: string) =>
    request(target, 'gacha/open', 200, {
      expectedUserUin,
      intent: 'submit',
      requestId: randomUUID(),
      packId: 'base',
    }).read('openPack');
  const opening = draw(id);
  assert.equal(opening.user.packs.base, 11);
  const gift = request(id, 'gifts/pack', 201, {
    instanceCode: opening.cards[0]!.instanceCode,
    expectedUserUin,
    intent: 'submit',
    requestId: randomUUID(),
    cardId: fixture.id,
  }).read('packGift');
  assert.equal(gift.remainingQuantity, 4);
  const original = backup(id, 'original');
  assert.equal(original.rows.pull_logs?.length, 5);
  assert.equal(original.rows.card_instances?.length, 5);
  assert.equal(original.rows.mutation_results?.length, 2);
  importSnapshot(id, { ...seed, packs: [...seed.packs, seed.packs[1]] }, false);
  request(id, 'ready', 200);
  assert.deepEqual(backup(id, 'unchanged').rows, original.rows);

  // Preserve the newer writes separately. Only boot snapshots on fresh volumes.
  assert.equal(draw(id).user.packs.base, 10);
  const newer = backup(id, 'newer');
  assert.equal(newer.rows.pull_logs?.length, 10);
  stop(id);
  for (const snapshot of [original, newer]) {
    const restored = start(snapshot.path);
    checkBoot(restored, 200);
    assert.deepEqual(backup(restored, 'restored').rows, snapshot.rows);
    const copies = snapshot.rows.card_instances!.length;
    const resumed = request(restored, 'auth/login', 200, { nickname: 'Release', pin: '2468' }).read('login').user;
    assert.equal(resumed.uin, expectedUserUin);
    assert.equal(resumed.packs.base, 12 - copies / 5);
    assert.equal(resumed.uniqueCards, 1);
    const owned = request(restored, 'collection', 200).read('collection').cards;
    assert.equal(owned.length, 1);
    assert.equal(owned[0]!.card.id, fixture.id);
    assert.equal(owned[0]!.quantity, copies - 1);
    assert.equal(request(restored, 'gifts', 200).read('gifts').activeCodes[0]!.code, gift.code);
    checkAssets(restored, true);
    assert.equal(
      request(restored, 'gifts/cancel', 200, {
        code: gift.code,
        expectedUserUin,
        requestId: randomUUID(),
      }).read('cancelGift').quantityAfter,
      copies,
    );
    assert.equal(draw(restored).user.packs.base, resumed.packs.base! - 1);
    request(restored, 'auth/logout', 200, {}).read('logout');
    checkAssets(restored, false);
    stop(restored);
  }

  const oldDir = join(dir, 'old');
  mkdirSync(oldDir);
  writeSyntheticMedia(oldDir, seed);
  const oldPath = join(oldDir, 'gacha.sqlite');
  const old = new Database(oldPath);
  old.exec(`CREATE TABLE marker(n INTEGER); INSERT INTO marker VALUES (42); PRAGMA user_version=${SCHEMA_VERSION - 1}`);
  old.close();
  const rejected = start(oldDir);
  assert.equal(docker('wait', rejected), '1');
  const logs = spawnSync('docker', ['logs', rejected], { encoding: 'utf8' });
  const failure = JSON.parse(logs.stderr);
  assert.equal(failure.level, 'fatal');
  assert.equal(failure.databaseVersion, SCHEMA_VERSION - 1);
  assert.equal(failure.expectedVersion, SCHEMA_VERSION);
  const after = join(dir, 'after.sqlite');
  docker('cp', `${rejected}:${database}`, after);
  assert.deepEqual(readFileSync(after), readFileSync(oldPath));
  console.log(
    '[release] verified version, empty volume, import, rejection, two independent restores and prior-version refusal',
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
  if (ids.length) docker('rm', '-fv', ...ids);
}
