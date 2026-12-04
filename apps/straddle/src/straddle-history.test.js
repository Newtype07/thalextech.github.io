import test from "node:test";
import assert from "node:assert/strict";
import { aggregateFourHourHistory, automaticResolutionFor } from "./straddle-history.js";

test("automatic straddle resolution follows the requested lookback", () => {
  const day = 86400;
  assert.deepEqual([2, 7, 30, 90, 180, 365, 366, 730].map(days => automaticResolutionFor(days * day)),
    ["60", "300", "900", "3600", "3600", "14400", "14400", "86400"]);
});

test("four-hour history preserves recorded bucket extrema and skips incomplete UTC buckets", () => {
  const rows = [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11].map(hour => ({
    ts: hour * 3600,
    index_price_open: 50 + hour,
    index_price_high: hour === 1 ? 80 : 54 + hour,
    index_price_low: hour === 2 ? 40 : 49 + hour,
    index_price_close: 52 + hour,
  }));
  assert.deepEqual(aggregateFourHourHistory(rows, ["index_price"]), [
    { ts: 3 * 3600, index_price_open: 50, index_price_high: 80, index_price_low: 40, index_price_close: 55 },
    { ts: 11 * 3600, index_price_open: 58, index_price_high: 65, index_price_low: 57, index_price_close: 63 },
  ]);
});
