import { onlineManager } from '@tanstack/react-query';
import { fetchJson, type JsonRequestInit, type OnChunk } from './json-transport.js';
import { markUnconfirmed, releaseOperation, reserveOperation, type PendingOperation } from './operation-id.js';
import type { PlayerSession } from './player-session.js';
import type { PlayerChange } from './queries.js';
import type { MessageKey } from '../i18n/catalog.js';
import { formatApiError } from '../i18n/errors.js';
import { t } from '../i18n/index.js';
import {
  COLLECTION_BASE_HEADER,
  GIFT_ELIGIBILITY_BASE_HEADER,
  cooperativeCollectionReads,
  type ApiResponses,
  ApiEnvelopeSchema,
  API_ERROR_STATUS,
  isApiErrorCode,
  receiptSchema,
  ReceiptStatusSchema,
  type StatusReceiptAction,
  responses,
  type LeaderboardType,
  type MarketOrder,
  type Composition,
  type OpenPackInput,
  type PricedMarketOrder,
  type CraftPackRequest,
  type PlayerMutationRequest,
  type PackGiftInput,
  type PinLoginRequest,
  type ReceiptResults,
  type ResponseSchema,
  type SalvagePreviewItemDTO,
} from '@hifuu/shared';

export type {
  CollectionCardItem,
  CraftCatalogItemDTO,
  LeaderboardEntryDTO,
  MarketStateDTO,
} from '@hifuu/shared';

// The timer keeps the same scheduling boundary on engines without
// the prioritized task scheduler.
const collectionReads = cooperativeCollectionReads(
  () => globalThis.scheduler?.yield?.() ?? new Promise<void>((resolve) => setTimeout(resolve, 0)),
);

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public salvagePreview?: SalvagePreviewItemDTO[],
  ) {
    super(message);
  }
}

async function request<T>(schema: ResponseSchema<T>, path: string, init?: JsonRequestInit): Promise<T> {
  // The OS can report no Internet access while a local origin still works.
  // A response started before a disconnect must not reverse that event.
  const checkingConnection = !onlineManager.isOnline();
  let res: Response;
  let payload: unknown;
  try {
    ({ response: res, payload } = await fetchJson(path, {
      credentials: 'include',
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...init?.headers,
      },
    }));
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      throw new ApiError('NETWORK_TIMEOUT', t('network.timeout'), 0);
    }
    if (init?.signal?.aborted) {
      throw new ApiError('REQUEST_ABORTED', t('network.cancelled'), 0);
    }
    throw new ApiError('NETWORK_OFFLINE', t(onlineManager.isOnline() ? 'network.interrupted' : 'network.offline'), 0);
  }

  const envelope = ApiEnvelopeSchema.safeParse(payload).data;
  if (envelope && !envelope.ok) {
    const { code, salvagePreview } = envelope.error;
    throw new ApiError(code, formatApiError(code, path), res.status, salvagePreview);
  }
  if (!res.ok) throw new ApiError('HTTP_ERROR', t('network.httpError'), res.status);
  const data = envelope && (await schema.safeParseAsync(envelope.data));
  if (!data?.success) {
    throw new ApiError('INVALID_RESPONSE', t('network.invalidResponse'), res.status);
  }
  if (checkingConnection) onlineManager.setOnline(true);
  return data.data;
}

function sessionRejected(error: unknown): error is ApiError {
  return error instanceof ApiError && (error.status === 401 || error.code === 'ACCOUNT_CHANGED');
}

async function playerRequest<T>(
  schema: ResponseSchema<T>,
  session: PlayerSession,
  path: string,
  init?: JsonRequestInit,
): Promise<T> {
  try {
    return await request(schema, path, {
      ...init,
      headers: { ...init?.headers, 'X-Expected-User': encodeURIComponent(session.uin) },
    });
  } catch (error) {
    if (sessionRejected(error)) session.recheck(error.message);
    throw error;
  }
}

// Only a matching application rejection settles a failed command. A
// proxy's error page can arrive after a successful commit and a lost reply.
function inventoryFailure(error: unknown) {
  if (!(error instanceof ApiError)) return 'unknown';
  const { code, status } = error;
  if (status >= 400 && status < 500 && isApiErrorCode(code) && API_ERROR_STATUS[code] === status) {
    return 'rejected';
  }
  // A lost or malformed reply can be recovered with the same ID. Avoid
  // adding a second write to an already stalled or overloaded queue.
  if (
    (status === 0 && code === 'NETWORK_OFFLINE') ||
    (status >= 200 && status < 300) ||
    status === 500 ||
    status === 502
  )
    return 'retry';
  return 'unknown';
}

// A first attempt can fail before sending anything. For a retry even a
// failed connectivity check or a changed session leaves the original in doubt.
export function needsReceipt(error: unknown, retry: boolean) {
  return (
    (error instanceof ApiError && error.code === 'OPERATION_UNCONFIRMED') ||
    (retry && (sessionRejected(error) || inventoryFailure(error) !== 'rejected'))
  );
}

export type MarketInput = Omit<MarketOrder, keyof PlayerMutationRequest>;
type PricedInput = Omit<PricedMarketOrder, keyof PlayerMutationRequest>;
type CraftInput = Omit<CraftPackRequest, keyof PlayerMutationRequest>;

const unconfirmedMessages = {
  draw: 'receipt.pending',
  packGift: 'receipt.pendingGift',
  chest: 'network.chestUnconfirmed',
  marketOrder: 'network.marketUnconfirmed',
  salvage: 'network.salvageUnconfirmed',
  cancelGift: 'network.giftUnconfirmed',
  redeemGift: 'network.giftUnconfirmed',
} as const satisfies Partial<Record<PlayerChange, MessageKey>>;

const operations = {
  'open-chest': { path: '/api/gacha/chest/open', change: 'chest', labelKey: 'chest.claimOneAria' },
  'market-exchange': { path: '/api/market/exchange', change: 'marketOrder', labelKey: 'receipt.exchange' },
  'market-restock': { path: '/api/market/restock', change: 'marketOrder', labelKey: 'receipt.restock' },
  'craft-pack': { path: '/api/market/craft', change: 'marketOrder', labelKey: 'market.workshop' },
  salvage: { path: '/api/market/salvage', change: 'salvage', labelKey: 'receipt.salvage' },
  'gift-cancel': { path: '/api/gifts/cancel', change: 'cancelGift', labelKey: 'gifts.retract' },
  'gift-redeem': { path: '/api/gifts/redeem', change: 'redeemGift', labelKey: 'gifts.redeemTitle' },
} as const satisfies Record<
  StatusReceiptAction,
  { path: string; change: keyof typeof unconfirmedMessages; labelKey: MessageKey }
>;

export function operationLabel(operation: PendingOperation) {
  return t(operations[operation.action].labelKey);
}

// A status check never posts the original inputs. A late reply to this GET
// must not remove the reservation of a subsequent, independent purchase.
export async function checkOperation(session: PlayerSession, operation: PendingOperation) {
  const { action, id, user } = operation;
  if (user !== session.uin || !session.isCurrent()) return false;
  const receipt = await playerRequest(ReceiptStatusSchema, session, `/api/receipts/${action}/${id}`, {
    cache: 'no-store',
  });
  if (receipt.status === 'unknown' || !session.isCurrent()) return false;
  if (releaseOperation(operation)) {
    session.results.add(t('receipt.confirmed', { action: operationLabel(operation) }));
    void session.refresh(operations[action].change);
  }
  return true;
}

async function submitOperation<T>(
  action: StatusReceiptAction,
  schema: ResponseSchema<T>,
  session: PlayerSession,
  input: object,
) {
  const { path, change } = operations[action];
  const { operation, retry } = await reserveOperation(session.uin, action, path, input);
  if (retry) {
    // Only an explicit repeat of the same selection may retry a missing
    // request. A prior success is a reconciliation, never a new success.
    markUnconfirmed(operation);
    if (await checkOperation(session, operation)) {
      throw new ApiError('PREVIOUSLY_COMMITTED', t('receipt.confirmed', { action: operationLabel(operation) }), 0);
    }
  }
  try {
    const result = await postInventoryChange(change, schema, session, path, input, operation.id);
    releaseOperation(operation);
    return result;
  } catch (error) {
    if (needsReceipt(error, retry)) {
      markUnconfirmed(operation);
      if (session.isCurrent()) session.results.add(t(unconfirmedMessages[change]));
    } else {
      releaseOperation(operation);
    }
    throw error;
  }
}

async function postInventoryChange<T>(
  change: keyof typeof unconfirmedMessages,
  schema: ResponseSchema<T>,
  session: PlayerSession,
  path: string,
  input: object,
  requestId: string,
): Promise<T> {
  if (!session.isCurrent()) throw new ApiError('REQUEST_ABORTED', t('network.cancelled'), 0);
  // During a suspected outage verify this session with a read. If it
  // fails, no inventory command has left the browser and there is no
  // uncertain outcome to recover. Normal play needs no extra round trip.
  if (!onlineManager.isOnline()) {
    await playerRequest(responses.player, session, '/api/auth/me', { cache: 'no-store' });
    if (!session.isCurrent()) throw new ApiError('REQUEST_ABORTED', t('network.cancelled'), 0);
  }

  const init = {
    method: 'POST',
    body: JSON.stringify({ ...input, requestId, expectedUserUin: session.uin }),
  };
  let retried = false;
  try {
    return await playerRequest(schema, session, path, init).catch((error: unknown) => {
      if (!session.isCurrent() || !onlineManager.isOnline() || inventoryFailure(error) !== 'retry') throw error;
      retried = true;
      return playerRequest(schema, session, path, init);
    });
  } catch (error) {
    // A rejected retry in another session says nothing about the first attempt.
    if (inventoryFailure(error) !== 'rejected' || (retried && sessionRejected(error))) {
      void session.refresh(change);
      throw new ApiError('OPERATION_UNCONFIRMED', t(unconfirmedMessages[change]), 0);
    }
    throw error;
  }
}

export const api = {
  syncSession: ({ signal }: { signal: AbortSignal }) =>
    request(responses.session, '/api/auth/session', { method: 'POST', signal }),
  login: (payload: PinLoginRequest) =>
    request(responses.login, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: (session: PlayerSession) => playerRequest(responses.logout, session, '/api/auth/logout', { method: 'POST' }),

  packs: (session: PlayerSession, signal: AbortSignal) =>
    playerRequest(responses.packs, session, '/api/gacha/packs', { signal }),
  odds: (session: PlayerSession, packId: string, composition?: Composition) =>
    playerRequest(
      responses.odds,
      session,
      `/api/gacha/odds?packId=${encodeURIComponent(packId)}${composition ? `&composition=${composition}` : ''}`,
    ),
  receipt: <A extends keyof ReceiptResults>(session: PlayerSession, action: A, requestId: string) =>
    playerRequest(receiptSchema(action), session, `/api/receipts/${action}/${encodeURIComponent(requestId)}`, {
      cache: 'no-store',
    }),
  openPack: (session: PlayerSession, { packId, keyword, count, composition }: OpenPackInput, requestId: string) =>
    postInventoryChange(
      'draw',
      responses.openPack,
      session,
      '/api/gacha/open',
      {
        intent: 'submit',
        packId,
        ...(composition && { composition }),
        ...(keyword?.trim() ? { keyword: keyword.trim() } : {}),
        ...(count > 1 ? { count } : {}),
      },
      requestId,
    ),
  openChest: (session: PlayerSession, mode: 'all' | 'one' = 'all') =>
    submitOperation('open-chest', responses.openChest, session, { mode }),

  market: (session: PlayerSession, signal?: AbortSignal) =>
    playerRequest(responses.market, session, '/api/market', { signal }),
  exchangePacks: (session: PlayerSession, order: MarketInput & { packIds: string[] }) =>
    submitOperation('market-exchange', responses.exchangePacks, session, order),
  restock: (session: PlayerSession, order: PricedInput) =>
    submitOperation('market-restock', responses.restock, session, order),
  salvageDuplicates: (session: PlayerSession, selection: readonly SalvagePreviewItemDTO[]) =>
    submitOperation('salvage', responses.salvageDuplicates, session, {
      rarities: selection.map(({ rarity }) => rarity),
      previewDigests: Object.fromEntries(selection.map(({ rarity, digest }) => [rarity, digest])),
    }),
  craftPack: (session: PlayerSession, order: CraftInput) =>
    submitOperation('craft-pack', responses.craftPack, session, order),

  collectionIndex: (session: PlayerSession, signal: AbortSignal, onChunk?: OnChunk) =>
    playerRequest(collectionReads.collectionIndex, session, '/api/collection/index', { signal, onChunk }),
  collection: (session: PlayerSession, signal: AbortSignal, { base, onChunk }: { base?: string; onChunk?: OnChunk }) =>
    playerRequest(collectionReads.collection, session, '/api/collection', {
      signal,
      onChunk,
      headers: base ? { [COLLECTION_BASE_HEADER]: base } : undefined,
    }),
  collectionSearch: (session: PlayerSession, query: string, signal?: AbortSignal) =>
    playerRequest(collectionReads.collectionSearch, session, '/api/collection/search', {
      method: 'POST',
      body: JSON.stringify({ query }),
      signal,
    }),
  cardDetail: (session: PlayerSession, cardId: string, signal?: AbortSignal) =>
    playerRequest(responses.cardDetail, session, `/api/collection/${encodeURIComponent(cardId)}/detail`, { signal }),
  toggleFavorite: (session: PlayerSession, cardId: string, favorite: boolean) =>
    playerRequest(responses.toggleFavorite, session, `/api/collection/${encodeURIComponent(cardId)}/favorite`, {
      method: 'PATCH',
      body: JSON.stringify({ favorite, expectedUserUin: session.uin }),
    }),

  leaderboard: (session: PlayerSession, type: LeaderboardType, signal?: AbortSignal) =>
    playerRequest(responses.leaderboard, session, `/api/social/leaderboard?type=${type}`, { signal }),
  recentFeed: (session: PlayerSession, signal?: AbortSignal) =>
    playerRequest(responses.recentFeed, session, '/api/social/feed/recent', { signal }),

  gifts: (session: PlayerSession, signal?: AbortSignal) =>
    playerRequest(responses.gifts, session, '/api/gifts', { signal }),
  async giftEligibleCards(session: PlayerSession, signal: AbortSignal, previous?: ApiResponses['giftEligibleCards']) {
    const data = await playerRequest(collectionReads.giftEligibleCards, session, '/api/gifts/eligible', {
      signal,
      headers: previous ? { [GIFT_ELIGIBILITY_BASE_HEADER]: previous.revision } : undefined,
    });
    if ('cards' in data) return data;
    if (previous?.revision === data.retained) return previous;
    throw new ApiError('INVALID_RESPONSE', t('network.invalidResponse'), 200);
  },
  packGift: (session: PlayerSession, payload: PackGiftInput, requestId: string) =>
    postInventoryChange(
      'packGift',
      responses.packGift,
      session,
      '/api/gifts/pack',
      { intent: 'submit', ...payload },
      requestId,
    ),
  redeemGift: (session: PlayerSession, code: string) =>
    submitOperation('gift-redeem', responses.redeemGift, session, { code }),
  cancelGift: (session: PlayerSession, code: string) =>
    submitOperation('gift-cancel', responses.cancelGift, session, { code }),
};
