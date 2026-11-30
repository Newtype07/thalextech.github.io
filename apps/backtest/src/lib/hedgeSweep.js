import { mean, sampleStdDev } from './statistics.js';

export const HEDGE_FREQUENCY_OPTIONS = [1, 2, 3, 4, 6, 8, 12, 24].map(value => ({ value, label: `${value}h` }));

export function buildHedgeSweep(rows) {
  return rows.map(row => {
    const mode = row.overrides?.hedgeMode ?? row.config?.hedgeMode;
    const tolerance = mode === 'tolerance';
    const threshold = mode === 'threshold';
    const parameter = tolerance ? 'hedgeDeltaTolerance' : threshold ? 'hedgeDeltaThreshold' : 'hedgeIntervalHours';
    const hedgeSetting = Number(row.overrides?.[parameter] ?? row.config?.[parameter]);
    const values = (row.weeklyReturns || []).map(cycle => cycle.pnl).filter(Number.isFinite);
    return {
      ...row,
      tolerance,
      threshold,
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
