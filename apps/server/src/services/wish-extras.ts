import {
  CardExtraSchema,
  formatMention,
  normalizeSearchTerm,
  type OpenPackResponse,
  type PackDefinitionDTO,
} from '@hifuu/shared';
import { and, eq, isNotNull, notExists } from 'drizzle-orm';
import { db } from '../db/client.js';
import { cardTemplates, userCards } from '../db/schema.js';
import { createMintBatchTx } from './card-inventory.js';
import { loadPrintsByIds } from './catalog-service.js';

// Read the small partial index in the current transaction. No names,
// rules or grants from another edition survive a publication.
function activeExtras(unclaimedBy?: string) {
  const rows = db
    .select({ id: cardTemplates.id, rule: cardTemplates.extraJson })
    .from(cardTemplates)
    .where(
      and(
        eq(cardTemplates.active, true),
        isNotNull(cardTemplates.extraJson),
        unclaimedBy
          ? notExists(
              db
                .select({ id: userCards.cardId })
                .from(userCards)
                .where(and(eq(userCards.userUin, unclaimedBy), eq(userCards.cardId, cardTemplates.id))),
            )
          : undefined,
      ),
    )
    .all();
  return rows.map(({ id, rule }) => {
    if (rule === null) throw new Error('MISSING_EXTRA_RULE');
    return Object.assign({ id }, CardExtraSchema.parse(JSON.parse(rule)));
  });
}

export function attachMentions(packs: PackDefinitionDTO[], user: string) {
  const eligible = new Map(packs.filter((p) => p.filter.keywordSearch).map((p) => [p.id, p]));
  if (!eligible.size) return;
  for (const {
    when: { packId, name, aliases },
  } of activeExtras(user)) {
    const pack = eligible.get(packId);
    if (!pack) continue;
    pack.mentions ??= [];
    pack.mentions.push({ name, aliases });
  }
}

// Only a complete mention triggers a reply. A hint or plain name is a
// normal wish. Normalize full mentions the same way after acquisition.
export function resolveWish(pack: PackDefinitionDTO, keyword?: string) {
  if (!keyword || !pack.filter.keywordSearch) return;
  const term = normalizeSearchTerm(keyword);
  if (!term.startsWith('@')) return;
  return activeExtras().find(
    ({ when }) => when.packId === pack.id && normalizeSearchTerm(formatMention(when.name)) === term,
  );
}

export function grantReplyTx(
  user: string,
  rule: NonNullable<ReturnType<typeof resolveWish>>,
  now: number,
): NonNullable<OpenPackResponse['extras']> {
  const card = loadPrintsByIds([rule.id]).get(rule.id);
  if (!card?.active || !card.extraNumber) throw new Error('MISSING_EXTRA');
  const { instanceCode, isNew, quantityAfter } = createMintBatchTx(user)(rule.id, now);
  if (!isNew || quantityAfter !== 1) throw new Error('DUPLICATE_EXTRA');
  return [
    {
      card: { ...card, extraNumber: card.extraNumber },
      instanceCode,
      isNew,
      quantityAfter,
      xpGained: 0,
      reply: rule.reply,
    },
  ];
}
