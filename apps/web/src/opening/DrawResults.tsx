import { useMemo, useState, type ReactNode } from 'react';
import { formatCardNumber, sanitizeDisplayText, type OpenPackResponse, type PulledCardResult } from '@hifuu/shared';
import { useCardReader } from '../lib/use-card-reader.js';
import { ToggleFilterChip } from '../components/m3/ToggleFilterChip.js';
import { CollectionCardDetails } from '../components/CollectionCardDetails.js';
import { ExpressiveButton } from '../components/m3/ExpressivePrimitives.js';
import { formats, t } from '../i18n/index.js';
import { isRendered } from '../lib/visibility.js';
import { formatAchievementRewards, formatLevelRewards, rarityName } from '../i18n/presentation.js';
import { SNOW_SEAL_PATH } from '../prints/spec.js';
import { StillPrint } from '../prints/Print.js';
import type { DrawReport } from '../lib/draw-receipt.js';
import { Deck, type DeckProps } from './Deck.js';
import type { ResultPage } from './use-opening.js';

const PAGE_SIZE = 12;

type Props = {
  landing?: DeckProps['landing'];
  result: DrawReport;
  page: ResultPage;
  onPage: (page: ResultPage) => void;
  onBack: () => void;
  onAgain?: () => void;
  stock: ReactNode;
  remaining: number;
};

function summarize(cards: readonly PulledCardResult[]) {
  const counts = new Map<string, number>();
  const firstCopies: PulledCardResult[] = [];
  const discoveries: PulledCardResult[] = [];
  let matches = 0;
  for (const item of cards) {
    const id = item.card.id;
    if (!counts.has(id)) firstCopies.push(item);
    counts.set(id, (counts.get(id) ?? 0) + 1);
    if (item.isNew) discoveries.push(item);
    if (item.keywordMatched) matches++;
  }
  return { counts, firstCopies, discoveries, matches };
}

type Revelation = NonNullable<OpenPackResponse['reveals']>[number];

function story(reveal: Revelation) {
  switch (reveal.anomaly) {
    case 'fortune':
      return t(reveal.lucky ? 'story.lucky' : 'story.unlucky');
    case 'oneDay':
      return t('story.oneDay', { date: formats.archiveDate(reveal.date)?.calendar ?? '' });
    default:
      return t(`story.${reveal.anomaly}`);
  }
}

function focusTitle(title: HTMLHeadingElement | null) {
  if (!title || !isRendered(title)) return;
  title.focus({ preventScroll: true });
  title.closest('#app-scroll-region')?.scrollTo({ top: 0, behavior: 'instant' });
}

export function DrawResults({ landing, result, page, onPage, onBack, onAgain, stock, remaining }: Props) {
  const all = typeof page === 'number';
  const { extras, packsOpened, unlockedAchievements } = result;
  const reply = page === 'reply' && extras?.[0];
  const cards = page === 'reply' && extras ? extras : result.cards;
  const reader = useCardReader(result.user.uin, cards[0]?.instanceCode);
  const selected = reader.reading && cards.find((item) => item.instanceCode === reader.reading?.id);
  const inspect = (item: PulledCardResult) => reader.open(item.instanceCode);
  const [filter, setFilter] = useState<'group' | 'new' | null>(null);
  const grouped = filter === 'group';
  const newOnly = filter === 'new';
  const { counts, firstCopies, discoveries, matches } = useMemo(() => summarize(cards), [cards]);
  const gallery = newOnly ? discoveries : grouped ? firstCopies : cards;
  // Each letter has its own punchline. Preserve both the order and the
  // boundary of a story when several sealed copies are opened together.
  const pageSize = result.reveals ? cards.length / packsOpened : PAGE_SIZE;
  const reveal = result.reveals?.[all ? page : 0];
  const pages = Math.ceil(gallery.length / pageSize);
  const start = all ? page * pageSize : 0;
  const through = !all && selected ? cards.indexOf(selected) + 1 : cards.length;
  const wish = cards[0]?.keywordMatched !== undefined ? result.keyword : undefined;
  const canGroup = !result.reveals && counts.size < cards.length;
  const canFilter = !result.reveals && discoveries.length > 0 && discoveries.length < cards.length;
  const changeFilter = (next: typeof filter) => {
    setFilter(next);
    onPage(0);
  };

  return (
    <div className="opening-results m3e-surface-panel" data-summary={all}>
      <div className="results-toolbar">
        <ExpressiveButton id="draw-exit" variant="text" iconName="arrow_back" onClick={onBack}>
          {t('draw.back')}
        </ExpressiveButton>
        <h2 className="m3-title-large-emphasized" key={page} ref={focusTitle} tabIndex={-1}>
          {reply ? t('draw.reply') : all && reveal ? t(`letter.${reveal.anomaly}`) : t('draw.result')}
        </h2>
        <ExpressiveButton
          variant="tonal"
          iconName={all ? 'playing_cards' : 'grid_view'}
          onClick={() => onPage(all ? 'deck' : 0)}
        >
          {all ? t('draw.series') : t('draw.all')}
        </ExpressiveButton>
      </div>
      {all ? (
        <>
          {reveal && (
            <p key={page} className="letter-reveal ui-arrive m3-body-large">
              {reveal.anomaly === 'nine' && (
                <svg
                  className="snow-seal"
                  aria-hidden="true"
                  viewBox="182 213 340 340"
                  fill="none"
                  stroke="currentColor"
                >
                  <circle cx="352" cy="383" r="163" strokeWidth="10" />
                  <path d={SNOW_SEAL_PATH} strokeWidth="31" strokeLinecap="round" />
                </svg>
              )}
              {story(reveal)}
            </p>
          )}
          <div className="draw-summary m3-body-medium">
            {extras && (
              <ExpressiveButton variant="tonal" onClick={() => onPage('reply')}>
                {t('draw.openReply')}
              </ExpressiveButton>
            )}
            {result.composition && <span>{t('pack.choice', { work: t(`work.${result.composition}`) })}</span>}
            {result.partial && <strong>{t('draw.partial', { count: packsOpened })}</strong>}
            {!!(result.enclosures || result.enclosure) && (
              <strong className="letter-reveal">
                {result.enclosures ? t('draw.enclosures', { count: result.enclosures }) : t('draw.enclosure')}
              </strong>
            )}
            <span>{t('draw.summary', { packs: packsOpened, cards: cards.length })}</span>
            <span>{t('draw.discovered', { count: discoveries.length })}</span>
            {wish && <span>{t('draw.wishResult', { keyword: wish, count: matches })}</span>}
            {result.levelsGained > 0 && <span>{formatLevelRewards(result)}</span>}
            {unlockedAchievements.length > 0 && (
              <details>
                <summary>{t('rewards.achievements', { count: unlockedAchievements.length })}</summary>
                <p className="whitespace-pre-line">{formatAchievementRewards(unlockedAchievements)}</p>
              </details>
            )}
          </div>
          {(canGroup || canFilter) && (
            <div className="draw-filters">
              {canGroup && (
                <ToggleFilterChip
                  selected={grouped}
                  onSelectionChange={(value) => changeFilter(value ? 'group' : null)}
                >
                  {t('draw.groupCopies')}
                </ToggleFilterChip>
              )}
              {canFilter && (
                <ToggleFilterChip selected={newOnly} onSelectionChange={(value) => changeFilter(value ? 'new' : null)}>
                  {t('draw.newOnly')}
                </ToggleFilterChip>
              )}
            </div>
          )}
          <div className="draw-gallery" key={`${page}-${filter}`}>
            {gallery.slice(start, start + pageSize).map((pull) => {
              const { card, instanceCode, isNew } = pull;
              return (
                <button
                  key={instanceCode}
                  type="button"
                  className="draw-tile"
                  onClick={() => inspect(pull)}
                  aria-haspopup="dialog"
                >
                  <StillPrint subject={{ kind: 'card', card, code: instanceCode }} />
                  <span className="draw-tile-title m3-title-small">
                    {isNew && <span>{t('draw.new')}</span>}
                    <span className="truncate">{sanitizeDisplayText(card.name, { fallback: t('card.unnamed') })}</span>
                  </span>
                  <span className="m3-body-small">
                    {t('card.serialAndKind', {
                      serial: formatCardNumber(card),
                      kind: rarityName(card.rarity),
                    })}
                  </span>
                  <span className="font-display m3-label-medium">{instanceCode}</span>
                  {pull.keywordMatched && <span className="wish-outcome m3-label-medium">{t('draw.matched')}</span>}
                  <span className="m3-body-small">{t('draw.summaryCopies', { count: counts.get(card.id) ?? 1 })}</span>
                </button>
              );
            })}
          </div>
          {pages > 1 && (
            <div className="desk-actions">
              <ExpressiveButton
                variant="tonal"
                iconName="chevron_left"
                disabled={!page}
                onClick={() => onPage(page - 1)}
              >
                {t('common.previousPage')}
              </ExpressiveButton>
              <output key={page} className="ui-arrive m3-body-medium">
                {t('common.page', { page: page + 1, pages })}
              </output>
              <ExpressiveButton
                variant="tonal"
                trailingIconName="chevron_right"
                disabled={page + 1 >= pages}
                onClick={() => onPage(page + 1)}
              >
                {t('common.nextPage')}
              </ExpressiveButton>
            </div>
          )}
          <div className="draw-again">
            {stock}
            {onAgain && (
              <>
                <ExpressiveButton id="draw-again" size="medium" iconName="content_cut" onClick={onAgain}>
                  {t('draw.again')}
                </ExpressiveButton>
                <span className="m3-body-medium">{t('pack.remaining', { count: remaining })}</span>
                {result.keyword && (
                  <span className="m3-body-small">{t('draw.againKeyword', { keyword: result.keyword })}</span>
                )}
              </>
            )}
          </div>
        </>
      ) : (
        <Deck
          key={page}
          continueAfter={!!extras && page === 'deck'}
          ending={
            reply
              ? sanitizeDisplayText(reply.reply)
              : reveal
                ? t(`letter.${reveal.anomaly}`)
                : result.enclosure
                  ? t('draw.enclosure')
                  : undefined
          }
          landing={landing}
          cards={cards}
          onInspect={inspect}
          onSummary={() => onPage(extras && page === 'deck' ? 'reply' : 0)}
        />
      )}
      {selected && (
        <CollectionCardDetails
          item={{ card: selected.card, archived: !selected.card.active }}
          initialInstanceCode={selected.instanceCode}
          holdingLabel={t('draw.holdings', { count: selected.quantityAfter })}
          layer={{ dialog: reader.dialog, zoom: !!reader.reading?.zoom, setZoom: reader.setZoom }}
          onDismiss={reader.dismiss}
          hiddenCodes={!all ? new Set(cards.slice(through).map(({ instanceCode }) => instanceCode)) : undefined}
          related={cards.slice(0, through).map(({ card }) => card)}
        />
      )}
    </div>
  );
}
