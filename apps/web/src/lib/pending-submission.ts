import { ReceiptParamsSchema } from '@hifuu/shared';
import { saveTabState } from './tab-state.js';
import { usePlayerSession } from './player-session.js';
import { useState } from 'react';
import { ApiError, needsReceipt } from './api.js';
import { createOperationId } from './operation-id.js';

export interface Submission<T> {
  input: T;
  requestId: string;
  startedAt: number;
}

export function createSubmission<T>(input: T): Submission<T> {
  return { input, requestId: createOperationId(), startedAt: Date.now() };
}

function readDraft<T>(key: string, valid: (input: T) => boolean) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Submission<T> | null;
    if (
      saved &&
      ReceiptParamsSchema.shape.requestId.safeParse(saved.requestId).success &&
      Number.isSafeInteger(saved.startedAt) &&
      valid(saved.input)
    )
      return saved;
  } catch {
    // Malformed or unavailable storage never initiates a submission.
  }
  return null;
}

export function usePendingSubmission<T>(key: string, valid: (input: T) => boolean) {
  const player = usePlayerSession();
  const [pending, setPending] = useState(() => readDraft(key, valid));

  function clear() {
    saveTabState(key, null);
    setPending(null);
  }

  async function submit<R>(request: Submission<T>, send: (value: Submission<T>) => Promise<R>): Promise<R> {
    // Persist before starting I/O so a reload can recover the original intent.
    saveTabState(key, request);
    try {
      const result = await send(request);
      if (player.isCurrent()) clear();
      return result;
    } catch (error) {
      const keep = needsReceipt(error, Boolean(pending));
      if (!player.isCurrent()) {
        // Rechecking a rejected first request invalidates the session before
        // this catch runs. Never erase an earlier unknown outcome or a newer draft.
        if (!pending && !keep && error instanceof ApiError && readDraft(key, valid)?.requestId === request.requestId) {
          saveTabState(key, null);
        }
      } else if (keep) {
        setPending(request);
      } else {
        clear();
      }
      throw error;
    }
  }
  return { pending, submit, clear };
}
