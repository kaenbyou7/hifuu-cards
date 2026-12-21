import { useRef, type RefObject } from 'react';
import { t } from '../i18n/index.js';
import { formatPackQuantities } from '../i18n/presentation.js';
import { api, ApiError, type MarketInput, type MarketStateDTO } from '../lib/api.js';
import { soundEngine } from '../lib/audio.js';
import { useMutationLock, usePageFeedback, usePlayerMutation, usePlayerSession } from '../lib/player-session.js';
import { usePackArrival } from '../prints/pack-arrival.js';

type Order =
  | { kind: 'exchange'; packIds: string[] }
  | { kind: 'restock'; expectedCostShards: number }
  | { kind: 'craft'; packId: string; expectedCostShards: number };

// A local response can finish between the two taps of one double click.
// Touch clicks don't share a click count in every browser.
const REPEAT_TAP_MS = 300;

// All three actions touch the same stock. Keep one lock through the inventory
// refresh, including when the player visits another tab during a request.
export function useMarketOrders(
  data: MarketStateDTO | undefined,
  craftGrid: RefObject<HTMLDivElement | null>,
  salvaging: boolean,
) {
  const player = usePlayerSession();
  const { isVisible, notify, report } = usePageFeedback();
  const run = useMutationLock();
  const lastPurchase = useRef<{ packId: string | null; at: number } | null>(null);
  const arrive = usePackArrival();
  const shelf = useRef<HTMLDivElement>(null);
  const supply = useRef<HTMLDivElement>(null);
  const mutation = usePlayerMutation({
    mutationFn: async ({ action, snapshot }: { action: Order; snapshot: MarketInput }) => {
      switch (action.kind) {
        case 'exchange':
          return api.exchangePacks(player, { ...snapshot, packIds: action.packIds });
        case 'restock':
          return api.restock(player, { ...snapshot, expectedCostShards: action.expectedCostShards });
        case 'craft':
          return api.craftPack(player, {
            ...snapshot,
            packId: action.packId,
            expectedCostShards: action.expectedCostShards,
          });
      }
    },
    onSuccess: (result) => {
      if (isVisible()) {
        soundEngine.playChestPop();
        if ('received' in result)
          arrive(
            shelf.current,
            result.received.map(({ pack }) => pack.id),
          );
        else arrive('baseSpent' in result ? craftGrid.current : supply.current, [result.pack.id]);
      }
      const extra = 'enclosure' in result && result.enclosure ? t('draw.enclosure') : '';
      if (extra) player.results.add(extra);
      if ('received' in result) {
        report(
          t('market.exchangeSummary', { count: result.baseSpent }) + (extra ? ` · ${extra}` : ''),
          t('market.exchanged', { count: result.baseSpent, packs: formatPackQuantities(result.received) }),
        );
      } else if ('baseSpent' in result) {
        report(
          t('market.craftSummary', { cost: result.costShards }) + (extra ? ` · ${extra}` : ''),
          t('market.crafted', { cost: result.costShards, pack: result.pack.name }),
        );
      } else {
        report(t('market.restocked', { cost: result.costShards, pack: result.pack.name }));
      }
      return player.refresh('marketOrder');
    },
    onError: (error, { action }) => {
      const fallback = action.kind === 'craft' ? t('market.craftFailed') : t('market.orderFailed');
      notify(error instanceof ApiError ? error.message : fallback);
      if (error instanceof ApiError && error.status === 0) return;
      return player.refresh('marketOrder');
    },
  });
  const busy = mutation.isPending || salvaging;
  function submit(action: Order, event: Event) {
    if (busy || !data?.base) return false;
    const tap =
      action.kind !== 'exchange' && event instanceof MouseEvent && event.detail > 0
        ? { packId: action.kind === 'craft' ? action.packId : null, at: event.timeStamp }
        : null;
    const previous = lastPurchase.current;
    if (tap && previous?.packId === tap.packId && tap.at - previous.at < REPEAT_TAP_MS) return false;
    const snapshot = { basePackId: data.base.pack.id, slotId: data.slotId };
    void run(async () => {
      await mutation.mutateAsync({ action, snapshot });
      lastPurchase.current = tap;
    });
    return true;
  }

  return { submit, busy, pending: mutation.isPending ? mutation.variables.action : null, shelf, supply };
}
