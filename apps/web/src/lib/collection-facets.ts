import { cardComposition, normalizeSearchTerm, sanitizeDisplayText, type CollectionCardItem } from '@hifuu/shared';
import { matchesBasics, matchesDetails, type CollectionFilters } from './collection-view.js';

function increment<K>(counts: Map<K, number>, value: K) {
  counts.set(value, (counts.get(value) ?? 0) + 1);
}

// Build the directory only for readers who use it. Card titles and historical
// bylines are search aliases, never keys for linking two accounts.
export function indexMembers(cards: readonly CollectionCardItem[]) {
  const members = new Map<string, { name: string; names: Set<string>; serial: number; extraNumber?: number }>();
  const occurrences = new Map<string, number>();
  for (const item of cards) {
    if (!item.owned) continue;
    const { card, ownerNames } = item;
    for (const [i, name] of ownerNames.entries()) {
      const id = i === 0 ? card.memberUin : card.coOwnerUins?.[i - 1];
      if (!id) continue;
      let person = members.get(id);
      if (!person) {
        person = { name, names: new Set([name]), serial: card.serial, extraNumber: card.extraNumber };
        members.set(id, person);
        increment(occurrences, name);
      }
      const printed = i === 0 && card.kind === 'character' ? card.name : card.inscription?.owners?.[i];
      if (printed) person.names.add(printed);
      if (i === 0 && item.characterAliases) for (const alias of item.characterAliases) person.names.add(alias);
    }
  }
  const people = Array.from(members, ([id, { name, names, serial, extraNumber }]) => ({
    id,
    name: sanitizeDisplayText(name),
    serial: (occurrences.get(name) ?? 0) > 1 ? serial : undefined,
    ...(extraNumber && { extraNumber }),
    aliases: Array.from(names, (alias) => ({ name: sanitizeDisplayText(alias), term: normalizeSearchTerm(alias) })),
  }));
  return new Map(people.map((person) => [person.id, person]));
}

// A candidate credit is an addition (AND). Dropdown options replace their
// own condition. Neither operation needs a sort or the reader's page order.
export function countChoices(
  cards: readonly CollectionCardItem[],
  filters: CollectionFilters,
  matches?: ReadonlyMap<number, string | null>,
) {
  const counts = {
    results: 0,
    members: new Map<string, number>(),
    pack: new Map<string, number>(),
    work: new Map<string, number>(),
    signers: new Map<string, number>(),
    fortune: new Map<string, number>(),
    year: new Map<string, number>(),
    month: new Map<string, number>(),
  };
  const d = filters.details;
  for (const item of cards) {
    if (!matchesBasics(item, filters, matches)) continue;
    const included = matchesDetails(item, d);
    if (included) counts.results++;
    if (!item.owned) {
      if (item.packHint && (included || matchesDetails(item, d, 'pack'))) increment(counts.pack, item.packHint);
      continue;
    }
    const { card, archiveDay, fortune } = item;
    if (included) {
      increment(counts.members, card.memberUin);
      if (card.coOwnerUins) for (const id of card.coOwnerUins) increment(counts.members, id);
    }
    if (included || (d.work && matchesDetails(item, d, 'work'))) increment(counts.work, cardComposition(card));
    if (included || (d.signers && matchesDetails(item, d, 'signers'))) {
      const n = 1 + (card.coOwnerUins?.length ?? 0);
      increment(counts.signers, String(n));
      if (n > 1) increment(counts.signers, 'many');
    }
    if (fortune && (included || (d.fortune && matchesDetails(item, d, 'fortune')))) increment(counts.fortune, fortune);
    if (archiveDay) {
      if (included || (d.year && matchesDetails(item, d, 'year'))) increment(counts.year, archiveDay.slice(0, 4));
      if (included || (d.month && matchesDetails(item, d, 'month'))) increment(counts.month, archiveDay.slice(5, 7));
    }
  }
  return counts;
}
