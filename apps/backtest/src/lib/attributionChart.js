import { utcDayTs } from "./dailyPnl.js";

// Entry-IV attribution holds each leg's IV fixed at entry for gamma–theta and
// delta. The difference from the observed mark goes to IV mark-to-market. The
// difference vanishes when the leg settles to intrinsic value at expiry.
const VOLATILITY_PNL_CUTOFF = 0.01;
const PNL_TOLERANCE_USD = 1e-7;

export const deltaPnlLabel = hedgeEnabled => hedgeEnabled ? "Hedge drift" : "Delta P&L";

export function isMaterialVolatilityPnl(volatilityPnlUsd, totalPnlUsd) {
  return Number.isFinite(volatilityPnlUsd) && Number.isFinite(totalPnlUsd)
    && Math.abs(volatilityPnlUsd) > PNL_TOLERANCE_USD
    && Math.abs(volatilityPnlUsd) >= VOLATILITY_PNL_CUTOFF * Math.abs(totalPnlUsd);
}

const CUMULATIVE_ATTRIBUTION_FIELDS = [
  ["gammaThetaEntryIvPnlUsd", "cumulativeGammaThetaEntryIvPnlUsd"],
  ["netDeltaEntryIvPnlUsd", "cumulativeNetDeltaEntryIvPnlUsd"],
  ["ivMtmPnlUsd", "cumulativeIvMtmPnlUsd"],
  ["totalPnlUsd", "cumulativeTotalPnlUsd"],
];

export const ATTRIBUTION_PANELS = [
  { key: "gammaThetaEntryIvPnlUsd", label: "Gamma–theta" },
  { key: "netDeltaEntryIvPnlUsd", label: "Hedge drift" },
  { key: "ivMtmPnlUsd", label: "IV mark-to-market" },
];

// The prevailing-IV waterfall remains available for the mark-to-market view
// on open cycles; completed cycles share the same total P&L.
export const PREVAILING_ATTRIBUTION_PANELS = [
  { key: "gammaThetaPnlUsd", label: "Gamma–theta (prevailing IV)" },
  { key: "netDeltaPnlUsd", label: "Hedge drift (prevailing IV)" },
  { key: "vegaPnlUsd", label: "Vega" },
];

export function buildAttributionChart(rows, cycles, notionalUsd) {
  const timeline = rows.filter(row => Number.isFinite(row.ts) && Number.isFinite(row.indexPrice) && row.indexPrice > 0)
    .slice().sort((a, b) => a.ts - b.ts);
  const initialSpot = timeline[0]?.indexPrice;
  const validNotional = Number.isFinite(notionalUsd) && notionalUsd > 0;
  return {
    timeline: timeline.map(row => ({
      ...row,
      underlyingIndex: row.indexPrice / initialSpot * 100,
      strategyIndex: validNotional && Number.isFinite(row.cumulativeTotalPnlUsd)
        ? 100 + row.cumulativeTotalPnlUsd / notionalUsd * 100 : NaN,
    })),
    cycles: cycles.filter(row => Number.isFinite(row.entryTs) && Number.isFinite(row.exitTs) && Number.isFinite(row.totalPnlUsd))
      .slice().sort((a, b) => a.entryTs - b.entryTs).map(row => ({
        ...row, entryTime: new Date(row.entryTs * 1000), exitTime: new Date(row.exitTs * 1000),
      })),
  };
}

export function visibleAttributionPanels(cycles, hedgeEnabled = true) {
  return ATTRIBUTION_PANELS.filter(panel => cycles.some(row =>
    Number.isFinite(row[panel.key]) && Math.abs(row[panel.key]) > PNL_TOLERANCE_USD))
    .map(panel => panel.key === "netDeltaEntryIvPnlUsd" ? { ...panel, label: deltaPnlLabel(hedgeEnabled) } : panel);
}

export const ATTRIBUTION_ORDERS = [
  { value: "time", label: "Time" },
  { value: "underlying", label: "Move", key: "underlyingMove", extremes: ["Biggest fall", "Biggest rise"] },
  { value: "iv_rv", label: "IV − RV", key: "ivRvSpread", extremes: ["Lowest IV − RV", "Highest IV − RV"] },
];

export function enrichAttributionCycles(cycles, sourceCycles) {
  const source = new Map(sourceCycles.map(row => [`${row.entryTs}|${row.exitTs}`, row]));
  return cycles.map(row => {
    const market = source.get(`${row.entryTs}|${row.exitTs}`);
    const vols = (market?.legs || []).map(leg => leg.entryImpliedVol).filter(Number.isFinite);
    const averageIv = vols.length && vols.length === market.legs.length ? vols.reduce((sum, v) => sum + (v > 3 ? v / 100 : v), 0) / vols.length : NaN;
    return {
      ...row,
      averageEntryIv: averageIv,
      entryGap: averageIv - (market?.trailingSevenDayRealizedVol ?? NaN),
      underlyingMove: Number.isFinite(market?.entryIndexPrice) && market.entryIndexPrice > 0 && Number.isFinite(market.exitIndexPrice)
        ? market.exitIndexPrice / market.entryIndexPrice - 1 : NaN,
      ivRvSpread: Number.isFinite(averageIv) && Number.isFinite(market?.sampledRealizedVol)
        ? averageIv - market.sampledRealizedVol : NaN,
    };
  });
}

export function orderAttributionCycles(cycles, order) {
  const key = ATTRIBUTION_ORDERS.find(option => option.value === order)?.key;
  return cycles.slice().sort((a, b) => {
    if (key) {
      const aValid = Number.isFinite(a[key]), bValid = Number.isFinite(b[key]);
      if (aValid !== bValid) return aValid ? -1 : 1;
      if (aValid && a[key] !== b[key]) return a[key] - b[key];
    }
    return a.entryTs - b.entryTs || a.exitTs - b.exitTs;
  });
}

// The portfolio timeline is chronological and cumulative. Keep the last
// observation per UTC day, including the final mark of a partial day.
export function buildDailyAttributionPoints(timeline) {
  const byDay = new Map();
  for (const row of timeline) {
    if (!Number.isFinite(row.ts) || !Number.isFinite(row.cumulativeTotalPnlUsd)) continue;
    const ts = utcDayTs(row.ts);
    byDay.set(ts, { ...row, ts });
  }
  const firstDay = byDay.keys().next().value;
  if (firstDay === undefined) return [];
  const zero = Object.fromEntries(CUMULATIVE_ATTRIBUTION_FIELDS.map(([, key]) => [key, 0]));
  return [{ ts: firstDay, ...zero }, ...byDay.values()];
}

// Accumulate complete cycles after sorting; unavailable ordering metrics stay at
// the right and still contribute to the final portfolio totals.
export function buildOrderedCumulativeAttribution(cycles, order) {
  const key = order === "time" ? "exitTs" : ATTRIBUTION_ORDERS.find(option => option.value === order)?.key;
  const ordered = orderAttributionCycles(cycles.filter(row =>
    Number.isFinite(row.entryTs) && Number.isFinite(row.exitTs) && Number.isFinite(row.totalPnlUsd)), order);
  if (!key || !ordered.length) return [];
  const sums = Object.fromEntries(CUMULATIVE_ATTRIBUTION_FIELDS.map(([, cumulative]) => [cumulative, 0]));
  const points = [{ rank: 0, ts: ordered[0].entryTs, axisValue: ordered[0][key], ...sums }];
  ordered.forEach((row, index) => {
    for (const [field, cumulative] of CUMULATIVE_ATTRIBUTION_FIELDS) {
      if (Number.isFinite(row[field])) sums[cumulative] += row[field];
    }
    points.push({ rank: index + 1, ts: row.exitTs, axisValue: row[key], ...sums });
  });
  return points;
}

// Group timeline rows into UTC day buckets, preserving order.
function groupByUtcDay(timeline) {
  const byDay = new Map();
  for (const row of timeline) {
    if (!Number.isFinite(row.ts)) continue;
    const dayTs = utcDayTs(row.ts);
    let bucket = byDay.get(dayTs);
    if (!bucket) { bucket = []; byDay.set(dayTs, bucket); }
    bucket.push(row);
  }
  return [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([ts, rows]) => ({ ts, rows }));
}

// Daily attribution with a per-day sort key. For "underlying" the key is each
// day's close-to-close return. For "iv_rv" it is the active cycle's entry IV
// minus the day's realized vol from intraday log returns. Daily P&L
// contributions come from differences of cumulative fields between consecutive
// calendar days.
export function buildOrderedDailyAttribution(timeline, cycles, order) {
  if (order === "time") return buildDailyAttributionPoints(timeline);
  const buckets = groupByUtcDay(timeline);
  if (!buckets.length) return [];
  const cycleSpans = (cycles || [])
    .filter(c => Number.isFinite(c.entryTs) && Number.isFinite(c.exitTs))
    .map(c => ({ entryTs: c.entryTs, exitTs: c.exitTs, iv: c.averageEntryIv }));
  const HOURS_PER_YEAR = 365 * 24;
  let previousCumulative = Object.fromEntries(CUMULATIVE_ATTRIBUTION_FIELDS.map(([, c]) => [c, 0]));
  const daily = buckets.map(({ ts, rows }) => {
    const first = rows[0];
    const last = rows.at(-1);
    const open = first?.indexPrice, close = last?.indexPrice;
    const dailyMove = Number.isFinite(open) && open > 0 && Number.isFinite(close) ? close / open - 1 : NaN;
    let realizedVol = NaN;
    if (rows.length > 1) {
      let sumSq = 0, samples = 0;
      for (let i = 1; i < rows.length; i++) {
        const a = rows[i - 1].indexPrice, b = rows[i].indexPrice;
        if (a > 0 && b > 0) { sumSq += Math.log(b / a) ** 2; samples++; }
      }
      if (samples > 0) realizedVol = Math.sqrt(sumSq * (HOURS_PER_YEAR / samples));
    }
    const active = cycleSpans.find(s => s.entryTs <= last.ts && last.ts <= s.exitTs);
    const iv = active?.iv;
    const ivRvSpread = Number.isFinite(iv) && Number.isFinite(realizedVol) ? iv - realizedVol : NaN;
    const contributions = {};
    for (const [field, cumulative] of CUMULATIVE_ATTRIBUTION_FIELDS) {
      const now = Number.isFinite(last[cumulative]) ? last[cumulative] : previousCumulative[cumulative];
      contributions[field] = now - previousCumulative[cumulative];
      previousCumulative[cumulative] = now;
    }
    return { ts, dailyMove, ivRvSpread, contributions };
  });
  const key = order === "underlying" ? "dailyMove" : "ivRvSpread";
  const ordered = daily.slice().sort((a, b) => {
    const av = a[key], bv = b[key];
    const aValid = Number.isFinite(av), bValid = Number.isFinite(bv);
    if (aValid !== bValid) return aValid ? -1 : 1;
    if (aValid && av !== bv) return av - bv;
    return a.ts - b.ts;
  });
  const sums = Object.fromEntries(CUMULATIVE_ATTRIBUTION_FIELDS.map(([, c]) => [c, 0]));
  const points = [{ rank: 0, ts: ordered[0].ts, axisValue: ordered[0][key], ...sums }];
  ordered.forEach((day, index) => {
    for (const [field, cumulative] of CUMULATIVE_ATTRIBUTION_FIELDS) {
      sums[cumulative] += day.contributions[field];
    }
    points.push({ rank: index + 1, ts: day.ts, axisValue: day[key], ...sums });
  });
  return points;
}

// Composition bands add algebraically, including negative contributions.
// Hidden buckets retain their place in the sum rather than being reassigned.
export function buildAttributionComposition(timeline) {
  const total = timeline.at(-1)?.cumulativeTotalPnlUsd;
  const bases = timeline.map(() => 0);
  return CUMULATIVE_ATTRIBUTION_FIELDS.filter(([key]) => key !== 'totalPnlUsd').map(([, key]) => {
    const points = timeline.map((row, index) => {
      const value = Number.isFinite(row[key]) ? row[key] : 0;
      const base = bases[index];
      bases[index] += value;
      return { row, base, end: bases[index], value };
    });
    const visible = key === 'cumulativeIvMtmPnlUsd'
      ? isMaterialVolatilityPnl(points.at(-1)?.value, total)
      : points.some(point => Math.abs(point.value) > PNL_TOLERANCE_USD);
    return { key, points, visible };
  });
}
