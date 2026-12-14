import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildInsights } from '../site/js/core/insights.js';
import { daily, exp, settingsWith } from './helpers.mjs';

const find = (out, kind) => out.insights.find((i) => i.kind === kind);

test('buildInsights returns nothing for empty, future or data-free months', () => {
  const run = (expenses, month) => buildInsights({ expenses, settings: settingsWith(), month, today: '2026-02-20' });
  for (const out of [run([], '2026-02'), run([exp('2026-02-05', 10)], '2026-05'), run([exp('2026-01-05', 10)], '2026-02')]) {
    assert.equal(out.hasData, false);
    assert.deepEqual(out.insights, []);
    assert.equal(out.potentialSavings.monthly, 0);
    assert.deepEqual(out.plan.steps, []);
  }
});

test('a finished month flags creep, celebrates wins and counts each category once', () => {
  const expenses = [
    ...daily('2026-01-01', '2026-01-31', 20, 'groceries', 'Weekly shop'),
    ...daily('2026-01-01', '2026-01-31', 10, 'dining', 'Lunch'),
    ...daily('2026-02-01', '2026-02-28', 10, 'groceries', 'Weekly shop'),
    ...daily('2026-02-01', '2026-02-28', 20, 'dining', 'Lunch'),
  ];
  const settings = settingsWith({ categoryBudgets: { dining: 400 } });
  const out = buildInsights({ expenses, settings, month: '2026-02', today: '2026-03-10' });

  const creep = out.insights.find((i) => i.id === 'creep:dining');
  assert.equal(creep.level, 'warning');
  assert.equal(creep.impactMonthly, 280);
  assert.equal(creep.estimate, false);
  assert.equal(creep.target, 280);
  assert.match(creep.title, /100% above your usual/);

  const win = out.insights.find((i) => i.id === 'win:groceries');
  assert.equal(win.level, 'win');
  assert.match(win.title, /down 50%/);

  const budget = out.insights.find((i) => i.id === 'budget:dining');
  assert.equal(budget.impactMonthly, 160);

  assert.equal(out.insights[0].id, 'creep:dining');
  assert.equal(out.potentialSavings.items.length, 1);
  assert.equal(out.potentialSavings.monthly, 280);
  assert.equal(out.potentialSavings.annual, 3360);
  assert.match(out.plan.headline, /\$280 a month, \$3,360 a year/);
  assert.equal(out.plan.steps[0].id, 'creep:dining');
  assert.equal(out.plan.challenge.id, 'cap:dining');
  assert.match(out.plan.challenge.title, /Keep Dining out under \$280/);
});

test('a month in progress compares like-for-like days and extrapolates the overspend', () => {
  const expenses = [...daily('2026-01-01', '2026-01-31', 10, 'dining', 'Lunch'), ...daily('2026-02-01', '2026-02-15', 30, 'dining', 'Lunch')];
  const out = buildInsights({ expenses, settings: settingsWith(), month: '2026-02', today: '2026-02-15' });

  assert.deepEqual(out.window, { start: '2026-02-01', end: '2026-02-28', days: 28, elapsed: 15, isPartial: true, early: false });
  const creep = find(out, 'creep');
  assert.equal(creep.level, 'warning');
  assert.equal(creep.impactMonthly, 560);
  assert.equal(creep.estimate, true);
  assert.equal(creep.target, 280);
  assert.match(creep.title, /200% above your usual/);
  assert.match(creep.detail, /^So far this month/);
});

test('the first days of a month are not judged against history', () => {
  const expenses = [...daily('2026-01-01', '2026-01-31', 10, 'dining', 'Lunch'), ...daily('2026-02-01', '2026-02-03', 100, 'dining', 'Lunch')];
  const out = buildInsights({ expenses, settings: settingsWith({ monthlyIncome: 3000 }), month: '2026-02', today: '2026-02-03' });

  assert.equal(out.window.early, true);
  assert.equal(out.insights.some((i) => i.kind === 'creep' || i.kind === 'savings-rate'), false);
});

test('frequent small purchases are surfaced as a leak with a conservative saving', () => {
  const expenses = [...daily('2026-02-01', '2026-02-20', 50, 'groceries', 'Supermarket'), ...daily('2026-02-01', '2026-02-12', 4, 'dining', 'Coffee')];
  const out = buildInsights({ expenses, settings: settingsWith(), month: '2026-02', today: '2026-03-05' });

  const leak = find(out, 'leak');
  assert.match(leak.title, /Coffee: 12 small purchases/);
  assert.equal(leak.category, 'dining');
  assert.equal(leak.impactMonthly, 24);
  assert.equal(leak.estimate, true);
  assert.match(leak.detail, /\$48\.00/);
  assert.match(leak.action, /\$6\.00 a week/);
  assert.equal(out.potentialSavings.monthly, 24);
  assert.equal(find(out, 'no-spend').level, 'win');
});

test('the subscription audit totals active recurring wants and notes price hikes', () => {
  const dates = ['2025-11-05', '2025-12-05', '2026-01-05', '2026-02-05'];
  const bills = [
    ['Netflix', [15.99, 15.99, 15.99, 17.99]],
    ['Spotify', [11.99, 11.99, 11.99, 11.99]],
    ['Cloud storage', [9.99, 9.99, 9.99, 9.99]],
  ];
  const expenses = bills.flatMap(([note, amounts]) => dates.map((date, i) => exp(date, amounts[i], 'subscriptions', note)));
  const out = buildInsights({ expenses, settings: settingsWith(), month: '2026-02', today: '2026-02-20' });

  const audit = out.insights.find((i) => i.id === 'subscriptions');
  assert.match(audit.title, /3 recurring charges cost \$39\.97 a month/);
  assert.equal(audit.impactMonthly, 9.99);
  assert.equal(audit.estimate, true);
  assert.match(audit.action, /Netflix/);

  const hike = find(out, 'price-hike');
  assert.equal(hike.level, 'info');
  assert.equal(hike.impactMonthly, 0);
  assert.match(hike.title, /Netflix went up 13%/);
  assert.match(hike.detail, /\$15\.99 to \$17\.99/);

  assert.equal(out.potentialSavings.monthly, 9.99);
  assert.equal(out.potentialSavings.annual, 119.88);
  assert.equal(out.insights.some((i) => i.kind === 'creep' || i.kind === 'leak'), false);
});

test('a month heading past its budget gets a pace tip once there is enough history', () => {
  const settings = settingsWith({ monthlyBudget: 1000 });
  const run = (amount, through) =>
    buildInsights({ expenses: daily('2026-02-01', through, amount, 'groceries', 'Supermarket'), settings, month: '2026-02', today: through });

  const pace = run(40, '2026-02-20').insights.find((i) => i.id === 'budget:pace');
  assert.equal(pace.level, 'tip');
  assert.equal(pace.estimate, true);
  assert.equal(pace.impactMonthly, 0);
  assert.equal(pace.title, 'On pace to finish $120 over budget');
  assert.match(pace.detail, /\$800 spent so far \(80% of \$1,000\) with 8 days to go.*\$1,120/);
  assert.match(pace.action, /\$25\.00 a day.*\$40\.00/);

  assert.equal(run(30, '2026-02-20').insights.some((i) => i.id === 'budget:pace'), false);
  assert.equal(run(100, '2026-02-03').insights.some((i) => i.id === 'budget:pace'), false);
});

test('budget insights cover overspending, nearing the limit and finishing under', () => {
  const settings = settingsWith({ monthlyBudget: 1000, categoryBudgets: { dining: 100 } });
  const over = buildInsights({
    expenses: [exp('2026-02-03', 150, 'dining', 'Dinner'), exp('2026-02-10', 1000, 'housing', 'Rent')],
    settings,
    month: '2026-02',
    today: '2026-03-05',
  });
  assert.equal(over.insights.find((i) => i.id === 'budget:over').title, 'Over budget by $150');
  const dining = over.insights.find((i) => i.id === 'budget:dining');
  assert.equal(dining.level, 'warning');
  assert.equal(dining.impactMonthly, 50);
  assert.equal(dining.target, 100);
  assert.equal(over.potentialSavings.monthly, 50);

  const warn = buildInsights({ expenses: [exp('2026-02-05', 900, 'housing', 'Rent')], settings, month: '2026-02', today: '2026-02-20' });
  const heads = warn.insights.find((i) => i.id === 'budget:warn');
  assert.equal(heads.level, 'tip');
  assert.match(heads.title, /^90% of your budget is used/);
  assert.match(heads.detail, /remaining 8 days/);
  assert.match(heads.action, /\$12\.50 a day/);

  const under = buildInsights({ expenses: [exp('2026-02-05', 600, 'housing', 'Rent')], settings, month: '2026-02', today: '2026-03-05' });
  const win = under.insights.find((i) => i.id === 'budget:under');
  assert.equal(win.level, 'win');
  assert.equal(win.title, '$400 under budget');
});

test('the savings rate is graded against income', () => {
  const settings = settingsWith({ monthlyIncome: 3000 });
  const rate = (spent) => {
    const expenses = [exp('2026-02-10', spent, 'housing', 'Rent')];
    return find(buildInsights({ expenses, settings, month: '2026-02', today: '2026-03-05' }), 'savings-rate');
  };

  assert.equal(rate(1000).level, 'win');
  assert.match(rate(1000).title, /saved 67% of your income/);
  assert.equal(rate(2600).level, 'tip');
  assert.match(rate(2600).action, /\$200 more a month/);
  assert.equal(rate(2900).level, 'warning');
  assert.equal(rate(3200).level, 'warning');
  assert.match(rate(3200).title, /\$200 more than you earned/);
});

test('weekend spikes and one-off purchases are context, not counted as savings', () => {
  const expenses = [];
  for (let day = 1; day <= 28; day += 1) {
    const date = `2026-02-${String(day).padStart(2, '0')}`;
    const weekend = [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
    expenses.push(exp(date, weekend ? 50 : 10, 'entertainment', 'Outing'));
  }
  expenses.push(...daily('2026-02-01', '2026-02-10', 20, 'shopping', 'Gadgets'), exp('2026-02-12', 400, 'shopping', 'Headphones'));
  const out = buildInsights({ expenses, settings: settingsWith(), month: '2026-02', today: '2026-03-05' });

  const weekend = find(out, 'weekend');
  assert.equal(weekend.level, 'info');
  assert.match(weekend.title, /Weekends cost [\d.]+x more per day/);

  const oneOff = find(out, 'one-off');
  assert.match(oneOff.title, /Headphones \$400/);
  assert.match(oneOff.detail, /20\.0x your typical/);

  assert.equal(weekend.impactMonthly + oneOff.impactMonthly, 0);
  assert.equal(out.potentialSavings.monthly, 0);
  assert.match(out.plan.headline, /Nothing obvious to cut/);
  assert.equal(out.plan.challenge.id, 'no-spend');
});

test('the plan only says you are tracking well when there is nothing to act on', () => {
  const settings = settingsWith({ monthlyBudget: 1000, monthlyIncome: 3000 });
  const headline = (expenses, month, today, overrides = settings) => buildInsights({ expenses, settings: overrides, month, today }).plan.headline;

  const steady = [...daily('2026-02-01', '2026-02-28', 40, 'groceries', 'Shop'), ...daily('2026-03-01', '2026-03-15', 40, 'groceries', 'Shop')];
  const pace = buildInsights({ expenses: steady, settings, month: '2026-03', today: '2026-03-15' });
  assert.equal(find(pace, 'budget').id, 'budget:pace');
  assert.equal(pace.potentialSavings.monthly, 0);
  assert.match(pace.plan.headline, /worth a look/);

  assert.match(headline([exp('2026-02-05', 900, 'housing', 'Rent')], '2026-02', '2026-02-20', settingsWith({ monthlyBudget: 1000 })), /worth a look/);
  assert.match(headline([exp('2026-02-10', 2600, 'housing', 'Rent')], '2026-02', '2026-03-05', settingsWith({ monthlyIncome: 3000 })), /worth a look/);
  assert.match(headline([exp('2026-02-05', 600, 'housing', 'Rent')], '2026-02', '2026-03-05', settingsWith({ monthlyBudget: 1000 })), /tracking well/);
});
