import test from "node:test";
import assert from "node:assert/strict";
import { buildSkewTimeSeries, HISTORY_VIEWS, historyWindow, indexPriceWindow, mergeSkewHistory, zoomHistoryWindow, availableSamplingWindow } from "./skew-timeseries.js";
const HOUR = 3600, end = Date.UTC(2026, 9, 30, 19, 23) / 1000, tenors = [7, 30, 90, 180];
const point = (ts, tenorDays, skew = -0.04) => ({ ts, tenorDays, skew });
for (const { value, step } of HISTORY_VIEWS) {
  test(`${value} uses a bounded UTC schedule and one chronological line per tenor`, () => {
    const window = historyWindow(value, end);
    assert.ok(window.timestamps.length <= 373 && window.timestamps.length >= 160);
    assert.equal(window.to, Math.floor(end / HOUR) * HOUR);
    assert.ok(window.timestamps.slice(0, -1).every(ts => ts % step === 0));
    assert.equal(new Set(window.timestamps).size, window.timestamps.length);
    const history = window.timestamps.flatMap(ts => tenors.map(t => point(ts, t)));
    const result = buildSkewTimeSeries({ history, tenors, asOf: end, view: value });
    assert.equal(result.timestamps.length, window.timestamps.length);
    assert.equal(result.series.length, tenors.length);
    assert.equal(result.from, window.from); assert.equal(result.to, window.to);
    for (const series of result.series) {
      assert.ok(series.points.every(p => p.tenorDays === series.tenorDays));
      assert.deepEqual(series.points.map(p => p.ts), window.timestamps);
    }
  });
}
test("month/year windows use calendar boundaries, including end-of-month and leap years", () => {
  const march = Date.UTC(2026, 2, 31, 19) / 1000;
  assert.equal(historyWindow("1m", march).from, Date.UTC(2026, 1, 28, 18) / 1000);
  const leap = Date.UTC(2024, 1, 29, 12) / 1000;
  assert.equal(historyWindow("1y", leap).from, Date.UTC(2023, 1, 28) / 1000);
  assert.equal(historyWindow("1y", end).from, Date.UTC(2025, 9, 30) / 1000);
});
test("the one-year index uses six-hourly closes on the same UTC domain as daily skew", () => {
  const year = historyWindow("1y", end);
  const index = indexPriceWindow(year);
  assert.equal(year.step, 24 * HOUR);
  assert.equal(index.step, 6 * HOUR);
  assert.equal(index.from, year.from);
  assert.equal(index.to, year.to);
  assert.equal(index.timestamps.at(-1), year.to);
  assert.ok(index.timestamps.slice(0, -1).every(ts => ts % (6 * HOUR) === 0));
  assert.ok(year.timestamps.every(ts => index.timestamps.includes(ts)));
  const zoom = zoomHistoryWindow([year.from, year.from + 8 * HOUR], year, end);
  assert.equal(indexPriceWindow(zoom), zoom);
});
test("a brush selects finer closes in its date range while retaining unobserved slots", () => {
  const overview = historyWindow("1y", end);
  const from = overview.from + 8 * HOUR, to = from + 4 * HOUR;
  const window = zoomHistoryWindow([from + 100, to - 100], overview, end);
  assert.equal(window.step, HOUR);
  assert.deepEqual(window.timestamps, [from, from + HOUR, from + 2 * HOUR, from + 3 * HOUR, to]);
  const result = buildSkewTimeSeries({ history: [point(from + HOUR, 7)], tenors, asOf: end, window });
  assert.deepEqual(result.series[0].points.map(p => p?.ts ?? null), [null, from + HOUR, null, null, null]);
  assert.equal(result.from, from);
  assert.equal(result.to, to);
  const broad = zoomHistoryWindow([overview.from, overview.to], overview, end);
  assert.equal(broad.step, 6 * HOUR);
  assert.equal(broad.timestamps.at(-1), overview.to);
});
test("the January–February brush requests hourly detail and uses the daily grid while only daily closes are available", () => {
  const asOf = Date.UTC(2026, 11, 3, 18) / 1000;
  const from = Date.UTC(2026, 0, 21) / 1000, to = Date.UTC(2026, 1, 28) / 1000;
  const overview = historyWindow("1y", asOf);
  const zoom = zoomHistoryWindow([from, to], overview, asOf);
  assert.equal(zoom.step, HOUR);
  assert.equal(zoom.timestamps.length, (to - from) / HOUR + 1);
  const dailyCloses = new Set(overview.timestamps.filter(ts => ts >= from && ts <= to));
  const available = availableSamplingWindow(zoom, overview, dailyCloses);
  assert.equal(available.step, overview.step);
  assert.deepEqual(available.timestamps, [...dailyCloses]);
  assert.equal(available.from, from);
  assert.equal(available.to, to);
  dailyCloses.add(from + HOUR);
  assert.equal(availableSamplingWindow(zoom, overview, dailyCloses), zoom);
});
test("missing closes stay explicit and sampling never borrows a neighbouring hour", () => {
  const close = historyWindow("6m", end).to;
  const midnight = Math.floor(close / 86400) * 86400;
  const history = [point(close, 7, 0), point(close - HOUR, 30), point(midnight, 30), point(close, 90, NaN)];
  const result = buildSkewTimeSeries({ history, tenors, asOf: end, view: "6m" });
  assert.equal(result.series[0].points.at(-1).skew, 0);
  assert.equal(result.series[1].points.at(-1), null);
  assert.equal(result.series[1].points.at(-2).ts, midnight);
  assert.ok(result.series[2].points.every(p => p === null));
});
test("live marks append without changing cached history or duplicating an exact-close endpoint", () => {
  const close = historyWindow("1w", end).to;
  const historical = Object.freeze(point(close, 7, -0.04));
  const live = Object.freeze(point(end, 7, -0.03));
  const result = buildSkewTimeSeries({ history: [historical], current: [live], tenors, asOf: end, view: "1w" });
  assert.equal(result.series[0].points.at(-2), historical);
  assert.deepEqual(result.series[0].points.at(-1), { ...live, live: true });
  assert.equal(result.series[1].points.at(-1), null); assert.equal(live.live, undefined);
  const exact = buildSkewTimeSeries({ history: [historical], current: [point(close, 7, 0)], tenors, asOf: close, view: "1w" });
  assert.equal(exact.timestamps.length, 169); assert.equal(exact.series[0].points.at(-1).live, true);
});
test("merging prepared Parquet observations with API additions replaces matching keys without losing older history", () => {
  const old = Object.freeze(point(end - 365 * 86400, 30));
  const recent = point(end, 7, -0.03), corrected = point(end, 7, -0.04);
  const merged = mergeSkewHistory([recent, old], [corrected, point(end, 30)]);
  assert.equal(merged.length, 3); assert.equal(merged[0], old); assert.equal(merged[1], corrected);
  assert.equal(recent.skew, -0.03);
});
test("invalid views and empty reference times are handled explicitly", () => {
  assert.deepEqual(buildSkewTimeSeries({ history: [], tenors, asOf: null }), { timestamps: [], series: [], from: null, to: null });
  assert.throws(() => historyWindow("invalid", end), /Unknown history view/);
});
