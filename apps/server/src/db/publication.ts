import { createHash } from 'node:crypto';
import { isEarlierSnapshot } from './seed-input.js';
import {
  SeedBundleSchema,
  extractGenericSearchText,
  formatExtraNumber,
  normalizeSearchTerm,
  getCardKindSpec,
  type SeedBundle,
} from '@hifuu/shared';
import { and, eq, getTableColumns, notInArray, or, sql } from 'drizzle-orm';
import type { SQLiteInsertValue, SQLiteUpdateSetSource } from 'drizzle-orm/sqlite-core';
import { registerVocabulary } from './vocabulary.js';
import { db, ensureSchema, sqlite } from './client.js';
import { textSet } from './text-set.js';
import { checkMedia } from './media.js';
import { verifyMedia } from './media-files.js';
import { switchSupplyTargetTx } from './pack-supply.js';
import { findCatalogIssue } from './pack-catalog.js';
import {
  achievements,
  cardTemplates,
  catalog,
  keywordIndex,
  memberBonds,
  members,
  packDefinitions,
  userCards,
} from './schema.js';

type CatalogTable = typeof members | typeof cardTemplates | typeof packDefinitions | typeof achievements;

// These four catalog tables each have one primary key. Bind a complete, typed row per call.
// SQLite compares nullable values with IS NOT and leaves unchanged records
// untouched. The resulting change count also drives the dry-run report.
function snapshotWriter<T extends CatalogTable>(table: T, ...immutable: (keyof T['$inferSelect'] & string)[]) {
  const columns = Object.entries(getTableColumns(table));
  const target = columns.find(([, column]) => column.primary)?.[1];
  if (!target) throw new Error('Expected a catalog primary key');
  const fixed = new Set<string>(immutable);
  const writable = columns.filter(([key, column]) => !column.primary && !fixed.has(key));
  const values = Object.fromEntries(columns.map(([key]) => [key, sql.placeholder(key)])) as SQLiteInsertValue<T>;
  const set = Object.fromEntries(
    writable.map(([key, column]) => [key, sql`excluded.${sql.identifier(column.name)}`]),
  ) as SQLiteUpdateSetSource<T>;
  const different = writable.map(([, column]) => sql`${column} IS NOT excluded.${sql.identifier(column.name)}`);
  const query = db
    .insert(table)
    .values(values)
    .onConflictDoUpdate({ target, set, setWhere: or(...different) })
    .prepare();
  return (row: T['$inferSelect']) => query.run(row).changes > 0;
}

// Frame one record at a time instead of building a second copy of every chat.
function fingerprintOf(bundle: SeedBundle, mediaJson: string) {
  const hash = createHash('sha256');
  for (const [key, value] of Object.entries(bundle)) {
    if (Array.isArray(value)) {
      hash.update(JSON.stringify([key, value.length])).update('\n');
      for (const row of value) hash.update(JSON.stringify(row)).update('\n');
    } else hash.update(JSON.stringify([key, value])).update('\n');
  }
  return hash.update(mediaJson).digest('hex');
}

// A previously submitted file can lead to different published content.
// Between submissions a player may have secured a serial, or an edition
// now off sale may have been edited. Hash the effective differences in
// stable order inside the same transaction. Stream even large archives.
function publicationFingerprint(source: string, adjusted: ReturnType<typeof prepareCardTemplates>['adjusted']) {
  const hash = createHash('sha256').update(source);
  for (const row of adjusted) hash.update(JSON.stringify(row)).update('\n');
  for (const table of [members, cardTemplates, packDefinitions, achievements]) {
    const key = 'uin' in table ? table.uin : table.id;
    const retired = db.select().from(table).where(eq(table.active, false)).orderBy(key).toSQL();
    hash.update('\n');
    const rows = sqlite.prepare(retired.sql).raw();
    for (const row of rows.iterate(...retired.params)) hash.update(JSON.stringify(row)).update('\n');
  }
  return hash.digest('hex');
}

// Cards have their own retirement pass because serials can also be reassigned.
function retireMissing(table: Exclude<CatalogTable, typeof cardTemplates>, incoming: string[]) {
  const key = 'uin' in table ? table.uin : table.id;
  db.update(table)
    .set({ active: false })
    .where(and(eq(table.active, true), notInArray(key, textSet(incoming))))
    .run();
}

function prepareCardTemplates(incomingCards: SeedBundle['cards']) {
  const incomingIds = new Set(incomingCards.map((card) => card.id));
  const incomingSerials = new Set(incomingCards.map((card) => card.serial));

  const existingCards = db
    .select({
      id: cardTemplates.id,
      serial: cardTemplates.serial,
      active: cardTemplates.active,
      extraNumber: sql<number | null>`json_extract(${cardTemplates.extraJson},'$.number')`,
      kind: cardTemplates.kind,
      memberUin: cardTemplates.memberUin,
    })
    .from(cardTemplates)
    .all();
  const unlockedIds = new Set(
    db
      .selectDistinct({ cardId: userCards.cardId })
      .from(userCards)
      .all()
      .map(({ cardId }) => cardId),
  );
  // An unlocked serial identifies a card in players' collections across imports.
  const serialById = new Map(
    existingCards.filter(({ id }) => unlockedIds.has(id)).map(({ id, serial }) => [id, serial]),
  );
  const idBySerial = new Map([...serialById].map(([id, serial]) => [serial, id]));
  const usedSerials = new Set([...incomingSerials, ...existingCards.map(({ serial }) => serial)]);
  let spareSerial = 1;
  const reserveSpareSerial = () => {
    while (usedSerials.has(spareSerial)) spareSerial++;
    return spareSerial++;
  };

  for (const { id, serial } of incomingCards) {
    if (serialById.has(id) || idBySerial.has(serial)) continue;
    serialById.set(id, serial);
    idBySerial.set(serial, id);
  }

  const existingById = new Map(existingCards.map((card) => [card.id, card]));
  const allocated = new Map(existingCards.filter((c) => c.extraNumber !== null).map((c) => [c.extraNumber, c.id]));
  for (const [i, { id, kind, memberUin, extra }] of incomingCards.entries()) {
    const previous = existingById.get(id);
    if (previous && previous.extraNumber !== (extra?.number ?? null)) {
      throw new Error(`cards[${i}] 不能更换卡牌的番外身份或编号`);
    }
    if (extra && allocated.has(extra.number) && allocated.get(extra.number) !== id) {
      throw new Error(`cards[${i}] 番外编号已经使用`);
    }
    if (previous && (previous.kind !== kind || previous.memberUin !== memberUin)) {
      throw new Error(`cards[${i}] 卡牌 ${id} 不能更换卡种或主归属，请使用新 ID`);
    }
    if (serialById.has(id)) continue;
    const current = existingById.get(id)?.serial;
    const serial = current !== undefined && !idBySerial.has(current) ? current : reserveSpareSerial();
    serialById.set(id, serial);
    idBySerial.set(serial, id);
  }

  for (const card of existingCards) {
    const active = incomingIds.has(card.id);
    const nextId = idBySerial.get(card.serial);
    if (nextId !== undefined && nextId !== card.id) {
      db.update(cardTemplates).set({ serial: reserveSpareSerial(), active }).where(eq(cardTemplates.id, card.id)).run();
    } else if (card.active && !active) {
      db.update(cardTemplates).set({ active: false }).where(eq(cardTemplates.id, card.id)).run();
    }
  }

  return {
    serialById,
    added: incomingCards.filter((c) => !existingById.has(c.id)).map((c) => c.id),
    retired: existingCards.filter((c) => c.active && !incomingIds.has(c.id)).map((c) => c.id),
    restored: incomingCards.filter((c) => existingById.get(c.id)?.active === false).map((c) => c.id),
    adjusted: incomingCards.flatMap(({ id, serial }) => {
      const assigned = serialById.get(id);
      return assigned === serial ? [] : [{ id, requested: serial, assigned }];
    }),
  };
}

const currentCatalog = () =>
  db
    .select({ groupCode: catalog.groupCode, generatedAt: catalog.generatedAt, fingerprint: catalog.fingerprint })
    .from(catalog)
    .get();

export async function importSeedBundle(bundle: unknown, options: { check?: boolean } = {}) {
  const validated = SeedBundleSchema.parse(bundle);
  const basePackId = validated.packs.find((pack) => pack.isFreeBase)?.id ?? null;
  ensureSchema(!options.check);
  const before = currentCatalog();
  if (before && before.groupCode !== validated.groupCode) throw new Error('groupCode 与当前存档绑定的数据集不一致');
  if (before && isEarlierSnapshot(validated.generatedAt, before.generatedAt)) {
    throw new Error('generatedAt 早于已发布快照，回退请恢复配套备份');
  }

  const { manifest: media, checkUnchanged } = await checkMedia(validated);
  const mediaJson = JSON.stringify(media);
  const source = fingerprintOf(validated, mediaJson);
  // Decode from a private byte buffer, then verify the whole manifest again
  // immediately before taking the write lock. Publishers must keep the source
  // directory immutable until commit, including files of retired editions.
  await verifyMedia(mediaJson);
  const apply = () => {
    if (currentCatalog()?.fingerprint !== before?.fingerprint) throw new Error('预检期间数据集已更新，请重新导入');
    const { serialById, ...changes } = prepareCardTemplates(validated.cards);
    registerVocabulary(sqlite);
    const saveMember = snapshotWriter(members);
    const memberNames = new Map(validated.members.map(({ uin, displayName }) => [uin, displayName]));
    retireMissing(
      members,
      validated.members.map((row) => row.uin),
    );
    for (const m of validated.members) {
      saveMember({
        uin: m.uin,
        displayName: m.displayName,
        role: m.role,
        isBot: m.isBot,
        avatarPath: m.avatarPath ?? null,
        active: true,
      });
    }

    switchSupplyTargetTx(basePackId, Math.floor(Date.now() / 1000));
    // Retire removed packs so existing player inventory remains usable.
    const savePack = snapshotWriter(packDefinitions);
    retireMissing(
      packDefinitions,
      validated.packs.map((row) => row.id),
    );
    for (const p of validated.packs) {
      savePack({
        id: p.id,
        name: p.name,
        description: p.description,
        shelf: p.shelf,
        cardsPerPack: p.cardsPerPack,
        weightsJson: JSON.stringify(p.weights),
        filterJson: JSON.stringify(p.filter),
        appearanceJson: JSON.stringify(p.appearance ?? {}),
        isFreeBase: p.isFreeBase,
        starterQuantity: p.starterQuantity,
        active: true,
      });
    }

    // Keep the original identity of each card on subsequent publications.
    const saveCard = snapshotWriter(cardTemplates, 'memberUin', 'kind');
    const initial = new Set([...changes.added, ...changes.restored]);
    const updated: string[] = [];
    for (const c of validated.cards) {
      const kindSpec = getCardKindSpec(c.kind);
      const isMemberCard = c.isMemberCard ?? kindSpec.defaultIsMemberCard ?? false;
      const searchText = extractGenericSearchText([
        c.name,
        c.subtitle,
        c.summary,
        c.tags,
        c.extra && formatExtraNumber(c.extra.number),
        memberNames.get(c.memberUin),
        c.coOwnerUins?.map((id) => memberNames.get(id)),
        kindSpec?.searchAliases,
        c.archive,
      ]);

      const changed = saveCard({
        id: c.id,
        serial: serialById.get(c.id) ?? c.serial,
        kind: c.kind,
        isMemberCard,
        memberUin: c.memberUin,
        coOwnerUinsJson: JSON.stringify(c.coOwnerUins ?? []),
        name: c.name,
        subtitle: c.subtitle ?? null,
        summary: c.summary,
        rarity: c.rarity,
        score: c.score,
        mediaPath: c.mediaPath ?? null,
        tagsJson: JSON.stringify(c.tags),
        searchText: normalizeSearchTerm(searchText),
        appearanceJson: JSON.stringify(c.appearance ?? {}),
        unlockHint: c.unlockHint ?? null,
        eventId: c.eventId ?? null,
        extraJson: c.extra ? JSON.stringify(c.extra) : null,
        archiveJson: JSON.stringify(c.archive),
        active: true,
      });
      if (changed && !initial.has(c.id)) updated.push(c.id);
    }

    // Replace the derived bond graph and keyword index atomically.
    db.delete(memberBonds).run();
    const saveBond = db
      .insert(memberBonds)
      .values({
        uinA: sql.placeholder('uinA'),
        uinB: sql.placeholder('uinB'),
        weight: sql.placeholder('weight'),
      })
      .prepare();
    for (const bond of validated.bonds) saveBond.run(bond);

    db.delete(keywordIndex).run();
    const saveKeyword = db
      .insert(keywordIndex)
      .values({ keyword: sql.placeholder('keyword'), cardId: sql.placeholder('cardId') })
      .prepare();
    for (const kw of validated.keywords) {
      saveKeyword.run({ keyword: normalizeSearchTerm(kw.keyword), cardId: kw.cardId });
    }

    // Retire removed achievement definitions while preserving players' unlock history
    const saveAchievement = snapshotWriter(achievements);
    retireMissing(
      achievements,
      validated.achievements.map((row) => row.id),
    );
    for (const a of validated.achievements) {
      saveAchievement({
        id: a.id,
        title: a.title,
        description: a.description,
        icon: a.icon,
        ruleJson: JSON.stringify(a.rule),
        rewardPackId: a.rewardPackId,
        rewardPackCount: a.rewardPackCount,
        rewardShards: a.rewardShards,
        active: true,
      });
    }

    const fingerprint = publicationFingerprint(source, changes.adjusted);
    const metadata = {
      systemId: validated.systemId,
      groupCode: validated.groupCode,
      generatedAt: validated.generatedAt,
      fingerprint,
      mediaJson,
    };
    db.insert(catalog)
      .values({ id: 1, ...metadata })
      .onConflictDoUpdate({ target: catalog.id, set: metadata })
      .run();
    const catalogIssue = findCatalogIssue();
    if (catalogIssue) throw new Error(catalogIssue);
    checkUnchanged();
    return { fingerprint, changes: { ...changes, updated } };
  };

  // Exercise the exact write path for a preview, then roll back the outer transaction.
  const preview = Symbol('preview');
  let result: ReturnType<typeof apply> | undefined;
  try {
    sqlite
      .transaction(() => {
        result = apply();
        if (options.check) throw preview;
      })
      .immediate();
  } catch (error) {
    if (error !== preview) throw error;
  }

  if (!result) throw new Error('发布未产生结果');
  return {
    fingerprint: result.fingerprint,
    basePackId,
    ...(options.check ? { changes: result.changes } : {}),
    media: media.length,
    members: validated.members.length,
    packs: validated.packs.length,
    cards: validated.cards.length,
    bonds: validated.bonds.length,
    keywords: validated.keywords.length,
    achievements: validated.achievements.length,
  };
}
