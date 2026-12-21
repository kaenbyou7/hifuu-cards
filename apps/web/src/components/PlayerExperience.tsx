import type { UserSummaryDTO } from '@hifuu/shared';
import { M3eLinearProgressIndicator } from '@m3e/react/progress-indicator';
import { useLayoutEffect, useRef, type ComponentRef } from 'react';
import { t } from '../i18n/index.js';
import { effectsProgress, useReducedMotion } from '../theme/motion.js';

export function PlayerExperience({ user }: { user: Pick<UserSummaryDTO, 'xpCells' | 'xpMaxCells' | 'level'> }) {
  const { level, xpCells, xpMaxCells } = user;
  const target = Math.min(100, Math.max(0, (xpCells / xpMaxCells) * 100));
  const bar = useRef<ComponentRef<typeof M3eLinearProgressIndicator>>(null);
  const shownLevel = useRef<number | null>(null);
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const indicator = bar.current;
    if (!indicator) return;
    const from = indicator.value;
    const wrap = shownLevel.current !== null && level > shownLevel.current;
    if (reduced || shownLevel.current === null || (!wrap && from === target)) {
      shownLevel.current = level;
      indicator.value = target;
      return;
    }

    // M3e reflects determinate values immediately. Fill the previous level
    // before revealing the new one, even when the two percentages match.
    const start = performance.now();
    const fill = 260;
    let resetAt = wrap ? undefined : 0;
    const duration = 360;
    let frame = 0;
    const tick = (now: number) => {
      const elapsed = Math.max(0, now - start);
      if (resetAt === undefined) {
        // Start the hold on the frame that actually shows a full bar.
        // A slow frame can skip over the entire scheduled hold.
        if (elapsed >= fill) {
          indicator.value = 100;
          resetAt = elapsed + 70;
        } else {
          indicator.value = from + (100 - from) * effectsProgress(elapsed / fill, fill);
        }
      } else if (elapsed >= resetAt) {
        shownLevel.current = level;
        const initial = wrap ? 0 : from;
        if (elapsed >= resetAt + duration || initial === target) {
          indicator.value = target;
          return;
        }
        indicator.value = initial + (target - initial) * effectsProgress((elapsed - resetAt) / duration, duration);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [level, target, reduced]);

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1 basis-16">
        <M3eLinearProgressIndicator
          className="experience-progress"
          ref={bar}
          variant="wavy"
          max={100}
          aria-label={t('player.experienceProgress')}
        />
      </div>
      <span className="font-display m3-label-medium max-w-full text-[var(--md-sys-color-on-surface-variant)]">
        {t('player.experience', { xp: xpCells, maximum: xpMaxCells })}
      </span>
    </div>
  );
}
