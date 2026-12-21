import { publishedRegularCard } from '../db/card-scope.js';
import {
  ARCHIVE_TIME_ZONE,
  type CardExtra,
  touhouArchiveSchema,
  getPrintExcerpt,
  PRINT_EXCERPT_UNITS,
  type CardTemplateDTO,
  type CollectionCardSummary,
  type PulledCardResult,
  type ApiResponses,
} from '@hifuu/shared';
import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { packHintsBySerial } from '../db/pack-catalog.js';
import { publishedMedia, type MediaLookup } from '../db/media.js';
import { textSet } from '../db/text-set.js';
import { cardTemplates, catalog, members } from '../db/schema.js';

type CardRow = typeof cardTemplates.$inferSelect;
type Archive = ReturnType<typeof touhouArchiveSchema.parse>;
type PrintLine = 'zunTitle' | 'ability' | 'profileBio' | 'spellPrefix' | 'quoteText';
type PrintFields = Partial<Record<PrintLine, string | null>>;

function coOwners(row: Pick<CardRow, 'coOwnerUinsJson'>): string[] {
  return JSON.parse(row.coOwnerUinsJson) as string[];
}

export function getCardOwnerUins(row: Pick<CardRow, 'coOwnerUinsJson' | 'memberUin'>): string[] {
  return [row.memberUin, ...coOwners(row)];
}

function readRoster(ids: string[]) {
  const roster = db
    .select({ uin: members.uin, name: members.displayName, avatarPath: members.avatarPath })
    .from(members)
    .where(inArray(members.uin, textSet(ids)))
    .all();
  return new Map(roster.map((member) => [member.uin, member]));
}

function resolveOwners(
  order: string[],
  roster: ReturnType<typeof readRoster>,
  aliases: Archive['ownerAliases'] | null,
) {
  const byId = new Map(aliases?.map((entry) => [entry.uin, entry]));
  return order.map((uin) => {
    const member = roster.get(uin);
    if (!member) throw new Error('Unknown card owner');
    const alias = byId.get(uin);
    return {
      uin,
      rosterName: member.name,
      name: alias?.name ?? member.name,
      avatarPath: alias?.avatarPath ?? member.avatarPath,
    };
  });
}

export function mapCardRowToDTO(row: CardRow): CardTemplateDTO {
  const { ownerAliases, dialogue, ...archive } = touhouArchiveSchema.parse(JSON.parse(row.archiveJson));
  const lookup = publishedMedia();
  const order = getCardOwnerUins(row);
  const owners = resolveOwners(order, readRoster(order), ownerAliases);
  return {
    ...summarizeOwnedCard(row, archive, owners, lookup),
    score: row.score,
    tags: JSON.parse(row.tagsJson) as string[],
    eventId: row.eventId ?? undefined,
    archive: {
      ...archive,
      owners: owners.map(({ uin, name, avatarPath }) => ({
        uin,
        name,
        avatarUrl: lookup('avatars', avatarPath)?.url ?? null,
      })),
      dialogue: dialogue?.map(({ sender, text, time, isHighlight, avatarPath }) => ({
        sender,
        text,
        time,
        isHighlight,
        avatarUrl: lookup('avatars', avatarPath)?.url ?? null,
      })),
    },
    active: row.active,
  };
}

// The public projection is deliberately narrow. IDs and character credits
// stay on the server, even when a reader knows every serial in the catalog.
const publicCardColumns = {
  id: cardTemplates.id,
  serial: cardTemplates.serial,
  kind: cardTemplates.kind,
  rarity: cardTemplates.rarity,
};

type Character = { memberUin: string; isBot: boolean };
type PublishedCard = { serial: number; kind: string; character?: Character };

type Index = {
  revision: string;
  data: ApiResponses['collectionIndex'];
  cardsById: ReadonlyMap<string, PublishedCard>;
  characterIdsJson: { members: string; bots: string };
  totalMembers: number;
  fingerprint: string;
};
let published: Index | undefined;

// Call inside the transaction that reads the player's cards. Imports replace the
// fingerprint and content atomically, including retired and reactivated IDs.
export function publishedCardIndex(): Index {
  const version = db.select({ fingerprint: catalog.fingerprint }).from(catalog).get();
  if (!version) throw new Error('Missing catalog');
  if (published?.fingerprint === version.fingerprint) return published;
  const rows = db
    .select({
      card: publicCardColumns,
      unlockHint: cardTemplates.unlockHint,
    })
    .from(cardTemplates)
    .where(publishedRegularCard)
    .orderBy(asc(cardTemplates.serial))
    .all();
  const characters = db
    .select({ id: cardTemplates.id, memberUin: cardTemplates.memberUin, isBot: members.isBot })
    .from(cardTemplates)
    .innerJoin(members, eq(cardTemplates.memberUin, members.uin))
    .where(and(publishedRegularCard, eq(cardTemplates.isMemberCard, true)))
    .all();
  const roster = new Map(characters.map(({ id, ...credit }) => [id, credit]));
  const cardsById = new Map(
    rows.map(({ card: { id, serial, kind } }) => [id, { serial, kind, character: roster.get(id) }]),
  );
  const packHints = packHintsBySerial();
  const entries = rows.map(({ card: { serial, kind, rarity }, unlockHint }) => ({
    card: { serial, kind, rarity },
    unlockHint: unlockHint ?? undefined,
    packHint: packHints.get(serial)?.name,
  }));
  // IDs may themselves contain spoilers. Include them in the revision,
  // but send only the ordered serials, kinds, rarities and unlock hints.
  const indexRevision = createHash('sha256')
    .update(JSON.stringify({ cardIds: [...cardsById.keys()], entries }))
    .digest('hex');
  // Editing private text changes search and detail results even when the
  // redacted index stays identical. The two cache lifetimes are independent.
  const revision = createHash('sha256').update(indexRevision).update(version.fingerprint).digest('hex');
  // A member can have more than one character card. This denominator
  // changes only on publication and must follow the full fingerprint.
  const totalMembers = new Set(characters.map(({ memberUin }) => memberUin)).size;
  published = {
    revision,
    data: { indexRevision, entries },
    cardsById,
    // Bound as JSON once per publication, even for a long roster.
    characterIdsJson: {
      members: JSON.stringify([...roster.keys()]),
      bots: JSON.stringify(characters.filter((c) => c.isBot).map((c) => c.id)),
    },
    totalMembers,
    fingerprint: version.fingerprint,
  };
  return published;
}

// SQLite counts code points. Include at least the first omitted UTF-16
// unit for segmentation, without materializing a whole conversation here.
// Detail reads use the original text directly from cardTemplates.
const previewLength = PRINT_EXCERPT_UNITS + 1;
function archiveLine(field: PrintLine) {
  return sql<string | null>`substr(json_extract(${cardTemplates.archiveJson}, ${`$.${field}`}), 1, ${previewLength})`;
}

const cardSummaryColumns = {
  ...publicCardColumns,
  name: cardTemplates.name,
  isMemberCard: cardTemplates.isMemberCard,
  memberUin: cardTemplates.memberUin,
  coOwnerUinsJson: cardTemplates.coOwnerUinsJson,
  subtitle: sql`substr(${cardTemplates.subtitle}, 1, ${previewLength})`.mapWith((raw: string | null) =>
    raw === null ? null : getPrintExcerpt(raw),
  ),
  summary: sql`substr(${cardTemplates.summary}, 1, ${previewLength})`.mapWith(getPrintExcerpt),
  mediaPath: cardTemplates.mediaPath,
  appearanceJson: cardTemplates.appearanceJson,
  extraJson: cardTemplates.extraJson,
  archiveDay: sql<string | null>`date(json_extract(${cardTemplates.archiveJson},'$.occurredAt'),${ARCHIVE_TIME_ZONE})`,
  fortune: sql<string | null>`json_extract(${cardTemplates.archiveJson},'$.commentaries.omikujiFortune')`,
  fields: {
    zunTitle: archiveLine('zunTitle'),
    ability: archiveLine('ability'),
    profileBio: archiveLine('profileBio'),
    spellPrefix: archiveLine('spellPrefix'),
    quoteText: archiveLine('quoteText'),
  },
  nickHistory:
    sql`case when ${cardTemplates.kind} = 'character' then json_extract(${cardTemplates.archiveJson}, '$.nickHistory') end`.mapWith(
      (raw: string | null): string[] => (raw ? JSON.parse(raw) : []),
    ),
  ownerAliases: sql`json_extract(${cardTemplates.archiveJson}, '$.ownerAliases')`.mapWith(
    (raw: string | null): Archive['ownerAliases'] | null => (raw ? JSON.parse(raw) : null),
  ),
  active: cardTemplates.active,
};

// Cache only publication data for active cards. Selecting IDs is the
// caller's responsibility, always from the same transaction as this lookup.
// The budget measures serialized content, not JavaScript heap overhead.
type Preview = Pick<
  ApiResponses['collection']['cards'][number],
  'card' | 'eventId' | 'ownerNames' | 'characterAliases' | 'archiveDay' | 'fortune'
> & {
  active: boolean;
  isBot: boolean;
};
const PREVIEW_BYTES = 32 * 1024 * 1024;
let edition: { revision: string; previews: Map<string, Preview>; remaining: number } | undefined;

export function preparePrints(ids: Iterable<string>, revision: string) {
  if (revision !== edition?.revision) {
    edition = { revision, previews: new Map(), remaining: PREVIEW_BYTES };
  }
  const { previews } = edition;
  const uncached = new Map<string, Preview>();
  const missing = Array.from(ids).filter((id) => !previews.has(id));
  if (missing.length) {
    const lookup = publishedMedia();
    const prints = db
      .select({ ...cardSummaryColumns, eventId: cardTemplates.eventId, isBot: members.isBot })
      .from(cardTemplates)
      .innerJoin(members, eq(cardTemplates.memberUin, members.uin))
      .where(inArray(cardTemplates.id, textSet(missing)))
      .all();
    const ordered = prints.map((row) => ({ row, order: getCardOwnerUins(row) }));
    const roster = readRoster([...new Set(ordered.flatMap(({ order }) => order))]);
    for (const { row, order } of ordered) {
      const owners = resolveOwners(order, roster, row.ownerAliases);
      const primary = owners[0];
      const aliases =
        row.kind === 'character' && primary
          ? [...new Set([primary.name, ...(row.nickHistory ?? [])])].filter(
              (name) => name !== primary.rosterName && name !== row.name,
            )
          : [];
      const item: Preview = {
        card: summarizeOwnedCard(row, row.fields, owners, lookup),
        ownerNames: owners.map(({ rosterName }) => rosterName),
        characterAliases: aliases.length ? aliases : undefined,
        archiveDay: row.archiveDay ?? undefined,
        fortune: row.fortune ?? undefined,
        eventId: row.eventId ?? undefined,
        active: row.active,
        isBot: row.isBot,
      };
      if (row.active && edition.remaining > 0) {
        const size = Buffer.byteLength(JSON.stringify(item));
        if (size <= edition.remaining) {
          edition.remaining -= size;
          previews.set(row.id, item);
          continue;
        }
      }
      uncached.set(row.id, item);
    }
  }
  return (id: string) => previews.get(id) ?? uncached.get(id);
}

export function loadPrintsByIds(ids: string[]): Map<string, PulledCardResult['card']> {
  const preview = preparePrints(ids, publishedCardIndex().revision);
  const prints = new Map<string, PulledCardResult['card']>();
  for (const id of ids) {
    const item = preview(id);
    if (item) prints.set(id, { ...item.card, isBot: item.isBot, active: item.active });
  }
  return prints;
}

function summarizeOwnedCard(
  row: Pick<
    typeof cardTemplates.$inferSelect,
    | 'id'
    | 'serial'
    | 'kind'
    | 'isMemberCard'
    | 'memberUin'
    | 'name'
    | 'subtitle'
    | 'summary'
    | 'rarity'
    | 'mediaPath'
    | 'appearanceJson'
    | 'extraJson'
  >,
  fields: PrintFields,
  owners: ReturnType<typeof resolveOwners>,
  lookup: MediaLookup,
): CollectionCardSummary {
  const avatar = lookup('avatars', owners[0]?.avatarPath);
  const illustration = lookup('memes', row.mediaPath);
  const character = row.kind === 'character';
  const heading = character ? fields.zunTitle : fields.spellPrefix;
  const excerpt = character ? fields.profileBio : fields.quoteText;
  return {
    id: row.id,
    serial: row.serial,
    ...(row.extraJson && { extraNumber: (JSON.parse(row.extraJson) as CardExtra).number }),
    kind: row.kind,
    rarity: row.rarity,
    name: row.name,
    isMemberCard: row.isMemberCard,
    memberUin: row.memberUin,
    coOwnerUins: owners.length > 1 ? owners.slice(1).map((owner) => owner.uin) : undefined,
    subtitle: row.subtitle,
    summary: row.summary,
    inscription: {
      heading: heading ? getPrintExcerpt(heading) : undefined,
      ability: character && fields.ability ? getPrintExcerpt(fields.ability) : undefined,
      owners: character ? undefined : owners.map((owner) => getPrintExcerpt(owner.name)),
      excerpt: excerpt ? getPrintExcerpt(excerpt) : undefined,
    },
    appearance: JSON.parse(row.appearanceJson),
    avatarUrl: avatar?.url ?? null,
    mediaUrl: illustration?.url ?? null,
    printPreview: (illustration ?? avatar)?.printPreview,
  };
}
