import type { ApiResponses } from '@hifuu/shared';
import { M3eButton } from '@m3e/react/button';
import { M3eCard } from '@m3e/react/card';
import { M3eHeading } from '@m3e/react/heading';
import { SegmentedList, SegmentedRow } from '../components/m3/SegmentedList.js';
import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { RarityBadge } from '../card-content/RarityBadge.js';
import { ActionLabel, M3Icon, ReadQueryFallback } from '../components/m3/ExpressivePrimitives.js';
import { SizeTransition } from '../components/SizeTransition.js';
import { t } from '../i18n/index.js';
import { ApiError, api } from '../lib/api.js';
import { soundEngine } from '../lib/audio.js';
import { copySerialToClipboard } from '../lib/clipboard.js';
import { usePageFeedback, usePlayerMutation, usePlayerSession } from '../lib/player-session.js';
import { Pagination, usePageSlice } from '../components/Pagination.js';
import type { GiftActions } from './use-gifts.js';

type Gifts = ApiResponses['gifts'];

export function GiftOutbox({
  actions,
  giftsQuery,
  latestCode,
}: {
  actions: GiftActions;
  giftsQuery: UseQueryResult<Gifts>;
  latestCode?: string;
}) {
  const player = usePlayerSession();
  const { isVisible, notify, report } = usePageFeedback();
  const activeCodes = giftsQuery.data?.activeCodes ?? [];
  const canRetract = giftsQuery.isSuccess && !giftsQuery.isFetching && !actions.busy;
  const current = activeCodes.find((g) => g.code === latestCode);
  const ordered = current ? [current, ...activeCodes.filter((item) => item !== current)] : activeCodes;
  const { controls, items } = usePageSlice(ordered, 8, { resetKey: latestCode });
  const [copyResult, setCopyResult] = useState<{ code: string; until?: number }>();
  const copying = useRef(false);
  useEffect(() => {
    if (!copyResult?.until) return;
    const timer = window.setTimeout(() => setCopyResult(undefined), copyResult.until - Date.now());
    return () => window.clearTimeout(timer);
  }, [copyResult]);

  async function handleCopyCode(code: string) {
    if (copying.current || actions.busy || !player.isCurrent()) return;
    copying.current = true;
    try {
      const ok = await copySerialToClipboard(code);
      if (!isVisible()) return;
      setCopyResult(ok ? { code, until: Date.now() + 2000 } : { code });
      if (ok) notify(t('gifts.copied'));
    } finally {
      copying.current = false;
    }
  }
  const cancelMut = usePlayerMutation({
    mutationKey: player.keys.gifts,
    mutationFn: (code: string) => api.cancelGift(player, code),
    onSuccess: (res) => {
      if (isVisible()) soundEngine.playSwish();
      report(t('gifts.returned'), t('gifts.cancelledCard', { code: res.instanceCode }));
      return player.refresh('cancelGift');
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : t('gifts.cancelFailed'));
      if (!(err instanceof ApiError && err.code === 'OPERATION_UNCONFIRMED')) void player.refresh('cancelGift');
    },
  });

  const submitCancelGift = (code: string) => {
    if (canRetract) void actions.run(() => cancelMut.mutateAsync(code));
  };

  return (
    <M3eCard variant="filled" className="app-panel">
      <SizeTransition slot="content" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <M3Icon name="key" style={{ color: 'var(--md-sys-color-primary)' }} />
            <M3eHeading variant="title" size="large" emphasized level={2}>
              {t('gifts.pendingTitle')}
            </M3eHeading>
          </div>
          {activeCodes.length > 0 && (
            <span
              className="font-display m3-label-medium-emphasized rounded-full px-3 py-1"
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container-high)',
                color: 'var(--md-sys-color-on-surface-variant)',
              }}
            >
              {t('gifts.pendingCount', { count: activeCodes.length })}
            </span>
          )}
        </div>

        {!giftsQuery.data ? (
          <ReadQueryFallback
            loadingLabel={t('gifts.loadingHistory')}
            errorLabel={t('gifts.historyFailed')}
            failed={giftsQuery.isError && !giftsQuery.isFetching}
            onRetry={() => void giftsQuery.refetch()}
          />
        ) : activeCodes.length === 0 ? (
          <p className="ui-arrive text-sm" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
            {t('gifts.emptyPending')}
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="m3-body-small">{t('gifts.pendingHint')}</p>
            <Pagination label={t('gifts.pendingTitle')} {...controls} />
            {items.map((item) => {
              const latest = item.code === latestCode;
              const identity = { card: item.card.name, code: item.instanceCode };
              const copy = copyResult?.code === item.code ? copyResult : undefined;
              const isCopied = Boolean(copy?.until);
              return (
                <div
                  key={item.code}
                  className="ui-arrive gift-code flex flex-col gap-2.5 rounded-2xl p-3.5"
                  style={{
                    backgroundColor: latest
                      ? 'var(--md-sys-color-secondary-container)'
                      : 'var(--md-sys-color-surface-container-high)',
                  }}
                >
                  {latest && <span className="m3-label-medium-emphasized">{t('gifts.lastGenerated')}</span>}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <RarityBadge rarity={item.card.rarity} size="sm" />
                      <span className="m3-title-small truncate">{identity.card}</span>
                    </div>
                    <span
                      className="font-display m3-label-medium min-w-0"
                      style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
                    >
                      {t('card.instanceCode', { code: item.instanceCode })}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <code className="font-display break-all text-sm font-bold tracking-wider select-all @xl/content:text-base">
                      {item.code}
                    </code>
                    <div className="gift-code-actions flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-4">
                      <M3eButton
                        variant="tonal"
                        size="extra-small"
                        aria-label={t('gifts.copyAria', identity)}
                        disabled={actions.busy}
                        onClick={() => void handleCopyCode(item.code)}
                      >
                        <M3Icon
                          key={String(isCopied)}
                          className="ui-arrive"
                          slot="icon"
                          name={isCopied ? 'check' : 'content_copy'}
                        />
                        <ActionLabel active={isCopied} activeLabel={t('common.copied')} label={t('gifts.copySerial')} />
                      </M3eButton>
                      <M3eButton
                        variant="text"
                        size="extra-small"
                        aria-label={t('gifts.retractAria', identity)}
                        disabled={!canRetract}
                        onClick={() => submitCancelGift(item.code)}
                      >
                        <M3Icon slot="icon" name="restart_alt" />
                        {t('gifts.retract')}
                      </M3eButton>
                    </div>
                  </div>
                  {copy && !isCopied && (
                    <p role="alert" className="ui-arrive m3-body-small">
                      {t('gifts.copyFailed')}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SizeTransition>
    </M3eCard>
  );
}

export function GiftHistory({ history }: { history: Gifts['history'] }) {
  const player = usePlayerSession();
  const { controls, items } = usePageSlice(history, 10);
  return (
    <M3eCard variant="filled" className="app-panel">
      <SizeTransition slot="content" className="space-y-4">
        <div className="flex items-center gap-2">
          <M3Icon name="history" style={{ color: 'var(--md-sys-color-tertiary)' }} />
          <M3eHeading variant="title" size="large" emphasized level={2}>
            {t('gifts.historyTitle')}
          </M3eHeading>
        </div>

        <Pagination label={t('gifts.historyTitle')} {...controls} />
        {history.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
            {t('gifts.emptyHistory')}
          </p>
        ) : (
          <SegmentedList>
            {items.map((item) => {
              const isSender = item.senderUin === player.uin;
              const titleText =
                item.status === 'cancelled'
                  ? t('gifts.returned')
                  : isSender
                    ? t('gifts.sentTo', { recipient: item.claimerName ?? t('common.otherPlayer') })
                    : t('gifts.from', { sender: item.senderName });
              const statusLabel =
                item.status === 'cancelled'
                  ? t('gifts.retracted')
                  : isSender
                    ? t('gifts.claimed')
                    : t('gifts.received');

              return (
                <SegmentedRow
                  key={item.code}
                  leading={<RarityBadge rarity={item.card.rarity} size="sm" />}
                  support={
                    <span className="font-display">
                      {t('gifts.historyCard', { title: titleText, code: item.instanceCode })}
                    </span>
                  }
                  trailing={<span className="row-status font-display text-xs font-medium">{statusLabel}</span>}
                >
                  {item.card.name}
                </SegmentedRow>
              );
            })}
          </SegmentedList>
        )}
      </SizeTransition>
    </M3eCard>
  );
}
