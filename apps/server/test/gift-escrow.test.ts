import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createIsolatedTestContext } from './helpers/harness.js';
import { snapshotRows } from './helpers/snapshot.js';

test('one active hold per print survives an interrupted claim and releases only to the committed owner', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(ctx.cleanup);
  const { sqlite } = ctx;
  const { leaderboard, withOwnershipRates } = await import('../src/services/public-stats.js');
  const sender = await ctx.createPlayer('江岸');
  const receiver = await ctx.createPlayer('渡船');
  const cardId = ctx.seed.cards.find((c) => c.rarity === 'L')!.id;
  const [instanceCode, kept] = await ctx.mintCopies(sender.userUin, cardId, 2);
  assert.ok(instanceCode);
  const input = { intent: 'submit', cardId, requestId: randomUUID() };
  const pack = (value: string) =>
    ctx.submit('/api/gifts/pack', { cookie: sender.cookie, json: { ...input, instanceCode: value } });
  // Pasting the compact form then retrying with the canonical copy must
  // reproduce the original receipt and must never hold a second print.
  const first = await pack(` ${instanceCode.replace('-', '').toLowerCase()} `);
  assert.equal(first.status, 201);
  const { code } = first.read('packGift');
  assert.equal(first.read('packGift').instanceCode, instanceCode);
  const retry = await pack(instanceCode);
  assert.deepEqual(retry.read('packGift'), first.read('packGift'));
  assert.equal(sqlite.prepare('SELECT count(*) FROM gift_codes').pluck().get(), 1);
  const active = sqlite.prepare("SELECT instance_code FROM gift_codes WHERE code = ? AND status='active'").pluck();
  const owner = sqlite.prepare('SELECT owner_uin FROM available_card_instances WHERE code=?').pluck();
  assert.equal(active.get(code), instanceCode);
  assert.equal(owner.get(instanceCode), undefined);
  assert.equal(owner.get(kept), sender.userUin);

  const extra = sqlite.prepare(
    "INSERT INTO gift_codes(code, instance_code, sender_uin,created_at) VALUES('second',?,?,1)",
  );
  assert.throws(() => extra.run(instanceCode, sender.userUin), /UNIQUE/);
  assert.throws(() => extra.run(kept, receiver.userUin), /INSTANCE_NOT_OWNED/);
  assert.throws(() => extra.run(kept, sender.userUin), /LAST_CARD_COPY/);
  assert.throws(
    () => sqlite.prepare('UPDATE card_instances SET salvaged_at=10 WHERE code=?').run(instanceCode),
    /INVALID_PRINT_CHANGE/,
  );
  assert.throws(
    () => sqlite.prepare("UPDATE card_instances SET code='HF-TESTXX' WHERE code=?").run(kept),
    /INVALID_PRINT_CHANGE/,
  );
  const inspect = () => ({
    rows: snapshotRows(sqlite),
    board: leaderboard('luck'),
    rate: withOwnershipRates((r) => r.rateFor(cardId)),
  });
  const before = inspect();
  const requestId = crypto.randomUUID();
  const claim = () => ctx.submit('/api/gifts/redeem', { cookie: receiver.cookie, json: { code, requestId } });
  sqlite.exec(`CREATE TEMP TRIGGER fail_delivery AFTER UPDATE OF owner_uin ON card_instances
   BEGIN SELECT RAISE(ABORT, 'INTERRUPTED_DELIVERY'); END`);
  const log = t.mock.method(console, 'error', () => {});
  try {
    const reply = await claim();
    assert.equal(reply.status, 500);
    assert.equal(reply.error.code, 'INTERNAL_ERROR');
    assert.doesNotMatch(JSON.stringify(reply.body), /INTERRUPTED_DELIVERY/);
    assert.deepEqual(
      log.mock.calls.map(({ arguments: args }) => args),
      [['[server] unhandled error', 'POST', '/api/gifts/redeem', 'SQLITE_CONSTRAINT_TRIGGER']],
    );
  } finally {
    sqlite.exec('DROP TRIGGER fail_delivery');
    log.mock.restore();
  }
  assert.deepEqual(inspect(), before);
  assert.equal(active.get(code), instanceCode);
  const received = await claim();
  assert.equal(received.status, 200);
  assert.equal(received.read('redeemGift').isNew, true);
  assert.equal(active.get(code), undefined);
  assert.equal(owner.get(instanceCode), receiver.userUin);
  assert.equal(owner.get(kept), sender.userUin);
  assert.throws(
    () =>
      sqlite.prepare("UPDATE gift_codes SET status='active',resolved_at=NULL,claimer_uin=NULL WHERE code=?").run(code),
    /INVALID_GIFT_CHANGE/,
  );
  const after = inspect();
  assert.equal(after.rate, 1);
  assert.deepEqual((await claim()).read('redeemGift'), received.read('redeemGift'));
  assert.deepEqual(inspect(), after);
  assert.deepEqual(sqlite.pragma('foreign_key_check'), []);
});
