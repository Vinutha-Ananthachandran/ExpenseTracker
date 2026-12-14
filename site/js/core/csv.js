import { getCategory } from './categories.js';
import { validateExpenses } from './validation.js';

const FORMULA_START = /^[=+\-@\t\r]/;

export function parseCsv(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  const endRow = () => {
    row.push(cell);
    cell = '';
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      endRow();
    } else {
      cell += ch;
    }
    i += 1;
  }
  if (cell !== '' || row.length) endRow();
  return rows;
}

function guard(value) {
  const text = String(value ?? '');
  return FORMULA_START.test(text) ? `'${text}` : text;
}

function escapeCell(text) {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows) {
  return rows.map((r) => r.map((c) => escapeCell(String(c ?? ''))).join(',')).join('\r\n');
}

export const CSV_HEADER = ['date', 'amount', 'category', 'note', 'id'];

export function expensesToCsv(expenses, categories) {
  const sorted = [...expenses].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const rows = sorted.map((e) => [e.date, e.amount.toFixed(2), getCategory(categories, e.category).id, guard(e.note), e.id]);
  return `${toCsv([CSV_HEADER, ...rows])}\r\n`;
}

const HEADER_ALIASES = {
  date: ['date', 'day', 'transaction date', 'posted', 'when'],
  amount: ['amount', 'cost', 'price', 'total', 'value', 'spent'],
  category: ['category', 'cat', 'type'],
  note: ['note', 'notes', 'description', 'memo', 'merchant', 'payee', 'details', 'name'],
  id: ['id'],
};

function mapHeaders(header) {
  const index = {};
  header.forEach((raw, i) => {
    const name = raw.trim().toLowerCase();
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (index[field] === undefined && aliases.includes(name)) index[field] = i;
    }
  });
  return index;
}

function unguard(value) {
  return value.length > 1 && value[0] === "'" && FORMULA_START.test(value[1]) ? value.slice(1) : value;
}

/** Converts CSV text to validated expenses. Needs at least `date` and `amount` columns. */
export function csvToExpenses(text, { categories } = {}) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { expenses: [], errors: ['The CSV needs a header row and at least one data row.'], warnings: [] };
  const index = mapHeaders(rows[0]);
  if (index.date === undefined || index.amount === undefined) {
    return { expenses: [], errors: ['The CSV needs "date" and "amount" columns.'], warnings: [] };
  }
  const pick = (row, field) => (index[field] === undefined ? '' : unguard((row[index[field]] ?? '').trim()));
  const records = rows.slice(1).map((row) => ({
    id: pick(row, 'id'),
    date: pick(row, 'date'),
    amount: pick(row, 'amount'),
    category: pick(row, 'category'),
    note: pick(row, 'note'),
  }));
  const result = validateExpenses(records, { categories });
  // Row numbers in messages should match the file (header is line 1).
  const shift = (msg) => msg.replace(/^Row (\d+)/, (_, n) => `Line ${Number(n) + 1}`);
  return { expenses: result.expenses, errors: result.errors.map(shift), warnings: result.warnings.map(shift) };
}
