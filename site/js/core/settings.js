import { OTHER_ID, FALLBACK_COLOR, cloneDefaultCategories, slugify } from './categories.js';
import { round2 } from './money.js';

export const APP_ID = 'pennypal';
export const BACKUP_VERSION = 1;
export const THEMES = ['auto', 'light', 'dark'];
const MAX_MONEY = 1e9;

export function defaultSettings() {
  return {
    name: '',
    currency: 'USD',
    locale: 'en-US',
    weekStartsOn: 1,
    monthlyIncome: 0,
    monthlyBudget: 0,
    categoryBudgets: {},
    categories: cloneDefaultCategories(),
    theme: 'auto',
  };
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function cleanMoney(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= MAX_MONEY ? round2(n) : 0;
}

function cleanText(value, max) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
}

function validLocale(locale) {
  try {
    return typeof locale === 'string' && Intl.NumberFormat.supportedLocalesOf([locale]).length > 0;
  } catch {
    return false;
  }
}

export function normalizeCategories(raw) {
  const out = [];
  const seen = new Set();
  const list = Array.isArray(raw) ? raw : [];
  for (const item of list) {
    if (!isPlainObject(item)) continue;
    const name = cleanText(item.name, 30);
    const id = slugify(item.id) || slugify(name);
    if (!name || !id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name,
      emoji: cleanText(item.emoji, 8) || '📦',
      color: /^#[0-9a-f]{6}$/i.test(item.color ?? '') ? item.color.toLowerCase() : FALLBACK_COLOR,
      kind: item.kind === 'need' ? 'need' : 'want',
    });
  }
  if (!out.length) return cloneDefaultCategories();
  if (!seen.has(OTHER_ID)) out.push({ id: OTHER_ID, name: 'Other', emoji: '📦', color: FALLBACK_COLOR, kind: 'want' });
  return out;
}

export function normalizeSettings(raw) {
  const base = defaultSettings();
  if (!isPlainObject(raw)) return base;

  const categories = normalizeCategories(raw.categories);
  const ids = new Set(categories.map((c) => c.id));
  const categoryBudgets = {};
  if (isPlainObject(raw.categoryBudgets)) {
    for (const [id, value] of Object.entries(raw.categoryBudgets)) {
      const amount = cleanMoney(value);
      if (ids.has(id) && amount > 0) categoryBudgets[id] = amount;
    }
  }

  const weekStartsOn = Number(raw.weekStartsOn);
  return {
    name: cleanText(raw.name, 40),
    currency: /^[A-Za-z]{3}$/.test(raw.currency ?? '') ? raw.currency.toUpperCase() : base.currency,
    locale: validLocale(raw.locale) ? raw.locale : base.locale,
    weekStartsOn: Number.isInteger(weekStartsOn) && weekStartsOn >= 0 && weekStartsOn <= 6 ? weekStartsOn : base.weekStartsOn,
    monthlyIncome: cleanMoney(raw.monthlyIncome),
    monthlyBudget: cleanMoney(raw.monthlyBudget),
    categoryBudgets,
    categories,
    theme: THEMES.includes(raw.theme) ? raw.theme : base.theme,
  };
}
