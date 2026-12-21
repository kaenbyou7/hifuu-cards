import { MARKET_BANK_DAYS, BASE_REGEN_CAP, BASE_REGEN_INTERVAL_SEC, type MarketStateDTO } from '@hifuu/shared';
import { M3eHeading } from '@m3e/react/heading';
import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { ExpressiveButton } from '../components/m3/ExpressivePrimitives.js';
import { formats, t } from '../i18n/index.js';
import type { MarketInput } from '../lib/api.js';
import { StillPrint } from '../prints/Print.js';
import { useContentChange } from '../theme/motion.js';
import { formatPackSpec, MarketPackCard } from './MarketPackCard.js';
import type { useMarketOrders } from './use-market-orders.js';

type Props = { data: MarketStateDTO; orders: ReturnType<typeof useMarketOrders> };

export function DailyShelf({ data, orders }: Props) {
  const { base, items, weekly, remainingPicks, slotId } = data;
  const heading = useRef<ComponentRef<typeof M3eHeading>>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const [draft, setDraft] = useState<(MarketInput & { packIds: string[] }) | null>(null);
  const selection = draft?.packIds ?? [];
  useContentChange(orders.shelf, slotId);

  // Never silently trim a two-pack order into a one-pack purchase on refresh.
  const limit = Math.min(base?.quantity ?? 0, remainingPicks);
  if (
    draft &&
    (draft.slotId !== slotId ||
      draft.basePackId !== base?.pack.id ||
      selection.length > limit ||
      selection.some((id) => !items.some(({ pack, claimed }) => pack.id === id && !claimed)))
  ) {
    setDraft(null);
  }
  useLayoutEffect(
    () => () => {
      trigger.current = null;
    },
    [],
  );
  useLayoutEffect(() => {
    const last = trigger.current;
    if (!last || orders.busy) return;
    trigger.current = null;
    if (document.hidden || (document.activeElement !== last && document.activeElement !== document.body)) return;
    if (!selection.length) {
      const next = orders.shelf.current?.querySelector<HTMLElement>('[role="button"]:not([aria-disabled="true"])');
      (next ?? heading.current)?.focus({ preventScroll: true });
    }
  }, [selection.length, orders.busy, orders.shelf]);

  function toggle(id: string) {
    if (!base) return;
    setDraft((current) => {
      const ids = new Set(current?.packIds);
      if (ids.has(id)) ids.delete(id);
      else if (ids.size < limit) ids.add(id);
      const packIds = items.filter(({ pack }) => ids.has(pack.id)).map(({ pack }) => pack.id);
      return packIds.length ? { slotId, basePackId: base.pack.id, packIds } : null;
    });
  }
  const canExchange = selection.length > 0;
  const canRestock = weekly.remaining > 0 && data.shards >= weekly.costShards;
  const status =
    remainingPicks === 0
      ? t('market.limitReached')
      : !limit
        ? t('market.needBase')
        : selection.length
          ? t('market.exchangePreview', {
              packs: formats.list(items.filter(({ pack }) => selection.includes(pack.id)).map(({ pack }) => pack.name)),
              count: selection.length,
            })
          : t('market.choose', { count: limit });

  return (
    <>
      <section className="market-daily space-y-3 @sm/content:space-y-4" aria-labelledby="daily-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <M3eHeading ref={heading} id="daily-title" tabIndex={-1} variant="title" size="large" emphasized level={2}>
            {t('market.dailyShelf')}
          </M3eHeading>
          {base && (
            <div key={base.quantity} className="market-balance ui-arrive m3-label-large">
              {t('market.balance', { count: base.quantity })}
            </div>
          )}
        </div>
        {!base ? (
          <p className="m3-body-medium">{t('market.unavailable')}</p>
        ) : items.length === 0 ? (
          <p className="m3-body-medium">{t('market.empty')}</p>
        ) : (
          <>
            <p className="m3-body-medium market-supporting">
              {t('market.shelfStatus', {
                time: formats.dailyResetTime(),
                limit: data.slotPickLimit,
                days: MARKET_BANK_DAYS,
              })}
              {!!data.reservePicks && (
                <strong className="block">{t('market.reserve', { count: data.reservePicks })}</strong>
              )}
            </p>
            <div ref={orders.shelf} className="market-grid market-showcase">
              {items.map(({ pack, claimed }) => {
                const selected = selection.includes(pack.id);
                const full = !selected && selection.length >= limit;
                const locked = !limit || full;
                return (
                  <MarketPackCard
                    key={pack.id}
                    pack={pack}
                    spec={formatPackSpec(pack)}
                    claimed={claimed}
                    selected={selected}
                    busy={orders.pending?.kind === 'exchange' && orders.pending.packIds.includes(pack.id)}
                    disabled={orders.busy || locked}
                    onSelect={claimed || !limit ? undefined : toggle}
                    icon={claimed ? 'check_circle' : selected ? 'check' : locked ? 'lock' : 'add'}
                    action={
                      claimed
                        ? t('market.picked')
                        : selected
                          ? t('market.selected')
                          : !remainingPicks
                            ? t('market.limitReached')
                            : !limit
                              ? t('market.needBase')
                              : full
                                ? t('market.selectionFull')
                                : t('market.select')
                    }
                  />
                );
              })}
            </div>
            <div
              data-available={limit > 0 || undefined}
              className="market-checkout flex flex-wrap items-center justify-between gap-3"
            >
              <output className="m3-body-medium min-w-0">
                <span key={status} className="ui-arrive block">
                  {canExchange ? (
                    <>
                      <span className="market-full-preview">{status}</span>
                      <span className="market-short-preview">
                        {t('market.exchangeCost', { count: selection.length })}
                      </span>
                    </>
                  ) : (
                    status
                  )}
                </span>
              </output>
              <ExpressiveButton
                id="market-exchange"
                disabled={!canExchange}
                disabledInteractive={orders.busy}
                onClick={(event) => {
                  if (!canExchange || orders.busy) return;
                  const target = event.currentTarget;
                  trigger.current = target instanceof HTMLElement && target === document.activeElement ? target : null;
                  orders.submit({ kind: 'exchange', packIds: selection }, event);
                }}
              >
                <span className="market-control-label">{t('market.confirm')}</span>
              </ExpressiveButton>
            </div>
          </>
        )}
      </section>

      {base && (
        <div className="market-restock" ref={orders.supply}>
          <span className="market-sample" data-pack-sample={base.pack.id}>
            <StillPrint subject={{ kind: 'pack', pack: base.pack }} />
          </span>
          <div className="min-w-0 space-y-1">
            <M3eHeading variant="title" size="medium" emphasized level={2}>
              {t('market.restockTitle', { pack: base.pack.name })}
            </M3eHeading>
            <p className="m3-body-medium market-supporting">
              {t('market.regen', { minutes: BASE_REGEN_INTERVAL_SEC / 60, cap: BASE_REGEN_CAP })}
            </p>
            <p className="m3-body-small market-supporting">
              {t('market.weekly', { remaining: weekly.remaining, limit: weekly.limit, time: formats.dailyResetTime() })}
            </p>
          </div>
          <div className="market-restock-action">
            <ExpressiveButton
              id="market-restock"
              variant="tonal"
              disabled={!canRestock}
              disabledInteractive={orders.busy}
              onClick={(event) => {
                if (canRestock) orders.submit({ kind: 'restock', expectedCostShards: weekly.costShards }, event);
              }}
            >
              <span className="market-control-label">{t('market.restockAction', { cost: weekly.costShards })}</span>
            </ExpressiveButton>
            <span className="m3-label-medium market-supporting">
              {weekly.remaining ? t('market.shards', { count: data.shards }) : t('market.weeklyLimit')}
            </span>
          </div>
        </div>
      )}
    </>
  );
}
