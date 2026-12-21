import { M3eHeading } from '@m3e/react/heading';
import { M3eIconButton } from '@m3e/react/icon-button';
import { M3eTooltip } from '@m3e/react/tooltip';
import { useId, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { formats, t } from '../i18n/index.js';
import { closeDialog, dismissDialog, handleDialogEscape, lightDismiss } from '../lib/dialog.js';
import type { PlayerSession } from '../lib/player-session.js';
import { RESULT_HISTORY_LIMIT } from '../lib/tab-state.js';
import { M3Icon } from './m3/ExpressivePrimitives.js';

function EmptyHistoryArt() {
  return (
    <svg className="result-history-art" viewBox="0 0 176 116" aria-hidden="true">
      <g fill="var(--md-sys-color-tertiary)">
        <path d="M23 26q1 10 10 11-9 1-10 11-1-10-10-11 9-1 10-11Zm123 38q1 7 7 8-6 1-7 8-1-7-7-8 6-1 7-8Z" />
        <circle cx="138" cy="25" r="3" />
        <circle cx="31" cy="77" r="2" />
      </g>
      <path
        fill="var(--md-sys-color-on-primary-container)"
        d="M40 51 80 21q8-6 16 0l40 30v44q0 10-10 10H50q-10 0-10-10Z"
      />
      <g transform="rotate(-10 88 54)">
        <g className="result-history-card">
          <rect x="56" y="8" width="64" height="74" rx="10" fill="var(--md-sys-color-tertiary-container)" />
          <rect
            x="61"
            y="13"
            width="54"
            height="64"
            rx="7"
            fill="none"
            stroke="var(--md-sys-color-on-tertiary-container)"
            opacity=".4"
          />
          <path
            fill="var(--md-sys-color-on-tertiary-container)"
            d="M88 24q2 16 17 18-15 2-17 18-2-16-17-18 15-2 17-18Z"
          />
        </g>
      </g>
      <path fill="var(--md-sys-color-primary)" d="m40 51 48 30 48-30v44q0 10-10 10H50q-10 0-10-10Z" />
      <path fill="var(--md-sys-color-on-primary)" opacity=".18" d="m40 51 51 32-47 20q-4-2-4-8Z" />
      <path fill="var(--md-sys-color-primary)" d="M42 101 81 75q7-5 14 0l39 26q-2 4-9 4H51q-7 0-9-4Z" />
      <circle cx="125" cy="93" r="17" fill="var(--md-sys-color-surface-container-high)" />
      <circle cx="125" cy="93" r="14" fill="var(--md-sys-color-tertiary)" />
      <path
        d="M125 85v8l5 3"
        fill="none"
        stroke="var(--md-sys-color-on-tertiary)"
        strokeLinecap="round"
        strokeWidth="2.5"
      />
    </svg>
  );
}

export function ResultHistory({ results }: { results: PlayerSession['results'] }) {
  const entries = useSyncExternalStore(results.subscribe, results.getSnapshot);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const buttonId = useId();
  const titleId = useId();
  const hintId = useId();
  const unread = entries.some((entry) => entry.unread);

  useLayoutEffect(() => {
    if (unread && dialogRef.current?.open) results.markRead();
  }, [unread, results]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const close = () => dismissDialog(dialog);
    window.addEventListener('popstate', close);
    return () => {
      window.removeEventListener('popstate', close);
      closeDialog(dialog);
    };
  }, []);

  return (
    <div
      slot="trailing"
      className="result-history-trigger relative flex items-center"
      data-unread={unread || undefined}
    >
      <M3eIconButton
        id={buttonId}
        variant="standard"
        aria-label={unread ? t('results.unread', { title: t('results.title') }) : t('results.title')}
        aria-haspopup="dialog"
        onClick={(event) => {
          const dialog = dialogRef.current;
          // WebKit can light up the first button on a pointer-opened dialog.
          // Start on the surface for pointers. Keyboard activation (detail 0)
          // keeps the native focus on the close button.
          if (dialog) dialog.autofocus = event instanceof MouseEvent && event.detail > 0;
          dialog?.showModal();
          dialog?.scrollTo(0, 0);
          results.markRead();
        }}
      >
        <M3Icon name="history" />
      </M3eIconButton>
      <M3eTooltip htmlFor={buttonId}>{t('results.title')}</M3eTooltip>
      <dialog
        ref={dialogRef}
        className="result-history"
        {...lightDismiss}
        aria-labelledby={titleId}
        aria-describedby={hintId}
        onKeyDownCapture={handleDialogEscape}
        onCancel={(event) => {
          event.preventDefault();
          dismissDialog(event.currentTarget);
        }}
      >
        <div className="result-history-heading flex items-center gap-2">
          <M3eIconButton
            variant="standard"
            aria-label={t('common.close')}
            onClick={() => dismissDialog(dialogRef.current)}
          >
            <M3Icon name="close" />
          </M3eIconButton>
          <M3eHeading id={titleId} variant="title" size="large" emphasized level={2}>
            {t('results.title')}
          </M3eHeading>
          {entries.length > 0 && (
            <span className="result-history-count m3-label-medium-emphasized">
              {t('results.count', { count: entries.length })}
            </span>
          )}
        </div>
        {entries.length === 0 && (
          <div className="result-history-empty" id={hintId}>
            <EmptyHistoryArt />
            <p className="m3-title-medium-emphasized">{t('results.empty')}</p>
            <p className="m3-body-medium">{t('results.emptyHint')}</p>
          </div>
        )}
        <ol aria-live="polite" aria-relevant="additions">
          {entries.map(({ time, message }, index) => (
            <li key={`${time}-${message}`} className="result-history-item">
              <div className="result-history-meta m3-label-medium">
                {index === 0 && (
                  <span className="result-history-latest m3-label-medium-emphasized">
                    <M3Icon name="auto_awesome" filled aria-hidden="true" />
                    {t('results.latest')}
                  </span>
                )}
                <time className="font-display" dateTime={new Date(time).toISOString()}>
                  {formats.localDateTime(time)}
                </time>
              </div>
              <p className="m3-body-medium whitespace-pre-line">{message}</p>
            </li>
          ))}
        </ol>
        {entries.length > 0 && (
          <p id={hintId} className="result-history-scope m3-body-small">
            {t('results.scope', { count: RESULT_HISTORY_LIMIT })}
          </p>
        )}
      </dialog>
    </div>
  );
}
