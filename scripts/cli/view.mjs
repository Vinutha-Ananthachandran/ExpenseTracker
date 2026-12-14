import { formatDate, formatMonthLabel } from '../../site/js/core/dates.js';
import { moneyFormatter, formatPercent } from '../../site/js/core/money.js';

const money = (settings, value) => moneyFormatter(settings, { exact: true })(value);
const line = (label, value) => `${label.padEnd(22)} ${value}`;
const list = (items) => items.length ? items.join('\n') : '  (none)';

function table(rows, aligns = []) {
  if (!rows.length) return '(no rows)';
  const widths = rows[0].map((_, i) => Math.max(...rows.map((row) => String(row[i] ?? '').length)));
  return rows.map((row) => row.map((cell, i) => {
    const text = String(cell ?? '');
    return aligns[i] === 'right' ? text.padStart(widths[i]) : text.padEnd(widths[i]);
  }).join('  ').trimEnd()).join('\n');
}

export function renderText(command, result, settings, today, text = '') {
  const cash = (n) => money(settings, n);
  if (command === 'summary') {
    const m = result.month;
    const w = result.week;
    return [
      `MONTH — ${m.label}${m.isPartial ? ` (day ${m.elapsedDays}/${m.daysInMonth})` : ''}`,
      line('Spent', cash(m.total)),
      line('Purchases', String(m.count)),
      line('Vs previous', m.change.percent === null ? 'not enough history' : `${m.change.amount >= 0 ? '+' : ''}${cash(m.change.amount)} (${formatPercent(m.change.percent)})`),
      line('Budget left', m.budget.budget ? cash(m.budget.remaining) : 'not set'),
      line('Projected', m.forecast ? `${cash(m.forecast.projected)} (${m.forecast.confidence} confidence)` : '—'),
      line('Savings potential', `${cash(m.savings.monthly)} / month`),
      '',
      `WEEK — ${w.label}`,
      `  ${cash(w.total)} across ${w.count} purchases${w.budget.weekly ? `; ${cash(w.budget.remaining)} of weekly budget left` : ''}`,
      '',
      'LAST 6 MONTHS',
      table([['Month', 'Spent', 'Count'], ...result.trend.map((r) => [r.label, cash(r.total), String(r.count)])], ['left', 'right', 'right']),
    ].join('\n');
  }
  if (command === 'categories') {
    return [
      table([['ID', 'Category', 'Type', 'Monthly budget'], ...result.categories.map((c) => [c.id, c.name, c.kind, c.budget ? cash(c.budget) : '—'])], ['left', 'left', 'left', 'right']),
      `\nMonthly budget: ${cash(result.monthlyBudget)}  |  Income: ${cash(result.monthlyIncome)}`,
    ].join('\n');
  }
  if (command === 'weekly' || command === 'monthly') return text;
  if (command === 'insights') {
    const s = result;
    return [
      `SAVINGS ANALYSIS — ${formatMonthLabel(s.month, settings.locale)}`,
      `Potential: ${cash(s.potentialSavings.monthly)} / month, ${cash(s.potentialSavings.annual)} / year`,
      '',
      s.plan.headline,
      ...s.plan.steps.map((step, i) => `${i + 1}. ${step.title}${step.impactMonthly ? ` — ${cash(step.impactMonthly)}/month${step.estimate ? ' (estimate)' : ''}` : ''}\n   ${step.action}`),
      s.plan.challenge ? `\nChallenge: ${s.plan.challenge.title}\n${s.plan.challenge.detail}` : '',
      '',
      'INSIGHTS',
      list(s.insights.map((i) => `- ${i.title}${i.detail ? `: ${i.detail}` : ''}${i.action ? `\n  Try: ${i.action}` : ''}`)),
    ].filter(Boolean).join('\n');
  }
  if (command === 'search') {
    return [
      `${result.count} matching expenses · ${cash(result.total)} total · showing ${result.shown}`,
      table([
        ['Date', 'Category', 'Amount', 'Note'],
        ...result.expenses.map((e) => [e.date, e.categoryName, cash(e.amount), e.note]),
      ], ['left', 'left', 'right', 'left']),
    ].join('\n');
  }
  if (command === 'trend') {
    return table([
      ['Month', 'Spent', 'Count', 'Change', 'Top category'],
      ...result.map((r) => [r.label, cash(r.total), String(r.count), r.change === null ? '—' : formatPercent(r.change), r.topCategory ?? '—']),
    ], ['left', 'right', 'right', 'right', 'left']);
  }
  if (command === 'recurring') {
    return [
      `Recurring total: ${cash(result.monthlyTotal)}/month · ${cash(result.annualTotal)}/year`,
      table([['Status', 'Charge', 'Category', 'Monthly', 'Next due'], ...[...result.active, ...result.inactive].map((s) => [s.active ? 'Active' : 'Inactive', s.label, s.categoryName, cash(s.monthly), s.nextDue ?? '—'])], ['left', 'left', 'left', 'right', 'left']),
    ].join('\n');
  }
  if (command === 'forecast') {
    const f = result;
    return [
      `FORECAST — ${formatMonthLabel(f.month, settings.locale)}${f.isPartial ? ` (day ${f.elapsedDays}/${f.days})` : ''}`,
      line('Spent so far', cash(f.spent)),
      line('Scheduled', cash(f.scheduled)),
      line('Recurring due', cash(f.recurringDueTotal)),
      line('Everyday daily rate', cash(f.dailyRate)),
      line('Projected total', cash(f.projected)),
      line('Likely range', `${cash(f.low)} – ${cash(f.high)} (${f.confidence} confidence)`),
      '',
      'UPCOMING RECURRING',
      list(f.recurringDue.map((d) => `${d.dueDate}  ${d.label}  ${cash(d.amount)}`)),
    ].join('\n');
  }
  if (command === 'add') return `Added ${cash(result.added.amount)} on ${result.added.date} (${result.added.categoryName})${result.added.note ? ` — ${result.added.note}` : ''}\nFile: ${result.file}`;
  if (command === 'validate') return `${result.expenseCount} valid expenses${result.errorCount ? `; ${result.errorCount} invalid rows` : ''}\n${list([...result.warnings, ...result.errors])}`;
  if (command === 'seed') return `Seeded ${result.count} sample expenses to ${result.file}`;
  if (command === 'reports') return `Reports updated: ${result.written} written, ${result.unchanged} unchanged, ${result.pruned} stale files removed\nIndex: ${result.index}`;
  return `PennyPal · ${today}`;
}
