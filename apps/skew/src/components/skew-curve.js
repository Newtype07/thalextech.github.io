import { curveBasis, greatest, line, utcDay, utcFormat, utcMonday, utcMonth } from "d3";

// Colors are stable by tenor, independent of visible series or history window.
export const TENOR_COLORS = {
  7: "#f05b61", 14: "#eb7e99", 30: "#d18abd",
  60: "#ae94dc", 90: "#828fee", 180: "#4f8fff",
};
export const tenorLegendLabel = days => ({ 7: "1w", 14: "2w", 30: "1m", 60: "2m", 90: "3m", 180: "6m" })[days] || `${days}d`;

const dayLabel = utcFormat("%-d %b");
const monthYearLabel = utcFormat("%b '%y");
const dateTicks = {
  "1w": { interval: utcDay, format: dayLabel },
  "1m": { interval: utcMonday, format: dayLabel },
  "3m": { interval: utcMonth, format: utcFormat("%b") },
  "6m": { interval: utcMonth, format: monthYearLabel },
  "1y": { interval: utcMonth.every(2), format: monthYearLabel },
};
export const skewDateTicks = resolution => dateTicks[resolution] ?? dateTicks["3m"];

export function skewExtrema(points) {
  const lowestByTime = new Map();
  for (const point of points) {
    const lowest = lowestByTime.get(point.ts);
    if (!lowest || point.skew < lowest.skew) lowestByTime.set(point.ts, point);
  }
  const byTime = [...lowestByTime.values()].sort((a, b) => a.ts - b.ts);
  const high = greatest(points, point => point.skew);
  if (!byTime.some(point => point.skew < high?.skew)) return { lows: [], high: null };

  // Compare one low per timestamp so multiple tenors or adjacent observations
  // from the same trough do not take both annotations.
  const troughs = byTime.filter((point, index) => {
    const before = byTime[index - 1]?.skew ?? Infinity;
    const after = byTime[index + 1]?.skew ?? Infinity;
    return point.skew < high.skew && point.skew <= before && point.skew < after;
  }).sort((a, b) => a.skew - b.skew);
  const [deepest] = troughs;
  const separation = (byTime.at(-1).ts - byTime[0].ts) * 0.03;
  const second = troughs.find(point => Math.abs(point.ts - deepest.ts) > separation);
  const lows = second ? [deepest, second] : troughs.slice(0, 1);
  return { lows, high };
}

export function skewTimeSeriesPath(points, x, y, anchors) {
  // A cubic B-spline rounds short-lived corners within each uninterrupted run.
  // This is display smoothing only: source values, tooltips and ranks stay raw.
  const path = line().x(p => x(p.ts)).y(p => y(p.skew)).curve(curveBasis);
  const paths = [];
  let run = [];
  for (const point of [...points, null]) {
    if (point) run.push(point);
    else if (run.length) {
      if (run.length === 1) paths.push(`M${x(run[0].ts) - 3},${y(run[0].skew)}h6`);
      else {
        // Join the smoothed segments at annotated observations so the line
        // passes through the exact value shown by each marker.
        let start = 0;
        for (let i = 1; i < run.length - 1; i++) {
          if (!anchors?.has(run[i])) continue;
          paths.push(path(run.slice(start, i + 1)));
          start = i;
        }
        paths.push(path(run.slice(start)));
      }
      run = [];
    }
  }
  return paths.join("") || null;
}
