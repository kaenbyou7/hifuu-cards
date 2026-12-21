import { NOVELTY_RATE, type Composition, type PackDefinitionDTO, type UserSummaryDTO } from '@hifuu/shared';
import { M3eButton } from '@m3e/react/button';
import { M3eHeading } from '@m3e/react/heading';
import { keepPreviousData, skipToken, useQuery } from '@tanstack/react-query';
import { memo, useId, useState } from 'react';
import { RarityBadge } from '../card-content/RarityBadge.js';
import { DelayedProgress, M3Icon, ReadQueryError } from '../components/m3/ExpressivePrimitives.js';
import { formats, t } from '../i18n/index.js';
import { formatPity, isPackAvailable } from '../i18n/presentation.js';
import { api, ApiError } from '../lib/api.js';
import { usePlayerSession } from '../lib/player-session.js';

export const PackInfo = memo(function PackInfo({
  currentPack,
  composition,
  user,
}: {
  composition?: Composition;
  currentPack?: PackDefinitionDTO;
  user: UserSummaryDTO;
}) {
  const [showOdds, setShowOdds] = useState(false);
  const oddsId = useId();
  const player = usePlayerSession();
  const oddsPackId =
    currentPack && !currentPack.filter.anomaly && isPackAvailable(currentPack) ? currentPack.id : undefined;
  const oddsQuery = useQuery({
    queryKey: [...player.keys.odds(oddsPackId, user), user.uniqueCards, composition],
    queryFn: oddsPackId ? () => api.odds(player, oddsPackId, composition) : skipToken,
    enabled: showOdds && Boolean(oddsPackId),
    placeholderData: keepPreviousData,
  });

  const pending = showOdds && !!oddsPackId && (oddsQuery.isPending || oddsQuery.isPlaceholderData);
  const pity = oddsQuery.data ? formatPity(oddsQuery.data) : null;
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="pack-caption ui-arrive min-w-0 flex-auto basis-32" key={currentPack?.id}>
          <M3eHeading variant="title" size="large" emphasized level={2}>
            {currentPack?.name ?? t('pack.noPacks')}
          </M3eHeading>
          {currentPack && (
            <p className="m3-body-medium mt-1 text-[var(--md-sys-color-on-surface-variant)]">
              <span className={currentPack.filter.anomaly ? 'letter-clue' : 'pack-blurb'}>
                {t('pack.description', { count: currentPack.cardsPerPack, description: currentPack.description })}
              </span>
              <span className={currentPack.filter.anomaly ? 'letter-rule' : 'pack-brief'}>
                {currentPack.filter.anomaly
                  ? t('draw.enclosureRule')
                  : t('pack.brief', { cards: currentPack.cardsPerPack, count: user.packs[currentPack.id] ?? 0 })}
              </span>
            </p>
          )}
        </div>
        {oddsPackId && (
          <M3eButton
            variant="tonal"
            size="small"
            toggle
            aria-expanded={showOdds ? 'true' : 'false'}
            aria-controls={oddsId}
            selected={showOdds}
            onBeforeInput={(event) => {
              event.preventDefault();
              setShowOdds((v) => !v);
            }}
          >
            <M3Icon slot="icon" name="percent" />
            {t('draw.showOdds')}
          </M3eButton>
        )}
      </div>

      {pending && (
        <div className="relative h-0">
          <DelayedProgress label={t('common.loading')} />
        </div>
      )}
      <div
        id={oddsId}
        className="ui-fold pack-odds"
        data-expanded={showOdds && !!oddsPackId && !!oddsQuery.data}
        aria-busy={pending}
        inert={!showOdds || pending || !oddsPackId}
      >
        <div>
          {oddsQuery.data && (
            <div className="m3-label-medium mt-3.5 space-y-3 rounded-2xl bg-[var(--md-sys-color-surface-container)] p-[12px] text-center">
              {pity?.next && (
                <p aria-hidden={pending} className="odds-value m3-title-small text-[var(--md-sys-color-primary)]">
                  {pity.next}
                </p>
              )}
              {!pending && (
                <p className="odds-value">
                  {oddsQuery.data.missing === 0
                    ? t('draw.complete')
                    : t('draw.pool', { total: oddsQuery.data.poolSize, count: oddsQuery.data.missing })}
                </p>
              )}
              <p className="pack-brief">{currentPack?.description}</p>
              <p>{t('draw.oddsTitle')}</p>
              <dl className="home-odds-grid">
                {oddsQuery.data.odds.map((o) => (
                  <div key={o.rarity}>
                    <dt className="flex justify-center">
                      <RarityBadge rarity={o.rarity} size="sm" showLabel />
                    </dt>
                    <dd aria-hidden={pending} className="odds-value font-display m3-label-medium-emphasized mt-1">
                      {formats.oddsProbability(o.probability)}
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="space-y-1 text-[var(--md-sys-color-on-surface-variant)]">
                {pity?.soft && (
                  <p aria-hidden={pending} className="odds-value">
                    {pity.soft}
                  </p>
                )}
                {pity?.hard && (
                  <p aria-hidden={pending} className="odds-value">
                    {pity.hard}
                  </p>
                )}
                <details>
                  <summary className="min-h-12 cursor-pointer content-center py-3 text-[var(--md-sys-color-primary)]">
                    {t('draw.pityRules')}
                  </summary>
                  <div>
                    <p className="mt-1">{t('draw.oddsHelp')}</p>
                    <p>{t('draw.pityHelp')}</p>
                    <p>{t('draw.novelty', { rate: formats.percent(NOVELTY_RATE) })}</p>
                  </div>
                </details>
              </div>
            </div>
          )}
        </div>
      </div>
      {showOdds && oddsPackId && oddsQuery.isError && (
        <ReadQueryError
          errorLabel={oddsQuery.error instanceof ApiError ? oddsQuery.error.message : t('draw.oddsUnavailable')}
          retrying={oddsQuery.isFetching}
          onRetry={() => void oddsQuery.refetch({ cancelRefetch: false })}
        />
      )}
    </>
  );
});
