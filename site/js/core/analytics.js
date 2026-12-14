import { addDays, dayOfWeek, daysInMonth, diffDays, monthEnd, monthRange, monthStart, periodWindow, startOfWeek } from './dates.js';
import { median, quantile, round2, sumMoney, toCents } from './money.js';
import { getCategory } from './categories.js';

export function inRange(expenses, from, to) {
  return expenses.filter((e) => e.date >= from && e.date <= to);
}

export function total(expenses) {
  return sumMoney(expenses.map((e) => e.amount));
}

export function sortNewestFirst(expenses) {
  return [...expenses].sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount || a.id.localeCompare(b.id));
}

export function dataBounds(expenses) {
  if (!expenses.length) return null;
  let first = expenses[0].date;
  let last = first;
  for (const e of expenses) {
    if (e.date < first) first = e.date;
    if (e.date > last) last = e.date;
  }
  return { first, last };
}

export function byCategory(expenses, categories) {
  const groups = new Map();
  let grand = 0;
  for (const e of expenses) {
    const g = groups.get(e.category) ?? { cents: 0, count: 0 };
    const cents = toCents(e.amount);
    g.cents += cents;
    g.count += 1;
    grand += cents;
    groups.set(e.category, g);
  }
  const rows = [...groups].map(([id, g]) => {
    const c = getCategory(categories, id);
    return {
      id,
      name: c.name,
      emoji: c.emoji,
      color: c.color,
      kind: c.kind,
      total: g.cents / 100,
      count: g.count,
      share: grand ? g.cents / grand : 0,
      average: g.cents / 100 / g.count,
    };
  });
  return rows.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

export function byDay(expenses, from, to) {
  const map = new Map();
  for (const e of expenses) {
    if (e.date < from || e.date > to) continue;
    const g = map.get(e.date) ?? { cents: 0, count: 0 };
    g.cents += toCents(e.amount);
    g.count += 1;
    map.set(e.date, g);
  }
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const g = map.get(d);
    out.push({ date: d, total: g ? g.cents / 100 : 0, count: g ? g.count : 0 });
  }
  return out;
}

/** Spending by weekday, ordered from `weekStartsOn`. `average` is per occurrence of that weekday in the range. */
export function byWeekday(expenses, from, to, weekStartsOn = 1) {
  const rows = Array.from({ length: 7 }, (_, dow) => ({ dow, total: 0, count: 0, occurrences: 0, average: 0 }));
  for (let d = from; d <= to; d = addDays(d, 1)) rows[dayOfWeek(d)].occurrences += 1;
  const cents = Array(7).fill(0);
  for (const e of expenses) {
    if (e.date < from || e.date > to) continue;
    const dow = dayOfWeek(e.date);
    cents[dow] += toCents(e.amount);
    rows[dow].count += 1;
  }
  rows.forEach((r, i) => {
    r.total = cents[i] / 100;
    r.average = r.occurrences ? r.total / r.occurrences : 0;
  });
  return Array.from({ length: 7 }, (_, i) => rows[(weekStartsOn + i) % 7]);
}

export function byMonth(expenses, fromKey, toKey) {
  const map = new Map();
  for (const e of expenses) {
    const key = e.date.slice(0, 7);
    if (key < fromKey || key > toKey) continue;
    const g = map.get(key) ?? { cents: 0, count: 0 };
    g.cents += toCents(e.amount);
    g.count += 1;
    map.set(key, g);
  }
  return monthRange(fromKey, toKey).map((month) => {
    const g = map.get(month);
    return { month, total: g ? g.cents / 100 : 0, count: g ? g.count : 0 };
  });
}

export function byWeek(expenses, from, to, weekStartsOn = 1) {
  const first = startOfWeek(from, weekStartsOn);
  const out = [];
  for (let ws = first; ws <= to; ws = addDays(ws, 7)) {
    const we = addDays(ws, 6);
    const list = inRange(expenses, ws < from ? from : ws, we > to ? to : we);
    out.push({ weekStart: ws, weekEnd: we, total: total(list), count: list.length });
  }
  return out;
}

export function topExpenses(expenses, limit = 5) {
  return [...expenses].sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date)).slice(0, limit);
}

/** Days with a 0-4 intensity level (quartiles of the non-zero days) for a GitHub-style heatmap. */
export function calendarHeat(expenses, from, to) {
  const days = byDay(expenses, from, to);
  const nonZero = days.filter((d) => d.total > 0).map((d) => d.total).sort((a, b) => a - b);
  const q1 = quantile(nonZero, 0.25);
  const q2 = quantile(nonZero, 0.5);
  const q3 = quantile(nonZero, 0.75);
  return days.map((d) => ({
    ...d,
    level: d.total <= 0 ? 0 : d.total <= q1 ? 1 : d.total <= q2 ? 2 : d.total <= q3 ? 3 : 4,
  }));
}

export function spendingStreaks(expenses, from, to) {
  const days = byDay(expenses, from, to);
  let noSpendDays = 0;
  let longest = 0;
  let run = 0;
  for (const d of days) {
    if (d.total === 0) {
      noSpendDays += 1;
      run += 1;
      longest = Math.max(longest, run);
    } else {
      run = 0;
    }
  }
  return { noSpendDays, longestNoSpend: longest, currentNoSpend: run, activeDays: days.length - noSpendDays };
}

export function summarize(expenses, from, to, categories) {
  const list = inRange(expenses, from, to);
  const days = Math.max(1, diffDays(from, to) + 1);
  const sum = total(list);
  const amounts = list.map((e) => e.amount);
  const streaks = spendingStreaks(list, from, to);
  return {
    from,
    to,
    days,
    total: sum,
    count: list.length,
    averagePerDay: round2(sum / days),
    averagePerTransaction: list.length ? round2(sum / list.length) : 0,
    medianTransaction: median(amounts),
    biggest: topExpenses(list, 1)[0] ?? null,
    activeDays: streaks.activeDays,
    noSpendDays: streaks.noSpendDays,
    categories: byCategory(list, categories),
  };
}

export function needsWants(expenses, categories) {
  let need = 0;
  let want = 0;
  for (const e of expenses) {
    if (getCategory(categories, e.category).kind === 'need') need += toCents(e.amount);
    else want += toCents(e.amount);
  }
  const all = need + want;
  return { need: need / 100, want: want / 100, needShare: all ? need / all : 0, wantShare: all ? want / all : 0 };
}

/** Unusually large purchases: beyond the far-out Tukey fence of their category and well above its median. */
export function detectAnomalies(expenses, { minSamples = 5, fence = 3, minMultiple = 2.5 } = {}) {
  const groups = new Map();
  for (const e of expenses) {
    const list = groups.get(e.category) ?? [];
    list.push(e);
    groups.set(e.category, list);
  }
  const out = [];
  for (const [category, list] of groups) {
    if (list.length < minSamples) continue;
    const sorted = list.map((e) => e.amount).sort((a, b) => a - b);
    const q1 = quantile(sorted, 0.25);
    const q3 = quantile(sorted, 0.75);
    const typical = quantile(sorted, 0.5);
    const limit = q3 + fence * (q3 - q1);
    for (const e of list) {
      if (e.amount > limit && e.amount >= typical * minMultiple) {
        out.push({ expense: e, category, median: typical, multiple: e.amount / typical });
      }
    }
  }
  return out.sort((a, b) => b.expense.amount - a.expense.amount || a.expense.date.localeCompare(b.expense.date));
}

export function statusFor(ratio) {
  if (ratio >= 1) return 'over';
  if (ratio >= 0.85) return 'warn';
  return 'ok';
}

/** Overall and per-category budget progress for a month, as of `today`. */
export function budgetStatus({ settings, expenses, month, today }) {
  const start = monthStart(month);
  const end = monthEnd(month);
  const win = periodWindow(start, end, today);
  const list = win.windowEnd ? inRange(expenses, start, win.windowEnd) : [];
  const spent = total(list);
  const budget = settings.monthlyBudget || 0;
  const daysLeft = win.days - win.elapsed;
  const remaining = round2(budget - spent);
  const elapsedRatio = win.days ? win.elapsed / win.days : 0;
  const usedRatio = budget ? spent / budget : 0;

  const categories = Object.entries(settings.categoryBudgets ?? {})
    .map(([id, limit]) => {
      const cat = getCategory(settings.categories, id);
      const catSpent = total(list.filter((e) => e.category === id));
      const ratio = limit ? catSpent / limit : 0;
      return {
        id,
        name: cat.name,
        emoji: cat.emoji,
        color: cat.color,
        budget: limit,
        spent: catSpent,
        remaining: round2(limit - catSpent),
        usedRatio: ratio,
        status: statusFor(ratio),
      };
    })
    .sort((a, b) => b.usedRatio - a.usedRatio);

  return {
    month,
    budget,
    spent,
    remaining,
    usedRatio,
    status: budget ? statusFor(usedRatio) : 'none',
    elapsedRatio,
    paceRatio: elapsedRatio && budget ? usedRatio / elapsedRatio : 0,
    daysLeft,
    dailyAllowance: remaining > 0 && daysLeft > 0 ? round2(remaining / daysLeft) : 0,
    categories,
    daysInMonth: daysInMonth(month),
  };
}
