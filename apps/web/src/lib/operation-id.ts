import { ReceiptParamsSchema, StatusReceiptActionSchema, type StatusReceiptAction } from '@hifuu/shared';
import { saveTabState } from './tab-state.js';

export const PENDING_OPERATION_MS = 24 * 60 * 60 * 1000;
const OPERATIONS_STORAGE_KEY = 'hifuu_pending_inventory_operations';
interface StoredOperation {
  id: string;
  startedAt: number;
  user?: string;
  action?: StatusReceiptAction;
}
export interface PendingOperation extends StoredOperation {
  user: string;
  action: StatusReceiptAction;
}
const persistent = new Map<string, StoredOperation>();
const inMemory = new Map<string, StoredOperation>();
let restored = false;
let pending: PendingOperation[] = [];
const listeners = new Set<() => void>();

// Only unresolved writes appear in the recovery UI. A reload also interrupts
// any in-flight command, so every restored ID needs checking.
export const pendingOperations = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot() {
    restorePendingOperations();
    return pending;
  },
};

function publish(next: PendingOperation[]) {
  pending = next;
  for (const listener of listeners) listener();
}

export function submissionExpired(startedAt: number) {
  const elapsed = Date.now() - startedAt;
  return elapsed < 0 || elapsed >= PENDING_OPERATION_MS;
}

function restorePendingOperations(): void {
  if (restored) return;
  restored = true;
  try {
    const raw = sessionStorage.getItem(OPERATIONS_STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as Record<string, Partial<StoredOperation> | null>;
    for (const [key, operation] of Object.entries(saved)) {
      if (
        /^[a-f0-9]{64}$/.test(key) &&
        operation &&
        typeof operation.id === 'string' &&
        ReceiptParamsSchema.shape.requestId.safeParse(operation.id).success &&
        typeof operation.startedAt === 'number' &&
        Number.isSafeInteger(operation.startedAt) &&
        !submissionExpired(operation.startedAt)
      ) {
        const { id, startedAt, user, action } = operation;
        if (typeof user === 'string' && action && StatusReceiptActionSchema.safeParse(action).success) {
          const entry = { id, startedAt, user, action };
          persistent.set(key, entry);
          pending.push(entry);
        } else {
          // Older versions only stored the digest. Bind it on an exact match.
          persistent.set(key, { id, startedAt });
        }
      }
    }
  } catch {
    // Storage can be disabled by the browser.
  }
}

function persistPendingOperations(): void {
  saveTabState(OPERATIONS_STORAGE_KEY, persistent.size ? Object.fromEntries(persistent) : null);
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Secure origins provide randomUUID. Only getRandomValues is available when
// previewing on another phone over plain HTTP on a private network.
export function createOperationId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const view = new DataView(bytes.buffer);
  view.setUint8(6, (view.getUint8(6) & 0x0f) | 0x40);
  view.setUint8(8, (view.getUint8(8) & 0x3f) | 0x80);
  const id = hex(bytes);
  return [id.slice(0, 8), id.slice(8, 12), id.slice(12, 16), id.slice(16, 20), id.slice(20)].join('-');
}

// Raw inputs can include a gift code. If the browser cannot hash them,
// support retries for this page only and keep them out of sessionStorage.
export async function reserveOperation(user: string, action: StatusReceiptAction, path: string, input: object) {
  const identity = JSON.stringify([user, path, input]);
  const digest = crypto.subtle ? await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity)) : undefined;
  const key = digest ? hex(new Uint8Array(digest)) : identity;
  if (digest) restorePendingOperations();
  const store = digest ? persistent : inMemory;
  for (const [name, entry] of store) {
    if (submissionExpired(entry.startedAt)) store.delete(name);
  }
  if (pending.some((entry) => submissionExpired(entry.startedAt))) {
    publish(pending.filter((entry) => !submissionExpired(entry.startedAt)));
  }
  const previous = store.get(key);
  if (previous) {
    const operation = Object.assign(previous, { user, action });
    if (digest) persistPendingOperations();
    return { operation, retry: true };
  }
  const operation = { id: createOperationId(), startedAt: Date.now(), user, action };
  store.set(key, operation);
  if (digest) persistPendingOperations();
  return { operation, retry: false };
}

export function markUnconfirmed(operation: PendingOperation) {
  if (!pending.includes(operation) && !submissionExpired(operation.startedAt)) publish([...pending, operation]);
}

export function releaseOperation(operation: PendingOperation) {
  for (const store of [persistent, inMemory]) {
    for (const [key, entry] of store) {
      if (entry !== operation) continue;
      store.delete(key);
      if (store === persistent) persistPendingOperations();
      if (pending.includes(operation)) publish(pending.filter((item) => item !== operation));
      return true;
    }
  }
  return false;
}
