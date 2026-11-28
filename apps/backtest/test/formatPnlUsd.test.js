import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatPnlUsd } from '../src/lib/formatPnlUsd.js';
test('amounts below 50 cents display as zero without minus signs or scientific prefixes', () => {
  for (const value of [-2.47e-12, 0, -.49, .49]) {
    assert.equal(formatPnlUsd(value), '$0');
    assert.equal(formatPnlUsd(value, { compact: true, signed: true }), '$0');
  }
  assert.equal(formatPnlUsd(.5), '$1');
  assert.equal(formatPnlUsd(-1234, { compact: true }), '−$1.2k');
});
