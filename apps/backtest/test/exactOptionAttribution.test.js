import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exactOptionAttribution, entryIvOptionAttribution } from '../src/lib/exactOptionAttribution.js';
import { blackScholesPrice } from '../src/lib/optionPricing.js';
import { blackScholesDelta } from '../src/lib/optionRisk.js';
import { buildCycleDetail } from '../src/lib/weeklyStraddleBacktest.js';
const HOUR = 3600;
const entryTs = Date.UTC(2025, 9, 10, 8) / 1000;
const expiry = entryTs + 7 * 24 * HOUR;
const leg = { instrumentId: 1, optionType: 'P', strike: 100000, expirationTs: expiry, quantity: -1 };
const point = (spot, ts, impliedVol) => ({ spot, ts, impliedVol,
  mark: blackScholesPrice(leg, spot, ts, impliedVol),
  delta: blackScholesDelta({ spot, strike: leg.strike, yearsToExpiry: (expiry - ts) / (365 * 86400), impliedVol, optionType: 'P' }),
});
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);
test('exact waterfall reconciles a simultaneous large spot and IV move without vanna, volga or residual', () => {
  const previous = point(100000, entryTs, .6);
  const current = point(91000, entryTs + HOUR, .95);
  const parts = exactOptionAttribution({ leg, previous, current });
  close(parts.theta + parts.vega + parts.gamma + parts.delta, leg.quantity * (current.mark - previous.mark));
  close(parts.adjustment, 0);
  assert.ok(Math.abs(parts.vega) > 1);
});
test('time-only changes are theta and volatility-only changes are fully assigned to vega', () => {
  const previous = point(100000, entryTs, .6);
  const time = exactOptionAttribution({ leg, previous, current: point(100000, entryTs + HOUR, .6) });
  close(time.gamma, 0); close(time.vega, 0); close(time.delta, 0);
  const vol = exactOptionAttribution({ leg, previous, current: point(100000, entryTs, .95) });
  close(vol.theta, 0); close(vol.gamma, 0); close(vol.delta, 0);
});
test('mark-implied volatility reconciles rounded provider IV; impossible marks remain explicit adjustments', () => {
  const previous = point(100000, entryTs, .6);
  const current = { ...point(91000, entryTs + HOUR, .95), impliedVol: .9 };
  close(exactOptionAttribution({ leg, previous, current }).adjustment, 0);
  const impossible = { ...current, mark: -100 };
  assert.ok(Math.abs(exactOptionAttribution({ leg, previous, current: impossible }).adjustment) > 1);
});
test('hourly attribution reveals drift while hedges still trade only on the 24-hour schedule', () => {
  const spots = [100000, 94000, 91000, ...Array(22).fill(90000)];
  const quotes = spots.map((spot, index) => {
    const state = point(spot, entryTs + index * HOUR, .6);
    return { instrumentId: 1, ts: state.ts, markPrice: state.mark, impliedVol: state.impliedVol, delta: state.delta };
  });
  const plan = { cycle: 1, entryTs, exitTs: entryTs + 24 * HOUR,
    entryTime: new Date(entryTs * 1000), exitTime: new Date((entryTs + 24 * HOUR) * 1000),
    optionQuantityBtc: 1, entryOptionCashflowUsd: quotes[0].markPrice, legs: [{ ...leg, entryPrice: quotes[0].markPrice }] };
  const rows = buildCycleDetail({ plan, config: { hedgeEnabled: true, hedgeIntervalHours: 24 }, preparedData: {
    indexRows: spots.map((indexPrice, index) => ({ ts: entryTs + index * HOUR, indexPrice })), quotes,
  }});
  assert.ok(Math.abs(rows[2].cumulativeNetDeltaMtmUsd) > 10);
  assert.ok(rows.slice(1, -1).every(row => !row.hedgeTrades.length));
  for (const row of rows) close(row.cumulativeThetaPnlUsd + row.cumulativeGammaPnlUsd + row.cumulativeVegaPnlUsd + row.cumulativeNetDeltaMtmUsd, row.totalPnlUsd);
  const hourlyHedge = buildCycleDetail({ plan, config: { hedgeEnabled: true, hedgeIntervalHours: 1 }, preparedData: {
    indexRows: spots.map((indexPrice, index) => ({ ts: entryTs + index * HOUR, indexPrice })), quotes,
  }});
  for (const row of hourlyHedge) close(row.cumulativeNetDeltaMtmUsd, 0);
});

test('entry-IV waterfall reconciles mark change exactly via theta, gamma, delta and IV mark-to-market', () => {
  const sigma = .6;
  const previous = point(100000, entryTs, sigma);
  const current = point(91000, entryTs + HOUR, .95);
  const parts = entryIvOptionAttribution({ leg, sigma, previous, current });
  close(parts.theta + parts.gamma + parts.delta + parts.ivMtm, leg.quantity * (current.mark - previous.mark));
  assert.ok(Math.abs(parts.ivMtm) > 1, 'IV MtM should absorb the vol repricing');
});

test('entry-IV IV mark-to-market vanishes at expiry regardless of the intermediate vol path', () => {
  const sigma = .6;
  const start = point(100000, entryTs, sigma);
  const mid = point(110000, entryTs + 3 * 24 * HOUR, .9);
  const end = point(95000, expiry, sigma);
  const first = entryIvOptionAttribution({ leg, sigma, previous: start, current: mid });
  const second = entryIvOptionAttribution({ leg, sigma, previous: mid, current: end });
  // Cumulative IV MtM sums the per-interval ivMtm pieces; at expiry the model
  // mark collapses to intrinsic along with the quoted mark, so cumulative IV
  // MtM is q * ((mark_exp - model_exp) - (mark_0 - model_0)) = 0 when entry
  // is calibrated to its own mark.
  close(first.ivMtm + second.ivMtm, 0);
});

test('entry-IV waterfall produces zero vol attribution when sigma never moves', () => {
  const sigma = .6;
  const previous = point(100000, entryTs, sigma);
  const current = point(97000, entryTs + HOUR, sigma);
  const parts = entryIvOptionAttribution({ leg, sigma, previous, current });
  close(parts.ivMtm, 0);
  close(parts.theta + parts.gamma + parts.delta, leg.quantity * (current.mark - previous.mark));
});
