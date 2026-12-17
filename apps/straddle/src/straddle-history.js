import { fetchIndexHistoryInChunks } from "../../../lib/indexHistory.js";
import { fetchIndexHistory, fetchMarkHistory } from "../../../lib/thalex.js";

const HOUR = 3600;
const DAY = 24 * HOUR;
const FOUR_HOURS = 4 * HOUR;
export const MAX_STRADDLE_LOOKBACK_SECONDS = 730 * DAY;

export function automaticPnlLookbackFor(secondsToExpiry) {
  const days = Number.isFinite(secondsToExpiry) ? Math.ceil(2 * secondsToExpiry / DAY) : 2;
  return Math.min(MAX_STRADDLE_LOOKBACK_SECONDS, Math.max(2, days) * DAY);
}

export function automaticResolutionFor(span) {
  if (span <= 2 * DAY) return "60";
  if (span <= 7 * DAY) return "300";
  if (span <= 30 * DAY) return "900";
  if (span <= 180 * DAY) return "3600";
  if (span <= 366 * DAY) return "14400";
  return "86400";
}

// Each aggregate is dated at its final hourly bar, matching the underlying
// index and option closes used for the P&L calculation.
export function aggregateFourHourHistory(rows, fields) {
  const byTime = new Map(rows.map(row => [row.ts, row]));
  return rows.flatMap(close => {
    if ((close.ts + HOUR) % FOUR_HOURS !== 0) return [];
    const bucket = [3, 2, 1, 0].map(offset => byTime.get(close.ts - offset * HOUR));
    if (bucket.some(row => !row)) return [];
    const combined = { ...close };
    for (const field of fields) {
      combined[`${field}_open`] = bucket[0][`${field}_open`];
      for (const [suffix, extreme] of [["high", Math.max], ["low", Math.min]]) {
        const key = `${field}_${suffix}`;
        const values = bucket.map(row => row[key]);
        combined[key] = values.every(Number.isFinite) ? extreme(...values) : null;
      }
    }
    return [combined];
  });
}

async function fetchHistory(params, fetchPage, active, fields, paginate) {
  const fetchActive = page => active() ? fetchPage(page) : [];
  if (params.resolution !== "4h") {
    return paginate ? fetchIndexHistoryInChunks(params, fetchActive) : fetchActive(params);
  }
  const rows = await fetchIndexHistoryInChunks({
    ...params, resolution: "1h", from: params.from - 3 * HOUR, to: params.to + 1, count: params.count * 4,
  }, fetchActive);
  return aggregateFourHourHistory(rows, fields);
}

export const fetchStraddleIndexHistory = (params, active) =>
  fetchHistory(params, fetchIndexHistory, active, ["index_price"], true);

export const fetchStraddleMarkHistory = (params, active, paginate) =>
  fetchHistory(params, fetchMarkHistory, active, ["mark_price", "iv"], paginate);
