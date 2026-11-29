import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStrikeDeltaSweep } from '../src/lib/strikeDeltaSweep.js';
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);
const result = (delta, pnl, sharpe) => ({ key: `delta-${delta}`, overrides: { targetDelta: delta },
  config: { targetDelta: delta }, sharpe, weeklyReturns: pnl.map(pnl => ({ pnl })) });

test('petals fill a half circle with angular width proportional to weekly sample volatility', () => {
  const rows = [result(.1, [0, 2, 4], 1), result(.45, [0, 4, 8], 2), result(.25, [0, 6, 12], 3)];
  const snapshot = structuredClone(rows);
  const model = buildStrikeDeltaSweep(rows);
  assert.deepEqual(model.petals.map(row => row.delta), [.45, .25, .1]);
  assert.deepEqual(model.petals.map(row => row.meanPnl), [4, 6, 2]);
  assert.deepEqual(model.petals.map(row => row.volatility), [4, 6, 2]);
  close(model.petals[0].startAngle, -Math.PI / 2);
  close(model.petals.at(-1).endAngle, Math.PI / 2);
  for (let index = 0; index < model.petals.length; index++) {
    const row = model.petals[index];
    close((row.endAngle - row.startAngle) / Math.PI, row.volatility / model.totalVolatility);
    if (index) close(row.startAngle, model.petals[index - 1].endAngle);
  }
  assert.deepEqual(rows, snapshot);
});

test('best mean return sets the circle independently of best Sharpe and cumulative P&L', () => {
  const highReturn = result(.45, [100, 500], 1);
  const highSharpe = result(.35, [240, 260], 3);
  highReturn.pnl = 10;
  highSharpe.pnl = 10000;
  const model = buildStrikeDeltaSweep([highReturn, highSharpe]);
  assert.equal(model.bestReturn.delta, .45);
  assert.equal(model.bestReturn.meanPnl, 300);
  assert.equal(model.petals.find(row => row.sharpe === 3).delta, .35);
});

test('butterfly settings use the varied wing delta and retain original configuration for apply', () => {
  const row = { config: { targetDelta: .25, wingDelta: .1 }, overrides: { wingDelta: .1 },
    weeklyReturns: [{ pnl: 10 }, { pnl: 30 }], sharpe: 2 };
  const model = buildStrikeDeltaSweep([row]);
  assert.equal(model.petals[0].delta, .1);
  assert.equal(model.petals[0].config, row.config);
});

test('missing samples do not invent risk widths; zero volatility gets zero angular share', () => {
  const rows = [result(.45, [10, 10], 2), result(.25, [0, 20], 1), result(.1, [10], 1)];
  const model = buildStrikeDeltaSweep(rows);
  assert.equal(model.unavailable.length, 1);
  assert.equal(model.petals[0].endAngle - model.petals[0].startAngle, 0);
  close(model.petals[1].endAngle - model.petals[1].startAngle, Math.PI);
  assert.equal(buildStrikeDeltaSweep([rows[0]]).totalVolatility, 0);
  assert.equal(buildStrikeDeltaSweep([]).bestReturn, null);
});

test('losing results retain signed mean return instead of being clipped to zero', () => {
  const model = buildStrikeDeltaSweep([result(.25, [-20, -10], -1)]);
  assert.equal(model.petals[0].meanPnl, -15);
  close(model.petals[0].volatility, Math.sqrt(50));
});
