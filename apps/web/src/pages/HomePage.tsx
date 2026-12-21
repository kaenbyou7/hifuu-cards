import { PackInventory } from '../opening/PackInventory.js';
import { PackInfo } from '../opening/PackInfo.js';
import { t } from '../i18n/index.js';
import { formatChestReward, formatCollectionProgress, isPackAvailable } from '../i18n/presentation.js';
import type { Composition, UserSummaryDTO } from '@hifuu/shared';
import { M3eCard } from '@m3e/react/card';
import { M3eHeading } from '@m3e/react/heading';
import { meKey, packQuery } from '../lib/queries.js';
import { useMutationLock, usePageFeedback, usePlayerMutation, usePlayerSession } from '../lib/player-session.js';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useReducedMotion } from '../theme/motion.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LevelChestButton } from '../components/LevelChestButton.js';
import { PlayerExperience } from '../components/PlayerExperience.js';
import { ExpressiveButton, M3Icon, M3Loading } from '../components/m3/ExpressivePrimitives.js';
import { PendingReceipt } from '../components/PendingReceipt.js';
import { api, ApiError } from '../lib/api.js';
import { useOpening } from '../opening/use-opening.js';
import { PackDesk } from '../opening/PackDesk.js';
import { DrawResults } from '../opening/DrawResults.js';
import { OpeningLayout } from '../opening/OpeningLayout.js';
import { soundEngine } from '../lib/audio.js';

export function HomePage({
  user: liveUser,
  meUpdatedAt,
  meRefreshFailed,
}: {
  user: UserSummaryDTO;
  meUpdatedAt: number;
  meRefreshFailed: boolean;
}) {
  const qc = useQueryClient();
  const player = usePlayerSession();
  const { isVisible, notify, report } = usePageFeedback();
  const opening = useOpening(liveUser, meUpdatedAt);
  const { receipt, transition, view } = opening;
  const user = transition?.user ?? liveUser;
  const [composition, setComposition] = useState<Composition>('th07');
  const [keyword, setKeyword] = useState('');
  const [selectedPackId, setSelectedPackId] = useState(user.basePackId);
  const [printedPackId, setPrintedPackId] = useState<string>();
  const reducedMotion = useReducedMotion();

  const choose = useCallback(
    (id: string) => {
      setSelectedPackId(id);
      // In a one-column layout the inventory sits below the wrapper. Restore
      // the seam above the fold, clear of the sticky bar, after changing packs.
      const page = document.getElementById('app-scroll-region');
      if (page && page.scrollTop > 0) {
        page.scrollTo({ top: 0, behavior: reducedMotion ? 'instant' : 'smooth' });
      }
    },
    [reducedMotion],
  );

  const regenDeadlineMs =
    liveUser.basePackNextRegenInSec === null || meUpdatedAt <= 0
      ? null
      : meUpdatedAt + liveUser.basePackNextRegenInSec * 1000;

  useEffect(() => {
    if (regenDeadlineMs === null) return;
    const timer = window.setTimeout(
      () => {
        void qc.invalidateQueries({ queryKey: meKey });
      },
      Math.max(0, regenDeadlineMs - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [qc, regenDeadlineMs]);

  const runChest = useMutationLock();

  const packsQuery = useQuery(packQuery(player, liveUser.catalogRevision));
  const allPacks = packsQuery.data?.packs ?? [];
  const trayPacks = useMemo(
    () => packsQuery.data?.packs.filter((p) => p.isFreeBase || (user.packs[p.id] ?? 0) > 0) ?? [],
    [packsQuery.data, user.packs],
  );
  const targetPack =
    transition?.pack ??
    trayPacks.find((p) => p.id === selectedPackId) ??
    trayPacks.find((p) => p.id === printedPackId) ??
    trayPacks[0] ??
    allPacks[0];
  // The visible sleeve still identifies the controls even if the refresh
  // removes it from the tray, e.g. after using the last pack in another tab.
  const currentPack = transition?.pack ?? allPacks.find((p) => p.id === printedPackId) ?? targetPack;
  const firstAlternative = useRef<HTMLButtonElement>(null);
  const alternatives = trayPacks.filter(
    (pack) => pack.id !== currentPack?.id && (user.packs[pack.id] ?? 0) > 0 && isPackAvailable(pack),
  );
  const browsePacks = () => {
    const choice = firstAlternative.current;
    if (!choice) return;
    choice.focus({ preventScroll: true });
    choice.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reducedMotion ? 'instant' : 'smooth' });
  };
  const pendingPack = allPacks.find(({ id }) => id === receipt?.pending.input.packId);

  const openChestMut = usePlayerMutation({
    mutationFn: () => api.openChest(player, user.chests === 1 ? 'one' : 'all'),
    onSuccess: ({ rewards }) => {
      const { summary, history } = formatChestReward(rewards);
      report(summary, history);
      if (isVisible()) soundEngine.playChestPop();
      return player.refresh('chest');
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : t('chest.failed'));
    },
  });

  const chestOpening = openChestMut.isPending;
  const stock = !transition && opening.checkingStock && (
    <div className="desk-actions">
      <output className="m3-body-medium">{t(meRefreshFailed ? 'draw.stockFailed' : 'draw.checkingStock')}</output>
      {meRefreshFailed && (
        <ExpressiveButton variant="tonal" onClick={() => void qc.invalidateQueries({ queryKey: meKey })}>
          {t('draw.retryStock')}
        </ExpressiveButton>
      )}
    </div>
  );

  if (view && !transition) {
    const previous = allPacks.find((p) => p.id === view.result.packId);
    const remaining = user.packs[view.result.packId] ?? 0;
    return (
      <OpeningLayout scene={view.page}>
        <DrawResults
          {...view}
          onPage={opening.showPage}
          stock={stock}
          remaining={remaining}
          onBack={() => {
            setPrintedPackId(undefined);
            opening.dismiss();
            requestAnimationFrame(() =>
              document.querySelector<HTMLElement>('#draw-single, #browse-packs')?.focus({ preventScroll: true }),
            );
          }}
          onAgain={
            previous && !opening.disabled && remaining > 0 && isPackAvailable(previous)
              ? () => {
                  void opening.open(previous, 1, view.result.keyword, view.result.composition);
                }
              : undefined
          }
        />
      </OpeningLayout>
    );
  }

  return (
    <OpeningLayout scene="desk">
      <M3eCard variant="filled" className="app-panel home-progress">
        <div slot="content" className="space-y-3">
          <div className="home-player flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span
              key={user.level}
              className="level-badge font-display m3-title-medium-emphasized inline-flex max-w-full items-center rounded-2xl bg-[var(--md-sys-color-primary-container)] px-3 py-2 text-[var(--md-sys-color-on-primary-container)]"
            >
              {t('player.level', { level: user.level })}
            </span>
            <div className="home-player-info min-w-0 flex-1">
              <div className="m3-title-small truncate">{user.displayName}</div>
              <p className="font-display m3-body-small mt-0.5 text-balance text-[var(--md-sys-color-on-surface-variant)]">
                {formatCollectionProgress(user)}
              </p>
            </div>
            <LevelChestButton
              count={user.chests}
              busy={chestOpening}
              disabled={opening.disabled || allPacks.length === 0}
              onOpen={() => {
                if (chestOpening || opening.disabled) return;
                void runChest(() => openChestMut.mutateAsync());
              }}
            />
          </div>

          <PlayerExperience user={user} />
        </div>
      </M3eCard>

      <section className="m3e-surface-panel home-pack-info min-w-0 px-4 py-4 @xl/content:px-6 @xl/content:py-5">
        <PackInfo
          currentPack={currentPack}
          user={user}
          composition={currentPack?.filter.theme === 'pilgrimage' ? composition : undefined}
        />
        {stock}
        {receipt && (
          <PendingReceipt
            key={receipt.pending.requestId}
            startedAt={receipt.pending.startedAt}
            busy={chestOpening}
            operation={{ kind: 'draw', count: receipt.pending.input.count }}
            summary={t(pendingPack ? 'receipt.draw' : 'receipt.drawUnknown', {
              pack: receipt.pending.input.composition
                ? t('pack.choice', { work: t(`work.${receipt.pending.input.composition}`) })
                : (pendingPack?.name ?? ''),
              count: receipt.pending.input.count,
              keyword: receipt.pending.input.keyword
                ? t('receipt.keyword', { keyword: receipt.pending.input.keyword })
                : '',
            })}
            onLookup={receipt.lookup}
            onResubmit={receipt.resubmit}
            onDismiss={receipt.dismiss}
          />
        )}

        {packsQuery.isLoading ? (
          <M3Loading label={t('pack.loading')} />
        ) : packsQuery.isError && !packsQuery.data ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <p>{packsQuery.error instanceof ApiError ? packsQuery.error.message : t('pack.failed')}</p>
            <ExpressiveButton variant="tonal" onClick={() => void packsQuery.refetch()}>
              {t('pack.retry')}
            </ExpressiveButton>
          </div>
        ) : !currentPack ? (
          <div className="flex max-w-sm flex-col items-center justify-center gap-3 py-12 text-center">
            <span
              className="flex h-12 w-12 items-center justify-center rounded-full"
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-highest)',
                color: 'var(--md-sys-color-on-surface-variant)',
              }}
            >
              <M3Icon name="inventory_2" />
            </span>
            <M3eHeading variant="title" size="medium" emphasized level={3}>
              {t('pack.catalogPending')}
            </M3eHeading>
            <p className="m3-body-medium text-[var(--md-sys-color-on-surface-variant)]">{t('pack.catalogEmpty')}</p>
          </div>
        ) : null}
      </section>

      {currentPack && targetPack && (
        <PackDesk
          progress={opening.progress}
          insertRef={opening.insert}
          pack={currentPack}
          sleeve={targetPack}
          onPaint={(id) => {
            setPrintedPackId(id);
            // Commit a fallback after depletion, so replenishing the old
            // pack later cannot take the selection back.
            if (id !== selectedPackId && !trayPacks.some((p) => p.id === selectedPackId)) {
              setSelectedPackId(id);
            }
          }}
          quantity={user.packs[currentPack.id] ?? 0}
          alternatives={alternatives.length}
          onBrowse={browsePacks}
          disabled={opening.disabled || chestOpening}
          phase={transition?.phase ?? 'sealed'}
          composition={composition}
          onComposition={setComposition}
          keyword={keyword}
          onKeyword={setKeyword}
          onReplay={opening.replay}
          onOpen={(count, term) => {
            if (!chestOpening)
              void opening.open(
                currentPack,
                count,
                term,
                currentPack.filter.theme === 'pilgrimage' ? composition : undefined,
              );
          }}
        />
      )}

      <PackInventory
        user={user}
        selectedId={currentPack?.id}
        suggestedId={alternatives[0]?.id}
        suggestedRef={firstAlternative}
        trayPacks={trayPacks}
        rewards={openChestMut.data?.rewards}
        deadline={regenDeadlineMs}
        disabled={chestOpening || !!receipt}
        locked={!!transition}
        pending={!!receipt}
        choose={choose}
      />
    </OpeningLayout>
  );
}
