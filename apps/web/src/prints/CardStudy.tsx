import { type CollectionCardSummary, sanitizeDisplayText } from '@hifuu/shared';
import { type KeyboardEvent, useRef, useState } from 'react';
import { ExpressiveButton } from '../components/m3/ExpressivePrimitives.js';
import { t } from '../i18n/index.js';
import { soundEngine } from '../lib/audio.js';
import { usePrintGesture } from './gesture.js';
import { PhysicalPrint, StillPrint, type Touch } from './Print.js';
import { Loupe } from './Loupe.js';
import './study.css';

type Props = {
  card: CollectionCardSummary;
  code?: string;
  related?: readonly CollectionCardSummary[];
  magnifier?: { zoom: boolean; setZoom: (zoom: boolean) => void };
};

export function CardStudy({ card, code, related, magnifier }: Props) {
  const [back, setBack] = useState(false);
  const [lit, setLit] = useState(false);
  const [joined, setJoined] = useState(false);
  const [localZoom, setLocalZoom] = useState(false);
  // Keep the print host mounted while paging, reset only per-card controls.
  const [reading, setReading] = useState(card.id);
  if (reading !== card.id) {
    setReading(card.id);
    setBack(false);
    setLit(false);
    setJoined(false);
    setLocalZoom(false);
  }
  const zoom = magnifier?.zoom ?? localZoom;
  const setZoom = magnifier?.setZoom ?? setLocalZoom;
  const surface = useRef<Touch>(null);
  const original = useRef<HTMLButtonElement>(null);
  const combined = useRef<HTMLButtonElement>(null);
  const source = { kind: 'card' as const, card, code };
  const half = card.appearance.panorama;
  const companion =
    half &&
    related?.find((item) => {
      const pair = item.appearance.panorama;
      return item.id !== card.id && pair?.id === half.id && pair.half !== half.half;
    });
  const spread = !!companion && joined;
  const flipLabel = back ? t('print.front') : t('print.back');
  function flip() {
    soundEngine.playSwish();
    setBack((value) => !value);
  }
  function turn(event: KeyboardEvent<HTMLButtonElement>) {
    const x = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const y = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
    if (x || y) {
      event.preventDefault();
      surface.current?.tilt(x, y, 0.4);
    }
  }
  const gesture = usePrintGesture(surface, { onTap: flip });
  const pairNames = companion
    ? t('print.pair', {
        left: sanitizeDisplayText(half.half === 'left' ? card.name : companion.name),
        right: sanitizeDisplayText(half.half === 'right' ? card.name : companion.name),
      })
    : null;

  return (
    <div className="card-study">
      <div className="study-stage">
        <button
          type="button"
          ref={original}
          className="print-target study-print"
          data-lit={lit}
          inert={spread}
          aria-label={flipLabel}
          {...gesture}
          onKeyDown={turn}
          onKeyUp={() => surface.current?.tilt(0, 0)}
          onBlur={() => surface.current?.tilt(0, 0)}
        >
          <PhysicalPrint ref={surface} subject={source} back={back} lit={lit} active={!zoom && !spread} />
        </button>
        {spread && (
          <button
            type="button"
            ref={combined}
            className="print-target combined-print"
            onClick={() => setJoined(false)}
            aria-label={t('print.apart')}
          >
            <StillPrint panorama eager />
          </button>
        )}
      </div>
      <div className="study-actions">
        {!spread && (
          <>
            <ExpressiveButton variant="tonal" iconName="flip" onClick={flip}>
              {flipLabel}
            </ExpressiveButton>
            <ExpressiveButton variant={lit ? 'filled' : 'tonal'} iconName="light_mode" onClick={() => setLit(!lit)}>
              {lit ? t('print.normal') : t('print.light')}
            </ExpressiveButton>
          </>
        )}
        <ExpressiveButton variant="tonal" iconName="zoom_in" onClick={() => setZoom(true)}>
          {t('print.zoom')}
        </ExpressiveButton>
        {companion && (
          <ExpressiveButton
            variant="filled"
            iconName="join_inner"
            onClick={() => {
              soundEngine.playSwish();
              setJoined(!joined);
            }}
          >
            {spread ? t('print.apart') : t('print.alignment')}
          </ExpressiveButton>
        )}
      </div>
      {magnifier && half && !companion && <p className="m3-body-small">{t('print.missingHalf')}</p>}
      {spread && (
        <p className="ui-arrive m3-body-medium">
          {t('print.panorama', { title: t('print.crossing') })}
          <span className="block m3-body-small">{pairNames}</span>
        </p>
      )}
      {!spread && (
        <>
          <p className="study-hint m3-body-small" aria-hidden={!back || !code}>
            <span>{t('print.imprint')}</span>
          </p>
          <p className="study-hint m3-body-small" aria-hidden={!lit}>
            <span>{t('print.lightHint')}</span>
          </p>
        </>
      )}
      {zoom && (
        <Loupe
          original={spread ? combined : original}
          subject={source}
          back={back}
          panorama={spread}
          close={() => setZoom(false)}
        />
      )}
    </div>
  );
}
