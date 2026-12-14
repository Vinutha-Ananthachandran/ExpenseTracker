// Calendar helpers built on ISO 'YYYY-MM-DD' strings and UTC epoch-day math,
// so results never depend on the machine's time zone or daylight-saving changes.

const MS_PER_DAY = 86_400_000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_KEY = /^(\d{4})-(\d{2})$/;
const MIN_YEAR = 1900;
const MAX_YEAR = 2999;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const pad2 = (n) => String(n).padStart(2, '0');

export function isLeapYear(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonthOf(year, month) {
  return month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
}

export function isIsoDate(value) {
  if (typeof value !== 'string') return false;
  const m = ISO_DATE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return year >= MIN_YEAR && year <= MAX_YEAR && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonthOf(year, month);
}

export function isMonthKey(value) {
  if (typeof value !== 'string') return false;
  const m = MONTH_KEY.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  return year >= MIN_YEAR && year <= MAX_YEAR && month >= 1 && month <= 12;
}

function assertIso(value) {
  if (!isIsoDate(value)) throw new RangeError(`Invalid ISO date: ${value}`);
}

export function toEpochDay(iso) {
  assertIso(iso);
  const t = new Date(0);
  t.setUTCFullYear(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  return Math.round(t.getTime() / MS_PER_DAY);
}

export function fromEpochDay(epochDay) {
  return new Date(epochDay * MS_PER_DAY).toISOString().slice(0, 10);
}

export function addDays(iso, n) {
  return fromEpochDay(toEpochDay(iso) + n);
}

export function diffDays(from, to) {
  return toEpochDay(to) - toEpochDay(from);
}

export function dayOfWeek(iso) {
  return (((toEpochDay(iso) + 4) % 7) + 7) % 7;
}

export function startOfWeek(iso, weekStartsOn = 1) {
  return addDays(iso, -((dayOfWeek(iso) - weekStartsOn + 7) % 7));
}

export function endOfWeek(iso, weekStartsOn = 1) {
  return addDays(startOfWeek(iso, weekStartsOn), 6);
}

export function monthKey(iso) {
  assertIso(iso);
  return iso.slice(0, 7);
}

export function parseMonthKey(key) {
  if (!isMonthKey(key)) throw new RangeError(`Invalid month key: ${key}`);
  return { year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) };
}

export function monthStart(key) {
  parseMonthKey(key);
  return `${key}-01`;
}

export function daysInMonth(key) {
  const { year, month } = parseMonthKey(key);
  return daysInMonthOf(year, month);
}

export function monthEnd(key) {
  return `${key}-${pad2(daysInMonth(key))}`;
}

export function addMonths(key, n) {
  const { year, month } = parseMonthKey(key);
  const index = year * 12 + (month - 1) + n;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${pad2((index % 12) + 1)}`;
}

export function monthsBetween(fromKey, toKey) {
  const a = parseMonthKey(fromKey);
  const b = parseMonthKey(toKey);
  return b.year * 12 + b.month - (a.year * 12 + a.month);
}

export function monthRange(fromKey, toKey) {
  const out = [];
  for (let k = fromKey; k <= toKey; k = addMonths(k, 1)) out.push(k);
  return out;
}

export function addMonthsToDate(iso, n) {
  const key = addMonths(monthKey(iso), n);
  return `${key}-${pad2(Math.min(Number(iso.slice(8, 10)), daysInMonth(key)))}`;
}

// Describes how much of [start, end] has elapsed as of `today` (a partial period is still in progress).
export function periodWindow(start, end, today) {
  const days = diffDays(start, end) + 1;
  if (today < start) return { start, end, days, elapsed: 0, windowEnd: null, isPartial: false, isFuture: true };
  if (today >= end) return { start, end, days, elapsed: days, windowEnd: end, isPartial: false, isFuture: false };
  return { start, end, days, elapsed: diffDays(start, today) + 1, windowEnd: today, isPartial: true, isFuture: false };
}

export function localTodayIso(now = new Date()) {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

const formatterCache = new Map();

function formatter(locale, options) {
  const cacheKey = `${locale}|${JSON.stringify(options)}`;
  let f = formatterCache.get(cacheKey);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
    } catch {
      f = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' });
    }
    formatterCache.set(cacheKey, f);
  }
  return f;
}

const asUtcDate = (iso) => new Date(toEpochDay(iso) * MS_PER_DAY);

export function formatDate(iso, locale = 'en-US', options = { month: 'short', day: 'numeric' }) {
  return formatter(locale, options).format(asUtcDate(iso));
}

export function formatMonthLabel(key, locale = 'en-US', options = { month: 'long', year: 'numeric' }) {
  return formatter(locale, options).format(asUtcDate(monthStart(key)));
}

// 2023-01-01 was a Sunday, so day offset 0..6 maps to Sunday..Saturday.
export function weekdayName(dow, locale = 'en-US', style = 'short') {
  return formatter(locale, { weekday: style }).format(asUtcDate(addDays('2023-01-01', dow)));
}

export function formatWeekLabel(startIso, locale = 'en-US') {
  const end = addDays(startIso, 6);
  const sameYear = startIso.slice(0, 4) === end.slice(0, 4);
  const first = formatDate(startIso, locale, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  const last = formatDate(end, locale, { month: 'short', day: 'numeric', year: 'numeric' });
  return `${first} – ${last}`;
}
