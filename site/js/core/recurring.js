import { detectAnomalies, inRange, total } from './analytics.js';
import { getCategory } from './categories.js';
import { addDays, addMonths, addMonthsToDate, diffDays, localTodayIso, monthEnd, monthKey, monthStart, periodWindow } from './dates.js';
import { median, pctChange, round2 } from './money.js';

const MIN_GAP_DAYS = 25;
const MAX_GAP_DAYS = 35;
const ACTIVE_WINDOW_DAYS = 45;
const JUMP_RATIO = 0.15;
const PAIR_TOLERANCE = 0.02;
const HISTORY_MONTHS = 3;
const RANGE_SPREAD = 0.2;

export function normalizeNote(note) {
  return String(note ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function seriesKey(expense) {
  return `${expense.category}|${normalizeNote(expense.note)}`;
}

const isMonthlyGap = (gap) => gap >= MIN_GAP_DAYS && gap <= MAX_GAP_DAYS;

/**
 * Finds monthly repeating charges (rent, subscriptions, bills): the same category and note,
 * mostly 25-35 days apart. A single price step is a price change; repeated swings make a series "variable".
 * Two charges only count when the amounts nearly match, so coincidental repeat purchases are not flagged.
 */
export function detectRecurring(expenses, { today = localTodayIso(), categories = [] } = {}) {
  const groups = new Map();
  for (const e of expenses) {
    const key = seriesKey(e);
    const list = groups.get(key);
    if (list) list.push(e);
    else groups.set(key, [e]);
  }

  const series = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const items = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const gaps = items.slice(1).map((e, i) => diffDays(items[i].date, e.date));
    const regular = gaps.filter(isMonthlyGap).length;
    if (regular / gaps.length < 0.75 || !isMonthlyGap(gaps[gaps.length - 1])) continue;

    const amounts = items.map((e) => e.amount);
    if (items.length === 2 && Math.abs(amounts[1] - amounts[0]) > amounts[0] * PAIR_TOLERANCE) continue;
    const jumps = amounts.slice(1).filter((a, i) => Math.abs(a - amounts[i]) > amounts[i] * JUMP_RATIO).length;
    const variable = jumps >= 2;
    const last = items[items.length - 1];
    const previous = items[items.length - 2];
    const note = (last.note ?? '').trim();

    series.push({
      key,
      category: last.category,
      label: note || getCategory(categories, last.category).name,
      count: items.length,
      variable,
      amount: last.amount,
      monthly: variable ? round2(median(amounts.slice(-6))) : last.amount,
      previousAmount: previous.amount,
      change: variable ? null : pctChange(last.amount, previous.amount),
      firstDate: items[0].date,
      lastDate: last.date,
      nextDue: addMonthsToDate(last.date, 1),
      active: diffDays(last.date, today) <= ACTIVE_WINDOW_DAYS,
      ids: items.map((e) => e.id),
    });
  }

  for (const s of series) s.annual = round2(s.monthly * 12);
  return series.sort((a, b) => b.monthly - a.monthly || a.label.localeCompare(b.label));
}

/**
 * Projects a month's total: spent so far + future-dated entries + recurring bills still due
 * + a blended daily rate for everyday spending (recurring charges and one-off outliers excluded).
 */
export function forecastMonth({ expenses, month, today = localTodayIso(), categories = [] }) {
  const start = monthStart(month);
  const end = monthEnd(month);
  const win = periodWindow(start, end, today);
  const complete = today >= end;
  const monthItems = inRange(expenses, start, end);
  const spent = win.windowEnd ? total(monthItems.filter((e) => e.date <= today)) : 0;
  const scheduled = total(monthItems.filter((e) => e.date > today));

  const series = detectRecurring(expenses, { today, categories });
  const recurringIds = new Set(series.flatMap((s) => s.ids));
  const outlierIds = new Set(detectAnomalies(expenses.filter((e) => e.date <= today)).map((a) => a.expense.id));
  const isEveryday = (e) => !recurringIds.has(e.id) && !outlierIds.has(e.id);

  const recurringDue = [];
  if (!complete) {
    const loggedIds = new Set(monthItems.map((e) => e.id));
    for (const s of series) {
      if (!s.active || s.ids.some((id) => loggedIds.has(id))) continue;
      let due = s.nextDue;
      while (monthKey(due) < month) due = addMonthsToDate(due, 1);
      if (monthKey(due) !== month) continue;
      recurringDue.push({
        key: s.key,
        label: s.label,
        category: s.category,
        amount: s.monthly,
        dueDate: due < today ? today : due,
        overdue: due < today,
      });
    }
    recurringDue.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || b.amount - a.amount);
  }
  const recurringDueTotal = total(recurringDue.map((d) => ({ amount: d.amount })));

  const currentRate = win.elapsed ? total(monthItems.filter((e) => e.date <= today && isEveryday(e))) / win.elapsed : null;
  const historicalRate = historyRate(expenses, start, today, isEveryday);
  const weight = Math.min(1, win.elapsed / 10);
  let dailyRate = 0;
  if (currentRate !== null && historicalRate !== null) dailyRate = weight * currentRate + (1 - weight) * historicalRate;
  else dailyRate = currentRate ?? historicalRate ?? 0;

  const daysLeft = complete ? 0 : win.days - win.elapsed;
  const variableRemaining = round2(dailyRate * daysLeft);
  const base = spent + scheduled + recurringDueTotal;

  let confidence = 'high';
  if (!complete) {
    if (win.elapsed < 7 || (historicalRate === null && win.elapsed < 15)) confidence = 'low';
    else if (win.elapsed < 15) confidence = 'medium';
  }

  return {
    month,
    isComplete: complete,
    isPartial: win.isPartial,
    isFuture: win.isFuture,
    days: win.days,
    elapsedDays: win.elapsed,
    daysLeft,
    spent,
    scheduled,
    recurringDue,
    recurringDueTotal,
    dailyRate: round2(dailyRate),
    rates: { current: currentRate, historical: historicalRate },
    variableRemaining,
    projected: round2(base + variableRemaining),
    low: round2(base + variableRemaining * (1 - RANGE_SPREAD)),
    high: round2(base + variableRemaining * (1 + RANGE_SPREAD)),
    confidence,
  };
}

// Everyday daily spend over up to three months before `monthStartIso`, ignoring time before the first entry.
function historyRate(expenses, monthStartIso, today, isEveryday) {
  if (!expenses.length) return null;
  const firstEntry = expenses.reduce((min, e) => (e.date < min ? e.date : min), expenses[0].date);
  const earliest = monthStart(addMonths(monthKey(monthStartIso), -HISTORY_MONTHS));
  const from = firstEntry > earliest ? firstEntry : earliest;
  const dayBefore = addDays(monthStartIso, -1);
  const to = dayBefore < today ? dayBefore : today;
  if (to < from) return null;
  const days = diffDays(from, to) + 1;
  return total(inRange(expenses, from, to).filter(isEveryday)) / days;
}
