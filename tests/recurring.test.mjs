import test from 'node:test';
import assert from 'node:assert/strict';
import { detectRecurring, forecastMonth, normalizeNote, seriesKey } from '../site/js/core/recurring.js';
import { CATEGORIES, daily, exp } from './helpers.mjs';

test('normalizeNote ignores case, digits and punctuation but keeps non-Latin letters', () => {
  assert.equal(normalizeNote('  Netflix #4821 — HD!  '), 'netflix hd');
  assert.equal(normalizeNote('Café Étoile'), 'café étoile');
  assert.equal(normalizeNote('スーパー 123'), 'スーパー');
  assert.equal(normalizeNote(undefined), '');
  assert.equal(seriesKey(exp('2025-01-01', 5, 'dining', 'Coffee #2')), 'dining|coffee');
});

test('detectRecurring finds monthly series, price steps and variable bills', () => {
  const list = [
    exp('2025-01-01', 1200, 'housing', 'Rent'),
    exp('2025-02-01', 1200, 'housing', 'Rent'),
    exp('2025-03-01', 1200, 'housing', 'Rent'),
    exp('2025-01-10', 15.49, 'subscriptions', 'Netflix'),
    exp('2025-02-10', 15.49, 'subscriptions', 'Netflix'),
    exp('2025-03-10', 17.99, 'subscriptions', 'Netflix'),
    exp('2025-01-20', 80, 'utilities', 'Electric'),
    exp('2025-02-20', 125, 'utilities', 'Electric'),
    exp('2025-03-20', 70, 'utilities', 'Electric'),
    ...daily('2025-03-01', '2025-03-10', 4, 'dining', 'Coffee'),
    exp('2025-03-05', 60, 'health', 'Dentist'),
  ];
  const found = detectRecurring(list, { today: '2025-03-25', categories: CATEGORIES });
  assert.deepEqual(found.map((s) => s.label), ['Rent', 'Electric', 'Netflix']);

  const [rent, electric, netflix] = found;
  assert.equal(rent.monthly, 1200);
  assert.equal(rent.annual, 14400);
  assert.equal(rent.nextDue, '2025-04-01');
  assert.equal(rent.active, true);
  assert.equal(rent.variable, false);

  assert.equal(netflix.monthly, 17.99);
  assert.equal(netflix.previousAmount, 15.49);
  assert.ok(netflix.change > 0.16 && netflix.change < 0.17);

  assert.equal(electric.variable, true);
  assert.equal(electric.monthly, 80);
  assert.equal(electric.change, null);

  const lapsed = detectRecurring(list, { today: '2025-06-01', categories: CATEGORIES });
  assert.ok(lapsed.length === 3 && lapsed.every((s) => !s.active));
});

test('detectRecurring needs a regular monthly rhythm and falls back to the category name', () => {
  const weekly = [exp('2025-03-01', 9, 'dining', 'Pizza'), exp('2025-03-08', 9, 'dining', 'Pizza'), exp('2025-03-15', 9, 'dining', 'Pizza')];
  assert.deepEqual(detectRecurring(weekly, { today: '2025-03-20' }), []);

  const unnamed = [exp('2025-01-05', 50, 'utilities'), exp('2025-02-05', 50, 'utilities')];
  const [series] = detectRecurring(unnamed, { today: '2025-02-10', categories: CATEGORIES });
  assert.equal(series.label, 'Utilities');
  assert.equal(series.count, 2);
});

test('detectRecurring ignores two purchases that merely look monthly', () => {
  const coincidence = [exp('2025-01-10', 54.91, 'shopping', 'Home goods'), exp('2025-02-10', 98.5, 'shopping', 'Home goods')];
  assert.deepEqual(detectRecurring(coincidence, { today: '2025-02-20' }), []);

  const threeTimes = [...coincidence, exp('2025-03-10', 61, 'shopping', 'Home goods')];
  assert.equal(detectRecurring(threeTimes, { today: '2025-03-20' }).length, 1);
});

const rentFor = (...months) => months.map((m) => exp(`${m}-01`, 1200, 'housing', 'Rent'));

test('forecastMonth blends logged spend, recurring bills and the everyday rate', () => {
  const list = [...rentFor('2025-01', '2025-02', '2025-03'), ...daily('2025-01-01', '2025-03-10', 20, 'groceries')];
  const f = forecastMonth({ expenses: list, month: '2025-03', today: '2025-03-10', categories: CATEGORIES });
  assert.equal(f.spent, 1400);
  assert.deepEqual(f.recurringDue, []);
  assert.equal(f.dailyRate, 20);
  assert.equal(f.daysLeft, 21);
  assert.equal(f.projected, 1820);
  assert.equal(f.low, 1736);
  assert.equal(f.high, 1904);
  assert.equal(f.confidence, 'medium');
});

test('forecastMonth adds recurring bills that have not been logged yet', () => {
  const list = [...rentFor('2025-01', '2025-02'), ...daily('2025-01-01', '2025-03-10', 20, 'groceries')];
  const f = forecastMonth({ expenses: list, month: '2025-03', today: '2025-03-10', categories: CATEGORIES });
  assert.equal(f.spent, 200);
  assert.equal(f.recurringDue.length, 1);
  assert.deepEqual(
    { label: f.recurringDue[0].label, amount: f.recurringDue[0].amount, dueDate: f.recurringDue[0].dueDate, overdue: f.recurringDue[0].overdue },
    { label: 'Rent', amount: 1200, dueDate: '2025-03-10', overdue: true },
  );
  assert.equal(f.projected, 200 + 1200 + 420);
});

test('forecastMonth does not double count bills that are already scheduled', () => {
  const list = [...rentFor('2025-01', '2025-02', '2025-03'), ...daily('2025-01-01', '2025-02-25', 20, 'groceries')];
  const f = forecastMonth({ expenses: list, month: '2025-03', today: '2025-02-25', categories: CATEGORIES });
  assert.equal(f.isFuture, true);
  assert.equal(f.scheduled, 1200);
  assert.deepEqual(f.recurringDue, []);
  assert.equal(f.projected, 1200 + 31 * 20);
  assert.equal(f.confidence, 'low');
});

test('forecastMonth is exact for finished months and cautious without history', () => {
  const list = [...rentFor('2025-01', '2025-02'), ...daily('2025-02-01', '2025-02-28', 20, 'groceries')];
  const done = forecastMonth({ expenses: list, month: '2025-02', today: '2025-04-15', categories: CATEGORIES });
  assert.equal(done.isComplete, true);
  assert.equal(done.projected, 1200 + 28 * 20);
  assert.equal(done.low, done.high);
  assert.equal(done.confidence, 'high');

  const fresh = daily('2025-03-01', '2025-03-03', 30, 'dining');
  const early = forecastMonth({ expenses: fresh, month: '2025-03', today: '2025-03-03', categories: CATEGORIES });
  assert.equal(early.rates.historical, null);
  assert.equal(early.dailyRate, 30);
  assert.equal(early.projected, 90 + 30 * 28);
  assert.equal(early.confidence, 'low');
});
