/**
 * Local calendar dates, month keys, labels, and timestamp-derived local views
 * (domain spec §4). All calendar arithmetic uses UTC-noon internally so
 * daylight-saving transitions never affect day differences.
 */

export type LocalDate = string & { readonly __brand: 'LocalDate' };
export type MonthKey = number & { readonly __brand: 'MonthKey' };

export const MIN_MONTH_KEY = 200001;
export const MAX_MONTH_KEY = 999912;
export const EARLIEST_LOCAL_DATE_TEXT = '2000-01-01';
export const MIN_LOCAL_DATE = EARLIEST_LOCAL_DATE_TEXT as LocalDate;
export const BACKUP_STALE_DAYS = 7;

export const MONTH_NAMES_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const MONTH_NAMES_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export interface LocalDateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

/** True when text is a real Gregorian date in `YYYY-MM-DD` format. */
export function isValidLocalDate(text: string): text is LocalDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || year > 9999) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > daysInMonth(year, month)) return false;
  return true;
}

export function toLocalDate(text: string): LocalDate | null {
  return isValidLocalDate(text) ? text : null;
}

/** Parse a validated LocalDate into numeric parts. */
export function parseLocalDate(date: LocalDate): LocalDateParts {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  return { year, month, day };
}

function formatDateParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function utcNoonTimestamp(date: LocalDate): number {
  const { year, month, day } = parseLocalDate(date);
  const value = new Date(0);
  value.setUTCFullYear(year, month - 1, day);
  value.setUTCHours(12, 0, 0, 0);
  return value.getTime();
}

export function compareLocalDates(a: LocalDate, b: LocalDate): -1 | 0 | 1 {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Add (or subtract) whole days using UTC-noon calendar arithmetic. */
export function addDays(date: LocalDate, n: number): LocalDate {
  if (!Number.isSafeInteger(n)) {
    throw new RangeError('addDays expects an integer number of days');
  }
  const { year, month, day } = parseLocalDate(date);
  const shifted = new Date(0);
  shifted.setUTCFullYear(year, month - 1, day + n);
  shifted.setUTCHours(12, 0, 0, 0);
  const text = formatDateParts(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  );
  const result = toLocalDate(text);
  if (result === null) {
    throw new RangeError('addDays result is outside the supported date range');
  }
  return result;
}

/** Number of calendar days from `a` to `b` (positive when b is later). */
export function daysBetween(a: LocalDate, b: LocalDate): number {
  return Math.round((utcNoonTimestamp(b) - utcNoonTimestamp(a)) / 86_400_000);
}

export function isValidMonthKey(value: number): value is MonthKey {
  if (!Number.isSafeInteger(value)) return false;
  if (value < MIN_MONTH_KEY || value > MAX_MONTH_KEY) return false;
  const month = value % 100;
  return month >= 1 && month <= 12;
}

export function parseMonthKey(value: number): MonthKey | null {
  return isValidMonthKey(value) ? value : null;
}

export function monthKeyFromDateMonth(year: number, month: number): MonthKey | null {
  if (!Number.isSafeInteger(year) || !Number.isSafeInteger(month)) return null;
  if (year < 2000 || year > 9999) return null;
  if (month < 1 || month > 12) return null;
  return parseMonthKey(year * 100 + month);
}

export function monthKeyFromDate(date: LocalDate): MonthKey {
  const { year, month } = parseLocalDate(date);
  const key = monthKeyFromDateMonth(year, month);
  if (key === null) {
    throw new RangeError('Local date is outside the supported month-key range');
  }
  return key;
}

export function monthStartDate(key: MonthKey): LocalDate {
  const year = Math.floor(key / 100);
  const month = key % 100;
  const text = formatDateParts(year, month, 1);
  const date = toLocalDate(text);
  if (date === null) throw new RangeError('Invalid month key');
  return date;
}

export function monthEndDate(key: MonthKey): LocalDate {
  const year = Math.floor(key / 100);
  const month = key % 100;
  const text = formatDateParts(year, month, daysInMonth(year, month));
  const date = toLocalDate(text);
  if (date === null) throw new RangeError('Invalid month key');
  return date;
}

export function addMonths(key: MonthKey, delta: number): MonthKey {
  if (!Number.isSafeInteger(delta)) {
    throw new RangeError('addMonths expects an integer delta');
  }
  const year = Math.floor(key / 100);
  const month = key % 100;
  const total = year * 12 + (month - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = total - nextYear * 12 + 1;
  const next = monthKeyFromDateMonth(nextYear, nextMonth);
  if (next === null) {
    throw new RangeError('addMonths result is outside the supported month-key range');
  }
  return next;
}

export function monthLabelLong(key: MonthKey): string {
  const year = Math.floor(key / 100);
  const month = key % 100;
  const name = MONTH_NAMES_LONG[month - 1] as string;
  return `${name} ${String(year)}`;
}

export function monthLabelShort(key: MonthKey): string {
  const year = Math.floor(key / 100);
  const month = key % 100;
  const name = MONTH_NAMES_SHORT[month - 1] as string;
  return `${name} ${String(year)}`;
}

/** Format a local date as `d MMM yyyy`, for example `17 Dec 2026`. */
export function formatLocalDateLabel(date: LocalDate): string {
  const { year, month, day } = parseLocalDate(date);
  const monthName = MONTH_NAMES_SHORT[month - 1] as string;
  return `${String(day)} ${monthName} ${String(year)}`;
}

/** Today, Yesterday, or `d MMM yyyy`. */
export function dateLabel(date: LocalDate, today: LocalDate): string {
  if (date === today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  return formatLocalDateLabel(date);
}

function partValue(
  parts: readonly Intl.DateTimeFormatPart[],
  type: Intl.DateTimeFormatPartTypes,
): string {
  const part = parts.find((candidate) => candidate.type === type);
  if (part === undefined) {
    throw new RangeError(`Intl.DateTimeFormat did not return a ${type} part`);
  }
  return part.value;
}

/** Local calendar date of an instant in an IANA time zone. */
export function localDateOf(instant: Date, timeZone: string): LocalDate {
  if (Number.isNaN(instant.getTime())) {
    throw new RangeError('localDateOf expects a valid Date');
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const year = partValue(parts, 'year').padStart(4, '0');
  const month = partValue(parts, 'month');
  const day = partValue(parts, 'day');
  const result = toLocalDate(`${year}-${month}-${day}`);
  if (result === null) throw new RangeError('Intl returned an invalid local date');
  return result;
}

/** 12-hour local clock time, for example `9:42 PM` or `12:00 AM`. */
export function localTimeLabel(instant: Date, timeZone: string): string {
  if (Number.isNaN(instant.getTime())) {
    throw new RangeError('localTimeLabel expects a valid Date');
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(instant);
  const hourText = partValue(parts, 'hour');
  const minute = partValue(parts, 'minute').padStart(2, '0');
  const dayPeriod = partValue(parts, 'dayPeriod').toUpperCase().replace(/\./g, '');
  const hour = Number(hourText);
  return `${String(hour)}:${minute} ${dayPeriod}`;
}

/** Local date and time label, for example `17 Dec 2026, 9:42 PM`. */
export function localDateTimeLabel(instant: Date, timeZone: string): string {
  const date = localDateOf(instant, timeZone);
  return `${formatLocalDateLabel(date)}, ${localTimeLabel(instant, timeZone)}`;
}

/**
 * Local date/time label with the zone abbreviation when Intl provides one,
 * for example `17 Dec 2026, 9:42 PM GMT+5:45`. Falls back to the plain label.
 */
export function localDateTimeLabelWithZone(instant: Date, timeZone: string): string {
  const base = localDateTimeLabel(instant, timeZone);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'short',
    }).formatToParts(instant);
    const zonePart = parts.find((part) => part.type === 'timeZoneName')?.value;
    if (typeof zonePart === 'string') {
      const cleaned = zonePart.replace(/[\u0000-\u001F\u007F-\u009F]/gu, '').trim();
      if (cleaned.length > 0 && cleaned.length <= 24) return `${base} ${cleaned}`;
    }
  } catch (_error) {
    return base;
  }
  return base;
}

/**
 * 12-hour clock label for a local hour/minute pair, for example `9:00 PM` or
 * `12:00 AM`. Used for reminder times that are stored as hour/minute integers.
 */
export function clockTimeLabel(hour: number, minute: number): string {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new RangeError('clockTimeLabel expects an hour from 0 to 23');
  }
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new RangeError('clockTimeLabel expects a minute from 0 to 59');
  }
  const dayPeriod = hour < 12 ? 'AM' : 'PM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${String(hour12)}:${String(minute).padStart(2, '0')} ${dayPeriod}`;
}

/**
 * Local calendar days between a UTC timestamp and `now`, clamped to at least
 * zero for future timestamps caused by clock skew.
 */
export function ageInLocalDays(fromUtcTimestamp: string, now: Date, timeZone: string): number {
  const fromInstant = new Date(fromUtcTimestamp);
  if (Number.isNaN(fromInstant.getTime())) {
    throw new RangeError('ageInLocalDays expects a valid UTC timestamp');
  }
  const fromDate = localDateOf(fromInstant, timeZone);
  const nowDate = localDateOf(now, timeZone);
  const days = daysBetween(fromDate, nowDate);
  return days < 0 ? 0 : days;
}

/** Age label used inside Settings copy: today, yesterday, or n days ago. */
export function ageLabel(days: number): string {
  if (!Number.isSafeInteger(days)) {
    throw new RangeError('ageLabel expects an integer number of days');
  }
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${String(days)} days ago`;
}

/** A backup is stale when never backed up or seven or more local days ago. */
export function isBackupStale(ageDays: number | null): boolean {
  return ageDays === null || ageDays >= BACKUP_STALE_DAYS;
}

/**
 * Complete tracked months (newest first): months whose last day is before
 * today and whose first day is on or after startDate.
 */
export function completeTrackedMonths(
  todayDate: LocalDate,
  startDate: LocalDate,
  maxCount?: number,
): MonthKey[] {
  if (maxCount !== undefined && maxCount <= 0) return [];
  const todayKey = monthKeyFromDate(todayDate);
  if (todayKey === MIN_MONTH_KEY) return [];
  const result: MonthKey[] = [];
  let cursor = addMonths(todayKey, -1);
  for (;;) {
    if (compareLocalDates(monthStartDate(cursor), startDate) < 0) break;
    result.push(cursor);
    if (maxCount !== undefined && result.length >= maxCount) break;
    if (cursor === MIN_MONTH_KEY) break;
    cursor = addMonths(cursor, -1);
  }
  return result;
}
