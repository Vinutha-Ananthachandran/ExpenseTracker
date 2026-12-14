import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildInsights } from '../site/js/core/insights.js';
import { toCents } from '../site/js/core/money.js';
import { availableMonths, availableWeeks, buildMonthlyReport, buildWeeklyReport, reportPath } from '../site/js/core/reports.js';
import { generateSampleData } from '../site/js/core/sample-data.js';
import { daily, exp, settingsWith } from './helpers.mjs';

const weekly = (expenses, weekStart, today, settings = settingsWith()) => buildWeeklyReport({ expenses, settings, weekStart, today });
const monthly = (expenses, month, today, settings = settingsWith()) => buildMonthlyReport({ expenses, settings, month, today });
const ids = (report) => report.highlights.map((h) => h.id);
const highlight = (report, id) => report.highlights.find((h) => h.id === id);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} should be ${expected}`);

const LAST_WEEK = [exp('2026-02-23', 100, 'groceries', 'Supermarket'), exp('2026-02-25', 50, 'dining', 'Pizza')];

function assertFinite(value, path = 'report') {
  if (typeof value === 'number') assert.ok(Number.isFinite(value), `${path} is ${value}`);
  else if (Array.isArray(value)) value.forEach((item, i) => assertFinite(item, `${path}[${i}]`));
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) assertFinite(item, `${path}.${key}`);
}

test('a finished week is compared with the week before and names the biggest mover', () => {
  const expenses = [
    ...LAST_WEEK,
    exp('2026-03-02', 120, 'groceries', 'Supermarket'),
    exp('2026-03-04', 200, 'dining', 'Sushi'),
    exp('2026-03-06', 30, 'transport', 'Bus'),
  ];
  const r = weekly(expenses, '2026-03-02', '2026-03-20');

  assert.deepEqual([r.type, r.weekStart, r.weekEnd, r.isPartial, r.elapsedDays], ['weekly', '2026-03-02', '2026-03-08', false, 7]);
  assert.deepEqual([r.total, r.count, r.activeDays, r.noSpendDays, r.longestNoSpend], [350, 3, 3, 4, 2]);
  assert.deepEqual([r.previous.start, r.previous.end, r.previous.through, r.previous.total, r.previous.count, r.previous.covered], ['2026-02-23', '2026-03-01', '2026-03-01', 150, 2, true]);
  assert.equal(r.change.amount, 200);
  near(r.change.percent, 4 / 3);

  assert.deepEqual(
    r.categories.map((c) => [c.id, c.total, c.prevTotal, c.delta]),
    [
      ['dining', 200, 50, 150],
      ['groceries', 120, 100, 20],
      ['transport', 30, 0, 30],
    ],
  );
  assert.equal(r.categories[2].change, null);
  assert.deepEqual(r.biggestDay, { date: '2026-03-04', dow: 3, total: 200 });
  assert.deepEqual(r.daily.map((d) => d.dow), [1, 2, 3, 4, 5, 6, 0]);
  assert.deepEqual(r.topExpenses.map((e) => e.note), ['Sushi', 'Supermarket', 'Bus']);

  assert.deepEqual(ids(r), ['vs-previous', 'top-category', 'biggest-day', 'no-spend', 'mover-up']);
  assert.equal(highlight(r, 'vs-previous').tone, 'warn');
  assert.equal(highlight(r, 'vs-previous').text, 'Up 133% on the week before: $200 more.');
  assert.equal(highlight(r, 'biggest-day').text, 'Wednesday was the priciest day at $200.');
  assert.match(highlight(r, 'mover-up').text, /Dining out is up \$150 on the week before/);
  assert.deepEqual(r.nudges, ['Hold Dining out to $50.00 next week and you keep $150.']);
});

test('a week in progress is compared with the same days last week and ignores later entries', () => {
  const expenses = [
    ...LAST_WEEK,
    exp('2026-02-28', 80, 'shopping', 'Shirt'),
    exp('2026-03-02', 120, 'groceries', 'Supermarket'),
    exp('2026-03-04', 200, 'dining', 'Sushi'),
    exp('2026-03-06', 30, 'transport', 'Planned bus pass'),
  ];
  const r = weekly(expenses, '2026-03-04', '2026-03-04');

  assert.equal(r.weekStart, '2026-03-02');
  assert.deepEqual([r.isPartial, r.elapsedDays, r.total, r.count], [true, 3, 320, 2]);
  assert.deepEqual([r.previous.through, r.previous.total, r.previous.covered], ['2026-02-25', 150, true]);
  assert.equal(r.change.amount, 170);
  assert.match(highlight(r, 'vs-previous').text, /on the same days last week/);
  assert.deepEqual(r.daily.map((d) => d.future), [false, false, false, true, true, true, true]);
  assert.deepEqual(r.topExpenses.map((e) => e.note), ['Sushi', 'Supermarket']);
});

test('without a full earlier week there is no comparison and no mover', () => {
  const expenses = [exp('2026-02-26', 40, 'dining', 'Lunch'), exp('2026-03-02', 120, 'groceries', 'Supermarket'), exp('2026-03-03', 60, 'dining', 'Dinner')];
  const r = weekly(expenses, '2026-03-02', '2026-03-20');

  assert.equal(r.previous.covered, false);
  assert.deepEqual(r.change, { amount: null, percent: null });
  for (const id of ['vs-previous', 'mover-up', 'mover-down']) assert.ok(!ids(r).includes(id), id);
  assert.ok(r.nudges.every((n) => !n.startsWith('Hold')));
});

test('a brand-new category is called out but never gets a "hold it to $0" nudge', () => {
  const expenses = [exp('2026-02-23', 50, 'groceries', 'Supermarket'), exp('2026-03-02', 50, 'groceries', 'Supermarket'), exp('2026-03-03', 200, 'dining', 'Sushi')];
  const r = weekly(expenses, '2026-03-02', '2026-03-20');

  assert.match(highlight(r, 'mover-up').text, /Dining out is up \$200/);
  assert.deepEqual(r.nudges, ['Keep logging as you go; steady habits make these reports sharper.']);
});

test('the weekly budget (monthly budget scaled to a week) drives highlights and nudges', () => {
  const settings = settingsWith({ monthlyBudget: 520 });
  const run = (amount, today) => weekly([exp('2026-03-02', amount, 'shopping', 'Jacket')], '2026-03-02', today, settings);

  const over = run(150, '2026-03-20');
  assert.deepEqual([over.budget.weekly, over.budget.status, over.budget.remaining], [120, 'over', -30]);
  assert.equal(highlight(over, 'budget').text, 'Over the $120 weekly budget by $30.00.');
  assert.equal(over.nudges[0], 'Aim for about $17.14 a day next week to stay inside the $120 weekly budget.');

  const close = run(110, '2026-03-20');
  assert.equal(close.budget.status, 'warn');
  assert.equal(highlight(close, 'budget').text, '92% of the $120 weekly budget is used.');

  const under = run(40, '2026-03-20');
  assert.equal(highlight(under, 'budget').tone, 'good');
  assert.equal(highlight(under, 'budget').text, '$80.00 under the $120 weekly budget.');

  const midWeek = run(40, '2026-03-04');
  assert.equal(highlight(midWeek, 'budget'), undefined);
  assert.deepEqual([midWeek.budget.daysLeft, midWeek.budget.dailyAllowance], [4, 20]);
  assert.equal(midWeek.nudges[0], '$80.00 is left this week, about $20.00 a day for the remaining 4 days.');

  const lastDay = run(40, '2026-03-07');
  assert.equal(lastDay.nudges[0], '$80.00 is left this week, about $80.00 a day for the remaining 1 day.');

  assert.equal(weekly([exp('2026-03-02', 40)], '2026-03-02', '2026-03-20').budget.status, 'none');
});

test('future and empty weeks say so instead of inventing numbers', () => {
  const expenses = [exp('2026-03-02', 10, 'dining', 'Coffee')];

  const future = weekly(expenses, '2026-03-16', '2026-03-10');
  assert.deepEqual([future.isFuture, future.hasData, future.elapsedDays, future.total, future.previous.through], [true, false, 0, 0, null]);
  assert.ok(future.daily.every((d) => d.future));
  assert.deepEqual(future.highlights, []);
  assert.deepEqual(future.nudges, ['This week has not started yet.']);

  const quiet = weekly(expenses, '2026-03-09', '2026-03-20');
  assert.deepEqual([quiet.isFuture, quiet.isPartial, quiet.hasData], [false, false, false]);
  assert.deepEqual(quiet.nudges, ['Nothing logged yet. Add a purchase and this report fills in.']);
});

test('weeks follow the configured first day and accept any date inside the week', () => {
  const sunday = weekly([exp('2026-03-03', 10, 'dining', 'Coffee')], '2026-03-04', '2026-03-20', settingsWith({ weekStartsOn: 0 }));
  assert.deepEqual([sunday.weekStart, sunday.weekEnd, sunday.daily[0].dow], ['2026-03-01', '2026-03-07', 0]);
});

test('a finished month adds up the trends, budget, income and weekly breakdown', () => {
  const settings = settingsWith({ monthlyIncome: 3000, monthlyBudget: 1000, categoryBudgets: { dining: 100 } });
  const expenses = [
    ...daily('2026-01-01', '2026-01-31', 10, 'groceries', 'Weekly shop'),
    ...daily('2026-02-01', '2026-02-28', 10, 'groceries', 'Weekly shop'),
    exp('2026-02-10', 150, 'dining', 'Anniversary dinner'),
  ];
  const today = '2026-03-15';
  const r = monthly(expenses, '2026-02', today, settings);

  assert.deepEqual([r.type, r.month, r.start, r.end, r.daysInMonth, r.elapsedDays, r.isPartial], ['monthly', '2026-02', '2026-02-01', '2026-02-28', 28, 28, false]);
  assert.deepEqual([r.total, r.count, r.activeDays, r.noSpendDays], [430, 29, 28, 0]);
  assert.deepEqual([r.previous.month, r.previous.total, r.previous.count, r.previous.covered, r.previous.through], ['2026-01', 310, 31, true, '2026-01-31']);
  assert.equal(r.change.amount, 120);
  near(r.change.percent, 120 / 310);

  assert.deepEqual([r.budget.status, r.budget.spent, r.budget.remaining], ['ok', 430, 570]);
  const dining = r.budget.categories.find((c) => c.id === 'dining');
  assert.deepEqual([dining.budget, dining.spent, dining.status], [100, 150, 'over']);

  assert.deepEqual([r.income.basis, r.income.confidence, r.income.spent, r.income.savings], ['actual', 'high', 430, 2570]);
  near(r.income.savingsRate, 2570 / 3000);
  assert.deepEqual([r.needsWants.need, r.needsWants.want], [280, 150]);
  assert.deepEqual([r.forecast.isComplete, r.forecast.projected], [true, 430]);

  const [groceries, eating] = r.categories;
  assert.deepEqual([groceries.id, groceries.total, groceries.prevTotal, groceries.delta, groceries.budget], ['groceries', 280, 310, -30, null]);
  assert.deepEqual([eating.id, eating.prevTotal, eating.change, eating.budget, eating.budgetUsed], ['dining', 0, null, 100, 1.5]);

  assert.deepEqual(
    r.weeks.map((w) => [w.from, w.to, w.total, w.count]),
    [
      ['2026-02-01', '2026-02-01', 10, 1],
      ['2026-02-02', '2026-02-08', 70, 7],
      ['2026-02-09', '2026-02-15', 220, 8],
      ['2026-02-16', '2026-02-22', 70, 7],
      ['2026-02-23', '2026-02-28', 60, 6],
    ],
  );

  assert.deepEqual(ids(r), ['vs-previous', 'top-category', 'budget', 'savings-rate']);
  assert.equal(highlight(r, 'vs-previous').text, 'Up 39% on January 2026: $120 more.');
  assert.equal(highlight(r, 'budget').text, '$570 under the $1,000 budget.');
  assert.equal(highlight(r, 'savings-rate').text, 'Kept 86% of your income.');
  assert.deepEqual(r.savings, buildInsights({ expenses, settings, month: '2026-02', today }));
  assert.deepEqual(r.recurring, { series: [], monthlyTotal: 0, annualTotal: 0 });
});

test('a month is judged against the average of the three months before it', () => {
  const run = (february) =>
    monthly(
      [exp('2025-11-01', 300, 'groceries', 'Bakery'), exp('2025-12-12', 300, 'groceries', 'Butcher'), exp('2026-01-09', 300, 'groceries', 'Market'), exp('2026-02-10', february, 'groceries', 'Deli')],
      '2026-02',
      '2026-03-15',
    );

  const above = run(600);
  assert.deepEqual(above.average3, { months: 3, average: 300 });
  assert.deepEqual([highlight(above, 'vs-average').tone, highlight(above, 'vs-average').text], ['warn', '100% above your 3-month average of $300.']);
  assert.equal(highlight(run(310), 'vs-average').text, 'Right in line with your 3-month average of $300.');
  assert.deepEqual([highlight(run(150), 'vs-average').tone, highlight(run(150), 'vs-average').text], ['good', '50% below your 3-month average of $300.']);
});

test('a month in progress forecasts the finish and warns when the pace beats the budget', () => {
  const settings = settingsWith({ monthlyIncome: 3000, monthlyBudget: 1000 });
  const history = daily('2026-02-01', '2026-02-28', 10, 'groceries', 'Weekly shop');

  const mid = monthly([...history, ...daily('2026-03-01', '2026-03-15', 40, 'groceries', 'Weekly shop')], '2026-03', '2026-03-15', settings);
  assert.deepEqual([mid.isPartial, mid.elapsedDays, mid.daysInMonth, mid.total, mid.count], [true, 15, 31, 600, 15]);
  assert.deepEqual([mid.previous.through, mid.previous.total], ['2026-02-15', 150]);
  assert.equal(mid.budget.status, 'ok');
  assert.deepEqual([mid.forecast.confidence, mid.forecast.projected], ['high', 1240]);
  assert.deepEqual([mid.income.basis, mid.income.spent, mid.income.savings], ['projected', 1240, 1760]);
  assert.deepEqual([highlight(mid, 'budget').tone, highlight(mid, 'budget').text], ['warn', 'On pace to finish about $240 over the $1,000 budget.']);
  assert.equal(highlight(mid, 'savings-rate').text, 'On pace to keep 59% of your income.');

  const early = monthly([...history, ...daily('2026-03-01', '2026-03-05', 40, 'groceries', 'Weekly shop')], '2026-03', '2026-03-05', settings);
  assert.equal(early.forecast.confidence, 'low');
  assert.deepEqual([highlight(early, 'budget').tone, highlight(early, 'budget').text], ['good', '$800 of the $1,000 budget is left.']);
});

test('recurring charges are read from history up to the end of the report period only', () => {
  const expenses = [
    exp('2026-01-05', 15.49, 'subscriptions', 'Netflix'),
    exp('2026-02-05', 15.49, 'subscriptions', 'Netflix'),
    exp('2026-03-05', 15.49, 'subscriptions', 'Netflix'),
    exp('2026-02-10', 25, 'dining', 'Lunch'),
  ];

  const feb = monthly(expenses, '2026-02', '2026-03-15');
  assert.equal(feb.recurring.series.length, 1);
  const [netflix] = feb.recurring.series;
  assert.deepEqual([netflix.label, netflix.count, netflix.nextDue, netflix.monthly, netflix.annual], ['Netflix', 2, '2026-03-05', 15.49, 185.88]);
  assert.deepEqual([feb.recurring.monthlyTotal, feb.recurring.annualTotal], [15.49, 185.88]);
  assert.equal(monthly(expenses, '2026-03', '2026-03-15').recurring.series[0].count, 3);
});

test('future months, empty months and thin history are handled without surprises', () => {
  const settings = settingsWith({ monthlyIncome: 3000, monthlyBudget: 1000 });
  const expenses = [exp('2026-01-20', 40, 'dining', 'Lunch'), exp('2026-02-10', 60, 'groceries', 'Supermarket')];

  const future = monthly(expenses, '2026-06', '2026-03-15', settings);
  assert.deepEqual([future.isFuture, future.hasData, future.elapsedDays, future.forecast], [true, false, 0, null]);
  assert.deepEqual([future.income.basis, future.income.savings, future.savings.hasData], ['none', null, false]);
  assert.deepEqual([future.recurring.series, future.highlights], [[], []]);
  assert.ok(future.weeks.every((w) => w.future) && future.daily.every((d) => d.future));

  const before = monthly(expenses, '2025-11', '2026-03-15', settings);
  assert.deepEqual([before.hasData, before.isFuture, before.total], [false, false, 0]);

  const thin = monthly(expenses, '2026-02', '2026-03-15', settings);
  assert.deepEqual([thin.previous.covered, thin.change], [false, { amount: null, percent: null }]);
  assert.ok(!ids(thin).includes('vs-previous'));
});

test('availableWeeks and availableMonths list every period with history, newest first', () => {
  const settings = settingsWith();
  const expenses = [exp('2026-01-14', 5), exp('2026-03-02', 5)];
  const today = '2026-03-15';

  assert.deepEqual(availableMonths({ expenses, today }), ['2026-03', '2026-02', '2026-01']);
  assert.deepEqual(availableWeeks({ expenses, settings, today }), [
    '2026-03-09',
    '2026-03-02',
    '2026-02-23',
    '2026-02-16',
    '2026-02-09',
    '2026-02-02',
    '2026-01-26',
    '2026-01-19',
    '2026-01-12',
  ]);
  assert.equal(availableWeeks({ expenses, settings: settingsWith({ weekStartsOn: 0 }), today })[0], '2026-03-15');

  assert.deepEqual([availableMonths({ expenses: [], today }), availableWeeks({ expenses: [], settings, today })], [[], []]);
  const later = [exp('2026-05-01', 5)];
  assert.deepEqual([availableMonths({ expenses: later, today }), availableWeeks({ expenses: later, settings, today })], [[], []]);
});

test('reportPath names files by week start or month', () => {
  assert.equal(reportPath({ type: 'weekly', weekStart: '2026-03-02' }), 'weekly/2026-03-02.md');
  assert.equal(reportPath({ type: 'monthly', month: '2026-02' }), 'monthly/2026-02.md');
});

test('every report built from realistic data is finite and adds up', () => {
  const today = '2026-12-13';
  const { settings, expenses } = generateSampleData({ today });
  const cents = (rows) => rows.reduce((sum, row) => sum + toCents(row.total), 0);
  const weeks = availableWeeks({ expenses, settings, today });
  const months = availableMonths({ expenses, today });
  assert.ok(weeks.length > 20);
  assert.equal(months.length, 6);

  for (const weekStart of weeks) {
    const r = weekly(expenses, weekStart, today, settings);
    assertFinite(r, `week ${weekStart}`);
    assert.equal(cents(r.categories), toCents(r.total), `${weekStart} categories`);
    assert.equal(cents(r.daily), toCents(r.total), `${weekStart} days`);
    assert.equal(r.categories.reduce((n, c) => n + c.count, 0), r.count, `${weekStart} count`);
  }
  for (const month of months) {
    const r = monthly(expenses, month, today, settings);
    assertFinite(r, `month ${month}`);
    assert.equal(cents(r.categories), toCents(r.total), `${month} categories`);
    assert.equal(cents(r.daily), toCents(r.total), `${month} days`);
    assert.equal(cents(r.weeks), toCents(r.total), `${month} weeks`);
    assert.equal(r.weeks.reduce((n, w) => n + w.count, 0), r.count, `${month} week counts`);
    assert.ok(r.forecast.projected >= r.total, `${month} forecast`);
    assert.equal(r.savings.month, month);
    assert.ok(r.highlights.every((h) => ['good', 'warn', 'info'].includes(h.tone)));
  }
});
