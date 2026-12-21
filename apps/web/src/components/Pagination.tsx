import { M3eIconButton } from '@m3e/react/icon-button';
import { useState } from 'react';
import { t } from '../i18n/index.js';
import { M3Icon } from './m3/ExpressivePrimitives.js';

// Reset when a new result is selected, keep the current page on background
// refreshes and clamp when an item on the last page disappears.
export function usePageSlice<T>(
  all: readonly T[],
  size: number,
  { resetKey, initialIndex = 0 }: { resetKey?: string | null; initialIndex?: number } = {},
) {
  const initial = Math.floor(Math.max(0, initialIndex) / size);
  const [position, setPosition] = useState({ page: initial, resetKey });
  const pages = Math.ceil(all.length / size);
  const requested = resetKey === position.resetKey ? position.page : initial;
  const page = Math.max(0, Math.min(requested, pages - 1));
  if (page !== position.page || resetKey !== position.resetKey) setPosition({ page, resetKey });
  const start = page * size;
  return {
    items: all.slice(start, start + size),
    start,
    controls: { page, pages, setPage: (next: number) => setPosition({ page: next, resetKey }) },
  };
}

export function Pagination({
  label,
  page,
  pages,
  setPage,
}: {
  label: string;
  page: number;
  pages: number;
  setPage: (page: number) => void;
}) {
  if (pages < 2) return null;
  return (
    <nav aria-label={label} className="page-controls flex min-h-12 flex-none items-center justify-center gap-2">
      <M3eIconButton
        className="shrink-0"
        variant="standard"
        disabled={page === 0}
        aria-label={t('common.previousPage')}
        onClick={() => setPage(page - 1)}
      >
        <M3Icon name="chevron_left" />
      </M3eIconButton>
      <output className="m3-body-medium min-w-0 text-center">{t('common.page', { page: page + 1, pages })}</output>
      <M3eIconButton
        className="shrink-0"
        variant="standard"
        disabled={page === pages - 1}
        aria-label={t('common.nextPage')}
        onClick={() => setPage(page + 1)}
      >
        <M3Icon name="chevron_right" />
      </M3eIconButton>
    </nav>
  );
}
