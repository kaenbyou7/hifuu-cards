import { M3eFocusRing, M3eRipple, M3eStateLayer } from '@m3e/react/core';
import { M3eHeading } from '@m3e/react/heading';
import type { PackDefinitionDTO, PackGrant, UserSummaryDTO } from '@hifuu/shared';
import { memo, useId, useLayoutEffect, useRef, type Ref } from 'react';
import { formats, t } from '../i18n/index.js';
import { M3Icon } from '../components/m3/ExpressivePrimitives.js';
import { StillPrint } from '../prints/Print.js';
import { usePackArrival } from '../prints/pack-arrival.js';

function BaseQuantity({ quantity, cap, deadline }: { quantity: number; cap: number; deadline: number | null }) {
  const countdown = useRef<HTMLSpanElement>(null);
  // Activity restores the old DOM. Update the clock before its first visible
  // frame, without rendering the inventory on every tick.
  useLayoutEffect(() => {
    const label = countdown.current;
    if (!label || deadline === null) return;
    const update = () => {
      const remaining = deadline - Date.now();
      label.textContent = t('pack.regenTime', { count: quantity, time: formats.countdown(remaining / 1000) });
      return remaining;
    };
    if (update() <= 0) return;
    const tick = window.setInterval(() => {
      if (update() <= 0) window.clearInterval(tick);
    }, 1000);
    return () => window.clearInterval(tick);
  }, [deadline, quantity]);
  if (quantity > cap) return t('pack.regenPaused', { count: quantity, cap });
  if (quantity === cap) return t('pack.regenCapped', { count: quantity });
  if (deadline === null) return t('pack.remaining', { count: quantity });
  return <span ref={countdown} />;
}

export const PackInventory = memo(function PackInventory({
  user,
  trayPacks,
  rewards,
  selectedId,
  suggestedId,
  suggestedRef,
  deadline,
  locked,
  disabled,
  pending,
  choose,
}: {
  user: UserSummaryDTO;
  trayPacks: readonly PackDefinitionDTO[];
  rewards?: readonly PackGrant[];
  selectedId?: string;
  suggestedId?: string;
  suggestedRef: Ref<HTMLButtonElement>;
  deadline: number | null;
  locked: boolean;
  disabled: boolean;
  pending: boolean;
  choose: (id: string) => void;
}) {
  const trayId = useId();
  const tray = useRef<HTMLDivElement>(null);
  const previous = useRef<typeof rewards | null>(null);
  const arrive = usePackArrival();
  // Only acknowledge a fresh claim made on this page. Returning from
  // another tab, an automatic refill or opening results stays quiet.
  useLayoutEffect(
    () => () => {
      previous.current = null;
    },
    [],
  );
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = rewards;
    if (!rewards || before === null || before === rewards || locked) return;
    arrive(
      tray.current,
      rewards.map(({ pack }) => pack.id),
    );
  }, [rewards, locked, arrive]);
  const ownedPackCount = trayPacks.filter((p) => (user.packs[p.id] ?? 0) > 0).length;
  return (
    <aside
      inert={locked}
      className="home-tray m3e-surface-panel min-w-0 p-4"
      style={{ backgroundColor: 'var(--md-sys-color-surface-container-low)' }}
      aria-label={t('pack.mine')}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <M3eHeading variant="title" size="medium" emphasized level={2}>
          {t('pack.mine')}
        </M3eHeading>
        {!pending && (
          <span className="font-display m3-label-medium max-w-full text-[var(--md-sys-color-on-surface-variant)]">
            {t('pack.kindsAvailable', { count: ownedPackCount })}
          </span>
        )}
      </div>
      <div ref={tray} className="home-tray-list">
        {trayPacks.map((p) => {
          const selected = p.id === selectedId;
          const buttonId = `${trayId}-${p.id}`;
          const escapedId = CSS.escape(buttonId);
          return (
            <button
              key={p.id}
              id={buttonId}
              type="button"
              aria-pressed={selected}
              ref={p.id === suggestedId ? suggestedRef : undefined}
              disabled={disabled}
              onClick={() => choose(p.id)}
              onFocus={({ currentTarget }) => {
                if (currentTarget.matches(':focus-visible'))
                  currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
              }}
              onKeyUp={(e) => {
                // M3E PressedController prevents Space keydown scroll, so activate on keyup.
                if (e.key === ' ' && !disabled) {
                  e.preventDefault();
                  choose(p.id);
                }
              }}
              className="app-pack-choice relative flex min-w-0 cursor-pointer items-center gap-2.5 p-2.5 text-left outline-none disabled:cursor-default"
            >
              <M3eFocusRing inward htmlFor={escapedId} disabled={disabled} />
              <M3eStateLayer htmlFor={escapedId} disabled={disabled} />
              <M3eRipple htmlFor={escapedId} disabled={disabled} />
              <span className="pack-mini" data-pack-sample={p.id}>
                <StillPrint miniature subject={{ kind: 'pack', pack: p }} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="m3-title-small truncate">{p.name}</div>
                {p.filter.anomaly && <p className="m3-body-small">{p.description}</p>}
                <div
                  className="font-display m3-body-small mt-0.5 tabular-nums [overflow-wrap:anywhere]"
                  style={{
                    color: selected ? 'inherit' : 'var(--md-sys-color-on-surface-variant)',
                  }}
                >
                  {p.isFreeBase ? (
                    <BaseQuantity quantity={user.packs[p.id] ?? 0} cap={user.basePackCap} deadline={deadline} />
                  ) : (
                    t('pack.remaining', { count: user.packs[p.id] ?? 0 })
                  )}
                </div>
              </div>
              <span className="home-tray-check shrink-0" aria-hidden="true">
                <M3Icon name="check_circle" />
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
});
