import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAttributionChart } from '../src/lib/attributionChart.js';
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
  const row = { entryTs: 10, exitTs: 20, totalPnlUsd: 50, gammaThetaPnlUsd: 80, netDeltaPnlUsd: -20, vegaPnlUsd: -10 };
  const { cycles } = buildAttributionChart([], [row], 100000);
  assert.equal(cycles[0].totalPnlUsd, 50);
  assert.equal(cycles[0].vegaPnlUsd, -10);
  assert.equal(cycles[0].entryTime.getTime(), 10000);
  assert.equal(cycles[0].exitTime.getTime(), 20000);
  assert.equal(row.entryTime, undefined);
});

test('identically zero rows and numerical noise are hidden, without hiding nonzero cancelling weeks', async () => {
  const { visibleAttributionPanels } = await import('../src/lib/attributionChart.js');
  assert.deepEqual(visibleAttributionPanels([
    { gammaThetaPnlUsd: 1, netDeltaPnlUsd: 1e-12, vegaPnlUsd: -10, residualPnlUsd: 1e-10 },
    { gammaThetaPnlUsd: -1, netDeltaPnlUsd: 0, vegaPnlUsd: 10, residualPnlUsd: 0 },
  ]).map(row => row.label), ['Gamma–theta', 'Vega']);
  assert.deepEqual(visibleAttributionPanels([{ netDeltaPnlUsd: -100, residualPnlUsd: 50 }]).map(row => row.label), ['Hedge drift']);
});


test('order metrics use the matching cycle’s actual price return and annualized IV minus RV', async () => {
  const { enrichAttributionCycles } = await import('../src/lib/attributionChart.js');
  const result = enrichAttributionCycles([{ entryTs: 10, exitTs: 20 }, { entryTs: 30, exitTs: 40 }], [{
    entryTs: 10, exitTs: 20, entryIndexPrice: 100, exitIndexPrice: 85,
    legs: [{ entryImpliedVol: .5 }, { entryImpliedVol: .6 }], sampledRealizedVol: .65,
  }]);
  assert.ok(Math.abs(result[0].underlyingMove + .15) < 1e-12);
  assert.ok(Math.abs(result[0].ivRvSpread + .1) < 1e-12);
  assert.ok(Number.isNaN(result[1].underlyingMove));
  assert.ok(Number.isNaN(result[1].ivRvSpread));
});

test('every axis view sorts whole cycles consistently and leaves missing metrics visible at the end', async () => {
  const { orderAttributionCycles } = await import('../src/lib/attributionChart.js');
  const rows = [
    { entryTs: 3, exitTs: 4, totalPnlUsd: 20, underlyingMove: -.1, ivRvSpread: .3, gammaThetaPnlUsd: 30 },
    { entryTs: 1, exitTs: 2, totalPnlUsd: -10, underlyingMove: .2, ivRvSpread: -.2, gammaThetaPnlUsd: -15 },
    { entryTs: 5, exitTs: 6, totalPnlUsd: 10, underlyingMove: NaN, ivRvSpread: NaN, gammaThetaPnlUsd: 5 },
  ];
  assert.deepEqual(orderAttributionCycles(rows, 'time').map(row => row.entryTs), [1, 3, 5]);
  assert.deepEqual(orderAttributionCycles(rows, 'total').map(row => row.entryTs), [1, 5, 3]);
  assert.deepEqual(orderAttributionCycles(rows, 'underlying').map(row => row.entryTs), [3, 1, 5]);
  assert.deepEqual(orderAttributionCycles(rows, 'iv_rv').map(row => row.entryTs), [1, 3, 5]);
  for (const view of ['time', 'total', 'underlying', 'iv_rv']) {
    const sorted = orderAttributionCycles(rows, view);
    assert.equal(sorted.reduce((sum, row) => sum + row.gammaThetaPnlUsd, 0), 20);
    assert.ok(sorted.every(row => rows.includes(row)));
  }
  assert.equal(rows[0].entryTs, 3);
});
