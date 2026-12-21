import { RarityBadge } from '../card-content/RarityBadge.js';
import { LEADERBOARD_LIMIT, type LeaderboardType } from '@hifuu/shared';
import { t } from '../i18n/index.js';
import { formatFeedAction, rarityName } from '../i18n/presentation.js';
import { M3eCard } from '@m3e/react/card';
import { M3eFilterChip, M3eFilterChipSet } from '@m3e/react/chips';
import { M3eHeading } from '@m3e/react/heading';
import { SegmentedList, SegmentedRow } from '../components/m3/SegmentedList.js';
import { usePlayerSession } from '../lib/player-session.js';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useContentChange } from '../theme/motion.js';
import { DelayedProgress, M3Icon, ReadQueryError } from '../components/m3/ExpressivePrimitives.js';
import { feedQuery as recentFeedQuery, leaderboardQuery } from '../lib/queries.js';

export function RankPage() {
  const player = usePlayerSession();
  const [rankType, setRankType] = useState<LeaderboardType>('collection');

  const lbQuery = useQuery({ ...leaderboardQuery(player, rankType), placeholderData: keepPreviousData });
  const feedQuery = useQuery(recentFeedQuery(player));

  // The selected chip, ordering and units must describe the same response.
  const displayedType = lbQuery.data?.type ?? rankType;
  const changingRank = lbQuery.isPending || lbQuery.isPlaceholderData;
  const board = useRef<HTMLOListElement>(null);
  useContentChange(board, displayedType);

  return (
    <div className="rank-page grid w-full grid-cols-1 items-start gap-6 @2xl/content:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <M3eCard variant="filled" className="app-panel">
        <div slot="content" className="space-y-4">
          <div className="relative flex flex-wrap items-center justify-between gap-x-3 gap-y-4">
            <div className="flex items-center gap-2">
              <M3Icon name="workspace_premium" style={{ color: 'var(--md-sys-color-primary)' }} />
              <M3eHeading variant="title" size="large" emphasized level={2}>
                {t('rank.heading', { count: LEADERBOARD_LIMIT })}
              </M3eHeading>
            </div>

            <M3eFilterChipSet className="max-w-full" aria-label={t('rank.dimension')}>
              {(
                [
                  ['collection', t('rank.collection')],
                  ['score', t('rank.score')],
                  ['luck', t('rank.luck')],
                ] as const
              ).map(([k, label]) => (
                <M3eFilterChip
                  key={k}
                  selected={displayedType === k}
                  onBeforeInput={(event) => {
                    event.preventDefault();
                    setRankType(k);
                  }}
                >
                  {label}
                </M3eFilterChip>
              ))}
            </M3eFilterChipSet>
            {changingRank && (
              <div className="absolute inset-x-0 -bottom-2 flex">
                <DelayedProgress label={t('rank.loading')} />
              </div>
            )}
          </div>

          <p key={displayedType} className="ui-arrive m3-body-small text-[var(--md-sys-color-on-surface-variant)]">
            {displayedType === 'collection' && t('rank.collectionHelp')}
            {displayedType === 'score' && t('rank.scoreHelp')}
            {displayedType === 'luck' && t('rank.luckHelp')}
          </p>

          {lbQuery.isPending ? (
            <div className="rank-pending" aria-busy="true" />
          ) : !lbQuery.data ? (
            <ReadQueryError errorLabel={t('rank.failed')} onRetry={() => void lbQuery.refetch()} />
          ) : lbQuery.data.entries.length === 0 ? (
            <p className="ui-arrive text-sm" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
              {t('rank.empty')}
            </p>
          ) : (
            <SegmentedList ref={board} busy={changingRank}>
              {lbQuery.data.entries.map((entry, idx) => (
                <SegmentedRow
                  key={entry.uin}
                  current={entry.uin === player.uin}
                  leading={
                    <span className="row-ordinal font-display w-8 shrink-0 text-center text-sm font-bold">
                      {t('typography.rank', { position: idx + 1 })}
                    </span>
                  }
                  support={
                    <span className="font-display text-balance">
                      {t('rank.levelAndRarities', {
                        level: entry.level,
                        rarities: entry.highRarityCounts
                          .map(({ rarity, count }) =>
                            t('typography.rarityCount', { rarity: rarityName(rarity), count }),
                          )
                          .join(''),
                      })}
                    </span>
                  }
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span>{entry.displayName}</span>
                    <span className="rank-value font-display ms-auto text-sm font-bold">
                      {displayedType === 'collection' && t('units.kinds', { count: entry.uniqueCards })}
                      {displayedType === 'score' && t('units.points', { score: entry.totalScore })}
                      {displayedType === 'luck' && t('rank.luckValue', { luck: entry.luckIndex })}
                    </span>
                  </div>
                </SegmentedRow>
              ))}
            </SegmentedList>
          )}
        </div>
      </M3eCard>

      <M3eCard variant="filled" className="app-panel">
        <div slot="content" className="space-y-4">
          <div className="flex items-center gap-2">
            <M3Icon name="local_fire_department" style={{ color: 'var(--md-sys-color-tertiary)' }} />
            <M3eHeading variant="title" size="large" emphasized level={2}>
              {t('rank.feed')}
            </M3eHeading>
          </div>

          {feedQuery.isPending ? (
            <div className="flex min-h-5 items-center" aria-busy="true">
              <DelayedProgress label={t('rank.feedLoading')} />
            </div>
          ) : !feedQuery.data ? (
            <ReadQueryError errorLabel={t('rank.feedFailed')} onRetry={() => void feedQuery.refetch()} />
          ) : feedQuery.data.events.length === 0 ? (
            <p className="ui-arrive text-sm" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
              {t('rank.feedEmpty')}
            </p>
          ) : (
            <SegmentedList>
              {feedQuery.data.events.map((ev) => (
                <SegmentedRow
                  key={ev.id}
                  leading={ev.rarity && <RarityBadge rarity={ev.rarity} size="sm" />}
                  support={formatFeedAction(ev)}
                >
                  {ev.actorName}
                </SegmentedRow>
              ))}
            </SegmentedList>
          )}
        </div>
      </M3eCard>
    </div>
  );
}
