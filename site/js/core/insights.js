import { budgetStatus, byDay, detectAnomalies, inRange, needsWants, spendingStreaks, total } from './analytics.js';
import { getCategory } from './categories.js';
import { addDays, addMonths, dayOfWeek, daysInMonth, diffDays, formatDate, formatMonthLabel, monthEnd, monthStart, periodWindow } from './dates.js';
import { formatPercent, median, moneyFormatter, round2, sumMoney, toCents } from './money.js';
import { detectRecurring, forecastMonth, normalizeNote } from './recurring.js';
import { plural } from './text.js';

const HISTORY_MONTHS = 3;
const MIN_DAYS = 7;
const CREEP_RATIO = 1.2;
const WIN_RATIO = 0.85;
const MATERIAL_SHARE = 0.02;
const LEAK_MIN_COUNT = 4;
const LEAK_MIN_SHARE = 0.015;
const LEAK_SMALL_RATIO = 0.5;
const LEAK_CUT = 0.5;
const SUBS_MIN_COUNT = 3;
const SUBS_CUT = 0.25;
const WEEKEND_RATIO = 1.5;
const MIN_PRICE_HIKE = 0.03;
const LEVEL_RANK = { warning: 0, tip: 1, info: 2, win: 3 };

export const TIPS = {
  housing: [
    'Ask your landlord or lender about a better rate at renewal, and compare insurance quotes once a year.',
    'Bundle home or renters insurance with another policy and ask about discounts.',
  ],
  groceries: [
    'Plan dinners for the week and shop once with a list; impulse buys are the biggest leak.',
    'Switch a few staples to store brands and build meals around seasonal produce.',
    'Eat what you already have before restocking, and wasted food stops costing you money.',
  ],
  utilities: [
    'Compare energy, internet and phone plans; switching often saves 10-20%.',
    'Drop unused add-ons and lower the thermostat by a degree or two.',
  ],
  transport: [
    'Batch errands into one trip and walk or cycle the short ones.',
    'Compare a monthly pass with pay-per-ride, and check fuel or insurance quotes yearly.',
  ],
  health: ['Use in-network providers and generics, and spend any FSA/HSA balance on eligible costs.'],
  education: ['Look for free or library versions before paying for a course, and ask if your employer reimburses learning.'],
  dining: [
    'Cook two more dinners at home each week; a home meal usually costs a fraction of eating out.',
    'Set a weekly eating-out budget and pay for it from a separate card or cash envelope.',
    'Bring lunch two or three days a week.',
  ],
  entertainment: [
    'Rotate one streaming service at a time instead of stacking them, and use free library or community events.',
    'Look for off-peak tickets and bundle discounts.',
  ],
  shopping: [
    'Put wants on a 48-hour wish list; most urges fade before the timer ends.',
    'Unsubscribe from promo emails and buy second-hand when quality matters less.',
  ],
  subscriptions: ['Audit monthly and cancel whatever went unused for 30 days; share family plans where possible.'],
  travel: ['Travel off-peak with flexible dates, and fund trips from a dedicated monthly transfer.'],
  personal: ['Stretch the time between appointments or try a home alternative for some of them.'],
  gifts: ['Set a yearly gift budget, divide it by 12 and keep a running list of upcoming occasions.'],
  other: ['Re-categorise the biggest "Other" entries; vague buckets hide where money really goes.'],
};

export const KIND_TIPS = {
  need: ['Shop around or negotiate; needs are the easiest place to save without changing your lifestyle.'],
  want: ['Give this category a monthly cap and check it every Sunday.'],
};

const insight = (fields) => ({ category: null, impactMonthly: 0, estimate: false, target: null, ...fields });
const earlier = (a, b) => (a < b ? a : b);
const later = (a, b) => (a > b ? a : b);
// Code-unit order keeps ties deterministic on every machine, unlike locale-aware compare.
const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const latestNote = (items) => (items.reduce((best, e) => (e.date >= best.date ? e : best)).note ?? '').trim();

function tipFor(cats, categoryId, month) {
  const list = TIPS[categoryId] ?? KIND_TIPS[getCategory(cats, categoryId).kind];
  return list[Number(month.slice(5, 7)) % list.length];
}

function addCents(map, id, amount) {
  map.set(id, (map.get(id) ?? 0) + toCents(amount));
}

/**
 * Looks at one month (complete, or in progress as of `today`) and returns ranked, plain-language savings insights.
 * `impactMonthly` is what acting on an insight could keep per month; insights without a number are context only.
 */
export function buildInsights({ expenses, settings, month, today }) {
  const cats = settings.categories;
  const money = moneyFormatter(settings);
  const win = periodWindow(monthStart(month), monthEnd(month), today);
  const windowInfo = {
    start: win.start,
    end: win.end,
    days: win.days,
    elapsed: win.elapsed,
    isPartial: win.isPartial,
    early: win.isPartial && win.elapsed < MIN_DAYS,
  };
  const empty = {
    month,
    window: windowInfo,
    hasData: false,
    insights: [],
    potentialSavings: { monthly: 0, annual: 0, items: [] },
    plan: { headline: 'Log a few expenses and PennyPal will start spotting savings.', steps: [], challenge: null },
  };
  if (!win.windowEnd) return empty;

  const current = inRange(expenses, win.start, win.windowEnd);
  if (!current.length) return empty;

  const upto = expenses.filter((e) => e.date <= win.windowEnd);
  const series = detectRecurring(upto, { today: win.windowEnd, categories: cats });
  const recurringIds = new Set(series.flatMap((s) => s.ids));
  const anomalies = detectAnomalies(upto);
  const outlierIds = new Set(anomalies.map((a) => a.expense.id));

  const ctx = {
    expenses,
    upto,
    current,
    settings,
    cats,
    money,
    month,
    win,
    N: win.elapsed,
    locale: settings.locale,
    label: formatMonthLabel(month, settings.locale),
    windowTotal: total(current),
    series,
    anomalies,
    everyday: (e) => !recurringIds.has(e.id) && !outlierIds.has(e.id),
    budget: budgetStatus({ settings, expenses, month, today }),
    forecast: forecastMonth({ expenses, month, today, categories: cats }),
  };

  const insights = [
    ...budgetInsights(ctx),
    ...trendInsights(ctx),
    ...leakInsights(ctx),
    ...subscriptionInsights(ctx),
    ...weekendInsights(ctx),
    ...incomeInsights(ctx),
    ...oneOffInsights(ctx),
    ...noSpendInsights(ctx),
  ].sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || b.impactMonthly - a.impactMonthly || compareText(a.id, b.id));

  const potentialSavings = potentialFrom(insights);
  return { month, window: windowInfo, hasData: true, insights, potentialSavings, plan: buildPlan(ctx, insights, potentialSavings) };
}

function budgetInsights({ budget, win, money, forecast }) {
  const out = [];
  if (budget.budget > 0) {
    if (budget.status === 'over') {
      out.push(
        insight({
          id: 'budget:over',
          kind: 'budget',
          level: 'warning',
          title: `Over budget by ${money(-budget.remaining)}`,
          detail: `${win.isPartial ? 'So far you have' : 'You'} spent ${money(budget.spent)} against a ${money(budget.budget)} monthly budget.`,
          action: win.isPartial
            ? 'Pause non-essentials for the rest of the month and start with the cuts below.'
            : 'Trim the categories below next month, or reset the budget if it was unrealistic.',
        }),
      );
    } else if (win.isPartial && budget.status === 'warn') {
      out.push(
        insight({
          id: 'budget:warn',
          kind: 'budget',
          level: 'tip',
          title: `${formatPercent(budget.usedRatio)} of your budget is used`,
          detail: `${money(budget.remaining)} is left for the remaining ${plural(budget.daysLeft, 'day')}.`,
          action: `Keep everyday spending near ${money(budget.dailyAllowance)} a day to finish on budget.`,
        }),
      );
    } else if (win.isPartial && forecast.confidence !== 'low' && forecast.projected > budget.budget) {
      const over = round2(forecast.projected - budget.budget);
      const room = (budget.remaining - forecast.scheduled - forecast.recurringDueTotal) / budget.daysLeft;
      out.push(
        insight({
          id: 'budget:pace',
          kind: 'budget',
          level: 'tip',
          estimate: true,
          title: `On pace to finish ${money(over)} over budget`,
          detail: `${money(budget.spent)} spent so far (${formatPercent(budget.usedRatio)} of ${money(budget.budget)}) with ${plural(budget.daysLeft, 'day')} to go; the month is tracking toward ${money(forecast.projected)}.`,
          action:
            room > 0
              ? `Keep everyday spending near ${money(room)} a day (it is running at about ${money(forecast.dailyRate)}) to land on budget.`
              : 'Bills still to come use up the rest of the budget, so pause non-essentials until the month ends.',
        }),
      );
    } else if (!win.isPartial) {
      out.push(
        insight({
          id: 'budget:under',
          kind: 'budget',
          level: 'win',
          title: `${money(budget.remaining)} under budget`,
          detail: `You finished at ${formatPercent(budget.usedRatio)} of your ${money(budget.budget)} budget.`,
          action: 'Move the leftover into savings while it still feels like spare change.',
        }),
      );
    }
  }

  for (const c of budget.categories) {
    if (c.status === 'over') {
      const over = round2(c.spent - c.budget);
      out.push(
        insight({
          id: `budget:${c.id}`,
          kind: 'category-budget',
          level: 'warning',
          category: c.id,
          impactMonthly: over,
          target: c.budget,
          title: `${c.emoji} ${c.name} is ${money(over)} over its budget`,
          detail: `${money(c.spent)} spent against a ${money(c.budget)} limit.`,
          action: win.isPartial ? 'Hold this category flat for the rest of the month.' : 'Plan next month around this limit, or adjust it deliberately.',
        }),
      );
    } else if (c.status === 'warn' && win.isPartial) {
      out.push(
        insight({
          id: `budget:${c.id}`,
          kind: 'category-budget',
          level: 'tip',
          category: c.id,
          title: `${c.emoji} ${c.name} is close to its budget`,
          detail: `${money(c.remaining)} left of ${money(c.budget)} with ${plural(budget.daysLeft, 'day')} to go.`,
          action: `That is about ${money(c.remaining / Math.max(1, budget.daysLeft))} a day.`,
        }),
      );
    }
  }
  return out;
}

// Compares everyday spending (no fixed bills or one-offs) with the same stretch of the previous months.
function trendInsights(ctx) {
  const { expenses, upto, current, win, N, month, money, cats, everyday, windowTotal, label } = ctx;
  if (win.isPartial && N < MIN_DAYS) return [];

  const first = expenses.reduce((min, e) => (e.date < min ? e.date : min), expenses[0].date);
  const windows = [];
  for (let i = 1; i <= HISTORY_MONTHS; i += 1) {
    const m = addMonths(month, -i);
    const from = later(first, monthStart(m));
    const to = win.isPartial ? earlier(monthEnd(m), addDays(monthStart(m), N - 1)) : monthEnd(m);
    if (to >= from) windows.push({ from, to, days: diffDays(from, to) + 1 });
  }
  const baselineDays = windows.reduce((sum, w) => sum + w.days, 0);
  if (baselineDays < MIN_DAYS) return [];

  const baseline = new Map();
  for (const w of windows) for (const e of inRange(upto, w.from, w.to)) if (everyday(e)) addCents(baseline, e.category, e.amount);
  const now = new Map();
  for (const e of current) if (everyday(e)) addCents(now, e.category, e.amount);

  const monthLength = daysInMonth(month);
  const span = win.isPartial ? 'So far this month' : `In ${label}`;
  const rows = [];
  for (const [id, cents] of baseline) {
    const expected = cents / 100 / baselineDays * N;
    const actual = (now.get(id) ?? 0) / 100;
    if (expected > 0) rows.push({ id, expected, actual, diff: actual - expected });
  }

  const creep = rows
    .filter((r) => r.actual >= CREEP_RATIO * r.expected && r.diff >= MATERIAL_SHARE * windowTotal)
    .sort((a, b) => b.diff - a.diff || compareText(a.id, b.id))
    .slice(0, 3)
    .map((r) => {
      const cat = getCategory(cats, r.id);
      const ratio = r.actual / r.expected;
      const impact = round2((r.diff / N) * monthLength);
      return insight({
        id: `creep:${r.id}`,
        kind: 'creep',
        level: ratio >= 1.5 ? 'warning' : 'tip',
        category: r.id,
        impactMonthly: impact,
        estimate: win.isPartial,
        target: Math.round((r.expected / N) * monthLength),
        title: `${cat.emoji} ${cat.name} is ${formatPercent(ratio - 1)} above your usual`,
        detail: `${span} you spent ${money(r.actual)} on ${cat.name.toLowerCase()} vs about ${money(r.expected)} for the same stretch of your previous months (fixed bills and one-offs left out).`,
        action: `${tipFor(cats, r.id, month)} Getting back to your usual saves about ${money(impact)} a month.`,
      });
    });

  const wins = rows
    .filter((r) => r.actual <= WIN_RATIO * r.expected && -r.diff >= MATERIAL_SHARE * windowTotal)
    .sort((a, b) => a.diff - b.diff || compareText(a.id, b.id))
    .slice(0, 2)
    .map((r) => {
      const cat = getCategory(cats, r.id);
      return insight({
        id: `win:${r.id}`,
        kind: 'win',
        level: 'win',
        category: r.id,
        title: `${cat.emoji} ${cat.name} is down ${formatPercent(1 - r.actual / r.expected)}`,
        detail: `${span} you spent ${money(r.actual)} vs about ${money(r.expected)} usual, roughly ${money(-r.diff)} less.`,
        action: 'Keep it up, and consider moving the difference straight into savings.',
      });
    });

  return [...creep, ...wins];
}

// Frequent small "want" purchases that quietly add up (coffee, snacks, in-app buys).
function leakInsights({ upto, current, everyday, cats, windowTotal, N, month, win, money, label }) {
  const cutoff = median(upto.map((e) => e.amount)) * LEAK_SMALL_RATIO;
  const groups = new Map();
  for (const e of current) {
    if (!everyday(e) || e.amount > cutoff || getCategory(cats, e.category).kind !== 'want') continue;
    const key = `${e.category}|${normalizeNote(e.note)}`;
    const g = groups.get(key) ?? { category: e.category, items: [] };
    g.items.push(e);
    groups.set(key, g);
  }

  const monthLength = daysInMonth(month);
  const span = win.isPartial ? 'so far this month' : `in ${label}`;
  return [...groups.entries()]
    .map(([key, g]) => ({ key, ...g, sum: total(g.items) }))
    .filter((g) => g.items.length >= LEAK_MIN_COUNT && g.sum >= LEAK_MIN_SHARE * windowTotal)
    .sort((a, b) => b.sum - a.sum || compareText(a.key, b.key))
    .slice(0, 2)
    .map((g) => {
      const cat = getCategory(cats, g.category);
      const name = latestNote(g.items) || cat.name;
      const monthly = (g.sum / N) * monthLength;
      const impact = round2(monthly * LEAK_CUT);
      return insight({
        id: `leak:${g.key}`,
        kind: 'leak',
        level: 'tip',
        category: g.category,
        impactMonthly: impact,
        estimate: true,
        title: `${cat.emoji} ${name}: ${g.items.length} small purchases`,
        detail: `${g.items.length} buys averaging ${money(g.sum / g.items.length)} came to ${money(g.sum)} ${span}, about ${money(monthly * 12)} a year at this pace.`,
        action: `Cap it at about ${money(((g.sum / N) * 7) / 2)} a week (half your current pace) to save roughly ${money(impact)} a month.`,
      });
    });
}

function subscriptionInsights({ series, cats, money, win }) {
  const out = [];
  const wants = series.filter((s) => s.active && getCategory(cats, s.category).kind === 'want');
  if (wants.length >= SUBS_MIN_COUNT) {
    const monthly = sumMoney(wants.map((s) => s.monthly));
    const top = wants[0];
    const names = wants
      .slice(0, 3)
      .map((s) => `${s.label} (${money(s.monthly)})`)
      .join(', ');
    out.push(
      insight({
        id: 'subscriptions',
        kind: 'subscriptions',
        level: 'tip',
        category: 'subscriptions',
        impactMonthly: round2(monthly * SUBS_CUT),
        estimate: true,
        title: `📺 ${wants.length} recurring charges cost ${money(monthly)} a month`,
        detail: `That is ${money(monthly * 12)} a year, led by ${names}.`,
        action: `Cancel or pause anything unused in the last 30 days; dropping just ${top.label} saves ${money(top.monthly * 12)} a year.`,
      }),
    );
  }

  const hikes = series
    .filter((s) => s.active && !s.variable && s.change !== null && s.change >= MIN_PRICE_HIKE && diffDays(s.lastDate, win.windowEnd) <= 62)
    .sort((a, b) => b.amount - b.previousAmount - (a.amount - a.previousAmount) || compareText(a.key, b.key))
    .slice(0, 2);
  for (const s of hikes) {
    const extra = round2(s.amount - s.previousAmount);
    out.push(
      insight({
        id: `hike:${s.key}`,
        kind: 'price-hike',
        level: 'info',
        category: s.category,
        title: `📈 ${s.label} went up ${formatPercent(s.change)}`,
        detail: `${money(s.previousAmount)} to ${money(s.amount)}: ${money(extra)} more every month, ${money(extra * 12)} a year.`,
        action: 'Check for a cheaper tier or an annual discount, or cancel it if you rarely use it.',
      }),
    );
  }
  return out;
}

function weekendInsights({ current, everyday, win, money }) {
  const buckets = { weekend: { sum: 0, days: 0 }, weekday: { sum: 0, days: 0 } };
  for (const d of byDay(current.filter(everyday), win.start, win.windowEnd)) {
    const dow = dayOfWeek(d.date);
    const bucket = dow === 0 || dow === 6 ? buckets.weekend : buckets.weekday;
    bucket.sum += d.total;
    bucket.days += 1;
  }
  if (buckets.weekend.days < 4 || buckets.weekday.days < 8) return [];
  const weekend = buckets.weekend.sum / buckets.weekend.days;
  const weekday = buckets.weekday.sum / buckets.weekday.days;
  if (weekday <= 0 || weekend < WEEKEND_RATIO * weekday) return [];
  return [
    insight({
      id: 'weekend',
      kind: 'weekend',
      level: 'info',
      title: `🎉 Weekends cost ${(weekend / weekday).toFixed(1)}x more per day`,
      detail: `${money(weekend)} a day on Sat-Sun vs ${money(weekday)} Mon-Fri (everyday spending only).`,
      action: 'Plan one favourite weekend treat, set its budget up front, and fill the rest with free options.',
    }),
  ];
}

function incomeInsights({ settings, forecast, win, N, current, cats, month, money }) {
  const income = settings.monthlyIncome;
  if (!(income > 0)) return [];
  const out = [];

  if (!win.isPartial || forecast.confidence !== 'low') {
    const outflow = forecast.projected;
    const saved = round2(income - outflow);
    const rate = saved / income;
    const pace = win.isPartial ? 'On pace to save' : 'You saved';
    const gap = round2(0.2 * income - saved);
    let level = 'win';
    let title = `${pace} ${formatPercent(rate)} of your income`;
    let action = 'Automate the transfer on payday so it happens before you can spend it.';
    if (rate < 0) {
      level = 'warning';
      title = win.isPartial ? `On pace to spend ${money(-saved)} more than you earn` : `You spent ${money(-saved)} more than you earned`;
    } else if (rate < 0.1) {
      level = 'warning';
    } else if (rate < 0.2) {
      level = 'tip';
    }
    if (rate < 0) action = `Closing the ${money(-saved)} gap comes first. Start with the biggest savings opportunities below.`;
    else if (rate < 0.2) action = `Reaching the common 20% goal means setting aside ${money(gap)} more a month; treat it like a bill.`;
    out.push(
      insight({
        id: 'savings-rate',
        kind: 'savings-rate',
        level,
        title,
        detail: `${money(income)} income minus ${money(outflow)} spending${win.isPartial ? ' (projected)' : ''} leaves ${money(saved)}.`,
        action,
      }),
    );
  }

  if (!win.isPartial || N >= 15) {
    const wantsMonthly = (needsWants(current, cats).want / N) * daysInMonth(month);
    const share = wantsMonthly / income;
    if (share > 0.35) {
      out.push(
        insight({
          id: 'split:wants',
          kind: 'split',
          level: 'info',
          title: `Wants take ${formatPercent(share)} of your income`,
          detail: `The 50/30/20 guideline keeps wants near 30% (${money(0.3 * income)}); you are at about ${money(wantsMonthly)} a month.`,
          action: 'Pick the one want you would miss least and trim it first.',
        }),
      );
    }
  }
  return out;
}

function oneOffInsights({ anomalies, win, cats, money, locale }) {
  return anomalies
    .filter((a) => a.expense.date >= win.start && a.expense.date <= win.windowEnd)
    .slice(0, 2)
    .map(({ expense: e, median: typical, multiple }) => {
      const cat = getCategory(cats, e.category);
      return insight({
        id: `oneoff:${e.id}`,
        kind: 'one-off',
        level: 'info',
        category: e.category,
        title: `📌 One-off: ${(e.note ?? '').trim() || cat.name} ${money(e.amount)}`,
        detail: `${formatDate(e.date, locale)}: ${multiple.toFixed(1)}x your typical ${cat.name.toLowerCase()} purchase (${money(typical)}).`,
        action: `Big one-offs are fine when planned. A small monthly sinking fund (about ${money(e.amount / 12)}) smooths the next one.`,
      });
    });
}

function noSpendInsights({ current, win, N }) {
  if (N < MIN_DAYS) return [];
  const streak = spendingStreaks(current, win.start, win.windowEnd);
  if (streak.noSpendDays < 3) return [];
  const stretch = streak.longestNoSpend > 1 ? `, including a ${streak.longestNoSpend}-day stretch` : '';
  return [
    insight({
      id: 'no-spend',
      kind: 'no-spend',
      level: 'win',
      title: `🌱 ${streak.noSpendDays} no-spend days`,
      detail: `Days with nothing logged${stretch}, assuming you tracked everything.`,
      action: 'Each one keeps money in your pocket; aim to repeat it next month.',
    }),
  ];
}

// Counts the largest saving per category once so overlapping advice is not added up twice.
function potentialFrom(insights) {
  const best = new Map();
  for (const i of insights) {
    if (i.impactMonthly < 1) continue;
    const key = i.category ?? i.id;
    const known = best.get(key);
    if (!known || i.impactMonthly > known.impactMonthly) best.set(key, i);
  }
  const items = [...best.values()]
    .sort((a, b) => b.impactMonthly - a.impactMonthly || compareText(a.id, b.id))
    .map((i) => ({ category: i.category, insightId: i.id, title: i.title, impactMonthly: i.impactMonthly, estimate: i.estimate }));
  const monthly = sumMoney(items.map((i) => i.impactMonthly));
  return { monthly, annual: round2(monthly * 12), items };
}

function buildPlan(ctx, insights, potential) {
  const { money, cats } = ctx;
  const byId = new Map(insights.map((i) => [i.id, i]));
  const steps = potential.items.slice(0, 3).map((item) => {
    const i = byId.get(item.insightId);
    return { id: i.id, title: i.title, action: i.action, impactMonthly: i.impactMonthly, estimate: i.estimate, category: i.category };
  });

  let headline = 'Nothing obvious to cut this month. You are tracking well.';
  if (potential.monthly >= 1) headline = `Acting on these could free up about ${money(potential.monthly)} a month, ${money(potential.annual)} a year.`;
  else if (insights.some((i) => i.level === 'warning' || i.level === 'tip')) headline = 'No clear cuts to make, but a few things are worth a look.';

  let challenge = {
    id: 'no-spend',
    emoji: '🌱',
    title: 'Try four no-spend days next month',
    detail: 'Pick days when you log nothing at all; it is an easy way to ease off without a strict budget.',
  };
  const capped = insights.find((i) => i.target && i.impactMonthly > 0 && i.category);
  const leak = insights.find((i) => i.kind === 'leak');
  if (capped) {
    const cat = getCategory(cats, capped.category);
    challenge = {
      id: `cap:${capped.category}`,
      emoji: cat.emoji,
      title: `Keep ${cat.name} under ${money(capped.target)} next month`,
      detail: `${capped.kind === 'category-budget' ? 'That is the limit you set' : 'That is your usual level'}, and it would keep about ${money(capped.impactMonthly)} in your pocket.`,
    };
  } else if (leak) {
    challenge = { id: leak.id, emoji: '🪙', title: 'Put a weekly cap on the small stuff', detail: leak.action };
  } else if (insights.some((i) => i.kind === 'subscriptions')) {
    challenge = { id: 'sub-clean', emoji: '✂️', title: 'Subscription spring-clean', detail: 'Cancel one recurring charge you have not used in the last 30 days.' };
  }
  return { headline, steps, challenge };
}
