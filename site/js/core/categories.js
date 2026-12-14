export const FALLBACK_COLOR = '#b2bec3';
export const OTHER_ID = 'other';

export const DEFAULT_CATEGORIES = Object.freeze([
  { id: 'housing', name: 'Housing', emoji: '🏠', color: '#6c5ce7', kind: 'need' },
  { id: 'groceries', name: 'Groceries', emoji: '🛒', color: '#00b894', kind: 'need' },
  { id: 'utilities', name: 'Utilities', emoji: '🔌', color: '#f9a825', kind: 'need' },
  { id: 'transport', name: 'Transport', emoji: '🚌', color: '#0984e3', kind: 'need' },
  { id: 'health', name: 'Health', emoji: '🩺', color: '#ff7675', kind: 'need' },
  { id: 'education', name: 'Education', emoji: '📚', color: '#a29bfe', kind: 'need' },
  { id: 'dining', name: 'Dining out', emoji: '🍜', color: '#e17055', kind: 'want' },
  { id: 'entertainment', name: 'Entertainment', emoji: '🎮', color: '#fd79a8', kind: 'want' },
  { id: 'shopping', name: 'Shopping', emoji: '🛍️', color: '#e84393', kind: 'want' },
  { id: 'subscriptions', name: 'Subscriptions', emoji: '📺', color: '#00cec9', kind: 'want' },
  { id: 'travel', name: 'Travel', emoji: '✈️', color: '#74b9ff', kind: 'want' },
  { id: 'personal', name: 'Personal care', emoji: '💅', color: '#55efc4', kind: 'want' },
  { id: 'gifts', name: 'Gifts & giving', emoji: '🎁', color: '#fab1a0', kind: 'want' },
  { id: OTHER_ID, name: 'Other', emoji: '📦', color: FALLBACK_COLOR, kind: 'want' },
]);

export function cloneDefaultCategories() {
  return DEFAULT_CATEGORIES.map((c) => ({ ...c }));
}

export function slugify(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);
}

export function uniqueCategoryId(categories, name) {
  const base = slugify(name) || 'category';
  const taken = new Set(categories.map((c) => c.id));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

export function titleCase(id) {
  return String(id)
    .replace(/[-_]+/g, ' ')
    .replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

export function categoryIndex(categories) {
  return new Map(categories.map((c) => [c.id, c]));
}

// Unknown ids (e.g. a deleted category) still render sensibly.
export function getCategory(categories, id) {
  const found = categories.find((c) => c.id === id);
  return found ?? { id, name: titleCase(id), emoji: '📦', color: FALLBACK_COLOR, kind: 'want' };
}

export function resolveCategory(categories, idOrName) {
  if (typeof idOrName !== 'string') return null;
  const needle = idOrName.trim().toLowerCase();
  if (!needle) return null;
  return (
    categories.find((c) => c.id === needle) ??
    categories.find((c) => c.name.toLowerCase() === needle) ??
    categories.find((c) => slugify(c.name) === slugify(needle)) ??
    null
  );
}
