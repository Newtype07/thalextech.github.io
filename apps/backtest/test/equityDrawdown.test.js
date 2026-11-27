import { test } from 'node:test';
import assert from 'node:assert/strict';
import { equityDrawdown } from '../src/lib/equityDrawdown.js';
const rows = values => values.map(endingEquityUsd => ({ endingEquityUsd }));
test('drawdown locates the worst peak to trough, including an initial loss', () => {
  assert.deepEqual(equityDrawdown(rows([-5, 10, 7, -3, 20, 15])), { amount: -13, peakIndex: 1, troughIndex: 3 });
  assert.deepEqual(equityDrawdown(rows([-10, -6, -12])), { amount: -12, peakIndex: -1, troughIndex: 2 });
});
test('empty and rising paths have no drawdown; missing values do not reset the peak', () => {
  assert.deepEqual(equityDrawdown([]), { amount: 0, peakIndex: -1, troughIndex: -1 });
  assert.equal(equityDrawdown(rows([1, 2, 3])).amount, 0);
  assert.deepEqual(equityDrawdown(rows([10, NaN, 4])), { amount: -6, peakIndex: 0, troughIndex: 2 });
});
