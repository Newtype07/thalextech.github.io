import assert from "node:assert/strict";
import test from "node:test";
import { historicPayoffDistribution } from "./historic-distribution.js";

const DAY = 86_400;
const rows = [100, 110, 90, 120].map((close, index) => ({ ts: index * DAY, close }));
const valueAt = (price) => price - 100;

test("scores every complete daily window inside the range", () => {
  const summary = historicPayoffDistribution({
    rows, forward: 100, horizonSeconds: DAY, rangeStart: 0, rangeEnd: 3 * DAY, valueAt,
  });
  const pnls = [110, 100 * 90 / 110, 100 * 120 / 90].map((price) => price - 100);
  assert.equal(summary.count, 3);
  assert.equal(summary.winRate, 2 / 3);
  assert.ok(Math.abs(summary.meanPnl - pnls.reduce((sum, pnl) => sum + pnl, 0) / 3) < 1e-9);
});

test("drops windows that finish after the selected period", () => {
  const summary = historicPayoffDistribution({
    rows, forward: 100, horizonSeconds: DAY, rangeStart: 0, rangeEnd: 2 * DAY, valueAt,
  });
  assert.equal(summary.count, 2);
  assert.equal(summary.winRate, 0.5);
});

test("skips a start whose horizon bar is missing and keeps the next one", () => {
  const gapped = rows.filter((row) => row.ts !== 2 * DAY);
  const summary = historicPayoffDistribution({
    rows: gapped, forward: 100, horizonSeconds: DAY, rangeStart: 0, rangeEnd: 3 * DAY, valueAt,
  });
  assert.equal(summary.count, 1);
  assert.equal(summary.winRate, 1);
});

test("steps across overlapping starts", () => {
  const summary = historicPayoffDistribution({
    rows, forward: 100, horizonSeconds: DAY, rangeStart: 0, rangeEnd: 3 * DAY, valueAt,
    stepSeconds: 2 * DAY,
  });
  assert.equal(summary.count, 2);
  const pnls = [110, 100 * 120 / 90].map((price) => price - 100);
  assert.ok(Math.abs(summary.meanPnl - pnls.reduce((sum, pnl) => sum + pnl, 0) / 2) < 1e-9);
});

test("returns an empty summary when the horizon is longer than the range", () => {
  const summary = historicPayoffDistribution({
    rows, forward: 100, horizonSeconds: 10 * DAY, rangeStart: 0, rangeEnd: 3 * DAY, valueAt,
  });
  assert.deepEqual(summary, { count: 0, winRate: null, meanPnl: null });
});
