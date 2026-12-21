import { and, eq, isNull } from 'drizzle-orm';
import { cardTemplates } from './schema.js';

// Gifts and archive fallback can include retired regular cards.
// An extra stays outside the public catalog even after its retirement.
export const regularCard = isNull(cardTemplates.extraJson);
export const publishedRegularCard = and(regularCard, eq(cardTemplates.active, true));
export function drawScope(includeArchive: boolean) {
  return includeArchive ? regularCard : publishedRegularCard;
}
