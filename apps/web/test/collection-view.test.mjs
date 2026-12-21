import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_SORT,
  indexHoldings,
  loadPersistedSort,
  NO_FILTERS,
  savePersistedSort,
  selectCollection,
  setOwnership,
  validSerialRange,
  SORT_OPTIONS,
} from '../src/lib/collection-view.ts';

function edition(serial, rarity, quantity, ownershipRate, isFavorite = false) {
  const owned = quantity > 0;
  return {
    card: {
      serial,
      rarity,
      kind: serial % 2 ? 'character' : 'spell',
      id: owned ? `c${serial}` : undefined,
      appearance: {},
    },
    quantity,
    owned,
    ownershipRate,
    isFavorite,
  };
}

const cards = [
  edition(1, 'H', 0, 0.1),
  edition(2, 'L', 2, 0.7),
  edition(3, 'N', 3, 0.2, true),
  edition(4, 'L', 1, 0.2),
  { ...edition(5, 'E', 2, 0.1), archived: true },
];

function order(by, dir, pinFavorites = false) {
  const option = SORT_OPTIONS.find((item) => item.id === by);
  return { by: option, dir: dir ?? option.dir, pinFavorites };
}

test('all sort modes have deterministic tie breaks and pinning does not reverse the favorite group', () => {
  const show = (by, dir, pin) => {
    const { entries } = selectCollection(cards, { sort: order(by, dir, pin), filters: NO_FILTERS });
    return entries.map(({ item }) => item.card.serial);
  };
  assert.deepEqual(show('serial'), [1, 2, 3, 4, 5]);
  assert.deepEqual(show('serial', 'desc'), [5, 4, 3, 2, 1]);
  assert.deepEqual(show('rarity'), [2, 4, 1, 3, 5]);
  assert.deepEqual(show('rarity', 'asc'), [5, 3, 1, 2, 4]);
  assert.deepEqual(show('quantity'), [3, 2, 5, 4, 1]);
  assert.deepEqual(show('quantity', 'asc'), [1, 4, 2, 5, 3]);
  assert.deepEqual(show('ownershipRate'), [2, 3, 4, 1, 5]);
  assert.deepEqual(show('ownershipRate', 'asc', true), [3, 1, 5, 4, 2]);
  assert.deepEqual(show('serial', 'desc', true), [3, 5, 4, 2, 1]);
  assert.deepEqual(
    cards.map((item) => item.card.serial),
    [1, 2, 3, 4, 5],
  );
});

test('a search distinguishes absent matches from hits without a copy and only pages through visible owned cards', () => {
  const matches = new Map([
    [1, null],
    [2, 'HF-ABCDE2'],
    [5, null],
  ]);
  const show = (filters) =>
    selectCollection(cards, { sort: DEFAULT_SORT, filters: { ...NO_FILTERS, ...filters }, matches });
  const view = show({});
  assert.deepEqual(
    view.entries.map(({ matchedInstanceCode }) => matchedInstanceCode),
    [null, 'HF-ABCDE2', null],
  );
  assert.deepEqual(view.sequence, ['c2', 'c5']);
  assert.equal(show({ ownership: 'locked' }).entries.length, 1);
  assert.deepEqual(show({ ownership: 'locked' }).sequence, []);
  assert.deepEqual(show({ ownership: 'owned', kinds: ['character'], rarities: ['E'] }).sequence, ['c5']);
  assert.deepEqual(show({ favorites: true }).entries, []);
  const album = indexHoldings(cards);
  assert.equal(album.hasArchived, true);
  assert.equal(album.hasFavorites, true);
  assert.equal(album.byId.size, 4);
  assert.equal(album.byId.get('c3'), cards[2]);
  assert.equal(album.byId.has('c1'), false);
});

test('only current sort preferences are restored and blocked storage does not disable sorting', (t) => {
  const storage = new Map();
  globalThis.window = {
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  };
  t.after(() => {
    delete globalThis.window;
  });
  const sort = order('ownershipRate', 'asc', true);
  savePersistedSort(sort);
  assert.deepEqual(loadPersistedSort(), sort);
  const [[key, raw]] = storage;
  assert.deepEqual(JSON.parse(raw), { by: 'ownershipRate', dir: 'asc', pinFavorites: true });
  for (const value of [
    'bad-json',
    'null',
    JSON.stringify({ cards: JSON.parse(raw) }),
    JSON.stringify({ ...JSON.parse(raw), by: 'other' }),
  ]) {
    storage.set(key, value);
    assert.deepEqual(loadPersistedSort(), DEFAULT_SORT);
  }
  Object.defineProperty(window, 'localStorage', {
    get() {
      throw new Error('Blocked');
    },
  });
  savePersistedSort(sort);
  assert.deepEqual(loadPersistedSort(), DEFAULT_SORT);
});

test('the same card must credit all selected members and meet the date, design, slip and serial constraints', () => {
  const [locked, pair, solo, other, retired] = cards.map((item) => structuredClone(item));
  locked.packHint = '线索';
  for (const item of [pair, solo, other, retired]) {
    item.card.memberUin = 'A';
    item.archiveDay = '2024-09-09';
    item.fortune = '还签吉';
  }
  pair.card.coOwnerUins = ['B'];
  other.card.coOwnerUins = ['C', 'B'];
  other.card.appearance.composition = 'th06nc';
  retired.card.memberUin = 'B';
  const catalog = [locked, pair, solo, other, retired];
  const show = (d, stock = {}) =>
    selectCollection(catalog, {
      sort: DEFAULT_SORT,
      filters: { ...NO_FILTERS, ...stock, details: { ...NO_FILTERS.details, ...d } },
    }).entries.map(({ item }) => item.card.serial);
  assert.deepEqual(show({ from: '001', to: '0003' }), [1, 2, 3]);
  assert.deepEqual(show({ pack: '线索' }), [1]);
  assert.deepEqual(show({ members: ['B'] }), [2, 4, 5]);
  assert.deepEqual(show({ members: ['A', 'B'], signers: 'many' }), [2, 4]);
  const shared = { year: '2024', month: '09', members: ['B', 'A'], fortune: '还签吉' };
  assert.deepEqual(show({ ...shared, signers: '2', work: 'th08' }), [2]);
  assert.deepEqual(show({ ...shared, work: 'th06nc' }), [4]);
  assert.deepEqual(show({ ...shared, work: 'th06' }), []);
  assert.deepEqual(show({ ...shared, year: '2026' }), []);
  assert.deepEqual(show({ ...shared, month: '10' }), []);
  assert.deepEqual(show({ ...shared, fortune: '吉' }), []);
  assert.deepEqual(show({}, { duplicates: true }), [2, 3, 5]);
  assert.deepEqual(show({}, { duplicates: true, favorites: true }), [3]);
  assert.deepEqual(show({ signers: '1' }), [3, 5]);
  const details = { ...NO_FILTERS.details, ...shared, from: '2' };
  const missing = setOwnership({ ...NO_FILTERS, details, favorites: true, duplicates: true }, 'locked');
  assert.deepEqual(missing, { ...NO_FILTERS, ownership: 'locked', details: { ...NO_FILTERS.details, from: '2' } });
  assert.equal(setOwnership({ ...missing, details: { ...missing.details, pack: '线索' } }, 'owned').details.pack, '');
});

test('serial bounds reject inversions and non-integers without a fixed digit limit for card numbers', () => {
  for (const [from, to] of [
    ['', ''],
    ['10001', ''],
    ['0004', '004'],
    ['', '11999'],
  ]) {
    assert.equal(validSerialRange({ from, to }), true);
  }
  for (const [from, to] of [
    ['5', '04'],
    ['0', ''],
    ['1.1', ''],
    ['', '1e4'],
    ['9007199254740992', ''],
  ]) {
    assert.equal(validSerialRange({ from, to }), false);
  }
});

test('first acquisition and archival date are independent, with undisclosed or missing dates last', () => {
  const editions = cards.map((card, i) => ({
    ...card,
    firstObtainedAt: [null, 300, 100, 200, 100][i],
    archiveDay: [undefined, '2023-12-31', undefined, '2024-01-01', '2024-01-01'][i],
  }));
  const show = (by, dir) =>
    selectCollection(editions, { sort: order(by, dir), filters: NO_FILTERS }).entries.map(
      ({ item }) => item.card.serial,
    );
  assert.deepEqual(show('firstObtainedAt'), [2, 4, 3, 5, 1]);
  assert.deepEqual(show('firstObtainedAt', 'asc'), [3, 5, 4, 2, 1]);
  assert.deepEqual(show('archiveDay'), [4, 5, 2, 1, 3]);
  assert.deepEqual(show('archiveDay', 'asc'), [2, 4, 5, 1, 3]);
});
