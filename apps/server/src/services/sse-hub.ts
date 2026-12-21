import { createHash } from 'node:crypto';
import type { FeedEventDTO } from '@hifuu/shared';

// Pull IDs are positive. A short, negative digest stays stable across database
// restores, is safe to round-trip through JSON and never exposes the gift code.
function giftEventId(code: string): number {
  return -1 - createHash('sha256').update(code).digest().readUIntBE(0, 6);
}

type EventFields = Omit<FeedEventDTO, 'id' | 'type'>;

export function pullEvent(fields: EventFields & { id: number }): FeedEventDTO {
  return { ...fields, type: 'pull' };
}

export function giftEvent({ code, ...fields }: EventFields & { code: string }): FeedEventDTO {
  return { ...fields, id: giftEventId(code), type: 'gift' };
}

type Listener = (event: FeedEventDTO) => void;

type Subscription = {
  sessionId: string;
  player: string;
  listener: Listener;
  disconnect: () => void;
  inventoryChanged?: () => void;
  pendingPull?: FeedEventDTO;
};

// A pull is an invalidation signal. Flush the first one immediately, then
// at most one per interval (shorter than the UI's refresh window).
const PULL_INTERVAL_MS = 150;

class SseHub {
  private listeners = new Set<Subscription>();
  private pullTimer?: ReturnType<typeof setTimeout>;

  canSubscribe(player: string, total: number, perPlayer: number) {
    if (this.listeners.size >= total) return false;
    let count = 0;
    for (const current of this.listeners) if (current.player === player && ++count >= perPlayer) return false;
    return true;
  }

  subscribe(
    sessionId: string,
    listener: Listener,
    disconnect: () => void,
    player = sessionId,
    inventoryChanged?: () => void,
  ): () => void {
    const subscription = { sessionId, listener, disconnect, player, inventoryChanged };
    this.listeners.add(subscription);
    return () => this.remove(subscription);
  }

  private remove(subscription: Subscription) {
    this.listeners.delete(subscription);
    if (!this.listeners.size) {
      clearTimeout(this.pullTimer);
      this.pullTimer = undefined;
    }
  }

  // Tabs sharing the writer's cookie already use BroadcastChannel. Other
  // devices only need a private invalidation, never the contents of a write.
  invalidateInventory(player: string, writer: string) {
    for (const entry of this.listeners) {
      if (entry.player !== player || entry.sessionId === writer) continue;
      try {
        entry.inventoryChanged?.();
      } catch {
        // A stream closing after commit must not turn success into an error.
      }
    }
  }

  publish(event: FeedEventDTO): void {
    if (event.type === 'gift') {
      // Claims affect the sender's ability to cancel a gift.
      for (const { listener } of this.listeners) this.deliver(listener, event);
      return;
    }
    // Keep only a reference per recipient. A newly joined or signed-out
    // session must never be sent a pending signal from another connection.
    for (const subscription of this.listeners) subscription.pendingPull = event;
    if (!this.pullTimer) this.flushPulls();
  }

  private flushPulls() {
    this.pullTimer = undefined;
    for (const subscription of this.listeners) {
      const event = subscription.pendingPull;
      if (!event) continue;
      this.pullTimer ??= setTimeout(() => this.flushPulls(), PULL_INTERVAL_MS).unref();
      subscription.pendingPull = undefined;
      this.deliver(subscription.listener, event);
    }
  }

  private deliver(listener: Listener, event: FeedEventDTO) {
    try {
      listener(event);
    } catch {
      // A disconnected listener must not affect other players.
    }
  }

  disconnectSession(sessionId: string): void {
    for (const subscription of this.listeners) {
      if (subscription.sessionId === sessionId) {
        this.remove(subscription);
        subscription.disconnect();
      }
    }
  }

  disconnectAll(): void {
    for (const subscription of this.listeners) {
      this.remove(subscription);
      subscription.disconnect();
    }
  }

  get clientCount(): number {
    return this.listeners.size;
  }
}

export const sseHub = new SseHub();
