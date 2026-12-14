import test from 'node:test';
import assert from 'node:assert/strict';
import {
  budgetStatus,
  byCategory,
  byDay,
  byMonth,
  byWeek,
  byWeekday,
  calendarHeat,
  dataBounds,
  detectAnomalies,
  needsWants,
  sortNewestFirst,
  spendingStreaks,
  summarize,
  topExpenses,
  total,
} from '../site/js/core/analytics.js';
import { CATEGORIES, daily, exp, settingsWith } from './helpers.mjs';

test('total sums in cents and byCategory ranks categories with shares', () => {
  const list = [exp('2025-03-01', 0.1, 'dining'), exp('2025-03-02', 0.2, 'dining'), exp('2025-03-03', 9.7, 'groceries')];
  assert.equal(total(list.slice(0, 2)), 0.3);

  const rows = byCategory(list, CATEGORIES);
  assert.deepEqual(rows.map((r) => r.id), ['groceries', 'dining']);
  assert.equal(rows[0].share, 0.97);
  assert.equal(rows[1].count, 2);
  assert.equal(rows[1].average, 0.15);
  assert.equal(rows[1].name, 'Dining out');

  const unknown = byCategory([exp('2025-03-01', 5, 'deleted-cat')], CATEGORIES);
  assert.equal(unknown[0].name, 'Deleted Cat');
});

test('byDay zero-fills and byWeekday averages per occurrence', () => {
  const list = [exp('2025-03-03', 10), exp('2025-03-03', 5), exp('2025-03-10', 30), exp('2025-03-11', 7)];
  const days = byDay(list, '2025-03-03', '2025-03-05');
  assert.deepEqual(days.map((d) => [d.date, d.total, d.count]), [
    ['2025-03-03', 15, 2],
    ['2025-03-04', 0, 0],
    ['2025-03-05', 0, 0],
  ]);

  const week = byWeekday(list, '2025-03-03', '2025-03-16', 1);
  assert.deepEqual(week.map((r) => r.dow), [1, 2, 3, 4, 5, 6, 0]);
  assert.equal(week[0].total, 45);
  assert.equal(week[0].occurrences, 2);
  assert.equal(week[0].average, 22.5);
  assert.equal(byWeekday(list, '2025-03-03', '2025-03-16', 0)[0].dow, 0);
});

test('byMonth fills gaps and byWeek clips to the requested range', () => {
  const list = [exp('2025-01-15', 10), exp('2025-03-02', 20), exp('2025-03-31', 5)];
  assert.deepEqual(byMonth(list, '2025-01', '2025-03').map((m) => [m.month, m.total]), [
    ['2025-01', 10],
    ['2025-02', 0],
    ['2025-03', 25],
  ]);

  const weeks = byWeek(list, '2025-03-01', '2025-03-31', 1);
  assert.equal(weeks[0].weekStart, '2025-02-24');
  assert.equal(weeks[0].total, 20);
  assert.equal(weeks.at(-1).weekStart, '2025-03-31');
  assert.equal(weeks.at(-1).total, 5);
  assert.equal(total(weeks.map((w) => ({ amount: w.total }))), 25);
});

test('calendarHeat levels, streaks and summaries', () => {
  const list = [exp('2025-03-02', 10), exp('2025-03-03', 20), exp('2025-03-04', 30), exp('2025-03-05', 40), exp('2025-03-08', 100)];
  const heat = calendarHeat(list, '2025-03-01', '2025-03-08');
  assert.deepEqual(heat.map((d) => d.level), [0, 1, 1, 2, 3, 0, 0, 4]);

  const streaks = spendingStreaks(list, '2025-03-01', '2025-03-08');
  assert.deepEqual(streaks, { noSpendDays: 3, longestNoSpend: 2, currentNoSpend: 0, activeDays: 5 });

  const s = summarize(list, '2025-03-01', '2025-03-08', CATEGORIES);
  assert.equal(s.total, 200);
  assert.equal(s.days, 8);
  assert.equal(s.averagePerDay, 25);
  assert.equal(s.medianTransaction, 30);
  assert.equal(s.biggest.amount, 100);
});

test('needsWants, ordering helpers and data bounds', () => {
  const list = [exp('2025-03-01', 750, 'housing'), exp('2025-03-02', 250, 'dining')];
  assert.deepEqual(needsWants(list, CATEGORIES), { need: 750, want: 250, needShare: 0.75, wantShare: 0.25 });
  assert.deepEqual(sortNewestFirst(list).map((e) => e.date), ['2025-03-02', '2025-03-01']);
  assert.deepEqual(topExpenses(list, 1).map((e) => e.amount), [750]);
  assert.deepEqual(dataBounds(list), { first: '2025-03-01', last: '2025-03-02' });
  assert.equal(dataBounds([]), null);
});

test('budgetStatus tracks pace and the daily allowance for a partial month', () => {
  const settings = settingsWith({ monthlyBudget: 1000, categoryBudgets: { dining: 100, groceries: 400 } });
  const list = [exp('2025-03-02', 90, 'dining'), exp('2025-03-05', 310, 'groceries'), exp('2025-03-20', 500, 'shopping')];
  const status = budgetStatus({ settings, expenses: list, month: '2025-03', today: '2025-03-10' });

  assert.equal(status.spent, 400);
  assert.equal(status.remaining, 600);
  assert.equal(status.status, 'ok');
  assert.equal(status.daysLeft, 21);
  assert.equal(status.dailyAllowance, 28.57);
  assert.deepEqual(status.categories.map((c) => [c.id, c.status]), [['dining', 'warn'], ['groceries', 'ok']]);

  const endOfMonth = budgetStatus({ settings, expenses: list, month: '2025-03', today: '2025-03-31' });
  assert.equal(endOfMonth.spent, 900);
  assert.equal(endOfMonth.status, 'warn');
  assert.equal(endOfMonth.dailyAllowance, 0);

  const future = budgetStatus({ settings, expenses: list, month: '2025-04', today: '2025-03-10' });
  assert.equal(future.spent, 0);
  assert.equal(future.status, 'ok');

  assert.equal(budgetStatus({ settings: settingsWith(), expenses: list, month: '2025-03', today: '2025-03-10' }).status, 'none');
});

test('detectAnomalies flags far-out purchases only in categories with enough history', () => {
  const dining = daily('2025-03-01', '2025-03-08', 20, 'dining');
  const outlier = exp('2025-03-09', 200, 'dining', 'Tasting menu');
  const found = detectAnomalies([...dining, outlier]);
  assert.equal(found.length, 1);
  assert.equal(found[0].expense.id, outlier.id);
  assert.equal(found[0].multiple, 10);

  const tooFew = [exp('2025-03-01', 20, 'travel'), exp('2025-03-02', 20, 'travel'), exp('2025-03-03', 900, 'travel')];
  assert.deepEqual(detectAnomalies(tooFew), []);

  const steady = [...daily('2025-03-01', '2025-03-08', 1200, 'housing'), exp('2025-03-09', 1300, 'housing')];
  assert.deepEqual(detectAnomalies(steady), []);
});
