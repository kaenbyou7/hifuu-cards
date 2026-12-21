import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { formats, t } from '../i18n/index.js';
import { checkOperation, operationLabel } from '../lib/api.js';
import {
  PENDING_OPERATION_MS,
  pendingOperations,
  releaseOperation,
  type PendingOperation,
} from '../lib/operation-id.js';
import { usePlayerSession } from '../lib/player-session.js';
import { showSnackbar } from '../lib/snackbar.js';
import { ExpressiveButton } from './m3/ExpressivePrimitives.js';

function OperationNotice({ operation }: { operation: PendingOperation }) {
  const player = usePlayerSession();
  const [dismissed, setDismissed] = useState(false);
  const action = operationLabel(operation);
  const check = useQuery({
    queryKey: [...player.keys.root, 'receipt', operation.action, operation.id],
    queryFn: async () => {
      const committed = await checkOperation(player, operation);
      if (committed && player.isCurrent() && !document.hidden) showSnackbar(t('receipt.confirmed', { action }));
      return committed;
    },
    networkMode: 'online',
    retry: false,
    staleTime: 0,
  });
  useEffect(() => {
    const delay = operation.startedAt + PENDING_OPERATION_MS - Date.now();
    const timer = window.setTimeout(() => releaseOperation(operation), delay);
    return () => window.clearTimeout(timer);
  }, [operation]);

  // Dismissing the message must not discard the ID of a possibly paid order.
  if (dismissed || check.isPending || check.data) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--md-sys-color-surface-container)] px-4 py-2">
      <output className="m3-body-medium flex-1 basis-64">
        {formats.localDateTime(operation.startedAt)}{' '}
        {t('typography.titleAndDetail', {
          title: action,
          detail: t(check.isError ? 'receipt.lookupFailed' : 'receipt.retryHint'),
        })}
      </output>
      <ExpressiveButton variant="tonal" disabled={check.isFetching} onClick={() => void check.refetch()}>
        {t('receipt.check')}
      </ExpressiveButton>
      <ExpressiveButton variant="text" onClick={() => setDismissed(true)}>
        {t('receipt.dismiss')}
      </ExpressiveButton>
    </div>
  );
}

export function PendingOperations() {
  const player = usePlayerSession();
  const operations = useSyncExternalStore(pendingOperations.subscribe, pendingOperations.getSnapshot);
  return operations.map((operation) =>
    operation.user === player.uin ? <OperationNotice key={operation.id} operation={operation} /> : null,
  );
}
