import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSweepResultBuffer } from '../src/lib/sweepResultBuffer.js';

function mockAnimationFrames(context) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.requestAnimationFrame = callback => setTimeout(callback, 16);
  globalThis.cancelAnimationFrame = clearTimeout;
  context.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
}

test('streaming sweep defers color metrics and batches redraws', context => {
  mockAnimationFrames(context);
  let reads = 0;
  const publications = [];
  const buffer = createSweepResultBuffer(168, rows => publications.push(rows));
  for (let index = 0; index < 168; index++) {
    buffer.push(index, { key: String(index), sharpe: 1,
      weeklyReturns: Array.from({ length: 110 }, (_, cycle) => ({ get pnl() { reads++; return cycle - 40; } })),
    });
  }
  assert.equal(publications.length, 1, 'first result appears immediately; the rest are batched');
  assert.equal(reads, 0, 'streaming results does not calculate unselected color metrics');
  context.mock.timers.tick(16);
  assert.equal(publications.length, 2);
  assert.equal(publications[1].length, 168);
  assert.equal(publications[0][0], publications[1][0], 'completed rows keep their identity');
  assert.equal(publications[1][0].sweepMetrics.meanPnl, 14.5);
  assert.equal(reads, 110, 'only the metric requested for this result reads its sample');
  assert.equal(publications[1][0].sweepMetrics.meanPnl, 14.5);
  assert.equal(reads, 110, 'repeated reads reuse the cached metric');
  buffer.flush();
  assert.equal(publications.length, 2, 'completion does not publish the same snapshot twice');
});

test('completion flush preserves out-of-order results and cancels the pending timer', context => {
  mockAnimationFrames(context);
  const publications = [];
  const buffer = createSweepResultBuffer(3, rows => publications.push(rows));
  const row = key => ({ key, sharpe: 1, weeklyReturns: [{ pnl: 3 }] });
  buffer.push(2, row('last'));
  buffer.push(0, row('first'));
  buffer.flush();
  assert.deepEqual(publications.at(-1).map(row => row.key), ['first', 'last']);
  context.mock.timers.tick(1000);
  assert.equal(publications.length, 2);
});
