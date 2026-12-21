import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { createIsolatedTestContext } from './helpers/harness.js';

// This fixture has exactly one player. Compare the actual records, including
// instance identities and receipt payloads, not just SQLite's integrity result.
function inventory(db: Database.Database) {
  return {
    base: db.prepare("SELECT quantity FROM user_packs WHERE pack_id = 'base'").pluck().get(),
    pulls: db.prepare('SELECT * FROM pull_logs ORDER BY id').all(),
    instances: db.prepare('SELECT * FROM card_instances ORDER BY code').all(),
    pity: db.prepare('SELECT pity_soft, pity_hard FROM users').get(),
    favorites: db.prepare('SELECT card_id FROM user_cards WHERE is_favorite = 1').pluck().all(),
    gifts: db.prepare('SELECT * FROM gift_codes ORDER BY code').all(),
    receipts: db.prepare('SELECT * FROM mutation_results ORDER BY request_id').all(),
  };
}

test('an online WAL backup restores committed draws, favorites, sealed copies and receipts', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { sqlite, tmpDir, apiJson } = ctx;
  const { cookie, userUin } = await ctx.createPlayer('备份演练');
  const cardId = ctx.seed.cards[0]?.id;
  assert.ok(cardId);
  const [instanceCode] = await ctx.mintCopies(userUin, cardId, 2);
  assert.ok(instanceCode);

  assert.equal(sqlite.pragma('journal_mode', { simple: true }), 'wal');
  sqlite.pragma('wal_autocheckpoint = 0');
  sqlite.pragma('wal_checkpoint(TRUNCATE)');
  const before = inventory(sqlite);
  assert.equal(before.base, 12);

  const gift = await apiJson('/api/gifts/pack', {
    method: 'POST',
    cookie,
    json: { intent: 'submit', cardId, instanceCode, requestId: randomUUID(), expectedUserUin: userUin },
  });
  assert.equal(gift.status, 201);
  const favorite = await apiJson(`/api/collection/${cardId}/favorite`, {
    method: 'PATCH',
    cookie,
    json: { favorite: true, expectedUserUin: userUin },
  });
  assert.equal(favorite.status, 200);
  const draw = await apiJson('/api/gacha/open', {
    method: 'POST',
    cookie,
    json: { intent: 'submit', packId: 'base', requestId: randomUUID(), expectedUserUin: userUin },
  });
  assert.equal(draw.status, 200);
  const committed = inventory(sqlite);
  assert.equal(committed.base, 11);
  assert.equal(committed.pulls.length, before.pulls.length + 5);
  assert.equal(committed.instances.length, before.instances.length + 5);
  assert.deepEqual(committed.favorites, [cardId]);
  assert.equal(committed.gifts.length, 1);
  assert.equal(committed.receipts.length, 2);

  // Negative control: an isolated copy of the main file can pass integrity_check
  // while missing every write since the checkpoint.
  const staleFile = join(tmpDir, 'main-only.sqlite');
  copyFileSync(sqlite.name, staleFile);
  const stale = new Database(staleFile, { readonly: true });
  try {
    assert.equal(stale.pragma('integrity_check', { simple: true }), 'ok');
    assert.deepEqual(inventory(stale), before);
  } finally {
    stale.close();
  }

  const { backup } = await import('../src/db/backup.js');
  const destination = join(tmpDir, 'snapshot');
  const extra = join(tmpDir, 'avatars', 'not-published.webp');
  writeFileSync(extra, 'unused');
  assert.equal(await backup(destination), destination);
  assert.deepEqual(readdirSync(destination).toSorted(), ['avatars', 'gacha.sqlite', 'memes']);
  assert.equal(existsSync(join(destination, 'avatars', 'not-published.webp')), false);
  const avatar = ctx.seed.members[0]?.avatarPath;
  assert.ok(avatar);
  const original = join(tmpDir, 'avatars', avatar);
  const archived = join(destination, 'avatars', avatar);
  assert.deepEqual(readFileSync(archived), readFileSync(original));
  assert.equal(statSync(destination).mode & 0o077, 0);
  assert.equal(statSync(archived).mode & 0o077, 0);
  assert.equal(statSync(join(destination, 'gacha.sqlite')).mode & 0o077, 0);
  assert.equal(sqlite.pragma('journal_mode', { simple: true }), 'wal');
  await assert.rejects(backup(destination), /已存在/);
  await assert.rejects(backup(join(import.meta.dirname, 'invalid-backup')), /项目目录之外/);
  const files = readdirSync(tmpDir);
  writeFileSync(original, 'changed');
  await assert.rejects(backup(join(tmpDir, 'invalid')), /素材与清单不符/);
  assert.deepEqual(readdirSync(tmpDir), files);
  assert.notDeepEqual(readFileSync(archived), readFileSync(original));
  const restoreDir = join(tmpDir, 'restore');
  mkdirSync(restoreDir);
  const restoredFile = join(restoreDir, 'gacha.sqlite');
  copyFileSync(join(destination, 'gacha.sqlite'), restoredFile);
  const restored = new Database(restoredFile, { readonly: true });
  try {
    assert.equal(restored.pragma('integrity_check', { simple: true }), 'ok');
    assert.deepEqual(restored.pragma('foreign_key_check'), []);
    assert.deepEqual(inventory(restored), committed);
    assert.equal(
      restored
        .prepare("SELECT code FROM gift_codes WHERE instance_code = ? AND status='active'")
        .pluck()
        .get(instanceCode),
      gift.read('packGift').code,
    );
    assert.equal(
      restored.prepare('SELECT count(*) FROM available_card_instances WHERE code = ?').pluck().get(instanceCode),
      0,
    );
  } finally {
    restored.close();
  }
});
