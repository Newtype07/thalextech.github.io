import test from "node:test";
import assert from "node:assert/strict";
import { aggregateIndexRows, indexSamplingForPeriod } from "./indexSampling.js";

const DAY = 86400;

test("shorter periods request finer index observations and two years stay intraday", () => {
  assert.deepEqual([2, 7, 30, 90, 730].map(days => indexSamplingForPeriod(days * DAY).label),
    ["1m", "5m", "15m", "1h", "6h"]);
  assert.deepEqual(indexSamplingForPeriod(730 * DAY), {
    label: "6h", resolution: "1h", intervalSeconds: 3600, bucketSeconds: 21600,
  });
});

test("explicit resolutions keep their native interval within the request budget", () => {
  assert.equal(indexSamplingForPeriod(730 * DAY, "1d").resolution, "1d");
  assert.equal(indexSamplingForPeriod(400 * DAY, "1h").resolution, "1h");
  assert.equal(indexSamplingForPeriod(730 * DAY, "15m").label, "6h");
});

test("UTC buckets retain the latest observed timestamp and close and the full high-low range", () => {
  const row = (ts, open, high, low, close) => ({
    ts, index_price_open: open, index_price_high: high, index_price_low: low, index_price_close: close,
  });
  const source = [
    row(3600, 100, 105, 99, 103),
    row(7200, 103, 104, 97, 98),
    row(21600, 98, 102, 98, 101),
    row(28800, 101, 109, 100, 108),
  ];
  assert.deepEqual(aggregateIndexRows(source, 21600), [
    row(7200, 100, 105, 97, 98),
    row(28800, 98, 109, 98, 108),
  ]);
  assert.equal(source[0].ts, 3600);
  assert.deepEqual(aggregateIndexRows([], 21600), []);
});
