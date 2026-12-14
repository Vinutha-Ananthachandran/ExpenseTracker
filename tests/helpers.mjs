import { DEFAULT_CATEGORIES } from '../site/js/core/categories.js';
import { defaultSettings } from '../site/js/core/settings.js';

export const CATEGORIES = DEFAULT_CATEGORIES;

let sequence = 0;

export function exp(date, amount, category = 'other', note = '') {
  sequence += 1;
  return { id: `t${sequence}`, date, amount, category, note };
}

export function settingsWith(overrides = {}) {
  return { ...defaultSettings(), ...overrides };
}

/** One entry per day for every day in [from, to] (inclusive). */
export function daily(from, to, amount, category = 'groceries', note = '') {
  const out = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(exp(d.toISOString().slice(0, 10), amount, category, note));
  }
  return out;
}
