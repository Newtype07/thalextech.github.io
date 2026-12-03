import test from "node:test";
import assert from "node:assert/strict";
import { scaleUtc } from "d3";
import { skewDateTicks, skewExtrema, skewTimeSeriesPath } from "./components/skew-curve.js";
import { historyWindow } from "./skew-timeseries.js";
const x = ts => ts * 100, y = skew => skew * 100;
test("display smoothing rounds interior observations, preserves endpoints and leaves source data untouched", () => {
  const points = Object.freeze([Object.freeze({ ts: 0, tenorDays: 30, skew: -0.03 }), Object.freeze({ ts: 1, tenorDays: 30, skew: 0 }), Object.freeze({ ts: 2, tenorDays: 30, skew: 0.05 })]);
  const path = skewTimeSeriesPath(points, x, y);
  assert.ok(path.startsWith("M0,-3"));
  assert.ok(path.includes("C"));
  assert.ok(!path.includes(",100,0C"), "interior corners are rounded rather than interpolated exactly");
  assert.ok(path.endsWith("200,5"));
  assert.deepEqual(points.map(p => p.skew), [-0.03, 0, 0.05]);
});
test("outages are not bridged and isolated observations remain visible", () => {
  assert.equal(skewTimeSeriesPath([{ ts: 0, skew: 0 }, null, { ts: 2, skew: -0.05 }], x, y), "M-3,0h6M197,-5h6");
  assert.equal(skewTimeSeriesPath([], x, y), null);
});
test("annotations pick distinct troughs across visible tenors and use observed values", () => {
  const points = [0, -0.2, -0.18, 0.04, -0.11, -0.08].map((skew, ts) => ({ ts, skew, tenorDays: 7 }));
  const otherTenor = { ts: 1, skew: -0.19, tenorDays: 30 };
  assert.deepEqual(skewExtrema([...points, otherTenor]), { lows: [points[1], points[4]], high: points[3] });
  const live = { ts: 6, skew: -0.22, tenorDays: 7, live: true };
  assert.deepEqual(skewExtrema([...points, otherTenor, live]).lows, [live, points[1]]);
  assert.deepEqual(skewExtrema([points[0]]), { lows: [], high: null });
  const nearbyTroughs = [[0, 0], [1, -0.2], [2, -0.15], [3, -0.19], [40, -0.1], [70, -0.13], [100, 0.03]]
    .map(([ts, skew]) => ({ ts, skew }));
  assert.deepEqual(skewExtrema(nearbyTroughs).lows.map(point => point.ts), [1, 70]);
  const anchoredPath = skewTimeSeriesPath(points, x, y, new Set([points[1], points[3]]));
  assert.match(anchoredPath, /100,-20M100,-20/);
  assert.match(anchoredPath, /300,4M300,4/);
});
test("date labels follow the UTC calendar interval for each history window", () => {
  const asOf = Date.UTC(2026, 11, 3, 10) / 1000;
  const expected = {
    "1w": ["27 Nov", "28 Nov", "29 Nov", "30 Nov", "1 Dec", "2 Dec", "3 Dec"],
    "1m": ["9 Nov", "16 Nov", "23 Nov", "30 Nov"],
    "3m": ["Oct", "Nov", "Dec"],
    "6m": ["Jul '26", "Aug '26", "Sep '26", "Oct '26", "Nov '26", "Dec '26"],
    "1y": ["Jan '26", "Mar '26", "May '26", "Jul '26", "Sep '26", "Nov '26"],
  };
  for (const [resolution, labels] of Object.entries(expected)) {
    const { from, to } = historyWindow(resolution, asOf);
    const x = scaleUtc([from * 1000, to * 1000], [24, 336]);
    const { interval, format } = skewDateTicks(resolution);
    assert.deepEqual(x.ticks(interval).map(format), labels, resolution);
  }
});
