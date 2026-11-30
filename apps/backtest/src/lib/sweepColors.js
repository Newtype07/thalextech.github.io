import { interpolateRdBu, scaleDiverging, min, max, median, format, greatest, least } from 'd3';
import { mean, sampleStdDev } from './statistics.js';
import { formatPnlUsd } from './formatPnlUsd.js';

export const DEFAULT_SWEEP_COLOR = 'totalPnl';

export const SWEEP_COLOR_OPTIONS = [
  { value: DEFAULT_SWEEP_COLOR, label: 'Total P&L' }, { value: 'sharpe', label: 'Sharpe' },
  { value: 'medianPnl', label: 'Median P&L' },
  { value: 'volatility', label: 'Volatility' },
];

export function hasSweepObservations(row) {
  return row.observations == null
    ? Boolean(row.weeklyReturns?.some(cycle => Number.isFinite(cycle.pnl)))
    : row.observations > 0;
}

// Results are immutable. Each metric is evaluated on first use and then kept
// with its result; choosing Sharpe never sorts P&Ls to prepare other metrics.
export function withSweepMetrics(row) {
  if (row.sweepMetrics) return row;
  let values;
  const sample = () => values ??= (row.weeklyReturns || []).map(cycle => cycle.pnl).filter(Number.isFinite);
  const calculations = {
    sharpe: () => Number.isFinite(row.sharpe) && (Number.isFinite(row.cycles) ? row.cycles > 0 : sample().length > 0) ? row.sharpe : NaN,
    meanPnl: () => mean(sample()),
    medianPnl: () => {
      const sorted = sample().slice().sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
      return sorted.length ? sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2 : NaN;
    },
    winRate: () => sample().length ? sample().filter(value => value > 0).length / sample().length : NaN,
    volatility: () => sampleStdDev(sample()),
  };
  const sweepMetrics = {};
  for (const [key, calculate] of Object.entries(calculations)) {
    let ready = false, value;
    Object.defineProperty(sweepMetrics, key, { enumerable: true, get() {
      if (!ready) { value = calculate(); ready = true; }
      return value;
    } });
  }
  return { ...row, sweepMetrics };
}

// One palette per metric and immutable result snapshot. Chart redraws and the
// shared legend reuse it; new snapshots can be collected with their caches.
const paletteCache = new WeakMap();

export function sweepMetricValue(row, metric = DEFAULT_SWEEP_COLOR) {
  if (metric === 'totalPnl') return Number.isFinite(row?.pnl) ? row.pnl : NaN;
  return row ? (row.sweepMetrics ?? withSweepMetrics(row).sweepMetrics)[metric] : NaN;
}
export function formatSweepMetric(value, metric = DEFAULT_SWEEP_COLOR) {
  if (!Number.isFinite(value)) return '—';
  return metric === 'sharpe' ? format('.2f')(value) : metric === 'winRate' ? format('.0%')(value) : formatPnlUsd(value, { compact: true });
}

export function createSweepColors(rows, metric = DEFAULT_SWEEP_COLOR) {
  let cached = paletteCache.get(rows);
  if (!cached) { cached = new Map(); paletteCache.set(rows, cached); }
  if (cached.has(metric)) return cached.get(metric);
  const value = row => sweepMetricValue(row, metric);
  const lowerIsBetter = metric === 'volatility';
  const rank = lowerIsBetter ? least : greatest;
  const best = (items, result = item => item) => rank(items, item => {
    const score = value(result(item));
    return Number.isFinite(score) ? score : undefined;
  });
  const values = rows.map(value).filter(Number.isFinite);
  const lo = min(values) ?? 0, hi = max(values) ?? 0, mid = median(values) ?? 0;
  const rawScale = lo === hi ? () => '#c5cbd1' : scaleDiverging(t => interpolateRdBu(.12 + .76 * (lowerIsBetter ? 1 - t : t))).domain([lo, mid, hi]).clamp(true);
  const colors = new Map();
  const scale = number => {
    if (!colors.has(number)) colors.set(number, rawScale(number));
    return colors.get(number);
  };
  const span = hi - lo;
  const fill = row => {
    const v = value(row);
    if (!Number.isFinite(v)) return 0;
    if (span === 0) return 1;
    const t = (v - lo) / span;
    return lowerIsBetter ? 1 - t : t;
  };
  const palette = { lo, hi, value, scale, best, fill, label: SWEEP_COLOR_OPTIONS.find(option => option.value === metric)?.label ?? metric,
    color: row => Number.isFinite(value(row)) ? scale(value(row)) : '#353b44',
    format: row => formatSweepMetric(value(row), metric),
  };
  cached.set(metric, palette);
  return palette;
}
