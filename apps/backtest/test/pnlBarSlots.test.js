import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scaleUtc } from 'd3';
import { pnlBarSlots } from '../src/lib/pnlBarSlots.js';
const start = Date.UTC(2025, 0, 3, 8);
const week = 7 * 86400000;
const rows = Array.from({ length: 4 }, (_, i) => ({ entryTime: new Date(start + i * week), exitTime: new Date(start + (i + 1) * week) }));
const x = scaleUtc().domain([rows[0].entryTime, rows.at(-1).exitTime]).range([40, 440]);
test('first, middle, and last full-week PnL bars have equal widths', () => {
  const widths = pnlBarSlots(rows, x, 40, 440).map(slot => slot.right - slot.left);
  assert.deepEqual(widths, [100, 100, 100, 100]);
});
test('bar bounds stay adjacent and cover the complete plotting range', () => {
  const slots = pnlBarSlots(rows, x, 40, 440);
  assert.equal(slots[0].left, 40);
  assert.equal(slots.at(-1).right, 440);
  slots.slice(1).forEach((slot, i) => assert.equal(slot.left, slots[i].right));
  assert.deepEqual(pnlBarSlots([], x, 40, 440), []);
  assert.deepEqual(pnlBarSlots([rows[0]], x, 40, 440), [{ left: 40, right: 440 }]);
});
