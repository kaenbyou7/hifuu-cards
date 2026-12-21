import type { ApiResponses } from '@hifuu/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { catalogs, type MessageCatalog } from '../i18n/catalog.js';
import { locale } from '../i18n/index.js';
import {
  collectionQuery,
  eligibleQueryOptions,
  feedQuery,
  leaderboardQuery,
  marketQueryOptions,
  packQuery,
} from './queries.js';
import type { DownloadProgress, OnChunk } from './json-transport.js';
import type { PlayerSession } from './player-session.js';

// This delay only controls when the player is offered a shortcut.
const SHOW_SHORTCUT_MS = 1800;

interface Arrival {
  key: PlayerSession['keys']['root'];
  enterEarly?: () => void;
  percent?: number;
}

// Shape a short sample with the real fallback chain. Explicitly loading
// the bundled Chinese family would fetch it even on devices with local
// coverage. Card text and private records don't belong on this path.
async function prepareFonts({ packs }: ApiResponses['packs']) {
  const ctx = document.createElement('canvas').getContext('2d');
  if (ctx) {
    const messages: MessageCatalog = catalogs[locale];
    const text = Object.values(messages).map((value) =>
      typeof value === 'string' ? value : Object.values(value.forms).join(''),
    );
    for (const pack of packs) text.push(pack.name, pack.description);
    const family = getComputedStyle(document.documentElement).getPropertyValue('--md-ref-typeface-brand');
    ctx.font = `16px ${family}`;
    ctx.measureText([...new Set(text.join(''))].join(''));
  }
  await document.fonts.ready;
}

// Every account takes the same path, including an empty album. The public
// index can still be used after the player's first draw.
export function usePrepareSession(session: PlayerSession | null, revision: string | undefined) {
  const qc = useQueryClient();
  const [arrival, setArrival] = useState<Arrival>();
  const current = session && arrival?.key === session.keys.root ? arrival : undefined;
  const preparing = !!session && (!current || !!current.enterEarly);
  useEffect(() => {
    if (!session || !preparing) return;
    let pending = true;
    let waiting: Arrival | undefined;
    const parts: { index?: DownloadProgress; inventory?: DownloadProgress } = {};
    const key = session.keys.root;
    const reveal = () => {
      if (pending && session.isCurrent()) setArrival({ key });
      pending = false;
    };

    // The public index and private inventory arrive concurrently. Count
    // decoded bytes only when both lengths are known, once per percentage.
    function report() {
      if (!pending) return;
      const { index, inventory } = parts;
      const percent =
        index?.total && inventory?.total && (index.received < index.total || inventory.received < inventory.total)
          ? Math.floor((100 * (index.received + inventory.received)) / (index.total + inventory.total))
          : undefined;
      if (waiting && percent === waiting.percent) return;
      waiting = { key, enterEarly: reveal, percent };
      setArrival(waiting);
    }
    function track(part: keyof typeof parts): OnChunk {
      return (progress) => {
        parts[part] = progress;
        if (waiting) report();
      };
    }

    // Finish the same reads on fast and slow connections. Only a player
    // action releases the entrance early, without cancelling those queries.
    const timer = window.setTimeout(report, SHOW_SHORTCUT_MS);
    const packs = qc.fetchQuery(packQuery(session, revision));
    const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
    const reads = connection?.saveData
      ? [packs]
      : [
          packs.then((available) => (pending && session.isCurrent() ? prepareFonts(available) : undefined)),
          qc.prefetchQuery(collectionQuery(session, { index: track('index'), inventory: track('inventory') })),
          qc.prefetchQuery(eligibleQueryOptions(session)),
          qc.prefetchQuery(marketQueryOptions(session)),
          qc.prefetchQuery(leaderboardQuery(session, 'collection')),
          qc.prefetchQuery(feedQuery(session)),
        ];
    // Each view handles its own failed read. A font failure falls back to
    // the browser's next family and must not lock out the player.
    void Promise.allSettled(reads).then(reveal);
    return () => {
      pending = false;
      window.clearTimeout(timer);
    };
  }, [qc, session, preparing, revision]);
  return { preparing, enterEarly: current?.enterEarly, percent: current?.percent };
}
