import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBackup } from '../site/js/core/validation.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CLI = join(ROOT, 'scripts', 'expense-cli.mjs');
const TODAY = '2026-12-14';

function run(args, cwd = ROOT) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
}

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pennypal-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function seedTo(dir, name = 'expenses.json') {
  const file = join(dir, name);
  const result = run(['seed', '--today', TODAY, '--file', file, '--force']);
  assert.equal(result.status, 0, result.stderr);
  return file;
}

test('the committed data file is a valid backup', () => {
  const file = join(ROOT, 'data', 'expenses.json');
  const parsed = parseBackup(readFileSync(file, 'utf8'));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.errors, []);
  assert.ok(parsed.expenses.length > 0);
});

test('seed output is deterministic for the same inputs', (t) => {
  const dir = tempDir(t);
  const a = seedTo(dir, 'a.json');
  const b = seedTo(dir, 'b.json');
  assert.equal(readFileSync(a, 'utf8'), readFileSync(b, 'utf8'));
});

test('JSON output has the documented envelope and rounds derived values', (t) => {
  const dir = tempDir(t);
  const file = seedTo(dir);
  const result = run(['summary', '--file', file, '--today', TODAY, '--format', 'json']);
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout);
  assert.equal(output.ok, true);
  assert.equal(output.command, 'summary');
  assert.equal(output.today, TODAY);
  assert.equal(output.file, file);
  assert.ok(Array.isArray(output.notes));
  assert.equal(typeof output.result.month.total, 'number');
  assert.ok(Math.abs(output.result.month.income.savingsRate * 10000 - Math.round(output.result.month.income.savingsRate * 10000)) < 1e-8);
});

test('usage errors exit 2 and unrelated command options are rejected', () => {
  const bad = run(['search', '--month', '2026-12']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /not valid for search/);
  const extra = run(['summary', 'unexpected']);
  assert.equal(extra.status, 2);
  assert.match(extra.stderr, /Unexpected argument/);
  const negative = run(['add', '--amount', '-5', '--category', 'dining']);
  assert.equal(negative.status, 2);
  assert.match(negative.stderr, /Use --amount=VALUE/);
});

test('add writes only to the requested file and preserves settings', (t) => {
  const dir = tempDir(t);
  const file = seedTo(dir);
  const before = parseBackup(readFileSync(file, 'utf8'));
  const result = run(['add', '--file', file, '--today', TODAY, '--date', TODAY, '--amount', '12.50', '--category', 'Dining out', '--note', 'Lunch']);
  assert.equal(result.status, 0, result.stderr);
  const after = parseBackup(readFileSync(file, 'utf8'));
  assert.equal(after.expenses.length, before.expenses.length + 1);
  assert.equal(after.settings.monthlyBudget, before.settings.monthlyBudget);
  assert.deepEqual(after.expenses.at(-1), {
    id: after.expenses.at(-1).id, date: TODAY, amount: 12.5, category: 'dining', note: 'Lunch',
  });
  assert.match(result.stdout, /Added \$12\.50/);
});

test('reports generate an index and prune only stale generated report names', (t) => {
  const dir = tempDir(t);
  const data = seedTo(dir);
  const out = join(dir, 'reports');
  mkdirSync(join(out, 'weekly'), { recursive: true });
  writeFileSync(join(out, 'weekly', '1900-01-01.md'), 'stale');
  writeFileSync(join(out, 'weekly', 'keep.txt'), 'not a generated report');
  const args = ['reports', '--file', data, '--today', TODAY, '--out', out];
  const first = run(args);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /stale files removed/);
  assert.equal(readFileSync(join(out, 'weekly', 'keep.txt'), 'utf8'), 'not a generated report');
  assert.match(readFileSync(join(out, 'README.md'), 'utf8'), /## Monthly/);
  const second = run(args);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /0 written/);
});

test('markdown output is restricted to weekly and monthly reports', (t) => {
  const dir = tempDir(t);
  const file = seedTo(dir);
  const monthly = run(['monthly', '--file', file, '--today', TODAY, '--format', 'markdown']);
  assert.equal(monthly.status, 0, monthly.stderr);
  assert.match(monthly.stdout, /^# 📅 Monthly report:/);
  const summary = run(['summary', '--file', file, '--today', TODAY, '--format', 'markdown']);
  assert.equal(summary.status, 2);
  assert.match(summary.stderr, /available only for weekly and monthly/);
});

test('invalid rows are reported by validate with exit code 1', (t) => {
  const dir = tempDir(t);
  const file = join(dir, 'invalid.json');
  writeFileSync(file, JSON.stringify({ expenses: [{ date: 'nope', amount: -1 }] }));
  const result = run(['validate', '--file', file, '--today', TODAY]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /invalid rows/);
});
