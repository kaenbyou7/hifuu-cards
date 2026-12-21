import type { CollectionCardItem, UserSummaryDTO } from '@hifuu/shared';
import { M3eHeading } from '@m3e/react/heading';
import { CollectionControls } from '../components/CollectionControls.js';
import { CollectionVirtualGrid } from '../components/CollectionVirtualGrid.js';
import { t } from '../i18n/index.js';
import { useCollectionSearch } from '../lib/use-collection-search.js';
import {
  indexHoldings,
  loadPersistedSort,
  NO_FILTERS,
  savePersistedSort,
  selectCollection,
  type SortState,
} from '../lib/collection-view.js';
import { useCardReader } from '../lib/use-card-reader.js';
import { useMutationLock, usePageFeedback, usePlayerMutation, usePlayerSession } from '../lib/player-session.js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CollectionCardDetails } from '../components/CollectionCardDetails.js';
import { ExpressiveButton, M3Icon, M3Loading } from '../components/m3/ExpressivePrimitives.js';
import { collectionQuery } from '../lib/queries.js';
import { api, ApiError } from '../lib/api.js';

const EMPTY_CARDS: readonly CollectionCardItem[] = [];

export function CollectionPage({ user }: { user: UserSummaryDTO }) {
  const qc = useQueryClient();
  const player = usePlayerSession();
  const { notify } = usePageFeedback();
  const query = useQuery(collectionQuery(player));
  const revision = query.data?.revision;
  const [activeSort, setActiveSort] = useState(loadPersistedSort);
  const [filters, setFilters] = useState(NO_FILTERS);
  const lookup = useCollectionSearch(revision);
  const { setSearch, matches, searchPending, searchError, retrySearch } = lookup;
  const reader = useCardReader(user.uin);
  const selectedCardId = reader.reading?.id;
  const handleOpenCard = reader.open;
  const searchInputRef = useRef<HTMLInputElement>(null);
  // A stock/favourite refresh must not trigger an album-wide transition.
  const criteria = useMemo(() => ({ filters, matches, sort: activeSort }), [filters, matches, activeSort]);

  const runFavorite = useMutationLock();
  const favMut = usePlayerMutation({
    mutationFn: ({ cardId, favorite }: { cardId: string; favorite: boolean }) =>
      api.toggleFavorite(player, cardId, favorite),
    onSuccess: (res) => {
      qc.setQueryData<typeof query.data>(
        player.keys.list,
        (data) =>
          data && {
            ...data,
            cards: data.cards.map((item) =>
              item.owned && item.card.id === res.cardId ? { ...item, isFavorite: res.isFavorite } : item,
            ),
          },
      );
      void player.refresh('favorite');
    },
    onError: (err) => notify(err instanceof ApiError ? err.message : t('collection.favoriteFailed')),
  });

  const cards = query.data?.cards ?? EMPTY_CARDS;
  const holdings = useMemo(() => indexHoldings(cards), [cards]);
  const selectedItem = selectedCardId ? holdings.byId.get(selectedCardId) : undefined;
  const { entries: filteredEntries, sequence } = useMemo(
    () =>
      selectCollection(
        criteria.filters.ownership === 'owned' || criteria.filters.favorites || criteria.filters.duplicates
          ? holdings.owned
          : cards,
        criteria,
      ),
    [cards, holdings, criteria],
  );
  const position = selectedCardId ? sequence.indexOf(selectedCardId) : -1;

  // Empty results unmount the grid and its focus anchor. After the dialog
  // leaves the top layer, keep the player next to the action that restores it.
  const wasReading = useRef(false);
  useLayoutEffect(() => {
    if (wasReading.current && !selectedCardId && sequence.length === 0) {
      document.getElementById('collection-reset')?.focus();
    }
    wasReading.current = !!selectedCardId;
  }, [selectedCardId, sequence]);

  const changeSort = (sort: SortState) => {
    setActiveSort(sort);
    savePersistedSort(sort);
  };

  const resetFilters = (term = '') => {
    setSearch(term);
    if (searchInputRef.current && searchInputRef.current.value !== term) {
      searchInputRef.current.value = term;
      searchInputRef.current.dispatchEvent(new Event('input', { bubbles: true }));
    }
    setFilters(NO_FILTERS);
  };

  if (!query.data) {
    return (
      <section className="m3e-surface-panel flex flex-col items-center gap-3 px-6 py-12 text-center">
        {query.isError && !query.isFetching ? (
          <>
            <h2 className="m3-title-medium">{t('collection.failed')}</h2>
            <p className="m3-body-medium">
              {query.error instanceof ApiError ? query.error.message : t('common.tryLater')}
            </p>
            <ExpressiveButton variant="tonal" onClick={() => void query.refetch()}>
              {t('common.reload')}
            </ExpressiveButton>
          </>
        ) : (
          <M3Loading label={t('collection.loading')} />
        )}
      </section>
    );
  }

  const catalogEmpty = cards.length === 0;
  const noFavorites = filters.favorites && !holdings.hasFavorites;
  const noOwnedCards =
    !catalogEmpty &&
    (filters.ownership === 'owned' || filters.favorites || filters.duplicates) &&
    !holdings.owned.length;

  return (
    <div className="flex w-full flex-1 flex-col gap-4 @xl/content:gap-5">
      <CollectionControls
        user={user}
        searchInputRef={searchInputRef}
        lookup={lookup}
        filters={filters}
        onFiltersChange={setFilters}
        sort={activeSort}
        onSortChange={changeSort}
        cards={cards}
        hasArchived={holdings.hasArchived}
        hasExtras={holdings.hasExtras}
        count={filteredEntries.length}
        reset={(byKeyboard) => {
          resetFilters();
          if (byKeyboard) searchInputRef.current?.focus();
        }}
      />

      {searchError ? (
        <section className="ui-arrive m3e-surface-panel flex flex-col items-center gap-3 px-6 py-12 text-center">
          <p>{searchError instanceof ApiError ? searchError.message : t('collection.searchFailed')}</p>
          <ExpressiveButton variant="tonal" onClick={() => void retrySearch()}>
            {t('collection.retrySearch')}
          </ExpressiveButton>
        </section>
      ) : filteredEntries.length === 0 ? (
        <div
          aria-busy={searchPending || query.isFetching}
          className="ui-arrive m3e-surface-panel flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center"
          style={{ backgroundColor: 'var(--md-sys-color-surface-container-low)' }}
        >
          <span
            className="flex h-12 w-12 items-center justify-center rounded-full"
            style={{
              backgroundColor: 'var(--md-sys-color-surface-container-highest)',
              color: 'var(--md-sys-color-on-surface-variant)',
            }}
          >
            <M3Icon name="filter_alt_off" />
          </span>
          <M3eHeading variant="title" size="medium" emphasized level={3}>
            {catalogEmpty
              ? t('collection.noCards')
              : noOwnedCards
                ? t('collection.noOwnedCards')
                : noFavorites
                  ? t('collection.noFavorites')
                  : t('collection.noMatches')}
          </M3eHeading>
          <p className="text-sm" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
            {catalogEmpty
              ? t('collection.waitForCatalog')
              : noOwnedCards
                ? t('collection.startCollecting')
                : noFavorites
                  ? t('collection.startFavorites')
                  : t(matches ? 'collection.tryOtherSearch' : 'collection.tryLessFilters')}
          </p>
        </div>
      ) : (
        <CollectionVirtualGrid
          entries={filteredEntries}
          criteria={criteria}
          pending={searchPending}
          refreshing={query.isFetching}
          returnTo={position < 0 ? (reader.reading?.origin ?? selectedCardId) : selectedCardId}
          statistic={activeSort.by.id}
          onSelect={handleOpenCard}
        />
      )}

      <CollectionCardDetails
        item={selectedItem ?? null}
        initialInstanceCode={position >= 0 && selectedItem ? matches?.get(selectedItem.card.serial) : null}
        related={selectedItem?.card.appearance.panorama ? holdings.pairs : undefined}
        savingFavorite={favMut.isPending}
        holdingLabel={selectedItem ? t('collection.holding', { count: selectedItem.quantity }) : ''}
        navigation={{
          revision,
          dialog: reader.dialog,
          previous: !reader.reading?.origin && position > 0 ? sequence[position - 1] : undefined,
          next: !reader.reading?.origin && position >= 0 ? sequence[position + 1] : undefined,
          origin: reader.reading?.origin,
          open: reader.open,
          follow: reader.follow,
          zoom: !!reader.reading?.zoom,
          setZoom: reader.setZoom,
          cards: holdings.owned,
          search: (term) => {
            reader.dismiss();
            resetFilters(term);
            searchInputRef.current?.scrollIntoView({ block: 'nearest' });
          },
        }}
        onDismiss={reader.dismiss}
        onToggleFavorite={() => {
          if (!selectedItem || favMut.isPending) return;
          void runFavorite(() =>
            favMut.mutateAsync({ cardId: selectedItem.card.id, favorite: !selectedItem.isFavorite }),
          );
        }}
      />
    </div>
  );
}
