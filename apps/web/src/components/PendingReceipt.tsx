import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n/index.js';
import { ApiError } from '../lib/api.js';
import { submissionExpired, PENDING_OPERATION_MS } from '../lib/operation-id.js';
import { ExpressiveButton } from './m3/ExpressivePrimitives.js';

interface Props {
  startedAt: number;
  busy: boolean;
  operation: { kind: 'draw'; count: number } | { kind: 'gift'; hasActiveCode: boolean };
  summary: string;
  onLookup: () => Promise<boolean>;
  onResubmit: () => Promise<void>;
  onDismiss: () => void;
}

export function PendingReceipt({ startedAt, busy, operation, summary, onLookup, onResubmit, onDismiss }: Props) {
  const [expired, setExpired] = useState(() => submissionExpired(startedAt));
  const [status, setStatus] = useState<'pending' | 'missing' | 'unconfirmedRetry'>('pending');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setExpired(true), startedAt + PENDING_OPERATION_MS - Date.now());
    return () => window.clearTimeout(timer);
  }, [startedAt]);

  const activeGift = operation.kind === 'gift' && operation.hasActiveCode;
  // A repeat write with the same ID is safe. It also invalidates the earlier
  // negative lookup, so don't discard its bookmark until we check again.
  const canResubmit = status !== 'pending' && !expired && !activeGift;
  const canDismiss = status === 'missing' || expired;

  const perform = async (resubmit: boolean) => {
    if (lock.current || busy) return;
    if (submissionExpired(startedAt)) {
      setExpired(true);
      return;
    }
    lock.current = true;
    setWorking(true);
    setError('');
    try {
      if (resubmit && canResubmit) {
        await onResubmit();
      } else {
        setStatus('pending');
        if (!(await onLookup())) setStatus('missing');
      }
    } catch (err) {
      if (resubmit && err instanceof ApiError && err.code === 'OPERATION_UNCONFIRMED') {
        setStatus('unconfirmedRetry');
      } else {
        setError(err instanceof ApiError ? err.message : t('receipt.lookupFailed'));
      }
    } finally {
      lock.current = false;
      setWorking(false);
    }
  };

  const draw = operation.kind === 'draw';
  const message = () => {
    if (expired) return t(draw ? 'receipt.expired' : 'receipt.giftExpired');
    if (error) return error;
    if (activeGift) return t(status === 'missing' ? 'receipt.checkActiveGift' : 'receipt.activeGift');
    if (status === 'unconfirmedRetry') return t('receipt.retryUnconfirmed');
    if (status === 'missing')
      return draw ? t('receipt.notFound', { count: operation.count }) : t('receipt.giftNotFound');
    return t(draw ? 'receipt.pending' : 'receipt.pendingGift');
  };

  return (
    <div className="ui-arrive my-2 flex min-w-0 flex-wrap items-center gap-2">
      <output className="m3-body-medium w-full [overflow-wrap:anywhere]">
        {summary} {message()}
        {canDismiss && <span className="block">{t('receipt.dismissHint')}</span>}
      </output>
      {!expired && (
        <ExpressiveButton variant="tonal" disabled={busy || working} onClick={() => void perform(false)}>
          {t(draw ? 'draw.confirmPrevious' : 'gifts.confirmPrevious')}
        </ExpressiveButton>
      )}
      {canResubmit && (
        <ExpressiveButton disabled={busy || working} onClick={() => void perform(true)}>
          {draw ? t('receipt.resubmit', { count: operation.count }) : t('receipt.resubmitGift')}
        </ExpressiveButton>
      )}
      {canDismiss && (
        <ExpressiveButton variant="text" disabled={busy || working} onClick={onDismiss}>
          {t('receipt.dismiss')}
        </ExpressiveButton>
      )}
    </div>
  );
}
