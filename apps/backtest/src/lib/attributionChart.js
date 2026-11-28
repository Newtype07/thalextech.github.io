// Default attribution series: entry-IV. Gamma–theta and hedge drift use σ_entry
// (sticky strike, per leg) for the whole cycle, and the gap between the quoted
// mark and the entry-IV model price is booked as IV mark-to-market. For every
// completed cycle held to expiry the IV MtM bucket collapses to zero, so a
// non-zero cumulative IV MtM is a leak check, not a risk line.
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

export function visibleAttributionPanels(cycles) {
  const panels = ATTRIBUTION_PANELS;
  return panels.filter(panel => cycles.some(row => Number.isFinite(row[panel.key]) && Math.abs(row[panel.key]) > 1e-7));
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

// Accumulate complete weeks after sorting; unavailable ordering metrics stay at
// the right and still contribute to the final portfolio totals.
export function buildOrderedCumulativeAttribution(cycles, order) {
  const key = order === "time" ? "exitTs" : ATTRIBUTION_ORDERS.find(option => option.value === order)?.key;
  const ordered = orderAttributionCycles(cycles, order);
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
    const visible = points.some(point => Math.abs(point.value) > 1e-7)
      && !(key === 'cumulativeIvMtmPnlUsd' && Math.abs(points.at(-1)?.value) < .01 * Math.abs(total));
    return { key, points, visible };
  });
}
