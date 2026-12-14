import assert from 'node:assert/strict';
import { test } from 'node:test';
import { monthKey } from '../site/js/core/dates.js';
import { buildInsights } from '../site/js/core/insights.js';
import { toCents } from '../site/js/core/money.js';
import { detectRecurring } from '../site/js/core/recurring.js';
import { generateSampleData } from '../site/js/core/sample-data.js';
import { normalizeSettings } from '../site/js/core/settings.js';
import { validateExpenses } from '../site/js/core/validation.js';

const TODAY = '2026-12-13';

test('the same inputs always give the same data and the seed changes it', () => {
  const data = generateSampleData({ today: TODAY });
  assert.deepEqual(generateSampleData({ today: TODAY }), data);
  assert.deepEqual(generateSampleData({ today: TODAY, months: 6, seed: 42 }), data);
  assert.notDeepEqual(generateSampleData({ today: TODAY, seed: 7 }).expenses, data.expenses);
});

test('the demo data is valid, ordered and never dated after today', () => {
  for (const today of [TODAY, '2026-12-02', '2026-01-01', '2024-02-29']) {
    const { settings, expenses } = generateSampleData({ today });
    const result = validateExpenses(expenses, { categories: settings.categories });
    assert.deepEqual(result.errors, [], today);
    assert.deepEqual(result.warnings, [], today);
    assert.equal(new Set(expenses.map((e) => e.id)).size, expenses.length, today);
    assert.ok(expenses.every((e) => e.date <= today), today);
    const dates = expenses.map((e) => e.date);
    assert.deepEqual(dates, [...dates].sort(), today);
    assert.deepEqual(normalizeSettings(settings), settings, today);
  }
});

test('asking for fewer months returns the tail of a longer history', () => {
  const short = generateSampleData({ today: TODAY, months: 3 }).expenses;
  const long = generateSampleData({ today: TODAY, months: 12 }).expenses;
  assert.deepEqual(short, long.filter((e) => e.date >= '2026-10-01'));
});

test('today must be a real YYYY-MM-DD date', () => {
  for (const bad of [undefined, null, '', '12/13/2026', '2026-13-01', '2026-02-30', 20261213]) {
    assert.throws(() => generateSampleData({ today: bad }), TypeError, String(bad));
  }
  assert.throws(() => generateSampleData(), TypeError);
});

test('months is floored and clamped between one month and two years', () => {
  const firstDate = (months) => generateSampleData({ today: TODAY, months }).expenses[0].date;
  for (const months of [1, 0, -3, 'abc', NaN, null]) assert.equal(firstDate(months), '2026-12-01', String(months));
  assert.equal(firstDate(2.9), '2026-11-01');
  assert.equal(firstDate(24), '2025-01-01');
  assert.equal(firstDate(100), '2025-01-01');
});

test('the default demo data is pinned so the committed sample and reports stay reproducible', () => {
  const { expenses } = generateSampleData({ today: TODAY });
  assert.equal(expenses.length, 292);
  assert.equal(expenses[0].date, '2026-07-01');
  assert.equal(expenses.at(-1).date, TODAY);
  assert.equal(expenses.reduce((sum, e) => sum + toCents(e.amount), 0), 1749114);
});

test('the demo data holds a story the analytics can find', () => {
  for (const today of [TODAY, '2026-12-02', '2026-11-30']) {
    const { settings, expenses } = generateSampleData({ today });
    const labels = detectRecurring(expenses, { today, categories: settings.categories }).map((s) => s.label);
    for (const name of ['Rent', 'Netflix', 'Spotify', 'Disney+', 'Cloud storage', 'Gym membership']) {
      assert.ok(labels.includes(name), `${today}: ${name} is not detected as recurring`);
    }
    const out = buildInsights({ expenses, settings, month: monthKey(today), today });
    assert.ok(out.insights.some((i) => i.kind === 'price-hike' && /Netflix/.test(i.title)), `${today}: no Netflix price hike`);
    assert.ok(out.potentialSavings.monthly > 0, `${today}: no savings found`);
  }
});
