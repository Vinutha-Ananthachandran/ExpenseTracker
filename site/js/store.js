import { defaultSettings, normalizeSettings } from './core/settings.js';
import { normalizeExpense, newId, parseBackup, validateExpenses, buildBackup } from './core/validation.js';

export const STORAGE_KEY = 'expense-tracker:v1';

function snapshot(state) {
  return {
    settings: structuredClone(state.settings),
    expenses: structuredClone(state.expenses),
    warning: state.warning,
  };
}

export function createStore({ storage = globalThis.localStorage, key = STORAGE_KEY } = {}) {
  let state = { settings: defaultSettings(), expenses: [], warning: '' };
  const listeners = new Set();
  const publish = () => {
    const current = snapshot(state);
    for (const listener of listeners) listener(current);
  };

  function persist(next) {
    const serialized = JSON.stringify(buildBackup({ settings: next.settings, expenses: next.expenses }));
    try {
      storage.setItem(key, serialized);
    } catch (error) {
      throw new Error(`Could not save your expenses in this browser: ${error.message}`, { cause: error });
    }
    state = next;
    publish();
  }

  function reload() {
    const raw = storage.getItem(key);
    if (raw === null) {
      state = { settings: defaultSettings(), expenses: [], warning: '' };
      publish();
      return snapshot(state);
    }
    const parsed = parseBackup(raw);
    if (!parsed.ok) {
      try { storage.setItem(`${key}:corrupt-backup`, raw); } catch { /* Preserve the original value; surface the warning below. */ }
      state = {
        settings: defaultSettings(),
        expenses: [],
        warning: `Saved data could not be read (${parsed.errors[0]}). A copy was kept in this browser.`,
      };
      publish();
      return snapshot(state);
    }
    state = {
      settings: parsed.settings,
      expenses: parsed.expenses,
      warning: [
        ...parsed.errors.map((e) => `${e} (skipped)`),
        ...parsed.warnings,
      ].join(' '),
    };
    publish();
    return snapshot(state);
  }

  const current = () => snapshot(state);

  function add(raw) {
    const checked = normalizeExpense({ ...raw, id: raw.id ?? newId() }, { categories: state.settings.categories });
    if (!checked.ok) throw new TypeError(checked.errors.join('; '));
    persist({ ...state, expenses: [...state.expenses, checked.value], warning: '' });
    return checked.value;
  }

  function update(id, changes) {
    const index = state.expenses.findIndex((e) => e.id === id);
    if (index < 0) throw new RangeError(`Expense ${id} was not found.`);
    const checked = normalizeExpense({ ...state.expenses[index], ...changes, id }, { categories: state.settings.categories });
    if (!checked.ok) throw new TypeError(checked.errors.join('; '));
    const expenses = state.expenses.slice();
    expenses[index] = checked.value;
    persist({ ...state, expenses, warning: '' });
    return checked.value;
  }

  function remove(id) {
    const expense = state.expenses.find((e) => e.id === id);
    if (!expense) return null;
    persist({ ...state, expenses: state.expenses.filter((e) => e.id !== id), warning: '' });
    return expense;
  }

  function setSettings(patch) {
    const settings = normalizeSettings({ ...state.settings, ...patch });
    persist({ ...state, settings, warning: '' });
    return settings;
  }

  function replaceAll({ settings, expenses }) {
    const normalizedSettings = normalizeSettings(settings);
    const checked = validateExpenses(expenses, { categories: normalizedSettings.categories });
    if (checked.errors.length) throw new TypeError(checked.errors.join('\n'));
    persist({ settings: normalizedSettings, expenses: checked.expenses, warning: checked.warnings.join(' ') });
    return current();
  }

  function mergeImport({ settings, expenses }) {
    const incomingSettings = normalizeSettings(settings ?? state.settings);
    const checked = validateExpenses(expenses, { categories: incomingSettings.categories });
    if (checked.errors.length) throw new TypeError(checked.errors.join('\n'));
    const existing = new Set(state.expenses.map((e) => e.id));
    const additions = checked.expenses.map((expense) => {
      if (!existing.has(expense.id)) {
        existing.add(expense.id);
        return expense;
      }
      const replacement = { ...expense, id: newId() };
      existing.add(replacement.id);
      return replacement;
    });
    persist({
      settings: incomingSettings,
      expenses: [...state.expenses, ...additions],
      warning: checked.warnings.join(' '),
    });
    return { added: additions.length, warnings: checked.warnings };
  }

  function loadSample({ settings, expenses }) {
    return replaceAll({ settings, expenses });
  }

  function clearAll() {
    persist({ settings: defaultSettings(), expenses: [], warning: '' });
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('storage', (event) => {
      if (event.key === key) reload();
    });
  }
  reload();

  return { current, add, update, remove, setSettings, replaceAll, mergeImport, loadSample, clearAll, reload, subscribe };
}
