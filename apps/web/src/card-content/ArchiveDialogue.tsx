import { sanitizeDisplayText, type TouhouDialogueLine } from '@hifuu/shared';
import { useId, useMemo, useRef, useState } from 'react';
import { Pagination, usePageSlice } from '../components/Pagination.js';
import { SizeTransition } from '../components/SizeTransition.js';
import { t } from '../i18n/index.js';
import { formatArchiveDate } from '../i18n/presentation.js';
import { ArchiveAvatar, LongCardDate } from './ArchivePrimitives.js';

const EXCERPT = 5;
const PAGE_SIZE = 24;

// The archive is immutable within a catalog revision. Message position is
// stable even for consecutive identical replies from the same author.
export function ArchiveDialogue({ lines }: { lines: readonly TouhouDialogueLine[] }) {
  const [expanded, setExpanded] = useState(false);
  const highlight = useMemo(() => lines.findIndex((line) => line.isHighlight), [lines]);
  const excerpted = !expanded && lines.length > EXCERPT;
  const excerptStart = Math.max(0, Math.min(lines.length - EXCERPT, highlight - Math.floor(EXCERPT / 2)));
  const { items, start, controls } = usePageSlice(lines, PAGE_SIZE, { initialIndex: highlight });
  const offset = excerpted ? excerptStart : start;
  const visible = excerpted ? lines.slice(offset, offset + EXCERPT) : items;
  const section = useRef<HTMLElement>(null);
  const listId = useId();

  return (
    <section className="archive-dialogue" ref={section}>
      <div className="flex items-center justify-between flex-wrap">
        <h3 className="m3-title-small-emphasized collection-record-heading">
          {t(excerpted ? 'touhou.dialogueExcerpt' : 'touhou.fullDialogue')}
        </h3>
        {lines.length > EXCERPT && (
          <button
            type="button"
            className="archive-expand"
            aria-controls={listId}
            aria-expanded={expanded}
            onClick={() => {
              if (!expanded) controls.setPage(Math.floor(Math.max(highlight, 0) / PAGE_SIZE));
              setExpanded(!expanded);
            }}
          >
            {expanded ? t('card.fold') : t('card.expandDialogue', { count: lines.length })}
          </button>
        )}
      </div>
      {expanded && (
        <Pagination
          label={t('touhou.fullDialogue')}
          {...controls}
          setPage={(page) => {
            controls.setPage(page);
            // Sticky controls stay usable at the end of a long page. Establish
            // the top of the next page before it paints, without replaying the entire scroll.
            section.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
          }}
        />
      )}
      <SizeTransition>
        <ol id={listId} start={offset + 1} className="space-y-2 ui-arrive" key={offset}>
          {visible.map((raw, index) => {
            const line = {
              position: offset + index + 1,
              sender: sanitizeDisplayText(raw.sender, { fallback: t('touhou.member') }),
              text: sanitizeDisplayText(raw.text, { multiline: true }),
              avatarUrl: raw.avatarUrl,
              isHighlight: raw.isHighlight,
            };
            const date = formatArchiveDate(raw.time);
            return (
              <li
                key={line.position}
                aria-posinset={line.position}
                aria-setsize={lines.length}
                className="flex min-w-0 items-start gap-2.5 rounded-xl p-3"
                style={{
                  backgroundColor: line.isHighlight
                    ? 'var(--md-sys-color-secondary-container)'
                    : 'var(--md-sys-color-surface-container)',
                  color: line.isHighlight
                    ? 'var(--md-sys-color-on-secondary-container)'
                    : 'var(--md-sys-color-on-surface)',
                }}
              >
                <ArchiveAvatar url={line.avatarUrl} name={line.sender} />
                <div className="min-w-0 flex-1">
                  <div className="archive-byline flex flex-wrap items-center gap-2 m3-label-medium">
                    <span className="break-all">{line.sender}</span>
                    {date && (
                      <span className="font-normal">
                        <LongCardDate date={date} />
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 leading-relaxed whitespace-pre-wrap">{line.text}</p>
                </div>
              </li>
            );
          })}
        </ol>
      </SizeTransition>
    </section>
  );
}
