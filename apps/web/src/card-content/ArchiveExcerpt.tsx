import { useId, useLayoutEffect, useRef, useState } from 'react';
import { SizeTransition } from '../components/SizeTransition.js';
import { t } from '../i18n/index.js';

const MAX_LINES = 6;

// Measure rendered lines, so a short multi-line message and a single long
// paragraph are treated alike, without cutting a grapheme in half.
export function ArchiveExcerpt({ text, more }: { text: string; more: string }) {
  const id = useId();
  const ref = useRef<HTMLParagraphElement>(null);
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      const line = parseFloat(getComputedStyle(node).lineHeight);
      setLong(node.scrollHeight > MAX_LINES * line + 1);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <SizeTransition>
        <div className="archive-excerpt" id={id} style={expanded ? undefined : { maxBlockSize: `${MAX_LINES}lh` }}>
          <p ref={ref}>{text}</p>
        </div>
      </SizeTransition>
      {long && (
        <button
          type="button"
          className="archive-expand"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? t('card.fold') : more}
        </button>
      )}
    </>
  );
}
