import '@fontsource-variable/cormorant-garamond';
import './archive.css';
import { type CardTemplateDTO, sanitizeDisplayText } from '@hifuu/shared';
import type { CSSProperties } from 'react';
import { M3Icon } from '../components/m3/ExpressivePrimitives.js';
import { t } from '../i18n/index.js';
import { formatArchiveDate, rarityName } from '../i18n/presentation.js';
import { ArchiveCommentaries } from './ArchiveCommentaries.js';

import { ArchiveExcerpt } from './ArchiveExcerpt.js';
import { ArchiveDialogue } from './ArchiveDialogue.js';
import { LongCardDate, SafeImg } from './ArchivePrimitives.js';
import { ArchiveContributors, ArchiveRecords, ArchiveTerms } from './ArchiveLists.js';
import { type ArchiveLinks, RelatedCards } from './RelatedCards.js';

function formatSpellHeading(card: CardTemplateDTO): string {
  const { archive } = card;
  const prefix = sanitizeDisplayText(archive.spellPrefix);
  const spellName = sanitizeDisplayText(archive.spellName);
  if (prefix && spellName) {
    return t('touhou.spellHeading', { prefix, name: spellName });
  }
  if (spellName) {
    return spellName.includes('「') ? spellName : t('typography.quote', { quote: spellName });
  }
  return sanitizeDisplayText(card.name, { fallback: t('touhou.unnamedSpell') });
}

export function ArchiveSections({ card, explore }: { card: CardTemplateDTO; explore?: ArchiveLinks }) {
  const { archive } = card;
  const isCharacter = card.kind === 'character';
  const safeName = sanitizeDisplayText(card.name, {
    fallback: isCharacter ? t('touhou.unnamedMember') : t('touhou.unnamedSpell'),
  });
  const coOwners = archive.owners;
  const zunTitle = sanitizeDisplayText(archive.zunTitle);
  const species = sanitizeDisplayText(archive.species);
  const dangerLevel = sanitizeDisplayText(archive.dangerLevel);
  const humanFriendship = sanitizeDisplayText(archive.humanFriendship);
  const location = sanitizeDisplayText(archive.location);
  const ability = sanitizeDisplayText(archive.ability);
  const guinnessStat = sanitizeDisplayText(archive.guinnessStat);
  const profileBio = sanitizeDisplayText(archive.profileBio, { multiline: true });
  const occurredLong = formatArchiveDate(archive.occurredAt);
  const spellBonus = sanitizeDisplayText(archive.spellBonus);
  const spellHistory = sanitizeDisplayText(archive.spellHistory);
  const originAuthor = sanitizeDisplayText(archive.originAuthor);
  const quoteBody = sanitizeDisplayText(archive.quoteText, { multiline: true });
  const quoteSpeaker = sanitizeDisplayText(archive.speakerAliasAtTime) || (isCharacter ? safeName : '');

  const themeBgmTitle = sanitizeDisplayText(archive.themeBgm?.title);
  const themeBgmSubtitle = sanitizeDisplayText(archive.themeBgm?.subtitle);
  const themeBgmNote = sanitizeDisplayText(archive.themeBgm?.note, { multiline: true });
  const incidentChronicle = sanitizeDisplayText(archive.incidentChronicle, { multiline: true });
  const easterEggNote = sanitizeDisplayText(archive.easterEgg?.note, { multiline: true });
  const easterEggTitle = sanitizeDisplayText(archive.easterEgg?.title, {
    fallback: t('touhou.easterEggReference'),
  });
  const easterEggWork = sanitizeDisplayText(archive.easterEgg?.referenceWork);

  // Keep short print copy readable in full when the author supplied no
  // matching quote, character profile or caption elsewhere in the record.
  const existing = new Set([
    safeName,
    quoteBody,
    quoteBody && quoteSpeaker,
    incidentChronicle,
    ...(isCharacter
      ? [zunTitle, ability, profileBio]
      : [sanitizeDisplayText(archive.spellName), ...coOwners.map((person) => sanitizeDisplayText(person.name))]),
  ]);
  const caption = sanitizeDisplayText(card.subtitle);
  const summary = sanitizeDisplayText(card.summary, { multiline: true });
  const showCaption = caption && !existing.has(caption);
  const showSummary = summary && summary !== caption && !existing.has(summary);
  const showName = isCharacter || (archive.spellName && sanitizeDisplayText(archive.spellName) !== safeName);

  return (
    <>
      {(showCaption || showSummary) && (
        <div className="archive-introduction">
          {showCaption && <h3 className="m3-title-small-emphasized collection-record-heading">{caption}</h3>}
          {showSummary && <ArchiveExcerpt text={summary} more={t('card.expandSummary')} />}
        </div>
      )}
      {/* Character Ability & Profile */}
      {isCharacter && (zunTitle || ability || guinnessStat || profileBio) && (
        <section>
          <h3 className="m3-title-small-emphasized collection-record-heading">
            {zunTitle || t(ability ? 'touhou.ability' : 'touhou.profile')}
          </h3>
          {zunTitle && ability && <p className="collection-muted mb-1 m3-label-small">{t('touhou.ability')}</p>}
          {ability && <p className="collection-record-wish archive-serif font-medium">{ability}</p>}
          {guinnessStat && (
            <p className="collection-muted mt-2 text-xs">{t('touhou.recordValue', { record: guinnessStat })}</p>
          )}
          {profileBio && <p className="mt-2 leading-relaxed whitespace-pre-wrap">{profileBio}</p>}
        </section>
      )}

      {/* Full Meme / Media Preview */}
      {card.mediaUrl && (
        <section>
          <h3 className="m3-title-small-emphasized collection-record-heading">{t('touhou.originalImage')}</h3>
          <div
            className="flex h-72 items-center justify-center rounded-2xl p-4"
            style={{ backgroundColor: 'var(--md-sys-color-surface-container)' }}
          >
            <SafeImg
              src={card.mediaUrl}
              alt={safeName}
              className="max-h-full max-w-full rounded-lg object-contain"
              fallback={<p className="collection-muted text-xs">{t('touhou.imageUnavailable')}</p>}
            />
          </div>
          {originAuthor && (
            <p className="collection-muted mt-1.5 text-xs">{t('touhou.imageCredit', { author: originAuthor })}</p>
          )}
        </section>
      )}

      {/* Full Quote or Extended Dialogue Replay */}
      {quoteBody && (
        <section>
          <h3 className="m3-title-small-emphasized collection-record-heading">
            {isCharacter ? t('touhou.signatureQuote') : t('touhou.fullQuote')}
          </h3>
          <blockquote className="collection-record-quote archive-serif">
            <ArchiveExcerpt text={t('typography.quote', { quote: quoteBody })} more={t('card.expandQuote')} />
            {(quoteSpeaker || occurredLong) && (
              <footer className="collection-muted quote-source mt-2 m3-label-medium">
                {quoteSpeaker && t('touhou.quoteAttribution', { speaker: quoteSpeaker })}
                {occurredLong ? (
                  <>
                    {quoteSpeaker && <span className="byline-separator">{t('date.segmentSeparator')}</span>}
                    <LongCardDate date={occurredLong} />
                  </>
                ) : null}
              </footer>
            )}
          </blockquote>
        </section>
      )}

      {archive.dialogue?.length ? <ArchiveDialogue lines={archive.dialogue} /> : null}

      <ArchiveContributors card={card} name={safeName} />

      {/* High-Rarity Incident Chronicle */}
      {incidentChronicle && (
        <section>
          <h3 className="m3-title-small-emphasized collection-record-heading">{t('touhou.incidentChronicle')}</h3>
          <div className="th-detail-chronicle archive-serif">{incidentChronicle}</div>
        </section>
      )}

      {/* High-Rarity ZUN-Style Theme BGM */}
      {themeBgmTitle && (
        <section>
          <h3 className="m3-title-small-emphasized collection-record-heading">{t('touhou.themeMusic')}</h3>
          <div className="th-detail-bgm">
            <span className="th-detail-bgm-icon" aria-hidden="true">
              <M3Icon name="music_note" />
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="archive-serif text-sm font-bold">{t('touhou.songTitle', { title: themeBgmTitle })}</div>
              {themeBgmSubtitle && <div className="archive-display collection-muted text-xs">{themeBgmSubtitle}</div>}
              {themeBgmNote && (
                <p className="collection-muted mt-1 text-xs leading-relaxed whitespace-pre-wrap">{themeBgmNote}</p>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Touhou Easter Egg Callout */}
      {easterEggNote && (
        <section>
          <h3 className="m3-title-small-emphasized collection-record-heading">{t('touhou.easterEgg')}</h3>
          <div className="th-detail-easter-egg space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-bold">
                <M3Icon name="auto_awesome" style={{ '--m3e-icon-size': '15px' } as CSSProperties} />
                {easterEggTitle}
              </span>
              {easterEggWork && <span className="th-detail-work-chip">{easterEggWork}</span>}
            </div>
            <p className="text-sm leading-relaxed whitespace-pre-wrap">{easterEggNote}</p>
          </div>
        </section>
      )}

      {archive.commentaries && <ArchiveCommentaries archive={archive} />}

      {explore && <RelatedCards explore={explore} card={card} />}

      {/* Card attributes */}
      <section>
        <h3 className="m3-title-small-emphasized collection-record-heading">
          {isCharacter ? t('touhou.characterArchive') : t('touhou.spellArchive')}
        </h3>
        {!isCharacter && <p className="m3-body-small mb-2">{t('touhou.spellHelp')}</p>}

        <dl className="th-detail-meta-grid">
          {showName && (
            <div className="th-detail-meta-cell th-wide-field">
              <dt>{t('card.name')}</dt>
              <dd>{safeName}</dd>
            </div>
          )}
          <div className="th-detail-meta-cell">
            <dt>{t('touhou.difficulty')}</dt>
            <dd className="font-display">{rarityName(card.rarity)}</dd>
          </div>
          <div className="th-detail-meta-cell">
            <dt>{t('touhou.score')}</dt>
            <dd className="font-display">{t('units.points', { score: card.score })}</dd>
          </div>
          {isCharacter ? (
            <>
              {species && (
                <div className="th-detail-meta-cell">
                  <dt>{t('touhou.species')}</dt>
                  <dd>{species}</dd>
                </div>
              )}
              {dangerLevel && (
                <div className="th-detail-meta-cell">
                  <dt>{t('touhou.danger')}</dt>
                  <dd>{dangerLevel}</dd>
                </div>
              )}
              {humanFriendship && (
                <div className="th-detail-meta-cell">
                  <dt>{t('touhou.friendliness')}</dt>
                  <dd>{humanFriendship}</dd>
                </div>
              )}
              {location && (
                <div className="th-detail-meta-cell">
                  <dt>{t('touhou.mainLocation')}</dt>
                  <dd>{location}</dd>
                </div>
              )}
              {archive.spellCardCount !== undefined && (
                <div className="th-detail-meta-cell">
                  <dt>{t('card.kind.spell')}</dt>
                  <dd className="font-display">{t('units.cards', { count: archive.spellCardCount })}</dd>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="th-detail-meta-cell th-wide-field">
                <dt>{t('touhou.spellDeclaration')}</dt>
                <dd>
                  {formatSpellHeading(card)}
                  {archive.isLastWord ? t('touhou.lastWordSuffix') : ''}
                </dd>
              </div>
              {occurredLong && (
                <div className="th-detail-meta-cell th-wide-field">
                  <dt>{t('touhou.observedAt')}</dt>
                  <dd>
                    <LongCardDate date={occurredLong} />
                  </dd>
                </div>
              )}
              {spellBonus && (
                <div className="th-detail-meta-cell">
                  <dt>{t('touhou.spellBonus')}</dt>
                  <dd className="font-display">{spellBonus}</dd>
                </div>
              )}
              {spellHistory && (
                <div className="th-detail-meta-cell">
                  <dt>{t('touhou.spellHistory')}</dt>
                  <dd className="font-display">{spellHistory}</dd>
                </div>
              )}
              {archive.chantCount !== undefined && archive.chantCount > 0 && (
                <div className="th-detail-meta-cell">
                  <dt>{t('touhou.chantCount')}</dt>
                  <dd className="font-display">{t('units.occurrences', { count: archive.chantCount })}</dd>
                </div>
              )}
            </>
          )}
        </dl>
      </section>

      {archive.records?.length ? <ArchiveRecords records={archive.records} /> : null}
      {archive.relatedSpellNames?.length ? (
        <ArchiveTerms title={t('touhou.relatedSpells')} terms={archive.relatedSpellNames} explore={explore} />
      ) : null}
      {archive.nickHistory?.length ? (
        <ArchiveTerms title={t('touhou.previousNicknames')} terms={archive.nickHistory} explore={explore} />
      ) : null}
      {card.tags.length > 0 && (
        <ArchiveTerms title={t('touhou.archiveTags')} terms={card.tags} tags explore={explore} />
      )}
    </>
  );
}
