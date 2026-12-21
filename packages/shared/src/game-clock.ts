// The archive and the market share a fixed UTC offset. Calendar values
// without a clock and clock-only dialogue labels never change zones.
const hours = 8;
export const ARCHIVE_UTC_OFFSET = `UTC+${hours}`;
export const ARCHIVE_TIME_ZONE = `+${String(hours).padStart(2, '0')}:00`;
const CST_OFFSET_MS = hours * 3600 * 1000;
export const MARKET_INTERVAL_MS = 24 * 3600 * 1000;

export function getMarketSlotInfo(nowMs = Date.now()) {
  const localMs = nowMs + CST_OFFSET_MS;
  const slotId = Math.floor(localMs / MARKET_INTERVAL_MS);
  const startsAt = slotId * MARKET_INTERVAL_MS - CST_OFFSET_MS;
  const endsAt = startsAt + MARKET_INTERVAL_MS;
  const daysSinceMonday = (new Date(localMs).getUTCDay() + 6) % 7;
  return {
    slotId,
    startsAt,
    endsAt,
    date: getCstDateString(nowMs),
    weekStart: getCstDateString(startsAt - daysSinceMonday * MARKET_INTERVAL_MS),
    secondsRemaining: Math.ceil((endsAt - nowMs) / 1000),
  };
}

/** Format a Unix millisecond timestamp as `YYYY-MM-DD` in CST (`UTC+8`). */
export function getCstDateString(nowMs = Date.now()): string {
  const cstMs = nowMs + CST_OFFSET_MS;
  return new Date(cstMs).toISOString().slice(0, 10);
}
