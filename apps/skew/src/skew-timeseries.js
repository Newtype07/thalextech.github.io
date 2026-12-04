const HOUR = 3600;
const ZOOM_TARGET_INTERVALS = 42 * 24;
const SIX_HOURLY_CLOSES = { step: 6 * HOUR, sampling: "6-hourly closes" };
export const HISTORY_VIEWS = [
  { value: "1y", label: "1 year", months: 12, step: 24 * HOUR, sampling: "Daily closes" },
  { value: "6m", label: "6 months", months: 6, step: 24 * HOUR, sampling: "Daily closes" },
  { value: "3m", label: "3 months", months: 3, ...SIX_HOURLY_CLOSES },
  { value: "1m", label: "1 month", months: 1, step: 2 * HOUR, sampling: "2-hourly closes" },
  { value: "1w", label: "1 week", days: 7, step: HOUR, sampling: "Hourly closes" },
];

export function historyWindow(view, asOf) {
  const spec = HISTORY_VIEWS.find(item => item.value === view);
  if (!spec) throw new Error(`Unknown history view: ${view}`);
  if (!Number.isFinite(asOf)) return { ...spec, timestamps: [], from: null, to: null };
  const to = Math.floor(asOf / HOUR) * HOUR;
  const regularClose = Math.floor(to / spec.step) * spec.step;
  const date = new Date(regularClose * 1000), day = date.getUTCDate();
  if (spec.months) {
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - spec.months);
    const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(day, lastDay));
  } else date.setUTCDate(day - spec.days);
  const from = date.getTime() / 1000;
  const timestamps = Array.from({ length: Math.round((regularClose - from) / spec.step) + 1 }, (_, i) => from + i * spec.step);
  if (to > regularClose) timestamps.push(to);
  return { ...spec, timestamps, from, to };
}

export function indexPriceWindow(window) {
  if (window.value !== "1y" || !window.timestamps.length) return window;
  const { step, sampling } = SIX_HOURLY_CLOSES;
  const timestamps = Array.from({ length: Math.floor((window.to - window.from) / step) + 1 },
    (_, i) => window.from + i * step);
  if (window.to > timestamps.at(-1)) timestamps.push(window.to);
  return { ...window, step, sampling, timestamps };
}

export function zoomHistoryWindow(range, overview, asOf) {
  const from = Math.max(overview.from, Math.floor(range[0] / HOUR) * HOUR);
  const to = Math.min(asOf, Math.ceil(range[1] / HOUR) * HOUR);
  // Keep broad selections readable while tightening the overview cadence.
  const steps = [HOUR, 2 * HOUR, 6 * HOUR].filter(step => step === HOUR || step < overview.step);
  const step = steps.find(step => (to - from) / step <= ZOOM_TARGET_INTERVALS) ?? steps.at(-1);
  const first = Math.ceil(from / step) * step;
  const timestamps = Array.from({ length: Math.floor((to - first) / step) + 1 }, (_, i) => first + i * step);
  if (overview.to >= from && overview.to <= to && overview.to > timestamps.at(-1)) timestamps.push(overview.to);
  return { from, to, step, timestamps, sampling: HISTORY_VIEWS.find(view => view.step === step).sampling };
}

// A sampled archive can appear before the detail data. Keep its actual cadence
// until a finer close arrives, without filling gaps on either grid.
export function availableSamplingWindow(zoom, overview, observedTimestamps) {
  if (zoom.step >= overview.step) return zoom;
  const timestamps = overview.timestamps.filter(ts => ts >= zoom.from && ts <= zoom.to);
  const coarse = new Set(timestamps);
  if (!timestamps.some(ts => observedTimestamps.has(ts))
    || zoom.timestamps.some(ts => !coarse.has(ts) && observedTimestamps.has(ts))) return zoom;
  return { ...zoom, timestamps, step: overview.step, sampling: overview.sampling };
}

export function mergeSkewHistory(prepared, additions) {
  const points = new Map(prepared.map(p => [`${p.ts}:${p.tenorDays}`, p]));
  for (const p of additions) points.set(`${p.ts}:${p.tenorDays}`, p);
  return [...points.values()].sort((a, b) => a.ts - b.ts || a.tenorDays - b.tenorDays);
}

// Project fixed-tenor observations onto a common UTC schedule, one series per
// tenor. Preserve real missing closes explicitly; never borrow a nearby hour.
export function buildSkewTimeSeries({ history, current = [], tenors, asOf, view = "3m", window = historyWindow(view, asOf) }) {
  if (!window.timestamps.length) return { timestamps: [], series: [], from: null, to: null };
  const timestamps = [...window.timestamps], latestClose = timestamps.at(-1);
  const scheduled = new Set(timestamps), selected = new Set(tenors);
  const byTenor = new Map(tenors.map(tenor => [tenor, new Map()]));
  for (const point of history)
    if (selected.has(point.tenorDays) && scheduled.has(point.ts) && Number.isFinite(point.skew))
      byTenor.get(point.tenorDays).set(point.ts, point);
  const live = new Map(current.filter(p => selected.has(p.tenorDays) && Number.isFinite(p.skew)).map(p => [p.tenorDays, p]));
  const appendLive = live.size > 0 && asOf > latestClose;
  if (appendLive) timestamps.push(asOf);
  const series = tenors.map(tenorDays => {
    const points = timestamps.map(ts => byTenor.get(tenorDays).get(ts) ?? null);
    if (live.has(tenorDays)) points[points.length - 1] = { ...live.get(tenorDays), ts: asOf, live: true };
    return { tenorDays, points };
  });
  return { timestamps, series, from: window.from, to: Math.max(window.to, timestamps.at(-1)) };
}
