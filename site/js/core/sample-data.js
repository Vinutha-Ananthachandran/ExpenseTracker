import { addDays, addMonths, dayOfWeek, isIsoDate, monthKey, monthRange, monthStart, monthsBetween } from './dates.js';
import { round2 } from './money.js';
import { defaultSettings, normalizeSettings } from './settings.js';

const MAX_MONTHS = 24;

function hashString(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (rng, lo, hi) => round2(lo + rng() * (hi - lo));
const pick = (rng, list) => list[Math.floor(rng() * list.length)];
const pad2 = (n) => String(n).padStart(2, '0');

const MONTHLY = [
  { day: 1, category: 'housing', note: 'Rent', amount: 1450 },
  { day: 3, category: 'transport', note: 'Transit pass', amount: 85 },
  { day: 8, category: 'utilities', note: 'Internet', amount: 59.99 },
  { day: 17, category: 'utilities', note: 'Phone plan', amount: 35 },
  { day: 5, category: 'subscriptions', note: 'Netflix', amount: 15.49, latest: 17.99 },
  { day: 5, category: 'subscriptions', note: 'Spotify', amount: 11.99 },
  { day: 19, category: 'subscriptions', note: 'Disney+', amount: 10.99 },
  { day: 5, category: 'subscriptions', note: 'Cloud storage', amount: 2.99 },
  { day: 5, category: 'personal', note: 'Gym membership', amount: 39 },
];

// `back` counts months before the latest one, so the story stays put however many months are generated.
const ONE_OFFS = [
  { back: 0, day: 9, category: 'health', note: 'Dental check-up', amount: 120 },
  { back: 1, day: 14, category: 'shopping', note: 'Headphones', amount: 189 },
  { back: 1, day: 22, category: 'gifts', note: 'Birthday gift', amount: 45 },
  { back: 2, day: 11, category: 'travel', note: 'Weekend hotel', amount: 240 },
  { back: 2, day: 12, category: 'travel', note: 'Train tickets', amount: 96 },
  { back: 3, day: 16, category: 'education', note: 'Online course', amount: 49 },
];

const GROCERY_NOTES = ['Supermarket', 'Grocery run', 'Farmers market'];
const DINING_NOTES = ['Lunch with friends', 'Pizza night', 'Thai takeout', 'Burrito bowl', 'Sushi', 'Weekend brunch', 'Burger place'];
const FUN_NOTES = ['Movie night', 'Bowling', 'Live music', 'Museum entry', 'Board game cafe'];
const SHOP_NOTES = ['Clothes', 'Home goods', 'Online order', 'Books', 'Gadget'];

/**
 * Realistic, repeatable demo data for the months up to `today`. The same inputs always give the same
 * entries, and entries for a given date do not change when `months` does.
 */
export function generateSampleData({ today, months = 6, seed = 42 } = {}) {
  if (!isIsoDate(today)) throw new TypeError('generateSampleData needs "today" as a YYYY-MM-DD date.');
  const count = Math.min(MAX_MONTHS, Math.max(1, Math.floor(Number(months)) || 1));
  const latest = monthKey(today);
  const first = addMonths(latest, 1 - count);
  const rows = [];

  const add = (date, amount, category, note) => {
    if (date <= today) rows.push({ date, amount, category, note });
  };
  const rngFor = (key) => mulberry32(hashString(`${seed}:${key}`));

  // The most recent streaming charge is the one that gets the price rise.
  const lastStreamingMonth = `${latest}-05` <= today ? latest : addMonths(latest, -1);

  for (const month of monthRange(first, latest)) {
    for (const item of MONTHLY) {
      const amount = item.latest && month === lastStreamingMonth ? item.latest : item.amount;
      add(`${month}-${pad2(item.day)}`, amount, item.category, item.note);
    }
    add(`${month}-12`, between(rngFor(`${month}:electric`), 60, 95), 'utilities', 'Electricity');
  }

  for (let date = monthStart(first); date <= today; date = addDays(date, 1)) {
    const rng = rngFor(date);
    const dow = dayOfWeek(date);
    const weekend = dow === 0 || dow === 6;
    const back = monthsBetween(monthKey(date), latest);
    const diningFactor = back === 0 ? 1.5 : back === 1 ? 1.12 : 1;
    const shoppingFactor = back === 0 ? 1.25 : 1;

    if (dow === 3 || dow === 6) add(date, between(rng, 32, 88), 'groceries', pick(rng, GROCERY_NOTES));
    else if (rng() < 0.08) add(date, between(rng, 4, 15), 'groceries', 'Corner store');

    if (!weekend && rng() < 0.7) add(date, between(rng, 3.6, 5.4), 'dining', 'Coffee');
    if (rng() < (weekend ? 0.35 : 0.14)) add(date, round2(between(rng, 16, 42) * diningFactor), 'dining', pick(rng, DINING_NOTES));
    if (weekend && rng() < 0.55) add(date, between(rng, 12, 38), 'entertainment', pick(rng, FUN_NOTES));
    if (rng() < 0.14) add(date, round2(between(rng, 18, 72) * shoppingFactor), 'shopping', pick(rng, SHOP_NOTES));
    if (rng() < 0.1) add(date, between(rng, 8, 26), 'transport', 'Rideshare');
    if (rng() < 0.035) add(date, between(rng, 9, 38), 'health', 'Pharmacy');
  }

  for (const item of ONE_OFFS) {
    const month = addMonths(latest, -item.back);
    if (month >= first) add(`${month}-${pad2(item.day)}`, item.amount, item.category, item.note);
  }

  rows.sort((a, b) => a.date.localeCompare(b.date));
  const perDate = new Map();
  const expenses = rows.map((row) => {
    const n = (perDate.get(row.date) ?? 0) + 1;
    perDate.set(row.date, n);
    return { id: `smp-${row.date.replaceAll('-', '')}-${n}`, date: row.date, amount: row.amount, category: row.category, note: row.note };
  });

  const settings = normalizeSettings({
    ...defaultSettings(),
    monthlyIncome: 4200,
    monthlyBudget: 3000,
    categoryBudgets: { groceries: 650, dining: 260, entertainment: 150, shopping: 200 },
  });

  return { settings, expenses };
}
