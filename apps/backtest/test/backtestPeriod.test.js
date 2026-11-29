import assert from "node:assert/strict";
import test from "node:test";
import { parseCustomBacktestPeriod, resolveBacktestPeriod } from "../src/lib/backtestPeriod.js";

test("custom periods include both UTC dates and reject invalid calendar ranges", () => {
  const range = parseCustomBacktestPeriod("2025-03-30", "2025-03-30");
  assert.equal(range.start.toISOString(), "2025-03-30T00:00:00.000Z");
  assert.equal(range.end.toISOString(), "2025-03-30T23:59:59.999Z");
  assert.equal(parseCustomBacktestPeriod("2025-02-30", "2025-03-30"), null);
  assert.equal(parseCustomBacktestPeriod("2025-03-30", "2025-03-29"), null);
  assert.equal(resolveBacktestPeriod({ id: "custom", range }, null), range);
});

test("relative periods use asset coverage, including leap days and shorter history", () => {
  const start = new Date("2023-01-01T00:00:00Z");
  const end = new Date("2024-02-29T08:00:00Z");
  assert.deepEqual(resolveBacktestPeriod({ id: "all" }, { start, end }), { start, end });
  assert.deepEqual(resolveBacktestPeriod({ id: "90d" }, { start, end }), {
    start: new Date("2023-12-02T00:00:00Z"),
    end,
  });
  assert.deepEqual(resolveBacktestPeriod({ id: "180d" }, { start, end }), {
    start: new Date("2023-09-03T00:00:00Z"),
    end,
  });
  assert.deepEqual(resolveBacktestPeriod({ id: "12m" }, { start, end }), {
    start: new Date("2023-02-28T00:00:00Z"),
    end,
  });
  const shortStart = new Date("2024-02-01T10:00:00Z");
  assert.deepEqual(resolveBacktestPeriod({ id: "180d" }, { start: shortStart, end }), {
    start: shortStart,
    end,
  });
  assert.equal(resolveBacktestPeriod({ id: "180d" }, null), null);
});
