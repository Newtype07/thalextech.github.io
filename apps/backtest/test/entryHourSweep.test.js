import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEntryHourSweep } from '../src/lib/entryHourSweep.js';

test('hour dial keeps clock positions fixed while partial results arrive', () => {
  const row = { key: 'hour-4', config: { entryHourUtc: 4 }, sharpe: 2.38, weeklyReturns: [{ pnl: 100 }, { pnl: -40 }, { pnl: 0 }] };
  const hours = buildEntryHourSweep([row]);
  assert.equal(hours.length, 24);
  assert.deepEqual(hours.map(slot => slot.hour), Array.from({ length: 24 }, (_, hour) => hour));
  assert.equal(hours[0].result, null);
  assert.equal(hours[4].result.meanPnl, 20);
  assert.equal(hours[4].result.observations, 3);
  assert.equal(hours[4].result.sharpe, 2.38);
  assert.equal(hours[4].result.config, row.config);
  assert.equal(row.meanPnl, undefined);
});

test('hour dial retains losing and zero results and omits unavailable observations', () => {
  const hours = buildEntryHourSweep([
    { config: { entryHourUtc: 0 }, weeklyReturns: [{ pnl: -100 }, { pnl: NaN }] },
    { config: { entryHourUtc: 23 }, weeklyReturns: [{ pnl: 0 }] },
    { config: { entryHourUtc: 2 }, weeklyReturns: [] },
    { config: { entryHourUtc: 25 }, weeklyReturns: [{ pnl: 100 }] },
  ]);
  assert.equal(hours[0].result.meanPnl, -100);
  assert.equal(hours[23].result.meanPnl, 0);
  assert.equal(hours[2].result, null);
  assert.equal(hours.filter(slot => slot.result).length, 2);
});


test('default hour follows highest cumulative P&L, not Sharpe or weekly mean, as results arrive', async () => {
  const { bestEntryHourByPnl } = await import('../src/lib/entryHourSweep.js');
  const first = { config: { entryHourUtc: 4 }, pnl: 100, sharpe: 3, weeklyReturns: [{ pnl: 100 }] };
  const winner = { config: { entryHourUtc: 8 }, pnl: 120, sharpe: 2, weeklyReturns: [{ pnl: 60 }, { pnl: 60 }] };
  assert.equal(bestEntryHourByPnl(buildEntryHourSweep([first])).hour, 4);
  assert.equal(bestEntryHourByPnl(buildEntryHourSweep([first, winner])).hour, 8);
  const negative = { config: { entryHourUtc: 0 }, pnl: -50, weeklyReturns: [{ pnl: -50 }] };
  assert.equal(bestEntryHourByPnl(buildEntryHourSweep([negative])).hour, 0);
  assert.equal(bestEntryHourByPnl(buildEntryHourSweep([])), null);
});
