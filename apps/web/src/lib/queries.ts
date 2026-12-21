import type { QueryClient, QueryFunctionContext, QueryKey } from '@tanstack/react-query';
import {
  assembleCollection,
  type ApiResponses,
  type CollectionSnapshot,
  type LeaderboardType,
  type UserSummaryDTO,
} from '@hifuu/shared';
import { t } from '../i18n/index.js';
import { api, ApiError } from './api.js';
import type { OnChunk } from './json-transport.js';
import type { PlayerSession } from './player-session.js';

// This query discovers the account. Every other key belongs to that account.
export const meKey = ['me'] as const;

export function playerKeys(uin: string) {
  const root = ['player', uin] as const;
  const collection = [...root, 'collection'] as const;
  const leaderboard = [...root, 'leaderboard'] as const;
  const oddsRoot = [...root, 'odds'] as const;
  return {
    root,
    me: meKey,
    packs: [...root, 'packs'],
    oddsRoot,
    odds: (packId: string | undefined, user: UserSummaryDTO) => [
      ...oddsRoot,
      user.catalogRevision,
      packId,
      user.level,
      user.pitySoft,
      user.pityHard,
    ],
    market: [...root, 'market'],
    collection,
    index: [...root, 'collection-index'],
    list: [...collection, 'list'],
    search: (term: string, revision?: string) => [...collection, 'search', revision, term],
    detail: (cardId: string | null, revision?: string) => [...collection, 'detail', revision, cardId],
    eligible: [...collection, 'gift-eligible'],
    gifts: [...root, 'gifts'],
    leaderboard,
    rank: (type: string) => [...leaderboard, type],
    feed: [...root, 'feed'],
  } as const;
}

const inventoryGroups = ['me', 'market', 'collection', 'leaderboard'] as const;
const giftInventory = [...inventoryGroups, 'gifts'] as const;
const marketPacks = ['me', 'market'] as const;
const social = ['feed', 'leaderboard'] as const;
const writes = {
  draw: [...inventoryGroups, 'feed'],
  drawWithReply: [...inventoryGroups, 'feed', 'packs'],
  chest: marketPacks,
  marketOrder: marketPacks,
  salvage: inventoryGroups,
  favorite: ['collection', 'market'],
  packGift: giftInventory,
  cancelGift: giftInventory,
  redeemGift: [...giftInventory, 'feed'],
} as const;
export function isInventoryChange(value: unknown): value is keyof typeof writes {
  return typeof value === 'string' && Object.hasOwn(writes, value);
}
const affected = {
  ...writes,
  livePull: social,
  liveGift: [...social, 'gifts'],
  remoteInventory: [...giftInventory, 'feed', 'packs'],
  reconnect: [...giftInventory, 'feed', 'packs', 'oddsRoot'],
} as const;

export type PlayerChange = keyof typeof affected;

export function refreshAfter(qc: QueryClient, keys: ReturnType<typeof playerKeys>, change: PlayerChange) {
  // Prefix invalidation includes inactive details/searches but refetches only visible observers.
  const background = !isInventoryChange(change);
  const refetchType = background && document.hidden ? 'none' : 'active';
  return Promise.all(
    affected[change].map((group) => {
      const queryKey = keys[group];
      // Invalidation alone reuses a first read that has not yet produced data.
      // Its snapshot can predate the write or event that triggered this refresh.
      // Include in-flight startup reads whose panel has no observer yet.
      void qc.cancelQueries({ queryKey, fetchStatus: 'fetching' });
      return qc.invalidateQueries({ queryKey, refetchType });
    }),
  );
}

// Only this finite set of views lives with the signed-in player.
// Freshness and revalidation stay independent. Details, searches and odds
// still expire normally. useActiveSession removes the whole scope on exit.
export const sessionView = { gcTime: Infinity, meta: { showRefreshError: true } } as const;

export function collectionQuery(session: PlayerSession, startup?: { index: OnChunk; inventory: OnChunk }) {
  return {
    queryKey: session.keys.list,
    ...sessionView,
    queryFn: async ({ signal, client }: QueryFunctionContext) => {
      // A draw invalidates the caller's inventory, not the in-flight shared
      // publication. Its own query still ends when the account goes away.
      const readIndex = (refresh = false) => {
        signal.throwIfAborted();
        return client.fetchQuery({
          queryKey: session.keys.index,
          gcTime: sessionView.gcTime,
          queryFn: ({ signal: indexSignal }) => api.collectionIndex(session, indexSignal, startup?.index),
          staleTime: refresh ? 0 : Infinity,
        });
      };
      const previous = client.getQueryData<CollectionSnapshot>(session.keys.list);
      const readInventory = () =>
        api.collection(session, signal, {
          base: previous?.printCursor,
          onChunk: startup?.inventory,
        });
      let [index, inventory] = await Promise.all([readIndex(), readInventory()]);
      // A publication can land between the two reads in either order. Reconcile
      // once, and never combine positions and rates from different revisions.
      if (index.indexRevision !== inventory.indexRevision) index = await readIndex(true);
      if (index.indexRevision !== inventory.indexRevision) inventory = await readInventory();
      const collection = assembleCollection(index, inventory, previous);
      if (!collection) throw new ApiError('INVALID_RESPONSE', t('network.invalidResponse'), 200);
      return collection;
    },
    retryOnMount: false,
    refetchOnWindowFocus: true,
  } as const;
}

export function eligibleQueryOptions(session: PlayerSession) {
  return {
    queryKey: session.keys.eligible,
    ...sessionView,
    queryFn: ({ signal, client }: QueryFunctionContext) => {
      const previous = client.getQueryData<ApiResponses['giftEligibleCards']>(session.keys.eligible);
      return api.giftEligibleCards(session, signal, previous);
    },
    // A different tab can package a copy without publishing a social event.
    refetchOnMount: 'always',
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: 'always',
  } as const;
}

export function marketQueryOptions(session: PlayerSession) {
  return {
    queryKey: session.keys.market,
    ...sessionView,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.market(session, signal),
    retryOnMount: false,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  } as const;
}

export function packQuery(session: PlayerSession, revision: string | undefined) {
  return {
    queryKey: [...session.keys.packs, revision],
    ...sessionView,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.packs(session, signal),
    refetchOnWindowFocus: true,
  } as const;
}

export function leaderboardQuery(session: PlayerSession, type: LeaderboardType) {
  return {
    queryKey: session.keys.rank(type),
    ...sessionView,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.leaderboard(session, type, signal),
    refetchOnWindowFocus: true,
  } as const;
}

export function feedQuery(session: PlayerSession) {
  return {
    queryKey: session.keys.feed,
    ...sessionView,
    queryFn: ({ signal }: { signal: AbortSignal }) => api.recentFeed(session, signal),
    refetchOnWindowFocus: true,
  } as const;
}

// Search hits and details depend on private archive text, not only on
// public hints. A publish can land between loading the list and either
// read. Reconcile once and seed the exact key the refreshed list will use.
function archiveQuery<T extends { revision: string }>(
  session: PlayerSession,
  revision: string | undefined,
  key: (version?: string) => QueryKey,
  read: (signal: AbortSignal) => Promise<T>,
) {
  return {
    queryKey: key(revision),
    queryFn: async ({ signal, client }: QueryFunctionContext) => {
      const result = await read(signal);
      if (revision && result.revision !== revision && !signal.aborted && session.isCurrent()) {
        const fresh = await client.fetchQuery({ ...collectionQuery(session), staleTime: 0 });
        if (signal.aborted || !session.isCurrent()) return result;
        if (fresh.revision !== result.revision)
          throw new ApiError('INVALID_RESPONSE', t('network.invalidResponse'), 200);
        client.setQueryData(key(result.revision), result);
      }
      return result;
    },
  };
}

export function searchQueryOptions(session: PlayerSession, term: string, revision?: string) {
  return archiveQuery(
    session,
    revision,
    (version) => session.keys.search(term, version),
    (signal) => api.collectionSearch(session, term, signal),
  );
}

export function cardDetailQuery(session: PlayerSession, cardId: string | null, revision?: string) {
  return {
    ...archiveQuery(
      session,
      revision,
      (version) => session.keys.detail(cardId, version),
      (signal) => api.cardDetail(session, cardId ?? '', signal),
    ),
    enabled: cardId !== null,
    // Draw and gift receipts can be viewed without downloading the album.
    staleTime: revision ? 300_000 : 0,
  };
}
