import { onlineManager, useQueryClient, type QueryFilters } from '@tanstack/react-query';
import { useCallback, useState, useSyncExternalStore } from 'react';
import { meKey } from '../lib/queries.js';
import { t } from '../i18n/index.js';
import { ExpressiveButton } from './m3/ExpressivePrimitives.js';

const subscribeToConnection = (listener: () => void) => onlineManager.subscribe(listener);
const isOnline = () => onlineManager.isOnline();

// Only readers that keep displaying an old value opt in. Inactive pages,
// first reads and actions with an outstanding receipt have their own UI.
const failedReads = {
  type: 'active',
  predicate: (query) =>
    query.meta?.showRefreshError === true && query.state.status === 'error' && query.state.data != null,
} satisfies QueryFilters;

export function ConnectionNotice() {
  const client = useQueryClient();
  const cache = client.getQueryCache();
  const online = useSyncExternalStore(subscribeToConnection, isOnline);
  const subscribe = useCallback(
    (notify: () => void) =>
      cache.subscribe(({ query, type }) => {
        if (query.meta?.showRefreshError && type !== 'observerResultsUpdated' && type !== 'observerOptionsUpdated')
          notify();
      }),
    [cache],
  );
  const refresh = useSyncExternalStore(subscribe, () => {
    if (!online) return client.isFetching({ queryKey: meKey }) ? 'retrying' : 'failed';
    const failures = cache.findAll(failedReads);
    if (!failures.length) return 'ok';
    return failures.some(({ state }) => state.fetchStatus === 'fetching') ? 'retrying' : 'failed';
  });
  const visible = refresh !== 'ok';
  // Keep the last message while the notice folds away. Swapping the
  // offline label for a stale-data warning here would flash a false error.
  const [offlineLabel, setOfflineLabel] = useState(!online);
  if (visible && offlineLabel !== !online) setOfflineLabel(!online);
  return (
    <div className="ui-fold" data-expanded={visible} inert={!visible}>
      <div>
        <div className="mb-3">
          <RefreshWarning
            offline={offlineLabel}
            retrying={refresh !== 'failed'}
            onRetry={() =>
              void client.refetchQueries(online ? failedReads : { queryKey: meKey }, { cancelRefetch: false })
            }
          />
        </div>
      </div>
    </div>
  );
}

export function RefreshWarning({
  retrying,
  onRetry,
  offline = false,
}: {
  retrying: boolean;
  onRetry: () => void;
  offline?: boolean;
}) {
  return (
    <div
      className="ui-arrive flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-[var(--md-sys-color-surface-container)] px-4 py-2"
      aria-busy={retrying}
    >
      <output className="m3-body-medium">{t(offline ? 'network.offlineBanner' : 'network.showingPrevious')}</output>
      <ExpressiveButton
        variant="tonal"
        disabledInteractive={retrying}
        onClick={() => {
          if (!retrying) onRetry();
        }}
      >
        {t(offline ? 'app.retryConnection' : 'network.refresh')}
      </ExpressiveButton>
    </div>
  );
}
