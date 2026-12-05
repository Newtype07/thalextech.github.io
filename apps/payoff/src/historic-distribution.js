// Daily terminal samples of the current payoff. Each sample applies a past
// index move of `horizonSeconds` to today's forward, then reads expiry P&L.
export function historicPayoffDistribution({
  rows,
  forward,
  horizonSeconds,
  rangeStart,
  rangeEnd,
  valueAt,
  stepSeconds = 86_400,
} = {}) {
  const empty = { count: 0, winRate: null, meanPnl: null };
  if (!Array.isArray(rows) || !(forward > 0) || !(horizonSeconds > 0) ||
      !(stepSeconds > 0) || typeof valueAt !== "function" ||
      !Number.isFinite(rangeStart) || !Number.isFinite(rangeEnd) || rangeEnd < rangeStart) {
    return empty;
  }

  const closeByTs = new Map();
  for (const row of rows) {
    if (Number.isFinite(row?.ts) && Number.isFinite(row?.close) && row.close > 0) {
      closeByTs.set(row.ts, row.close);
    }
  }

  const pnls = [];
  let nextStart = -Infinity;
  for (const ts of [...closeByTs.keys()].sort((a, b) => a - b)) {
    if (ts < rangeStart || ts < nextStart || ts + horizonSeconds > rangeEnd) continue;
    const endClose = closeByTs.get(ts + horizonSeconds);
    if (!Number.isFinite(endClose)) continue;
    pnls.push(valueAt(forward * (endClose / closeByTs.get(ts))));
    nextStart = ts + stepSeconds;
  }

  if (!pnls.length) return empty;
  const wins = pnls.filter((pnl) => pnl > 0).length;
  return {
    count: pnls.length,
    winRate: wins / pnls.length,
    meanPnl: pnls.reduce((sum, pnl) => sum + pnl, 0) / pnls.length,
  };
}
