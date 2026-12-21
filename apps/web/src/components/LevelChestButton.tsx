import { t } from '../i18n/index.js';
import { M3eButton } from '@m3e/react/button';
import { M3eTooltip } from '@m3e/react/tooltip';
import { useId, type CSSProperties } from 'react';
import { M3Icon } from './m3/ExpressivePrimitives.js';

/**
 * Low-key Material 3 Expressive tonal pill for claiming level-up reward packs.
 * Integrates the count into a subtle tertiary capsule
 * and hides completely when no rewards are pending so the progress bar stays calm.
 */
export function LevelChestButton({
  count,
  busy,
  disabled,
  onOpen,
}: {
  count: number;
  busy: boolean;
  disabled?: boolean;
  onOpen: () => void;
}) {
  const visible = count > 0 || busy;
  const ready = count > 0 && !busy && !disabled;
  const buttonId = useId();
  const displayCount = Math.max(1, count);
  const tooltipText = displayCount > 1 ? t('chest.claimAllAria', { count: displayCount }) : t('chest.claimOneAria');

  return (
    <span className="level-chest" data-visible={visible} inert={!visible}>
      <M3eButton
        id={buttonId}
        variant="tonal"
        size="extra-small"
        disabled={!ready}
        onClick={onOpen}
        style={
          {
            '--m3e-tonal-button-container-color':
              'color-mix(in srgb, var(--md-sys-color-tertiary) 12%, var(--md-sys-color-surface-container))',
            '--m3e-tonal-button-label-text-color': 'var(--md-sys-color-on-surface)',
            '--m3e-tonal-button-icon-color': 'var(--md-sys-color-tertiary)',
            '--m3e-button-extra-small-icon-size': '18px',
            '--m3e-button-extra-small-leading-space': '12px',
            '--m3e-button-extra-small-trailing-space': '12px',
            '--m3e-button-extra-small-icon-label-space': '6px',
          } as CSSProperties
        }
      >
        <M3Icon slot="icon" name="redeem" aria-hidden="true" />
        <span className="font-display block max-w-full truncate">
          {t('chest.badge', { count: displayCount > 99 ? t('typography.cappedCount', { count: 99 }) : displayCount })}
        </span>
      </M3eButton>
      <M3eTooltip htmlFor={buttonId} position="below">
        {tooltipText}
      </M3eTooltip>
    </span>
  );
}
