import { archiveSearchQuery, sanitizeDisplayText, type CardTemplateDTO } from '@hifuu/shared';
import { type ReactNode, useMemo, useRef } from 'react';
import { M3Icon } from '../components/m3/ExpressivePrimitives.js';
import { Pagination, usePageSlice } from '../components/Pagination.js';
import { SizeTransition } from '../components/SizeTransition.js';
import { t } from '../i18n/index.js';
import { ArchiveAvatar } from './ArchivePrimitives.js';
import type { ArchiveLinks } from './RelatedCards.js';

type Archive = CardTemplateDTO['archive'];

// Keep short entries inline. Each long section has its own page, so
// following a long roster never changes which nicknames are in view.
function ArchiveList<T>({
  title,
  entries,
  children,
}: {
  title: string;
  entries: readonly T[];
  children: (items: readonly T[], start: number) => ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { items, start, controls } = usePageSlice(entries, 24);
  if (!items.length) return null;
  return (
    <section className="archive-list">
      <h3 ref={heading} className="m3-title-small-emphasized collection-record-heading">
        {title}
      </h3>
      {controls.pages === 1 ? (
        children(items, start)
      ) : (
        <>
          <Pagination
            {...controls}
            label={title}
            setPage={(page) => {
              controls.setPage(page);
              // A sticky pager may have outlived the heading. Leave an
              // already visible heading in place during repeated taps.
              heading.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
            }}
          />
          <SizeTransition>
            <div className="ui-arrive" key={start}>
              {children(items, start)}
            </div>
          </SizeTransition>
        </>
      )}
    </section>
  );
}

export function ArchiveContributors({ card, name }: { card: CardTemplateDTO; name: string }) {
  const { owners } = card.archive;
  const first = owners[0];
  const character = card.kind === 'character';
  if (
    character &&
    owners.length === 1 &&
    first?.avatarUrl === card.avatarUrl &&
    sanitizeDisplayText(first.name) === name
  ) {
    return null;
  }
  const title = t(!character && owners.length >= 2 ? 'touhou.coopCasters' : 'touhou.owners');
  return (
    <ArchiveList entries={owners} title={title}>
      {(group, start) => (
        <ul className="flex flex-wrap gap-2">
          {group.map((owner, i) => (
            <li
              key={owner.uin}
              aria-posinset={start + i + 1}
              aria-setsize={owners.length}
              className="inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: 'var(--md-sys-color-surface-container)',
                color: 'var(--md-sys-color-on-surface)',
              }}
            >
              <ArchiveAvatar url={owner.avatarUrl} name={owner.name} />
              <span className="min-w-0">{sanitizeDisplayText(owner.name, { fallback: t('touhou.member') })}</span>
            </li>
          ))}
        </ul>
      )}
    </ArchiveList>
  );
}

export function ArchiveRecords({ records }: { records: NonNullable<Archive['records']> }) {
  return (
    <ArchiveList entries={records} title={t('touhou.funFacts')}>
      {(group, start) => (
        <dl className="th-detail-meta-grid">
          {group.map((record, i) => {
            // Record labels and values can both repeat. Positions are stable
            // inside a single published archive.
            const position = start + i;
            return (
              <div key={position} className="th-detail-meta-cell">
                <dt>{sanitizeDisplayText(record.label)}</dt>
                <dd className="font-display">{sanitizeDisplayText(record.value)}</dd>
              </div>
            );
          })}
        </dl>
      )}
    </ArchiveList>
  );
}

function uniqueLabels(values: readonly string[]) {
  const labels = new Set<string>();
  for (const raw of values) {
    const value = sanitizeDisplayText(raw);
    if (value) labels.add(value);
  }
  return [...labels];
}

export function ArchiveTerms({
  terms,
  title,
  explore,
  tags,
}: {
  terms: readonly string[];
  title: string;
  explore?: ArchiveLinks;
  tags?: boolean;
}) {
  const labels = useMemo(() => uniqueLabels(terms), [terms]);
  return (
    <ArchiveList title={title} entries={labels}>
      {(group, start) => (
        <ul className="collection-record-tags">
          {group.map((term, i) => {
            const label = tags ? t('typography.hashtag', { tag: term }) : term;
            return (
              <li key={term} aria-posinset={start + i + 1} aria-setsize={labels.length}>
                {explore ? (
                  <button
                    type="button"
                    aria-label={t('collection.searchTerm', { term: label })}
                    onClick={() => explore.search(archiveSearchQuery(term, tags ? 'tag' : 'text'))}
                  >
                    <M3Icon name="search" />
                    {label}
                  </button>
                ) : (
                  label
                )}
              </li>
            );
          })}
        </ul>
      )}
    </ArchiveList>
  );
}
