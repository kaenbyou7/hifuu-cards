import { Pagination, usePageSlice } from '../components/Pagination.js';
import { SizeTransition } from '../components/SizeTransition.js';
import { formats, t } from '../i18n/index.js';
import { rarityName } from '../i18n/presentation.js';
import {
  ACTIVE_CARD_SYSTEM,
  ACTIVE_SYSTEM_LOOKUP,
  CHEST_MILESTONES,
  LEVEL_SHARDS,
  formatCardSerial,
  sanitizeDisplayText,
  RARITIES,
  type Rarity,
  type SalvagePreviewItemDTO,
} from '@hifuu/shared';
import { M3eCard } from '@m3e/react/card';
import { ToggleFilterChip } from '../components/m3/ToggleFilterChip.js';
import { M3eFilterChip, M3eFilterChipSet } from '@m3e/react/chips';
import { M3eHeading } from '@m3e/react/heading';
import { useMutationLock, usePageFeedback, usePlayerMutation, usePlayerSession } from '../lib/player-session.js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActionLabel, ExpressiveButton, M3Icon, ReadQueryFallback } from '../components/m3/ExpressivePrimitives.js';
import { marketQueryOptions } from '../lib/queries.js';
import { api, ApiError, type CraftCatalogItemDTO, type MarketStateDTO } from '../lib/api.js';
import { AchievementPanel } from '../components/AchievementPanel.js';
import { DailyShelf } from '../market/DailyShelf.js';
import { MarketPackCard, formatPackSpec } from '../market/MarketPackCard.js';
import { useMarketOrders } from '../market/use-market-orders.js';
import { useContentChange } from '../theme/motion.js';
import { soundEngine } from '../lib/audio.js';
import { closeDialog, dismissDialog, handleDialogEscape } from '../lib/dialog.js';

type CraftFilterTab = 'all' | 'high' | 'mid' | 'normal';

const EMPTY_SALVAGE_PREVIEW: readonly SalvagePreviewItemDTO[] = [];
const EMPTY_CRAFT_CATALOG: readonly CraftCatalogItemDTO[] = [];

function SalvageConfirmation({
  selection,
  count,
  shards,
  onDismiss,
  onConfirm,
}: {
  selection: SalvagePreviewItemDTO[];
  count: number;
  shards: number;
  onDismiss: (confirmed: boolean) => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const cards = useMemo(
    () => selection.flatMap((tier) => tier.cards).toSorted((a, b) => a.serial - b.serial),
    [selection],
  );
  const { items, controls } = usePageSlice(cards, 6);
  const summaryId = useId();
  const title = useRef<ComponentRef<typeof M3eHeading>>(null);

  // The action row may be several screens below the first item. Start
  // reading at the heading, including when paging through a long list.
  const readFromTop = useCallback(() => {
    title.current?.focus({ preventScroll: true });
    if (dialogRef.current) dialogRef.current.scrollTop = 0;
  }, []);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    readFromTop();
    return () => closeDialog(dialog);
  }, [readFromTop]);

  const close = (confirmed: boolean) => {
    if (dismissDialog(dialogRef.current, () => onDismiss(confirmed)) && confirmed) onConfirm();
  };

  return (
    <dialog
      ref={dialogRef}
      className="market-salvage-dialog"
      aria-labelledby={titleId}
      aria-describedby={summaryId}
      onKeyDownCapture={handleDialogEscape}
      onCancel={(event) => {
        event.preventDefault();
        close(false);
      }}
    >
      <M3eHeading id={titleId} ref={title} tabIndex={-1} variant="headline" size="small" level={2}>
        {t('market.salvageConfirmTitle')}
      </M3eHeading>
      <div id={summaryId} className="m3-body-medium my-4 space-y-2">
        <div className="font-display">
          {formats.list(
            selection
              .filter((item) => item.duplicateCount > 0)
              .map((item) =>
                t('market.salvageBreakdown', { rarity: rarityName(item.rarity), count: item.duplicateCount }),
              ),
          )}
        </div>
        <div>{t('market.keepCards')}</div>
        <p>{t('market.salvagePreview', { count, shards })}</p>
      </div>
      <ul className="salvage-cards" key={controls.page}>
        {items.map((card) => (
          <li key={card.keptCode} className="m3-body-medium ui-arrive">
            <div className="m3-title-small">
              {t('market.salvageCard', {
                serial: formatCardSerial(card.serial),
                name: sanitizeDisplayText(card.name, { fallback: t('card.unnamed') }),
              })}
            </div>
            <div className="m3-body-small font-display">
              {t('market.salvageRetain', { count: card.duplicateCount, code: card.keptCode })}
            </div>
          </li>
        ))}
      </ul>
      <Pagination
        label={t('market.salvageList')}
        {...controls}
        setPage={(page) => {
          controls.setPage(page);
          readFromTop();
        }}
      />
      <div className="flex flex-wrap justify-end gap-2 mt-3">
        <ExpressiveButton variant="text" onClick={() => close(false)}>
          {t('common.cancel')}
        </ExpressiveButton>
        <ExpressiveButton disabled={count <= 0} onClick={() => close(true)}>
          {t('market.salvageConfirmAction', { count })}
        </ExpressiveButton>
      </div>
    </dialog>
  );
}

export function MarketPage() {
  const qc = useQueryClient();
  const player = usePlayerSession();
  const { isVisible, notify, report } = usePageFeedback();
  const marketQuery = useQuery(marketQueryOptions(player));
  const [salvageRarities, setSalvageRarities] = useState<Rarity[]>(() => [
    ...ACTIVE_SYSTEM_LOOKUP.defaultSalvageRarities,
  ]);
  const [craftFilter, setCraftFilter] = useState<CraftFilterTab>('all');

  const data = marketQuery.data;
  const refreshAt =
    data && marketQuery.dataUpdatedAt + Math.min(data.secondsRemaining, data.base?.nextRegenInSec ?? Infinity) * 1000;
  useEffect(() => {
    if (!refreshAt) return;
    const timer = window.setTimeout(
      () => {
        void qc.invalidateQueries({ queryKey: player.keys.market });
      },
      Math.max(0, refreshAt - Date.now()) + 100,
    );
    return () => window.clearTimeout(timer);
  }, [player.keys.market, qc, refreshAt]);

  const salvageMut = usePlayerMutation({
    mutationFn: (selection: SalvagePreviewItemDTO[]) => api.salvageDuplicates(player, selection),
    onSuccess: (res) => {
      if (isVisible()) soundEngine.playSwish();
      const summary = t('market.salvaged', { count: res.salvagedCards, shards: res.shardsGained });
      const quantities = ACTIVE_CARD_SYSTEM.rarities.flatMap(({ code }) => {
        const count = res.byRarity[code];
        return count ? [t('typography.itemQuantity', { item: rarityName(code), count })] : [];
      });
      report(summary, [summary, formats.list(quantities)].join('\n'));
      return player.refresh('salvage');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'SALVAGE_PREVIEW_CHANGED') {
        const preview = err.salvagePreview;
        if (preview)
          qc.setQueryData<MarketStateDTO>(
            player.keys.market,
            (state) => state && { ...state, salvagePreview: preview },
          );
        void qc.invalidateQueries({ queryKey: player.keys.market });
      }
      notify(err instanceof ApiError ? err.message : t('market.salvageFailed'));
    },
  });

  const salvagePreview = data?.salvagePreview ?? EMPTY_SALVAGE_PREVIEW;
  const craftCatalog = data?.craftCatalog ?? EMPTY_CRAFT_CATALOG;
  const runSalvage = useMutationLock();
  const craftFocusRef = useRef<HTMLElement | null>(null);
  const craftGridRef = useRef<HTMLDivElement>(null);
  const workshopHeadingRef = useRef<ComponentRef<typeof M3eHeading>>(null);
  const orders = useMarketOrders(data, craftGridRef, salvageMut.isPending);
  useContentChange(craftGridRef, craftFilter);

  useLayoutEffect(
    () => () => {
      craftFocusRef.current = null;
    },
    [],
  );

  useLayoutEffect(() => {
    const trigger = craftFocusRef.current;
    if (!trigger || orders.busy || !isVisible()) return;
    craftFocusRef.current = null;
    if (document.activeElement !== trigger && document.activeElement !== document.body) return;
    const choices = Array.from(craftGridRef.current?.querySelectorAll<HTMLElement>('[role="button"]') ?? []);
    const target = choices.includes(trigger)
      ? trigger
      : (choices.find((item) => trigger.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING) ??
        choices[0] ??
        workshopHeadingRef.current);
    target?.focus();
  }, [orders.busy, isVisible]);

  const selectedSalvageSummary = useMemo(() => {
    const activeSet = new Set(salvageRarities);
    const selection = salvagePreview.filter((item) => activeSet.has(item.rarity));
    let count = 0;
    let gain = 0;
    for (const item of selection) {
      count += item.duplicateCount;
      gain += item.totalShards;
    }
    return { selection, count, gain };
  }, [salvagePreview, salvageRarities]);
  // Background refetches must not change the intent displayed in an open dialog.
  const [confirmSalvage, setConfirmSalvage] = useState<typeof selectedSalvageSummary | null>(null);

  useLayoutEffect(() => () => setConfirmSalvage(null), []);

  const filteredCraftCatalog = useMemo(() => {
    return craftCatalog.filter((entry) => {
      if (craftFilter === 'all') return true;
      if (craftFilter === 'high') return entry.pack.shelf === 'gold' || entry.pack.shelf === 'purple';
      if (craftFilter === 'mid') return entry.tierGroup === 'blue_special';
      return entry.pack.shelf === 'normal';
    });
  }, [craftCatalog, craftFilter]);

  if (!data) {
    return (
      <ReadQueryFallback
        loadingLabel={t('market.loading')}
        errorLabel={t('market.failed')}
        failed={marketQuery.isError && !marketQuery.isFetching}
        onRetry={() => void marketQuery.refetch()}
      />
    );
  }

  const { base, shards, achievements } = data;
  const lackBase = !base?.quantity;
  const hasSalvageableCards = salvagePreview.some((item) => item.duplicateCount > 0);

  const handleCraft = (packId: string, expectedCostShards: number, event: Event) => {
    if (!orders.submit({ kind: 'craft', packId, expectedCostShards }, event)) return;
    const trigger = event.currentTarget;
    craftFocusRef.current = trigger instanceof HTMLElement && document.activeElement === trigger ? trigger : null;
  };

  return (
    <div className="market-page flex w-full flex-col gap-5 @xl/content:gap-6">
      <DailyShelf data={data} orders={orders} />

      <M3eCard variant="filled" className="app-panel">
        <div slot="content" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <M3eHeading ref={workshopHeadingRef} tabIndex={-1} variant="title" size="large" emphasized level={2}>
                {t('market.workshop')}
              </M3eHeading>
              <p
                className="font-display m3-body-medium mt-1"
                style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
              >
                {t('market.workshopDescription')}
              </p>
              <p className="market-supporting m3-body-small mt-1">
                {t('market.levelRewards', { shards: LEVEL_SHARDS, ...CHEST_MILESTONES })}
              </p>
            </div>

            <div className="market-shards font-display m3-title-small inline-flex items-center gap-2 rounded-full px-4 py-2">
              <M3Icon name="auto_awesome_mosaic" />
              <span key={shards} className="ui-arrive">
                {t('market.shards', { count: shards })}
              </span>
            </div>
          </div>

          <div
            className="market-salvage-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-3.5 @xl/content:p-4"
            style={{ backgroundColor: 'var(--md-sys-color-surface-container-low)' }}
          >
            <div className="min-w-0 space-y-2">
              <p className="m3-body-small">{t('market.chooseSalvage')}</p>
              <p className="m3-body-small market-supporting">{t('market.keepCards')}</p>
              <fieldset className="multi-filter-group" aria-label={t('market.chooseSalvage')}>
                {RARITIES.map((rarity) => {
                  const info = salvagePreview.find((p) => p.rarity === rarity);
                  const cnt = info?.duplicateCount ?? 0;
                  const selected = salvageRarities.includes(rarity);
                  return (
                    <ToggleFilterChip
                      key={rarity}
                      value={rarity}
                      selected={selected}
                      onSelectionChange={(include) =>
                        setSalvageRarities((prev) => (include ? [...prev, rarity] : prev.filter((x) => x !== rarity)))
                      }
                    >
                      <span className="market-control-label">
                        {info && cnt > 0
                          ? t('market.salvageTier', {
                              rarity: rarityName(rarity),
                              count: cnt,
                              shards: info.shardsPerCard,
                            })
                          : t('market.salvageTierEmpty', { rarity: rarityName(rarity) })}
                      </span>
                    </ToggleFilterChip>
                  );
                })}
              </fieldset>

              <p
                key={selectedSalvageSummary.gain}
                className="ui-arrive font-display m3-body-small"
                style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
              >
                {selectedSalvageSummary.count > 0
                  ? t('market.salvagePreview', {
                      count: selectedSalvageSummary.count,
                      shards: selectedSalvageSummary.gain,
                    })
                  : hasSalvageableCards
                    ? salvageRarities.length > 0
                      ? t('market.noSelectedDuplicates')
                      : null
                    : t('market.salvageEmptyHelp')}
              </p>
            </div>

            <ExpressiveButton
              variant={selectedSalvageSummary.count > 0 ? 'tonal' : 'outlined'}
              size="small"
              iconName="recycling"
              disabled={selectedSalvageSummary.count === 0 || marketQuery.isRefetchError || orders.busy}
              onClick={() => setConfirmSalvage(selectedSalvageSummary)}
            >
              <span className="market-control-label">
                <ActionLabel
                  active={salvageMut.isPending}
                  activeLabel={t('market.salvaging')}
                  label={t('market.salvageAction')}
                />
              </span>
            </ExpressiveButton>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <M3eFilterChipSet className="max-w-full" aria-label={t('market.filterCraft')}>
              {(
                [
                  ['all', t('market.allCraft')],
                  ['high', t('market.legendaryAndEpic')],
                  ['mid', t('market.rareAndWish')],
                  ['normal', t('market.shelf.normal')],
                ] as const
              ).map(([tabId, label]) => (
                <M3eFilterChip
                  key={tabId}
                  value={tabId}
                  selected={craftFilter === tabId}
                  onBeforeInput={(ev) => {
                    ev.preventDefault();
                    setCraftFilter(tabId);
                  }}
                >
                  <span className="market-control-label">{label}</span>
                </M3eFilterChip>
              ))}
            </M3eFilterChipSet>
            {filteredCraftCatalog.some((entry) => entry.dailyLimit !== null) && (
              <span
                className="font-display m3-label-medium"
                style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
              >
                {t('market.dailyRefresh', { time: formats.dailyResetTime() })}
              </span>
            )}
          </div>

          {filteredCraftCatalog.some((entry) => entry.tierGroup === 'blue_special') && (
            <p className="ui-arrive m3-body-small" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
              {t('market.sharedCraftQuota')}
            </p>
          )}

          <SizeTransition>
            <div ref={craftGridRef} className="market-grid">
              {filteredCraftCatalog.map(({ pack, costShards, dailyLimit, remainingToday }) => {
                const soldOutToday = remainingToday !== null && remainingToday <= 0;
                const lackShards = shards < costShards;
                return (
                  <MarketPackCard
                    key={pack.id}
                    pack={pack}
                    spec={formatPackSpec(pack)}
                    quota={
                      dailyLimit === null
                        ? t('market.unlimitedCraft')
                        : t('market.craftRemaining', { remaining: remainingToday ?? dailyLimit, limit: dailyLimit })
                    }
                    action={
                      soldOutToday
                        ? t('market.craftLimitReached')
                        : lackBase
                          ? t('market.craftNeedBase', { cost: costShards })
                          : lackShards
                            ? t('market.craftCost', { cost: costShards, missing: costShards - shards })
                            : t('market.craftAction', { cost: costShards })
                    }
                    icon={soldOutToday ? 'event_busy' : lackShards || lackBase ? 'lock' : 'auto_awesome_mosaic'}
                    busy={orders.pending?.kind === 'craft' && orders.pending.packId === pack.id}
                    claimed={soldOutToday}
                    disabled={orders.busy}
                    onSelect={
                      soldOutToday || lackBase || lackShards
                        ? undefined
                        : (id, event) => handleCraft(id, costShards, event)
                    }
                  />
                );
              })}
            </div>
          </SizeTransition>
        </div>
      </M3eCard>
      {confirmSalvage && (
        <SalvageConfirmation
          selection={confirmSalvage.selection}
          count={confirmSalvage.count}
          shards={confirmSalvage.gain}
          onDismiss={(confirmed) => {
            setConfirmSalvage(null);
            if (confirmed) workshopHeadingRef.current?.focus({ preventScroll: true });
          }}
          onConfirm={() => {
            void runSalvage(() => salvageMut.mutateAsync(confirmSalvage.selection));
          }}
        />
      )}

      {achievements.length > 0 && <AchievementPanel achievements={achievements} />}
    </div>
  );
}
