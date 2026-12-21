import {
  ACTIVE_CARD_SYSTEM,
  CARD_INSTANCE_CODE_LENGTH,
  CARD_INSTANCE_CODE_PREFIX,
  normalizeSearchTerm,
  formatCardInstanceCode,
  type CollectionSearchHit,
} from '@hifuu/shared';
import { and, between, eq, inArray, or, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { availableCardInstances, cardTemplates, members, userCards } from '../db/schema.js';
import { textSet } from '../db/text-set.js';
import {
  matchCopies,
  matchesPublicEntry,
  parseSearch,
  type SerialSelection,
  type Term,
} from './collection-search-terms.js';
import { publishedCardIndex } from './catalog-service.js';
import { DomainError } from '../errors.js';

const roles = new Map(
  Object.entries(ACTIVE_CARD_SYSTEM.roleSearchTerms ?? {}).map(([key, labels]) => [
    key,
    labels.map(normalizeSearchTerm),
  ]),
);
const kinds = new Map(ACTIVE_CARD_SYSTEM.kinds.map((kind) => [kind.id, kind.searchAliases.map(normalizeSearchTerm)]));
function serialFilter({ value, prefix }: SerialSelection) {
  const exact = eq(cardTemplates.serial, value);
  return prefix ? or(exact, between(cardTemplates.serial, ...prefix)) : exact;
}

// A full code has a unique index. For fragments, select only matching
// available copies, in the same per-card order used in the reader.
function loadMatchingCopies(userUin: string, terms: readonly Term[]) {
  const copies = new Map<string, string[]>();
  const candidates = terms.flatMap((term) => {
    const body = term.kind === 'code' ? term.suffix : term.kind === 'text' ? term.code : undefined;
    if (!body) return [];
    const { code } = availableCardInstances;
    return body.length === CARD_INSTANCE_CODE_LENGTH
      ? eq(code, formatCardInstanceCode(body))
      : sql`instr(substr(${code}, ${CARD_INSTANCE_CODE_PREFIX.length + 2}), ${body})`;
  });
  if (!candidates.length) return copies;
  const { cardId, code, ownerUin, createdAt } = availableCardInstances;
  const rows = db
    .select({ cardId, code })
    .from(availableCardInstances)
    .where(and(eq(ownerUin, userUin), or(...candidates)))
    .orderBy(cardId, createdAt, code)
    .all();
  for (const row of rows) {
    const group = copies.get(row.cardId);
    if (group) group.push(row.code);
    else copies.set(row.cardId, [row.code]);
  }
  return copies;
}

type SearchLabels = {
  revision: string;
  hints: ReadonlyMap<number, string>;
  authors: { uin: string; text: string }[];
  roles: ReadonlyMap<string, string[]>;
};

let cachedLabels: SearchLabels | undefined;

// Fold names and roles once per person instead of once per card. Current
// names are searchable even on a retired print with an older text index.
function searchLabels({ revision, data }: ReturnType<typeof publishedCardIndex>) {
  if (cachedLabels?.revision === revision) return cachedLabels;
  const hints = new Map<number, string>();
  for (const { card, unlockHint } of data.entries) {
    if (unlockHint) hints.set(card.serial, normalizeSearchTerm(unlockHint));
  }
  const roster = db
    .select({ uin: members.uin, displayName: members.displayName, role: members.role, bot: members.isBot })
    .from(members)
    .all();
  const authors = roster.map((member) => {
    const aliases = [...(roles.get(member.role) ?? []), ...(member.bot ? (roles.get('bot') ?? []) : [])];
    return { uin: member.uin, labels: aliases, text: normalizeSearchTerm([member.displayName, ...aliases].join(' ')) };
  });
  cachedLabels = { revision, authors, hints, roles: new Map(authors.map((author) => [author.uin, author.labels])) };
  return cachedLabels;
}

function textPredicate(terms: readonly Term[], roster: SearchLabels['authors'], copies: Map<string, string[]>) {
  const tests = terms
    .filter((term) => term.kind === 'text')
    .map((term) => {
      const authors = roster.filter((member) => member.text.includes(term.text)).map((member) => member.uin);
      const code = term.code && formatCardInstanceCode(term.code);
      const byCode = code && [...copies].find(([, values]) => values.includes(code))?.[0];
      return or(
        sql`instr(${cardTemplates.searchText}, ${term.text})`,
        authors.length ? inArray(cardTemplates.memberUin, textSet(authors)) : undefined,
        byCode ? eq(cardTemplates.id, byCode) : undefined,
        term.serial ? serialFilter(term.serial) : undefined,
      );
    });
  return and(...tests);
}

function matchingTags(terms: readonly Term[], authors: SearchLabels['roles']) {
  const required = terms.filter((term) => term.kind === 'tag');
  const groups = new Map<string, string[]>();
  return (row: { tagsJson: string; memberUin: string; kind: string }) => {
    let tags = groups.get(row.tagsJson);
    if (!tags) {
      tags = (JSON.parse(row.tagsJson) as string[]).map(normalizeSearchTerm);
      groups.set(row.tagsJson, tags);
    }
    const all = [...tags, ...(kinds.get(row.kind) ?? []), ...(authors.get(row.memberUin) ?? [])];
    return required.every((term) => all.some((tag) => tag.includes(term.text)));
  };
}

// One transaction covers the private matches and the public index. The
// database checks folded prose in place. No conversation crosses the boundary.
export function searchCollection(userUin: string, query: string) {
  const terms = parseSearch(query);
  if (terms.length > 12) throw new DomainError('INVALID_INPUT');
  const needsText = terms.some((term) => term.kind === 'text');
  const needsTags = terms.some((term) => term.kind === 'tag');
  const requiresCode = terms.some((term) => term.kind === 'code' && term.suffix);
  const serials = terms.filter((term) => term.kind === 'serial').map(({ serial }) => serialFilter(serial));
  const requiresHint = terms.some((term) => term.kind === 'text' && !term.serial);
  const ownedOnly = needsTags || terms.some((term) => term.kind === 'code');
  return db.transaction((tx) => {
    const index = publishedCardIndex();
    const {
      revision,
      data: { entries },
    } = index;
    const result: CollectionSearchHit[] = [];
    if (!terms.length) return { revision, matches: result };
    const instances = loadMatchingCopies(userUin, terms);
    if (requiresCode && !instances.size) return { revision, matches: result };
    const directory = needsText || needsTags ? searchLabels(index) : undefined;
    const matchTags = needsTags && directory ? matchingTags(terms, directory.roles) : undefined;
    const matchesText = textPredicate(terms, directory?.authors ?? [], instances);
    // Keep each owned serial even when its private text misses. In the
    // second pass an unlocked card must never match via its former hint.
    const rows = tx
      .select({
        serial: cardTemplates.serial,
        id: userCards.cardId,
        matchesText: matchesText ?? sql<number>`1`,
        ...(needsTags
          ? {
              labels: {
                tagsJson: cardTemplates.tagsJson,
                memberUin: cardTemplates.memberUin,
                kind: cardTemplates.kind,
              },
            }
          : {}),
      })
      .from(userCards)
      .innerJoin(cardTemplates, eq(userCards.cardId, cardTemplates.id))
      .where(
        and(
          eq(userCards.userUin, userUin),
          ...serials,
          requiresCode ? inArray(userCards.cardId, textSet([...instances.keys()])) : undefined,
        ),
      )
      .all();
    const owned = new Set<number>();
    for (const row of rows) {
      if (!ownedOnly) owned.add(row.serial);
      if (!row.matchesText || (row.labels && matchTags && !matchTags(row.labels))) continue;
      const match = matchCopies(terms, row.serial, instances.get(row.id) ?? []);
      if (match) result.push(match);
    }
    if (ownedOnly) return { revision, matches: result };
    for (const { card } of entries) {
      if (owned.has(card.serial)) continue;
      const hint = directory?.hints.get(card.serial);
      if (requiresHint && !hint) continue;
      if (matchesPublicEntry(terms, card.serial, hint)) result.push({ serial: card.serial, matchedInstanceCode: null });
    }
    return { revision, matches: result };
  });
}
