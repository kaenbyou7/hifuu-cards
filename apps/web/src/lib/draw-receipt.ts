import {
  BASE_REGEN_CAP,
  MAX_PACKS_PER_OPEN,
  OpenPackInputSchema,
  ReceiptParamsSchema,
  type OpenPackInput,
  type OpenPackResponse,
} from '@hifuu/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { t } from '../i18n/index.js';
import { formatAchievementRewards, formatLevelRewards } from '../i18n/presentation.js';
import { api, ApiError } from './api.js';
import { createSubmission, usePendingSubmission, type Submission } from './pending-submission.js';
import { usePageFeedback, usePlayerSession } from './player-session.js';
import { meKey } from './queries.js';
import { saveTabState } from './tab-state.js';

export type DrawReport = OpenPackResponse & { enclosures?: number; partial?: boolean };

function combine(parts: OpenPackResponse[]): DrawReport | null {
  const final = parts.at(-1);
  if (
    !final ||
    parts.some(
      (part) =>
        part.packId !== final.packId ||
        part.composition !== final.composition ||
        part.keyword !== final.keyword ||
        part.user.catalogRevision !== final.user.catalogRevision,
    )
  )
    return null;
  if (parts.length === 1) return final;
  const total = (field: 'packsOpened' | 'levelsGained' | 'levelShardsGained' | 'chestsGained') =>
    parts.reduce((sum, part) => sum + part[field], 0);
  return {
    ...final,
    packsOpened: total('packsOpened'),
    levelsGained: total('levelsGained'),
    levelShardsGained: total('levelShardsGained'),
    chestsGained: total('chestsGained'),
    cards: parts.flatMap((p) => p.cards),
    extras: parts.find((p) => p.extras)?.extras,
    unlockedAchievements: parts.flatMap((p) => p.unlockedAchievements),
    reveals: final.reveals && parts.flatMap((p) => p.reveals ?? []),
    enclosures: parts.filter((p) => p.enclosure).length,
  };
}

function readBookmark(key: string) {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    return (
      ReceiptParamsSchema.shape.requestId
        .array()
        .min(1)
        .max(Math.ceil(BASE_REGEN_CAP / MAX_PACKS_PER_OPEN))
        .safeParse(value).data ?? null
    );
  } catch {
    return null;
  }
}

// The last confirmed receipt is only a read bookmark. An outstanding request
// has a separate identity and must never be manufactured by replaying a view.
export function usePackDraw(meUpdatedAt: number) {
  const player = usePlayerSession();
  const qc = useQueryClient();
  const { notify, isVisible } = usePageFeedback();
  const lock = useRef(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [working, setWorking] = useState(false);
  const [stockBefore, setStockBefore] = useState(-1);
  const bookmarkKey = `hifuu_last_draw_v2:${player.uin}`;
  const [bookmark, setBookmark] = useState(() => readBookmark(bookmarkKey));
  const [last, setLast] = useState<DrawReport | null>(null);
  const { pending, submit, clear } = usePendingSubmission<OpenPackInput>(
    `hifuu_draw_pending_v1:${player.uin}`,
    (input) => OpenPackInputSchema.safeParse(input).success,
  );
  const awaitingStock = meUpdatedAt <= stockBefore;

  function remember(ids: string[], result: DrawReport, recovered: boolean) {
    if (!player.isCurrent() || result.user.uin !== player.uin) return;
    setStockBefore(qc.getQueryState(meKey)?.dataUpdatedAt ?? meUpdatedAt);
    setLast(result);
    setBookmark(ids);
    saveTabState(bookmarkKey, ids, false);
    const message = t('draw.cardCount', { count: result.cards.length });
    player.results.add(message);
    if (result.enclosures) player.results.add(t('draw.enclosures', { count: result.enclosures }));
    else if (result.enclosure) player.results.add(t('draw.enclosure'));
    if (recovered) notify(message);
    if (result.levelsGained > 0) player.results.add(formatLevelRewards(result));
    if (result.unlockedAchievements.length) {
      player.results.add(formatAchievementRewards(result.unlockedAchievements));
    }
    void player.refresh(result.extras ? 'drawWithReply' : 'draw');
  }

  async function send(request: Submission<OpenPackInput>, recovered: boolean, total = request.input.count) {
    if (lock.current || !player.isCurrent()) return null;
    lock.current = true;
    setWorking(true);
    const parts: OpenPackResponse[] = [];
    const ids: string[] = [];
    let done = 0;
    function finish() {
      const report = combine(parts);
      if (!report) return null;
      if (done < total) report.partial = true;
      remember(ids, report, recovered);
      return report;
    }
    try {
      let chunk = request;
      for (;;) {
        if (total > MAX_PACKS_PER_OPEN) setProgress({ done, total });
        // oxlint-disable-next-line no-await-in-loop -- Never spend the next batch until this receipt is confirmed.
        const result = await submit(chunk, ({ input, requestId }) => api.openPack(player, input, requestId));
        if (!player.isCurrent()) return null;
        // A publication between requests starts a separate receipt.
        if (parts.length && parts[0]?.user.catalogRevision !== result.user.catalogRevision) {
          finish();
          remember([chunk.requestId], result, false);
          return result;
        }
        parts.push(result);
        ids.push(chunk.requestId);
        done += result.packsOpened;
        if (done >= total || !isVisible() || !navigator.onLine) break;
        // Persist only confirmed IDs. No refresh, effect or receipt lookup
        // can ever initiate the next chunk after a tab closes.
        saveTabState(bookmarkKey, ids, false);
        chunk = createSubmission({ ...request.input, count: Math.min(MAX_PACKS_PER_OPEN, total - done) });
      }
      return finish();
    } catch (error) {
      if (!player.isCurrent()) return null;
      if (error instanceof ApiError && error.status === 0 && recovered) throw error;
      if (!(error instanceof ApiError && error.code === 'OPERATION_UNCONFIRMED')) {
        notify(error instanceof ApiError ? error.message : t('draw.failed'));
        if (error instanceof ApiError && error.status !== 0) {
          void player.refresh('draw');
          void qc.invalidateQueries({ queryKey: player.keys.packs });
        }
      }
      return finish();
    } finally {
      setProgress(undefined);
      lock.current = false;
      if (player.isCurrent()) setWorking(false);
    }
  }

  return {
    working,
    progress,
    awaitingStock,
    canReplay: Boolean(bookmark),
    async open(input: OpenPackInput) {
      if (pending || awaitingStock || lock.current || !player.isCurrent()) return null;
      if (input.count > BASE_REGEN_CAP) return null;
      return send(createSubmission({ ...input, count: Math.min(input.count, MAX_PACKS_PER_OPEN) }), false, input.count);
    },
    async replay() {
      if (lock.current || !bookmark || !player.isCurrent()) return null;
      if (last) return last;
      lock.current = true;
      setWorking(true);
      try {
        const parts: OpenPackResponse[] = [];
        for (const requestId of bookmark) {
          // oxlint-disable-next-line no-await-in-loop -- Decode one large receipt at a time and stop on expiry.
          const receipt = await api.receipt(player, 'open-pack', requestId);
          if (!player.isCurrent()) return null;
          if (receipt.status !== 'committed' || receipt.result.user.uin !== player.uin) break;
          parts.push(receipt.result);
        }
        const report = combine(parts);
        if (!report || parts.length !== bookmark.length) {
          saveTabState(bookmarkKey, null, false);
          setBookmark(null);
          notify(t('draw.expired'));
          return null;
        }
        setLast(report);
        return report;
      } catch (error) {
        notify(error instanceof ApiError ? error.message : t('receipt.lookupFailed'));
        return null;
      } finally {
        lock.current = false;
        if (player.isCurrent()) setWorking(false);
      }
    },
    receipt: pending && {
      pending,
      async lookup() {
        const receipt = await api.receipt(player, 'open-pack', pending.requestId);
        if (!player.isCurrent() || receipt.status === 'unknown') return false;
        clear();
        remember([pending.requestId], receipt.result, true);
        return true;
      },
      async resubmit() {
        await send(pending, true);
      },
      dismiss() {
        clear();
        void player.refresh('draw');
      },
    },
  };
}
