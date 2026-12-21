import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mock } from 'node:test';
import { parseArgs } from 'node:util';
import {
  ACTIVE_CARD_SYSTEM,
  assembleCollection,
  COLLECTION_BASE_HEADER,
  type CollectionSnapshot,
  type UnlockedAchievementDTO,
} from '@hifuu/shared';
import { createIsolatedTestContext } from '../helpers/harness.js';

// This model learns the outcome of a draw from its receipt. It predicts copy
// ownership, balances and gift availability without consulting the database.
type Copy = { code: string; created: number };
type Stack = { copies: Copy[]; favorite: boolean };
type Player = {
  cookie: string;
  userUin: string;
  cards: Map<string, Stack>;
  titles: Set<string>;
  level: number;
  shards: number;
  chests: number;
  packs: Record<string, number>;
  album?: CollectionSnapshot;
};

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '2208' },
    players: { type: 'string', default: '8' },
    steps: { type: 'string', default: '300' },
  },
});
const seed = Number(values.seed);
const count = Number(values.players);
const steps = Number(values.steps);
assert(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 32, 'Expected a 32-bit unsigned seed');
assert(Number.isInteger(count) && count >= 2 && count <= 32, 'Expected 2 to 32 players');
assert(Number.isInteger(steps) && steps >= 1 && steps <= 5000, 'Expected 1 to 5000 steps');

// Separate action selection from the game's draw RNG. Actual copy codes
// still come from the application, so sort ties by the returned code.
function generator(initial: number) {
  let state = initial;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}
const random = generator(seed);
const roll = (n: number) => Math.floor(random() * n);
function pick<T>(items: readonly T[]) {
  assert(items.length);
  return items[roll(items.length)]!;
}
const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function credit(player: Player, id: string, copy: Copy) {
  const stack: Stack = player.cards.get(id) ?? { copies: [], favorite: false };
  stack.copies.push(copy);
  stack.copies.sort((a, b) => a.created - b.created || byCode(a.code, b.code));
  player.cards.set(id, stack);
  return stack.copies.length;
}
function reward(player: Player, achievements: UnlockedAchievementDTO[]) {
  for (const item of achievements) {
    assert(!player.titles.has(item.id));
    player.titles.add(item.id);
    const rule = ctx.seed.achievements.find((a) => a.id === item.id);
    assert(rule);
    assert.equal(item.rewardPackId, rule.rewardPackId);
    assert.equal(item.rewardPackCount, rule.rewardPackCount);
    assert.equal(item.rewardShards, rule.rewardShards);
    const id = item.rewardPackId;
    player.packs[id] = (player.packs[id] ?? 0) + item.rewardPackCount;
    player.shards += item.rewardShards;
  }
}

const ctx = await createIsolatedTestContext();
const { sqlite } = ctx;
const catalog = new Map(ctx.seed.cards.map((card) => [card.id, card]));
const players: Player[] = [];
const sealed = new Map<string, { sender: Player; id: string; copy: Copy }>();
const issued = new Set<string>();
const retired = new Set<string>();
const replays: Array<() => Promise<void>> = [];
const stats = {
  checks: 0,
  retries: 0,
  packs: 0,
  packed: 0,
  claimed: 0,
  reclaimed: 0,
  cancelled: 0,
  favorites: 0,
  salvages: 0,
  denied: 0,
  publications: 0,
};
let second = Math.floor(Date.now() / 1000);

// Keep an exact replay check without retaining thousands of full draw results.
const digest = (body: unknown) => createHash('sha256').update(JSON.stringify(body)).digest('hex');

async function submit(player: Player, path: string, payload: object, expected = 200) {
  const json = { ...payload, requestId: crypto.randomUUID() };
  const send = () => ctx.submit(`/api/${path}`, { cookie: player.cookie, json });
  const result = await send();
  assert.equal(result.status, expected, path);
  const original = digest(result.body);
  const replay = async () => {
    const again = await send();
    assert.equal(again.status, expected);
    assert.equal(digest(again.body), original);
    stats.retries++;
  };
  replays.push(replay);
  if (!roll(4)) await replay();
  return result;
}

async function draw(p: Player, n: number) {
  const result = (await submit(p, 'gacha/open', { intent: 'submit', packId: 'base', count: n })).read('openPack');
  assert.equal(result.packsOpened, n);
  stats.packs += n;
  p.packs.base = p.packs.base! - n;
  p.chests += result.chestsGained;
  p.shards += result.levelShardsGained;
  p.level += result.levelsGained;
  reward(p, result.unlockedAchievements);
  for (const { card, instanceCode: code, isNew, quantityAfter } of result.cards) {
    assert(!issued.has(code));
    issued.add(code);
    assert.equal(isNew, !p.cards.has(card.id));
    assert.equal(quantityAfter, credit(p, card.id, { code, created: second }));
  }
}

async function seal(p: Player, single: boolean) {
  const options = [...p.cards].filter(([, stack]) => (single ? stack.copies.length === 1 : stack.copies.length > 1));
  if (!options.length) return;
  const [id, stack] = pick(options);
  const copy = pick(stack.copies);
  const json = { intent: 'submit', cardId: id, instanceCode: copy.code };
  if (single) {
    const result = await ctx.submit('/api/gifts/pack', { cookie: p.cookie, json });
    assert.equal(result.error.code, 'NEED_DUPLICATE');
    stats.denied++;
    return;
  }
  const item = (await submit(p, 'gifts/pack', json, 201)).read('packGift');
  stack.copies.splice(stack.copies.indexOf(copy), 1);
  assert.equal(item.instanceCode, copy.code);
  assert.equal(item.remainingQuantity, stack.copies.length);
  assert(!sealed.has(item.code));
  sealed.set(item.code, { sender: p, id, copy });
  stats.packed++;
}

async function receive(mode: 'cancelled' | 'reclaimed' | 'claimed') {
  if (!sealed.size) return;
  const [code, { sender, id, copy }] = pick([...sealed]);
  const receiver = mode === 'claimed' ? pick(players.filter((p) => p !== sender)) : sender;
  if (mode === 'cancelled') {
    const result = (await submit(sender, 'gifts/cancel', { code })).read('cancelGift');
    assert.equal(result.instanceCode, copy.code);
    assert.equal(result.quantityAfter, credit(sender, id, copy));
  } else {
    const result = (await submit(receiver, 'gifts/redeem', { code })).read('redeemGift');
    assert.equal(result.reclaimedSelf, sender === receiver);
    assert.equal(result.isNew, !receiver.cards.has(id));
    assert.equal(result.instanceCode, copy.code);
    assert.equal(result.quantityAfter, credit(receiver, id, copy));
    reward(receiver, result.unlockedAchievements);
  }
  sealed.delete(code);
  stats[mode]++;
}

async function toggleFavorite(p: Player) {
  const [id, stack] = pick([...p.cards]);
  stack.favorite = !stack.favorite;
  const reply = await ctx.apiJson(`/api/collection/${id}/favorite`, {
    cookie: p.cookie,
    method: 'PATCH',
    json: { favorite: stack.favorite, expectedUserUin: p.userUin },
  });
  assert.equal(reply.read('toggleFavorite').isFavorite, stack.favorite);
  stats.favorites++;
}

async function salvage(p: Player) {
  const tiers = ACTIVE_CARD_SYSTEM.rarities.filter(() => roll(3) > 0);
  if (!tiers.length) return;
  let shards = 0;
  const removed: Copy[] = [];
  for (const [id, { favorite, copies }] of p.cards) {
    const tier = tiers.find((t) => t.code === catalog.get(id)!.rarity);
    if (favorite || !tier) continue;
    shards += (copies.length - 1) * tier.salvageShards;
    removed.push(...copies.splice(1));
  }
  const input = await ctx.salvageInput(
    p.cookie,
    tiers.map((t) => t.code),
  );
  if (!removed.length) {
    const reply = await ctx.submit('/api/market/salvage', { cookie: p.cookie, json: input });
    assert.equal(reply.error.code, 'NO_DUPLICATES_TO_SALVAGE');
    return;
  }
  const result = (await submit(p, 'market/salvage', input)).read('salvageDuplicates');
  assert.equal(result.salvagedCards, removed.length);
  assert.equal(result.shardsGained, shards);
  for (const { code } of removed) {
    assert(!retired.has(code));
    retired.add(code);
  }
  p.shards += shards;
  stats.salvages++;
}

async function verify(p: Player) {
  const read = (route: string, headers?: HeadersInit) => ctx.apiJson(`/api/${route}`, { cookie: p.cookie, headers });
  const { user } = (await read('auth/me')).read('player');
  assert.deepEqual(user.packs, p.packs);
  assert.equal(user.shards, p.shards);
  assert.equal(user.chests, p.chests);
  assert.equal(user.level, p.level);
  const index = (await read('collection/index')).read('collectionIndex');
  const headers = p.album ? { [COLLECTION_BASE_HEADER]: p.album.printCursor } : undefined;
  const inventory = (await read('collection', headers)).read('collection');
  const album = assembleCollection(index, inventory, p.album);
  assert(album);
  p.album = album;
  const eligible = (await read('gifts/eligible')).read('giftEligibleCards');
  const owned = album.cards.filter((card) => card.owned);
  assert.equal(owned.length, p.cards.size);
  const expectedCodes = [];
  const choices = [];
  for (const [id, stack] of p.cards) {
    assert(stack.copies.length >= 1);
    const entry = owned.find((item) => item.card.id === id);
    assert(entry, `Lost unlock ${id}`);
    assert.equal(entry.quantity, stack.copies.length);
    assert.equal(entry.isFavorite, stack.favorite);
    for (const { code, created } of stack.copies) expectedCodes.push({ code, card: id, created });
    if (stack.copies.length > 1) choices.push({ id, codes: stack.copies.map((c) => c.code) });
  }
  expectedCodes.sort((a, b) => byCode(a.card, b.card));
  const actual = sqlite
    .prepare(`SELECT code,card_id AS card,created_at AS created
    FROM available_card_instances WHERE owner_uin=? ORDER BY card_id,created_at,code`)
    .all(p.userUin);
  assert.deepEqual(actual, expectedCodes);
  choices.sort((a, b) => catalog.get(a.id)!.serial - catalog.get(b.id)!.serial);
  assert.deepEqual(
    eligible.cards.map((c) => ({ id: c.card.id, codes: c.codes })),
    choices,
  );
  const active = [...sealed.values()].filter((g) => g.sender === p).map((g) => g.copy.code);
  const { activeCodes } = (await read('gifts')).read('gifts');
  assert.deepEqual(activeCodes.map((g) => g.instanceCode).toSorted(), active.toSorted());
  stats.checks++;
}

async function audit() {
  let available = 0;
  for (const p of players) {
    await verify(p);
    for (const stack of p.cards.values()) available += stack.copies.length;
  }
  assert.equal(available + retired.size + sealed.size, issued.size);
  assert.equal(sqlite.prepare('SELECT count(*) FROM card_instances').pluck().get(), issued.size);
  const spent = sqlite
    .prepare('SELECT code FROM card_instances WHERE salvaged_at IS NOT NULL ORDER BY code')
    .pluck()
    .all();
  assert.deepEqual(spent, [...retired].toSorted());
  assert.deepEqual(sqlite.pragma('foreign_key_check'), []);
}

async function action(p: Player) {
  const r = roll(100);
  if (r < 14) return draw(p, 1 + roll(12));
  if (r < 41) return seal(p, false);
  if (r < 66) return receive(roll(5) < 3 ? 'claimed' : roll(2) ? 'cancelled' : 'reclaimed');
  if (r < 78) return salvage(p);
  if (r < 88) return toggleFavorite(p);
  if (r < 96) return seal(p, true);
  return pick(replays)();
}

let step = 0;
try {
  const { importSeedBundle } = await import('../../src/db/import-bundle.js');
  mock.method(Date, 'now', () => second * 1000);
  mock.method(Math, 'random', generator(seed ^ 0xba120219));
  for (let i = 0; i < count; i++) {
    const actor = await ctx.createPlayer(`账本${i}`);
    const packs = Object.fromEntries(
      ctx.seed.packs.filter((p) => p.starterQuantity > 0).map((p) => [p.id, p.starterQuantity]),
    );
    // Keep automatic supply paused even if every action opens a batch.
    packs.base = steps * 12 + 100;
    sqlite
      .prepare("UPDATE user_packs SET quantity=? WHERE user_uin=? AND pack_id='base'")
      .run(packs.base, actor.userUin);
    players.push({ ...actor, packs, cards: new Map(), titles: new Set(), level: 1, shards: 0, chests: 0 });
  }
  await audit();
  for (const p of players) await draw(p, 7);
  for (step = 1; step <= steps; step++) {
    if (step % 7 === 0) second++;
    const p = pick(players);
    await action(p);
    if (step % 175 === 0) {
      const update = structuredClone(ctx.seed);
      update.cards[0]!.name += ` / ${step}`;
      await importSeedBundle(update, { check: true });
      await importSeedBundle(update);
      stats.publications++;
    }
    if (step % 130 === 0) await audit();
    else if (step % 11 === 0) await verify(p);
  }
  while (sealed.size) await receive(pick(['cancelled', 'claimed', 'reclaimed'] as const));
  await audit();
  assert.equal(sqlite.pragma('integrity_check', { simple: true }), 'ok');
  console.log(
    JSON.stringify({
      seed,
      players: count,
      steps,
      issued: issued.size,
      retired: retired.size,
      commits: replays.length,
      ...stats,
    }),
  );
} catch (error) {
  console.error({ seed, players: count, step, stats });
  throw error;
} finally {
  mock.restoreAll();
  await ctx.cleanup();
}
