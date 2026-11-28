import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHedgeSweep } from '../src/lib/hedgeSweep.js';

test('time-based rings put the shortest hedge intervals first', () => {
  const rows = buildHedgeSweep([24, 1, 8, 4].map(hours => ({
    key: String(hours), config: { hedgeMode: 'time', hedgeIntervalHours: hours },
  })));
  assert.deepEqual(rows.map(row => row.hedgeSetting), [1, 4, 8, 24]);
  assert.ok(rows.every(row => !row.tolerance));
});

test('tolerance rings put the tightest bands first and use sweep overrides', () => {
  const rows = buildHedgeSweep([.5, .01, .1].map(tolerance => ({
    config: { hedgeMode: 'time', hedgeIntervalHours: 4, hedgeDeltaTolerance: .2 },
    overrides: { hedgeMode: 'tolerance', hedgeDeltaTolerance: tolerance },
  })));
  assert.deepEqual(rows.map(row => row.hedgeSetting), [.01, .1, .5]);
  assert.ok(rows.every(row => row.tolerance));
});

test('orbit metrics use finite cycle P&Ls, with breakeven cycles counted as nonprofitable', () => {
  const [row] = buildHedgeSweep([{
    config: { hedgeIntervalHours: 1 },
    weeklyReturns: [-10, 0, 10, NaN, null].map(pnl => ({ pnl })),
  }]);
  assert.equal(row.meanPnl, 0);
  assert.equal(row.volatility, 10);
  assert.equal(row.winRate, 1 / 3);
  assert.equal(row.observations, 3);
});

test('unavailable observations remain unavailable and invalid hedge settings are excluded', () => {
  const rows = buildHedgeSweep([
    { config: { hedgeIntervalHours: 1 } },
    { config: { hedgeIntervalHours: 2 }, weeklyReturns: [{ pnl: 10 }] },
    { config: { hedgeIntervalHours: 0 } },
    { config: { hedgeMode: 'tolerance', hedgeDeltaTolerance: NaN } },
  ]);
  assert.equal(rows.length, 2);
  assert.ok(Number.isNaN(rows[0].winRate));
  assert.ok(Number.isNaN(rows[1].volatility));
  assert.equal(rows[1].winRate, 1);
});

test('hedge boxes use empirical quantiles and retain observations outside 5–95%', async () => {
  const { buildHedgeBoxes } = await import('../src/lib/hedgeSweep.js');
  const [row] = buildHedgeBoxes([{ config: { hedgeIntervalHours: 1 }, weeklyReturns: [-10, 0, 10, 20, 30, NaN].map(pnl => ({ pnl })) }]);
  assert.equal(row.q1, 0);
  assert.equal(row.median, 10);
  assert.equal(row.q3, 20);
  assert.equal(row.p05, -8);
  assert.equal(row.p95, 28);
  assert.deepEqual(row.outliers, [-10, 30]);
  assert.equal(row.meanPnl, 10);
  assert.equal(row.observations, 5);
  const [empty] = buildHedgeBoxes([{ config: { hedgeIntervalHours: 1 } }]);
  assert.equal(empty.median, undefined);
  assert.deepEqual(empty.outliers, []);
});
