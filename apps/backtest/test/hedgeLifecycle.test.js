import test from "node:test";
import assert from "node:assert/strict";
import { createHedgeReplay } from "../src/lib/hedgeLifecycle.js";

const plan = {
  entryTs: 0, exitTs: 7_200,
  entryTime: new Date(0), exitTime: new Date(7_200_000),
  optionQuantityBtc: 1, underlyingQuantity: 0,
};
const config = { hedgeEnabled: true, hedgeMode: "tolerance", hedgeDeltaTolerance: 0.05, hedgeIntervalHours: 24 };
const bar = (ts, open = 100, low = 99, high = 101) => ({ ts, indexPrice: open, low, high });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);

test("time mode keeps its schedule and disabled hedging never trades", () => {
  const replay = createHedgeReplay({ plan, config: { ...config, hedgeMode: "time", hedgeIntervalHours: 2 } });
  near(replay(bar(0), { delta: 0.2 }).hedgeQuantity, -0.2);
  const middle = replay(bar(3_600, 105), { delta: 0.8 });
  near(middle.hedgeQuantity, -0.2);
  assert.equal(middle.hedgeTrades.length, 0);
  near(replay(bar(7_200, 110), {}).hedgePnlUsd, -2);
  const disabled = createHedgeReplay({ plan, config: { ...config, hedgeEnabled: false } });
  assert.equal(disabled(bar(0, 100, 1, 200), { delta: 1, gamma: 1 }).hedgeTrades.length, 0);
});

for (const gamma of [-0.02, 0.02]) {
  test(`sampled fills reconcile to a self-financing ledger for gamma ${gamma}`, () => {
    const replay = createHedgeReplay({ plan, config: { ...config, hedgeCostBps: 5 } });
    const entry = replay(bar(0, 100, 80, 120), { delta: 0.02, gamma });
    const next = replay(bar(3600, 102, 102, 102), { delta: 0.02 + 2 * gamma, gamma });
    const end = replay(bar(7200, 102));
    const fills = [entry, next, end].flatMap(row => row.hedgeTrades);
    assert.ok(next.hedgeTrades.length > 2);
    assert.ok(next.hedgeTrades.filter(t => t.intrabar).every(t => t.ts > 0 && t.ts < 3600 && t.ts % 60 === 0));
    const signed = t => t.side === "buy" ? t.quantity : -t.quantity;
    near(next.intrabarGammaPnlUsd, fills.filter(t => t.intrabar).reduce((v,t) => v + signed(t)*(102-t.price), 0));
    const cost = fills.reduce((v,t) => v + t.price*t.quantity*0.0005, 0);
    near(entry.hedgeCostUsd + next.hedgeCostUsd + end.hedgeCostUsd, cost);
    near(end.hedgePnlUsd, fills.reduce((v,t) => v + signed(t)*(102-t.price), -cost));
    near(end.hedgeQuantity, 0);
  });
}

test("monitoring only at hourly marks skips an intrabar touch and retains the hedge", () => {
  const replay = createHedgeReplay({ plan, config: { ...config, hedgeMonitorSeconds: 3600 } });
  replay(bar(0, 100, 99, 120), { delta: 0.01, gamma: 0.01 });
  const next = replay(bar(3600), { delta: 0.02, gamma: 0.01 });
  assert.equal(next.hedgeTrades.length, 0);
  near(next.hedgeQuantity, -0.01);
});

test("missing bars cannot generate fills across the gap", () => {
  const replay = createHedgeReplay({ plan, config });
  replay(bar(0, 100, 80, 120), { delta: 0.2, gamma: 0.02 });
  const end = replay(bar(7200, 102));
  assert.equal(end.dataGap, true);
  assert.deepEqual(end.hedgeTrades.map(t => t.reason), ["exit"]);
  near(end.hedgePnlUsd, -0.4);
});

for (const timing of ["timer", "scheduled"]) {
  test(`threshold ${timing} fires on its eligible mark`, () => {
    const replay = createHedgeReplay({ plan: { ...plan, exitTs: 14400 }, config: {
      ...config, hedgeMode: "threshold", hedgeDeltaTolerance: 0, hedgeDeltaThreshold: 0.05,
      hedgeThresholdPeriodHours: 2, hedgeThresholdTiming: timing,
    } });
    const step = (hour, delta) => replay(bar(hour * 3600, 100, 100, 100), { delta, gamma: 0.01 });
    step(0, 0);
    step(1, 0.1);
    const target = timing === "timer" ? 3 : 2;
    if (target === 3) assert.equal(step(2, 0.1).hedgeTrades.length, 0);
    assert.equal(step(target, 0.1).hedgeTrade.reason, "threshold");
  });
}
