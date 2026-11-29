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
    { pnl: -10, sharpe: -1, weeklyReturns: [{ pnl: -10 }, { pnl: 0 }] },
    { pnl: 50, sharpe: 2, weeklyReturns: [{ pnl: 10 }, { pnl: 40 }] },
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
  const pnl = createSweepColors(rows), vol = createSweepColors(rows, 'volatility');
  assert.equal(pnl.color(rows[1]), vol.color(rows[0]));
});

test('unavailable metrics are neutral and finite zeros remain valid', () => {
  const empty = withSweepMetrics({ sharpe: 2, weeklyReturns: [] });
  const zero = withSweepMetrics({ pnl: 0, sharpe: NaN, weeklyReturns: [{ pnl: 0 }] });
  assert.ok(Number.isNaN(sweepMetricValue(empty, 'sharpe')));
  assert.equal(sweepMetricValue(zero), 0);
  assert.ok(Number.isNaN(sweepMetricValue(empty)));
  assert.ok(Number.isNaN(sweepMetricValue(zero, 'volatility')));
  const colors = createSweepColors([empty, zero]);
  assert.notEqual(colors.color(empty), colors.color(zero));
  assert.equal(formatSweepMetric(NaN), '—');
});

test('ranking follows the color metric and favors lower volatility', () => {
  const row = (pnl, sharpe, values) => ({ pnl, sharpe, weeklyReturns: values.map(pnl => ({ pnl })) });
  const total = row(900, 1, [-30, 20]);
  const sharpe = row(700, 4, [-20, 60]);
  const median = row(600, 2, [30, 100]);
  const lowRisk = row(100, 0, [-4, -4]);
  const rows = [{ pnl: Infinity }, total, sharpe, median, lowRisk];
  assert.equal(createSweepColors(rows).best(rows), total);
  assert.equal(createSweepColors(rows, 'sharpe').best(rows), sharpe);
  assert.equal(createSweepColors(rows, 'medianPnl').best(rows), median);
  assert.equal(createSweepColors(rows, 'volatility').best(rows), lowRisk);
});

test('only requested metrics are evaluated and palettes survive redraws and switching back', () => {
  let pnlReads = 0;
  const rows = [withSweepMetrics({ pnl: 12500, sharpe: 2, cycles: 3, weeklyReturns: [-10, 0, 40].map(pnl => ({ get pnl() { pnlReads++; return pnl; } })) })];
  assert.equal(pnlReads, 0);
  const total = createSweepColors(rows);
  assert.equal(total.label, 'Total P&L');
  assert.equal(total.value(rows[0]), 12500);
  assert.equal(total.format(rows[0]), '$12.5k');
  assert.equal(pnlReads, 0, 'Total P&L uses the engine total without touching the sample');
  const sharpe = createSweepColors(rows, 'sharpe');
  sharpe.color(rows[0]);
  assert.equal(pnlReads, 0, 'Sharpe comes from the engine without touching P&Ls');
  const median = createSweepColors(rows, 'medianPnl');
  assert.equal(median.value(rows[0]), 0);
  assert.equal(pnlReads, 3);
  assert.equal(createSweepColors(rows, 'medianPnl'), median, 'resizing/redrawing reuses the palette');
  assert.equal(createSweepColors(rows, 'sharpe'), sharpe, 'switching back reuses the previous palette');
  assert.ok(Number.isFinite(createSweepColors(rows, 'volatility').value(rows[0])));
  assert.equal(pnlReads, 3, 'new metrics reuse the finite sample already extracted');
  assert.notEqual(createSweepColors(rows.slice(), 'sharpe'), sharpe, 'new result snapshots get a recalibrated scale');
});
