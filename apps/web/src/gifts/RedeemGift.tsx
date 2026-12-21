import {
  CARD_INSTANCE_CODE_PREFIX,
  GIFT_CODE_PREFIX,
  GIFT_SERIAL_EXAMPLE,
  getRarityTier,
  normalizeCardInstanceCode,
  normalizeGiftSerialCode,
} from '@hifuu/shared';
import { M3eCard } from '@m3e/react/card';
import { M3eFormField } from '@m3e/react/form-field';
import { M3eHeading } from '@m3e/react/heading';
import { M3eIconButton } from '@m3e/react/icon-button';
import { M3eTooltip } from '@m3e/react/tooltip';
import { useRef, useState } from 'react';
import { CollectionCardDetails } from '../components/CollectionCardDetails.js';
import { ActionLabel, ExpressiveButton, M3Icon } from '../components/m3/ExpressivePrimitives.js';
import { SizeTransition } from '../components/SizeTransition.js';
import { t } from '../i18n/index.js';
import { formatAchievementRewards } from '../i18n/presentation.js';
import { ApiError, api } from '../lib/api.js';
import { soundEngine } from '../lib/audio.js';
import { usePageFeedback, usePlayerMutation, usePlayerSession } from '../lib/player-session.js';
import { StillPrint } from '../prints/Print.js';
import type { GiftActions } from './use-gifts.js';

export function RedeemGift({ actions }: { actions: GiftActions }) {
  const player = usePlayerSession();
  const { isVisible, notify, report } = usePageFeedback();
  const entry = useRef<HTMLInputElement>(null);
  const [redeemInput, setRedeemInput] = useState('');
  const [inspectGift, setInspectGift] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const redeemMut = usePlayerMutation({
    mutationKey: player.keys.gifts,
    mutationFn: ({ normalized }: { normalized: string; draft: string }) => api.redeemGift(player, normalized),
    onSuccess: (res, { draft }) => {
      setRedeemInput((current) => (current === draft ? '' : current));
      if (res.reclaimedSelf) {
        if (isVisible()) soundEngine.playSwish();
        report(
          t('gifts.returned'),
          t('gifts.selfReclaimedCard', { rarity: res.card.rarity, name: res.card.name, code: res.instanceCode }),
        );
      } else {
        if (isVisible()) soundEngine.playRarityChime(getRarityTier(res.card.rarity));
        const baseMsg = t('gifts.redeemedCard', {
          sender: res.senderName,
          rarity: res.card.rarity,
          name: res.card.name,
        });
        const achievements = res.unlockedAchievements;
        const summary = achievements.length
          ? t('typography.titleAndDetail', {
              title: t('gifts.redeemed'),
              detail: t('rewards.achievements', { count: achievements.length }),
            })
          : t('gifts.redeemed');
        report(
          summary,
          [
            baseMsg,
            t('gifts.redeemedDetails', { code: res.instanceCode, count: res.quantityAfter }),
            formatAchievementRewards(achievements),
          ]
            .filter(Boolean)
            .join('\n'),
        );
      }
      return player.refresh(res.reclaimedSelf ? 'cancelGift' : 'redeemGift');
    },
    onError: (err) => {
      notify(err instanceof ApiError ? err.message : t('common.claimFailed'));
    },
  });

  const isInstanceCode = normalizeCardInstanceCode(redeemInput) !== null;
  const submitRedeem = () => {
    if (!redeemInput.trim() || isInstanceCode || actions.busy) return;
    const normalized = normalizeGiftSerialCode(redeemInput);
    if (!normalized) {
      setInvalid(true);
      return;
    }
    void actions.run(() => redeemMut.mutateAsync({ normalized, draft: redeemInput }));
  };
  const received = redeemMut.data?.reclaimedSelf ? undefined : redeemMut.data;
  return (
    <M3eCard variant="filled" className="app-panel">
      <SizeTransition slot="content" className="@container/redeem space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <M3Icon name="redeem" style={{ color: 'var(--md-sys-color-primary)' }} />
            <M3eHeading variant="title" size="large" emphasized level={2}>
              {t('gifts.redeemTitle')}
            </M3eHeading>
          </div>
          <p className="mt-1 text-sm leading-relaxed" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
            {t('gifts.redeemInstructions')}
            <span className="block">
              {t('gifts.redeemHint', { gift: GIFT_CODE_PREFIX, card: CARD_INSTANCE_CODE_PREFIX })}
            </span>
          </p>
        </div>

        <div className="flex flex-col gap-3 @sm/redeem:flex-row @sm/redeem:items-center">
          <M3eFormField variant="outlined" hideSubscript="always" className="w-full min-w-0 @sm/redeem:flex-1">
            <label slot="label" htmlFor="gift-redeem-input">
              {t('gifts.serialLabel')}
            </label>
            <M3Icon slot="prefix" name="confirmation_number" />
            <input
              ref={entry}
              id="gift-redeem-input"
              type="text"
              autoComplete="off"
              spellCheck={false}
              className="font-display tracking-wider uppercase"
              aria-invalid={isInstanceCode || invalid}
              aria-describedby={isInstanceCode || invalid ? 'gift-code-error' : undefined}
              value={redeemInput}
              onChange={(event) => {
                setRedeemInput(event.target.value);
                setInvalid(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.repeat) {
                  e.preventDefault();
                  submitRedeem();
                }
              }}
              placeholder={GIFT_SERIAL_EXAMPLE}
            />
            <M3eIconButton
              className={redeemInput ? 'ui-arrive' : 'invisible'}
              disabled={!redeemInput}
              id="gift-redeem-clear-btn"
              slot="suffix"
              size="small"
              variant="standard"
              aria-label={t('gifts.clearCode')}
              onClick={() => {
                entry.current?.focus();
                setRedeemInput('');
                setInvalid(false);
              }}
            >
              <M3Icon name="close" />
            </M3eIconButton>
          </M3eFormField>
          <M3eTooltip htmlFor="gift-redeem-clear-btn">{t('common.clear')}</M3eTooltip>

          <ExpressiveButton
            variant="filled"
            size="medium"
            iconName="redeem"
            disabled={!redeemInput.trim() || isInstanceCode || invalid || actions.busy}
            onClick={submitRedeem}
          >
            <ActionLabel
              active={redeemMut.isPending}
              activeLabel={t('gifts.redeeming')}
              label={t('gifts.redeemAction')}
            />
          </ExpressiveButton>
        </div>

        {(isInstanceCode || invalid) && (
          <p id="gift-code-error" role="alert" className="text-sm text-[var(--md-sys-color-error)]">
            {isInstanceCode
              ? t('errors.instanceAsGift', { prefix: GIFT_CODE_PREFIX })
              : t('errors.invalidGiftCode', { example: GIFT_SERIAL_EXAMPLE })}
          </p>
        )}
        {received && (
          <button type="button" className="gift-view" aria-haspopup="dialog" onClick={() => setInspectGift(true)}>
            <span>
              <StillPrint subject={{ kind: 'card', card: received.card, code: received.instanceCode }} />
            </span>
            <span className="min-w-0">
              <span className="block m3-title-medium truncate">{received.card.name}</span>
              <span className="block m3-body-small">
                {t('gifts.redeemedDetails', { code: received.instanceCode, count: received.quantityAfter })}
              </span>
              <span className="m3-label-large">{t('card.viewDetails')}</span>
            </span>
          </button>
        )}
        {received && inspectGift && (
          <CollectionCardDetails
            item={{ card: received.card, archived: !received.card.active }}
            initialInstanceCode={received.instanceCode}
            holdingLabel={t('collection.holding', { count: received.quantityAfter })}
            onDismiss={() => setInspectGift(false)}
          />
        )}
      </SizeTransition>
    </M3eCard>
  );
}
