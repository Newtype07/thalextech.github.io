import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildWeekdayHourSweep, weekdayHourSweepConfigs, SWEEP_WEEKDAYS } from '../src/lib/weekdayHourSweep.js';

test('day sweep runs every weekday and hour with matching data offsets', () => {
  const configs = weekdayHourSweepConfigs();
  assert.equal(configs.length, 168);
  assert.equal(new Set(configs.map(config => config.key)).size, 168);
  assert.deepEqual(configs[0].overrides, { entryWeekday: 1, entryHourUtc: 0, hourlyOffset: 0 });
  assert.deepEqual(configs.at(-1).overrides, { entryWeekday: 0, entryHourUtc: 23, hourlyOffset: 23 });
  for (const day of SWEEP_WEEKDAYS) {
    assert.deepEqual(configs.filter(config => config.overrides.entryWeekday === day.value).map(config => config.overrides.entryHourUtc), Array.from({ length: 24 }, (_, i) => i));
  }
});

test('ring keeps Monday inside and Sunday outside regardless of result arrival order', () => {
  const friday = { key: 'friday', config: { entryWeekday: 5, entryHourUtc: 8 }, weeklyReturns: [{ pnl: 100 }, { pnl: -40 }, { pnl: 0 }] };
  const sunday = { config: { entryWeekday: 0, entryHourUtc: 23 }, weeklyReturns: [{ pnl: -200 }] };
  const cells = buildWeekdayHourSweep([sunday, friday]);
  assert.equal(cells.length, 168);
  assert.equal(cells[0].day, 1);
  assert.equal(cells[0].ring, 0);
  assert.equal(cells[0].result, null);
  const selected = cells.find(cell => cell.key === '5-8');
  assert.equal(selected.ring, 4);
  assert.equal(selected.result.meanPnl, 20);
  assert.equal(selected.result.observations, 3);
  assert.equal(selected.result.config, friday.config);
  assert.equal(cells.at(-1).ring, 6);
  assert.equal(cells.at(-1).result.meanPnl, -200);
  assert.equal(friday.meanPnl, undefined);
});

test('zero P&L is a valid observation; missing data is not a zero cell', () => {
  const cells = buildWeekdayHourSweep([
    { config: { entryWeekday: 1, entryHourUtc: 0 }, weeklyReturns: [{ pnl: 0 }] },
    { config: { entryWeekday: 2, entryHourUtc: 0 }, weeklyReturns: [{ pnl: NaN }] },
    { config: { entryWeekday: -1, entryHourUtc: 0 }, weeklyReturns: [{ pnl: 500 }] },
  ]);
  assert.equal(cells[0].result.meanPnl, 0);
  assert.equal(cells.filter(cell => cell.result).length, 1);
});
