import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SWEEP_COLOR_OPTIONS, withSweepMetrics, createSweepColors, sweepMetricValue, formatSweepMetric } from '../src/lib/sweepColors.js';

test('shared color metrics use the same finite cycle sample in every sweep', () => {
  const row = withSweepMetrics({ sharpe: 2.2, weeklyReturns: [-10, 0, 30, NaN, null].map(pnl => ({ pnl })) });
  assert.equal(row.sweepMetrics.sharpe, 2.2);
  assert.equal(row.sweepMetrics.meanPnl, 20 / 3);
  assert.equal(row.sweepMetrics.medianPnl, 0);
  assert.equal(row.sweepMetrics.winRate, 1 / 3);
  assert.ok(Number.isFinite(row.sweepMetrics.volatility));
  assert.equal(formatSweepMetric(row.sweepMetrics.winRate, 'winRate'), '33%');
});

test('all choices share the same legend scale and row lookup', () => {
  const rows = [
    { sharpe: -1, weeklyReturns: [{ pnl: -10 }, { pnl: 0 }] },
    { sharpe: 2, weeklyReturns: [{ pnl: 10 }, { pnl: 40 }] },
  ].map(withSweepMetrics);
  for (const option of SWEEP_COLOR_OPTIONS) {
    const colors = createSweepColors(rows, option.value);
    for (const row of rows) {
      assert.equal(colors.value(row), sweepMetricValue(row, option.value));
      assert.equal(colors.color(row), colors.scale(colors.value(row)));
    }
    assert.notEqual(colors.color(rows[0]), colors.color(rows[1]));
    assert.equal(colors.label, option.label);
  }
  // Relative volatility uses the reverse palette: less risk is blue.
  const pnl = createSweepColors(rows, 'meanPnl'), vol = createSweepColors(rows, 'volatility');
  assert.equal(pnl.color(rows[1]), vol.color(rows[0]));
});

test('unavailable metrics are neutral and finite zeros remain valid', () => {
  const empty = withSweepMetrics({ sharpe: 2, weeklyReturns: [] });
  const zero = withSweepMetrics({ sharpe: NaN, weeklyReturns: [{ pnl: 0 }] });
  assert.ok(Number.isNaN(sweepMetricValue(empty, 'sharpe')));
  assert.equal(sweepMetricValue(zero, 'meanPnl'), 0);
  assert.ok(Number.isNaN(sweepMetricValue(zero, 'volatility')));
  const colors = createSweepColors([empty, zero], 'meanPnl');
  assert.notEqual(colors.color(empty), colors.color(zero));
  assert.equal(formatSweepMetric(NaN), '—');
});
