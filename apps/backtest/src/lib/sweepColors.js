import { interpolateRdBu, scaleDiverging, min, max, median, format } from 'd3';
import { mean, sampleStdDev } from './statistics.js';
import { formatPnlUsd } from './formatPnlUsd.js';

export const SWEEP_COLOR_OPTIONS = [
  { value: 'sharpe', label: 'Sharpe' }, { value: 'meanPnl', label: 'Mean P&L' },
  { value: 'medianPnl', label: 'Median P&L' }, { value: 'winRate', label: 'Win rate' },
  { value: 'volatility', label: 'Volatility' },
];

export function withSweepMetrics(row) {
  const values = (row.weeklyReturns || []).map(cycle => cycle.pnl).filter(Number.isFinite);
  const sorted = values.slice().sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
  return { ...row, sweepMetrics: {
    sharpe: values.length && Number.isFinite(row.sharpe) ? row.sharpe : NaN,
    meanPnl: mean(values),
    medianPnl: values.length ? values.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2 : NaN,
    winRate: values.length ? values.filter(value => value > 0).length / values.length : NaN,
    volatility: sampleStdDev(values),
  } };
}

export function sweepMetricValue(row, metric = 'sharpe') {
  return row ? (row.sweepMetrics ?? withSweepMetrics(row).sweepMetrics)[metric] : NaN;
}
export function formatSweepMetric(value, metric = 'sharpe') {
  if (!Number.isFinite(value)) return '—';
  return metric === 'sharpe' ? format('.2f')(value) : metric === 'winRate' ? format('.0%')(value) : formatPnlUsd(value, { compact: true });
}

export function createSweepColors(rows, metric = 'sharpe') {
  const value = row => sweepMetricValue(row, metric);
  const values = rows.map(value).filter(Number.isFinite);
  const lo = min(values) ?? 0, hi = max(values) ?? 0, mid = median(values) ?? 0;
  const scale = lo === hi ? () => '#c5cbd1' : scaleDiverging(t => interpolateRdBu(.12 + .76 * (metric === 'volatility' ? 1 - t : t))).domain([lo, mid, hi]).clamp(true);
  return { lo, hi, value, scale, label: SWEEP_COLOR_OPTIONS.find(option => option.value === metric)?.label ?? metric,
    color: row => Number.isFinite(value(row)) ? scale(value(row)) : '#353b44',
    format: row => formatSweepMetric(value(row), metric),
  };
}
