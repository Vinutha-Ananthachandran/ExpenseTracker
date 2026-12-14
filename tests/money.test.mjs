import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, formatSignedPercent, median, parseAmount, pctChange, quantile, sumMoney } from '../site/js/core/money.js';

test('sumMoney avoids floating-point drift', () => {
  assert.equal(sumMoney([0.1, 0.2]), 0.3);
  assert.equal(sumMoney(Array(10).fill(0.1)), 1);
  assert.equal(sumMoney([]), 0);
});

test('parseAmount understands common human formats', () => {
  assert.equal(parseAmount('12'), 12);
  assert.equal(parseAmount('$1,234.50'), 1234.5);
  assert.equal(parseAmount('1.234,56'), 1234.56);
  assert.equal(parseAmount('12,5'), 12.5);
  assert.equal(parseAmount('1,234'), 1234);
  assert.equal(parseAmount(' 7.25 '), 7.25);
  assert.equal(parseAmount('-4'), -4);
  assert.ok(Number.isNaN(parseAmount('abc')));
  assert.ok(Number.isNaN(parseAmount('')));
  assert.ok(Number.isNaN(parseAmount(Infinity)));
  assert.ok(Number.isNaN(parseAmount(null)));
});

test('statistics helpers', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), 0);
  assert.equal(quantile([1, 2, 3, 4, 5], 0.5), 3);
  assert.equal(quantile([10, 20], 0.25), 12.5);
  assert.equal(pctChange(110, 100), 0.1);
  assert.equal(pctChange(5, 0), null);
});

test('formatting helpers', () => {
  assert.equal(formatMoney(1234.5, { currency: 'USD', locale: 'en-US' }), '$1,234.50');
  assert.equal(formatMoney(1234.5, { currency: 'USD', locale: 'en-US', decimals: 0 }), '$1,235');
  assert.equal(formatMoney(5, { currency: 'ZZZ-bad', locale: 'en-US' }), '$5.00');
  assert.equal(formatSignedPercent(0.123), '+12%');
  assert.equal(formatSignedPercent(-0.5), '−50%');
  assert.equal(formatSignedPercent(0.001), '0%');
  assert.equal(formatSignedPercent(null), '—');
});
