import {
  type IconName,
  sanitizeDisplayText,
  TOUHOU_COMMENTARY_STYLES,
  type TouhouArchive,
  type TouhouCommentaryStyle,
} from '@hifuu/shared';
import type { CSSProperties } from 'react';
import { M3Icon } from '../components/m3/ExpressivePrimitives.js';
import { t } from '../i18n/index.js';

interface VoiceMeta {
  fullTitle: string;
  speaker: string;
  icon: IconName;
}

const VOICE_META: Record<TouhouCommentaryStyle, VoiceMeta> = {
  hifuu: {
    fullTitle: t('touhou.voices.hifuu.title'),
    speaker: t('touhou.voices.hifuu.speaker'),
    icon: 'nights_stay',
  },
  akyuu: {
    fullTitle: t('touhou.voices.akyuu.title'),
    speaker: t('touhou.voices.akyuu.speaker'),
    icon: 'history_edu',
  },
  omikuji: {
    fullTitle: t('touhou.voices.omikuji.title'),
    speaker: t('touhou.voices.omikuji.speaker'),
    icon: 'auto_awesome',
  },
  zun: {
    fullTitle: t('touhou.voices.zun.title'),
    speaker: t('touhou.voices.zun.speaker'),
    icon: 'music_note',
  },
};

type FortuneTone = 'daikichi' | 'kichi' | 'shokichi' | 'kyo' | 'daikyo';

function resolveFortuneTone(fortune: string): FortuneTone {
  if (/大凶|极凶|灾|厄/.test(fortune)) return 'daikyo';
  if (/凶|煞/.test(fortune)) return 'kyo';
  if (/大吉|超吉|特吉|极吉|天吉/.test(fortune)) return 'daikichi';
  if (/小吉|末吉|半吉|平/.test(fortune)) return 'shokichi';
  return 'kichi';
}

export function ArchiveCommentaries({ archive }: { archive: TouhouArchive }) {
  const rawCommentaries = archive.commentaries;
  const featuredStyle =
    archive.featuredCommentaryStyle ?? TOUHOU_COMMENTARY_STYLES.find((style) => rawCommentaries?.[style]);
  const commentaryEntries = TOUHOU_COMMENTARY_STYLES.map((styleId) => ({
    styleId,
    body: sanitizeDisplayText(rawCommentaries?.[styleId], { multiline: true }),
  }))
    .filter(({ body }) => body)
    .toSorted((a, b) => Number(b.styleId === featuredStyle) - Number(a.styleId === featuredStyle));
  const omikujiFortune = sanitizeDisplayText(rawCommentaries?.omikujiFortune);

  const voices = commentaryEntries.map(({ styleId, body }) => {
    const meta = VOICE_META[styleId];
    const isFeatured = featuredStyle === styleId;
    return (
      <div key={styleId} className="th-detail-voice-card" data-voice={styleId}>
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-bold">
            <M3Icon name={meta.icon} className="shrink-0" style={{ '--m3e-icon-size': '16px' } as CSSProperties} />
            <span>{meta.fullTitle}</span>
            <span className="collection-muted font-normal">{t('touhou.voiceSpeaker', { speaker: meta.speaker })}</span>
          </span>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
            {styleId === 'omikuji' && omikujiFortune && (
              <span
                className="th-detail-omikuji-stamp archive-serif"
                data-fortune-tone={resolveFortuneTone(omikujiFortune)}
              >
                {omikujiFortune}
              </span>
            )}
            {isFeatured && <span className="th-detail-featured-chip shrink-0">{t('touhou.featuredCommentary')}</span>}
          </div>
        </div>
        <p className="archive-serif text-sm leading-relaxed whitespace-pre-wrap">{body}</p>
      </div>
    );
  });

  if (!voices.length) return null;
  return (
    <section>
      <h3 className="m3-title-small-emphasized collection-record-heading">{t('touhou.commentaries')}</h3>
      {voices[0]}
      {voices.length > 1 && (
        <details>
          <summary>
            {t('card.moreCommentaries', { count: voices.length - 1 })}
            <M3Icon name="chevron_right" />
          </summary>
          <div className="th-detail-quartet">{voices.slice(1)}</div>
        </details>
      )}
    </section>
  );
}
