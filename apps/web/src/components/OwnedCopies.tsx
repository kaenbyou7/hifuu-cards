import type { CardInstanceDTO } from '@hifuu/shared';
import { M3eFilterChip, M3eFilterChipSet } from '@m3e/react/chips';
import { type Ref, useImperativeHandle, useRef, useState } from 'react';
import { formats, t } from '../i18n/index.js';
import { copySerialToClipboard } from '../lib/clipboard.js';
import { prefersReducedMotion } from '../theme/motion.js';
import { ExpressiveButton, M3Icon } from './m3/ExpressivePrimitives.js';
import { Pagination, usePageSlice } from './Pagination.js';
import { SizeTransition } from './SizeTransition.js';

const PAGE_SIZE = 24;

function CopyCode({ instance }: { instance: CardInstanceDTO }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <>
      <div className="collection-selected-copy ui-arrive">
        <code>{instance.code}</code>
        <span>{t(instance.obtainedVia === 'gift' ? 'card.sourceGift' : 'card.sourcePull')}</span>
        <ExpressiveButton
          variant="text"
          size="small"
          iconName="content_copy"
          onClick={async () => setCopied(await copySerialToClipboard(instance.code))}
        >
          {t('card.copyCode')}
        </ExpressiveButton>
      </div>
      <output>{copied === null ? '' : t(copied ? 'common.copied' : 'card.copyFailed')}</output>
    </>
  );
}

export interface CopiesHandle {
  reveal: () => void;
}

export function OwnedCopies({
  ref,
  firstObtainedAt,
  instances,
  initialInstanceCode,
  displayedCode,
  choose,
  returnToPrint,
}: {
  ref: Ref<CopiesHandle>;
  firstObtainedAt: number | null;
  instances: CardInstanceDTO[];
  initialInstanceCode?: string | null;
  displayedCode?: string;
  choose: (code: string) => void;
  returnToPrint: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const copiesRef = useRef<HTMLDetailsElement>(null);
  useImperativeHandle(
    ref,
    () => ({
      reveal() {
        setRevealed(true);
        const copies = copiesRef.current;
        if (!copies) return;
        copies.open = true;
        copies.querySelector('summary')?.focus({ preventScroll: true });
        // Wait for the disclosure to gain its full height before calculating
        // the scroll destination, including lazily mounted copy selectors.
        requestAnimationFrame(() => {
          void Promise.allSettled(
            copies.getAnimations({ subtree: true }).map((animation) => animation.finished),
          ).finally(() => {
            if (copies.open && copies.isConnected) {
              copies.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
            }
          });
        });
      },
    }),
    [],
  );
  const selected = instances.find((instance) => instance.code === displayedCode);
  const { items, controls } = usePageSlice(instances, PAGE_SIZE, {
    initialIndex: initialInstanceCode ? instances.findIndex(({ code }) => code === initialInstanceCode) : 0,
    resetKey: initialInstanceCode,
  });
  return (
    <details
      className="collection-copies"
      ref={copiesRef}
      onToggle={(event) => {
        if (event.currentTarget.open) setRevealed(true);
      }}
    >
      <summary className="m3-title-small-emphasized">
        {t('card.ownedCodes', { count: instances.length })}
        <M3Icon name="chevron_right" />
      </summary>
      <div>
        {firstObtainedAt != null && (
          <p>{t('card.firstObtained', { time: formats.localDateTime(firstObtainedAt * 1000) })}</p>
        )}
        {selected && <CopyCode key={selected.code} instance={selected} />}
        {(instances.length > 1 || !selected) && revealed && (
          <>
            <p className="collection-muted m3-body-small">{t('card.codeHelp')}</p>
            <Pagination label={t('card.switchInstance')} {...controls} />
            <SizeTransition>
              <M3eFilterChipSet
                key={controls.page}
                aria-label={t('card.switchInstance')}
                className="ui-arrive max-w-full"
              >
                {items.map(({ code }) => (
                  <M3eFilterChip
                    key={code}
                    selected={code === displayedCode}
                    onBeforeInput={(event) => {
                      event.preventDefault();
                      choose(code);
                    }}
                  >
                    <span className="font-display tracking-wider">{code}</span>
                  </M3eFilterChip>
                ))}
              </M3eFilterChipSet>
            </SizeTransition>
          </>
        )}
        <div className="collection-return">
          <ExpressiveButton variant="text" size="small" onClick={returnToPrint}>
            {t('card.returnToPrint')}
          </ExpressiveButton>
        </div>
      </div>
    </details>
  );
}
