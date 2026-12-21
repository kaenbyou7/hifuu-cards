import { type CardTemplateDTO, type CollectionCardItem, formatCardNumber, sanitizeDisplayText } from '@hifuu/shared';
import { useMemo, useState } from 'react';
import { M3Icon } from '../components/m3/ExpressivePrimitives.js';
import { Pagination, usePageSlice } from '../components/Pagination.js';
import { SizeTransition } from '../components/SizeTransition.js';
import { t } from '../i18n/index.js';

export interface ArchiveLinks {
  cards: readonly CollectionCardItem[];
  follow: (id: string) => void;
  search: (term: string) => void;
}

type Reason = 'linked' | 'event' | 'character' | 'participant';
const priority: Reason[] = ['linked', 'event', 'character', 'participant'];

type Entry = { other: Extract<CollectionCardItem, { owned: true }>['card']; reason: Reason };
const TEASER_COUNT = 3;

function relatedEntries(card: CardTemplateDTO, cards: readonly CollectionCardItem[]) {
  const explicit = new Set(card.archive.relatedCardIds);
  const people = new Set(card.archive.owners.map((owner) => owner.uin));
  const groups: Record<Reason, Entry[]> = { linked: [], event: [], character: [], participant: [] };
  for (const item of cards) {
    if (!item.owned || item.card.id === card.id) continue;
    const other = item.card;
    let reason: Reason;
    if (explicit.has(other.id)) reason = 'linked';
    else if (card.eventId && card.eventId === item.eventId) reason = 'event';
    else if (other.isMemberCard && people.has(other.memberUin)) reason = 'character';
    else if (people.has(other.memberUin) || other.coOwnerUins?.some((uin) => people.has(uin))) reason = 'participant';
    else continue;
    groups[reason].push({ other, reason });
  }
  const entries = priority.flatMap((reason) => groups[reason]);
  return { teaser: entries.slice(0, TEASER_COUNT), rest: entries.slice(TEASER_COUNT) };
}

export function RelatedCards({ card, explore }: { card: CardTemplateDTO; explore: ArchiveLinks }) {
  const [revealed, setRevealed] = useState(false);
  const { teaser, rest } = useMemo(() => relatedEntries(card, explore.cards), [card, explore.cards]);
  const { items, controls } = usePageSlice(rest, 20);
  if (!teaser.length) return null;
  const labels = {
    linked: t('card.linked'),
    event: t('card.sameEvent'),
    character: t('card.character'),
    participant: t('card.sharedMember'),
  };
  const link = ({ other, reason }: Entry) => (
    <li key={other.id}>
      <button type="button" onClick={() => explore.follow(other.id)}>
        <span className="font-display">{formatCardNumber(other)}</span>
        <span className="truncate">{sanitizeDisplayText(other.name, { fallback: t('card.unnamed') })}</span>
        <span className="collection-muted m3-body-small">{labels[reason]}</span>
        <M3Icon name="chevron_right" />
      </button>
    </li>
  );
  return (
    <section className="collection-related">
      <h3 className="m3-title-small-emphasized collection-record-heading">{t('card.related')}</h3>
      <ul>{teaser.map(link)}</ul>
      {rest.length > 0 && (
        <details
          onToggle={(event) => {
            if (event.currentTarget.open) setRevealed(true);
          }}
        >
          <summary>
            {t('card.moreRelated', { count: rest.length })}
            <M3Icon name="chevron_right" />
          </summary>
          <div>
            {revealed && (
              <>
                <Pagination label={t('card.related')} {...controls} />
                <SizeTransition>
                  <ul className="ui-arrive" key={controls.page}>
                    {items.map(link)}
                  </ul>
                </SizeTransition>
              </>
            )}
          </div>
        </details>
      )}
    </section>
  );
}
