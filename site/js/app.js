import { byCategory, byMonth, calendarHeat, dataBounds, inRange, sortNewestFirst, total, budgetStatus, spendingStreaks } from './core/analytics.js';
import { getCategory } from './core/categories.js';
import { addDays, addMonths, formatDate, formatMonthLabel, isIsoDate, isMonthKey, localTodayIso, monthKey, monthStart, startOfWeek } from './core/dates.js';
import { csvToExpenses, expensesToCsv } from './core/csv.js';
import { buildInsights } from './core/insights.js';
import { renderReport } from './core/markdown.js';
import { formatPercent, moneyFormatter } from './core/money.js';
import { forecastMonth } from './core/recurring.js';
import { availableMonths, availableWeeks, buildMonthlyReport, buildWeeklyReport } from './core/reports.js';
import { generateSampleData } from './core/sample-data.js';
import { buildBackup, parseBackup } from './core/validation.js';
import { createStore } from './store.js';

const store = createStore();
const root = document.querySelector('#view');
const dialog = document.querySelector('#expense-dialog');
const form = document.querySelector('#expense-form');
const formError = document.querySelector('#form-error');
const toastEl = document.querySelector('#toast');
const warningEl = document.querySelector('#storage-warning');
const today = localTodayIso();
const charts = [];
let expenseQuery = '';
let expenseCategory = '';
let reportKind = 'monthly';
let reportPeriod = monthKey(today);
let toastTimer;

function h(tag, options = {}, children = []) {
  const element = document.createElement(tag);
  if (options.className) element.className = options.className;
  if (options.text !== undefined) element.textContent = String(options.text);
  if (options.attrs) for (const [key, value] of Object.entries(options.attrs)) {
    if (value !== undefined && value !== null) element.setAttribute(key, String(value));
  }
  if (options.props) for (const [key, value] of Object.entries(options.props)) element[key] = value;
  if (options.on) for (const [event, listener] of Object.entries(options.on)) element.addEventListener(event, listener);
  const append = (child) => {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) child.forEach(append);
    else element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  };
  append(children);
  return element;
}

const button = (text, action, className = 'button button-quiet', attrs = {}) =>
  h('button', { className, attrs: { type: 'button', ...attrs }, text, on: { click: action } });
const cardTitle = (title, subtitle = '') => h('div', { className: 'card-title' }, [
  h('div', {}, [h('h2', { text: title }), subtitle ? h('p', { text: subtitle }) : null]),
]);
const card = (children, className = 'card') => h('section', { className }, children);
const pageHeading = (eyebrow, title, subtitle, action) => h('div', { className: 'page-heading' }, [
  h('div', {}, [h('p', { className: 'eyebrow', text: eyebrow }), h('h1', { text: title }), h('p', { className: 'subtitle', text: subtitle })]),
  action,
]);

function current() { return store.current(); }
function cash(settings, amount, exact = false) { return moneyFormatter(settings, { exact })(amount); }
function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
}
function setTheme(theme) {
  const resolved = theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
  document.documentElement.dataset.theme = resolved;
}
function updateCommon(state) {
  setTheme(state.settings.theme);
  warningEl.hidden = !state.warning;
  warningEl.textContent = state.warning;
  document.querySelector('#today-label').textContent = formatDate(today, state.settings.locale, { weekday: 'long', month: 'long', day: 'numeric' });
}
function chart(canvas, config) {
  if (!globalThis.Chart) return;
  const instance = new globalThis.Chart(canvas, config);
  charts.push(instance);
}
function clearCharts() {
  for (const instance of charts.splice(0)) instance.destroy();
}
function getRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'weekly' || parts[0] === 'monthly') return { route: 'reports', kind: parts[0], period: parts[1] };
  return { route: parts[0] || 'dashboard' };
}
function setActiveNav(route) {
  document.querySelectorAll('[data-route]').forEach((link) => {
    const active = link.dataset.route === route;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}
function render() {
  const state = current();
  updateCommon(state);
  clearCharts();
  const routeInfo = getRoute();
  setActiveNav(routeInfo.route);
  const views = {
    dashboard: renderDashboard,
    expenses: renderExpenses,
    reports: renderReports,
    insights: renderInsights,
    budgets: renderBudgets,
    settings: renderSettings,
  };
  (views[routeInfo.route] ?? renderDashboard)(state, routeInfo);
}

function renderEmpty(state, title, description, actions = []) {
  root.replaceChildren(pageHeading('A FRESH START', title, description));
  root.append(card([
    h('div', { className: 'empty-state' }, [
      h('div', { className: 'empty-emoji', text: '🌱' }),
      h('h2', { text: 'Let’s give your money a little story.' }),
      h('p', { text: 'Add a few expenses to unlock your spending patterns, friendly reports, and practical ways to save.' }),
      button('＋ Add your first expense', () => openExpense(), 'button button-primary'),
      h('div', { className: 'toolbar spacer-top' }, actions),
    ]),
  ]));
}

function renderDashboard(state) {
  const { settings, expenses } = state;
  if (!expenses.length) {
    renderEmpty(state, `Hey${settings.name ? `, ${settings.name}` : ''}! Ready to start?`, 'A few entries are all PennyPal needs to help you spot patterns and build a calmer money routine.', [
      button('Load friendly sample data', loadSample, 'button button-quiet'),
    ]);
    return;
  }
  const month = monthKey(today);
  const report = buildMonthlyReport({ expenses, settings, month, today });
  const forecast = report.forecast ?? forecastMonth({ expenses, month, today, categories: settings.categories });
  const week = buildWeeklyReport({ expenses, settings, weekStart: startOfWeek(today, settings.weekStartsOn), today });
  const insights = buildInsights({ expenses, settings, month, today });
  const bounds = dataBounds(expenses);
  const currentMonthList = inRange(expenses, monthStart(month), today);
  const streaks = spendingStreaks(currentMonthList, monthStart(month), today);
  const hero = h('section', { className: 'hero' }, [
    h('div', { className: 'hero-copy' }, [
      h('p', { className: 'eyebrow', text: `YOUR MONEY, YOUR PACE · ${formatDate(today, settings.locale, { month: 'long', day: 'numeric' })}` }),
      h('h1', { text: `${settings.name ? `You’ve got this, ${settings.name}` : 'A little more clarity, a little less stress.'}` }),
      h('p', { text: report.savings.potentialSavings.monthly > 0
        ? `Your spending has a pattern. This month, a few small tweaks could free up ${cash(settings, report.savings.potentialSavings.monthly)}.`
        : 'Every expense you log makes your next money decision a little easier.' }),
      h('div', { className: 'hero-actions' }, [
        button('＋ Log an expense', () => openExpense(), 'button button-primary'),
        button('See your insights', () => { location.hash = '#/insights'; }, 'button button-quiet'),
      ]),
    ]),
  ]);
  const metrics = h('div', { className: 'metrics' }, [
    metric('Spent this month', cash(settings, report.total), `${report.count} purchases`, '🧾'),
    metric('Month-end forecast', cash(settings, forecast.projected), `${forecast.confidence} confidence`, '🔮'),
    metric('Budget left', settings.monthlyBudget ? cash(settings, report.budget.remaining) : 'Not set', settings.monthlyBudget ? `${report.budget.daysLeft} days left` : 'Set a monthly budget', '🎯'),
    metric('Savings potential', cash(settings, insights.potentialSavings.monthly), 'a month, based on your habits', '💡'),
  ]);
  const grid = h('div', { className: 'dashboard-grid' });
  const trendCanvas = h('canvas', { attrs: { 'aria-label': 'Monthly spending trend chart', role: 'img' } });
  grid.append(card([cardTitle('Your spending rhythm', 'Monthly totals, newest month may be in progress'), h('div', { className: 'chart-wrap' }, trendCanvas)]));
  const categoryCanvas = h('canvas', { attrs: { 'aria-label': 'This month spending by category', role: 'img' } });
  grid.append(card([cardTitle('Where it goes', `${formatMonthLabel(month, settings.locale)} · ${cash(settings, report.total)}`), h('div', { className: 'chart-wrap short' }, categoryCanvas)]));
  const bottom = h('div', { className: 'bottom-grid' });
  const heat = calendarHeat(expenses, addDays(today, -83), today);
  const heatCard = card([
    cardTitle('Your little consistency wins', `${formatDate(bounds.first, settings.locale)} – ${formatDate(bounds.last, settings.locale)}`),
    h('div', { className: 'heat-labels' }, ['M', 'T', 'W', 'T', 'F', 'S', 'S']),
    h('div', { className: 'heatmap', attrs: { 'aria-label': 'Daily expense activity over the last 84 days', role: 'img' } },
      heat.map((day) => h('span', { className: 'heat-cell', attrs: { 'data-level': day.level, title: `${day.date}: ${cash(settings, day.total)}` } }))),
  ]);
  bottom.append(heatCard);
  bottom.append(card([
    cardTitle('This week', week.label),
    h('div', { className: 'streak-card' }, [
      h('span', { className: 'streak-emoji', text: '✨' }),
      h('div', {}, [h('strong', { text: `${week.noSpendDays} no-spend ${week.noSpendDays === 1 ? 'day' : 'days'}` }), h('p', { text: `${cash(settings, week.total)} across ${week.count} purchases this week` })]),
    ]),
    h('div', { className: 'insight-preview spacer-top' }, insights.insights.slice(0, 2).map((item) =>
      h('div', { className: 'insight-row' }, [
        h('span', { className: 'insight-icon', text: item.level === 'warning' ? '⚠️' : item.level === 'win' ? '🎉' : '💡' }),
        h('div', {}, [h('strong', { text: item.title }), h('p', { text: item.action ?? item.detail ?? '' })]),
      ]))),
  ]));
  root.replaceChildren(hero, metrics, grid, bottom);

  const trend = byMonth(expenses, addMonths(month, -5), month);
  chart(trendCanvas, {
    type: 'bar',
    data: {
      labels: trend.map((row) => formatMonthLabel(row.month, settings.locale, { month: 'short' })),
      datasets: [{ data: trend.map((row) => row.total), backgroundColor: '#a58ae9', hoverBackgroundColor: '#7553d9', borderRadius: 8, maxBarThickness: 38 }],
    },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, grid: { color: cssVar('--line') }, ticks: { callback: (v) => cash(settings, v, true) } }, x: { grid: { display: false } } } },
  });
  const categories = byCategory(currentMonthList, settings.categories);
  if (categories.length) chart(categoryCanvas, {
    type: 'doughnut',
    data: { labels: categories.map((c) => c.name), datasets: [{ data: categories.map((c) => c.total), backgroundColor: categories.map((c) => c.color), borderWidth: 3, borderColor: cssVar('--surface'), hoverOffset: 6 }] },
    options: { maintainAspectRatio: false, cutout: '67%', plugins: { legend: { position: 'bottom', labels: { color: cssVar('--muted'), usePointStyle: true, pointStyle: 'circle', padding: 14, font: { size: 10 } } } } },
  });
}

function metric(label, value, foot, icon) {
  return h('section', { className: 'metric' }, [
    h('div', { className: 'metric-top' }, [label, h('span', { className: 'metric-icon', text: icon })]),
    h('div', { className: 'metric-value', text: value }),
    h('div', { className: 'metric-foot', text: foot }),
  ]);
}
function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

function renderExpenses(state) {
  const { settings, expenses } = state;
  const sorted = sortNewestFirst(expenses).filter((expense) => {
    const categoryMatches = !expenseCategory || expense.category === expenseCategory;
    const q = expenseQuery.trim().toLocaleLowerCase();
    return categoryMatches && (!q || expense.note.toLocaleLowerCase().includes(q) || getCategory(settings.categories, expense.category).name.toLocaleLowerCase().includes(q));
  });
  const heading = pageHeading('YOUR EVERYDAY MONEY', 'Expenses', `${expenses.length} logged purchase${expenses.length === 1 ? '' : 's'} — every entry helps.`, button('＋ Add expense', () => openExpense(), 'button button-primary'));
  const toolbar = h('div', { className: 'toolbar' }, [
    h('input', { className: 'control', attrs: { type: 'search', placeholder: 'Search notes or categories', 'aria-label': 'Search expenses' }, props: { value: expenseQuery }, on: { input: (e) => { expenseQuery = e.target.value; renderExpenses(current()); } } }),
    categorySelect(settings, expenseCategory, (value) => { expenseCategory = value; renderExpenses(current()); }, 'All categories'),
    h('span', { className: 'muted', text: `${sorted.length} shown` }),
  ]);
  const rows = sorted.slice(0, 100).map((expense) => expenseRow(expense, settings));
  const table = h('div', { className: 'table-wrap' }, h('table', {}, [
    h('thead', {}, h('tr', {}, ['Date', 'Category', 'Note', 'Amount', ''].map((head) => h('th', { text: head, className: head === 'Amount' ? 'amount' : '' })))),
    h('tbody', {}, rows.length ? rows : [h('tr', {}, h('td', { attrs: { colspan: 5 }, className: 'muted', text: 'No expenses match those filters yet.' }))]),
  ]));
  const content = card([h('div', { className: 'toolbar' }, [toolbar]), h('div', { className: 'spacer-top' }), table]);
  if (sorted.length > 100) content.append(h('p', { className: 'muted spacer-top', text: 'Showing the newest 100 matches. Narrow the filters to find older purchases.' }));
  root.replaceChildren(heading, content);
}

function expenseRow(expense, settings) {
  const category = getCategory(settings.categories, expense.category);
  return h('tr', {}, [
    h('td', { text: formatDate(expense.date, settings.locale) }),
    h('td', {}, h('div', { className: 'category-cell' }, [h('span', { className: 'category-dot', text: category.emoji }), h('span', { text: category.name })])),
    h('td', { className: 'note-cell', text: expense.note || '—', attrs: { title: expense.note || '' } }),
    h('td', { className: 'amount', text: cash(settings, expense.amount, true) }),
    h('td', {}, h('div', { className: 'row-actions' }, [
      h('button', { className: 'icon-button', text: '✎', attrs: { type: 'button', 'aria-label': `Edit ${expense.note || category.name}` }, on: { click: () => openExpense(expense) } }),
      h('button', { className: 'icon-button', text: '⌫', attrs: { type: 'button', 'aria-label': `Delete ${expense.note || category.name}` }, on: { click: () => deleteExpense(expense) } }),
    ])),
  ]);
}

function renderReports(state, routeInfo = {}) {
  const { settings, expenses } = state;
  reportKind = routeInfo.kind ?? reportKind;
  reportPeriod = routeInfo.period ?? reportPeriod;
  if (reportKind === 'weekly' && !isIsoDate(reportPeriod)) reportPeriod = startOfWeek(today, settings.weekStartsOn);
  if (reportKind === 'monthly' && !isMonthKey(reportPeriod)) reportPeriod = monthKey(today);
  const periods = reportKind === 'weekly'
    ? availableWeeks({ expenses, settings, today })
    : availableMonths({ expenses, today });
  const valid = periods.filter((period) => {
    const report = reportKind === 'weekly'
      ? buildWeeklyReport({ expenses, settings, weekStart: period, today })
      : buildMonthlyReport({ expenses, settings, month: period, today });
    return report.hasData;
  });
  let report = reportKind === 'weekly'
    ? buildWeeklyReport({ expenses, settings, weekStart: reportPeriod, today })
    : buildMonthlyReport({ expenses, settings, month: reportPeriod, today });
  const md = renderReport(report, settings);
  const periodControl = h('select', { className: 'control', attrs: { 'aria-label': 'Report period' }, on: { change: (e) => { reportPeriod = e.target.value; location.hash = `#/${reportKind}/${reportPeriod}`; } } },
    valid.map((period) => {
      const label = reportKind === 'weekly'
        ? `${formatDate(period, settings.locale)} week`
        : formatMonthLabel(period, settings.locale);
      return h('option', { text: label, attrs: { value: period, selected: period === reportPeriod } });
    }));
  const kindSelect = h('select', { className: 'control', attrs: { 'aria-label': 'Report type' }, on: { change: (e) => {
    reportKind = e.target.value;
    const latest = reportKind === 'weekly' ? startOfWeek(today, settings.weekStartsOn) : monthKey(today);
    location.hash = `#/${reportKind}/${latest}`;
  } } }, [
    h('option', { text: 'Monthly report', attrs: { value: 'monthly', selected: reportKind === 'monthly' } }),
    h('option', { text: 'Weekly report', attrs: { value: 'weekly', selected: reportKind === 'weekly' } }),
  ]);
  const heading = pageHeading('YOUR MONEY, IN CONTEXT', 'Reports', 'A clearer picture of where it went, and what you can do next.', h('div', { className: 'toolbar' }, [
    kindSelect, periodControl,
    button('Copy Markdown', () => copyText(md), 'button button-quiet'),
    button('Download', () => download(`${reportKind}-${reportPeriod}.md`, md, 'text/markdown'), 'button button-quiet'),
    button('Print', () => window.print(), 'button button-quiet'),
  ]));
  const rendered = card([cardTitle(report.label, reportKind === 'monthly' ? 'Monthly report · includes personalized savings analysis' : 'Weekly report'), h('pre', { className: 'report-text', text: md })]);
  const history = card([cardTitle('Available periods'), h('div', { className: 'report-history' }, valid.slice(0, 12).map((period) => {
    const label = reportKind === 'weekly' ? formatDate(period, settings.locale) : formatMonthLabel(period, settings.locale);
    return h('button', { className: period === reportPeriod ? 'selected' : '', text: label, on: { click: () => { reportPeriod = period; location.hash = `#/${reportKind}/${period}`; } } });
  }))]);
  root.replaceChildren(heading, h('div', { className: 'report-layout' }, [rendered, history]));
}

function renderInsights(state) {
  const { settings, expenses } = state;
  const month = monthKey(today);
  const analysis = buildInsights({ expenses, settings, month, today });
  const heading = pageHeading('A FRIENDLY MONEY COACH', 'Smart insights', `${formatMonthLabel(month, settings.locale)} · observations from your own history.`);
  if (!analysis.hasData) {
    renderEmpty(state, 'Your insights are warming up.', 'Log a few expenses this month and PennyPal will look for patterns worth your attention.');
    return;
  }
  const plan = h('section', { className: 'saving-plan' }, [
    h('p', { className: 'eyebrow', text: `ABOUT ${cash(settings, analysis.potentialSavings.monthly)} A MONTH IN POTENTIAL SAVINGS` }),
    h('h2', { text: analysis.plan.headline }),
    h('p', { text: `${cash(settings, analysis.potentialSavings.annual)} estimated over a year. These are possibilities, not promises—choose what fits your life.` }),
    analysis.plan.challenge ? h('p', { className: 'spacer-top', text: `${analysis.plan.challenge.emoji} ${analysis.plan.challenge.title} — ${analysis.plan.challenge.detail}` }) : null,
  ]);
  const steps = card([
    cardTitle('Your small-steps plan', 'A few realistic moves with the biggest possible impact'),
    h('div', { className: 'insight-cards' }, analysis.plan.steps.map((step, index) =>
      h('article', { className: 'insight-card' }, [
        h('p', { className: 'eyebrow', text: `STEP ${index + 1}` }),
        h('h3', { text: step.title }),
        h('p', { text: step.action }),
        step.impactMonthly > 0 ? h('span', { className: 'insight-impact', text: `About ${cash(settings, step.impactMonthly)}/month${step.estimate ? ' · estimate' : ''}` }) : null,
      ]))),
  ]);
  const findings = card([
    cardTitle('Patterns PennyPal noticed'),
    h('div', { className: 'insight-cards' }, analysis.insights.map((item) =>
      h('article', { className: 'insight-card' }, [
        h('span', { className: `pill ${item.level === 'warning' ? 'warn' : item.level === 'win' ? 'good' : ''}`, text: item.level }),
        h('h3', { className: 'spacer-top', text: item.title }),
        item.detail ? h('p', { text: item.detail }) : null,
        item.action ? h('p', { text: `Try: ${item.action}` }) : null,
        item.impactMonthly > 0 ? h('p', { className: 'insight-impact', text: `Potential: ${cash(settings, item.impactMonthly)}/month${item.estimate ? ' (estimate)' : ''}` }) : null,
      ]))),
  ]);
  root.replaceChildren(heading, plan, steps, h('div', { className: 'spacer-top' }), findings);
}

function renderBudgets(state) {
  const { settings, expenses } = state;
  const month = monthKey(today);
  const status = budgetStatus({ settings, expenses, month, today });
  const heading = pageHeading('GENTLE GUARDRAILS', 'Budgets', 'Budgets are guide rails, not grades. Tune them to your real life.', button('Edit budgets', () => { location.hash = '#/settings'; }, 'button button-primary'));
  const overall = card([
    cardTitle('Monthly spending', `${formatMonthLabel(month, settings.locale)} · ${status.daysLeft} days left`),
    settings.monthlyBudget ? budgetRow('All expenses', status.spent, status.budget, status.usedRatio, settings) : h('p', { className: 'muted', text: 'Set a monthly budget in Settings to track your pace.' }),
    settings.monthlyBudget ? h('div', { className: 'toolbar spacer-top' }, [
      h('span', { className: 'pill', text: `${cash(settings, status.remaining)} left` }),
      h('span', { className: 'pill', text: `${cash(settings, status.dailyAllowance)}/day suggested pace` }),
      h('span', { className: `pill ${status.status === 'over' ? 'warn' : status.status === 'ok' ? 'good' : ''}`, text: status.status === 'none' ? 'No budget' : `${formatPercent(status.usedRatio)} used` }),
    ]) : null,
  ]);
  const categories = card([
    cardTitle('Category limits', 'Set or change these in Settings'),
    settings.categoryBudgets && Object.keys(settings.categoryBudgets).length
      ? h('div', { className: 'budget-list' }, status.categories.map((row) => budgetRow(row.name, row.spent, row.budget, row.usedRatio, settings, row.emoji)))
      : h('p', { className: 'muted', text: 'No category budgets yet. Add a few in Settings to keep an eye on your favorite categories.' }),
  ]);
  root.replaceChildren(heading, overall, h('div', { className: 'spacer-top' }), categories);
}
function budgetRow(label, spent, budget, ratio, settings, emoji = '✨') {
  const tone = ratio >= 1 ? 'over' : ratio >= .85 ? 'warn' : '';
  const fill = h('div', {
    className: `progress-fill ${tone}`,
    props: { style: { width: `${Math.min(100, Math.max(0, ratio * 100))}%` } },
  });
  const track = h('div', {
    className: 'progress-track',
    attrs: {
      role: 'progressbar',
      'aria-valuemin': 0,
      'aria-valuemax': 100,
      'aria-valuenow': Math.min(100, Math.round(ratio * 100)),
      'aria-label': `${label} budget used`,
    },
  }, fill);
  return h('div', { className: 'budget-row' }, [
    h('div', { className: 'budget-label', text: `${emoji} ${label}` }),
    track,
    h('div', { className: 'budget-value', text: `${cash(settings, spent)} / ${cash(settings, budget)}` }),
  ]);
}

function renderSettings(state) {
  const { settings, expenses } = state;
  const profile = h('form', { className: 'card settings-panel', on: { submit: (e) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    try {
      store.setSettings({
        name: data.get('name'), currency: data.get('currency'), locale: data.get('locale'),
        monthlyIncome: Number(data.get('income') || 0), monthlyBudget: Number(data.get('budget') || 0),
        theme: data.get('theme'),
      });
      showToast('Your preferences are saved.');
    } catch (error) { showToast(error.message); }
  } } }, [
    cardTitle('Your money preferences', 'PennyPal saves everything in this browser.'),
    settingInput('Your name (optional)', 'name', settings.name, 'text'),
    settingInput('Currency (3-letter code)', 'currency', settings.currency, 'text'),
    settingInput('Locale', 'locale', settings.locale, 'text'),
    settingInput('Monthly income', 'income', settings.monthlyIncome, 'number', { min: 0, step: '.01' }),
    settingInput('Monthly spending budget', 'budget', settings.monthlyBudget, 'number', { min: 0, step: '.01' }),
    h('label', {}, ['Appearance', h('select', { className: 'control', attrs: { name: 'theme' } }, ['auto', 'light', 'dark'].map((theme) => h('option', { text: theme[0].toUpperCase() + theme.slice(1), attrs: { value: theme, selected: settings.theme === theme } })))]),
    h('button', { className: 'button button-primary', attrs: { type: 'submit' }, text: 'Save preferences' }),
  ]);
  const categoryPanel = card([
    cardTitle('Category budgets', 'Leave a limit at zero to skip it.'),
    h('form', { className: 'settings-panel', on: { submit: (e) => {
      e.preventDefault();
      const budgets = {};
      new FormData(e.currentTarget).forEach((value, id) => { if (Number(value) > 0) budgets[id] = Number(value); });
      try { store.setSettings({ categoryBudgets: budgets }); showToast('Category budgets saved.'); }
      catch (error) { showToast(error.message); }
    } } }, [
      ...settings.categories.map((category) => h('label', { className: 'category-budget-setting' }, [
        h('span', { text: `${category.emoji} ${category.name}` }),
        h('input', { attrs: { name: category.id, type: 'number', min: 0, step: '.01', placeholder: 'No limit' }, props: { value: settings.categoryBudgets[category.id] ?? '' } }),
      ])),
      h('button', { className: 'button button-primary', attrs: { type: 'submit' }, text: 'Save category limits' }),
    ]),
  ]);
  const dataPanel = card([
    cardTitle('Your data', `${expenses.length} expenses stored locally in this browser.`),
    h('p', { className: 'subtitle', text: 'Download a backup regularly. Nothing is sent to a server.' }),
    h('div', { className: 'toolbar spacer-top' }, [
      button('Export backup (.json)', exportJson, 'button button-primary'),
      button('Export expenses (.csv)', exportCsv, 'button button-quiet'),
      button('Import backup or CSV', () => document.querySelector('#import-file').click(), 'button button-quiet'),
      button('Load sample data', loadSample, 'button button-quiet'),
      button('Clear all data', clearData, 'button button-danger'),
    ]),
  ]);
  root.replaceChildren(pageHeading('YOUR SETTINGS', 'Settings', 'Make PennyPal feel like yours, and keep your data safe.'), h('div', { className: 'settings-grid' }, [profile, categoryPanel]), h('div', { className: 'spacer-top' }), dataPanel);
}

function settingInput(label, name, value, type, extra = {}) {
  return h('label', {}, [label, h('input', { attrs: { name, type, ...extra }, props: { value } })]);
}

function categorySelect(settings, selected, onChange, firstLabel = 'Choose a category') {
  return h('select', { className: 'control', attrs: { 'aria-label': 'Expense category' }, props: { value: selected }, on: { change: (e) => onChange(e.target.value) } }, [
    h('option', { text: firstLabel, attrs: { value: '' } }),
    ...settings.categories.map((category) => h('option', { text: `${category.emoji} ${category.name}`, attrs: { value: category.id, selected: category.id === selected } })),
  ]);
}

function openExpense(expense = null) {
  const state = current();
  form.reset();
  formError.textContent = '';
  form.elements.id.value = expense?.id ?? '';
  form.elements.date.value = expense?.date ?? today;
  form.elements.amount.value = expense?.amount ?? '';
  form.elements.note.value = expense?.note ?? '';
  document.querySelector('#expense-form-title').textContent = expense ? 'Edit an expense' : 'Add an expense';
  const select = form.elements.category;
  select.replaceChildren(...state.settings.categories.map((category) => {
    const option = document.createElement('option');
    option.value = category.id;
    option.textContent = `${category.emoji} ${category.name}`;
    option.selected = category.id === (expense?.category ?? 'groceries');
    return option;
  }));
  dialog.showModal();
  form.elements.amount.focus();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(form);
  try {
    const expense = { date: data.get('date'), amount: Number(data.get('amount')), category: data.get('category'), note: data.get('note') };
    if (data.get('id')) store.update(data.get('id'), expense);
    else store.add(expense);
    dialog.close();
    showToast(data.get('id') ? 'Expense updated.' : 'Expense saved. Nice work!');
  } catch (error) { formError.textContent = error.message; }
});
document.querySelector('#quick-add').addEventListener('click', () => openExpense());
document.querySelector('#close-dialog').addEventListener('click', () => dialog.close());
document.querySelector('#cancel-dialog').addEventListener('click', () => dialog.close());

function deleteExpense(expense) {
  if (!confirm(`Delete ${expense.note || 'this expense'}?`)) return;
  store.remove(expense.id);
  showToast('Expense deleted.');
}
function loadSample() {
  if (current().expenses.length && !confirm('Replace your current expenses with friendly sample data? Export a backup first if you want to keep them.')) return;
  try {
    const data = generateSampleData({ today });
    store.loadSample(data);
    showToast('Sample data loaded — take a look around!');
  } catch (error) { showToast(error.message); }
}
function clearData() {
  if (!confirm('Clear all expenses and reset settings? This only affects data saved in this browser.')) return;
  try { store.clearAll(); showToast('Your local data has been cleared.'); }
  catch (error) { showToast(error.message); }
}
function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportJson() {
  const state = current();
  download(`pennypal-backup-${today}.json`, `${JSON.stringify(buildBackup(state), null, 2)}\n`, 'application/json');
  showToast('Backup downloaded.');
}
function exportCsv() {
  download(`pennypal-expenses-${today}.csv`, `\uFEFF${expensesToCsv(current().expenses, current().settings.categories)}`, 'text/csv;charset=utf-8');
  showToast('CSV downloaded.');
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); showToast('Report copied as Markdown.'); }
  catch { showToast('Clipboard access is unavailable in this browser.'); }
}

document.querySelector('#import-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    let imported;
    let notices = [];
    if (file.name.toLowerCase().endsWith('.csv')) {
      const parsed = csvToExpenses(text, { categories: current().settings.categories });
      if (parsed.errors.length) throw new Error(parsed.errors.join('\n'));
      imported = { settings: current().settings, expenses: parsed.expenses };
      notices = parsed.warnings;
    } else {
      const parsed = parseBackup(text.replace(/^\uFEFF/, ''));
      if (!parsed.ok) throw new Error(parsed.errors.join('\n'));
      imported = { settings: parsed.hasSettings ? parsed.settings : current().settings, expenses: parsed.expenses };
      notices = [...parsed.errors, ...parsed.warnings];
    }
    const result = store.mergeImport(imported);
    notices = [...notices, ...result.warnings];
    showToast(`Imported ${result.added} expense${result.added === 1 ? '' : 's'}${notices.length ? ` · ${notices.length} warning(s)` : ''}.`);
  } catch (error) { showToast(`Import failed: ${error.message}`); }
  finally { event.target.value = ''; }
});

store.subscribe((state) => {
  updateCommon(state);
  render();
});
window.addEventListener('hashchange', render);
render();
