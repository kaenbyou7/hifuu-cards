import type { ApiResponses } from './responses.js';

type Index = ApiResponses['collectionIndex'];
type Inventory = ApiResponses['collection'];
type Holding = Omit<Inventory['cards'][number], 'offIndex'>;
type Unlocked = Extract<CollectionCardItem, { owned: true }>;
export type CollectionCardItem = { ownershipRate: number; archived?: true } & (
  | (Holding & { owned: true })
  | (Index['entries'][number] & { owned: false; quantity: 0; isFavorite: false; firstObtainedAt: null })
);

export const COLLECTION_BASE_HEADER = 'X-Collection-Base';
export type CollectionSnapshot = { revision: string; printCursor: string; cards: CollectionCardItem[] };

// The public list is immutable for an indexRevision. Its position (never the
// displayed serial or a database rowid) is the key for each ownership rate.
// Only the reader's own holdings may add print details or retired editions.
// Serial numbers are unique within a snapshot. The index revision covers the
// private ID at every position, including locked cards whose IDs never travel.
export function assembleCollection(
  index: Index,
  inventory: Inventory,
  base?: CollectionSnapshot,
): CollectionSnapshot | null {
  if (inventory.indexRevision !== index.indexRevision || inventory.rates.length !== index.entries.length) return null;
  const owned = new Map<number, Holding | Unlocked>();
  const seen = new Set<string>();
  const privateItems: CollectionCardItem[] = [];
  const retained = inventory.retained;
  if (retained) {
    if (!base || base.printCursor !== retained.from || base.revision !== inventory.revision) return null;
    const previous = new Map<number, Unlocked>();
    for (const item of base.cards)
      if (item.owned && !item.archived && !item.card.extraNumber) previous.set(item.card.serial, item);
    if (previous.size !== retained.stock.length) return null;
    for (const { serial, quantity, isFavorite } of retained.stock) {
      const item = previous.get(serial);
      if (!item || seen.has(item.card.id)) return null;
      seen.add(item.card.id);
      owned.set(
        serial,
        item.quantity === quantity && item.isFavorite === isFavorite ? item : { ...item, quantity, isFavorite },
      );
    }
  }
  for (const holding of inventory.cards) {
    if (seen.has(holding.card.id) || owned.has(holding.card.serial)) return null;
    seen.add(holding.card.id);
    if (!holding.offIndex) {
      if (holding.card.extraNumber !== undefined) return null;
      owned.set(holding.card.serial, holding);
    } else {
      const { offIndex, ...edition } = holding;
      if (offIndex.active && !edition.card.extraNumber) return null;
      privateItems.push({
        ...edition,
        owned: true,
        ...(!offIndex.active && { archived: true as const }),
        ownershipRate: offIndex.rate,
      });
    }
  }
  if (!inventory.printCursor.startsWith(`${owned.size}.`)) return null;
  const cards: CollectionCardItem[] = [];
  let previous = 0;
  let matched = 0;
  for (const [position, entry] of index.entries.entries()) {
    const { serial, kind, rarity } = entry.card;
    if (serial <= previous) return null;
    previous = serial;
    const holding = owned.get(serial);
    const ownershipRate = inventory.rates[position];
    if (ownershipRate === undefined) return null;
    if (holding) {
      if (holding.card.rarity !== rarity || holding.card.kind !== kind) return null;
      matched++;
      cards.push(
        'owned' in holding && holding.ownershipRate === ownershipRate
          ? holding
          : { ...holding, owned: true, ownershipRate },
      );
    } else {
      // A retained index shares the card object. A new hint, a change of
      // position or an updated rate always gets a new entry.
      const old = base?.cards[position];
      cards.push(
        old &&
          !old.owned &&
          old.card === entry.card &&
          old.unlockHint === entry.unlockHint &&
          old.packHint === entry.packHint &&
          old.ownershipRate === ownershipRate
          ? old
          : { ...entry, owned: false, quantity: 0, isFavorite: false, firstObtainedAt: null, ownershipRate },
      );
    }
  }
  if (matched !== owned.size) return null;
  if (privateItems.length) {
    for (const item of privateItems) cards.push(item);
    cards.sort((a, b) => a.card.serial - b.card.serial);
    if (cards.some(({ card }, i) => cards[i - 1]?.card.serial === card.serial)) return null;
  }
  return { revision: inventory.revision, printCursor: inventory.printCursor, cards };
}
