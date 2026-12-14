import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../site/js/store.js';

function fakeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem(key, value) { values.set(key, String(value)); },
    values,
  };
}

test('store validates mutations and publishes snapshots without leaking state', () => {
  const storage = fakeStorage();
  const store = createStore({ storage, key: 'test' });
  let updates = 0;
  const unsubscribe = store.subscribe(() => { updates += 1; });
  const expense = store.add({ date: '2026-12-01', amount: '12.50', category: 'Dining out', note: ' lunch ' });
  assert.equal(expense.amount, 12.5);
  assert.equal(expense.category, 'dining');
  assert.equal(expense.note, 'lunch');
  const external = store.current();
  external.expenses.length = 0;
  assert.equal(store.current().expenses.length, 1);
  store.update(expense.id, { amount: 20 });
  assert.equal(store.current().expenses[0].amount, 20);
  assert.equal(store.remove(expense.id).id, expense.id);
  assert.equal(store.current().expenses.length, 0);
  assert.equal(updates, 3);
  unsubscribe();
  assert.ok(storage.getItem('test'));
});

test('store preserves unreadable data and exposes a warning', () => {
  const storage = fakeStorage({ test: '{broken json' });
  const store = createStore({ storage, key: 'test' });
  assert.equal(store.current().expenses.length, 0);
  assert.match(store.current().warning, /could not be read/);
  assert.equal(storage.getItem('test:corrupt-backup'), '{broken json');
});

test('failed persistence leaves the live state unchanged', () => {
  const storage = fakeStorage();
  const store = createStore({ storage, key: 'test' });
  storage.setItem = () => { throw new Error('quota exceeded'); };
  assert.throws(() => store.add({ date: '2026-12-01', amount: 10, category: 'groceries' }), /Could not save your expenses/);
  assert.equal(store.current().expenses.length, 0);
});

test('imports merge without colliding ids and replace all validates rows', () => {
  const store = createStore({ storage: fakeStorage(), key: 'test' });
  const existing = store.add({ id: 'same-id', date: '2026-12-01', amount: 10, category: 'groceries' });
  const merged = store.mergeImport({
    settings: store.current().settings,
    expenses: [{ id: existing.id, date: '2026-12-02', amount: 20, category: 'dining' }],
  });
  assert.equal(merged.added, 1);
  assert.equal(store.current().expenses.length, 2);
  assert.notEqual(store.current().expenses[0].id, store.current().expenses[1].id);
  assert.throws(() => store.replaceAll({ expenses: [{ date: 'nope', amount: -1 }] }), /Row 1/);
});
