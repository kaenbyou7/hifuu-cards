import {
  type ApiResponses,
  formatCardSerial,
  MIN_GIFTABLE_CARD_COPIES,
  type PackGiftInput,
  PackGiftInputSchema,
} from '@hifuu/shared';
import { M3eCard } from '@m3e/react/card';
import { M3eHeading } from '@m3e/react/heading';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { RarityBadge } from '../card-content/RarityBadge.js';
import { ActionLabel, ExpressiveButton, M3Icon, M3Loading } from '../components/m3/ExpressivePrimitives.js';
import { PendingReceipt } from '../components/PendingReceipt.js';
import { SizeTransition } from '../components/SizeTransition.js';
import { t } from '../i18n/index.js';
import { ApiError, api } from '../lib/api.js';
import { eligibleQueryOptions } from '../lib/queries.js';
import { soundEngine } from '../lib/audio.js';
import { createSubmission, type Submission, usePendingSubmission } from '../lib/pending-submission.js';
import { usePageFeedback, usePlayerMutation, usePlayerSession } from '../lib/player-session.js';
import { GiftPicker } from './GiftPicker.js';
import type { GiftActions } from './use-gifts.js';

export function PackGift({
  actions,
  gifts,
  onGenerated,
}: {
  actions: GiftActions;
  gifts: ApiResponses['gifts'] | undefined;
  onGenerated: (code: string) => void;
}) {
  const qc = useQueryClient();
  const player = usePlayerSession();
  const { isVisible, notify, report } = usePageFeedback();
  const [giveCardId, setGiveCardId] = useState('');
  const [giveInstanceCode, setGiveInstanceCode] = useState('');
  const packSubmission = usePendingSubmission<PackGiftInput>(
    `hifuu_gift_pack_pending_v1:${player.uin}`,
    (input) => PackGiftInputSchema.safeParse(input).success,
  );
  const unconfirmedPack = packSubmission.pending;
  const eligibleQuery = useQuery(eligibleQueryOptions(player));
  const pickerDisabled = actions.busy || eligibleQuery.isRefetchError;

  const duplicateCards = eligibleQuery.data?.cards ?? [];
  const cardOptions = useMemo(
    () =>
      eligibleQuery.data?.cards.map(({ card, codes }) => ({
        value: card.id,
        label: card.name,
        detail: {
          serial: formatCardSerial(card.serial),
          rarity: card.rarity,
          quantity: codes.length,
        },
      })) ?? [],
    [eligibleQuery.data],
  );
  const selectedGiveCard = duplicateCards.find((c) => c.card.id === giveCardId);
  const effectiveGiveCardId = selectedGiveCard ? giveCardId : '';
  const missingInstance = Boolean(giveInstanceCode && !selectedGiveCard?.codes.includes(giveInstanceCode));
  const instanceToPack = missingInstance ? undefined : giveInstanceCode || selectedGiveCard?.codes.at(-1);

  const recoverGift = () => {
    setGiveCardId('');
    setGiveInstanceCode('');
    report(t('receipt.giftRecovered'));
    return player.refresh('packGift');
  };

  const packMut = usePlayerMutation({
    mutationKey: player.keys.gifts,
    mutationFn: ({ input, requestId }: Submission<PackGiftInput>) => api.packGift(player, input, requestId),
    onSuccess: async (res) => {
      // A replay may refer to an already claimed gift. Never copy it from a receipt.
      if (unconfirmedPack) return recoverGift();
      const confirmation = t('gifts.generatedForCard', { rarity: res.card.rarity, name: res.card.name });
      player.results.add([confirmation, t('gifts.remainingAfter', { count: res.remainingQuantity })].join('\n'));
      if (isVisible()) soundEngine.playChestPop();
      setGiveCardId('');
      setGiveInstanceCode('');
      await player.refresh('packGift');
      if (!player.isCurrent()) return;
      const current = qc.getQueryState<Awaited<ReturnType<typeof api.gifts>>>(player.keys.gifts);
      if (
        current?.status !== 'success' ||
        current.fetchStatus !== 'idle' ||
        current.isInvalidated ||
        !current.data?.activeCodes.some((item) => item.code === res.code)
      ) {
        notify(t('receipt.giftRecovered'));
        return;
      }
      onGenerated(res.code);
      notify(t('gifts.generated', { section: t('gifts.pendingTitle') }));
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'OPERATION_UNCONFIRMED') return; // Shown in PendingReceipt.
      if (err instanceof ApiError && ['INSTANCE_NOT_OWNED', 'NEED_DUPLICATE'].includes(err.code)) {
        void player.refresh('packGift');
      }
      notify(err instanceof ApiError ? err.message : t('gifts.packFailed'));
    },
  });

  const pendingInput = unconfirmedPack?.input;
  const pendingActive =
    pendingInput && gifts?.activeCodes.find((item) => item.instanceCode === pendingInput.instanceCode);
  const pendingName =
    pendingInput &&
    (pendingActive?.card.name ??
      duplicateCards.find((item) => item.card.id === pendingInput.cardId)?.card.name ??
      gifts?.history.find((item) => item.instanceCode === pendingInput.instanceCode)?.card.name);
  const submitPackGift = async () => {
    if (actions.busy) return;
    const request =
      unconfirmedPack ??
      (effectiveGiveCardId && instanceToPack
        ? createSubmission({ cardId: effectiveGiveCardId, instanceCode: instanceToPack })
        : null);
    if (request) {
      await actions.run(() => packSubmission.submit(request, packMut.mutateAsync), {
        propagate: Boolean(unconfirmedPack),
      });
    }
  };

  return (
    <M3eCard variant="filled" className="app-panel">
      <SizeTransition slot="content" className="space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <M3Icon name="inventory_2" style={{ color: 'var(--md-sys-color-secondary)' }} />
            <M3eHeading variant="title" size="large" emphasized level={2}>
              {t('gifts.packTitle')}
            </M3eHeading>
          </div>
          <p className="mt-1 text-sm leading-relaxed" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
            {t('gifts.packInstructions')}
          </p>
        </div>

        {!eligibleQuery.data &&
          (eligibleQuery.isError && !eligibleQuery.isFetching ? (
            <div className="flex flex-wrap items-center gap-2">
              <p>
                {eligibleQuery.error instanceof ApiError ? eligibleQuery.error.message : t('gifts.eligibilityFailed')}
              </p>
              <ExpressiveButton variant="tonal" onClick={() => void eligibleQuery.refetch()}>
                {t('common.reload')}
              </ExpressiveButton>
            </div>
          ) : (
            <M3Loading label={t('gifts.loadingEligible')} />
          ))}
        {!unconfirmedPack && eligibleQuery.data && duplicateCards.length === 0 && (
          <p className="m3-body-medium" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
            {t('errors.giftRequiresDuplicate', { minimum: MIN_GIFTABLE_CARD_COPIES })}
          </p>
        )}
        {!unconfirmedPack && duplicateCards.length > 0 && (
          <GiftPicker
            id="gift-pack-card"
            label={t('gifts.chooseDuplicate')}
            hint={t('gifts.eligibleCount', { count: duplicateCards.length })}
            searchLabel={t('gifts.searchCard')}
            value={effectiveGiveCardId}
            disabled={pickerDisabled}
            options={cardOptions}
            onSelect={(next) => {
              if (next !== giveCardId) {
                setGiveCardId(next);
                setGiveInstanceCode('');
              }
            }}
          />
        )}

        {!unconfirmedPack && selectedGiveCard && (
          <>
            <GiftPicker
              id="gift-pack-instance"
              label={t('gifts.chooseInstance')}
              searchLabel={t('gifts.searchCode')}
              value={giveInstanceCode}
              disabled={pickerDisabled}
              options={[
                { value: '', label: t('gifts.latestInstance') },
                ...selectedGiveCard.codes.map((code) => ({ value: code, label: code })),
              ]}
              onSelect={setGiveInstanceCode}
            />
            {missingInstance && (
              <p role="alert" className="m3-body-medium text-[var(--md-sys-color-error)]">
                {t('gifts.instanceUnavailable', { code: giveInstanceCode })}
              </p>
            )}
          </>
        )}

        {selectedGiveCard && instanceToPack && !unconfirmedPack && (
          <div
            key={instanceToPack}
            className="ui-arrive flex flex-wrap items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 [overflow-wrap:anywhere]"
            style={{ backgroundColor: 'var(--md-sys-color-surface-container-high)' }}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <RarityBadge rarity={selectedGiveCard.card.rarity} size="sm" />
              <span className="m3-title-small">{selectedGiveCard.card.name}</span>
            </div>
            <span
              className="font-display m3-label-medium min-w-0"
              style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
            >
              <span className="block">{t('gifts.currentInstance', { code: instanceToPack })}</span>
              {t('gifts.remainingAfter', { count: selectedGiveCard.codes.length - 1 })}
            </span>
          </div>
        )}

        {unconfirmedPack ? (
          <PendingReceipt
            key={unconfirmedPack.requestId}
            startedAt={unconfirmedPack.startedAt}
            busy={actions.busy}
            operation={{ kind: 'gift', hasActiveCode: Boolean(pendingActive) }}
            summary={
              pendingName
                ? t('receipt.gift', { card: pendingName, code: unconfirmedPack.input.instanceCode })
                : t('receipt.giftUnknown', { code: unconfirmedPack.input.instanceCode })
            }
            onLookup={async () => {
              const receipt = await api.receipt(player, 'gift-pack', unconfirmedPack.requestId);
              if (!player.isCurrent() || receipt.status === 'unknown') return false;
              await recoverGift();
              if (player.isCurrent()) packSubmission.clear();
              return true;
            }}
            onResubmit={submitPackGift}
            onDismiss={() => {
              packSubmission.clear();
              void player.refresh('packGift');
            }}
          />
        ) : (
          duplicateCards.length > 0 && (
            <ExpressiveButton
              variant="tonal"
              size="medium"
              iconName="inventory_2"
              disabled={!instanceToPack || pickerDisabled}
              onClick={() => void submitPackGift()}
            >
              <ActionLabel active={packMut.isPending} activeLabel={t('gifts.generating')} label={t('gifts.generate')} />
            </ExpressiveButton>
          )
        )}
      </SizeTransition>
    </M3eCard>
  );
}
