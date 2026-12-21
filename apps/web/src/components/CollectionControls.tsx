import {
  ACTIVE_CARD_SYSTEM,
  CARD_INSTANCE_CODE_EXAMPLE,
  CARD_SERIAL_EXAMPLE,
  MAX_COLLECTION_SEARCH_LENGTH,
  RARITIES,
  type UserSummaryDTO,
  type CollectionCardItem,
} from '@hifuu/shared';
import { M3eButton } from '@m3e/react/button';
import { M3eCard } from '@m3e/react/card';
import { M3eFilterChip, M3eFilterChipSet, M3eInputChipSet } from '@m3e/react/chips';
import { M3eHeading } from '@m3e/react/heading';
import { M3eSearchBar } from '@m3e/react/search';
import { useMemo, useState, type Ref } from 'react';
import { formats, t } from '../i18n/index.js';
import { formatCollectionProgress, kindName, rarityName } from '../i18n/presentation.js';
import { DEFAULT_SORT, SORT_OPTIONS, type CollectionFilters, type SortState } from '../lib/collection-view.js';
import type { useCollectionSearch } from '../lib/use-collection-search.js';
import { DelayedProgress, ExpressiveButton, M3Icon } from './m3/ExpressivePrimitives.js';
import { ToggleFilterChip } from './m3/ToggleFilterChip.js';
import { indexMembers } from '../lib/collection-facets.js';
import { AppliedFilter } from './CollectionMembers.js';
import { StockFilters, CollectionRefinement, detailLabels } from './CollectionRefinement.js';
import { SizeTransition } from './SizeTransition.js';

const kindIds = ACTIVE_CARD_SYSTEM.kinds.map(({ id }) => id);

function MultiFilter<Value extends string>({
  label,
  all,
  values,
  selected,
  name,
  onChange,
}: {
  label: string;
  all: string;
  values: readonly Value[];
  selected: readonly Value[];
  name: (value: Value) => string;
  onChange: (next: Value[]) => void;
}) {
  return (
    <fieldset className="multi-filter-group" aria-label={label}>
      <ToggleFilterChip value="ALL" selected={!selected.length} onSelectionChange={() => onChange([])}>
        {all}
      </ToggleFilterChip>
      {values.map((value) => (
        <ToggleFilterChip
          key={value}
          value={value}
          selected={selected.includes(value)}
          onSelectionChange={(include) =>
            onChange(include ? [...selected, value] : selected.filter((item) => item !== value))
          }
        >
          {name(value)}
        </ToggleFilterChip>
      ))}
    </fieldset>
  );
}

interface Props {
  user: UserSummaryDTO;
  cards: readonly CollectionCardItem[];
  searchInputRef: Ref<HTMLInputElement>;
  lookup: ReturnType<typeof useCollectionSearch>;
  filters: CollectionFilters;
  onFiltersChange: (filters: CollectionFilters) => void;
  sort: SortState;
  onSortChange: (sort: SortState) => void;
  hasArchived: boolean;
  hasExtras: boolean;
  count: number;
  reset: (byKeyboard: boolean) => void;
}

export function CollectionControls({
  user,
  cards,
  searchInputRef,
  lookup,
  filters,
  onFiltersChange,
  sort,
  onSortChange,
  hasArchived,
  hasExtras,
  count,
  reset,
}: Props) {
  const [refining, setRefining] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const needPeople = advanced || !!filters.details.members.length;
  const people = useMemo(() => indexMembers(needPeople ? cards : []), [needPeople, cards]);
  const applied = detailLabels(filters.details, people);
  const { search, setSearch, searchPending, searchError } = lookup;
  const { ownership, favorites } = filters;
  const onlyOwned = ownership === 'owned';
  const onlyLocked = ownership === 'locked';
  const sortLabel = t(sort.by.message);
  const direction = t(sort.dir === 'asc' ? 'collection.ascending' : 'collection.descending');
  const description = t('collection.sortLabel', { by: sortLabel, direction });
  const basicLabels = [...filters.kinds.map(kindName), ...filters.rarities.map((rarity) => rarityName(rarity))];
  const filterLabels = [
    ...basicLabels,
    ...(onlyOwned ? [t('collection.ownedOnly')] : []),
    ...(onlyLocked ? [t('collection.lockedOnly')] : []),
    ...(filters.extras ? [t('collection.extras')] : []),
    ...(filters.duplicates ? [t('collection.duplicates')] : []),
    ...(favorites ? [t('collection.favorites')] : []),
  ];
  const hasActiveFilters = search.trim().length > 0 || filterLabels.length > 0 || applied.length > 0;

  return (
    <M3eCard variant="filled" className="app-panel">
      <div slot="content" className="collection-filters">
        <div className="collection-overview">
          <div className="min-w-0">
            <M3eHeading variant="title" size="large" emphasized level={2}>
              {t('collection.progressAndFilters')}
            </M3eHeading>
            <p className="font-display mt-1 text-sm" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
              {formatCollectionProgress(user)}
            </p>
            {(hasArchived || hasExtras) && (
              <p className="collection-muted mt-1 text-sm">{t('collection.onlyActive')}</p>
            )}
            {sort.by.id === 'ownershipRate' && (
              <p className="collection-muted mt-1 text-sm">{t('collection.ownershipRateHelp')}</p>
            )}
          </div>

          <div className="collection-search-row">
            <M3eSearchBar clearable clearLabel={t('collection.clearSearch')} onClear={() => setSearch('')}>
              <M3Icon slot="leading" name="search" />
              <input
                ref={searchInputRef}
                maxLength={MAX_COLLECTION_SEARCH_LENGTH}
                slot="input"
                id="collection-search"
                aria-label={t('collection.search')}
                aria-describedby="collection-search-help"
                placeholder={t('collection.search')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </M3eSearchBar>
            <M3eButton
              id="collection-refine"
              className="collection-refine"
              variant="tonal"
              aria-expanded={refining ? 'true' : 'false'}
              aria-controls="collection-options"
              onClick={() => setRefining(!refining)}
            >
              <M3Icon slot="icon" name="tune" />
              {refining ? t('collection.fold') : t('collection.filters')}
            </M3eButton>
          </div>
        </div>
        {searchPending && (
          <div className="relative h-0">
            <DelayedProgress label={t('collection.searching')} />
          </div>
        )}
        {/* Blur precedes click. Keep the help in place while a query is active so
            a pressed filter cannot move away before pointerup. */}
        <div className="ui-fold" data-expanded={!!search}>
          <div>
            <p id="collection-search-help" className="collection-muted m3-body-small pt-2">
              {t('collection.searchHelp', { serial: CARD_SERIAL_EXAMPLE, code: CARD_INSTANCE_CODE_EXAMPLE })}
            </p>
          </div>
        </div>
        <div id="collection-options" className="ui-fold" data-expanded={refining}>
          <div>
            <div className="collection-criteria">
              <MultiFilter
                label={t('collection.filterKind')}
                all={t('collection.allKinds')}
                values={kindIds}
                selected={filters.kinds}
                name={kindName}
                onChange={(kinds) => onFiltersChange({ ...filters, kinds })}
              />
              <MultiFilter
                label={t('collection.filterRarity')}
                all={t('collection.allRarities')}
                values={RARITIES}
                selected={filters.rarities}
                name={rarityName}
                onChange={(rarities) => onFiltersChange({ ...filters, rarities })}
              />
              <StockFilters hasExtras={hasExtras} filters={filters} update={onFiltersChange} />
              <M3eButton
                variant="tonal"
                className="album-refine-trigger"
                disabled={!!searchError}
                aria-haspopup="dialog"
                onClick={() => setAdvanced(true)}
              >
                <M3Icon slot="icon" name="tune" />
                {t('collection.advanced')}
              </M3eButton>
              <details className="collection-sort min-w-0">
                <summary className="collection-muted m3-label-medium flex min-h-12 w-fit cursor-pointer items-center">
                  <span>{description}</span>
                  <M3Icon name="chevron_right" className="ms-1 shrink-0" />
                </summary>

                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-4">
                  <M3eFilterChipSet className="max-w-full" aria-label={t('collection.sortOrder')}>
                    {SORT_OPTIONS.map((opt) => (
                      <M3eFilterChip
                        key={opt.id}
                        value={opt.id}
                        selected={sort.by.id === opt.id}
                        onBeforeInput={(event) => {
                          event.preventDefault();
                          if (opt.id !== sort.by.id) onSortChange({ ...sort, by: opt, dir: opt.dir });
                        }}
                      >
                        <M3Icon slot="icon" name={opt.icon} />
                        {t(opt.message)}
                      </M3eFilterChip>
                    ))}
                  </M3eFilterChipSet>

                  <M3eButton
                    variant="text"
                    size="extra-small"
                    className="collection-sort-dir shrink-0"
                    aria-label={
                      sort.dir === 'asc' ? t('collection.switchToDescending') : t('collection.switchToAscending')
                    }
                    onClick={() => onSortChange({ ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}
                  >
                    <M3Icon slot="icon" name={sort.dir === 'asc' ? 'arrow_upward' : 'arrow_downward'} />
                    {direction}
                  </M3eButton>
                  <ToggleFilterChip
                    selected={sort.pinFavorites}
                    onSelectionChange={(pinFavorites) => onSortChange({ ...sort, pinFavorites })}
                  >
                    {t('collection.pinFavorites')}
                  </ToggleFilterChip>
                </div>
              </details>
            </div>
          </div>
        </div>
        <SizeTransition>
          {(hasActiveFilters ||
            sort.pinFavorites ||
            sort.by.id !== DEFAULT_SORT.by.id ||
            sort.dir !== DEFAULT_SORT.dir) && (
            <div className="collection-applied collection-muted m3-body-small ui-arrive">
              {filterLabels.length > 0 && <span className="collection-folded-info">{formats.list(filterLabels)}</span>}
              <span className="collection-folded-info">{description}</span>
              {sort.pinFavorites && <span>{t('collection.pinFavorites')}</span>}
              {applied.length > 0 && (
                <M3eInputChipSet aria-label={t('collection.advanced')}>
                  {applied.map(({ key, label, clear }) => (
                    <AppliedFilter
                      key={key}
                      label={label}
                      remove={() => onFiltersChange({ ...filters, details: { ...filters.details, ...clear } })}
                    />
                  ))}
                </M3eInputChipSet>
              )}
              {hasActiveFilters && !searchPending && !searchError && (
                <output>{t('collection.matchCount', { count: count })}</output>
              )}
              {hasActiveFilters && (
                <ExpressiveButton
                  id="collection-reset"
                  variant="text"
                  size="small"
                  iconName="restart_alt"
                  onClick={(event) => reset(event instanceof MouseEvent && event.detail === 0)}
                >
                  {t('collection.resetFilters')}
                </ExpressiveButton>
              )}
            </div>
          )}
        </SizeTransition>
        {advanced && (
          <CollectionRefinement
            hasExtras={hasExtras}
            cards={cards}
            people={people}
            filters={filters}
            update={(next) => {
              onFiltersChange(next);
              if (refining) {
                setRefining(false);
                document.getElementById('collection-refine')?.focus({ preventScroll: true });
              }
            }}
            matches={lookup.matches}
            within={[...basicLabels, ...(search.trim() ? [search.trim()] : [])]}
            pending={searchPending}
            failed={!!searchError}
            onDismiss={() => setAdvanced(false)}
          />
        )}
      </div>
    </M3eCard>
  );
}
