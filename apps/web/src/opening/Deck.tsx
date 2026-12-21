import { useLayoutEffect, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useReducedMotion } from '../theme/motion.js';
import { getRarityTier, MAX_CARDS_PER_PACK, type PulledCardResult } from '@hifuu/shared';
import { ExpressiveButton } from '../components/m3/ExpressivePrimitives.js';
import { t } from '../i18n/index.js';
import { soundEngine } from '../lib/audio.js';
import { landingMotion, type Landing } from './use-opening.js';
import { CardStack, PhysicalPrint, StackEdges, type Touch } from '../prints/Print.js';
import { usePrintGesture } from '../prints/gesture.js';
import { pileLayout } from '../prints/spec.js';
import { TURN_DURATION_MS } from '../prints/motion.js';

export interface DeckProps {
  ending?: string;
  continueAfter?: boolean;
  landing?: Landing;
  cards: readonly PulledCardResult[];
  onInspect: (item: PulledCardResult) => void;
  onSummary: () => void;
}

export function Deck({ continueAfter, ending, landing, cards, onInspect, onSummary }: DeckProps) {
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [hidden, setHidden] = useState(true);
  const [landed, setLanded] = useState(!landing);
  const flying = !landed && hidden && !reduced;
  const interrupted = useRef(false);
  const [advancing, setAdvancing] = useState(0);
  const [readyThrough, setReadyThrough] = useState(0);
  const leaving = useRef(false);
  const liner = useRef<HTMLSpanElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const touch = useRef<Touch>(null);
  const current = cards[index];
  const last = index === cards.length - 1;

  // A browser can claim a vertical pan even when there is nowhere to
  // scroll. Decide before touch-down, keeping pinch zoom in both cases.
  useLayoutEffect(() => {
    const node = stack.current;
    const scroll = node?.closest('#app-scroll-region');
    const content = node?.closest('main');
    if (!node || !scroll || !content) return;
    const size = new ResizeObserver(() => {
      node.style.touchAction = scroll.scrollHeight > scroll.clientHeight ? '' : 'pinch-zoom';
    });
    size.observe(scroll);
    size.observe(content);
    return () => size.disconnect();
  }, []);

  // Carry the already printed insert. Composing the faces and uploading
  // textures here would stall the very first frames of the expansion.
  useLayoutEffect(() => {
    const node = stack.current;
    if (!node || !landing || landed) return;
    liner.current?.replaceChildren(landing.print);
    const from = landing.box;
    const to = node.getBoundingClientRect();
    if (reduced || interrupted.current || document.hidden || !from.width || !to.width) {
      setLanded(true);
      return;
    }
    const dx = from.x + from.width / 2 - to.x - to.width / 2;
    const dy = from.y + from.height / 2 - to.y - to.height / 2;
    const flight = node.animate(
      [{ transform: `translate(${dx}px,${dy}px) scale(${from.width / to.width})` }, { transform: 'none' }],
      {
        id: 'deck-landing',
        ...landingMotion,
      },
    );
    const finish = () => setLanded(true);
    flight.addEventListener('finish', finish);
    flight.addEventListener('cancel', finish);
    window.addEventListener('resize', finish);
    document.addEventListener('visibilitychange', finish);
    return () => {
      // An Activity may reconnect this same stack after a tab switch.
      // Its old origin no longer represents a sleeve on screen.
      interrupted.current = flight.currentTime !== null && Number(flight.currentTime) > 0;
      window.removeEventListener('resize', finish);
      document.removeEventListener('visibilitychange', finish);
      flight.removeEventListener('finish', finish);
      flight.removeEventListener('cancel', finish);
      flight.cancel();
    };
  }, [landing, landed, reduced]);

  // Leave one landing interval for an immediate tap. If the player
  // turns the top card, wait for that turn instead. Swiping always
  // mounts the next card immediately, even if this timer never runs.
  useEffect(() => {
    if (flying || last || readyThrough > index) return;
    const delay = reduced ? 0 : hidden ? landingMotion.duration : TURN_DURATION_MS;
    const timer = window.setTimeout(() => setReadyThrough(index + 1), delay);
    return () => window.clearTimeout(timer);
  }, [index, last, readyThrough, hidden, reduced, flying]);

  function reveal() {
    if (!current || !hidden) return;
    setHidden(false);
    soundEngine.playRarityChime(getRarityTier(current.card.rarity));
  }

  function next(direction = 1) {
    if (leaving.current) return;
    if (hidden) {
      reveal();
      return;
    }
    if (last) {
      onSummary();
      return;
    }
    leaving.current = true;
    stack.current?.removeAttribute('data-dragging');
    setAdvancing(direction);
    soundEngine.playSwish();
  }

  function reset() {
    stack.current?.removeAttribute('data-dragging');
    stack.current?.style.removeProperty('--drag');
    touch.current?.tilt(0, 0);
  }

  const gesture = usePrintGesture(touch, {
    disabled: advancing !== 0,
    onTap: () => {
      if (hidden) reveal();
      else if (current) onInspect(current);
    },
    onDrag: (distance) => {
      if (hidden) {
        if (flying) setLanded(true);
        touch.current?.tilt(distance, 0, 0.4);
        return;
      }
      if (stack.current) {
        stack.current.dataset.dragging = 'true';
        stack.current.style.setProperty('--drag', String(Math.min(1, Math.max(-1, distance))));
      }
      touch.current?.tilt(-distance * 0.66, 0, 0.85);
    },
    onRelease: (distance) => {
      if (Math.abs(distance) < 0.21) {
        reset();
        return;
      }
      next(Math.sign(distance));
    },
    onCancel: reset,
  });

  useLayoutEffect(() => {
    if (!advancing) return;
    const stop = window.setTimeout(
      () => {
        const root = stack.current;
        const keepFocus = root?.contains(document.activeElement);
        root?.style.removeProperty('--drag');
        setIndex((i) => i + 1);
        setAdvancing(0);
        leaving.current = false;
        const following = cards[index + 1];
        if (following) soundEngine.playRarityChime(getRarityTier(following.card.rarity));
        if (keepFocus)
          requestAnimationFrame(() =>
            root?.querySelector<HTMLButtonElement>('button[data-top=true]')?.focus({ preventScroll: true }),
          );
      },
      reduced ? 0 : 278,
    );
    return () => window.clearTimeout(stop);
  }, [advancing, cards, index, reduced]);

  function key(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (!event.repeat) next(event.key === 'ArrowLeft' ? -1 : 1);
    }
  }

  if (!current) return null;
  const remaining = Math.min(MAX_CARDS_PER_PACK, cards.length - index);
  const visible = Math.min(MAX_CARDS_PER_PACK, cards.length - index - (advancing ? 1 : 0));
  const layout = pileLayout(Math.min(MAX_CARDS_PER_PACK, cards.length), visible);
  return (
    <div className="draw-deck">
      <div className="deck-frame" data-landing={!!landing || undefined}>
        <div className="draw-stack" ref={stack} data-exit={advancing} data-flying={flying || undefined} style={layout}>
          {(remaining > 1 || (index === 0 && landing)) && (
            <span
              className="deck-under"
              data-last-pair={remaining === 2}
              data-single={remaining === 1 || undefined}
              aria-hidden="true"
            >
              {!landing ? (
                <CardStack count={remaining - 1} />
              ) : (
                <>
                  <StackEdges count={remaining - 1} />
                  <span className="still-print deck-liner" data-stock="card" ref={liner} />
                </>
              )}
            </span>
          )}
          {cards
            .slice(index, index + (advancing || readyThrough > index ? 2 : 1))
            .toReversed()
            .map((pull) => {
              const top = pull === current;
              return (
                <button
                  type="button"
                  key={pull.instanceCode}
                  aria-hidden={!top || undefined}
                  disabled={!top}
                  className="print-target dealt-card"
                  data-top={top}
                  aria-label={hidden ? t('draw.reveal') : t('draw.inspect', { name: pull.card.name })}
                  onKeyDown={key}
                  {...(top ? gesture : {})}
                >
                  <PhysicalPrint
                    subject={{ kind: 'card', card: pull.card, code: pull.instanceCode }}
                    ref={top ? touch : undefined}
                    back={!top || hidden}
                    active={top && !flying}
                  />
                </button>
              );
            })}
        </div>
      </div>
      <div className="desk-controls">
        <output className="draw-progress m3-body-medium">
          <span key={index} className="ui-arrive font-display m3-label-large-emphasized">
            {t('draw.position', { index: index + 1, total: cards.length })}
          </span>
          {!hidden && current.isNew && <span className="new-print m3-label-medium">{t('draw.new')}</span>}
          {!hidden && current.keywordMatched !== undefined && (
            <span className="wish-outcome m3-label-medium">
              {t(current.keywordMatched ? 'draw.matched' : 'draw.unmatched')}
            </span>
          )}
          <span className="draw-instruction">
            {hidden ? t('draw.revealHint') : last ? (ending ?? t('draw.last')) : t('draw.swipe')}
          </span>
          {!hidden && <span className="sr-only">{current.card.name}</span>}
        </output>
        <div className="desk-actions">
          {!hidden && (
            <ExpressiveButton
              className="ui-arrive"
              variant="tonal"
              size="medium"
              iconName="zoom_in"
              disabled={!!advancing}
              onClick={() => onInspect(current)}
            >
              {t('card.viewDetails')}
            </ExpressiveButton>
          )}
          <ExpressiveButton
            id="draw-next"
            size="medium"
            disabledInteractive={!!advancing}
            onClick={() => next()}
            iconName={hidden ? 'playing_cards' : last && !continueAfter ? 'grid_view' : undefined}
            trailingIconName={hidden || (last && !continueAfter) ? undefined : 'arrow_forward'}
          >
            {hidden ? t('draw.reveal') : last ? (continueAfter ? t('draw.continue') : t('draw.all')) : t('draw.next')}
          </ExpressiveButton>
        </div>
      </div>
    </div>
  );
}
