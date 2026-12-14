import { readdirSync, existsSync, unlinkSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  byCategory, byMonth, dataBounds, inRange, sortNewestFirst, topExpenses, total,
} from '../../site/js/core/analytics.js';
import { getCategory, resolveCategory } from '../../site/js/core/categories.js';
import {
  addMonths, formatMonthLabel, isIsoDate, isMonthKey, localTodayIso,
  monthEnd, monthKey, monthStart, startOfWeek,
} from '../../site/js/core/dates.js';
import { buildInsights } from '../../site/js/core/insights.js';
import { mdEscape, mdProse, renderReport } from '../../site/js/core/markdown.js';
import { formatPercent, moneyFormatter, parseAmount, round2 } from '../../site/js/core/money.js';
import { forecastMonth, detectRecurring } from '../../site/js/core/recurring.js';
import { availableMonths, availableWeeks, buildMonthlyReport, buildWeeklyReport } from '../../site/js/core/reports.js';
import { defaultSettings } from '../../site/js/core/settings.js';
import { normalizeExpense, newId, parseBackup, validateExpenses } from '../../site/js/core/validation.js';
import { generateSampleData } from '../../site/js/core/sample-data.js';
import { CliError, UsageError } from './errors.mjs';
import {
  displayPath, loadData, LOCAL_FILE, REPORTS_DIR, resolveOut, resolveReadFile,
  resolveWriteFile, saveBackup, writeIfChanged,
} from './files.mjs';

const str = (name, description) => ({ name, type: 'string', description });
const bool = (name, description) => ({ name, type: 'boolean', description });
const globalOptions = [
  str('file', 'Data file (writes use a local file by default)'),
  str('today', 'Override today (YYYY-MM-DD)'),
  str('format', 'Output format: text, json, or markdown'),
];

export const COMMANDS = {
  summary: {
    summary: 'Show the current spending dashboard',
    options: [str('month', 'Month to summarize (YYYY-MM)')],
    async run(ctx) {
      const month = chooseMonth(ctx, ctx.values.month);
      const m = buildMonthlyReport({ expenses: ctx.expenses, settings: ctx.settings, month, today: ctx.today });
      const weekStart = chooseWeek(ctx);
      const w = buildWeeklyReport({ expenses: ctx.expenses, settings: ctx.settings, weekStart, today: ctx.today });
      const trend = monthlyTrend(ctx, month, 6);
      return {
        result: {
          bounds: dataBounds(ctx.expenses),
          count: ctx.expenses.length,
          total: total(ctx.expenses),
          month: {
            month, label: m.label, isPartial: m.isPartial, elapsedDays: m.elapsedDays,
            daysInMonth: m.daysInMonth, total: m.total, count: m.count, change: m.change,
            previous: m.previous, budget: m.budget, income: m.income,
            topCategories: m.categories.slice(0, 5), forecast: m.forecast ? {
              projected: m.forecast.projected, low: m.forecast.low, high: m.forecast.high,
              confidence: m.forecast.confidence,
            } : null,
            savings: { monthly: m.savings.potentialSavings.monthly, annual: m.savings.potentialSavings.annual },
            highlights: m.highlights,
          },
          week: {
            weekStart: w.weekStart, weekEnd: w.weekEnd, label: w.label, total: w.total,
            count: w.count, change: w.change, budget: w.budget, highlights: w.highlights,
          },
          trend,
        },
      };
    },
  },
  categories: {
    summary: 'List categories, types, and budgets',
    run(ctx) {
      return { result: {
        categories: ctx.settings.categories.map((c) => ({
          id: c.id, name: c.name, emoji: c.emoji, kind: c.kind,
          budget: ctx.settings.categoryBudgets[c.id] ?? 0,
        })),
        monthlyBudget: ctx.settings.monthlyBudget,
        monthlyIncome: ctx.settings.monthlyIncome,
      } };
    },
  },
  weekly: {
    summary: 'Show a weekly report',
    options: [str('week', 'Week containing this date (YYYY-MM-DD)')],
    formats: ['text', 'json', 'markdown'],
    run(ctx) {
      const weekStart = ctx.values.week ? startOfWeek(ctx.values.week, ctx.settings.weekStartsOn) : chooseWeek(ctx);
      const report = buildWeeklyReport({ expenses: ctx.expenses, settings: ctx.settings, weekStart, today: ctx.today });
      return { result: report, text: renderReport(report, ctx.settings) };
    },
  },
  monthly: {
    summary: 'Show a monthly report with savings analysis',
    options: [str('month', 'Month to report (YYYY-MM)')],
    formats: ['text', 'json', 'markdown'],
    run(ctx) {
      const month = chooseMonth(ctx, ctx.values.month);
      const report = buildMonthlyReport({ expenses: ctx.expenses, settings: ctx.settings, month, today: ctx.today });
      return { result: report, text: renderReport(report, ctx.settings) };
    },
  },
  insights: {
    summary: 'Analyze spending and suggest savings',
    options: [str('month', 'Month to analyze (YYYY-MM)')],
    run(ctx) {
      const month = chooseMonth(ctx, ctx.values.month);
      return { result: buildInsights({ expenses: ctx.expenses, settings: ctx.settings, month, today: ctx.today }) };
    },
  },
  search: {
    summary: 'Find expenses by note, category, amount, or date',
    options: [
      str('q', 'Search note text'), str('category', 'Category id or name (repeatable)'),
      str('min', 'Minimum amount'), str('max', 'Maximum amount'),
      str('from', 'Start date, inclusive (YYYY-MM-DD)'), str('to', 'End date, inclusive (YYYY-MM-DD)'),
      str('limit', 'Maximum displayed results (1–1000)'), str('sort', 'Sort by date or amount'),
    ],
    run(ctx) {
      const v = ctx.values;
      const categories = v.category ?? [];
      const categoryIds = new Set(categories.map((name) => {
        const found = resolveCategory(ctx.settings.categories, name);
        if (!found) throw new UsageError(`Unknown category "${name}". Use one of: ${ctx.settings.categories.map((c) => c.id).join(', ')}`);
        return found.id;
      }));
      const min = v.min === undefined ? null : amountOption('min', v.min);
      const max = v.max === undefined ? null : amountOption('max', v.max);
      if (min !== null && max !== null && min > max) throw new UsageError('--min cannot be greater than --max.');
      if (v.from && !isIsoDate(v.from)) throw new UsageError('--from must be a valid YYYY-MM-DD date.');
      if (v.to && !isIsoDate(v.to)) throw new UsageError('--to must be a valid YYYY-MM-DD date.');
      if (v.from && v.to && v.from > v.to) throw new UsageError('--from cannot be later than --to.');
      const limit = integerOption('limit', v.limit ?? '25', 1, 1000);
      if (v.sort && !['date', 'amount'].includes(v.sort)) throw new UsageError('--sort must be date or amount.');
      const q = (v.q ?? '').trim().toLocaleLowerCase();
      let matches = ctx.expenses.filter((e) =>
        (!q || e.note.toLocaleLowerCase().includes(q)) &&
        (!categoryIds.size || categoryIds.has(e.category)) &&
        (min === null || e.amount >= min) && (max === null || e.amount <= max) &&
        (!v.from || e.date >= v.from) && (!v.to || e.date <= v.to));
      matches = v.sort === 'amount'
        ? [...matches].sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date))
        : sortNewestFirst(matches);
      const shown = matches.slice(0, limit).map((e) => {
        const c = getCategory(ctx.settings.categories, e.category);
        return { id: e.id, date: e.date, amount: e.amount, category: e.category, categoryName: c.name, emoji: c.emoji, note: e.note };
      });
      return { result: {
        filters: { q: v.q ?? '', categories: [...categoryIds], min, max, from: v.from ?? null, to: v.to ?? null, sort: v.sort ?? 'date', limit },
        count: matches.length, total: total(matches), shown: shown.length, expenses: shown,
      } };
    },
  },
  trend: {
    summary: 'Compare monthly totals and top categories',
    options: [str('months', 'Number of months (1–60)')],
    run(ctx) {
      const months = integerOption('months', ctx.values.months ?? '6', 1, 60);
      return { result: monthlyTrend(ctx, chooseMonth(ctx), months) };
    },
  },
  recurring: {
    summary: 'List recurring charges and estimated annual cost',
    run(ctx) {
      const series = detectRecurring(ctx.expenses, { today: ctx.today, categories: ctx.settings.categories });
      const mapSeries = (s) => {
        const c = getCategory(ctx.settings.categories, s.category);
        return {
          key: s.key, label: s.label, category: s.category, categoryName: c.name,
          monthly: s.monthly, annual: s.annual, variable: s.variable, count: s.count,
          lastDate: s.lastDate, nextDue: s.nextDue, active: s.active,
        };
      };
      const active = series.filter((s) => s.active).map(mapSeries);
      const inactive = series.filter((s) => !s.active).map(mapSeries);
      return { result: {
        active, inactive,
        monthlyTotal: round2(active.reduce((sum, s) => sum + s.monthly, 0)),
        annualTotal: round2(active.reduce((sum, s) => sum + s.annual, 0)),
      } };
    },
  },
  forecast: {
    summary: 'Project the selected month’s spending',
    options: [str('month', 'Month to forecast (YYYY-MM)')],
    run(ctx) {
      const month = chooseMonth(ctx, ctx.values.month);
      return { result: forecastMonth({ expenses: ctx.expenses, settings: ctx.settings, month, today: ctx.today, categories: ctx.settings.categories }) };
    },
  },
  add: {
    summary: 'Add an expense to a local data file',
    options: [str('date', 'Expense date (YYYY-MM-DD; defaults to --today)'), str('amount', 'Positive amount'), str('category', 'Category id or name'), str('note', 'Optional note')],
    needsData: false,
    run(ctx) {
      const v = ctx.values;
      if (!v.amount) throw new UsageError('--amount is required.');
      if (!v.category) throw new UsageError('--category is required.');
      const date = v.date ?? ctx.today;
      if (!isIsoDate(date)) throw new UsageError('--date must be a valid YYYY-MM-DD date.');
      const category = resolveCategory(ctx.settings.categories, v.category);
      if (!category) throw new UsageError(`Unknown category "${v.category}". Use one of: ${ctx.settings.categories.map((c) => c.id).join(', ')}`);
      const amount = amountOption('amount', v.amount);
      if (amount <= 0) throw new UsageError('--amount must be greater than zero.');
      const path = resolveWriteFile(v.file);
      let settings = defaultSettings();
      let expenses = [];
      let created = true;
      if (existsSync(path)) {
        const parsed = parseBackup(readUtf8(path));
        if (!parsed.ok) throw new CliError(`${displayPath(path)} is not a valid expense file: ${parsed.errors[0]}`);
        settings = parsed.settings;
        expenses = parsed.expenses;
        created = false;
        if (parsed.errors.length) ctx.notes.push(`${parsed.errors.length} rows skipped while reading; run validate.`);
        if (parsed.warnings.length) ctx.notes.push(...parsed.warnings);
      } else if (path === LOCAL_FILE) {
        ctx.notes.push(`Created ${displayPath(path)} (git-ignored).`);
      }
      const normalized = normalizeExpense({ id: newId(), date, amount, category: category.id, note: v.note ?? '' }, { categories: settings.categories });
      if (!normalized.ok) throw new UsageError(normalized.errors.join('; '));
      expenses.push(normalized.value);
      saveBackup(path, { settings, expenses });
      if (date > ctx.today) ctx.notes.push('This future-dated expense will not show up in reports until then.');
      const cat = getCategory(settings.categories, normalized.value.category);
      return { result: { added: { ...normalized.value, categoryName: cat.name }, file: displayPath(path), created } };
    },
  },
  validate: {
    summary: 'Validate expense rows and report warnings',
    run(ctx) {
      const result = validateExpenses(ctx.expenses, { categories: ctx.settings.categories });
      const errors = [...ctx.errors, ...result.errors];
      const warnings = [...ctx.warnings, ...result.warnings];
      return {
        result: { expenseCount: result.expenses.length, errorCount: errors.length, warningCount: warnings.length, errors, warnings },
        exitCode: errors.length ? 1 : 0,
      };
    },
  },
  seed: {
    summary: 'Generate deterministic sample data',
    options: [str('months', 'Number of months (1–24)'), str('seed', 'Random seed'), str('out', 'Output file'), bool('force', 'Allow overwriting non-sample data')],
    needsData: false,
    run(ctx) {
      const v = ctx.values;
      const months = integerOption('months', v.months ?? '6', 1, 24);
      const seed = integerOption('seed', v.seed ?? '42', 0, 2147483647);
      const path = v.out ? resolveOut(v.out, null) : v.file ? resolveOut(v.file, null) : join(process.cwd(), 'data', 'expenses.json');
      if (existsSync(path) && !v.force) {
        let parsed;
        try { parsed = parseBackup(readUtf8(path)); } catch (error) { throw new CliError(`Cannot read ${displayPath(path)}: ${error.message}`); }
        if (!parsed.ok || parsed.expenses.some((e) => !e.id.startsWith('smp-'))) {
          throw new CliError(`${displayPath(path)} contains non-sample or invalid data; pass --force to overwrite it.`);
        }
      }
      const { settings, expenses } = generateSampleData({ today: ctx.today, months, seed });
      saveBackup(path, { settings, expenses }, new Date(`${ctx.today}T00:00:00.000Z`));
      return { result: { file: displayPath(path), count: expenses.length, months, seed } };
    },
  },
  reports: {
    summary: 'Generate weekly/monthly Markdown reports',
    options: [str('out', 'Output directory'), str('only', 'Generate only weekly or monthly reports'), str('last', 'Limit generated reports')],
    run(ctx) {
      const v = ctx.values;
      if (v.only && !['weekly', 'monthly'].includes(v.only)) throw new UsageError('--only must be weekly or monthly.');
      const last = v.last === undefined ? null : integerOption('last', v.last, 1, 1000);
      const out = resolveOut(v.out, REPORTS_DIR);
      const full = !v.only && last === null;
      const months = v.only === 'weekly' ? [] : availableMonths({ expenses: ctx.expenses, today: ctx.today })
        .map((month) => buildMonthlyReport({ expenses: ctx.expenses, settings: ctx.settings, month, today: ctx.today }))
        .filter((report) => report.hasData);
      const weeks = v.only === 'monthly' ? [] : availableWeeks({ expenses: ctx.expenses, settings: ctx.settings, today: ctx.today })
        .map((weekStart) => buildWeeklyReport({ expenses: ctx.expenses, settings: ctx.settings, weekStart, today: ctx.today }))
        .filter((report) => report.hasData);
      const selectedMonths = last && v.only !== 'weekly' ? months.slice(0, last) : months;
      const selectedWeeks = last && v.only !== 'monthly' ? weeks.slice(0, last) : weeks;
      let written = 0;
      let unchanged = 0;
      for (const report of [...selectedWeeks, ...selectedMonths]) {
        const folder = report.type === 'weekly' ? 'weekly' : 'monthly';
        const fileName = report.type === 'weekly' ? `${report.weekStart}.md` : `${report.month}.md`;
        const changed = writeIfChanged(join(out, folder, fileName), renderReport(report, ctx.settings));
        if (changed) written += 1;
        else unchanged += 1;
      }
      let pruned = 0;
      let index = null;
      if (full) {
        for (const [folder, reports, pattern] of [
          ['weekly', weeks, /^\d{4}-\d{2}-\d{2}\.md$/],
          ['monthly', months, /^\d{4}-\d{2}\.md$/],
        ]) {
          const dir = join(out, folder);
          if (!existsSync(dir)) continue;
          const keep = new Set(reports.map((r) => folder === 'weekly' ? `${r.weekStart}.md` : `${r.month}.md`));
          for (const name of readdirSync(dir)) {
            if (pattern.test(name) && !keep.has(name)) {
              unlinkSync(join(dir, name));
              pruned += 1;
            }
          }
        }
        const indexText = reportsIndex(months, weeks, ctx.settings);
        index = join(out, 'README.md');
        if (writeIfChanged(index, indexText)) written += 1;
        else unchanged += 1;
      } else {
        ctx.notes.push('Partial report run: index generation and stale-file pruning were skipped.');
      }
      return { result: { written, unchanged, pruned, index: index ? displayPath(index) : null, out: displayPath(out) } };
    },
  },
};

function readUtf8(path) {
  return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
}

function amountOption(name, value) {
  const amount = parseAmount(value);
  if (!Number.isFinite(amount)) throw new UsageError(`--${name} must be a valid amount.`);
  return amount;
}

function integerOption(name, value, min, max) {
  if (!/^\d+$/.test(String(value))) throw new UsageError(`--${name} must be an integer from ${min} to ${max}.`);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    throw new UsageError(`--${name} must be an integer from ${min} to ${max}.`);
  }
  return number;
}

function validatePeriod(name, value, test, example) {
  if (value !== undefined && !test(value)) throw new UsageError(`--${name} must be a valid ${example}.`);
}

function chooseMonth(ctx, explicit) {
  validatePeriod('month', explicit, isMonthKey, 'YYYY-MM month');
  if (explicit) return explicit;
  const current = monthKey(ctx.today);
  if (inRange(ctx.expenses, monthStart(current), ctx.today).length) return current;
  const bounds = dataBounds(ctx.expenses);
  if (bounds && monthKey(bounds.last) < current) {
    const latest = monthKey(bounds.last);
    ctx.notes.push(`No expenses in ${current}; showing ${latest}, the latest month with data.`);
    return latest;
  }
  return current;
}

function chooseWeek(ctx) {
  const current = startOfWeek(ctx.today, ctx.settings.weekStartsOn);
  if (inRange(ctx.expenses, current, ctx.today).length) return current;
  const bounds = dataBounds(ctx.expenses);
  if (bounds && bounds.last < ctx.today) {
    const latest = startOfWeek(bounds.last, ctx.settings.weekStartsOn);
    if (latest < current) {
      ctx.notes.push(`No expenses this week; showing the week of ${latest}, the latest week with data.`);
      return latest;
    }
  }
  return current;
}

function monthlyTrend(ctx, endingMonth, months) {
  const from = addMonths(endingMonth, -(months - 1));
  const rows = byMonth(ctx.expenses, from, endingMonth);
  return rows.map((row, i) => {
    const previous = rows[i - 1];
    const partial = row.month === monthKey(ctx.today) && ctx.today < monthEnd(row.month);
    const top = byCategory(inRange(ctx.expenses, monthStart(row.month), monthEnd(row.month)), ctx.settings.categories)[0];
    const change = partial || !previous?.total ? null : (row.total - previous.total) / previous.total;
    return { ...row, label: formatMonthLabel(row.month, ctx.settings.locale, { month: 'short', year: 'numeric' }), partial, change, topCategory: top?.name ?? null };
  });
}

function reportsIndex(months, weeks, settings) {
  const cash = moneyFormatter(settings, { exact: true });
  const monthlyRows = months.slice().reverse().map((r) => {
    const before = r.change.percent === null ? '—' : `${r.change.percent > 0 ? '▲' : '▼'} ${formatPercent(Math.abs(r.change.percent))}`;
    return `| [${mdEscape(r.label)}](monthly/${r.month}.md) | ${cash(r.total)} | ${r.count} | ${before} |`;
  });
  const weeklyRows = weeks.slice().reverse().map((r) => `| [${mdEscape(r.label)}](weekly/${r.weekStart}.md) | ${cash(r.total)} | ${r.count} |`);
  return [
    '# PennyPal reports', '',
    'Generated spending reports. Monthly reports include a forecast (when the month is in progress) and personalized savings analysis.', '',
    '## Monthly', '',
    '| Month | Spent | Purchases | Change |', '| --- | ---: | ---: | ---: |',
    ...(monthlyRows.length ? monthlyRows : ['| No reports yet | — | — | — |']), '',
    '## Weekly', '',
    '| Week | Spent | Purchases |', '| --- | ---: | ---: |',
    ...(weeklyRows.length ? weeklyRows : ['| No reports yet | — | — |']), '',
  ].join('\n');
}

export function getGlobalOptions() {
  return globalOptions;
}

export function allowedOptions(command) {
  return new Set([
    'file', 'today', 'format', 'help',
    ...(COMMANDS[command]?.options ?? []).map((option) => option.name),
  ]);
}

export function makeContext(command, values) {
  const today = values.today ?? localTodayIso();
  if (!isIsoDate(today)) throw new UsageError('--today must be a valid YYYY-MM-DD date.');
  validatePeriod('month', values.month, isMonthKey, 'YYYY-MM month');
  validatePeriod('week', values.week, isIsoDate, 'YYYY-MM-DD date');
  validatePeriod('date', values.date, isIsoDate, 'YYYY-MM-DD date');
  validatePeriod('from', values.from, isIsoDate, 'YYYY-MM-DD date');
  validatePeriod('to', values.to, isIsoDate, 'YYYY-MM-DD date');
  if (values.format && !['text', 'json', 'markdown'].includes(values.format)) {
    throw new UsageError('--format must be text, json, or markdown.');
  }
  const format = values.format ?? 'text';
  if (format === 'markdown' && !COMMANDS[command].formats?.includes('markdown')) {
    throw new UsageError('--format markdown is available only for weekly and monthly.');
  }
  const file = command === 'seed' ? null : (command === 'add' ? resolveWriteFile(values.file) : resolveReadFile(values.file));
  const data = COMMANDS[command].needsData === false ? { settings: defaultSettings(), expenses: [], errors: [], warnings: [] } : loadData(file);
  const notes = [];
  if (data.errors?.length && command !== 'validate') notes.push(`${data.errors.length} rows skipped; run validate.`);
  if (data.warnings?.length && command !== 'validate') notes.push(...data.warnings);
  return {
    command, values: { ...values }, today, format, file, notes,
    settings: data.settings, expenses: data.expenses, errors: data.errors ?? [], warnings: data.warnings ?? [],
  };
}
