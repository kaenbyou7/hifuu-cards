import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assembleCollection, responses } from '@hifuu/shared';

const indexRevision = 'a'.repeat(64);
const revision = 'b'.repeat(64);
const index = responses.collectionIndex.parse({
  indexRevision,
  entries: [
    { card: { serial: 1, kind: 'character', rarity: 'E' } },
    { card: { serial: 3, kind: 'character', rarity: 'H' }, unlockHint: '星空' },
  ],
});
const inventory = responses.collection.parse({
  revision,
  indexRevision,
  printCursor: `1.${revision}`,
  rates: [0.5, 0.25],
  cards: [
    {
      card: {
        ...index.entries[0]!.card,
        id: 'print-1',
        name: '星图',
        isMemberCard: false,
        memberUin: 'owner',
        summary: '',
        avatarUrl: null,
        mediaUrl: null,
        appearance: {},
      },
      ownerNames: ['群友'],
      quantity: 2,
      isFavorite: false,
      firstObtainedAt: 1,
    },
  ],
});
const holding = inventory.cards[0]!;
const stock = { serial: 1, quantity: 2, isFavorite: false };
const retained = { from: inventory.printCursor, stock: [stock] };
const delta = { ...inventory, cards: [], retained };

test('retained prints reuse unchanged rows, update only changed data and keep locked cards redacted', () => {
  const base = assembleCollection(index, inventory);
  assert.ok(base);
  const same = assembleCollection(index, delta, base);
  assert.ok(same);
  assert.equal(same.cards[0], base.cards[0]);
  assert.equal(same.cards[1], base.cards[1]);
  assert.deepEqual(same.cards[1], {
    ...index.entries[1],
    owned: false,
    quantity: 0,
    isFavorite: false,
    firstObtainedAt: null,
    ownershipRate: 0.25,
  });
  const changed = assembleCollection(
    index,
    { ...delta, retained: { ...retained, stock: [{ ...stock, quantity: 1, isFavorite: true }] } },
    base,
  );
  assert.deepEqual(changed?.cards[0], { ...base.cards[0], quantity: 1, isFavorite: true });
  assert.equal(base.cards[0]?.quantity, 2);
  const updated = assembleCollection(index, { ...delta, rates: [0.75, 0] }, base);
  assert.ok(updated);
  assert.deepEqual(
    updated.cards.map(({ ownershipRate }) => ownershipRate),
    [0.75, 0],
  );
  assert.notEqual(updated.cards[1], base.cards[1]);
});

test('retired editions sort by serial and a mixed, duplicated or stale snapshot fails as a whole', () => {
  const retired = {
    ...holding,
    card: { ...holding.card, id: 'old', serial: 2 },
    offIndex: { active: false, rate: 0.75 },
  };
  const base = assembleCollection(index, { ...inventory, cards: [holding, retired] });
  assert.ok(base);
  assert.deepEqual(
    base.cards.map(({ card }) => card.serial),
    [1, 2, 3],
  );
  assert.equal(base.cards[1]?.archived, true);
  assert.equal(base.cards[1]?.ownershipRate, 0.75);
  assert.equal(assembleCollection(index, delta), null);
  for (const invalid of [
    { ...inventory, indexRevision: revision },
    { ...inventory, rates: [0] },
    { ...inventory, printCursor: `2.${revision}` },
    { ...inventory, cards: [holding, holding] },
    { ...inventory, cards: [holding, { ...retired, card: { ...retired.card, serial: 3 } }] },
    { ...inventory, cards: [{ ...holding, card: { ...holding.card, serial: 4 } }] },
    { ...inventory, cards: [{ ...holding, card: { ...holding.card, rarity: 'H' as const } }] },
    { ...delta, revision: indexRevision },
    { ...delta, retained: { ...retained, from: `1.${indexRevision}` } },
    { ...delta, retained: { ...retained, stock: [stock, stock] } },
    { ...delta, retained: { ...retained, stock: [{ ...stock, serial: 2 }] } },
    { ...delta, cards: [holding] },
  ])
    assert.equal(assembleCollection(index, invalid, base), null);
  assert.equal(assembleCollection({ ...index, entries: index.entries.toReversed() }, inventory), null);
});

test('an active extra belongs only to its owner and stays outside the retained prefix', () => {
  const extra = { ...holding, card: { ...holding.card, id: 'reply', serial: 4, extraNumber: 1 }, quantity: 1 };
  const offIndex = { active: true, rate: 0.5 };
  const reply = { ...extra, offIndex };
  const base = assembleCollection(index, { ...inventory, cards: [holding, reply] });
  assert.ok(base);
  assert.equal(base.cards.at(-1)?.archived, undefined);
  assert.equal(base.cards.at(-1)?.ownershipRate, 0.5);
  assert.deepEqual(assembleCollection(index, { ...delta, cards: [reply] }, base), base);
  const archived = assembleCollection(
    index,
    { ...delta, cards: [{ ...extra, offIndex: { ...offIndex, active: false } }] },
    base,
  );
  assert.equal(archived?.cards.at(-1)?.archived, true);
  assert.equal(assembleCollection(index, { ...inventory, cards: [holding, extra] }), null);
  assert.equal(assembleCollection(index, { ...inventory, cards: [{ ...holding, offIndex }] }), null);
});

test('a missing credit label cannot shift another member onto a print', () => {
  const invalid = { ...holding, card: { ...holding.card, coOwnerUins: ['second'] } };
  assert.equal(responses.collection.safeParse({ ...inventory, cards: [invalid] }).success, false);
  assert.equal(
    responses.collection.safeParse({ ...inventory, cards: [{ ...invalid, ownerNames: ['甲', '乙'] }] }).success,
    true,
  );
});
