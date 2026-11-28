const CUMULATIVE_ATTRIBUTION_FIELDS = [
  ["gammaThetaPnlUsd", "cumulativeGammaThetaPnlUsd"],
  ["netDeltaPnlUsd", "cumulativeNetDeltaPnlUsd"],
  ["vegaPnlUsd", "cumulativeVegaPnlUsd"],
  ["totalPnlUsd", "cumulativeTotalPnlUsd"],
];

export const ATTRIBUTION_PANELS = [
  { key: "gammaThetaPnlUsd", label: "Gamma–theta" },
  { key: "netDeltaPnlUsd", label: "Hedge drift" },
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
  { value: "total", label: "P&L", key: "totalPnlUsd", extremes: ["Lowest P&L", "Highest P&L"] },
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

// Start both arms at neutral and add whole weeks while moving away from IV = RV.
// The left arm is a reverse cumulative sum, not a subtraction from the right.
export function buildNeutralIvRvAttribution(cycles) {
  const sorted = orderAttributionCycles(cycles, "iv_rv");
  const valid = sorted.filter(row => Number.isFinite(row.ivRvSpread));
  const unavailable = sorted.filter(row => !Number.isFinite(row.ivRvSpread));
  const negative = valid.filter(row => row.ivRvSpread < 0);
  const nonnegative = valid.filter(row => row.ivRvSpread >= 0);
  const zero = Object.fromEntries(CUMULATIVE_ATTRIBUTION_FIELDS.map(([, cumulative]) => [cumulative, 0]));
  const anchorRank = negative.length;
  const anchor = { rank: anchorRank, axisValue: 0, anchor: true, ...zero,
    ...Object.fromEntries(CUMULATIVE_ATTRIBUTION_FIELDS.map(([field]) => [field, 0])) };
  const left = [];
  const leftSums = { ...zero }, rightSums = { ...zero };
  for (let index = negative.length - 1; index >= 0; index--) {
    const row = negative[index];
    for (const [field, cumulative] of CUMULATIVE_ATTRIBUTION_FIELDS) {
      if (Number.isFinite(row[field])) leftSums[cumulative] += row[field];
    }
    left.push({ ...row, rank: index, axisValue: row.ivRvSpread, ...leftSums });
  }
  const right = nonnegative.map((row, index) => {
    for (const [field, cumulative] of CUMULATIVE_ATTRIBUTION_FIELDS) {
      if (Number.isFinite(row[field])) rightSums[cumulative] += row[field];
    }
    return { ...row, rank: anchorRank + index + 1, axisValue: row.ivRvSpread, ...rightSums };
  });
  return { points: [...left.reverse(), anchor, ...right], anchorRank,
    leftCount: negative.length, rightCount: nonnegative.length, unavailable };
}
