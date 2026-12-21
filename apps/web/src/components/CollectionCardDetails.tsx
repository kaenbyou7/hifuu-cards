import { RarityBadge } from '../card-content/RarityBadge.js';
import { t } from '../i18n/index.js';
import { rarityName } from '../i18n/presentation.js';
import { formatCardNumber, sanitizeDisplayText, type CollectionCardSummary } from '@hifuu/shared';
import { OwnedCopies, type CopiesHandle } from './OwnedCopies.js';
import { prefersReducedMotion } from '../theme/motion.js';
import type { ArchiveLinks } from '../card-content/RelatedCards.js';
import { M3eIconButton } from '@m3e/react/icon-button';
import { M3eTooltip } from '@m3e/react/tooltip';
import { useQuery } from '@tanstack/react-query';
import { useEffectEvent, useId, useLayoutEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { CardStudy } from '../prints/CardStudy.js';
import { RefreshWarning } from './ConnectionNotice.js';
import { PageBoundary } from './PageBoundary.js';
import { ArchiveSections } from '../card-content/ArchiveSections.js';
import { usePlayerSession } from '../lib/player-session.js';
import { ApiError } from '../lib/api.js';
import { cardDetailQuery } from '../lib/queries.js';
import { closeDialog, dismissDialog, handleDialogEscape } from '../lib/dialog.js';
import { ExpressiveButton, M3Icon, M3Loading } from './m3/ExpressivePrimitives.js';

const SUPPORTS_HOVER_TOOLTIP = typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches;

interface ReaderLayer {
  dialog: RefObject<HTMLDialogElement | null>;
  zoom: boolean;
  setZoom: (zoom: boolean) => void;
}

interface ReaderNavigation extends ArchiveLinks, ReaderLayer {
  revision?: string;
  previous?: string;
  next?: string;
  origin?: string;
  open: (id: string) => void;
}

interface CollectionCardDetailsProps {
  navigation?: ReaderNavigation;
  layer?: ReaderLayer;
  hiddenCodes?: ReadonlySet<string>;
  item: { card: CollectionCardSummary; isFavorite?: boolean; archived?: boolean } | null;
  related?: readonly CollectionCardSummary[];
  initialInstanceCode?: string | null;
  holdingLabel: string;
  savingFavorite?: boolean;
  onToggleFavorite?: () => void;
  onDismiss: () => void;
}

// Keep the closed dialog mounted so its Lit controls are ready before the first click.
export function CollectionCardDetails({
  item,
  navigation,
  layer = navigation,
  hiddenCodes,
  initialInstanceCode,
  related,
  holdingLabel,
  savingFavorite,
  onToggleFavorite,
  onDismiss,
}: CollectionCardDetailsProps) {
  const localDialog = useRef<HTMLDialogElement>(null);
  const dialogRef = layer?.dialog ?? localDialog;
  const closeRef = useRef<ComponentRef<typeof M3eIconButton>>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [copies, setCopies] = useState<CopiesHandle | null>(null);
  const touch = useRef<{ cardId: string | null; x: number; y: number } | null>(null);
  const headingId = useId();
  const closeBtnId = useId();
  const favBtnId = useId();

  const card = item?.card ?? null;
  const activeCardId = card?.id ?? null;
  const isFavorite = item?.isFavorite ?? false;

  const player = usePlayerSession();
  const detailQuery = useQuery(cardDetailQuery(player, activeCardId, navigation?.revision));
  const fullCard = detailQuery.data?.card;
  // The ledger already contains the whole batch. Keep the shared cache
  // intact and hide later prints only inside the reveal sequence.
  const owned = detailQuery.data?.instances;
  const instances = hiddenCodes?.size ? owned?.filter((copy) => !hiddenCodes.has(copy.code)) : owned;

  const [manualSelection, setManualSelection] = useState<{ cardId: string; code: string } | null>(null);
  // History navigation can close the dialog without a dismiss event.
  if (manualSelection && manualSelection.cardId !== activeCardId) setManualSelection(null);
  const [scrollState, setScrollState] = useState<{ cardId: string | null; scrolled: boolean }>({
    cardId: null,
    scrolled: false,
  });
  const bodyScrolled = activeCardId !== null && scrollState.cardId === activeCardId && scrollState.scrolled;

  const requestDismiss = () => {
    dismissDialog(dialogRef.current, onDismiss);
  };

  const onBackdrop = useEffectEvent((event: MouseEvent) => {
    if (event.target === dialogRef.current) requestDismiss();
  });

  const manualCode = manualSelection?.code;
  const availableChoice = manualCode && instances?.some((instance) => instance.code === manualCode) ? manualCode : null;
  const missingCode =
    initialInstanceCode && instances && !instances.some((copy) => copy.code === initialInstanceCode)
      ? initialInstanceCode
      : null;
  // A draw receipt still identifies the original print after a gift. Only a
  // deliberate selection should replace that imprint with a remaining one.
  const displayedCode = availableChoice ?? initialInstanceCode ?? instances?.[0]?.code;
  const open = activeCardId !== null;
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return;

    const backdrop = (event: MouseEvent) => onBackdrop(event);
    dialog.addEventListener('click', backdrop);
    if (!dialog.open) dialog.showModal();
    // Keep focus inside the dialog while the close button finishes its first update.
    dialog.focus({ preventScroll: true });
    let cancelled = false;
    const closeBtn = closeRef.current as (HTMLElement & { updateComplete?: Promise<boolean> }) | null;
    if (closeBtn?.updateComplete) {
      void (async () => {
        await closeBtn.updateComplete;
        if (!cancelled && dialog.open) closeBtn.focus({ preventScroll: true });
      })();
    } else {
      closeBtn?.focus({ preventScroll: true });
    }
    return () => {
      // React Activity detaches effects without removing the DOM. Release the
      // browser's top layer before it makes the rest of the app inert.
      cancelled = true;
      dialog.removeEventListener('click', backdrop);
      closeDialog(dialog);
    };
  }, [open, dialogRef]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!activeCardId || !dialog?.open) return;
    const body = bodyRef.current;
    body?.scrollTo({ top: 0, behavior: 'instant' });
    body?.querySelector('.card-study')?.scrollTo({ top: 0, behavior: 'instant' });
    if (!dialog.contains(document.activeElement)) {
      closeRef.current?.focus({ preventScroll: true });
    }
  }, [activeCardId, dialogRef]);

  const turn = (forward: boolean) => {
    const id = forward ? navigation?.next : navigation?.previous;
    if (!id || dialogRef.current?.dataset.closing) return;
    navigation?.open(id);
  };

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="collection-dialog outline-none"
      data-scrolled={bodyScrolled ? 'true' : 'false'}
      aria-labelledby={headingId}
      onKeyDownCapture={(event) => {
        const target = event.target;
        if (!(target instanceof Element) || target.closest('dialog') !== event.currentTarget) return;
        handleDialogEscape(event);
        if (
          !navigation ||
          event.defaultPrevented ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          event.altKey ||
          target.closest('.print-target, input, textarea, select, m3e-filter-chip-set, [contenteditable]')
        )
          return;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          if (!event.repeat) turn(event.key === 'ArrowRight');
        }
      }}
      onTouchStart={(event) => {
        const target = event.target;
        const point = event.touches[0];
        touch.current =
          navigation &&
          event.touches.length === 1 &&
          point &&
          target instanceof Element &&
          target.closest('dialog') === event.currentTarget &&
          !target.closest(
            'button:not(.collection-identity), a, summary, input, code, m3e-button, m3e-icon-button, m3e-filter-chip, .print-target',
          )
            ? { cardId: activeCardId, x: point.clientX, y: point.clientY }
            : null;
      }}
      onTouchCancel={() => {
        touch.current = null;
      }}
      onTouchEnd={(event) => {
        const start = touch.current;
        touch.current = null;
        const end = event.changedTouches[0];
        if (
          !start ||
          start.cardId !== activeCardId ||
          !end ||
          event.touches.length ||
          !window.getSelection()?.isCollapsed
        )
          return;
        const dx = end.clientX - start.x;
        const dy = end.clientY - start.y;
        if (Math.abs(dx) > Math.max(56, 1.6 * Math.abs(dy))) turn(dx < 0);
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        requestDismiss();
      }}
    >
      <header className="collection-dialog-header">
        <M3eIconButton
          ref={closeRef}
          id={closeBtnId}
          variant="standard"
          aria-label={t('card.closeDetails')}
          onClick={requestDismiss}
        >
          <M3Icon name="close" />
        </M3eIconButton>
        {SUPPORTS_HOVER_TOOLTIP && <M3eTooltip htmlFor={closeBtnId}>{t('common.close')}</M3eTooltip>}

        {navigation?.origin && (
          <M3eIconButton
            variant="standard"
            aria-label={t('card.returnToReading')}
            onClick={() => navigation.origin && navigation.open(navigation.origin)}
          >
            <M3Icon name="arrow_back" />
          </M3eIconButton>
        )}
        {card && !navigation?.origin && <RarityBadge rarity={card.rarity} />}
        <div className="collection-title min-w-0 flex-1" aria-live="polite" aria-atomic="true">
          <h2 aria-labelledby={headingId}>
            <button
              type="button"
              className="collection-identity"
              disabled={!copies}
              title={copies ? t('card.showCopies') : undefined}
              onClick={copies?.reveal}
            >
              <span
                key={activeCardId}
                id={headingId}
                className="collection-card-name ui-arrive block m3-title-large-emphasized truncate"
              >
                {card ? sanitizeDisplayText(card.name, { fallback: t('card.unnamed') }) : ''}
              </span>
              {card && (
                <span className="collection-identity-meta collection-muted font-display m3-label-medium">
                  <span className="truncate">
                    {t('card.detailIdentity', {
                      serial: formatCardNumber(card),
                      instance: displayedCode ? t('typography.inlineDetail', { detail: displayedCode }) : '',
                    })}
                  </span>
                  <span className="collection-identity-extra truncate">
                    {t('card.detailHolding', { rarity: rarityName(card.rarity), holding: holdingLabel })}
                  </span>
                  <M3Icon name="chevron_right" className="shrink-0" />
                </span>
              )}
            </button>
          </h2>
        </div>

        {navigation && (navigation.previous || navigation.next) && (
          <div className="collection-paging">
            <M3eIconButton
              variant="standard"
              disabled={!navigation.previous}
              aria-label={t('card.previous')}
              onClick={() => turn(false)}
            >
              <M3Icon name="chevron_left" />
            </M3eIconButton>
            <M3eIconButton
              variant="standard"
              disabled={!navigation.next}
              aria-label={t('card.next')}
              onClick={() => turn(true)}
            >
              <M3Icon name="chevron_right" />
            </M3eIconButton>
          </div>
        )}
        {onToggleFavorite && (
          <M3eIconButton
            id={favBtnId}
            variant="standard"
            toggle
            selected={isFavorite}
            disabled={savingFavorite || !card}
            aria-label={isFavorite ? t('card.removeFavorite') : t('card.addFavorite')}
            onBeforeInput={(event) => {
              event.preventDefault();
              if (card) onToggleFavorite();
            }}
          >
            <M3Icon name="star" />
            <M3Icon slot="selected" name="star" filled />
          </M3eIconButton>
        )}
        {onToggleFavorite && SUPPORTS_HOVER_TOOLTIP && (
          <M3eTooltip htmlFor={favBtnId}>{isFavorite ? t('card.removeFavorite') : t('card.addFavorite')}</M3eTooltip>
        )}
      </header>

      {card && (
        <div
          ref={bodyRef}
          className="collection-dialog-body"
          onScrollCapture={(event) => {
            const next = event.target instanceof HTMLElement && event.target.scrollTop > 0;
            setScrollState((prev) =>
              prev.cardId === card.id && prev.scrolled === next ? prev : { cardId: card.id, scrolled: next },
            );
          }}
        >
          <CardStudy card={card} code={displayedCode} related={related} magnifier={layer} />
          {!fullCard || !instances ? (
            <section key={card.id} className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              {detailQuery.isError && !detailQuery.isFetching ? (
                <>
                  <p>{detailQuery.error instanceof ApiError ? detailQuery.error.message : t('card.detailsFailed')}</p>
                  <ExpressiveButton variant="tonal" onClick={() => void detailQuery.refetch()}>
                    {t('common.reload')}
                  </ExpressiveButton>
                </>
              ) : (
                <M3Loading label={t('card.loadingDetails')} />
              )}
            </section>
          ) : (
            <article key={card.id} className="collection-record m3-body-medium" aria-label={t('card.fullArchive')}>
              {detailQuery.isRefetchError && (
                <RefreshWarning
                  retrying={detailQuery.isFetching}
                  onRetry={() => void detailQuery.refetch({ cancelRefetch: false })}
                />
              )}
              {missingCode && <p className="collection-muted">{t('card.previousCopy', { code: missingCode })}</p>}
              {item?.archived && <p className="collection-muted">{t('card.archivedHint')}</p>}
              <PageBoundary>
                <ArchiveSections
                  card={fullCard}
                  explore={
                    navigation && {
                      cards: navigation.cards,
                      follow: navigation.follow,
                      search: (term) => dismissDialog(dialogRef.current, () => navigation.search(term)),
                    }
                  }
                />
                {instances.length > 0 && (
                  <OwnedCopies
                    ref={setCopies}
                    instances={instances}
                    firstObtainedAt={detailQuery.data?.firstObtainedAt ?? null}
                    displayedCode={displayedCode}
                    initialInstanceCode={initialInstanceCode}
                    choose={(code) => setManualSelection({ cardId: card.id, code })}
                    returnToPrint={() => {
                      bodyRef.current?.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
                      bodyRef.current
                        ?.querySelector<HTMLButtonElement>('.print-target:not([inert])')
                        ?.focus({ preventScroll: true });
                    }}
                  />
                )}
              </PageBoundary>
            </article>
          )}
        </div>
      )}
    </dialog>
  );
}
