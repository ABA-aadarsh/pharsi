import {
  BACKUP_STALE_DAYS,
  MAX_MONTH_KEY,
  MIN_MONTH_KEY,
  addDays,
  addMonths,
  ageInLocalDays,
  ageLabel,
  completeTrackedMonths,
  compareLocalDates,
  dateLabel,
  daysBetween,
  daysInMonth,
  formatLocalDateLabel,
  isBackupStale,
  isValidLocalDate,
  isValidMonthKey,
  localDateOf,
  localDateTimeLabel,
  localDateTimeLabelWithZone,
  localTimeLabel,
  monthEndDate,
  monthKeyFromDate,
  monthKeyFromDateMonth,
  monthLabelLong,
  monthLabelShort,
  monthStartDate,
  parseLocalDate,
  parseMonthKey,
  toLocalDate,
} from '@/domain/dates';
import { ld, mk } from './test-builders';

describe('Local date validation', () => {
  it('accepts real Gregorian dates including leap days', () => {
    for (const date of ['2000-02-29', '2024-02-29', '2026-12-17', '9999-12-31', '2000-01-01']) {
      expect(isValidLocalDate(date)).toBe(true);
      expect(toLocalDate(date)).toBe(date);
    }
    expect(parseLocalDate(ld('2026-12-17'))).toEqual({ year: 2026, month: 12, day: 17 });
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2025, 2)).toBe(28);
    expect(daysInMonth(2000, 2)).toBe(29);
    expect(daysInMonth(1900, 2)).toBe(28);
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 1)).toBe(31);
  });

  it('rejects malformed and impossible dates', () => {
    for (const date of [
      '2026-02-30',
      '2025-02-29',
      '1900-02-29',
      '2026-13-01',
      '2026-00-10',
      '2026-01-00',
      '2026-04-31',
      '2026-1-1',
      '2026-12-17T00:00:00.000Z',
      '0000-01-01',
      '10000-01-01',
      'abcd-ef-gh',
    ]) {
      expect(isValidLocalDate(date)).toBe(false);
      expect(toLocalDate(date)).toBeNull();
    }
  });
});

describe('Date arithmetic and comparisons', () => {
  it('compares local dates lexicographically', () => {
    expect(compareLocalDates(ld('2026-12-17'), ld('2026-12-18'))).toBe(-1);
    expect(compareLocalDates(ld('2026-12-17'), ld('2026-12-17'))).toBe(0);
    expect(compareLocalDates(ld('2026-12-18'), ld('2026-12-17'))).toBe(1);
    expect(compareLocalDates(ld('2027-01-01'), ld('2026-12-31'))).toBe(1);
  });

  it('adds days across month, year, leap-year, and DST boundaries', () => {
    expect(addDays(ld('2026-01-31'), 1)).toBe(ld('2026-02-01'));
    expect(addDays(ld('2026-12-31'), 1)).toBe(ld('2027-01-01'));
    expect(addDays(ld('2026-01-01'), -1)).toBe(ld('2025-12-31'));
    expect(addDays(ld('2024-02-28'), 1)).toBe(ld('2024-02-29'));
    expect(addDays(ld('2024-02-28'), 2)).toBe(ld('2024-03-01'));
    expect(addDays(ld('2025-02-28'), 1)).toBe(ld('2025-03-01'));
    expect(addDays(ld('2026-03-07'), 3)).toBe(ld('2026-03-10'));
    expect(addDays(ld('2026-10-31'), 2)).toBe(ld('2026-11-02'));
    expect(addDays(ld('2026-12-17'), 0)).toBe(ld('2026-12-17'));
  });

  it('rejects non-integer n and out-of-range results', () => {
    expect(() => addDays(ld('2026-12-17'), 1.5)).toThrow(RangeError);
    expect(() => addDays(ld('9999-12-31'), 1)).toThrow(RangeError);
  });

  it('counts days between dates across months, years, and leap days', () => {
    expect(daysBetween(ld('2026-12-17'), ld('2026-12-17'))).toBe(0);
    expect(daysBetween(ld('2026-12-17'), ld('2026-12-18'))).toBe(1);
    expect(daysBetween(ld('2026-12-18'), ld('2026-12-17'))).toBe(-1);
    expect(daysBetween(ld('2024-02-28'), ld('2024-03-01'))).toBe(2);
    expect(daysBetween(ld('2025-02-28'), ld('2025-03-01'))).toBe(1);
    expect(daysBetween(ld('2026-12-31'), ld('2027-01-01'))).toBe(1);
    expect(daysBetween(ld('2026-01-01'), ld('2026-12-31'))).toBe(364);
  });
});

describe('Month keys and boundaries', () => {
  it('validates month keys in the 200001..999912 range', () => {
    expect(isValidMonthKey(MIN_MONTH_KEY)).toBe(true);
    expect(isValidMonthKey(MAX_MONTH_KEY)).toBe(true);
    expect(isValidMonthKey(202612)).toBe(true);
    for (const value of [
      200000,
      200013,
      200100,
      199912,
      999913,
      1000000,
      2026.5,
      NaN,
      Number.MAX_SAFE_INTEGER + 1,
    ]) {
      expect(isValidMonthKey(value)).toBe(false);
      expect(parseMonthKey(value)).toBeNull();
    }
    expect(parseMonthKey(202612)).toBe(202612);
  });

  it('derives month keys from dates and parts', () => {
    expect(monthKeyFromDate(ld('2026-12-17'))).toBe(mk(202612));
    expect(monthKeyFromDate(ld('2026-01-01'))).toBe(mk(202601));
    expect(monthKeyFromDateMonth(2026, 12)).toBe(mk(202612));
    expect(monthKeyFromDateMonth(2026, 0)).toBeNull();
    expect(monthKeyFromDateMonth(2026, 13)).toBeNull();
    expect(monthKeyFromDateMonth(1999, 12)).toBeNull();
    expect(monthKeyFromDateMonth(10000, 1)).toBeNull();
    expect(monthKeyFromDateMonth(2026.5, 1)).toBeNull();
    expect(() => monthKeyFromDate(ld('1999-12-31'))).toThrow(RangeError);
  });

  it('computes month start and end dates for leap and regular months', () => {
    expect(monthStartDate(mk(202402))).toBe(ld('2024-02-01'));
    expect(monthEndDate(mk(202402))).toBe(ld('2024-02-29'));
    expect(monthEndDate(mk(202602))).toBe(ld('2026-02-28'));
    expect(monthEndDate(mk(202604))).toBe(ld('2026-04-30'));
    expect(monthEndDate(mk(202612))).toBe(ld('2026-12-31'));
    expect(monthStartDate(mk(200001))).toBe(ld('2000-01-01'));
    expect(monthEndDate(mk(999912))).toBe(ld('9999-12-31'));
  });

  it('adds months across years and rejects overflow or non-integers', () => {
    expect(addMonths(mk(202612), 1)).toBe(mk(202701));
    expect(addMonths(mk(202601), -1)).toBe(mk(202512));
    expect(addMonths(mk(202606), 12)).toBe(mk(202706));
    expect(addMonths(mk(202701), -13)).toBe(mk(202512));
    expect(addMonths(mk(202606), 0)).toBe(mk(202606));
    expect(() => addMonths(mk(202612), 1.5)).toThrow(RangeError);
    expect(() => addMonths(mk(999912), 1)).toThrow(RangeError);
    expect(() => addMonths(mk(200001), -1)).toThrow(RangeError);
  });

  it('formats month and date labels', () => {
    expect(monthLabelLong(mk(202612))).toBe('December 2026');
    expect(monthLabelLong(mk(202601))).toBe('January 2026');
    expect(monthLabelLong(mk(202607))).toBe('July 2026');
    expect(monthLabelShort(mk(202511))).toBe('Nov 2025');
    expect(monthLabelShort(mk(202612))).toBe('Dec 2026');
    expect(formatLocalDateLabel(ld('2026-12-17'))).toBe('17 Dec 2026');
    expect(formatLocalDateLabel(ld('2026-01-05'))).toBe('5 Jan 2026');
  });

  it('labels Today, Yesterday, and other dates', () => {
    const today = ld('2026-12-17');
    expect(dateLabel(ld('2026-12-17'), today)).toBe('Today');
    expect(dateLabel(ld('2026-12-16'), today)).toBe('Yesterday');
    expect(dateLabel(ld('2026-12-15'), today)).toBe('15 Dec 2026');
    expect(dateLabel(ld('2026-12-18'), today)).toBe('18 Dec 2026');
    expect(dateLabel(ld('2026-12-31'), ld('2027-01-01'))).toBe('Yesterday');
    expect(dateLabel(ld('2025-12-31'), ld('2026-01-01'))).toBe('Yesterday');
  });
});

describe('Local date and time zone calculations', () => {
  it('resolves localDateOf around midnight with positive and negative offsets', () => {
    const eveningUtc = new Date('2026-12-17T18:30:00.000Z');
    expect(localDateOf(eveningUtc, 'Asia/Kathmandu')).toBe(ld('2026-12-18'));
    expect(localDateOf(eveningUtc, 'Pacific/Honolulu')).toBe(ld('2026-12-17'));
    expect(localDateOf(eveningUtc, 'UTC')).toBe(ld('2026-12-17'));

    const beforeUtcMidnight = new Date('2026-12-18T09:59:00.000Z');
    expect(localDateOf(beforeUtcMidnight, 'Pacific/Honolulu')).toBe(ld('2026-12-17'));
    expect(localDateOf(beforeUtcMidnight, 'UTC')).toBe(ld('2026-12-18'));
    expect(localDateOf(beforeUtcMidnight, 'Asia/Kathmandu')).toBe(ld('2026-12-18'));

    const afterHonoluluMidnight = new Date('2026-12-18T10:00:00.000Z');
    expect(localDateOf(afterHonoluluMidnight, 'Pacific/Honolulu')).toBe(ld('2026-12-18'));

    const kathmanduMidnight = new Date('2026-12-17T18:15:00.000Z');
    expect(localDateOf(kathmanduMidnight, 'Asia/Kathmandu')).toBe(ld('2026-12-18'));
  });

  it('formats 12-hour local times and date-time labels', () => {
    expect(localTimeLabel(new Date('2026-12-17T00:05:00.000Z'), 'UTC')).toBe('12:05 AM');
    expect(localTimeLabel(new Date('2026-12-17T12:00:00.000Z'), 'UTC')).toBe('12:00 PM');
    expect(localTimeLabel(new Date('2026-12-17T21:07:00.000Z'), 'UTC')).toBe('9:07 PM');
    expect(localTimeLabel(new Date('2026-12-17T16:12:00.000Z'), 'Asia/Kathmandu')).toBe('9:57 PM');
    expect(localTimeLabel(new Date('2026-12-17T16:12:00.000Z'), 'Pacific/Honolulu')).toBe(
      '6:12 AM',
    );
    expect(localDateTimeLabel(new Date('2026-12-17T21:07:00.000Z'), 'UTC')).toBe(
      '17 Dec 2026, 9:07 PM',
    );
    expect(localDateTimeLabel(new Date('2026-12-17T18:30:00.000Z'), 'Asia/Kathmandu')).toBe(
      '18 Dec 2026, 12:15 AM',
    );
  });

  it('rejects invalid instants', () => {
    expect(() => localDateOf(new Date('invalid'), 'UTC')).toThrow(RangeError);
    expect(() => localTimeLabel(new Date('invalid'), 'UTC')).toThrow(RangeError);
  });

  it('computes age in local days and clamps future timestamps to zero', () => {
    const now = new Date('2026-12-18T18:25:00.000Z');
    expect(ageInLocalDays('2026-12-17T15:30:00.000Z', now, 'UTC')).toBe(1);
    expect(ageInLocalDays('2026-12-18T18:00:00.000Z', now, 'UTC')).toBe(0);
    expect(ageInLocalDays('2026-12-20T00:00:00.000Z', now, 'UTC')).toBe(0);
    expect(ageInLocalDays('2026-12-17T18:20:00.000Z', now, 'Asia/Kathmandu')).toBe(1);
    expect(ageInLocalDays('2026-12-17T15:00:00.000Z', now, 'Pacific/Honolulu')).toBe(1);
    expect(() => ageInLocalDays('not-a-date', now, 'UTC')).toThrow(RangeError);
  });

  it('formats relative age labels and backup staleness', () => {
    expect(ageLabel(0)).toBe('today');
    expect(ageLabel(-3)).toBe('today');
    expect(ageLabel(1)).toBe('yesterday');
    expect(ageLabel(2)).toBe('2 days ago');
    expect(ageLabel(10)).toBe('10 days ago');
    expect(() => ageLabel(1.5)).toThrow(RangeError);
    expect(BACKUP_STALE_DAYS).toBe(7);
    expect(isBackupStale(null)).toBe(true);
    expect(isBackupStale(0)).toBe(false);
    expect(isBackupStale(6)).toBe(false);
    expect(isBackupStale(7)).toBe(true);
    expect(isBackupStale(30)).toBe(true);
  });
});

describe('Complete tracked months', () => {
  it('uses newest-first complete months whose first day is on or after start', () => {
    expect(completeTrackedMonths(ld('2026-12-17'), ld('2026-09-01'))).toEqual([
      mk(202611),
      mk(202610),
      mk(202609),
    ]);
    expect(completeTrackedMonths(ld('2026-12-17'), ld('2026-09-15'))).toEqual([
      mk(202611),
      mk(202610),
    ]);
    expect(completeTrackedMonths(ld('2026-12-17'), ld('2026-11-01'))).toEqual([mk(202611)]);
    expect(completeTrackedMonths(ld('2026-12-17'), ld('2026-12-01'))).toEqual([]);
    expect(completeTrackedMonths(ld('2026-12-31'), ld('2026-12-01'))).toEqual([]);
    expect(completeTrackedMonths(ld('2027-01-01'), ld('2026-11-15'))).toEqual([mk(202612)]);
    expect(completeTrackedMonths(ld('2027-02-15'), ld('2026-11-01'))).toEqual([
      mk(202701),
      mk(202612),
      mk(202611),
    ]);
  });

  it('supports maxCount limits including zero and handles lower boundary', () => {
    expect(completeTrackedMonths(ld('2026-12-17'), ld('2026-09-01'), 1)).toEqual([mk(202611)]);
    expect(completeTrackedMonths(ld('2026-12-17'), ld('2026-09-01'), 2)).toEqual([
      mk(202611),
      mk(202610),
    ]);
    expect(completeTrackedMonths(ld('2026-12-17'), ld('2026-09-01'), 10)).toEqual([
      mk(202611),
      mk(202610),
      mk(202609),
    ]);
    expect(completeTrackedMonths(ld('2026-12-17'), ld('2026-09-01'), 0)).toEqual([]);
    expect(completeTrackedMonths(ld('2026-12-17'), ld('2026-09-01'), -1)).toEqual([]);
    expect(completeTrackedMonths(ld('2000-01-05'), ld('2000-01-01'))).toEqual([]);
    expect(completeTrackedMonths(ld('2000-02-01'), ld('2000-01-01'))).toEqual([mk(200001)]);
  });
});

describe('Local date-time label with zone abbreviation', () => {
  it('appends the Intl zone abbreviation when available and preserves the base label', () => {
    const instant = new Date('2026-12-17T15:30:00.000Z');
    const base = localDateTimeLabel(instant, 'Asia/Kathmandu');
    expect(base).toBe('17 Dec 2026, 9:15 PM');
    const withZone = localDateTimeLabelWithZone(instant, 'Asia/Kathmandu');
    expect(withZone.startsWith(base)).toBe(true);
    expect(withZone.length).toBeGreaterThan(base.length);
    const utc = localDateTimeLabelWithZone(instant, 'UTC');
    expect(utc.startsWith(localDateTimeLabel(instant, 'UTC'))).toBe(true);
  });

  it('throws for an invalid instant like the base label', () => {
    expect(() => localDateTimeLabelWithZone(new Date('not-a-date'), 'UTC')).toThrow(RangeError);
  });
});
