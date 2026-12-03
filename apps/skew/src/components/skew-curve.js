import { curveBasis, curveLinear, greatest, least, line, utcDay, utcFormat, utcMonday, utcMonth } from "d3";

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

export function skewExtremeSeries(timestamps, visible) {
  const lows = [], highs = [];
  for (const i of timestamps.keys()) {
    let low = null, high = null;
    for (const series of visible) {
      const point = series.points[i];
      if (!point) continue;
      if (point.skew < (low?.skew ?? 0)) low = point;
      if (point.skew > (high?.skew ?? 0)) high = point;
    }
    lows.push(low);
    highs.push(high);
  }
  return [lows, highs];
}

export function skewExtrema(points) {
  const low = least(points, point => point.skew);
  const high = greatest(points, point => point.skew);
  return low?.skew === high?.skew ? { low: null, high: null } : { low, high };
}

export function skewTimeSeriesPath(points, x, y, { anchors, smooth = true } = {}) {
  const path = line().x(p => x(p.ts)).y(p => y(p.skew)).curve(smooth ? curveBasis : curveLinear);
  const paths = [];
  let run = [];
  for (const point of [...points, null]) {
    if (point) run.push(point);
    else if (run.length) {
      if (run.length === 1) paths.push(`M${x(run[0].ts) - 3},${y(run[0].skew)}h6`);
      else if (!smooth || !anchors?.size) paths.push(path(run));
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
