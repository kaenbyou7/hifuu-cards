import {
  cardComposition,
  getRarityTier,
  type Composition,
  type CollectionCardItem,
  type IconName,
  type Rarity,
} from '@hifuu/shared';
import type { MessageKey } from '../i18n/catalog.js';

type Direction = 'asc' | 'desc';

export const SORT_OPTIONS = [
  { id: 'serial', dir: 'asc', message: 'collection.sort.serial', icon: 'tag' },
  { id: 'rarity', dir: 'desc', message: 'collection.sort.rarity', icon: 'diamond' },
  { id: 'firstObtainedAt', dir: 'desc', message: 'collection.sort.obtained', icon: 'history' },
  { id: 'archiveDay', dir: 'desc', message: 'collection.sort.recorded', icon: 'history_edu' },
  { id: 'quantity', dir: 'desc', message: 'collection.sort.quantity', icon: 'layers' },
  { id: 'ownershipRate', dir: 'desc', message: 'collection.sort.ownership', icon: 'percent' },
] as const satisfies ReadonlyArray<{ id: string; dir: Direction; message: MessageKey; icon: IconName }>;

export interface SortState {
  by: (typeof SORT_OPTIONS)[number];
  dir: Direction;
  pinFavorites: boolean;
}

const SORT_KEY = 'hifuu_collection_sort_v1';
export const DEFAULT_SORT: SortState = { by: SORT_OPTIONS[0], dir: SORT_OPTIONS[0].dir, pinFavorites: false };

export function loadPersistedSort(): SortState {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(SORT_KEY) ?? 'null');
    if (!saved || typeof saved !== 'object' || !('by' in saved) || !('dir' in saved) || !('pinFavorites' in saved))
      return DEFAULT_SORT;
    const option = SORT_OPTIONS.find(({ id }) => id === saved.by);
    const { dir, pinFavorites } = saved;
    if (!option || (dir !== 'asc' && dir !== 'desc') || typeof pinFavorites !== 'boolean') return DEFAULT_SORT;
    return { by: option, dir, pinFavorites };
  } catch {
    return DEFAULT_SORT;
  }
}

export function savePersistedSort(sort: SortState) {
  try {
    window.localStorage.setItem(SORT_KEY, JSON.stringify({ ...sort, by: sort.by.id }));
  } catch {
    // Sorting still works for this visit when storage is unavailable.
  }
}

export interface CollectionEntry {
  item: CollectionCardItem;
  matchedInstanceCode: string | null;
}

export interface AlbumDetails {
  from: string;
  to: string;
  members: readonly string[];
  signers: string;
  work: Composition | '';
  fortune: string;
  year: string;
  month: string;
  pack: string;
}

export const EMPTY_DETAILS: AlbumDetails = {
  from: '',
  to: '',
  members: [],
  signers: '',
  work: '',
  fortune: '',
  year: '',
  month: '',
  pack: '',
};

export interface CollectionFilters {
  kinds: readonly string[];
  rarities: readonly Rarity[];
  ownership: 'all' | 'owned' | 'locked';
  favorites: boolean;
  duplicates: boolean;
  extras: boolean;
  details: AlbumDetails;
}
export const NO_FILTERS: CollectionFilters = {
  kinds: [],
  rarities: [],
  ownership: 'all',
  favorites: false,
  duplicates: false,
  extras: false,
  details: EMPTY_DETAILS,
};

// A pack hint disappears after unlock. Private filters cannot match a locked
// card. Keep the shared serial range when crossing this boundary.
export function setOwnership(filters: CollectionFilters, ownership: CollectionFilters['ownership']): CollectionFilters {
  const { from, to } = filters.details;
  if (ownership === 'locked')
    return {
      ...filters,
      ownership,
      favorites: false,
      duplicates: false,
      extras: false,
      details: { ...EMPTY_DETAILS, from, to },
    };
  return { ...filters, ownership, details: { ...filters.details, pack: '' } };
}

const validSerial = (s: string) => !s || (/^\d+$/.test(s) && Number.isSafeInteger(Number(s)) && Number(s) > 0);

export function validSerialRange({ from, to }: AlbumDetails) {
  return validSerial(from) && validSerial(to) && (!from || !to || Number(from) <= Number(to));
}

interface Criteria {
  filters: CollectionFilters;
  sort: SortState;
  matches?: ReadonlyMap<number, string | null>;
}

type Owned = Extract<CollectionCardItem, { owned: true }>;

// Kept across searches and page turns. A link can point outside the current
// filters, and a favorite can leave its filtered list while still being read.
export function indexHoldings(cards: readonly CollectionCardItem[]) {
  const owned: Owned[] = [];
  const byId = new Map<string, Owned>();
  const pairs: Owned['card'][] = [];
  let hasArchived = false;
  let hasExtras = false;
  let hasFavorites = false;
  for (const item of cards) {
    if (!item.owned) continue;
    owned.push(item);
    byId.set(item.card.id, item);
    if (item.card.appearance.panorama) pairs.push(item.card);
    if (item.archived) hasArchived = true;
    if (item.card.extraNumber) hasExtras = true;
    if (item.isFavorite) hasFavorites = true;
  }
  return { owned, byId, pairs, hasArchived, hasFavorites, hasExtras };
}

// Undated cards stay at the end in either direction.
function chronological(a: string | number | null | undefined, b: string | number | null | undefined, dir: number) {
  if (a == null || b == null) return Number(a == null) - Number(b == null);
  return a === b ? 0 : a < b ? -dir : dir;
}

function compare(a: CollectionCardItem, b: CollectionCardItem, sort: SortState) {
  if (sort.pinFavorites && a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
  const dir = sort.dir === 'asc' ? 1 : -1;
  const serial = a.card.serial - b.card.serial;
  switch (sort.by.id) {
    case 'serial':
      return serial * dir;
    case 'firstObtainedAt':
      return chronological(a.firstObtainedAt, b.firstObtainedAt, dir) || serial;
    case 'archiveDay':
      return chronological(a.owned ? a.archiveDay : null, b.owned ? b.archiveDay : null, dir) || serial;
    case 'rarity':
      return (getRarityTier(a.card.rarity) - getRarityTier(b.card.rarity)) * dir || serial;
    case 'quantity':
      return (a.quantity - b.quantity) * dir || getRarityTier(b.card.rarity) - getRarityTier(a.card.rarity) || serial;
    case 'ownershipRate':
      return (a.ownershipRate - b.ownershipRate) * dir || serial;
  }
}

export function matchesBasics(item: CollectionCardItem, filters: CollectionFilters, matches?: Criteria['matches']) {
  const { kinds, rarities, ownership, favorites, duplicates, details } = filters;
  if (ownership === 'owned' && !item.owned) return false;
  if (ownership === 'locked' && item.owned) return false;
  if (favorites && !item.isFavorite) return false;
  if (filters.extras && (!item.owned || !item.card.extraNumber)) return false;
  if (duplicates && item.quantity < 2) return false;
  const { kind, rarity, serial } = item.card;
  if (kinds.length && !kinds.includes(kind)) return false;
  if (rarities.length && !rarities.includes(rarity)) return false;
  if (details.from && serial < Number(details.from)) return false;
  if (details.to && serial > Number(details.to)) return false;
  return !matches || matches.has(serial);
}

// In the dialog each option counts the results of replacing just that
// constraint. The actual grid applies every constraint, including all credits.
export function matchesDetails(item: CollectionCardItem, d: AlbumDetails, except?: keyof AlbumDetails) {
  if (!item.owned)
    return (
      !(d.members.length || d.signers || d.work || d.fortune || d.year || d.month) &&
      (except === 'pack' || !d.pack || item.packHint === d.pack)
    );
  if (d.pack) return false;
  if (d.work && except !== 'work' && cardComposition(item.card) !== d.work) return false;
  if (d.fortune && except !== 'fortune' && item.fortune !== d.fortune) return false;
  if (d.year && except !== 'year' && item.archiveDay?.slice(0, 4) !== d.year) return false;
  if (d.month && except !== 'month' && item.archiveDay?.slice(5, 7) !== d.month) return false;
  const { memberUin, coOwnerUins } = item.card;
  const size = 1 + (coOwnerUins?.length ?? 0);
  if (d.signers && except !== 'signers' && (d.signers === 'many' ? size < 2 : size !== Number(d.signers))) return false;
  for (const id of d.members) if (id !== memberUin && !coOwnerUins?.includes(id)) return false;
  return true;
}

// assembleCollection supplies a strictly increasing serial order, including retired prints.
export function selectCollection(cards: readonly CollectionCardItem[], { filters, sort, matches }: Criteria) {
  const entries: CollectionEntry[] = [];
  for (const item of cards) {
    if (!matchesBasics(item, filters, matches) || !matchesDetails(item, filters.details)) continue;
    const matched = matches?.get(item.card.serial);
    entries.push({ item, matchedInstanceCode: matched ?? null });
  }
  if (sort.by.id === 'serial' && !sort.pinFavorites) {
    if (sort.dir === 'desc') entries.reverse();
  } else {
    entries.sort((a, b) => compare(a.item, b.item, sort));
  }
  const sequence: string[] = [];
  for (const entry of entries) if (entry.item.owned) sequence.push(entry.item.card.id);
  return { entries, sequence };
}
