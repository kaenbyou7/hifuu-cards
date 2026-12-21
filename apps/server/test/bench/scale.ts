import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import {
  COLLECTION_BASE_HEADER,
  type ApiResponses,
  MAX_CARDS_PER_PACK,
  MAX_PACKS_PER_OPEN,
  type OpenPackResponse,
} from '@hifuu/shared';
import { scaleClient, type Player } from './scale-http.js';
import { exerciseExchange } from './exchange.js';
import {
  benchmarkScale,
  completionGoalId,
  flag,
  type Scale,
  scaleOptions,
  serveScaleFixture,
  startingPacks,
} from './scale-fixture.js';

const { values } = parseArgs({
  options: { ...scaleOptions, goal: { type: 'string' }, stress: flag, 'max-pack': flag },
});
const { goal, stress } = values;
assert(goal === undefined || goal === 'members' || goal === 'album', 'Expected --goal=members or --goal=album');
const size: Scale = { ...benchmarkScale(values), goal };
const cardsPerPack = values['max-pack'] ? MAX_CARDS_PER_PACK : 5;
const { players, sqlite, copies, close, origin } = await serveScaleFixture(size, cardsPerPack);
const active = players.slice(0, size.concurrent);
const committed = new Map<string, { uin: string; packId: string; count: number; codes: string[] }>();
const streams = new AbortController();
try {
  const client = scaleClient(origin);
  const { base, send, read, wave } = client;
  async function open(p: Player, count: number, packId = 'base', requestId = crypto.randomUUID()) {
    const body = {
      requestId,
      packId,
      expectedUserUin: p.uin,
      count,
      intent: 'submit',
      keyword: packId === 'special_keyword' ? '标签7' : undefined,
    };
    const bytes = await send(p, 'gacha/open', body);
    const result: OpenPackResponse = JSON.parse(new TextDecoder().decode(bytes)).data;
    assert.equal(result.packsOpened, count);
    assert.equal(result.user.uin, p.uin);
    assert.equal(result.cards.length, count * (packId === 'base' ? cardsPerPack : 3));
    const entry = { uin: p.uin, packId, count, codes: result.cards.map((c) => c.instanceCode) };
    if (committed.has(requestId)) assert.deepEqual(entry, committed.get(requestId));
    committed.set(requestId, entry);
  }

  const first = active[0];
  assert(first);
  await send(first, 'ready');
  await send(
    first,
    'gacha/open',
    { packId: 'base', requestId: crypto.randomUUID(), expectedUserUin: first.uin, count: 100, intent: 'submit' },
    400,
  );
  if (stress) {
    // Returning players start on /auth/session, then warm these exact reads.
    const pages = [
      'gacha/packs',
      'collection/index',
      'collection',
      'gifts/eligible',
      'market',
      'social/leaderboard?type=collection',
      'social/feed/recent',
    ];
    await wave('simultaneous startup', active, async (p) => {
      await send(p, 'auth/session', {});
      await Promise.all(pages.map((path) => read(path)(p)));
    });
    await wave('leaderboard first wave', active, read('social/leaderboard'));
  }
  const group = active.slice(0, Math.min(size.concurrent, 12));
  if (stress) {
    await wave('collection with index', group, async (p) => {
      await Promise.all([read('collection/index')(p), read('collection')(p)]);
    });
    const printCursors = new Map<Player, string>();
    await wave('collection refresh', group, async (p) => {
      const bytes = await send(p, 'collection');
      const inventory: ApiResponses['collection'] = JSON.parse(new TextDecoder().decode(bytes)).data;
      assert.equal(inventory.cards.length, size.unique);
      printCursors.set(p, inventory.printCursor);
    });
    await wave('collection retained prints', group, async (p) => {
      const cursor = printCursors.get(p);
      assert.ok(cursor);
      const bytes = await send(p, 'collection', undefined, 200, { [COLLECTION_BASE_HEADER]: cursor });
      const inventory: ApiResponses['collection'] = JSON.parse(new TextDecoder().decode(bytes)).data;
      assert.equal(inventory.cards.length, 0);
      assert.equal(inventory.retained?.stock.length, size.unique);
      assert.equal(inventory.printCursor, cursor);
    });
    await wave('search', group, read('collection/search', { query: '合成记录' }));
    await wave('market', group, read('market'));
    await wave('gift choices', group, read('gifts/eligible'));
    await wave('readiness', group, read('ready'));
    await wave('recent', group, read('social/feed/recent'));
  }
  const drains: Promise<void>[] = [];
  const notified = new Set<string>();
  await wave('subscribe', active, async (p) => {
    const response = await fetch(`${base}social/feed/stream`, {
      headers: { cookie: p.cookie },
      signal: streams.signal,
    });
    assert(response.ok && response.body);
    const reader = response.body.getReader();
    const initial = await reader.read();
    assert(!initial.done);
    drains.push(
      (async () => {
        // An SSE field can span multiple chunks. After the first signal
        // keep draining the stream without timing repeated string decoding.
        const decoder = new TextDecoder();
        let pending = decoder.decode(initial.value, { stream: true });
        let seen = false;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (seen) continue;
            pending += decoder.decode(value, { stream: true });
            if (/^event: pull\r?\n/m.test(pending)) {
              seen = true;
              notified.add(p.uin);
              pending = '';
            }
            pending = pending.slice(pending.lastIndexOf('\n') + 1);
          }
        } catch (error) {
          if (!streams.signal.aborted) throw error;
        }
      })(),
    );
  });
  // Stay connected even when idle. A group does different things at the
  // same time. The artificial gaps between groups are not request latency.
  const actions = [
    read('market'),
    read('social/leaderboard?type=luck'),
    (p: Player) => open(p, 1),
    read('collection/search', { query: '123' }),
    read('auth/me'),
    read('social/feed/recent'),
    read('gacha/odds?packId=base'),
    read('collection'),
    (p: Player) => open(p, 3),
    read('gifts/eligible'),
  ];
  await wave(
    'mixed',
    active,
    (p, i) => actions[i % actions.length]!(p),
    (i) => 500 * Math.floor(i / actions.length),
  );

  if (stress) {
    await wave('open 1', active, (p) => open(p, 1));
    await wave('open max', active, (p) => open(p, MAX_PACKS_PER_OPEN));
    await wave('bond max', group, (p) => open(p, MAX_PACKS_PER_OPEN, 'special_bond'));
    await wave('keyword max', group, (p) => open(p, MAX_PACKS_PER_OPEN, 'special_keyword'));
    await wave('open 100 in batches', [first], async (p) => {
      for (let n = 0; n < 100; n += MAX_PACKS_PER_OPEN) await open(p, Math.min(100 - n, MAX_PACKS_PER_OPEN));
    });
    const same = crypto.randomUUID();
    await wave('replay', Array<Player>(12).fill(first), (p) => open(p, 1, 'base', same));
    await wave('leaderboard after changes', active, read('social/leaderboard?type=score'));
    assert.equal(notified.size, active.length);
  }
  streams.abort();
  await Promise.all(drains);

  const countOf = (table: string) => Number(sqlite.prepare(`SELECT count(*) FROM ${table}`).pluck().get());
  const balance = new Map<string, number>();
  const issued = new Set<string>();
  const confirm = sqlite.prepare('SELECT owner_uin FROM card_instances WHERE code=?').pluck();
  for (const { uin, packId, count, codes } of committed.values()) {
    const key = `${uin}/${packId}`;
    balance.set(key, (balance.get(key) ?? startingPacks) - count);
    for (const code of codes) {
      assert(!issued.has(code));
      issued.add(code);
      assert.equal(confirm.get(code), uin);
    }
  }
  const inventory = sqlite
    .prepare(
      "SELECT user_uin||'/'||pack_id AS key, quantity FROM user_packs WHERE pack_id IN ('base','special_bond','special_keyword')",
    )
    .all() as { key: string; quantity: number }[];
  assert.equal(inventory.length, players.length * 3);
  for (const row of inventory) assert.equal(row.quantity, balance.get(row.key) ?? startingPacks);
  assert.equal(countOf('card_instances'), copies + issued.size);
  assert.equal(countOf('pull_logs'), copies + issued.size);
  assert.equal(countOf('mutation_results'), committed.size);
  const exchange = stress ? await exerciseExchange(active, sqlite, client) : null;
  const instances = countOf('card_instances');
  const retired = Number(
    sqlite.prepare('SELECT count(*) FROM card_instances WHERE salvaged_at IS NOT NULL').pluck().get(),
  );
  assert.equal(instances, copies + issued.size);
  assert.equal(retired, exchange?.salvaged ?? 0);
  assert.equal(countOf('mutation_results'), committed.size + (exchange?.commits ?? 0));
  assert.equal(
    sqlite
      .prepare(`SELECT 1 FROM user_cards u WHERE NOT EXISTS (
    SELECT 1 FROM available_card_instances a WHERE a.owner_uin=u.user_uin AND a.card_id=u.card_id) LIMIT 1`)
      .get(),
    undefined,
  );
  assert.equal(
    sqlite
      .prepare(`SELECT 1 FROM available_card_instances i WHERE NOT EXISTS
    (SELECT 1 FROM user_cards u WHERE u.user_uin=i.owner_uin AND u.card_id=i.card_id) LIMIT 1`)
      .get(),
    undefined,
  );
  const verificationStarted = performance.now();
  assert.equal(sqlite.pragma('integrity_check', { simple: true }), 'ok');
  assert.deepEqual(sqlite.pragma('foreign_key_check'), []);
  console.log(
    JSON.stringify({
      checkMs: Math.round(performance.now() - verificationStarted),
      pagesMiB: Math.round(
        (Number(sqlite.pragma('page_count', { simple: true })) * Number(sqlite.pragma('page_size', { simple: true }))) /
          2 ** 20,
      ),
      receiptsMiB: Math.round(
        Number(sqlite.prepare('SELECT sum(length(cast(result_json as blob))) FROM mutation_results').pluck().get()) /
          2 ** 20,
      ),
      commits: committed.size + (exchange?.commits ?? 0),
      issued: issued.size,
      instances,
      retired,
      exchange,
      completedGoals: goal
        ? sqlite
            .prepare('SELECT count(*) FROM user_achievements WHERE achievement_id = ?')
            .pluck()
            .get(completionGoalId)
        : undefined,
      accounting: 'ok',
      integrity: 'ok',
    }),
  );
} finally {
  streams.abort();
  await close();
}
