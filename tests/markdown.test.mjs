import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CATEGORIES } from '../site/js/core/categories.js';
import { mdEscape, mdProse, renderMonthlyMarkdown, renderReport, renderWeeklyMarkdown } from '../site/js/core/markdown.js';
import { availableMonths, availableWeeks, buildMonthlyReport, buildWeeklyReport } from '../site/js/core/reports.js';
import { generateSampleData } from '../site/js/core/sample-data.js';
import { defaultSettings } from '../site/js/core/settings.js';
import { daily, exp, settingsWith } from './helpers.mjs';

const weekly = (expenses, weekStart, today, settings = settingsWith()) =>
  renderReport(buildWeeklyReport({ expenses, settings, weekStart, today }), settings);
const monthly = (expenses, month, today, settings = settingsWith()) =>
  renderReport(buildMonthlyReport({ expenses, settings, month, today }), settings);

const lines = (md) => md.split('\n');
const count = (md, text) => md.split(text).length - 1;
const pipes = (line) => (line.match(/(?<!\\)\|/g) ?? []).length;
const startsWithLine = (md, prefix) => lines(md).some((line) => line.startsWith(prefix));
const sectionNames = (md) => lines(md).filter((line) => line.startsWith('## ')).map((line) => line.replace(/^## \S+ /, ''));
const assertLine = (md, expected) => assert.ok(lines(md).includes(expected), `missing line: ${expected}`);

function tables(md) {
  const blocks = [];
  let current = [];
  for (const line of lines(md)) {
    if (line.startsWith('|')) current.push(line);
    else if (current.length) {
      blocks.push(current);
      current = [];
    }
  }
  if (current.length) blocks.push(current);
  return blocks;
}

function assertWellFormed(md) {
  assert.ok(md.startsWith('# '), 'starts with a title');
  assert.ok(md.endsWith('\n') && !md.endsWith('\n\n'), 'ends with a single newline');
  assert.doesNotMatch(md, /\bundefined\b|\bNaN\b|\bnull\b|\bInfinity\b|\[object/);
  assert.doesNotMatch(md, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e]/);
  for (const block of tables(md)) {
    assert.match(block[1], /^(\| :?-{3}:? )+\|$/, `table rule row under: ${block[0]}`);
    for (const row of block) assert.equal(pipes(row), pipes(block[0]), `ragged table row: ${row}`);
  }
}

function assertInert(md) {
  assertWellFormed(md);
  assert.doesNotMatch(md, /^#+ Injected/m);
  for (const line of lines(md)) {
    assert.doesNotMatch(line.replace(/^>( |$)/, ''), /(?<!\\)[<>[]/, `unescaped markup in: ${line}`);
  }
}

const skeleton = (md) =>
  lines(md).map((line) => {
    if (/^#{1,6} /.test(line)) return `heading${line.indexOf(' ')}`;
    if (line.startsWith('|')) return `row:${pipes(line)}`;
    return /^\s*(?:> |- |\d+\. )?/.exec(line)[0];
  });

const HOSTILE =
  'Evil | x\n# Injected heading\n| a | b | <script>alert(1)</script> [click](http://evil.example) `tick` *bold* _it_ ~~x~~ &amp; $x \u202e';
const ESCAPED = mdEscape(HOSTILE);

function nastyData(note, categoryName) {
  const category = { id: 'evil', name: categoryName, emoji: '😈', color: '#ff0000', kind: 'want' };
  const settings = settingsWith({
    monthlyBudget: 800,
    monthlyIncome: 3000,
    categoryBudgets: { evil: 50 },
    categories: [...DEFAULT_CATEGORIES, category],
  });
  const expenses = [
    ...daily('2026-01-01', '2026-01-28', 20, 'groceries', 'Shop'),
    ...daily('2026-02-01', '2026-02-28', 20, 'groceries', 'Shop'),
    ...daily('2026-03-01', '2026-03-20', 20, 'groceries', 'Shop'),
    ...daily('2026-02-01', '2026-02-10', 4, 'dining', note),
    ...daily('2026-02-01', '2026-02-10', 20, 'shopping', 'Gadgets'),
    exp('2026-02-12', 400, 'shopping', note),
    exp('2026-02-07', 300, 'evil', note),
  ];
  for (const [suffix, day] of [['A', '05'], ['B', '06'], ['C', '07'], ['D', '25']]) {
    expenses.push(
      exp(`2025-12-${day}`, 15.49, 'subscriptions', `${note} ${suffix}`),
      exp(`2026-01-${day}`, 15.49, 'subscriptions', `${note} ${suffix}`),
      exp(`2026-02-${day}`, suffix === 'A' ? 19.99 : 15.49, 'subscriptions', `${note} ${suffix}`),
    );
  }
  return { settings, expenses };
}

const nastyRenders = ({ settings, expenses }) => [
  monthly(expenses, '2026-02', '2026-03-05', settings),
  monthly(expenses, '2026-03', '2026-03-20', settings),
  weekly(expenses, '2026-02-09', '2026-03-05', settings),
];

test('mdEscape neutralises Markdown and HTML syntax in free text', () => {
  const cases = [
    ['a|b', 'a\\|b'],
    ['`code`', '\\`code\\`'],
    ['<script>', '\\<script\\>'],
    ['[x](y)', '\\[x\\](y)'],
    ['~~x~~', '\\~\\~x\\~\\~'],
    ['*b*', '\\*b\\*'],
    ['_i_', '\\_i\\_'],
    ['a\\b', 'a\\\\b'],
    ['Tom &amp; Jerry', 'Tom \\&amp; Jerry'],
    ['&#123;', '\\&#123;'],
    ['R&D', 'R&D'],
    ['a\nb\tc\u202ed', 'a b c d'],
    ['  a   b  ', 'a b'],
    ['$5', '\\$5'],
  ];
  for (const [input, expected] of cases) assert.equal(mdEscape(input), expected, JSON.stringify(input));
  assert.equal(mdEscape(null), '');
  assert.equal(mdEscape(undefined), '');
});

test('mdProse keeps dollar amounts readable but escapes everything else', () => {
  assert.equal(mdProse('cost $5 and $abc'), 'cost $5 and \\$abc');
  assert.equal(mdEscape('cost $5 and $abc'), 'cost \\$5 and \\$abc');
  assert.equal(mdProse('a|b <i> *x*'), 'a\\|b \\<i\\> \\*x\\*');
});

test('user text cannot break out of tables, headings or markup', () => {
  const [february, march, week] = nastyRenders(nastyData(HOSTILE, 'Evil | <b>cat</b> [x](y)'));
  for (const md of [february, march, week]) assertInert(md);

  assert.ok(february.includes('😈 Evil \\| \\<b\\>cat\\</b\\> \\[x\\](y)'));
  assert.ok(february.includes(`One-off: ${ESCAPED} $400`));
  assert.ok(february.includes(`| Feb 12 | ${ESCAPED} | 🛍️ Shopping | $400.00 |`));
  assert.ok(startsWithLine(february, `| ${ESCAPED} A | 📺 Subscriptions |`));
  assert.ok(startsWithLine(march, `- ${ESCAPED} D: $15.49, due Mar 25`));
  assert.ok(week.includes('\\[click\\]'));
  assert.ok(!week.includes('[click]('));
});

test('hostile text leaves the document structure unchanged', () => {
  const hostile = nastyRenders(nastyData(HOSTILE, 'Evil | <b>cat</b> [x](y)'));
  const benign = nastyRenders(nastyData('Plain note', 'Plain cat'));
  hostile.forEach((md, i) => {
    assert.ok(md.length > 1000);
    assert.deepEqual(skeleton(md), skeleton(benign[i]));
  });
});

test('rendering is deterministic and leaves the report untouched', () => {
  const { settings, expenses } = generateSampleData({ today: '2026-12-13' });
  const reports = [
    buildWeeklyReport({ expenses, settings, weekStart: '2026-12-07', today: '2026-12-13' }),
    buildMonthlyReport({ expenses, settings, month: '2026-11', today: '2026-12-13' }),
    buildMonthlyReport({ expenses, settings, month: '2026-12', today: '2026-12-13' }),
  ];
  for (const report of reports) {
    const before = structuredClone(report);
    const first = renderReport(report, settings);
    assert.equal(renderReport(report, settings), first);
    assert.deepEqual(report, before);
    assert.doesNotMatch(first, /\d{4}-\d{2}-\d{2}T\d{2}:/);
  }
});

test('empty and future periods render a short status page instead of empty tables', () => {
  const expenses = [exp('2026-01-20', 40, 'dining', 'Lunch')];
  const cases = [
    [weekly(expenses, '2026-03-16', '2026-03-10'), '# 🗓️ Weekly report: Mar 16 – Mar 22, 2026', '> 🔮 This week has not started yet.'],
    [weekly(expenses, '2026-03-09', '2026-03-20'), '# 🗓️ Weekly report: Mar 9 – Mar 15, 2026', '> 📭 Nothing was logged for this week.'],
    [
      weekly(expenses, '2026-03-09', '2026-03-11'),
      '# 🗓️ Weekly report: Mar 9 – Mar 15, 2026',
      '> 📭 Nothing logged yet this week. Add a purchase and this report fills in.',
    ],
    [monthly(expenses, '2026-06', '2026-03-15'), '# 📅 Monthly report: June 2026', '> 🔮 This month has not started yet.'],
    [monthly(expenses, '2026-02', '2026-03-15'), '# 📅 Monthly report: February 2026', '> 📭 No expenses were logged in February 2026.'],
    [
      monthly(expenses, '2026-03', '2026-03-15'),
      '# 📅 Monthly report: March 2026',
      '> 📭 Nothing logged yet this month. Add a purchase and this report fills in.',
    ],
  ];
  for (const [md, title, status] of cases) {
    const rows = lines(md).filter(Boolean);
    assert.equal(rows.length, 4, md);
    assert.deepEqual(rows.slice(0, 3), [title, status, '---']);
    assert.match(rows[3], /^_Generated by PennyPal/);
  }
});

test('a finished week reads as a complete report with a budget and next steps', () => {
  const expenses = [
    exp('2026-02-23', 100, 'groceries', 'Supermarket'),
    exp('2026-02-25', 50, 'dining', 'Pizza'),
    exp('2026-03-02', 120, 'groceries', 'Supermarket'),
    exp('2026-03-04', 200, 'dining', 'Sushi'),
    exp('2026-03-06', 30, 'transport', 'Bus'),
  ];
  const md = weekly(expenses, '2026-03-02', '2026-03-20', settingsWith({ monthlyBudget: 520 }));

  assertWellFormed(md);
  assert.equal(lines(md)[0], '# 🗓️ Weekly report: Mar 2 – Mar 8, 2026');
  assert.deepEqual(sectionNames(md), [
    'At a glance',
    'Compared with the week before',
    'Where it went',
    'Day by day',
    'Biggest purchases',
    'Weekly budget',
    'Next steps',
  ]);
  for (const line of [
    '| Spent | $350.00 | $150.00 | ▲ $200.00 (133%) |',
    '| 🍜 Dining out | $200.00 | `██████░░░░` 57% | ▲ $150.00 (300%) |',
    '| 🚌 Transport | $30.00 | `█░░░░░░░░░` 9% | 🆕 new |',
    '| Tue Mar 3 | No spend | 0 | `░░░░░░░░░░` |',
    '| $120.00 | $350.00 | over by $230.00 | `██████████` 292% 🚨 |',
    '🚨 Over budget',
    '_Your monthly budget of $520.00 scaled to one week._',
    '- ⚠️ Up 133% on the week before: $200 more.',
    '- 🍜 Dining out took the biggest share: $200 (57%).',
    '- Wednesday was the priciest day at $200.',
    '- ✅ 4 no-spend days. Nice restraint.',
    '- ⚠️ Over the $120 weekly budget by $230.',
    '- Aim for about $17.14 a day next week to stay inside the $120 weekly budget.',
    '- Hold Dining out to $50.00 next week and you keep $150.',
  ]) {
    assertLine(md, line);
  }
  assert.doesNotMatch(md, /In progress/);
});

test('a week in progress compares like for like and ignores later entries', () => {
  const expenses = [
    exp('2026-02-23', 10, 'groceries', 'Shop'),
    exp('2026-02-24', 10, 'groceries', 'Shop'),
    exp('2026-02-25', 10, 'groceries', 'Shop'),
    exp('2026-02-27', 500, 'travel', 'Flights'),
    exp('2026-03-02', 40, 'groceries', 'Shop'),
    exp('2026-03-03', 20, 'dining', 'Lunch'),
    exp('2026-03-06', 700, 'shopping', 'Later purchase'),
  ];
  const md = weekly(expenses, '2026-03-02', '2026-03-04', settingsWith({ monthlyBudget: 520 }));

  assertWellFormed(md);
  for (const line of [
    '> ⏳ **In progress:** figures cover Mar 2 – Mar 4, 2026 (day 3 of 7).',
    '| Spent so far | $60.00 |',
    '## 🔁 Compared with the same days last week',
    '| Measure | This week | Feb 23 – Feb 25, 2026 | Change |',
    '| Spent | $60.00 | $30.00 | ▲ $30.00 (100%) |',
    '| Wed Mar 4 | No spend | 0 | `░░░░░░░░░░` |',
    '| Thu Mar 5 | — | — |  |',
    '| $120.00 | $60.00 | $60.00 | `█████░░░░░` 50% ✅ |',
    '- $60.00 is left this week, about $15.00 a day for the remaining 4 days.',
  ]) {
    assertLine(md, line);
  }
  assert.doesNotMatch(md, /Later purchase|Flights|\$700/);
});

test('a finished month explains the budget and the single best saving without repeating itself', () => {
  const expenses = [
    ...daily('2026-01-01', '2026-01-31', 10, 'groceries', 'Weekly shop'),
    ...daily('2026-02-01', '2026-02-28', 10, 'groceries', 'Weekly shop'),
    exp('2026-02-10', 150, 'dining', 'Anniversary dinner'),
  ];
  const settings = settingsWith({ monthlyIncome: 3000, monthlyBudget: 1000, categoryBudgets: { dining: 100 } });
  const md = monthly(expenses, '2026-02', '2026-03-15', settings);

  assertWellFormed(md);
  assert.equal(lines(md)[0], '# 📅 Monthly report: February 2026');
  for (const line of [
    '| Feb 1 | $10.00 | 1 | `█░░░░░░░░░` |',
    '**Acting on these could free up about $50.00 a month, $600 a year.**',
    '1. **🍜 Dining out is $50.00 over its budget** · potential saving $50.00 a month',
    '   - 👉 Plan next month around this limit, or adjust it deliberately.',
    '> 🍜 **Challenge: Keep Dining out under $100 next month**',
    '- ⚠️ **🍜 Dining out is $50.00 over its budget** · potential saving $50.00 a month',
    '  - $150 spent against a $100 limit.',
    '- **$570 under budget**',
    '- **You saved 86% of your income**',
    '| $1,000.00 | $430.00 | $570.00 | `████░░░░░░` 43% ✅ |',
    '| 🍜 Dining out | $100.00 | $150.00 | over by $50.00 | `██████████` 150% 🚨 |',
  ]) {
    assertLine(md, line);
  }
  assert.ok(startsWithLine(md, '| Feb 2 – Feb 8 | $70.00 | 7 |'));
  assert.ok(startsWithLine(md, '| Feb 23 – Feb 28 | $60.00 | 6 |'));
  assert.doesNotMatch(md, /Feb 1 – Feb 1/);
  assert.equal(count(md, 'Plan next month around this limit'), 1);
  assert.doesNotMatch(md, /## 🔮 Forecast|projections, not promises/);
});

test('a month in progress adds a forecast and the bills still to come', () => {
  const expenses = [
    ...daily('2026-02-01', '2026-02-28', 10, 'groceries', 'Weekly shop'),
    ...daily('2026-03-01', '2026-03-15', 40, 'groceries', 'Weekly shop'),
    exp('2026-01-05', 15.49, 'subscriptions', 'Netflix'),
    exp('2026-02-05', 15.49, 'subscriptions', 'Netflix'),
    exp('2026-03-05', 15.49, 'subscriptions', 'Netflix'),
    exp('2026-01-20', 11.99, 'subscriptions', 'Spotify'),
    exp('2026-02-20', 11.99, 'subscriptions', 'Spotify'),
    exp('2026-01-10', 39, 'health', 'Gym'),
    exp('2026-02-10', 39, 'health', 'Gym'),
  ];
  const md = monthly(expenses, '2026-03', '2026-03-15', settingsWith({ monthlyIncome: 3000, monthlyBudget: 1000 }));

  assertWellFormed(md);
  assert.deepEqual(sectionNames(md), [
    'At a glance',
    'Budget',
    'Forecast',
    'Income and savings',
    'Where it went',
    'Needs vs wants',
    'Where you can save',
    'Recurring charges',
    'Week by week',
    'Biggest purchases',
  ]);
  for (const line of [
    '> ⏳ **In progress:** figures cover Mar 1 – Mar 15, 2026 (15 of 31 days). The forecast below estimates the full month.',
    'On pace to finish March 2026 at about **$1,306** (range $1,178 to $1,434, high confidence).',
    '| Logged so far | $615.49 |',
    '| Recurring bills still due | $50.99 |',
    '| Everyday spending for the remaining 16 days (about $40.00 a day) | $640.00 |',
    '| **Projected total** | **$1,306.48** |',
    '⚠️ That is $306 over the $1,000 budget.',
    'Still due this month:',
    '- Gym: $39.00, expected already (not logged yet)',
    '- Spotify: $11.99, due Mar 20',
    '| Gym | 🩺 Health | $39.00 | $468.00 | Mar 10 |',
    '| Netflix | 📺 Subscriptions | $15.49 | $185.88 | Apr 5 |',
    '| Spotify | 📺 Subscriptions | $11.99 | $143.88 | Mar 20 |',
    '| **Total** |  | **$66.48** | **$797.76** |  |',
    '_Generated by PennyPal from your logged expenses. Forecasts and estimates are projections, not promises._',
  ]) {
    assertLine(md, line);
  }
});

test('an unknown category still renders with a fallback label', () => {
  const expenses = [exp('2026-03-03', 25, 'ghost', 'Mystery'), exp('2026-03-04', 10, 'groceries', 'Shop')];
  const md = weekly(expenses, '2026-03-02', '2026-03-20');
  assertWellFormed(md);
  assertLine(md, '- 📦 Ghost took the biggest share: $25.00 (71%).');
  assertLine(md, '| 📦 Ghost | $25.00 | `███████░░░` 71% |');
});

test('settings are optional and unknown report types are rejected', () => {
  const settings = settingsWith();
  const expenses = [exp('2026-03-03', 25, 'dining', 'Lunch'), exp('2026-03-04', 10, 'groceries', 'Shop')];
  const week = buildWeeklyReport({ expenses, settings, weekStart: '2026-03-02', today: '2026-03-20' });
  const month = buildMonthlyReport({ expenses, settings, month: '2026-03', today: '2026-03-20' });

  assert.equal(renderReport(week), renderReport(week, defaultSettings()));
  assert.equal(renderReport(month), renderReport(month, defaultSettings()));
  assert.equal(renderWeeklyMarkdown(week, settings), renderReport(week, settings));
  assert.equal(renderMonthlyMarkdown(month, settings), renderReport(month, settings));
  assert.throws(() => renderReport({ type: 'yearly' }, settings), TypeError);
  assert.throws(() => renderReport(null, settings), TypeError);
});

test('amounts and month names follow the configured currency and locale', () => {
  const sample = generateSampleData({ today: '2026-12-13' });
  const settings = { ...sample.settings, currency: 'EUR', locale: 'de-DE' };
  const md = monthly(sample.expenses, '2026-11', '2026-12-13', settings);

  assertWellFormed(md);
  for (const line of [
    '| Spent | 3.029,30 € |',
    '- About the same as Oktober 2026 (3.177 €).',
    '> 💡 **Savings potential:** about 144 € a month (1.729 € a year). See "Where you can save" below.',
  ]) {
    assertLine(md, line);
  }
  assert.ok(md.includes('| 3.000,00 € | 3.029,30 € | over by 29,30 € |'));
  assert.ok(!md.includes('$'));
});

test('every sample report is well formed across dates, settings and locales', () => {
  for (const today of ['2026-12-13', '2026-12-10', '2026-12-02', '2026-11-30']) {
    const { settings: sampleSettings, expenses } = generateSampleData({ today });
    for (const settings of [sampleSettings, settingsWith(), { ...sampleSettings, weekStartsOn: 0 }]) {
      for (const month of availableMonths({ expenses, today })) assertWellFormed(monthly(expenses, month, today, settings));
      for (const weekStart of availableWeeks({ expenses, settings, today })) assertWellFormed(weekly(expenses, weekStart, today, settings));
    }
  }

  const today = '2026-12-13';
  const { settings: sampleSettings, expenses } = generateSampleData({ today });
  for (const [locale, currency] of [['de-DE', 'EUR'], ['fr-FR', 'EUR'], ['ja-JP', 'JPY'], ['en-GB', 'GBP'], ['en-IN', 'INR']]) {
    const settings = { ...sampleSettings, locale, currency };
    assertWellFormed(monthly(expenses, '2026-11', today, settings));
    assertWellFormed(weekly(expenses, '2026-12-07', today, settings));
  }
});
