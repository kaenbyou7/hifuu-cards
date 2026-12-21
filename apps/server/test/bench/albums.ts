import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Agent, request, type IncomingMessage } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { JSON_BYTES_HEADER, MAX_CARDS_PER_PACK, type ApiResponses } from '@hifuu/shared';
import { benchmarkScale, flag, scaleOptions, serveScaleFixture, startingPacks } from './scale-fixture.js';
import { prepareAlbumSearch } from './album-search.js';
import { headerTimings, times, type Player } from './scale-http.js';

// Isolate album inventory from the other startup reads. One player
// keeps using the game during the burst.
const { values } = parseArgs({ options: { ...scaleOptions, 'all-cards': flag, search: flag } });
const scale = benchmarkScale(values);
const unique = values['all-cards'] ? scale.cards : scale.unique;
const concurrent = Math.min(scale.concurrent - 1, Math.floor(1_200_000 / unique));
const size = { ...scale, players: concurrent + 1, unique, concurrent };
const fixture = await serveScaleFixture(size, MAX_CARDS_PER_PACK);
const { players, origin, sqlite, close } = fixture;
const readers = players.slice(0, concurrent);
const current = players[concurrent]!;
const probeDelayMs = scale.cards < 10_000 ? 25 : 250;
const keepAlive = new Agent({ keepAlive: true, maxSockets: 1 });

function headers(p: Player) {
  return { cookie: p.cookie, 'X-Expected-User': encodeURIComponent(p.uin) };
}

// Use independent connections so a queue on the load generator does not
// masquerade as server latency. Only the existing player's check reuses a socket.
async function control(draw: boolean) {
  const start = performance.now();
  const body = draw
    ? JSON.stringify({
        packId: 'base',
        count: 1,
        expectedUserUin: current.uin,
        intent: 'submit',
        requestId: randomUUID(),
      })
    : undefined;
  let reused = false;
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    const req = request(
      origin + (draw ? '/api/gacha/open' : '/api/auth/me'),
      {
        method: draw ? 'POST' : 'GET',
        agent: draw ? false : keepAlive,
        headers: { ...headers(current), 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(90_000),
      },
      resolve,
    );
    req.on('error', reject);
    req.end(body);
    reused = req.reusedSocket;
  });
  const parts: Buffer[] = [];
  for await (const part of response) parts.push(part);
  const ms = Math.round(performance.now() - start);
  assert.equal(response.statusCode, 200);
  const { data } = JSON.parse(Buffer.concat(parts).toString());
  assert.equal(data.user.uin, current.uin);
  if (draw) assert.equal(data.cards.length, MAX_CARDS_PER_PACK);
  return { ms, reused };
}

async function burst(round: number) {
  await control(false);
  const headersMs: number[] = [],
    deliveredMs: number[] = [];
  const inventory = async (p: Player, i: number) => {
    const start = performance.now();
    const res = await fetch(`${origin}/api/collection`, {
      headers: { ...headers(p), 'accept-encoding': 'br, gzip, deflate' },
      signal: AbortSignal.timeout(90_000),
    });
    headersMs.push(performance.now() - start);
    const bytes = await res.bytes();
    deliveredMs.push(performance.now() - start);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-encoding'), 'gzip');
    assert.equal(bytes.length, Number(res.headers.get(JSON_BYTES_HEADER)));
    if (i === 0 || i === concurrent - 1) {
      const item: ApiResponses['collection'] = JSON.parse(new TextDecoder().decode(bytes)).data;
      assert.equal(item.cards.length, unique);
      assert.ok(item.cards.every((c) => c.quantity === 2));
    }
  };
  const during = async () => {
    await delay(probeDelayMs);
    const inFlight = concurrent - deliveredMs.length;
    const [existing, fresh] = await Promise.all([control(false), control(true)]);
    assert.ok(existing.reused && !fresh.reused);
    return { probeDelayMs, inFlight, existing, fresh };
  };
  const [, probe] = await Promise.all([Promise.all(readers.map(inventory)), during()]);
  console.log(
    JSON.stringify({
      round,
      ...headerTimings(headersMs),
      deliveredMs: times(deliveredMs),
      ...probe,
    }),
  );
}

try {
  const search = values.search ? prepareAlbumSearch(fixture, readers) : undefined;
  await burst(1);
  await burst(2);
  await search?.();
  const balance = sqlite.prepare("SELECT quantity FROM user_packs WHERE user_uin=? AND pack_id='base'").pluck();
  assert.equal(balance.get(current.uin), startingPacks - 2);
  assert.deepEqual(sqlite.pragma('foreign_key_check'), []);
} finally {
  keepAlive.destroy();
  await close();
}
