import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, addMonths, addMonthsToDate, dayOfWeek, daysInMonth, diffDays, endOfWeek, formatMonthLabel,
  formatWeekLabel, isIsoDate, monthEnd, monthRange, startOfWeek, weekdayName,
} from '../site/js/core/dates.js';

test('isIsoDate accepts real calendar dates only', () => {
  assert.equal(isIsoDate('2024-02-29'), true);
  assert.equal(isIsoDate('2023-02-29'), false);
  assert.equal(isIsoDate('2024-13-01'), false);
  assert.equal(isIsoDate('2024-1-1'), false);
  assert.equal(isIsoDate('not a date'), false);
  assert.equal(isIsoDate(20240101), false);
});

test('addDays and diffDays cross month, year and leap boundaries', () => {
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(addDays('2023-02-28', 1), '2023-03-01');
  assert.equal(addDays('2023-12-31', 1), '2024-01-01');
  assert.equal(addDays('2024-01-01', -1), '2023-12-31');
  assert.equal(diffDays('2024-01-01', '2024-03-01'), 60);
  assert.equal(diffDays('2024-03-01', '2024-01-01'), -60);
});

test('dayOfWeek and week boundaries honour weekStartsOn', () => {
  assert.equal(dayOfWeek('1970-01-01'), 4);
  assert.equal(dayOfWeek('2024-05-12'), 0);
  assert.equal(startOfWeek('2024-05-12', 1), '2024-05-06');
  assert.equal(startOfWeek('2024-05-12', 0), '2024-05-12');
  assert.equal(startOfWeek('2024-05-11', 6), '2024-05-11');
  assert.equal(endOfWeek('2024-05-08', 1), '2024-05-12');
});

test('month helpers handle lengths, rollover and clamping', () => {
  assert.equal(daysInMonth('2024-02'), 29);
  assert.equal(daysInMonth('2023-02'), 28);
  assert.equal(monthEnd('2024-04'), '2024-04-30');
  assert.equal(addMonths('2024-11', 3), '2025-02');
  assert.equal(addMonths('2024-01', -1), '2023-12');
  assert.deepEqual(monthRange('2023-11', '2024-02'), ['2023-11', '2023-12', '2024-01', '2024-02']);
  assert.equal(addMonthsToDate('2024-01-31', 1), '2024-02-29');
});

test('formatting is locale-aware and time-zone independent', () => {
  assert.equal(formatMonthLabel('2024-05', 'en-US'), 'May 2024');
  assert.equal(weekdayName(1, 'en-US', 'long'), 'Monday');
  assert.equal(formatWeekLabel('2024-05-06', 'en-US'), 'May 6 – May 12, 2024');
  assert.equal(formatWeekLabel('2023-12-27', 'en-US'), 'Dec 27, 2023 – Jan 2, 2024');
  assert.equal(formatMonthLabel('2024-05', 'not-a-locale-xx-invalid'), 'May 2024');
});
