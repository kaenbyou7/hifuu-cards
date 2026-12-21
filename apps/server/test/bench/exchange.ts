import assert from 'node:assert/strict';
import type Database from 'better-sqlite3';
import { responses, type MarketStateDTO, type PackGiftResultDTO } from '@hifuu/shared';
import type { Player, ScaleClient } from './scale-http.js';

function mutation(p: Player) {
  return { expectedUserUin: p.uin, requestId: crypto.randomUUID() };
}
const decode = (data: Uint8Array) => JSON.parse(new TextDecoder().decode(data));

export async function exerciseExchange(active: Player[], db: Database.Database, { send, wave }: ScaleClient) {
  const ring: PackGiftResultDTO[] = [];
  const reserved: PackGiftResultDTO[] = [];
  const owner = db.prepare('SELECT owner_uin FROM available_card_instances WHERE code=?').pluck();
  await wave('select and hold two prints', active, async (p, i) => {
    const { cards } = responses.giftEligibleCards.parse(decode(await send(p, 'gifts/eligible')).data);
    for (const [index, dest] of [ring, reserved].entries()) {
      const copy = cards[index];
      assert(copy);
      const body = { ...mutation(p), intent: 'submit', cardId: copy.card.id, instanceCode: copy.codes[0] };
      const packed = responses.packGift.parse(decode(await send(p, 'gifts/pack', body, 201)).data);
      assert.equal(packed.instanceCode, body.instanceCode);
      assert.equal(packed.remainingQuantity, copy.codes.length - 1);
      assert.equal(owner.get(packed.instanceCode), undefined);
      dest[i] = packed;
    }
  });
  assert.equal(new Set(ring.concat(reserved).map((g) => g.code)).size, active.length * 2);
  await wave('exchange and reclaim', active, async (p, i) => {
    const gift = ring[(i + 1) % active.length]!;
    const body = { ...mutation(p), code: gift.code };
    const received = responses.redeemGift.parse(decode(await send(p, 'gifts/redeem', body)).data);
    assert.equal(received.instanceCode, gift.instanceCode);
    assert.equal(owner.get(gift.instanceCode), p.uin);
    assert.equal(received.reclaimedSelf, false);
    if (i !== 0) {
      const cancelled = responses.cancelGift.parse(
        decode(await send(p, 'gifts/cancel', { ...mutation(p), code: reserved[i]!.code })).data,
      );
      assert.equal(owner.get(cancelled.instanceCode), p.uin);
    }
  });
  const shared = reserved[0]!;
  const winners: string[] = [];
  await wave('one shared gift', active.slice(1), async (p) => {
    const result = decode(await send(p, 'gifts/redeem', { ...mutation(p), code: shared.code }, [200, 409]));
    if (!result.ok) return assert.equal(result.error.code, 'GIFT_CODE_ALREADY_CLAIMED');
    assert.equal(responses.redeemGift.parse(result.data).instanceCode, shared.instanceCode);
    winners.push(p.uin);
  });
  assert.equal(winners.length, 1);
  assert.equal(owner.get(shared.instanceCode), winners[0]);
  assert.equal(db.prepare("SELECT count(*) FROM gift_codes WHERE status='active'").pluck().get(), 0);

  // Exercise maximum cleanup. The fixture has no favorites or retired editions.
  const summaries = new Map<string, { before: number; items: MarketStateDTO['salvagePreview'] }>();
  const balance = db.prepare('SELECT shards FROM users WHERE uin=?').pluck();
  await wave('salvage quotes', active, async (p) => {
    const preview = responses.market.parse(decode(await send(p, 'market')).data).salvagePreview;
    summaries.set(p.uin, { before: Number(balance.get(p.uin)), items: preview });
  });
  let salvaged = 0;
  let shards = 0;
  const totals = db
    .prepare(`SELECT (SELECT count(*) FROM available_card_instances WHERE owner_uin=?) =
    (SELECT count(*) FROM user_cards WHERE user_uin=?)`)
    .pluck();
  await wave('salvage all duplicates', active, async (p, i) => {
    const { before, items } = summaries.get(p.uin)!;
    const body = {
      ...mutation(p),
      rarities: items.map((x) => x.rarity),
      previewDigests: Object.fromEntries(items.map((x) => [x.rarity, x.digest])),
    };
    const result = responses.salvageDuplicates.parse(decode(await send(p, 'market/salvage', body)).data);
    assert.equal(
      result.salvagedCards,
      items.reduce((t, x) => t + x.duplicateCount, 0),
    );
    assert.equal(
      result.shardsGained,
      items.reduce((t, x) => t + x.totalShards, 0),
    );
    assert.equal(result.user.shards, before + result.shardsGained);
    if (i === 0)
      assert.deepEqual(responses.salvageDuplicates.parse(decode(await send(p, 'market/salvage', body)).data), result);
    assert.equal(balance.get(p.uin), result.user.shards);
    assert.equal(totals.get(p.uin, p.uin), 1);
    salvaged += result.salvagedCards;
    shards += result.shardsGained;
  });
  return { commits: active.length * 5, claimed: active.length + 1, reclaimed: active.length - 1, salvaged, shards };
}
