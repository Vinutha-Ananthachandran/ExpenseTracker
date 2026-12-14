import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBackup, parseBackup } from '../../site/js/core/validation.js';
import { CliError } from './errors.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SAMPLE_FILE = join(ROOT, 'data', 'expenses.json');
export const LOCAL_FILE = join(ROOT, 'data', 'expenses.local.json');
export const REPORTS_DIR = join(ROOT, 'reports');

const fromCwd = (path) => resolve(process.cwd(), path);

/** Paths inside the repo are shown relative to it, with forward slashes. */
export function displayPath(path) {
  const rel = relative(ROOT, path);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split(sep).join('/') : path;
}

/** Read from --file, then $EXPENSES_FILE, then the git-ignored local file, then the committed sample. */
export function resolveReadFile(file, env = process.env) {
  if (file) return fromCwd(file);
  if (env.EXPENSES_FILE) return fromCwd(env.EXPENSES_FILE);
  return existsSync(LOCAL_FILE) ? LOCAL_FILE : SAMPLE_FILE;
}

/** Write to --file, then $EXPENSES_FILE, then the git-ignored local file (never the committed sample). */
export function resolveWriteFile(file, env = process.env) {
  if (file) return fromCwd(file);
  if (env.EXPENSES_FILE) return fromCwd(env.EXPENSES_FILE);
  return LOCAL_FILE;
}

export const resolveOut = (out, fallback) => (out ? fromCwd(out) : fallback);

/** Reads and validates a data file. Rows that fail validation are dropped and listed in `errors`. */
export function loadData(path) {
  if (!existsSync(path)) {
    throw new CliError(`No data file found at ${displayPath(path)}. Run \`npm run seed\` for sample data, or pass --file.`);
  }
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new CliError(`Cannot read ${displayPath(path)}: ${error.message}`);
  }
  const parsed = parseBackup(text.replace(/^\uFEFF/, ''));
  if (!parsed.ok) throw new CliError(`${displayPath(path)} is not a valid expense file: ${parsed.errors[0]}`);
  return {
    path,
    settings: parsed.settings,
    hasSettings: parsed.hasSettings,
    expenses: parsed.expenses,
    errors: parsed.errors,
    warnings: parsed.warnings,
  };
}

/** Writes a backup file through a temporary file so an interrupted write never leaves a partial one. */
export function saveBackup(path, { settings, expenses }, now) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify(buildBackup({ settings, expenses }, now), null, 2)}\n`);
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Writes text only when it differs from what is on disk; returns whether the file changed. */
export function writeIfChanged(path, text) {
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return false;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return true;
}
