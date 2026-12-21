import { FeedEventSchema, type FeedEventDTO } from '@hifuu/shared';
import { formatFeedEvent } from '../i18n/presentation.js';
import type { PlayerSession } from './player-session.js';
import { showSnackbar } from './snackbar.js';

export function subscribeToFeed(player: PlayerSession, recheckLogin: () => Promise<boolean>) {
  if (typeof EventSource === 'undefined') return;
  let source: EventSource | undefined;
  let retryTimer: number | undefined;
  let checking = false;
  let retryDelay = 1000;
  const seen = new Set<number>();
  let timer: number | undefined;
  let pending: 'livePull' | 'liveGift' | 'remoteInventory' | 'reconnect' | undefined;
  let refreshing = false;
  let closed = false;
  let disconnected = false;
  let latest: FeedEventDTO | undefined;

  function schedule() {
    if (!closed && pending && !refreshing) timer ??= window.setTimeout(flush, 200);
  }

  function flush() {
    timer = undefined;
    if (!pending || closed || !player.isCurrent()) return;
    if (latest) showSnackbar(formatFeedEvent(latest), 'background');
    const change = pending;
    latest = undefined;
    pending = undefined;
    // A busy feed must not continually abort an in-flight leaderboard or
    // gift list. Keep at most one follow-up batch, including missed claims.
    refreshing = true;
    void player.refresh(change).finally(() => {
      refreshing = false;
      schedule();
    });
  }

  function receive(message: MessageEvent<string>) {
    if (closed || message.currentTarget !== source || !player.isCurrent()) return;
    let event: FeedEventDTO;
    try {
      event = FeedEventSchema.parse(JSON.parse(message.data));
    } catch {
      return;
    }
    if (event.type !== message.type || seen.has(event.id)) return;
    seen.add(event.id);
    const oldest = seen.values().next().value;
    if (seen.size > 128 && oldest !== undefined) seen.delete(oldest);
    // The actor already gets a result from the draw/claim. Keep their other tabs in sync.
    if (event.actorUin !== player.uin) latest = event;
    if (!pending || pending === 'livePull') pending = event.type === 'gift' ? 'liveGift' : 'livePull';
    schedule();
  }

  function scheduleRetry() {
    if (closed || source || checking || retryTimer !== undefined || document.hidden || !player.isCurrent()) return;
    const delay = retryDelay * (0.8 + 0.2 * Math.random());
    retryTimer = window.setTimeout(retry, delay);
  }

  async function retry() {
    retryTimer = undefined;
    if (closed || document.hidden || !player.isCurrent()) return;
    checking = true;
    retryDelay = Math.min(30_000, retryDelay * 2);
    try {
      const samePlayer = await recheckLogin();
      if (!samePlayer || closed || !player.isCurrent()) return;
      if (!document.hidden) connect();
    } catch {
      // The session endpoint may be down with the stream. Retry both together.
    } finally {
      checking = false;
    }
    scheduleRetry();
  }

  function connect() {
    const stream = new EventSource('/api/social/feed/stream');
    source = stream;
    stream.addEventListener('inventory', () => {
      if (stream !== source || closed || !player.isCurrent()) return;
      if (pending !== 'reconnect') pending = 'remoteInventory';
      schedule();
    });
    stream.addEventListener('pull', receive);
    stream.addEventListener('gift', receive);
    stream.addEventListener('error', () => {
      if (stream !== source || closed) return;
      disconnected = true;
      // CONNECTING already has a browser-managed retry. Only replace a dead stream.
      if (stream.readyState !== EventSource.CLOSED) return;
      source = undefined;
      stream.close();
      scheduleRetry();
    });
    stream.addEventListener('ready', () => {
      if (stream !== source || closed || !player.isCurrent()) return;
      retryDelay = 1000;
      if (disconnected) {
        pending = 'reconnect';
        schedule();
      }
      disconnected = false;
    });
  }

  connect();
  document.addEventListener('visibilitychange', scheduleRetry);
  return () => {
    closed = true;
    document.removeEventListener('visibilitychange', scheduleRetry);
    window.clearTimeout(timer);
    window.clearTimeout(retryTimer);
    source?.close();
  };
}
