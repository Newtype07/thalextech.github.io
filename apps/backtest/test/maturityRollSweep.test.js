import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MATURITY_OPTIONS, CALENDAR_MATURITY_OPTIONS } from '../src/lib/backtestMaturities.js';
import { maturityRollSweepConfigs, buildMaturityRollSweep } from '../src/lib/maturityRollSweep.js';

test('combined sweep varies both maturity and roll with no rolls past target expiry', () => {
  const cells = maturityRollSweepConfigs(MATURITY_OPTIONS);
  assert.equal(new Set(cells.map(cell => cell.key)).size, cells.length);
  assert.ok(cells.every(cell => cell.rollDays <= cell.overrides.targetDteDays));
  assert.ok(cells.every(cell => cell.overrides.exitMode === 'after_days' && cell.rollDays === cell.overrides.exitHoldDays));
  assert.equal(cells.filter(cell => cell.maturityValue === 1).length, 1);
  assert.ok(cells.some(cell => cell.maturityValue === 180 && cell.rollDays === 180));
});

test('calendar pairs preserve near/far contracts and limit rolls to the near expiry', () => {
  const cells = maturityRollSweepConfigs(CALENDAR_MATURITY_OPTIONS);
  assert.ok(cells.every(cell => cell.rollDays <= cell.overrides.targetDteDays));
  const cell = cells.find(cell => cell.maturityValue === '7-30' && cell.rollDays === 7);
  assert.equal(cell.overrides.targetDteDays, 7);
  assert.equal(cell.overrides.farTargetDteDays, 30);
  assert.equal(cell.overrides.minWeeklyDteDays, 5);
});

test('weekly normalization makes different cycle lengths comparable', () => {
  const plans = maturityRollSweepConfigs(MATURITY_OPTIONS.slice(0, 2));
  const rows = plans.map(cell => ({ ...cell, cycles: 2, annualizedCyclesPerYear: 364 / cell.rollDays,
    weeklyReturns: [{ pnl: 10 * cell.rollDays }, { pnl: 10 * cell.rollDays }] }));
  const { cells } = buildMaturityRollSweep(rows, plans);
  assert.ok(cells.filter(cell => cell.status === 'ready').every(cell => cell.meanWeeklyPnl === 70));
});

test('grid distinguishes invalid, pending, unavailable, and observed zero P&L', () => {
  const plans = maturityRollSweepConfigs(MATURITY_OPTIONS.slice(0, 2));
  const rows = [
    { ...plans[0], sharpe: 0, cycles: 2, annualizedCyclesPerYear: 52, weeklyReturns: [{ pnl: -10 }, { pnl: 10 }] },
    { ...plans[1], cycles: 0, weeklyReturns: [] },
  ];
  const { cells, best } = buildMaturityRollSweep(rows, plans);
  assert.equal(cells.find(cell => cell.status === 'ready').meanWeeklyPnl, 0);
  assert.equal(best.meanWeeklyPnl, 0);
  assert.equal(cells.filter(cell => cell.status === 'invalid').length, 1);
  assert.equal(cells.filter(cell => cell.status === 'pending').length, 1);
  assert.equal(cells.filter(cell => cell.status === 'unavailable').length, 1);
});
