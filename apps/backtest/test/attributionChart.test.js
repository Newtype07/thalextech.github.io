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

test('sorted attribution starts at zero and accumulates weekly contributions in the selected order', async () => {
  const { buildOrderedCumulativeAttribution } = await import('../src/lib/attributionChart.js');
  const cycles = [
    { entryTs: 1, exitTs: 2, totalPnlUsd: 7, gammaThetaPnlUsd: 10, netDeltaPnlUsd: -1, vegaPnlUsd: -2, underlyingMove: .1, ivRvSpread: .2 },
    { entryTs: 3, exitTs: 4, totalPnlUsd: -4, gammaThetaPnlUsd: -2, netDeltaPnlUsd: 1, vegaPnlUsd: -3, underlyingMove: -.1, ivRvSpread: -.2 },
  ];
  const snapshot = structuredClone(cycles);
  for (const order of ['total', 'underlying', 'iv_rv']) {
    const points = buildOrderedCumulativeAttribution(cycles, order);
    assert.equal(points.length, 3);
    assert.deepEqual(points.map(point => point.cumulativeTotalPnlUsd), [0, -4, 3]);
    assert.deepEqual(points.map(point => point.cumulativeGammaThetaPnlUsd), [0, -2, 8]);
    assert.deepEqual(points.map(point => point.cumulativeNetDeltaPnlUsd), [0, 1, 0]);
    assert.deepEqual(points.map(point => point.cumulativeVegaPnlUsd), [0, -3, -5]);
    assert.deepEqual(points.map(point => point.rank), [0, 1, 2]);
    for (const point of points) assert.equal(point.cumulativeTotalPnlUsd,
      point.cumulativeGammaThetaPnlUsd + point.cumulativeNetDeltaPnlUsd + point.cumulativeVegaPnlUsd);
  }
  assert.deepEqual(cycles, snapshot);
});

test('cumulative ordering preserves ties and unavailable weeks in the final totals', async () => {
  const { buildOrderedCumulativeAttribution } = await import('../src/lib/attributionChart.js');
  const points = buildOrderedCumulativeAttribution([
    { entryTs: 5, exitTs: 6, ivRvSpread: NaN, totalPnlUsd: 9, gammaThetaPnlUsd: 9 },
    { entryTs: 3, exitTs: 4, ivRvSpread: .1, totalPnlUsd: 2, gammaThetaPnlUsd: NaN },
    { entryTs: 1, exitTs: 2, ivRvSpread: .1, totalPnlUsd: 1, gammaThetaPnlUsd: 1 },
  ], 'iv_rv');
  assert.deepEqual(points.map(point => point.cumulativeTotalPnlUsd), [0, 1, 3, 12]);
  assert.deepEqual(points.map(point => point.cumulativeGammaThetaPnlUsd), [0, 1, 1, 10]);
  assert.ok(Number.isNaN(points.at(-1).axisValue));
  assert.deepEqual(buildOrderedCumulativeAttribution([], 'iv_rv'), []);
});


test('Time accumulates once per completed week at its exit timestamp with the same endpoint as ranked views', async () => {
  const { buildOrderedCumulativeAttribution } = await import('../src/lib/attributionChart.js');
  const cycles = [
    { entryTs: 30, exitTs: 40, totalPnlUsd: -4, gammaThetaPnlUsd: -2, netDeltaPnlUsd: 1, vegaPnlUsd: -3, underlyingMove: -.1, ivRvSpread: -.2 },
    { entryTs: 10, exitTs: 20, totalPnlUsd: 7, gammaThetaPnlUsd: 10, netDeltaPnlUsd: -1, vegaPnlUsd: -2, underlyingMove: .1, ivRvSpread: .2 },
  ];
  const points = buildOrderedCumulativeAttribution(cycles, 'time');
  assert.deepEqual(points.map(point => point.ts), [10, 20, 40]);
  assert.deepEqual(points.map(point => point.cumulativeTotalPnlUsd), [0, 7, 3]);
  const fields = ['cumulativeTotalPnlUsd', 'cumulativeGammaThetaPnlUsd', 'cumulativeNetDeltaPnlUsd', 'cumulativeVegaPnlUsd'];
  for (const order of ['total', 'underlying', 'iv_rv']) {
    const last = buildOrderedCumulativeAttribution(cycles, order).at(-1);
    for (const field of fields) assert.equal(last[field], points.at(-1)[field]);
  }
  assert.deepEqual(buildOrderedCumulativeAttribution([], 'time'), []);
});

test('neutral IV-RV arms accumulate outward with original P&L signs and reconcile to the run', async () => {
  const { buildNeutralIvRvAttribution } = await import('../src/lib/attributionChart.js');
  const cycles = [
    { entryTs: 3, exitTs: 4, ivRvSpread: -.1, totalPnlUsd: -5, gammaThetaPnlUsd: -4, netDeltaPnlUsd: 1, vegaPnlUsd: -2 },
    { entryTs: 1, exitTs: 2, ivRvSpread: -.3, totalPnlUsd: -9, gammaThetaPnlUsd: -8, netDeltaPnlUsd: 2, vegaPnlUsd: -3 },
    { entryTs: 7, exitTs: 8, ivRvSpread: .4, totalPnlUsd: 20, gammaThetaPnlUsd: 22, netDeltaPnlUsd: 2, vegaPnlUsd: -4 },
    { entryTs: 5, exitTs: 6, ivRvSpread: .1, totalPnlUsd: 10, gammaThetaPnlUsd: 12, netDeltaPnlUsd: 1, vegaPnlUsd: -3 },
  ];
  const snapshot = structuredClone(cycles);
  const { points, anchorRank, leftCount, rightCount, unavailable } = buildNeutralIvRvAttribution(cycles);
  assert.equal(anchorRank, 2);
  assert.equal(leftCount, 2);
  assert.equal(rightCount, 2);
  assert.equal(unavailable.length, 0);
  assert.deepEqual(points.map(point => point.rank), [0, 1, 2, 3, 4]);
  assert.deepEqual(points.map(point => point.axisValue), [-.3, -.1, 0, .1, .4]);
  assert.deepEqual(points.map(point => point.cumulativeTotalPnlUsd), [-14, -5, 0, 10, 30]);
  assert.deepEqual(points.map(point => point.cumulativeVegaPnlUsd), [-5, -2, 0, -3, -7]);
  assert.equal(points[anchorRank].anchor, true);
  for (const [field, cumulative] of [['totalPnlUsd', 'cumulativeTotalPnlUsd'], ['gammaThetaPnlUsd', 'cumulativeGammaThetaPnlUsd'], ['netDeltaPnlUsd', 'cumulativeNetDeltaPnlUsd'], ['vegaPnlUsd', 'cumulativeVegaPnlUsd']]) {
    assert.equal(points[0][cumulative] + points.at(-1)[cumulative], cycles.reduce((sum, row) => sum + row[field], 0));
  }
  assert.equal(points[0].totalPnlUsd, -9); // Raw weekly values remain available for Per week.
  assert.deepEqual(cycles, snapshot);
});

test('neutral split assigns zero-spread weeks once and reports unknown spreads separately', async () => {
  const { buildNeutralIvRvAttribution } = await import('../src/lib/attributionChart.js');
  const result = buildNeutralIvRvAttribution([
    { entryTs: 1, exitTs: 2, ivRvSpread: NaN, totalPnlUsd: 50 },
    { entryTs: 3, exitTs: 4, ivRvSpread: 0, totalPnlUsd: 10 },
    { entryTs: 5, exitTs: 6, ivRvSpread: 0, totalPnlUsd: 20 },
  ]);
  assert.equal(result.leftCount, 0);
  assert.equal(result.rightCount, 2);
  assert.equal(result.anchorRank, 0);
  assert.deepEqual(result.points.map(point => point.cumulativeTotalPnlUsd), [0, 10, 30]);
  assert.equal(result.unavailable.length, 1);
  assert.equal(result.points.at(-1).cumulativeTotalPnlUsd + result.unavailable[0].totalPnlUsd, 80);
});

test('neutral arms handle a single side and empty input without inventing weeks', async () => {
  const { buildNeutralIvRvAttribution } = await import('../src/lib/attributionChart.js');
  const left = buildNeutralIvRvAttribution([{ entryTs: 1, exitTs: 2, ivRvSpread: -.1, totalPnlUsd: -5 }]);
  assert.deepEqual(left.points.map(point => point.cumulativeTotalPnlUsd), [-5, 0]);
  assert.equal(left.rightCount, 0);
  const empty = buildNeutralIvRvAttribution([]);
  assert.equal(empty.leftCount + empty.rightCount, 0);
  assert.equal(empty.points.length, 1);
  assert.equal(empty.points[0].cumulativeTotalPnlUsd, 0);
});
