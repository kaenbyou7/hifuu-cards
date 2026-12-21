import { DomainError } from '../errors.js';

const WINDOW_MS = 60_000;
const MAX_KEYS = 4096;

// Reserve BEFORE async verification. A success may refund exactly its own slot,
// even when two requests begin within the same millisecond.
export class AttemptWindow {
  private readonly slots = new Map<string, { time: number }[]>();

  constructor(private readonly limit: number) {}

  reserve(key: string): () => void {
    const time = Date.now();
    const recent = (this.slots.get(key) ?? []).filter((entry) => time - entry.time < WINDOW_MS);
    if (recent.length >= this.limit) throw new DomainError('TOO_MANY_ATTEMPTS');
    const ticket = { time };
    this.slots.delete(key);
    if (this.slots.size >= MAX_KEYS) {
      const oldest = this.slots.keys().next().value;
      if (oldest !== undefined) {
        // Never evict a live budget to admit a new key.
        const last = this.slots.get(oldest)?.at(-1);
        if (last && time - last.time < WINDOW_MS) throw new DomainError('TOO_MANY_ATTEMPTS');
        this.slots.delete(oldest);
      }
    }
    this.slots.set(key, [...recent, ticket]);
    return () => {
      const current = this.slots.get(key);
      if (!current) return;
      const index = current.indexOf(ticket);
      if (index >= 0) current.splice(index, 1);
      if (!current.length) this.slots.delete(key);
    };
  }
}
