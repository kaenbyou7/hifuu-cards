import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { useMutation, useQueryClient, type UseMutationOptions } from '@tanstack/react-query';
import { isInventoryChange, meKey, playerKeys, refreshAfter, type PlayerChange } from './queries.js';
import { createResultHistory } from './tab-state.js';
import { clearImageRetries } from './image-retry.js';
import { clearSnackbars, showSnackbar } from './snackbar.js';

export interface PlayerSession {
  uin: string;
  results: ReturnType<typeof createResultHistory>;
  keys: ReturnType<typeof playerKeys>;
  refresh: (change: PlayerChange) => Promise<void>;
  isCurrent: () => boolean;
  recheck: (message: string) => void;
}

export const PlayerSessionContext = createContext<PlayerSession | null>(null);

export function usePlayerSession() {
  const session = useContext(PlayerSessionContext);
  if (!session) throw new Error('Missing player session');
  return session;
}

// A new identity also invalidates work from an earlier visit to the same account.
// Keep this above Activity so hiding a panel does not end the session.
export function useActiveSession(playerId: string | undefined) {
  const qc = useQueryClient();
  const active = useRef<PlayerSession | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  useLayoutEffect(() => {
    // Cookies are shared across tabs. Send only the category of change. Every
    // reader must still revalidate its own session and fetch its own response.
    const updates = new BroadcastChannel('hifuu-session');
    channel.current = updates;
    updates.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
      if (data === 'account') {
        void qc.invalidateQueries({ queryKey: meKey });
      } else if (active.current && isInventoryChange(data)) {
        void refreshAfter(qc, active.current.keys, data);
      }
    });
    return () => {
      channel.current = null;
      updates.close();
    };
  }, [qc]);
  const previous = useRef(playerId);
  const session = useMemo(() => {
    if (!playerId) return null;
    const keys = playerKeys(playerId);
    const scope: PlayerSession = {
      keys,
      results: createResultHistory(playerId),
      refresh: async (change) => {
        if (!scope.isCurrent()) return;
        if (isInventoryChange(change)) channel.current?.postMessage(change);
        await refreshAfter(qc, keys, change);
      },
      uin: playerId,
      isCurrent: () => active.current === scope,
      recheck: (message) => {
        if (!scope.isCurrent()) return;
        active.current = null;
        clearSnackbars();
        showSnackbar(message);
        void qc.resetQueries({ queryKey: meKey });
      },
    };
    return scope;
  }, [playerId, qc]);

  useLayoutEffect(() => {
    active.current = session;
    const last = previous.current;
    if (last && last !== playerId) {
      clearImageRetries();
      qc.removeQueries({ queryKey: playerKeys(last).root });
    }
    previous.current = playerId;
    return () => {
      if (active.current) clearSnackbars();
      active.current = null;
    };
  }, [session, playerId, qc]);
  return { session, accountChanged: () => channel.current?.postMessage('account') };
}

// Activity unsubscribes mutation observers while hidden. Keep the lock until
// the actual request settles, even if the page is hidden and restored meanwhile.
export function useMutationLock() {
  const locked = useRef(false);
  return async (submit: () => Promise<unknown>, { propagate = false } = {}) => {
    if (locked.current) return;
    locked.current = true;
    try {
      await submit();
    } catch (error) {
      // Most callers report through onError. A receipt retry has its own inline feedback.
      if (propagate) throw error;
    } finally {
      locked.current = false;
    }
  };
}

export function usePageFeedback() {
  const session = usePlayerSession();
  const visible = useRef(false);
  useLayoutEffect(() => {
    visible.current = true;
    return () => {
      visible.current = false;
    };
  }, []);
  const isVisible = useCallback(() => session.isCurrent() && visible.current && !document.hidden, [session]);
  function notify(...args: Parameters<typeof showSnackbar>) {
    if (isVisible()) showSnackbar(...args);
  }
  function report(summary: string, detail = summary) {
    if (!session.isCurrent()) return;
    session.results.add(detail);
    notify(summary);
  }
  return { isVisible, notify, report };
}

export function usePlayerMutation<T, V = void>(options: UseMutationOptions<T, Error, V>) {
  const session = usePlayerSession();
  return useMutation<T, Error, V>({
    ...options,
    onSuccess: (...args) => (session.isCurrent() ? options.onSuccess?.(...args) : undefined),
    onError: (...args) => (session.isCurrent() ? options.onError?.(...args) : undefined),
    onSettled: (...args) => (session.isCurrent() ? options.onSettled?.(...args) : undefined),
  });
}
