// Money helpers. Sums run in integer cents to avoid floating-point drift.

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
export const toCents = (amount) => Math.round((Number(amount) + Number.EPSILON) * 100);

export function sumMoney(values) {
  let cents = 0;
  for (const v of values) cents += toCents(v);
  return cents / 100;
}

export function safeDiv(a, b, fallback = 0) {
  return b ? a / b : fallback;
}

// Fractional change vs a previous value; null when there is nothing to compare with.
export function pctChange(current, previous) {
  if (!previous) return null;
  return (current - previous) / previous;
}

export function mean(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

export function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Linear-interpolated quantile of an ascending-sorted array.
export function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

const moneyFormatters = new Map();

export function formatMoney(amount, { currency = 'USD', locale = 'en-US', compact = false, decimals } = {}) {
  const cacheKey = `${locale}|${currency}|${compact}|${decimals}`;
  let f = moneyFormatters.get(cacheKey);
  if (!f) {
    const options = { style: 'currency', currency };
    if (compact) Object.assign(options, { notation: 'compact', maximumFractionDigits: 1 });
    if (decimals !== undefined) Object.assign(options, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    try {
      f = new Intl.NumberFormat(locale, options);
    } catch {
      f = new Intl.NumberFormat('en-US', { ...options, currency: 'USD' });
    }
    moneyFormatters.set(cacheKey, f);
  }
  return f.format(amount);
}

// Whole units for big amounts in prose ("$1,235"), exact cents for small ones ("$4.50").
export function moneyFormatter(settings = {}, { exact = false } = {}) {
  const { currency = 'USD', locale = 'en-US' } = settings;
  return (n) => formatMoney(n, { currency, locale, ...(exact || Math.abs(n) < 100 ? {} : { decimals: 0 }) });
}

export function formatPercent(ratio, digits = 0) {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function formatSignedPercent(ratio, digits = 0) {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—';
  const text = `${Math.abs(ratio * 100).toFixed(digits)}%`;
  if (Number(text.slice(0, -1)) === 0) return text;
  return `${ratio > 0 ? '+' : '−'}${text}`;
}

// Parses user-typed amounts such as "12", "$1,234.50", "12,5" or "1.234,56".
export function parseAmount(input) {
  if (typeof input === 'number') return Number.isFinite(input) ? input : NaN;
  if (typeof input !== 'string') return NaN;
  let s = input.trim().replace(/[^\d.,-]/g, '');
  const negative = s.startsWith('-');
  s = s.replace(/-/g, '');
  if (!/\d/.test(s)) return NaN;

  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  const count = (ch) => s.split(ch).length - 1;
  let decimal = null;
  if (lastDot !== -1 && lastComma !== -1) {
    decimal = lastDot > lastComma ? '.' : ',';
  } else if (lastComma !== -1) {
    const digitsAfter = s.length - lastComma - 1;
    if (count(',') === 1 && digitsAfter > 0 && digitsAfter <= 2) decimal = ',';
  } else if (lastDot !== -1 && count('.') === 1) {
    decimal = '.';
  }

  let normalized;
  if (decimal) {
    const idx = s.lastIndexOf(decimal);
    normalized = `${s.slice(0, idx).replace(/[.,]/g, '')}.${s.slice(idx + 1).replace(/[.,]/g, '')}`;
  } else {
    normalized = s.replace(/[.,]/g, '');
  }
  const value = Number.parseFloat(normalized);
  return Number.isFinite(value) ? (negative ? -value : value) : NaN;
}
