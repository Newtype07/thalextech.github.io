import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cyclePreviewPosition } from '../src/lib/cyclePreviewPosition.js';
test('weekly preview stays above the bar band and within the viewport at either edge', () => {
  const viewport = { width: 1440, height: 860 };
  for (const x of [10, 720, 1430]) {
    const box = cyclePreviewPosition({ x, y: 720 }, viewport);
    assert.ok(box.left >= 16 && box.left + box.width <= viewport.width - 16);
    assert.ok(box.top >= 16 && box.top + box.height < 720);
  }
});
test('short desktop puts the preview beside the pointer so bars remain accessible', () => {
  const viewport = { width: 1440, height: 600 };
  const anchor = { x: 720, y: 300 };
  const box = cyclePreviewPosition(anchor, viewport);
  assert.ok(box.left > anchor.x || box.left + box.width < anchor.x);
  assert.ok(box.top >= 16 && box.top + box.height <= viewport.height - 16);
});
test('mobile preview is clamped to the available viewport', () => {
  const viewport = { width: 320, height: 740 };
  for (const y of [50, 350, 650]) {
    const box = cyclePreviewPosition({ x: 300, y }, viewport);
    assert.ok(box.left >= 16 && box.left + box.width <= viewport.width - 16);
    assert.ok(box.top >= 16 && box.top + box.height <= viewport.height - 16);
  }
});
