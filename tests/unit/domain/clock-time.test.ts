import { clockTimeLabel } from '@/domain/dates';

describe('clockTimeLabel', () => {
  it('formats stored hour/minute pairs as 12-hour times', () => {
    expect(clockTimeLabel(0, 0)).toBe('12:00 AM');
    expect(clockTimeLabel(9, 5)).toBe('9:05 AM');
    expect(clockTimeLabel(12, 0)).toBe('12:00 PM');
    expect(clockTimeLabel(21, 0)).toBe('9:00 PM');
    expect(clockTimeLabel(23, 59)).toBe('11:59 PM');
  });

  it('rejects out-of-range values', () => {
    expect(() => clockTimeLabel(24, 0)).toThrow(RangeError);
    expect(() => clockTimeLabel(-1, 0)).toThrow(RangeError);
    expect(() => clockTimeLabel(9, 60)).toThrow(RangeError);
    expect(() => clockTimeLabel(9, 1.5)).toThrow(RangeError);
  });
});
