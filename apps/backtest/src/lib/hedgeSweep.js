import { mean, sampleStdDev } from './statistics.js';
import { quantileSorted } from 'd3';

export function buildHedgeSweep(rows) {
  return rows.map(row => {
    const tolerance = (row.overrides?.hedgeMode ?? row.config?.hedgeMode) === 'tolerance';
    const parameter = tolerance ? 'hedgeDeltaTolerance' : 'hedgeIntervalHours';
    const hedgeSetting = Number(row.overrides?.[parameter] ?? row.config?.[parameter]);
    const values = (row.weeklyReturns || []).map(cycle => cycle.pnl).filter(Number.isFinite);
    return {
      ...row,
      tolerance,
      hedgeSetting,
      meanPnl: mean(values),
      volatility: sampleStdDev(values),
      winRate: values.length ? values.filter(value => value > 0).length / values.length : NaN,
      observations: values.length,
    };
  }).filter(row => Number.isFinite(row.hedgeSetting) && row.hedgeSetting > 0)
    // Shorter intervals and tighter tolerances both imply more active hedging.
    .sort((a, b) => a.hedgeSetting - b.hedgeSetting);
}

export function buildHedgeBoxes(rows) {
  return buildHedgeSweep(rows).map(row => {
    const values = (row.weeklyReturns || []).map(cycle => cycle.pnl).filter(Number.isFinite).sort((a, b) => a - b);
    const p05 = quantileSorted(values, .05), p95 = quantileSorted(values, .95);
    return { ...row, values, p05, p95, q1: quantileSorted(values, .25), median: quantileSorted(values, .5), q3: quantileSorted(values, .75),
      outliers: values.filter(value => value < p05 || value > p95) };
  });
}
