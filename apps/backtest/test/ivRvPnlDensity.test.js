import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIvRvPnlDensity, integratePnlDensity } from '../src/lib/ivRvPnlDensity.js';
const fields = ['gammaThetaEntryIvPnlUsd', 'ivMtmPnlUsd', 'netDeltaEntryIvPnlUsd', 'totalPnlUsd'];
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);

test('signed density integrates to each actual P&L total, including kernels truncated at the axis boundary', () => {
  const rows = [
    { ivRvSpread: -.3, gammaThetaEntryIvPnlUsd: -1000, ivMtmPnlUsd: -200, netDeltaEntryIvPnlUsd: 100, totalPnlUsd: -1100 },
    { ivRvSpread: -.05, gammaThetaEntryIvPnlUsd: -2000, ivMtmPnlUsd: -400, netDeltaEntryIvPnlUsd: 200, totalPnlUsd: -2200 },
    { ivRvSpread: .05, gammaThetaEntryIvPnlUsd: 5000, ivMtmPnlUsd: -500, netDeltaEntryIvPnlUsd: 600, totalPnlUsd: 5100 },
    { ivRvSpread: .3, gammaThetaEntryIvPnlUsd: 3000, ivMtmPnlUsd: -300, netDeltaEntryIvPnlUsd: 400, totalPnlUsd: 3100 },
  ];
  const snapshot = structuredClone(rows);
  const { points, domain, totals, observations } = buildIvRvPnlDensity(rows);
  assert.deepEqual(domain, [-30, 30]);
  assert.deepEqual(observations, [-30, -5, 5, 30]);
  for (const key of fields) {
    close(integratePnlDensity(points, key), totals[key]);
    close(totals[key], rows.reduce((sum, row) => sum + row[key], 0));
  }
  for (const point of points) {
    close(point.totalPnlUsd, point.gammaThetaEntryIvPnlUsd + point.ivMtmPnlUsd + point.netDeltaEntryIvPnlUsd);
  }
  assert.ok(points.some(point => point.gammaThetaEntryIvPnlUsd < 0));
  assert.ok(points.some(point => point.gammaThetaEntryIvPnlUsd > 0));
  assert.deepEqual(rows, snapshot);
});

test('density heights combine week counts and P&L while keeping the actual metric axis', () => {
  const row = { ivRvSpread: .05, gammaThetaPnlUsd: 100, totalPnlUsd: 100 };
  const one = buildIvRvPnlDensity([row]);
  const two = buildIvRvPnlDensity([row, row]);
  const peak = one.points.reduce((best, point) => point.totalPnlUsd > best.totalPnlUsd ? point : best);
  assert.equal(peak.spreadVolPoints, 5);
  one.points.forEach((point, index) => close(two.points[index].totalPnlUsd, point.totalPnlUsd * 2));
  close(integratePnlDensity(two.points, 'totalPnlUsd'), 200);
});

test('distant observations expand the symmetric domain without dropping their contribution', () => {
  const model = buildIvRvPnlDensity([{ ivRvSpread: .43, totalPnlUsd: 100 }]);
  assert.deepEqual(model.domain, [-45, 45]);
  close(integratePnlDensity(model.points, 'totalPnlUsd'), 100);
});

test('unavailable spreads are reported separately, not silently assigned to zero', () => {
  const model = buildIvRvPnlDensity([
    { ivRvSpread: NaN, totalPnlUsd: 900 },
    { ivRvSpread: 0, totalPnlUsd: 100 },
  ]);
  assert.equal(model.unavailable.length, 1);
  assert.equal(model.unclassifiedTotals.totalPnlUsd, 900);
  assert.deepEqual(model.observations, [0]);
  close(integratePnlDensity(model.points, 'totalPnlUsd'), 100);
  assert.deepEqual(buildIvRvPnlDensity([]).points, []);
});
