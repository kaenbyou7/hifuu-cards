import { drawScope } from './card-scope.js';
import { type Anomaly, ARCHIVE_TIME_ZONE } from '@hifuu/shared';
import { sql } from 'drizzle-orm';
import { db } from './client.js';
import { cardTemplates as card, catalog } from './schema.js';

// A compact projection of published relationships. Never cache dialogue,
// display names, player holdings or per-request selections.
function indexLetters(includeArchive: boolean) {
  const rows = db
    .select({
      id: card.id,
      serial: card.serial,
      rarity: card.rarity,
      kind: card.kind,
      member: card.memberUin,
      others: card.coOwnerUinsJson,
      event: card.eventId,
      instant: sql<number | null>`unixepoch(json_extract(${card.archiveJson},'$.occurredAt'),'subsec')`,
      date: sql<string | null>`date(json_extract(${card.archiveJson},'$.occurredAt'),${ARCHIVE_TIME_ZONE})`,
      fortune: sql<string | null>`json_extract(${card.archiveJson},'$.commentaries.omikujiFortune')`,
    })
    .from(card)
    .where(drawScope(includeArchive))
    .all();
  const characters = Map.groupBy(
    rows.filter((r) => r.kind === 'character'),
    (r) => r.member,
  );
  const spells = rows
    .filter((r) => r.kind === 'spell')
    .map((r) => ({
      id: r.id,
      rarity: r.rarity,
      event: r.event,
      member: r.member,
      date: r.date,
      instant: r.instant,
      owners: [r.member, ...(JSON.parse(r.others) as string[])],
    }));
  const events = Map.groupBy(
    spells.filter((s) => s.event),
    (s) => s.event,
  );
  const pairs = Array.from(events.values(), (group) => {
    const solo = group.filter((r) => r.owners.length === 1);
    return group
      .filter((r) => r.owners.length > 1)
      .flatMap((multi) => solo.filter((r) => multi.owners.includes(r.member)).map((single) => ({ single, multi })));
  }).filter((group) => group.length);
  const gatherings = spells.filter((s) => s.owners.length === 5 && s.owners.every((owner) => characters.has(owner)));
  const doubles = [...characters.values()].filter((group) => group.length >= 2);
  const days = [
    ...Map.groupBy(
      spells.filter((r) => r.date && r.instant !== null),
      (r) => r.date,
    ).values(),
  ].filter((group) => group.length >= 6);
  const good = rows.filter((r) => r.fortune && ['大吉', '中吉', '小吉', '吉', '末吉'].includes(r.fortune));
  const bad = rows.filter((r) => r.fortune === '凶' || r.fortune === '大凶');
  const nines = rows.filter((r) => r.serial % 10 === 9);
  const available: Record<Anomaly, boolean> = {
    gathering: gatherings.length > 0,
    testimony: pairs.length >= 3,
    doubles: doubles.length >= 3,
    oneDay: days.length > 0,
    fortune: good.length >= 5 && bad.length >= 5,
    nine: nines.length >= 9,
  };
  return { available, characters, pairs, gatherings, doubles, days, good, bad, nines };
}

export type LetterIndex = ReturnType<typeof indexLetters>;
let fingerprint: string | undefined;
const cached = new Map<boolean, LetterIndex>();
export function letterIndex(includeArchive = false) {
  const stamp = db.select({ fingerprint: catalog.fingerprint }).from(catalog).get()?.fingerprint;
  if (!stamp || stamp !== fingerprint) {
    cached.clear();
    fingerprint = stamp;
  }
  let index = cached.get(includeArchive);
  if (!index) {
    index = indexLetters(includeArchive);
    cached.set(includeArchive, index);
  }
  return index;
}
