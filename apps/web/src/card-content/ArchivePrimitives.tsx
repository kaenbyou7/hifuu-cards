import { getDisplayMonogram, mediaPreviewUrl } from '@hifuu/shared';
import { onlineManager } from '@tanstack/react-query';
import { type ReactNode, useLayoutEffect, useReducer } from 'react';
import { imageFailed, imageSource } from '../lib/image-retry.js';
import { HIFUU_SEAL_GLYPH } from '../assets/brand.js';
import { t } from '../i18n/index.js';
import type { formatArchiveDate } from '../i18n/presentation.js';

type ImageEvent = 'loaded' | 'failed' | 'reconnected';
type Attempt = { url: string; last?: ImageEvent };

// A disconnect can be reported after the browser is back online.
// Retry once when both events have arrived, in either order.
function updateImage(state: Attempt, { event, url }: { event: ImageEvent; url: string }): Attempt {
  if (state.last === 'loaded' || state.last === event) return state;
  const both =
    (state.last === 'failed' && event === 'reconnected') || (state.last === 'reconnected' && event === 'failed');
  if (both) return { url };
  return { url: state.url, last: event };
}

type PictureProps = { alt: string; className: string; fallback: ReactNode };
export function SafeImg({ src, ...props }: PictureProps & { src: string | null | undefined }) {
  return src ? <Picture key={src} src={src} {...props} /> : props.fallback;
}

function Picture({ src, alt, className, fallback }: PictureProps & { src: string }) {
  const [{ url, last }, report] = useReducer(updateImage, src, (value): Attempt => ({ url: imageSource(value) }));
  useLayoutEffect(() => {
    if (last === 'loaded') return;
    return onlineManager.subscribe((online) => {
      if (online) report({ event: 'reconnected', url: imageSource(src) });
    });
  }, [last, src]);
  if (last === 'failed') return fallback;
  return (
    <img
      src={url}
      alt={alt}
      draggable={false}
      loading="lazy"
      decoding="async"
      data-ready={last === 'loaded'}
      onLoad={() => report({ event: 'loaded', url })}
      className={className}
      onError={() => report({ event: 'failed', url: imageFailed(src, url) })}
    />
  );
}

export function ArchiveAvatar({
  url,
  name,
  className = 'archive-avatar size-6 rounded-full text-xs',
}: {
  url: string | null;
  name: string;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden font-bold ${className}`}
      aria-hidden="true"
    >
      <SafeImg
        src={url && mediaPreviewUrl(url)}
        alt=""
        className="size-full object-cover"
        fallback={getDisplayMonogram(name, HIFUU_SEAL_GLYPH)}
      />
    </span>
  );
}

export function LongCardDate({ date }: { date: NonNullable<ReturnType<typeof formatArchiveDate>> }) {
  return (
    <span className="th-long-date font-display">
      <span className="th-long-date-part">{date.calendar}</span>
      {date.clock && (
        <>
          {t('date.segmentSeparator')}
          <span className="th-long-date-part">{date.clock}</span>
        </>
      )}
    </span>
  );
}
