import { isIsoDate } from './dates.js';
import { parseAmount, round2 } from './money.js';
import { OTHER_ID, resolveCategory } from './categories.js';
import { APP_ID, BACKUP_VERSION, normalizeSettings } from './settings.js';

export const MAX_AMOUNT = 1e9;
export const MAX_NOTE_LENGTH = 200;
export const MAX_EXPENSES = 100_000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function newId() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function cleanNote(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NOTE_LENGTH);
}

/**
 * Validates and normalizes one expense. Returns { ok, value, errors, warnings }.
 * Unknown categories fall back to "other" with a warning rather than failing the row.
 */
export function normalizeExpense(raw, { categories } = {}) {
  const errors = [];
  const warnings = [];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['not an object'], warnings };
  }

  const date = typeof raw.date === 'string' ? raw.date.trim() : raw.date;
  if (!isIsoDate(date)) errors.push(`invalid date "${raw.date ?? ''}" (use YYYY-MM-DD)`);

  const amount = parseAmount(raw.amount);
  if (!Number.isFinite(amount) || amount <= 0) errors.push(`amount must be a positive number (got "${raw.amount ?? ''}")`);
  else if (amount > MAX_AMOUNT) errors.push('amount is too large');

  let category = OTHER_ID;
  const cats = categories ?? [];
  const requested = typeof raw.category === 'string' ? raw.category.trim() : '';
  if (cats.length) {
    const match = resolveCategory(cats, requested);
    if (match) category = match.id;
    else warnings.push(`unknown category "${requested}" — filed under "${OTHER_ID}"`);
  } else if (requested) {
    category = requested;
  }

  if (errors.length) return { ok: false, errors, warnings };

  let id = typeof raw.id === 'string' && ID_PATTERN.test(raw.id) ? raw.id : '';
  if (!id) id = newId();
  return { ok: true, value: { id, date, amount: round2(amount), category, note: cleanNote(raw.note) }, errors, warnings };
}

/** Normalizes a list, skipping invalid rows and repairing duplicate ids. */
export function validateExpenses(list, { categories } = {}) {
  const expenses = [];
  const errors = [];
  const warnings = [];
  const seen = new Set();
  list.forEach((raw, index) => {
    const result = normalizeExpense(raw, { categories });
    const label = `Row ${index + 1}`;
    result.warnings.forEach((w) => warnings.push(`${label}: ${w}`));
    if (!result.ok) {
      errors.push(`${label}: ${result.errors.join('; ')}`);
      return;
    }
    const value = result.value;
    if (seen.has(value.id)) {
      value.id = newId();
      warnings.push(`${label}: duplicate id replaced`);
    }
    seen.add(value.id);
    expenses.push(value);
  });
  return { expenses, errors, warnings };
}

export function buildBackup({ settings, expenses }, now = new Date()) {
  return {
    app: APP_ID,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    settings,
    expenses,
  };
}

/** Accepts a backup object/JSON string, `{expenses: []}`, or a bare array of expenses. */
export function parseBackup(input) {
  const fail = (message) => ({ ok: false, errors: [message], warnings: [], expenses: [], settings: null, hasSettings: false });
  let data = input;
  if (typeof input === 'string') {
    try {
      data = JSON.parse(input);
    } catch (err) {
      return fail(`Not valid JSON: ${err.message}`);
    }
  }
  if (Array.isArray(data)) data = { expenses: data };
  if (data === null || typeof data !== 'object' || !Array.isArray(data.expenses)) {
    return fail('Expected an object with an "expenses" array.');
  }
  if (data.expenses.length > MAX_EXPENSES) return fail(`Too many expenses (limit ${MAX_EXPENSES}).`);
  if (data.version !== undefined && Number(data.version) > BACKUP_VERSION) {
    return fail(`This backup was made by a newer version (v${data.version}).`);
  }

  const hasSettings = data.settings !== null && typeof data.settings === 'object';
  const settings = normalizeSettings(hasSettings ? data.settings : undefined);
  const { expenses, errors, warnings } = validateExpenses(data.expenses, { categories: settings.categories });
  return { ok: true, settings, hasSettings, expenses, errors, warnings };
}
