import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrapCycleSample, pnlPath, seededRandom, simulateBootstrap } from '../src/lib/bootstrap.js';
import { mean, sampleStdDev } from '../src/lib/statistics.js';

test('samples only closed finite cycles in exit order without mutating source', () => {
  const rows = [
    { closed: true, holdingEndTs: 3, cyclePnlUsd: 30, cycleReturnOnNotional: .01 },
    { closed: false, holdingEndTs: 1, cyclePnlUsd: 999 },
    { closed: true, exitTime: new Date(2000), cyclePnlUsd: -10, cycleReturnOnNotional: -.02 },
    { closed: true, holdingEndTs: 4, cyclePnlUsd: NaN },
  ];
  assert.deepEqual(bootstrapCycleSample(rows), { values: [-10, 30], cycleReturns: [-.02, .01] });
  assert.equal(rows[0].cyclePnlUsd, 30);
});

test('drawdown includes the initial zero P&L peak', () => {
  assert.deepEqual(pnlPath([-5, 2, 10, -8, 1]), { path: [0, -5, -3, 7, -1, 0], total: 0, maxDrawdown: 8 });
  assert.equal(pnlPath([-5, -6]).maxDrawdown, 11);
});

test('seeded simulations are reproducible and new seeds produce new paths', () => {
  const values = [-10, 2, 5, 9, 12], options = { count: 50, seed: 7 };
  assert.deepEqual(simulateBootstrap(values, options), simulateBootstrap(values, options));
  assert.notDeepEqual(simulateBootstrap(values, options).paths, simulateBootstrap(values, { ...options, seed: 8 }).paths);
});

test('permutations preserve every P&L and terminal total while changing drawdowns', () => {
  const values = [-10, -6, 5, 9, 12];
  const result = simulateBootstrap(values, { method: 'shuffle', count: 200 });
  for (const path of result.paths) {
    assert.deepEqual(path.slice(1).map((value, index) => value - path[index]).sort((a, b) => a - b), values.slice().sort((a, b) => a - b));
    assert.equal(path.at(-1), result.actual.total);
  }
  assert.ok(result.totals.every(total => total === result.actual.total));
  assert.ok(new Set(result.drawdowns).size > 1);
  assert.equal(result.bands.at(-1).p05, result.bands.at(-1).p95);
});

test('bootstrap and Gaussian recover their calibrated mean and variance', () => {
  const values = [-10, 2, 5, 9, 12];
  for (const method of ['resample', 'gaussian']) {
    const result = simulateBootstrap(values, { method, count: 5000 });
    assert.ok(Math.abs(mean(result.totals) - mean(values) * values.length) < 1);
    const populationVariance = values.reduce((sum, value) => sum + (value - mean(values)) ** 2, 0) / values.length;
    const expectedStd = Math.sqrt(values.length) * (method === 'gaussian' ? sampleStdDev(values) : Math.sqrt(populationVariance));
    assert.ok(Math.abs(sampleStdDev(result.totals) / expectedStd - 1) < .05);
    assert.ok(result.worstDecileDrawdown >= result.medianDrawdown);
    assert.equal(result.finalPnlStats.average, mean(result.totals));
    for (const [key, probability] of [['p10', .1], ['p25', .25], ['median', .5], ['p75', .75], ['p95', .95]]) {
      const index = (result.totals.length - 1) * probability;
      const lo = Math.floor(index), hi = Math.ceil(index);
      assert.equal(result.finalPnlStats[key], result.totals[lo] + (result.totals[hi] - result.totals[lo]) * (index - lo));
    }
    const position = (result.drawdowns.length - 1) * .9;
    const lower = Math.floor(position), upper = Math.ceil(position);
    assert.equal(result.worstDecileDrawdown, result.drawdowns[lower] + (result.drawdowns[upper] - result.drawdowns[lower]) * (position - lower));
    assert.ok(result.bands.every(point => point.p05 <= point.p25 && point.p25 <= point.median && point.median <= point.p75 && point.p75 <= point.p95));
  }
});

test('bootstrap with replacement keeps returns paired with sampled P&L and ranks Sharpe separately', () => {
  const values = [-100, 200, 500, 900];
  const cycleReturns = [-.04, .02, .01, .03];
  const cyclesPerYear = 49;
  const seed = 7;
  const count = 301;
  const random = seededRandom(seed);
  const sharpe = returns => mean(returns) / sampleStdDev(returns) * 7;
  const expectedSharpes = [];
  const result = simulateBootstrap(values, { cycleReturns, cyclesPerYear, seed, count });
  for (let run = 0; run < count; run++) {
    const indexes = values.map(() => Math.floor(random() * values.length));
    const returns = indexes.map(index => cycleReturns[index]);
    if (new Set(returns).size > 1) expectedSharpes.push(sharpe(returns));
    if (run < result.paths.length) assert.deepEqual(result.paths[run], pnlPath(indexes.map(index => values[index])).path);
  }
  expectedSharpes.sort((a, b) => a - b);
  assert.equal(result.sharpeStats.actual, sharpe(cycleReturns));
  assert.equal(result.sharpeStats.paths, expectedSharpes.length);
  assert.equal(result.sharpeStats.average, mean(expectedSharpes));
  for (const [key, probability] of [['p10', .1], ['p25', .25], ['median', .5], ['p75', .75], ['p95', .95]]) {
    const index = (expectedSharpes.length - 1) * probability;
    const lo = Math.floor(index), hi = Math.ceil(index);
    assert.equal(result.sharpeStats[key], expectedSharpes[lo] + (expectedSharpes[hi] - expectedSharpes[lo]) * (index - lo));
  }
  assert.deepEqual(result.finalPnlStats, simulateBootstrap(values, { seed, count }).finalPnlStats);
  const constant = simulateBootstrap(values, { count: 10, cyclesPerYear, cycleReturns: values.map(() => .1) });
  assert.equal(constant.sharpeStats.paths, 0);
  assert.ok(Number.isNaN(constant.sharpeStats.median));
});

test('timing test detects front-loaded and back-loaded samples symmetrically', () => {
  const values = [...Array(10).fill(10), ...Array(10).fill(-5)];
  const early = simulateBootstrap(values, { method: 'shuffle', count: 2000 });
  const late = simulateBootstrap(values.slice().reverse(), { method: 'shuffle', count: 2000 });
  assert.equal(early.earlyMean, 10);
  assert.equal(early.lateMean, -5);
  assert.ok(early.timingPValue < .01);
  assert.ok(late.timingPValue < .01);
  assert.equal(late.observedTiming, -early.observedTiming);
});

test('constant samples have zero spread; invalid samples are rejected', () => {
  for (const method of ['resample', 'gaussian', 'shuffle']) {
    const result = simulateBootstrap([3, 3, 3, 3], { method, count: 10 });
    assert.deepEqual(result.bands.at(-1), { step: 4, p05: 12, p25: 12, median: 12, p75: 12, p95: 12 });
    assert.equal(result.worstDecileDrawdown, 0);
    assert.equal(result.lossProbability, 0);
    if (method === 'shuffle') assert.equal(result.timingPValue, 1);
  }
  assert.throws(() => simulateBootstrap([1, 2, 3]));
  assert.throws(() => simulateBootstrap([1, 2, 3, NaN]));
  assert.throws(() => simulateBootstrap([1, 2, 3, 4], { method: 'bad' }));
});

test('highlighted shuffle is a real permutation nearest the p90 drawdown', () => {
  const values = [-10, -6, 5, 9, 12, -3, 8];
  const result = simulateBootstrap(values, { method: 'shuffle', count: 500 });
  const example = result.drawdownExample;
  assert.deepEqual(example.path.slice(1).map((value, index) => value - example.path[index]).sort((a, b) => a - b), values.slice().sort((a, b) => a - b));
  assert.equal(example.path.at(-1), result.actual.total);
  assert.equal(example.path[example.peakIndex] - example.path[example.troughIndex], example.maxDrawdown);
  const distance = Math.min(...result.drawdowns.map(value => Math.abs(value - result.worstDecileDrawdown)));
  assert.equal(Math.abs(example.maxDrawdown - result.worstDecileDrawdown), distance);
  assert.equal(simulateBootstrap(values, { method: 'resample', count: 10 }).drawdownExample, null);
});
