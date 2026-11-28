import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCycleDetail } from '../src/lib/weeklyStraddleBacktest.js';
const entryTs = Date.UTC(2025, 9, 10, 8) / 1000;
const quotes = [0, 3600].map(offset => ({ ts: entryTs + offset, instrumentId: 1, markPrice: 1000 - offset / 3600, impliedVol: .6, delta: .5 }));
const indexRows = quotes.map(quote => ({ ts: quote.ts, indexPrice: 100000 }));
const plan = { cycle: 1, entryTs, exitTs: entryTs + 3600,
  entryTime: new Date(entryTs * 1000), exitTime: new Date((entryTs + 3600) * 1000),
  entryOptionCashflowUsd: 1000, optionQuantityBtc: 1,
  legs: [{ instrumentId: 1, optionType: 'C', strike: 100000, expirationTs: entryTs + 7 * 86400, quantity: -1 }],
};
test('cycle detail reuses prepared quote indexes without rescanning the full quote universe', () => {
  const config = { hedgeEnabled: true, hedgeIntervalHours: 24 };
  const expected = buildCycleDetail({ plan, preparedData: { indexRows, quotes }, config });
  const guardedQuotes = new Proxy(quotes, { get(target, key, receiver) {
    if (key === Symbol.iterator) throw new Error('Full quote universe rescanned despite existing index');
    return Reflect.get(target, key, receiver);
  }});
  const actual = buildCycleDetail({ plan, config, preparedData: {
    indexRows, quotes: guardedQuotes,
    indexes: { quoteByTsInstrumentId: new Map(quotes.map(quote => [quote.ts, new Map([[quote.instrumentId, quote]])])) },
  }});
  assert.deepEqual(actual, expected);
});
