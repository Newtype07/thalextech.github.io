import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAttributionChart, buildDailyAttributionPoints, buildOrderedDailyAttribution } from '../src/lib/attributionChart.js';
import { buildDailyPnlRows } from '../src/lib/dailyPnl.js';
test('strategy index uses PnL on notional while underlying index uses price returns', () => {
  const rows = [
    { ts: 1, indexPrice: 100000, cumulativeTotalPnlUsd: 0 },
    { ts: 2, indexPrice: 95000, cumulativeTotalPnlUsd: 64663 },
  ];
  const { timeline } = buildAttributionChart(rows, [], 100000);
  assert.deepEqual(timeline.map(row => row.underlyingIndex), [100, 95]);
  assert.deepEqual(timeline.map(row => row.strategyIndex), [100, 164.663]);
  assert.equal(buildAttributionChart(rows, [], 200000).timeline[1].strategyIndex, 132.3315);
});
test('invalid notional does not fabricate a strategy return; missing price observations are omitted', () => {
  const { timeline } = buildAttributionChart([
    { ts: 1, indexPrice: NaN, cumulativeTotalPnlUsd: 0 },
    { ts: 2, indexPrice: 50000, cumulativeTotalPnlUsd: 100 },
  ], [], 0);
  assert.equal(timeline.length, 1);
  assert.equal(timeline[0].underlyingIndex, 100);
  assert.ok(Number.isNaN(timeline[0].strategyIndex));
});
test('cycle attribution retains component signs and total weekly PnL separately', () => {
  const row = { entryTs: 10, exitTs: 20, totalPnlUsd: 50, gammaThetaEntryIvPnlUsd: 80, netDeltaEntryIvPnlUsd: -20, ivMtmPnlUsd: -10 };
  const { cycles } = buildAttributionChart([], [row], 100000);
  assert.equal(cycles[0].totalPnlUsd, 50);
  assert.equal(cycles[0].ivMtmPnlUsd, -10);
  assert.equal(cycles[0].entryTime.getTime(), 10000);
  assert.equal(cycles[0].exitTime.getTime(), 20000);
  assert.equal(row.entryTime, undefined);
});

test('identically zero rows and numerical noise are hidden, without hiding nonzero cancelling weeks', async () => {
  const { visibleAttributionPanels } = await import('../src/lib/attributionChart.js');
  assert.deepEqual(visibleAttributionPanels([
    { gammaThetaEntryIvPnlUsd: 1, netDeltaEntryIvPnlUsd: 1e-12, ivMtmPnlUsd: -10, residualEntryIvPnlUsd: 1e-10 },
    { gammaThetaEntryIvPnlUsd: -1, netDeltaEntryIvPnlUsd: 0, ivMtmPnlUsd: 10, residualEntryIvPnlUsd: 0 },
  ]).map(row => row.label), ['Gamma–theta', 'IV mark-to-market']);
  assert.deepEqual(visibleAttributionPanels([{ netDeltaEntryIvPnlUsd: -100, residualEntryIvPnlUsd: 50 }]).map(row => row.label), ['Hedge drift']);
  assert.deepEqual(visibleAttributionPanels([{ netDeltaEntryIvPnlUsd: -100 }], false).map(row => row.label), ['Delta P&L']);
});


test('order metrics use the matching cycle’s actual price return and entry IV minus trailing RV', async () => {
  const { enrichAttributionCycles } = await import('../src/lib/attributionChart.js');
  const result = enrichAttributionCycles([{ entryTs: 10, exitTs: 20 }, { entryTs: 30, exitTs: 40 }], [{
    entryTs: 10, exitTs: 20, entryIndexPrice: 100, exitIndexPrice: 85,
    legs: [{ entryImpliedVol: .5 }, { entryImpliedVol: .6 }], sampledRealizedVol: .65, trailingSevenDayRealizedVol: .4,
  }]);
  assert.ok(Math.abs(result[0].underlyingMove + .15) < 1e-12);
  assert.ok(Math.abs(result[0].entryGap - .15) < 1e-12);
  assert.ok(Number.isNaN(result[1].underlyingMove));
  assert.ok(Number.isNaN(result[1].entryGap));
});

test('every axis view sorts whole cycles consistently and leaves missing metrics visible at the end', async () => {
  const { orderAttributionCycles } = await import('../src/lib/attributionChart.js');
  const rows = [
    { entryTs: 3, exitTs: 4, totalPnlUsd: 20, underlyingMove: -.1, entryGap: .3, gammaThetaEntryIvPnlUsd: 30 },
    { entryTs: 1, exitTs: 2, totalPnlUsd: -10, underlyingMove: .2, entryGap: -.2, gammaThetaEntryIvPnlUsd: -15 },
    { entryTs: 5, exitTs: 6, totalPnlUsd: 10, underlyingMove: NaN, entryGap: NaN, gammaThetaEntryIvPnlUsd: 5 },
  ];
  assert.deepEqual(orderAttributionCycles(rows, 'time').map(row => row.entryTs), [1, 3, 5]);
  assert.deepEqual(orderAttributionCycles(rows, 'underlying').map(row => row.entryTs), [3, 1, 5]);
  assert.deepEqual(orderAttributionCycles(rows, 'iv_rv').map(row => row.entryTs), [1, 3, 5]);
  for (const view of ['time', 'underlying', 'iv_rv']) {
    const sorted = orderAttributionCycles(rows, view);
    assert.equal(sorted.reduce((sum, row) => sum + row.gammaThetaEntryIvPnlUsd, 0), 20);
    assert.ok(sorted.every(row => rows.includes(row)));
  }
  assert.equal(rows[0].entryTs, 3);
});

test('sorted attribution starts at zero and accumulates weekly contributions in the selected order', async () => {
  const { buildOrderedCumulativeAttribution } = await import('../src/lib/attributionChart.js');
  const cycles = [
    { entryTs: 1, exitTs: 2, totalPnlUsd: 7, gammaThetaEntryIvPnlUsd: 10, netDeltaEntryIvPnlUsd: -1, ivMtmPnlUsd: -2, underlyingMove: .1, entryGap: .2 },
    { entryTs: 3, exitTs: 4, totalPnlUsd: -4, gammaThetaEntryIvPnlUsd: -2, netDeltaEntryIvPnlUsd: 1, ivMtmPnlUsd: -3, underlyingMove: -.1, entryGap: -.2 },
  ];
  const snapshot = structuredClone(cycles);
  for (const order of ['underlying', 'iv_rv']) {
    const points = buildOrderedCumulativeAttribution(cycles, order);
    assert.equal(points.length, 3);
    assert.deepEqual(points.map(point => point.cumulativeTotalPnlUsd), [0, -4, 3]);
    assert.deepEqual(points.map(point => point.cumulativeGammaThetaEntryIvPnlUsd), [0, -2, 8]);
    assert.deepEqual(points.map(point => point.cumulativeNetDeltaEntryIvPnlUsd), [0, 1, 0]);
    assert.deepEqual(points.map(point => point.cumulativeIvMtmPnlUsd), [0, -3, -5]);
    assert.deepEqual(points.map(point => point.rank), [0, 1, 2]);
    for (const point of points) assert.equal(point.cumulativeTotalPnlUsd,
      point.cumulativeGammaThetaEntryIvPnlUsd + point.cumulativeNetDeltaEntryIvPnlUsd + point.cumulativeIvMtmPnlUsd);
  }
  assert.deepEqual(cycles, snapshot);
});

test('cumulative ordering preserves ties and unavailable weeks in the final totals', async () => {
  const { buildOrderedCumulativeAttribution } = await import('../src/lib/attributionChart.js');
  const points = buildOrderedCumulativeAttribution([
    { entryTs: 5, exitTs: 6, entryGap: NaN, totalPnlUsd: 9, gammaThetaEntryIvPnlUsd: 9 },
    { entryTs: 3, exitTs: 4, entryGap: .1, totalPnlUsd: 2, gammaThetaEntryIvPnlUsd: NaN },
    { entryTs: 1, exitTs: 2, entryGap: .1, totalPnlUsd: 1, gammaThetaEntryIvPnlUsd: 1 },
  ], 'iv_rv');
  assert.deepEqual(points.map(point => point.cumulativeTotalPnlUsd), [0, 1, 3, 12]);
  assert.deepEqual(points.map(point => point.cumulativeGammaThetaEntryIvPnlUsd), [0, 1, 1, 10]);
  assert.ok(Number.isNaN(points.at(-1).axisValue));
  assert.deepEqual(buildOrderedCumulativeAttribution([], 'iv_rv'), []);
});


test('Time accumulates once per completed week at its exit timestamp with the same endpoint as ranked views', async () => {
  const { buildOrderedCumulativeAttribution } = await import('../src/lib/attributionChart.js');
  const cycles = [
    { entryTs: 30, exitTs: 40, totalPnlUsd: -4, gammaThetaEntryIvPnlUsd: -2, netDeltaEntryIvPnlUsd: 1, ivMtmPnlUsd: -3, underlyingMove: -.1, entryGap: -.2 },
    { entryTs: 10, exitTs: 20, totalPnlUsd: 7, gammaThetaEntryIvPnlUsd: 10, netDeltaEntryIvPnlUsd: -1, ivMtmPnlUsd: -2, underlyingMove: .1, entryGap: .2 },
  ];
  const points = buildOrderedCumulativeAttribution(cycles, 'time');
  assert.deepEqual(points.map(point => point.ts), [10, 20, 40]);
  assert.deepEqual(points.map(point => point.cumulativeTotalPnlUsd), [0, 7, 3]);
  const fields = ['cumulativeTotalPnlUsd', 'cumulativeGammaThetaEntryIvPnlUsd', 'cumulativeNetDeltaEntryIvPnlUsd', 'cumulativeIvMtmPnlUsd'];
  for (const order of ['underlying', 'iv_rv']) {
    const last = buildOrderedCumulativeAttribution(cycles, order).at(-1);
    for (const field of fields) assert.equal(last[field], points.at(-1)[field]);
  }
  assert.deepEqual(buildOrderedCumulativeAttribution([], 'time'), []);
});

test('composition bands add signed contributions and retain immaterial IV in the accounting', async () => {
  const { buildAttributionComposition } = await import('../src/lib/attributionChart.js');
  const timeline = [
    { cumulativeGammaThetaEntryIvPnlUsd: 0, cumulativeNetDeltaEntryIvPnlUsd: 0, cumulativeIvMtmPnlUsd: 0, cumulativeTotalPnlUsd: 0 },
    { cumulativeGammaThetaEntryIvPnlUsd: 100, cumulativeNetDeltaEntryIvPnlUsd: -30, cumulativeIvMtmPnlUsd: .5, cumulativeTotalPnlUsd: 70.5 },
  ];
  const layers = buildAttributionComposition(timeline);
  assert.equal(layers[0].points[1].base, 0);
  assert.equal(layers[0].points[1].end, 100);
  assert.equal(layers[1].points[1].base, 100);
  assert.equal(layers[1].points[1].end, 70);
  assert.equal(layers[1].points[1].value, -30);
  assert.equal(layers[2].points[1].end, 70.5);
  assert.equal(layers[2].visible, false);
  timeline[1].cumulativeIvMtmPnlUsd = 1;
  assert.equal(buildAttributionComposition(timeline)[2].visible, true);
});

test('daily IV − RV ordering uses the active trade’s entry gap', () => {
  const day = 86_400;
  const timeline = [
    { ts: day, indexPrice: 100, cumulativeTotalPnlUsd: 2 },
    { ts: day + 3600, indexPrice: 200, cumulativeTotalPnlUsd: 7 },
    { ts: 2 * day, indexPrice: 200, cumulativeTotalPnlUsd: 3 },
  ];
  const cycles = [
    { entryTs: day, exitTs: day + 7200, entryGap: .2 },
    { entryTs: 2 * day, exitTs: 3 * day, entryGap: -.1 },
  ];
  const points = buildOrderedDailyAttribution(timeline, cycles, 'iv_rv');
  assert.deepEqual(points.map(point => point.axisValue), [-.1, -.1, .2]);
  assert.deepEqual(points.map(point => point.cumulativeTotalPnlUsd), [0, -4, 3]);
});

test('daily attribution uses the last UTC mark and matches cumulative backtest PnL', () => {
  const timestamp = time => Date.parse(time) / 1000;
  const timeline = [
    { ts: timestamp('2026-09-04T08:00:00Z'), cumulativeTotalPnlUsd: 1, cumulativeGammaThetaEntryIvPnlUsd: 2 },
    { ts: timestamp('2026-09-04T23:00:00Z'), cumulativeTotalPnlUsd: 5, cumulativeGammaThetaEntryIvPnlUsd: 8 },
    { ts: timestamp('2026-09-06T08:00:00Z'), cumulativeTotalPnlUsd: 3, cumulativeGammaThetaEntryIvPnlUsd: 7 },
  ];
  const [zero, ...points] = buildDailyAttributionPoints(timeline);
  const equity = new Map(buildDailyPnlRows({ rows: timeline }).map(row => [row.dayTs, row.endingEquityUsd]));
  assert.equal(zero.cumulativeTotalPnlUsd, 0);
  assert.equal(zero.ts, timestamp('2026-09-04T00:00:00Z'));
  assert.deepEqual(points.map(point => point.cumulativeGammaThetaEntryIvPnlUsd), [8, 7]);
  assert.deepEqual(points.map(point => point.cumulativeTotalPnlUsd), [5, 3]);
  assert.ok(points.every(point => point.cumulativeTotalPnlUsd === equity.get(point.ts)));
  assert.deepEqual(buildDailyAttributionPoints([]), []);
});

test('volatility display cutoff compares magnitudes and skips numerical noise', async () => {
  const { isMaterialVolatilityPnl } = await import('../src/lib/attributionChart.js');
  assert.equal(isMaterialVolatilityPnl(-1, -100), true);
  assert.equal(isMaterialVolatilityPnl(.99, -100), false);
  assert.equal(isMaterialVolatilityPnl(-1, 0), true);
  assert.equal(isMaterialVolatilityPnl(1e-10, 0), false);
  assert.equal(isMaterialVolatilityPnl(undefined, 100), false);
});
