import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { cancelDismiss, dismissDialog } from './dialog.js';

interface Reading {
  id: string;
  origin?: string;
  zoom?: boolean;
}

function readEntry(user: string, draw?: string): Reading | null {
  const state = window.history.state;
  const entry = state?.hifuuReader;
  const tab = draw ? 'home' : 'collection';
  return state?.hifuuTab === tab && entry?.user === user && entry.draw === draw && typeof entry.id === 'string'
    ? entry
    : null;
}

// The archive and magnifier each occupy one history entry. Turning pages
// replaces the archive entry, so Back never requires retracing every card.
// Draws identify a particular receipt and an individual print. History
// contains no card content and restoring an entry can never submit a draw.
export function useCardReader(user: string, draw?: string) {
  const [reading, setReading] = useState<Reading | null>(() => readEntry(user, draw));

  const dialog = useRef<HTMLDialogElement>(null);
  // WebKit can coalesce two synchronous back() calls. Remember where the
  // player wants to land while the magnifier's traversal is in flight.
  const leavingZoom = useRef<'reader' | 'closed' | null>(null);
  useLayoutEffect(() => {
    const restore = () => {
      const next = readEntry(user, draw);
      const destination = leavingZoom.current;
      leavingZoom.current = null;
      if (destination && next && !next.zoom) {
        if (destination === 'closed') window.history.back();
        else setReading(next);
        return;
      }
      const archive = dialog.current;
      const loupe = archive?.querySelector<HTMLDialogElement>('dialog:modal') ?? null;
      cancelDismiss(next && archive);
      cancelDismiss(next?.zoom ? loupe : null);
      // History already moved. Animate only the layer it left and consult
      // the latest entry on completion, without issuing another Back.
      const commit = () => setReading(readEntry(user, draw));
      if (!next && archive?.open) {
        if (!archive.dataset.closing) dismissDialog(archive, commit);
      } else if (!next?.zoom && loupe) {
        if (!loupe.dataset.closing) dismissDialog(loupe, commit);
      } else commit();
    };
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [user, draw]);

  const visit = useCallback(
    (entry: Reading) => {
      const current = readEntry(user, draw);
      const state = {
        ...window.history.state,
        hifuuTab: draw ? 'home' : 'collection',
        hifuuReader: { ...entry, user, draw },
      };
      if (!current || entry.zoom) window.history.pushState(state, '');
      else window.history.replaceState(state, '');
      setReading(entry);
    },
    [user, draw],
  );

  const open = useCallback((id: string) => visit({ id }), [visit]);

  function dismiss() {
    setReading(null);
    if (leavingZoom.current) leavingZoom.current = 'closed';
    else if (readEntry(user, draw)) window.history.back();
  }

  function setZoom(zoom: boolean) {
    if (!reading || Boolean(reading.zoom) === zoom) return;
    if (zoom) visit({ ...reading, zoom: true });
    else {
      const entry = readEntry(user, draw);
      if (entry?.zoom) {
        leavingZoom.current = 'reader';
        window.history.back();
      } else {
        // Back may already have advanced while Escape was animating.
        setReading(entry);
      }
    }
  }

  function follow(id: string) {
    const origin = reading?.origin ?? reading?.id;
    visit({ id, origin: id === origin ? undefined : origin });
  }

  return { reading, dialog, open, dismiss, setZoom, follow };
}
