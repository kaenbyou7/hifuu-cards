import { locale, t } from '../i18n/index.js';
import { showSnackbar } from './snackbar.js';

let warnedAboutStorage = false;

export function saveTabState(key: string, value: unknown, warnOnFailure = true) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    if (warnOnFailure && !warnedAboutStorage) {
      warnedAboutStorage = true;
      showSnackbar(t('app.storageUnavailable'));
    }
  }
}

export const RESULT_HISTORY_LIMIT = 20;

interface ResultEntry {
  time: number;
  message: string;
  unread?: boolean;
}

function readResults(key: string): ResultEntry[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    if (Array.isArray(saved)) {
      return saved
        .filter(
          (item) =>
            typeof item?.message === 'string' &&
            Number.isSafeInteger(item.time) &&
            Number.isFinite(new Date(item.time).getTime()),
        )
        .slice(0, RESULT_HISTORY_LIMIT);
    }
  } catch {
    // A corrupt or blocked store must not prevent login.
  }
  return [];
}

// A display-only history. Never use an entry to recover or resubmit a write.
export function createResultHistory(uin: string) {
  const key = `hifuu_results_v1:${locale}:${uin}`;
  let entries = readResults(key);
  const listeners = new Set<() => void>();
  function update(next: ResultEntry[]) {
    entries = next;
    saveTabState(key, entries, false);
    for (const listener of listeners) listener();
  }
  return {
    getSnapshot: () => entries,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add(message: string) {
      update([{ time: Date.now(), message, unread: true }, ...entries].slice(0, RESULT_HISTORY_LIMIT));
    },
    markRead() {
      if (entries.some((entry) => entry.unread)) update(entries.map(({ time, message }) => ({ time, message })));
    },
  };
}
