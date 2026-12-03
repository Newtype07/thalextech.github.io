import test from "node:test";
import assert from "node:assert/strict";
import { scaleUtc } from "d3";
import { skewDateTicks, skewExtrema, skewExtremeSeries, skewTimeSeriesPath } from "./components/skew-curve.js";
import { historyWindow } from "./skew-timeseries.js";
const x = ts => ts * 100, y = skew => skew * 100;
test("display smoothing rounds interior observations, preserves endpoints and leaves source data untouched", () => {
  const points = Object.freeze([Object.freeze({ ts: 0, tenorDays: 30, skew: -0.03 }), Object.freeze({ ts: 1, tenorDays: 30, skew: 0 }), Object.freeze({ ts: 2, tenorDays: 30, skew: 0.05 })]);
  const path = skewTimeSeriesPath(points, x, y);
  assert.ok(path.startsWith("M0,-3"));
  assert.ok(path.includes("C"));
  assert.ok(!path.includes(",100,0C"), "interior corners are rounded rather than interpolated exactly");
  assert.ok(path.endsWith("200,5"));
  assert.equal(skewTimeSeriesPath(points, x, y, { smooth: false }), "M0,-3L100,0L200,5");
  assert.deepEqual(points.map(p => p.skew), [-0.03, 0, 0.05]);
});
test("outages are not bridged and isolated observations remain visible", () => {
  assert.equal(skewTimeSeriesPath([{ ts: 0, skew: 0 }, null, { ts: 2, skew: -0.05 }], x, y), "M-3,0h6M197,-5h6");
  assert.equal(skewTimeSeriesPath([], x, y), null);
});
test("the overlay takes each signed extreme across visible tenors and preserves gaps", () => {
  const timestamps = [0, 1, 2, 3, 4, 5];
  const series = [
    [-0.12, -0.02, 0.06, null, 0, 0.02],
    [-0.09, 0.04, 0.07, null, 0, -0.03],
    [null, 0.08, 0.04, null, 0, -0.06],
  ].map(values => ({ points: values.map((skew, ts) => skew === null ? null : { ts, skew }) }));
  const values = visible => skewExtremeSeries(timestamps, visible)
    .map(points => points.map(point => point?.skew ?? null));
  assert.deepEqual(values(series), [
    [-0.12, -0.02, null, null, null, -0.06],
    [null, 0.08, 0.07, null, null, 0.02],
  ]);
  assert.deepEqual(values(series.slice(0, 1)), [
    [-0.12, -0.02, null, null, null, null],
    [null, null, 0.06, null, null, 0.02],
  ]);
});
test("annotations pick only the window extremes across visible tenors and use observed values", () => {
  const points = [0, -0.2, -0.18, 0.04, -0.11, -0.08].map((skew, ts) => ({ ts, skew, tenorDays: 7 }));
  const otherTenor = { ts: 1, skew: -0.19, tenorDays: 30 };
  assert.deepEqual(skewExtrema([...points, otherTenor]), { low: points[1], high: points[3] });
  assert.equal(skewExtrema([otherTenor, ...points.slice(2)]).low, otherTenor);
  const live = { ts: 6, skew: -0.22, tenorDays: 7, live: true };
  assert.equal(skewExtrema([...points, otherTenor, live]).low, live);
  assert.deepEqual(skewExtrema([points[0]]), { low: null, high: null });
  assert.deepEqual(skewExtrema([]), { low: null, high: null });
  const anchoredPath = skewTimeSeriesPath(points, x, y, { anchors: new Set([points[1], points[3]]) });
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
