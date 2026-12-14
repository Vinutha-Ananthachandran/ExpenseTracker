import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CATEGORIES, getCategory, resolveCategory, uniqueCategoryId } from '../site/js/core/categories.js';
import { defaultSettings, normalizeSettings } from '../site/js/core/settings.js';
import { buildBackup, normalizeExpense, parseBackup, validateExpenses } from '../site/js/core/validation.js';
import { csvToExpenses, expensesToCsv, parseCsv, toCsv } from '../site/js/core/csv.js';

const cats = DEFAULT_CATEGORIES;

test('normalizeExpense cleans valid input and rejects bad input', () => {
  const ok = normalizeExpense({ date: '2024-05-01', amount: '12.345', category: 'Dining out', note: '  Lunch\n  with   Sam ' }, { categories: cats });
  assert.equal(ok.ok, true);
  assert.deepEqual({ ...ok.value, id: 'x' }, { id: 'x', date: '2024-05-01', amount: 12.35, category: 'dining', note: 'Lunch with Sam' });
  assert.ok(ok.value.id.length > 0);

  assert.equal(normalizeExpense({ date: '2024-02-30', amount: 5, category: 'other' }, { categories: cats }).ok, false);
  assert.equal(normalizeExpense({ date: '2024-05-01', amount: 0, category: 'other' }, { categories: cats }).ok, false);
  assert.equal(normalizeExpense({ date: '2024-05-01', amount: -5, category: 'other' }, { categories: cats }).ok, false);
  assert.equal(normalizeExpense(null, { categories: cats }).ok, false);
});

test('unknown categories fall back to other with a warning', () => {
  const r = normalizeExpense({ date: '2024-05-01', amount: 5, category: 'spaceships' }, { categories: cats });
  assert.equal(r.ok, true);
  assert.equal(r.value.category, 'other');
  assert.equal(r.warnings.length, 1);
});

test('validateExpenses skips invalid rows and repairs duplicate ids', () => {
  const { expenses, errors, warnings } = validateExpenses(
    [
      { id: 'a', date: '2024-05-01', amount: 5, category: 'dining' },
      { id: 'a', date: '2024-05-02', amount: 6, category: 'dining' },
      { id: 'b', date: 'oops', amount: 6, category: 'dining' },
    ],
    { categories: cats },
  );
  assert.equal(expenses.length, 2);
  assert.notEqual(expenses[0].id, expenses[1].id);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^Row 3:/);
  assert.equal(warnings.length, 1);
});

test('parseBackup accepts objects, arrays and JSON text; rejects junk', () => {
  const backup = buildBackup({ settings: defaultSettings(), expenses: [{ id: 'a', date: '2024-05-01', amount: 5, category: 'dining', note: '' }] });
  assert.equal(parseBackup(JSON.stringify(backup)).expenses.length, 1);
  assert.equal(parseBackup([{ date: '2024-05-01', amount: 5, category: 'dining' }]).ok, true);
  assert.equal(parseBackup('{nope').ok, false);
  assert.equal(parseBackup({ hello: 1 }).ok, false);
  assert.equal(parseBackup({ version: 99, expenses: [] }).ok, false);
  assert.equal(parseBackup({ expenses: [] }).hasSettings, false);
});

test('normalizeSettings repairs bad values and keeps "other"', () => {
  const s = normalizeSettings({
    currency: 'eur', locale: 'zz-invalid-locale', weekStartsOn: 9, monthlyIncome: -5, monthlyBudget: '2500',
    categoryBudgets: { dining: 100, ghost: 50, groceries: -1 }, theme: 'neon',
    categories: [{ id: 'Pets', name: 'Pets', emoji: '🐶', color: 'red', kind: 'need' }],
  });
  assert.equal(s.currency, 'EUR');
  assert.equal(s.locale, 'en-US');
  assert.equal(s.weekStartsOn, 1);
  assert.equal(s.monthlyIncome, 0);
  assert.equal(s.monthlyBudget, 2500);
  assert.equal(s.theme, 'auto');
  assert.deepEqual(s.categoryBudgets, {});
  assert.deepEqual(s.categories.map((c) => c.id), ['pets', 'other']);
  assert.equal(s.categories[0].color, '#b2bec3');
  assert.deepEqual(normalizeSettings(undefined), defaultSettings());
});

test('category helpers', () => {
  assert.equal(resolveCategory(cats, 'DINING OUT').id, 'dining');
  assert.equal(resolveCategory(cats, 'gifts-giving').id, 'gifts');
  assert.equal(resolveCategory(cats, 'nope'), null);
  assert.equal(getCategory(cats, 'old-category').name, 'Old Category');
  assert.equal(uniqueCategoryId(cats, 'Dining'), 'dining-2');
  assert.equal(uniqueCategoryId(cats, 'Pet supplies'), 'pet-supplies');
});

test('parseCsv follows RFC 4180 quoting, CRLF and BOM', () => {
  const rows = parseCsv('\uFEFFa,b,c\r\n1,"x, y","say ""hi"""\r\n\r\n"multi\nline",2,3');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['1', 'x, y', 'say "hi"'], ['multi\nline', '2', '3']]);
  assert.equal(toCsv(rows), 'a,b,c\r\n1,"x, y","say ""hi"""\r\n"multi\nline",2,3');
});

test('CSV export neutralises formulas and round-trips on import', () => {
  const list = [
    { id: 'a', date: '2024-05-02', amount: 4.5, category: 'dining', note: '=HYPERLINK("http://evil")' },
    { id: 'b', date: '2024-05-01', amount: 1200, category: 'housing', note: 'Rent, May' },
  ];
  const csv = expensesToCsv(list, cats);
  assert.match(csv, /'=HYPERLINK/);
  assert.ok(csv.indexOf('2024-05-01') < csv.indexOf('2024-05-02'));
  const back = csvToExpenses(csv, { categories: cats });
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.expenses.map((e) => e.note).sort(), ['=HYPERLINK("http://evil")', 'Rent, May']);
  assert.deepEqual(back.expenses.map((e) => e.amount).sort((x, y) => x - y), [4.5, 1200]);
});

test('csvToExpenses handles bank-style headers and reports bad rows by line', () => {
  const text = 'Transaction Date,Description,Amount,Category\n2024-05-01,Coffee,"$4.50",dining\n2024-05-02,Bad,abc,dining\n2024-05-03,Mystery,10,unknown cat';
  const r = csvToExpenses(text, { categories: cats });
  assert.equal(r.expenses.length, 2);
  assert.equal(r.expenses[1].category, 'other');
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /^Line 3:/);
  assert.match(r.warnings[0], /^Line 4:/);
  assert.equal(csvToExpenses('foo,bar\n1,2', { categories: cats }).errors.length, 1);
  assert.equal(csvToExpenses('', { categories: cats }).errors.length, 1);
});
