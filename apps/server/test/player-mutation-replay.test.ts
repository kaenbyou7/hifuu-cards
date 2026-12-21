import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, it } from 'node:test';
import { eq } from 'drizzle-orm';
import { createIsolatedTestContext } from './helpers/harness.js';

let ctx: Awaited<ReturnType<typeof createIsolatedTestContext>>;

before(async () => {
  ctx = await createIsolatedTestContext();
});

after(() => ctx?.cleanup());

it('replays gift packing, cancelling and reclaiming without spending or restoring a second copy', async () => {
  const { cookie, userUin: playerId } = await ctx.createPlayer('封存');
  const { cookie: recipientCookie } = await ctx.createPlayer('领卡');
  const cardId = ctx.seed.cards[0]!.id;
  const [instanceCode] = await ctx.mintCopies(playerId, cardId, 3);

  const packRequest = {
    method: 'POST',
    cookie,
    json: { intent: 'submit', cardId, instanceCode, requestId: randomUUID(), expectedUserUin: playerId },
  };
  const [packed, retried] = await Promise.all([
    ctx.submit('/api/gifts/pack', packRequest),
    ctx.submit('/api/gifts/pack', packRequest),
  ]);
  assert.equal(packed.status, 201);
  assert.equal(retried.status, 201);
  assert.deepEqual(retried.body, packed.body);
  assert.equal(packed.read('packGift').remainingQuantity, 2);
  assert.equal(
    ctx.db.select().from(ctx.schema.giftCodes).where(eq(ctx.schema.giftCodes.senderUin, playerId)).all().length,
    1,
  );
  const conflict = await ctx.submit('/api/gifts/pack', {
    ...packRequest,
    json: { ...packRequest.json, cardId: 'another-card' },
  });
  assert.equal(conflict.error.code, 'REQUEST_ID_CONFLICT');

  const cancelPath = '/api/gifts/cancel';
  const code = packed.read('packGift').code;
  const cancelRequest = { method: 'POST', cookie, json: { code, requestId: randomUUID() } };
  assert.equal((await ctx.submit(cancelPath, { cookie })).error.code, 'INVALID_INPUT');
  assert.equal((await ctx.submit(cancelPath, { cookie, json: { code: 'bad' } })).error.code, 'INVALID_CODE_FORMAT');
  assert.equal((await ctx.submit(`/api/gifts/${code}/cancel`, { cookie })).status, 404);
  const cancelled = await ctx.submit(cancelPath, cancelRequest);
  assert.equal(cancelled.status, 200);
  assert.deepEqual((await ctx.submit(cancelPath, cancelRequest)).body, cancelled.body);
  assert.equal(cancelled.read('cancelGift').quantityAfter, 3);
  const status = await ctx.apiJson(`/api/receipts/gift-cancel/${cancelRequest.json.requestId}`, {
    cookie,
    headers: { 'X-Expected-User': encodeURIComponent(playerId) },
  });
  assert.deepEqual(status.read('receiptStatus'), { status: 'committed' });

  const next = await ctx.submit('/api/gifts/pack', {
    ...packRequest,
    json: { ...packRequest.json, requestId: randomUUID() },
  });
  const redeemRequest = {
    method: 'POST',
    cookie: recipientCookie,
    json: { code: next.read('packGift').code, requestId: randomUUID() },
  };
  const redeemed = await ctx.submit('/api/gifts/redeem', redeemRequest);
  assert.equal(redeemed.status, 200);
  assert.deepEqual((await ctx.submit('/api/gifts/redeem', redeemRequest)).body, redeemed.body);
  assert.equal(redeemed.read('redeemGift').quantityAfter, 1);
});

it('replays chest and market operations even after the associated state changes', async () => {
  const { cookie, userUin: playerId } = await ctx.createPlayer('兑换');
  const { cookie: recipientCookie } = await ctx.createPlayer('切换');
  const { users } = ctx.schema;
  ctx.db.update(users).set({ level: 50, chests: 6 }).where(eq(users.uin, playerId)).run();
  const chestRequest = { method: 'POST', cookie, json: { mode: 'all', requestId: randomUUID() } };
  const chest = await ctx.submit('/api/gacha/chest/open', chestRequest);
  assert.equal(chest.status, 200);
  const path = `/api/receipts/open-chest/${chestRequest.json.requestId}`;
  const headers = { 'X-Expected-User': encodeURIComponent(playerId) };
  assert.deepEqual((await ctx.apiJson(path, { cookie, headers })).read('receiptStatus'), { status: 'committed' });
  assert.equal((await ctx.apiJson(path, { cookie })).status, 409);
  assert.equal((await ctx.apiJson(path, { cookie: recipientCookie, headers })).status, 409);
  const reward = chest.read('openChest');
  assert.deepEqual(Object.keys(reward).toSorted(), ['rewards', 'user']);
  assert.equal(reward.user.chests, 0);
  assert.equal(new Set(reward.rewards.map(({ pack }) => pack.id)).size, reward.rewards.length);
  assert.equal(reward.rewards[0]?.pack.shelf, 'gold');
  assert.equal(reward.rewards[0]?.quantity, 2);
  const purple = reward.rewards.slice(1);
  assert.ok(purple.every(({ pack }) => pack.shelf === 'purple'));
  assert.equal(
    purple.reduce((sum, item) => sum + item.quantity, 0),
    4,
  );
  ctx.db.update(users).set({ level: 10, chests: 1 }).where(eq(users.uin, playerId)).run();
  assert.deepEqual((await ctx.submit('/api/gacha/chest/open', chestRequest)).body, chest.body);
  assert.equal((await ctx.apiJson('/api/auth/me', { cookie })).read('player').user.chests, 1);

  const market = await ctx.apiJson('/api/market', { cookie });
  const { slotId, base, items } = market.read('market');
  assert.ok(base && items[0]);
  const selection = { basePackId: base.pack.id, packIds: [items[0].pack.id] };
  const stale = await ctx.submit('/api/market/exchange', {
    cookie,
    json: { ...selection, slotId: slotId - 1, requestId: randomUUID() },
  });
  assert.equal(stale.error.code, 'MARKET_SLOT_CHANGED');
  const marketRequest = { method: 'POST', cookie, json: { ...selection, slotId, requestId: randomUUID() } };
  const claimed = await ctx.submit('/api/market/exchange', marketRequest);
  assert.equal(claimed.status, 200);
  assert.deepEqual((await ctx.submit('/api/market/exchange', marketRequest)).body, claimed.body);
  const changed = await ctx.submit('/api/market/exchange', {
    ...marketRequest,
    cookie: recipientCookie,
    json: { ...marketRequest.json, expectedUserUin: playerId },
  });
  assert.equal(changed.error.code, 'ACCOUNT_CHANGED');
});

it('reads only committed, unexpired receipts for the authenticated player, action and id', async () => {
  const owner = await ctx.createPlayer('查询原账号');
  const other = await ctx.createPlayer('查询另一账号');
  const requestId = randomUUID();
  const path = `/api/receipts/open-pack/${requestId}`;
  const headers = { 'X-Expected-User': encodeURIComponent(owner.userUin) };
  const read = (url = path) => ctx.apiJson(url, { cookie: owner.cookie, headers });
  const withoutIntent = { packId: 'base', count: 2, expectedUserUin: owner.userUin, requestId };
  const post = (json: object) => ctx.apiJson('/api/gacha/open', { method: 'POST', cookie: owner.cookie, json });
  assert.equal((await post({ intent: 'submit', packId: 'base', requestId })).status, 400);
  assert.equal((await post({ intent: 'submit', packId: 'base', expectedUserUin: owner.userUin })).status, 400);
  const unknown = await read();
  assert.equal(unknown.status, 200);
  assert.match(unknown.headers.get('cache-control')!, /no-store/);
  assert.deepEqual(unknown.read('openReceipt'), { status: 'unknown' });
  assert.equal((await ctx.apiJson(path, { headers })).status, 401);
  assert.equal((await read('/api/receipts/open-pack/invalid')).status, 400);
  assert.equal((await read(`/api/receipts/invalid/${requestId}`)).status, 400);
  for (const action of [
    'open-chest',
    'craft-pack',
    'market-exchange',
    'market-restock',
    'salvage',
    'gift-redeem',
    'gift-cancel',
  ]) {
    assert.deepEqual((await read(`/api/receipts/${action}/${requestId}`)).read('receiptStatus'), { status: 'unknown' });
  }
  assert.equal((await post(withoutIntent)).error.code, 'INVALID_INPUT');
  assert.equal(ctx.sqlite.prepare('SELECT COUNT(*) FROM pull_logs WHERE user_uin = ?').pluck().get(owner.userUin), 0);
  const committed = await post({ ...withoutIntent, intent: 'submit' });
  assert.equal(committed.status, 200);
  assert.deepEqual((await read()).read('openReceipt'), { status: 'committed', result: committed.read('openPack') });
  assert.equal((await post(withoutIntent)).status, 400);
  assert.deepEqual((await post({ ...withoutIntent, intent: 'submit' })).body, committed.body);
  assert.equal((await post({ ...withoutIntent, intent: 'submit', count: 1 })).error.code, 'REQUEST_ID_CONFLICT');
  assert.deepEqual((await read(`/api/receipts/gift-pack/${requestId}`)).read('giftReceipt'), { status: 'unknown' });
  const wrongAccount = await ctx.apiJson(path, { cookie: other.cookie, headers });
  assert.equal(wrongAccount.status, 409);
  assert.equal(wrongAccount.error.code, 'ACCOUNT_CHANGED');
  const own = await ctx.apiJson(path, {
    cookie: other.cookie,
    headers: { 'X-Expected-User': encodeURIComponent(other.userUin) },
  });
  assert.deepEqual(own.read('openReceipt'), { status: 'unknown' });
  ctx.sqlite
    .prepare('UPDATE mutation_results SET created_at = created_at - 604800 WHERE request_id = ?')
    .run(requestId);
  assert.deepEqual((await read()).read('openReceipt'), { status: 'unknown' });
  const retry = () => post({ ...withoutIntent, intent: 'submit' });
  assert.equal((await retry()).error.code, 'RECEIPT_EXPIRED');
  const { compactExpiredReceipts } = await import('../src/services/player-mutation.js');
  compactExpiredReceipts(Math.floor(Date.now() / 1000));
  assert.deepEqual(
    ctx.sqlite.prepare('SELECT input_json, result_json FROM mutation_results WHERE request_id=?').get(requestId),
    { input_json: null, result_json: null },
  );
  assert.deepEqual((await read()).read('openReceipt'), { status: 'unknown' });
  assert.equal((await retry()).error.code, 'RECEIPT_EXPIRED');
  assert.equal(ctx.sqlite.prepare('SELECT COUNT(*) FROM pull_logs WHERE user_uin = ?').pluck().get(owner.userUin), 10);
});

it('requires explicit intent even on replay and does not reactivate redeemed codes on lookup', async () => {
  const { cookie: recipientCookie } = await ctx.createPlayer('回执领取');
  const sender = await ctx.createPlayer('赠卡回执');
  const cardId = ctx.seed.cards[0]!.id;
  const [, instanceCode] = await ctx.mintCopies(sender.userUin, cardId, 2);
  const requestId = randomUUID();
  const withoutIntent = { cardId, instanceCode, requestId, expectedUserUin: sender.userUin };
  const pack = (json: object) => ctx.submit('/api/gifts/pack', { cookie: sender.cookie, json });
  assert.equal((await pack(withoutIntent)).error.code, 'INVALID_INPUT');
  assert.equal(
    (await pack({ ...withoutIntent, intent: 'submit', instanceCode: undefined })).error.code,
    'INVALID_INPUT',
  );
  const sent = await pack({ ...withoutIntent, intent: 'submit' });
  assert.equal(sent.status, 201);
  const redeemed = await ctx.submit('/api/gifts/redeem', {
    cookie: recipientCookie,
    json: { code: sent.read('packGift').code },
  });
  assert.equal(redeemed.status, 200);
  const receipt = await ctx.apiJson(`/api/receipts/gift-pack/${requestId}`, {
    cookie: sender.cookie,
    headers: { 'X-Expected-User': encodeURIComponent(sender.userUin) },
  });
  assert.deepEqual(receipt.read('giftReceipt'), { status: 'committed', result: sent.read('packGift') });
  assert.equal((await pack(withoutIntent)).status, 400);
  assert.deepEqual((await pack({ ...withoutIntent, intent: 'submit' })).body, sent.body);
  const gifts = await ctx.apiJson('/api/gifts', { cookie: sender.cookie });
  assert.deepEqual(gifts.read('gifts').activeCodes, []);
  assert.equal(gifts.read('gifts').history.length, 1);
});

it('rejects malformed results before commit and reports damaged receipts without disclosing diagnostics', async (t) => {
  const { runPlayerMutation } = await import('../src/services/player-mutation.js');
  const { sqlite } = ctx;
  const account = await ctx.createPlayer('Contract');
  const requestId = randomUUID();
  const balance = () =>
    sqlite.prepare("SELECT quantity FROM user_packs WHERE user_uin=? AND pack_id='base'").pluck().get(account.userUin);
  const initialBalance = balance();
  const input = { intent: 'submit' as const, expectedUserUin: account.userUin, requestId, packId: 'base' };
  assert.throws(
    () =>
      runPlayerMutation(account.userUin, 'open-pack', input, ['base', '', 1], () => {
        sqlite.prepare('UPDATE user_packs SET quantity=0 WHERE user_uin=?').run(account.userUin);
        // Simulate an invalid value from an untyped boundary.
        return JSON.parse('{"cards":[]}');
      }),
    { name: 'ZodError' },
  );
  assert.equal(balance(), initialBalance);
  const post = () => ctx.submit('/api/gacha/open', { json: input, cookie: account.cookie });
  assert.equal((await post()).status, 200);
  const finalBalance = balance();
  sqlite.prepare('UPDATE mutation_results SET result_json = ? WHERE request_id = ?').run('{"bad":"marker"}', requestId);
  const logs = t.mock.method(console, 'error', () => {});
  const receipt = await ctx.apiJson(`/api/receipts/open-pack/${requestId}`, {
    cookie: account.cookie,
    headers: { 'X-Expected-User': encodeURIComponent(account.userUin) },
  });
  for (const response of [receipt, await post()]) {
    assert.equal(response.status, 500);
    assert.equal(response.error.code, 'INTERNAL_ERROR');
    assert.doesNotMatch(JSON.stringify(response.body), /Zod|marker|invalid_type/);
  }
  assert.deepEqual(
    logs.mock.calls.map(({ arguments: args }) => args),
    [
      ['[server] unhandled error', 'GET', '/api/receipts/:action/:requestId', 'CONTRACT_ERROR'],
      ['[server] unhandled error', 'POST', '/api/gacha/open', 'CONTRACT_ERROR'],
    ],
  );
  assert.equal(balance(), finalBalance);
});
