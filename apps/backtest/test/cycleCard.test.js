import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cycleCardTitle, pairedContourBands } from '../src/lib/cycleCard.js';

test('straddle title combines matching call and put names without losing contract identity', () => {
  const cycle = { structure: 'straddle', legs: [
    { instrumentName: 'BTC-17OCT25-120000-C' },
    { instrumentName: 'BTC-17OCT25-120000-P' },
  ] };
  assert.equal(cycleCardTitle(cycle), 'BTC-17OCT25-120000 straddle');
});
test('spread and calendar titles retain differing strikes and expiries', () => {
  assert.equal(cycleCardTitle({ structure: 'call_spread', legs: [
    { instrumentName: 'ETH-17OCT25-4000-C' }, { instrumentName: 'ETH-17OCT25-4500-C' },
  ] }), 'ETH-17OCT25-4000/4500 call spread');
  assert.equal(cycleCardTitle({ structure: 'calendar_spread', legs: [
    { instrumentName: 'BTC-17OCT25-120000-C' }, { instrumentName: 'BTC-24OCT25-120000-C' },
  ] }), 'BTC-17OCT25-120000 / BTC-24OCT25-120000 calendar spread');
});
test('shading follows two-root regions and stops across topology changes', () => {
  const rows = [
    { t: 0, scenario: 'base', roots: [100, 100] },
    { t: 1, scenario: 'base', roots: [90, 110] },
    { t: 2, scenario: 'base', roots: [80, 90, 110, 120] },
    { t: 3, scenario: 'base', roots: [85, 115] },
    { t: 4, scenario: 'base', roots: [80, 120] },
    { t: 5, scenario: 'skew_up', roots: [75, 125] },
  ];
  assert.deepEqual(pairedContourBands(rows), [
    [{ t: 0, lower: 100, upper: 100 }, { t: 1, lower: 90, upper: 110 }],
    [{ t: 3, lower: 85, upper: 115 }, { t: 4, lower: 80, upper: 120 }],
  ]);
});
test('missing roots break the shaded region instead of fabricating an interpolated band', () => {
  assert.deepEqual(pairedContourBands([
    { t: 0, scenario: 'base', roots: [90, 110] },
    { t: 1, scenario: 'base', roots: [] },
    { t: 2, scenario: 'base', roots: [80, 120] },
  ]), []);
});
