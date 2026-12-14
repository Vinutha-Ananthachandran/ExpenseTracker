import {
  budgetStatus,
  byDay,
  byWeek,
  dataBounds,
  inRange,
  needsWants,
  spendingStreaks,
  statusFor,
  summarize,
  topExpenses,
  total,
} from './analytics.js';
import { getCategory } from './categories.js';
import { addDays, addMonths, dayOfWeek, formatMonthLabel, formatWeekLabel, monthEnd, monthKey, monthRange, monthStart, periodWindow, startOfWeek, weekdayName } from './dates.js';
import { buildInsights } from './insights.js';
import { formatPercent, moneyFormatter, pctChange, round2, sumMoney } from './money.js';
import { detectRecurring, forecastMonth } from './recurring.js';
import { plural } from './text.js';

const NEAR_FLAT = 0.05;
const MOVER_SHARE = 0.05;
const AVERAGE_MONTHS = 3;

const highlight = (id, tone, text) => ({ id, tone, text });

const emptyStats = () => ({
  days: 0,
  total: 0,
  count: 0,
  averagePerDay: 0,
  averagePerTransaction: 0,
  medianTransaction: 0,
  biggest: null,
  activeDays: 0,
  noSpendDays: 0,
  categories: [],
});

const periodStats = (expenses, from, to, categories) => (to ? summarize(expenses, from, to, categories) : emptyStats());

// A comparison only means something when tracking covered the whole earlier period.
const compare = (current, previous, covered) => ({
  amount: covered ? round2(current - previous) : null,
  percent: covered ? pctChange(current, previous) : null,
});

const dailyRows = (list, from, to, today) => byDay(list, from, to).map((d) => ({ ...d, dow: dayOfWeek(d.date), future: d.date > today }));

function biggestDayOf(daily) {
  let best = null;
  for (const d of daily) if (d.total > 0 && (!best || d.total > best.total)) best = d;
  return best ? { date: best.date, dow: best.dow, total: best.total } : null;
}

function withDeltas(rows, previousRows) {
  const before = new Map(previousRows.map((r) => [r.id, r.total]));
  return rows.map((r) => {
    const prevTotal = before.get(r.id) ?? 0;
    return { ...r, prevTotal, delta: round2(r.total - prevTotal), change: pctChange(r.total, prevTotal) };
  });
}

// Every category seen in either period, with its swing between them.
function swings(rows, previousRows) {
  const now = new Map(rows.map((r) => [r.id, r]));
  const before = new Map(previousRows.map((r) => [r.id, r]));
  return [...new Set([...now.keys(), ...before.keys()])].map((id) => {
    const row = now.get(id) ?? before.get(id);
    const current = now.get(id)?.total ?? 0;
    const prevTotal = before.get(id)?.total ?? 0;
    return { id, name: row.name, emoji: row.emoji, total: current, prevTotal, delta: round2(current - prevTotal) };
  });
}

function biggestSwings(list, floor) {
  const material = list.filter((s) => Math.abs(s.delta) >= floor && Math.abs(s.delta) >= 1);
  const up = material.filter((s) => s.delta > 0).sort((a, b) => b.delta - a.delta || a.id.localeCompare(b.id))[0] ?? null;
  const down = material.filter((s) => s.delta < 0).sort((a, b) => a.delta - b.delta || a.id.localeCompare(b.id))[0] ?? null;
  return { up, down };
}

function expenseRow(e, categories) {
  const c = getCategory(categories, e.category);
  return { id: e.id, date: e.date, amount: e.amount, category: e.category, categoryName: c.name, emoji: c.emoji, note: e.note };
}

function weeklyBudget(settings, spent, win) {
  const weekly = round2(((settings.monthlyBudget || 0) * 12) / 52);
  if (!weekly) return { weekly: 0, spent, remaining: 0, usedRatio: 0, status: 'none', daysLeft: 0, dailyAllowance: 0 };
  const remaining = round2(weekly - spent);
  const daysLeft = win.days - win.elapsed;
  const usedRatio = spent / weekly;
  return {
    weekly,
    spent,
    remaining,
    usedRatio,
    status: statusFor(usedRatio),
    daysLeft,
    dailyAllowance: remaining > 0 && daysLeft > 0 ? round2(remaining / daysLeft) : 0,
  };
}

/** One week (starting on the configured weekday) compared with the same days of the week before. */
export function buildWeeklyReport({ expenses, settings, weekStart, today }) {
  const cats = settings.categories;
  const locale = settings.locale;
  const money = moneyFormatter(settings);
  const ws = startOfWeek(weekStart, settings.weekStartsOn);
  const we = addDays(ws, 6);
  const win = periodWindow(ws, we, today);
  const bounds = dataBounds(expenses);

  const stats = periodStats(expenses, ws, win.windowEnd, cats);
  const list = win.windowEnd ? inRange(expenses, ws, win.windowEnd) : [];
  const longestNoSpend = win.windowEnd ? spendingStreaks(list, ws, win.windowEnd).longestNoSpend : 0;

  const prevStart = addDays(ws, -7);
  const prevTo = win.elapsed ? addDays(prevStart, win.elapsed - 1) : null;
  const prevStats = periodStats(expenses, prevStart, prevTo, cats);
  const covered = Boolean(bounds) && bounds.first <= prevStart;
  const change = compare(stats.total, prevStats.total, covered);

  const categories = withDeltas(stats.categories, prevStats.categories);
  const daily = dailyRows(list, ws, we, today);
  const biggestDay = biggestDayOf(daily);
  const budget = weeklyBudget(settings, stats.total, win);
  const { up, down } = covered ? biggestSwings(swings(stats.categories, prevStats.categories), Math.max(stats.total, prevStats.total) * MOVER_SHARE) : { up: null, down: null };
  const comparedWith = win.isPartial ? 'the same days last week' : 'the week before';

  const highlights = [];
  if (stats.count) {
    if (change.percent !== null) {
      const size = Math.abs(change.percent);
      const dollars = money(Math.abs(change.amount));
      if (size < NEAR_FLAT) highlights.push(highlight('vs-previous', 'info', `About the same as ${comparedWith} (${money(prevStats.total)}).`));
      else if (change.percent > 0) highlights.push(highlight('vs-previous', 'warn', `Up ${formatPercent(size)} on ${comparedWith}: ${dollars} more.`));
      else highlights.push(highlight('vs-previous', 'good', `Down ${formatPercent(size)} on ${comparedWith}: ${dollars} less.`));
    }
    if (categories.length >= 2) {
      const top = categories[0];
      highlights.push(highlight('top-category', 'info', `${top.emoji} ${top.name} took the biggest share: ${money(top.total)} (${formatPercent(top.share)}).`));
    }
    if (biggestDay && stats.activeDays >= 2) {
      highlights.push(highlight('biggest-day', 'info', `${weekdayName(biggestDay.dow, locale, 'long')} was the priciest day at ${money(biggestDay.total)}.`));
    }
    if (stats.noSpendDays >= 2) highlights.push(highlight('no-spend', 'good', `${stats.noSpendDays} no-spend days. Nice restraint.`));
    if (budget.status === 'over') highlights.push(highlight('budget', 'warn', `Over the ${money(budget.weekly)} weekly budget by ${money(-budget.remaining)}.`));
    else if (budget.status === 'warn') highlights.push(highlight('budget', 'warn', `${formatPercent(budget.usedRatio)} of the ${money(budget.weekly)} weekly budget is used.`));
    else if (budget.status === 'ok' && !win.isPartial) highlights.push(highlight('budget', 'good', `${money(budget.remaining)} under the ${money(budget.weekly)} weekly budget.`));
    if (up) highlights.push(highlight('mover-up', 'warn', `${up.emoji} ${up.name} is up ${money(up.delta)} on ${comparedWith}.`));
    if (down) highlights.push(highlight('mover-down', 'good', `${down.emoji} ${down.name} is down ${money(-down.delta)} on ${comparedWith}.`));
  }

  const nudges = [];
  if (!stats.count) {
    nudges.push(win.isFuture ? 'This week has not started yet.' : 'Nothing logged yet. Add a purchase and this report fills in.');
  } else {
    if (budget.status === 'over') nudges.push(`Aim for about ${money(budget.weekly / 7)} a day next week to stay inside the ${money(budget.weekly)} weekly budget.`);
    else if (win.isPartial && budget.status !== 'none' && budget.remaining > 0) {
      nudges.push(`${money(budget.remaining)} is left this week, about ${money(budget.dailyAllowance)} a day for the remaining ${plural(budget.daysLeft, 'day')}.`);
    }
    if (up && up.prevTotal > 0) nudges.push(`Hold ${up.name} to ${money(up.prevTotal)} next week and you keep ${money(up.delta)}.`);
    if (!win.isPartial && stats.noSpendDays === 0) nudges.push('Try one no-spend day next week; it is the easiest cut there is.');
    if (!nudges.length) nudges.push('Keep logging as you go; steady habits make these reports sharper.');
  }

  return {
    type: 'weekly',
    weekStart: ws,
    weekEnd: we,
    label: formatWeekLabel(ws, locale),
    elapsedDays: win.elapsed,
    isPartial: win.isPartial,
    isFuture: win.isFuture,
    hasData: stats.count > 0,
    total: stats.total,
    count: stats.count,
    averagePerDay: stats.averagePerDay,
    averagePerTransaction: stats.averagePerTransaction,
    activeDays: stats.activeDays,
    noSpendDays: stats.noSpendDays,
    longestNoSpend,
    previous: {
      start: prevStart,
      end: addDays(prevStart, 6),
      through: prevTo,
      label: formatWeekLabel(prevStart, locale),
      total: prevStats.total,
      count: prevStats.count,
      covered,
    },
    change,
    budget,
    categories,
    daily,
    biggestDay,
    topExpenses: topExpenses(list, 5).map((e) => expenseRow(e, cats)),
    highlights,
    nudges: nudges.slice(0, 3),
  };
}

function monthlyIncome(settings, win, spent, forecast) {
  const monthly = settings.monthlyIncome || 0;
  if (!monthly || win.isFuture) return { monthly, spent, savings: null, savingsRate: null, basis: 'none', confidence: null };
  const basisSpent = win.isPartial ? forecast.projected : spent;
  const savings = round2(monthly - basisSpent);
  return {
    monthly,
    spent: basisSpent,
    savings,
    savingsRate: savings / monthly,
    basis: win.isPartial ? 'projected' : 'actual',
    confidence: win.isPartial ? forecast.confidence : 'high',
  };
}

function priorAverage(expenses, month, bounds) {
  const totals = [];
  for (let n = 1; n <= AVERAGE_MONTHS; n += 1) {
    const key = addMonths(month, -n);
    if (bounds && bounds.first <= monthStart(key)) totals.push(total(inRange(expenses, monthStart(key), monthEnd(key))));
  }
  return { months: totals.length, average: totals.length ? round2(sumMoney(totals) / totals.length) : null };
}

/** One month (complete or in progress) with trends, budget, forecast and a savings analysis. */
export function buildMonthlyReport({ expenses, settings, month, today }) {
  const cats = settings.categories;
  const locale = settings.locale;
  const money = moneyFormatter(settings);
  const start = monthStart(month);
  const end = monthEnd(month);
  const win = periodWindow(start, end, today);
  const bounds = dataBounds(expenses);
  const label = formatMonthLabel(month, locale);

  const stats = periodStats(expenses, start, win.windowEnd, cats);
  const list = win.windowEnd ? inRange(expenses, start, win.windowEnd) : [];
  const longestNoSpend = win.windowEnd ? spendingStreaks(list, start, win.windowEnd).longestNoSpend : 0;

  const prevMonth = addMonths(month, -1);
  const prevStart = monthStart(prevMonth);
  const prevEnd = monthEnd(prevMonth);
  const sameDays = win.elapsed ? addDays(prevStart, win.elapsed - 1) : null;
  let prevTo = null;
  if (win.isPartial) prevTo = sameDays < prevEnd ? sameDays : prevEnd;
  else if (!win.isFuture) prevTo = prevEnd;
  const prevStats = periodStats(expenses, prevStart, prevTo, cats);
  const covered = Boolean(bounds) && bounds.first <= prevStart;
  const change = compare(stats.total, prevStats.total, covered);
  const prevLabel = formatMonthLabel(prevMonth, locale);
  const comparedWith = win.isPartial ? `the same days of ${prevLabel}` : prevLabel;

  const forecast = win.isFuture ? null : forecastMonth({ expenses, month, today, categories: cats });
  const budget = budgetStatus({ settings, expenses, month, today });
  const income = monthlyIncome(settings, win, stats.total, forecast);
  const split = needsWants(list, cats);
  const average3 = priorAverage(expenses, month, bounds);

  const categoryBudgets = settings.categoryBudgets ?? {};
  const categories = withDeltas(stats.categories, prevStats.categories).map((c) => {
    const limit = categoryBudgets[c.id] ?? null;
    return { ...c, budget: limit, budgetUsed: limit ? c.total / limit : null };
  });

  const daily = dailyRows(list, start, end, today);
  const weeks = byWeek(list, start, end, settings.weekStartsOn).map((w) => {
    const from = w.weekStart < start ? start : w.weekStart;
    const to = w.weekEnd > end ? end : w.weekEnd;
    return { weekStart: w.weekStart, weekEnd: w.weekEnd, from, to, total: w.total, count: w.count, future: from > today };
  });

  const asOf = win.windowEnd ?? today;
  const series = win.isFuture
    ? []
    : detectRecurring(
        expenses.filter((e) => e.date <= asOf),
        { today: asOf, categories: cats },
      ).filter((s) => s.active);
  const recurring = {
    series: series.map((s) => {
      const c = getCategory(cats, s.category);
      return {
        label: s.label,
        category: s.category,
        categoryName: c.name,
        emoji: c.emoji,
        kind: c.kind,
        monthly: s.monthly,
        annual: s.annual,
        variable: s.variable,
        change: s.change,
        count: s.count,
        lastDate: s.lastDate,
        nextDue: s.nextDue,
      };
    }),
    monthlyTotal: sumMoney(series.map((s) => s.monthly)),
  };
  recurring.annualTotal = round2(recurring.monthlyTotal * 12);

  const savings = buildInsights({ expenses, settings, month, today });

  const highlights = [];
  if (stats.count) {
    if (change.percent !== null) {
      const size = Math.abs(change.percent);
      const dollars = money(Math.abs(change.amount));
      if (size < NEAR_FLAT) highlights.push(highlight('vs-previous', 'info', `About the same as ${comparedWith} (${money(prevStats.total)}).`));
      else if (change.percent > 0) highlights.push(highlight('vs-previous', 'warn', `Up ${formatPercent(size)} on ${comparedWith}: ${dollars} more.`));
      else highlights.push(highlight('vs-previous', 'good', `Down ${formatPercent(size)} on ${comparedWith}: ${dollars} less.`));
    }
    if (categories.length >= 2) {
      const top = categories[0];
      highlights.push(highlight('top-category', 'info', `${top.emoji} ${top.name} is the biggest category: ${money(top.total)} (${formatPercent(top.share)}).`));
    }
    if (!win.isPartial && average3.months >= 2) {
      const gap = pctChange(stats.total, average3.average);
      const avg = money(average3.average);
      if (gap !== null && Math.abs(gap) < NEAR_FLAT) highlights.push(highlight('vs-average', 'info', `Right in line with your ${average3.months}-month average of ${avg}.`));
      else if (gap !== null && gap > 0) highlights.push(highlight('vs-average', 'warn', `${formatPercent(gap)} above your ${average3.months}-month average of ${avg}.`));
      else if (gap !== null) highlights.push(highlight('vs-average', 'good', `${formatPercent(-gap)} below your ${average3.months}-month average of ${avg}.`));
    }
    if (budget.status === 'over') highlights.push(highlight('budget', 'warn', `Over the ${money(budget.budget)} budget by ${money(-budget.remaining)}.`));
    else if (budget.status === 'warn') highlights.push(highlight('budget', 'warn', `${formatPercent(budget.usedRatio)} of the ${money(budget.budget)} budget is used.`));
    else if (budget.status === 'ok') {
      const pace = win.isPartial && forecast.confidence !== 'low' ? round2(forecast.projected - budget.budget) : 0;
      if (pace > 0) highlights.push(highlight('budget', 'warn', `On pace to finish about ${money(pace)} over the ${money(budget.budget)} budget.`));
      else highlights.push(highlight('budget', 'good', win.isPartial ? `${money(budget.remaining)} of the ${money(budget.budget)} budget is left.` : `${money(budget.remaining)} under the ${money(budget.budget)} budget.`));
    }
    if (income.savingsRate !== null) {
      const text = income.basis === 'projected' ? `On pace to keep ${formatPercent(income.savingsRate)} of your income.` : `Kept ${formatPercent(income.savingsRate)} of your income.`;
      highlights.push(highlight('savings-rate', income.savingsRate >= 0.2 ? 'good' : income.savingsRate < 0 ? 'warn' : 'info', text));
    }
    if (stats.noSpendDays >= 2) highlights.push(highlight('no-spend', 'good', `${stats.noSpendDays} no-spend days.`));
  }

  return {
    type: 'monthly',
    month,
    label,
    start,
    end,
    daysInMonth: win.days,
    elapsedDays: win.elapsed,
    isPartial: win.isPartial,
    isFuture: win.isFuture,
    hasData: stats.count > 0,
    total: stats.total,
    count: stats.count,
    averagePerDay: stats.averagePerDay,
    averagePerTransaction: stats.averagePerTransaction,
    medianTransaction: stats.medianTransaction,
    activeDays: stats.activeDays,
    noSpendDays: stats.noSpendDays,
    longestNoSpend,
    previous: { month: prevMonth, label: prevLabel, start: prevStart, end: prevEnd, through: prevTo, total: prevStats.total, count: prevStats.count, covered },
    change,
    average3,
    budget,
    income,
    needsWants: split,
    categories,
    weeks,
    daily,
    topExpenses: topExpenses(list, 5).map((e) => expenseRow(e, cats)),
    recurring,
    forecast,
    savings,
    highlights,
  };
}

/** Week-start dates from the first entry to the current week, newest first. */
export function availableWeeks({ expenses, settings, today }) {
  const bounds = dataBounds(expenses);
  if (!bounds) return [];
  const last = startOfWeek(today, settings.weekStartsOn);
  const out = [];
  for (let w = startOfWeek(bounds.first, settings.weekStartsOn); w <= last; w = addDays(w, 7)) out.push(w);
  return out.reverse();
}

/** Month keys from the first entry to the current month, newest first. */
export function availableMonths({ expenses, today }) {
  const bounds = dataBounds(expenses);
  if (!bounds) return [];
  const first = monthKey(bounds.first);
  const last = monthKey(today);
  return first > last ? [] : monthRange(first, last).reverse();
}

export const reportPath = (report) => (report.type === 'weekly' ? `weekly/${report.weekStart}.md` : `monthly/${report.month}.md`);
