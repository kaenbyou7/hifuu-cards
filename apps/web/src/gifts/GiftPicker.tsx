import type { Rarity } from '@hifuu/shared';
import { M3eIconButton } from '@m3e/react/icon-button';
import { M3eSearchBar } from '@m3e/react/search';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { RarityBadge } from '../card-content/RarityBadge.js';
import { M3Icon } from '../components/m3/ExpressivePrimitives.js';
import { t } from '../i18n/index.js';
import { closeDialog, dismissDialog, handleDialogEscape, lightDismiss } from '../lib/dialog.js';
import { Pagination, usePageSlice } from '../components/Pagination.js';

interface Choice {
  value: string;
  label: string;
  detail?: { rarity: Rarity; serial: string; quantity: number };
}

function ChoiceLabel({ option }: { option: Choice }) {
  const { detail, label } = option;
  return (
    <span className="min-w-0 flex-1">
      <span className="block m3-body-large">{label}</span>
      {detail && (
        <span className="block m3-body-medium gift-option-detail">
          {t('gifts.duplicateDetails', { serial: detail.serial, count: detail.quantity })}
        </span>
      )}
    </span>
  );
}

interface GiftPickerProps {
  id: string;
  label: string;
  hint?: string;
  searchLabel: string;
  disabled: boolean;
  value: string;
  options: readonly Choice[];
  onSelect: (value: string) => void;
}

const PAGE_SIZE = 20;

// A native modal keeps focus and pointer events inside the current choice.
// Mount only one page even when every card in a large archive has duplicates.
export function GiftPicker({ id, label, hint, searchLabel, disabled, value, options, onSelect }: GiftPickerProps) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const current = options.findIndex((option) => option.value === value);
  const selected = options[current];
  const term = query.trim().toLowerCase();
  const filtered = term
    ? options.filter(({ label: text, detail }) => text.toLowerCase().includes(term) || detail?.serial.includes(term))
    : options;
  const { items, start, controls } = usePageSlice(filtered, PAGE_SIZE);
  const { page, pages, setPage } = controls;
  const searchable = options.length > 8 || Boolean(query);

  useLayoutEffect(() => {
    if (open) list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [open]);

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    return () => closeDialog(node);
  }, []);

  return (
    <div className="gift-picker">
      <button
        type="button"
        className="gift-picker-trigger"
        id={id}
        value={value}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => {
          setQuery('');
          setPage(Math.max(0, Math.floor(current / PAGE_SIZE)));
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <span className="min-w-0 flex-1">
          <span className={selected ? 'block m3-label-medium' : 'block m3-body-large'}>{label}</span>
          {selected && <ChoiceLabel option={selected} />}
        </span>
        <M3Icon name="chevron_right" aria-hidden="true" />
      </button>
      {hint && <p className="m3-body-small mt-1 px-4">{hint}</p>}
      <dialog
        className="gift-picker-dialog"
        data-searchable={searchable || undefined}
        aria-labelledby={titleId}
        ref={dialog}
        {...lightDismiss}
        onKeyDownCapture={handleDialogEscape}
        onCancel={(event) => {
          event.preventDefault();
          dismissDialog(event.currentTarget);
        }}
        onClose={(event) => {
          if (!event.currentTarget.open) {
            setOpen(false);
            setQuery('');
          }
        }}
      >
        <header className="flex items-center gap-2">
          <M3eIconButton
            variant="standard"
            aria-label={t('common.close')}
            onClick={() => dismissDialog(dialog.current)}
          >
            <M3Icon name="close" />
          </M3eIconButton>
          <h2 id={titleId} className="m3-title-large">
            {label}
          </h2>
        </header>
        {open && (
          <>
            {searchable && (
              <M3eSearchBar
                clearable
                clearLabel={t('collection.clearSearch')}
                onClear={() => {
                  if (list.current) list.current.scrollTop = 0;
                  setQuery('');
                  setPage(0);
                }}
              >
                <M3Icon slot="leading" name="search" />
                <input
                  slot="input"
                  value={query}
                  placeholder={searchLabel}
                  aria-label={searchLabel}
                  onChange={(event) => {
                    if (list.current) list.current.scrollTop = 0;
                    setQuery(event.target.value);
                    setPage(0);
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.key !== 'ArrowDown') return;
                    event.preventDefault();
                    list.current?.querySelector('button')?.focus();
                  }}
                />
              </M3eSearchBar>
            )}
            {pages ? (
              <ol key={page} ref={list} start={start + 1} className="gift-picker-options ui-arrive">
                {items.map((option) => (
                  <li key={option.value}>
                    <button
                      type="button"
                      value={option.value}
                      aria-current={option.value === value ? 'true' : undefined}
                      onClick={() => {
                        if (dismissDialog(dialog.current)) onSelect(option.value);
                      }}
                    >
                      {option.detail && <RarityBadge rarity={option.detail.rarity} />}
                      <ChoiceLabel option={option} />
                      {option.value === value && <M3Icon name="check" aria-hidden="true" />}
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <output className="m3-body-medium px-4 py-6">{t('gifts.noResults')}</output>
            )}
            <Pagination label={label} {...controls} />
          </>
        )}
      </dialog>
    </div>
  );
}
