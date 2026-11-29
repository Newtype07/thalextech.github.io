import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildWeekdayHourSweep, weekdayHourSweepConfigs, SWEEP_WEEKDAYS } from '../src/lib/weekdayHourSweep.js';
import { sweepMetricValue } from '../src/lib/sweepColors.js';

test('color metrics distinguish median from mean and use sample P&L volatility', () => {
  const cells = buildWeekdayHourSweep([{
    config: { entryWeekday: 1, entryHourUtc: 8 }, sharpe: 1.7,
    weeklyReturns: [0, 0, 30, NaN].map(pnl => ({ pnl })),
  }]);
  const result = cells.find(cell => cell.key === '1-8').result;
  assert.equal(sweepMetricValue(result, 'meanPnl'), 10);
  assert.equal(sweepMetricValue(result, 'medianPnl'), 0);
  assert.equal(sweepMetricValue(result, 'volatility'), Math.sqrt(300));
  assert.equal(result.sharpe, 1.7);
  assert.equal(sweepMetricValue(result, 'winRate'), 1 / 3);
});

test('day sweep runs every weekday and hour with matching data offsets', () => {
  const configs = weekdayHourSweepConfigs();
  assert.equal(configs.length, 168);
  assert.equal(new Set(configs.map(config => config.key)).size, 168);
  assert.deepEqual(configs[0].overrides, { entryWeekday: 1, entryHourUtc: 0, hourlyOffset: 0, minWeeklyDteDays: 0, maxWeeklyDteDays: 14 });
  assert.deepEqual(configs.at(-1).overrides, { entryWeekday: 0, entryHourUtc: 23, hourlyOffset: 23, minWeeklyDteDays: 0, maxWeeklyDteDays: 14 });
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
  assert.equal(selected.result, friday);
  assert.equal(cells.at(-1).ring, 6);
  assert.equal(cells.at(-1).result, sunday);
});

test('zero P&L is a valid observation; missing data is not a zero cell', () => {
  const cells = buildWeekdayHourSweep([
    { config: { entryWeekday: 1, entryHourUtc: 0 }, weeklyReturns: [{ pnl: 0 }] },
    { config: { entryWeekday: 2, entryHourUtc: 0 }, weeklyReturns: [{ pnl: NaN }] },
    { config: { entryWeekday: -1, entryHourUtc: 0 }, weeklyReturns: [{ pnl: 500 }] },
  ]);
  assert.equal(sweepMetricValue(cells[0].result, 'meanPnl'), 0);
  assert.equal(cells.filter(cell => cell.result).length, 1);
});


test('closest-expiry search is scoped to the 7D day-hour sweep', () => {
  const weekly = weekdayHourSweepConfigs(7);
  const tuesday = weekly.find(cell => cell.overrides.entryWeekday === 2 && cell.overrides.entryHourUtc === 7).overrides;
  assert.ok(tuesday.minWeeklyDteDays < 3 + 1 / 24);
  assert.ok(tuesday.maxWeeklyDteDays > 10 + 1 / 24);
  for (const maturity of [14, 30, NaN]) {
    assert.equal(weekdayHourSweepConfigs(maturity)[0].overrides.minWeeklyDteDays, undefined);
    assert.equal(weekdayHourSweepConfigs(maturity)[0].overrides.maxWeeklyDteDays, undefined);
  }
});

test('Tuesday 07:00 trades the nearest Friday expiry instead of producing an empty sweep cell', async () => {
  const { prepareBacktestData, runWeeklyStraddleBacktest } = await import('../src/lib/weeklyStraddleBacktest.js');
  const entryTs = Date.UTC(2025, 5, 10, 7) / 1000; // Tuesday 07:00 UTC
  const expiries = [Date.UTC(2025, 5, 13, 8) / 1000, Date.UTC(2025, 5, 20, 8) / 1000];
  const exitTs = entryTs + 7 * 86400;
  const instruments = expiries.flatMap((expirationTs, index) => ['C', 'P'].map((optionType, side) => ({
    instrumentId: index * 2 + side, name: `BTC-${expirationTs}-100000-${optionType}`,
    expirationTs, strike: 100000, optionType,
  })));
  const config = { start: new Date(entryTs * 1000), end: new Date(expiries[1] * 1000), entryWeekday: 2, entryHourUtc: 7, hedgeEnabled: false };
  const data = {
    indexRows: [entryTs, exitTs, ...expiries].map(ts => ({ ts, indexPrice: 100000 })),
    quoteSnapshots: [
      [entryTs, instruments.map(instrument => [instrument.instrumentId, 2000, .5, instrument.optionType === 'C' ? 500000 : -500000])],
      [exitTs, instruments.filter(instrument => instrument.expirationTs > exitTs).map(instrument => [instrument.instrumentId, 1000, .5, instrument.optionType === 'C' ? 500000 : -500000])],
    ], instruments,
  };
  const preparedData = prepareBacktestData({ ...data, config });
  assert.equal(runWeeklyStraddleBacktest({ preparedData, config }).counts.closedCycles, 0);
  const cell = weekdayHourSweepConfigs(7).find(cell => cell.overrides.entryWeekday === 2 && cell.overrides.entryHourUtc === 7);
  const result = runWeeklyStraddleBacktest({ preparedData, config: { ...config, ...cell.overrides } });
  assert.equal(result.counts.closedCycles, 2);
  assert.equal(result.cycleSummary[0].expirationTs, expiries[1]);
  assert.ok(Math.abs(result.cycleSummary[0].dteDays - (10 + 1 / 24)) < 1e-9);
});
