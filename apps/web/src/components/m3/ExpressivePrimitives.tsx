import type { IconName } from '@hifuu/shared';
import { t } from '../../i18n/index.js';
import { M3eButton, type ButtonShape, type ButtonSize, type ButtonVariant } from '@m3e/react/button';
import { M3eIcon } from '@m3e/react/icon';
import { M3eLoadingIndicator } from '@m3e/react/loading-indicator';
import { M3eLinearProgressIndicator } from '@m3e/react/progress-indicator';
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';

/**
 * Material 3 Expressive UI Primitives powered by `@m3e/web` & `@m3e/react`.
 * Replaces hand-rolled controls with authentic Lit Web Components supporting
 * real HCT dynamic color, state layers, ripples, focus rings, and spring shapes.
 * See ADR-003 in docs/architecture-decisions.md.
 */

export function M3Icon({
  name,
  filled = false,
  slot,
  className,
  style,
  'aria-hidden': ariaHidden,
}: {
  name: IconName;
  filled?: boolean;
  slot?: string;
  className?: string;
  style?: CSSProperties;
  'aria-hidden'?: 'true' | 'false';
}) {
  return (
    <M3eIcon
      name={name}
      variant="rounded"
      filled={filled}
      slot={slot}
      className={className}
      style={style}
      aria-hidden={ariaHidden}
    />
  );
}

// Keep fast reads free of transient indicators. Unmounting cancels the delay.
export function useSlowRead(delayMs = 150) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);
  return visible;
}

export function DelayedProgress({ label }: { label: string }) {
  return useSlowRead() ? (
    <M3eLinearProgressIndicator mode="indeterminate" aria-label={label} className="ui-arrive w-full" />
  ) : null;
}

export function M3Loading({ label }: { label?: string }) {
  if (!useSlowRead()) return <output aria-busy="true" aria-label={label} className="block py-10" />;
  return (
    <div className="ui-arrive flex flex-col items-center justify-center gap-3 py-10">
      <M3eLoadingIndicator variant="contained" aria-label={label ?? t('common.loading')} />
      {label && (
        <span className="m3-body-medium" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
          {label}
        </span>
      )}
    </div>
  );
}

export function ReadQueryFallback({
  loadingLabel,
  errorLabel,
  failed,
  onRetry,
}: {
  loadingLabel: string;
  errorLabel: string;
  failed: boolean;
  onRetry: () => void;
}) {
  return failed ? <ReadQueryError errorLabel={errorLabel} onRetry={onRetry} /> : <M3Loading label={loadingLabel} />;
}

export function ReadQueryError({
  errorLabel,
  onRetry,
  retrying = false,
}: {
  errorLabel: string;
  onRetry: () => void;
  retrying?: boolean;
}) {
  return (
    <div className="ui-arrive flex flex-wrap items-center gap-2" aria-busy={retrying}>
      <p role="alert">{errorLabel}</p>
      <ExpressiveButton
        variant="tonal"
        disabledInteractive={retrying}
        onClick={() => {
          if (!retrying) onRetry();
        }}
      >
        {t('common.reload')}
      </ExpressiveButton>
    </div>
  );
}

// Reserve both translations. Changing the action must not move the next
// target or resize a text field while the user types into it.
export function ActionLabel({ active, label, activeLabel }: { active: boolean; label: string; activeLabel: string }) {
  return (
    <span className="action-label" data-alternate={active ? label : activeLabel}>
      <span className="ui-arrive" key={String(active)}>
        {active ? activeLabel : label}
      </span>
    </span>
  );
}

export function ExpressiveButton({
  id,
  variant = 'filled',
  size = 'small',
  shape = 'rounded',
  iconName,
  trailingIconName,
  disabled,
  disabledInteractive,
  type = 'button',
  onClick,
  className,
  style,
  children,
}: {
  id?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  shape?: ButtonShape;
  iconName?: IconName;
  trailingIconName?: IconName;
  disabled?: boolean;
  disabledInteractive?: boolean;
  type?: 'button' | 'submit' | 'reset';
  onClick?: (e: Event) => void;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <M3eButton
      id={id}
      variant={variant}
      size={size}
      shape={shape}
      type={type}
      disabled={disabled}
      disabledInteractive={disabledInteractive}
      onClick={onClick}
      className={className}
      style={style}
    >
      {iconName && <M3Icon slot="icon" name={iconName} />}
      {children}
      {trailingIconName && <M3Icon slot="trailing-icon" name={trailingIconName} />}
    </M3eButton>
  );
}
