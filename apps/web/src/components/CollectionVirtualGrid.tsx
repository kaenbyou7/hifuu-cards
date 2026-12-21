import { type CollectionCardItem, formatCardNumber, sanitizeDisplayText } from '@hifuu/shared';
import { M3eFocusRing, M3eRipple, M3eStateLayer } from '@m3e/react/core';
import { type KeyboardEvent, memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArchiveAvatar } from '../card-content/ArchivePrimitives.js';
import { RarityBadge } from '../card-content/RarityBadge.js';
import { formats, t } from '../i18n/index.js';
import { kindName, rarityName } from '../i18n/presentation.js';
import { useContentChange } from '../theme/motion.js';
import { M3Icon } from './m3/ExpressivePrimitives.js';
import type { CollectionEntry, SortState } from '../lib/collection-view.js';
import { ALBUM_GAP, CHUNK_SIZE, SUMMARY_MIN_REM, useAlbumWindow } from './use-album-window.js';

type Statistic = SortState['by']['id'];

function holdingLabel(item: CollectionCardItem, statistic: Statistic) {
  if (statistic === 'ownershipRate')
    return t('collection.ownershipRate', { rate: formats.ownershipRate(item.ownershipRate) });
  if (!item.owned) return;
  if (statistic === 'archiveDay' && item.archiveDay) return formats.archiveDay(item.archiveDay);
  if (statistic === 'firstObtainedAt' && item.firstObtainedAt != null)
    return formats.localDay(item.firstObtainedAt * 1000);
  return t('collection.holding', { count: item.quantity });
}

export const CollectionVirtualGrid = memo(function CollectionVirtualGrid({
  entries,
  criteria,
  pending,
  refreshing,
  returnTo,
  statistic,
  onSelect,
}: {
  entries: readonly CollectionEntry[];
  criteria: object;
  pending: boolean;
  refreshing: boolean;
  returnTo?: string;
  statistic: Statistic;
  onSelect: (cardId: string) => void;
}) {
  const { chunks, containerRef, chunkNodesRef, cols, activeStart, activeEnd, offsets } = useAlbumWindow(entries);
  useContentChange(containerRef, criteria);
  const [focusedChunk, setFocusedChunk] = useState<number | null>(null);

  // Keep the destination chunk mounted even if the reader has crossed the
  // virtual window. Restore focus only after the modal releases the top layer.
  const readingIndex = useMemo(
    () => (returnTo ? entries.findIndex(({ item }) => item.owned && item.card.id === returnTo) : -1),
    [entries, returnTo],
  );
  // Removing a star in a favorites-only view removes the original tile.
  // Retain its slot so Back reaches its successor, or the new last card.
  const [slot, setSlot] = useState<number>();
  if (readingIndex >= 0 && readingIndex !== slot) setSlot(readingIndex);
  const destinationIndex = slot === undefined ? -1 : Math.min(slot, entries.length - 1);
  const destination = entries[destinationIndex]?.item;
  const lastRead = destination?.owned ? destination.card.id : undefined;
  // Keep one entry point in the tab order when the entire window is locked.
  const firstOwned = useMemo(() => entries.findIndex(({ item }) => item.owned), [entries]);
  const visibleChunks = chunks.slice(activeStart, activeEnd + 1);
  const offscreenEntry =
    firstOwned >= 0 && !visibleChunks.some((chunk) => chunk.some(({ item }) => item.owned))
      ? Math.floor(firstOwned / CHUNK_SIZE)
      : null;
  const pinnedChunk = lastRead ? Math.floor(destinationIndex / CHUNK_SIZE) : (focusedChunk ?? offscreenEntry);
  const returning = useRef(false);

  // When a distant chunk becomes visible, replacing the intervening spacers
  // with measured rows can move the destination again, particularly in WebKit.
  // Hold the anchor only until its chunk joins the normal visible window.
  useLayoutEffect(() => {
    if (returnTo) {
      returning.current = true;
      return;
    }
    if (!returning.current || !lastRead || pinnedChunk === null) return;
    const target = document.getElementById(`collection-card-${lastRead}`);
    if (!target) return;
    target.focus({ preventScroll: true });
    const bounds = target.getBoundingClientRect();
    const viewport = document.getElementById('app-scroll-region')?.getBoundingClientRect();
    if (viewport && (bounds.top < viewport.top || bounds.bottom > viewport.bottom)) {
      target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
    if (pinnedChunk >= activeStart && pinnedChunk <= activeEnd) {
      returning.current = false;
    }
  }, [returnTo, lastRead, pinnedChunk, activeStart, activeEnd]);

  const renderedChunks = visibleChunks.map((chunk, offset) => ({
    chunk,
    index: activeStart + offset,
  }));
  if (pinnedChunk !== null && (pinnedChunk < activeStart || pinnedChunk > activeEnd)) {
    const chunk = chunks[pinnedChunk];
    if (chunk) {
      renderedChunks.push({ chunk, index: pinnedChunk });
      renderedChunks.sort((a, b) => a.index - b.index);
    }
  }

  const handleCardTab = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
      const index = Number(event.currentTarget.dataset.collectionIndex);
      if (!Number.isInteger(index)) return;
      const step = event.shiftKey ? -1 : 1;
      let nextIndex = index + step;
      while (entries[nextIndex]?.item.owned === false) nextIndex += step;
      if (!entries[nextIndex]) return;

      returning.current = false;
      const nextChunk = Math.floor(nextIndex / CHUNK_SIZE);
      if (!chunkNodesRef.current.has(nextChunk)) {
        // Transfer the pin from the dismissed reader before looking up a
        // button that lives outside the current scroll window.
        flushSync(() => {
          setSlot(undefined);
          setFocusedChunk(nextChunk);
        });
      }
      const button = chunkNodesRef.current
        .get(nextChunk)
        ?.querySelector<HTMLButtonElement>(`[data-collection-index="${nextIndex}"]`);
      if (!button) return;
      event.preventDefault();
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: 'nearest' });
    },
    [entries, chunkNodesRef],
  );

  const handleCardFocus = useCallback((index: number) => {
    if (!returning.current) setSlot(undefined);
    setFocusedChunk(Math.floor(index / CHUNK_SIZE));
  }, []);

  const handleCardBlur = useCallback(
    (next: EventTarget | null) => {
      if (next instanceof HTMLElement && !containerRef.current?.contains(next) && !next.closest('dialog')) {
        setSlot(undefined);
        setFocusedChunk(null);
      }
    },
    [containerRef],
  );

  return (
    <section
      ref={containerRef}
      inert={pending}
      aria-busy={pending || refreshing}
      className="collection-chunk-stack"
      style={{ blockSize: Math.max(0, (offsets.at(-1) ?? 0) - ALBUM_GAP) }}
      aria-label={t('collection.resultList')}
    >
      {renderedChunks.map(({ chunk, index: chunkIdx }) => (
        <div
          key={`chunk-${chunkIdx}`}
          ref={(node) => {
            if (node) chunkNodesRef.current.set(chunkIdx, node);
            else chunkNodesRef.current.delete(chunkIdx);
          }}
          className="collection-grid"
          style={{
            top: offsets[chunkIdx],
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gridAutoRows: `minmax(${SUMMARY_MIN_REM}rem, auto)`,
            gap: ALBUM_GAP,
          }}
        >
          {chunk.map(({ item, matchedInstanceCode }, index) => (
            <CardSummary
              key={item.card.serial}
              item={item}
              index={chunkIdx * CHUNK_SIZE + index}
              matchedCode={matchedInstanceCode}
              statistic={holdingLabel(item, statistic)}
              onSelect={onSelect}
              onNavigate={handleCardTab}
              onFocusCard={handleCardFocus}
              onBlurCard={handleCardBlur}
            />
          ))}
        </div>
      ))}
    </section>
  );
});

const CardSummary = memo(function CardSummary({
  item,
  index,
  matchedCode,
  statistic,
  onSelect,
  onNavigate,
  onFocusCard,
  onBlurCard,
}: {
  item: CollectionCardItem;
  index: number;
  matchedCode?: string | null;
  statistic?: string;
  onSelect: (cardId: string) => void;
  onNavigate: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onFocusCard: (index: number) => void;
  onBlurCard: (next: EventTarget | null) => void;
}) {
  const { card, owned, isFavorite } = item;
  const serial = formatCardNumber(card);
  const typeLabel = kindName(card.kind);
  const safeName = owned ? sanitizeDisplayText(card.name, { fallback: typeLabel }) : '';
  const caption = owned ? sanitizeDisplayText(card.summary) : sanitizeDisplayText(item.unlockHint);
  const description = owned && (!caption || caption === safeName) ? sanitizeDisplayText(card.subtitle) : caption;
  const blurb = description === safeName ? '' : description;
  const summaryBtnId = owned ? `collection-card-${card.id}` : '';

  const summary = (
    <span className="collection-summary-copy">
      {owned ? (
        <ArchiveAvatar url={card.avatarUrl} name={safeName} className="collection-portrait" />
      ) : (
        <span className="collection-portrait" aria-hidden="true">
          <M3Icon name="lock" className="collection-lock" />
        </span>
      )}
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="collection-summary-title m3-title-medium-emphasized truncate">
          {owned ? safeName : t('collection.lockedCard')}
        </span>
        {owned && isFavorite && (
          <>
            <M3Icon name="star" filled className="collection-summary-star shrink-0" aria-hidden="true" />
            <span className="sr-only">{t('card.favorited')}</span>
          </>
        )}
        <span className="ms-auto flex shrink-0" aria-hidden="true">
          <RarityBadge rarity={card.rarity} size="sm" />
        </span>
        <span className="sr-only">{rarityName(card.rarity)}</span>
      </span>
      <span className="collection-summary-notes">
        {blurb && (
          <span
            id={summaryBtnId ? `${summaryBtnId}-blurb` : undefined}
            className="collection-summary-caption m3-body-medium"
            aria-hidden={owned}
          >
            {blurb}
          </span>
        )}
        {!owned && item.packHint && (
          <span className="collection-pack-hint m3-body-small">
            {t('collection.packHint', { pack: item.packHint })}
          </span>
        )}
      </span>
      <span className="collection-summary-footer m3-label-medium">
        <span className="font-display">{t('card.serialAndKind', { serial, kind: typeLabel })}</span>
        {matchedCode && (
          <span className="collection-summary-code m3-label-small-emphasized font-display">{matchedCode}</span>
        )}
        {item.archived && <span className="collection-muted text-xs">{t('card.archived')}</span>}
        {statistic && (
          <span className="collection-summary-statistic m3-label-medium-emphasized">
            <span className="font-display truncate">{statistic}</span>
            {owned && <M3Icon name="chevron_right" className="shrink-0" aria-hidden="true" />}
          </span>
        )}
      </span>
    </span>
  );

  if (!owned) {
    return (
      <div className="collection-summary collection-summary-locked" data-rarity={card.rarity}>
        {summary}
      </div>
    );
  }

  const escapedBtnId = CSS.escape(summaryBtnId);
  return (
    <button
      id={summaryBtnId}
      type="button"
      className="collection-summary outline-none"
      data-rarity={card.rarity}
      data-collection-index={index}
      aria-describedby={blurb ? `${summaryBtnId}-blurb` : undefined}
      aria-haspopup="dialog"
      onFocus={() => onFocusCard(index)}
      onBlur={(event) => onBlurCard(event.relatedTarget)}
      onKeyDown={onNavigate}
      onKeyUp={(event) => {
        // M3E PressedController suppresses Space keydown scrolling, so activate on Space keyup.
        if (event.key === ' ') {
          event.preventDefault();
          onSelect(card.id);
        }
      }}
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        onSelect(card.id);
      }}
    >
      <M3eFocusRing htmlFor={escapedBtnId} />
      <M3eStateLayer htmlFor={escapedBtnId} />
      <M3eRipple htmlFor={escapedBtnId} />
      {summary}
      <span className="sr-only">{t('card.viewDetails')}</span>
    </button>
  );
});
