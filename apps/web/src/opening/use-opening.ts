import { onlineManager } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { prefersReducedMotion } from '../theme/motion.js';
import type { Composition, PackDefinitionDTO, UserSummaryDTO } from '@hifuu/shared';
import { isPackAvailable } from '../i18n/presentation.js';
import { type DrawReport, usePackDraw } from '../lib/draw-receipt.js';
import { usePageFeedback, usePlayerSession } from '../lib/player-session.js';
import { paperFor } from '../prints/spec.js';
import { prepareDeal } from '../prints/raster.js';
import { soundEngine } from '../lib/audio.js';

const pause = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export type Landing = { print: HTMLCanvasElement; box: DOMRect };
export const landingMotion = { duration: 365, easing: 'cubic-bezier(.18,.71,.24,1)' };
export type ResultPage = 'deck' | 'reply' | number;
type Presentation = { result: DrawReport; page: ResultPage; landing?: Landing };
type Transition = { pack: PackDefinitionDTO; phase: 'pulling' | 'open'; user: UserSummaryDTO; canReplay: boolean };

// A transition owns only the presentation. The request is sent once at release.
// No animation callback, effect, remount, or route change may submit a draw.
export function useOpening(user: UserSummaryDTO, meUpdatedAt: number) {
  const draw = usePackDraw(meUpdatedAt);
  const player = usePlayerSession();
  const { isVisible } = usePageFeedback();
  const [view, setView] = useState<Presentation | null>(null);
  const [transition, setTransition] = useState<Transition | null>(null);
  const presenting = useRef(false);
  const insert = useRef<HTMLSpanElement>(null);

  async function open(pack: PackDefinitionDTO, count: number, keyword?: string, composition?: Composition) {
    const quantity = user.packs[pack.id] ?? 0;
    if (
      presenting.current ||
      draw.working ||
      draw.receipt ||
      draw.awaitingStock ||
      quantity < count ||
      count < 1 ||
      !isPackAvailable(pack)
    )
      return;
    presenting.current = true;
    let landing: Landing | undefined;
    const started = performance.now();
    let finishPreparation: (() => void) | undefined;
    // The player query can refresh in the middle of a tear. Keep the visible
    // inventory and controls fixed until the sleeve has left the desk.
    const desk = { pack, user, canReplay: draw.canReplay };
    setTransition({ ...desk, phase: 'pulling' });
    try {
      const submission = draw.open({ packId: pack.id, count, keyword, composition });
      if (isVisible() && onlineManager.isOnline())
        soundEngine.playUnseal(paperFor({ kind: 'pack', pack }).wrap === 'paper');
      const result = await submission;
      if (!result || !player.isCurrent()) {
        // Pending requests are resolved on the inventory page.
        if (player.isCurrent()) setView(null);
        return;
      }
      if (!prefersReducedMotion() && isVisible()) {
        const delay = 270 - (performance.now() - started);
        if (delay > 0) await pause(delay);
        if (!prefersReducedMotion() && isVisible()) {
          setTransition({ ...desk, phase: 'open' });
          // Start work on the plates once the initial event and stock refresh have settled.
          finishPreparation = prepareDeal(
            result.cards.slice(0, count > 1 ? 4 : 1).map(({ card }) => ({ kind: 'card', card })),
            count > 1,
          );
          soundEngine.playSwish();
          await pause(425);
          const print = insert.current?.querySelector('canvas');
          if (count === 1 && isVisible() && print) landing = { print, box: print.getBoundingClientRect() };
        }
      }
      if (player.isCurrent()) setView({ result, page: count > 1 ? 0 : 'deck', landing });
    } finally {
      finishPreparation?.();
      presenting.current = false;
      if (player.isCurrent()) setTransition(null);
    }
  }

  return {
    view,
    transition,
    progress: draw.progress,
    open,
    insert,
    receipt: draw.receipt,
    disabled: Boolean(transition || draw.working || draw.receipt || draw.awaitingStock),
    checkingStock: draw.awaitingStock,
    // Only the initial trip out of a single sleeve owns its printed insert.
    showPage: (page: ResultPage) => setView((previous) => previous && { result: previous.result, page }),
    dismiss: () => setView(null),
    replay:
      (transition?.canReplay ?? draw.canReplay)
        ? async () => {
            if (presenting.current) return;
            const result = await draw.replay();
            if (result && player.isCurrent()) setView({ result, page: 0 });
          }
        : undefined,
  };
}
