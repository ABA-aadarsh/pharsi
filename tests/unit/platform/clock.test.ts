import { FALLBACK_TIME_ZONE, createClock } from '@/platform/clock';

describe('platform clock', () => {
  it('returns a fresh copy of now from the injected clock', () => {
    const fixed = new Date('2026-12-17T15:30:00.000Z');
    const clock = createClock({
      now: () => fixed,
      resolveTimeZone: () => 'Asia/Kathmandu',
    });
    const first = clock.now();
    first.setTime(0);
    expect(clock.now().toISOString()).toBe('2026-12-17T15:30:00.000Z');
    expect(fixed.toISOString()).toBe('2026-12-17T15:30:00.000Z');
  });

  it('resolves the time zone lazily and refreshes it on foreground', () => {
    let zone = 'Asia/Kathmandu';
    let calls = 0;
    const clock = createClock({
      now: () => new Date('2026-12-17T15:30:00.000Z'),
      resolveTimeZone: () => {
        calls += 1;
        return zone;
      },
    });
    expect(clock.timeZone()).toBe('Asia/Kathmandu');
    expect(calls).toBe(1);
    expect(clock.timeZone()).toBe('Asia/Kathmandu');
    expect(calls).toBe(1);

    zone = 'UTC';
    expect(clock.refreshTimeZone()).toBe('UTC');
    expect(calls).toBe(2);
    expect(clock.timeZone()).toBe('UTC');
  });

  it('falls back to UTC when the zone resolver fails or returns an invalid zone', () => {
    const throwing = createClock({
      resolveTimeZone: () => {
        throw new Error('Intl unavailable');
      },
    });
    expect(throwing.timeZone()).toBe(FALLBACK_TIME_ZONE);
    expect(throwing.refreshTimeZone()).toBe('UTC');

    const invalid = createClock({ resolveTimeZone: () => 'Not/A_Zone' });
    expect(invalid.refreshTimeZone()).toBe('UTC');

    const empty = createClock({ resolveTimeZone: () => '   ' });
    expect(empty.timeZone()).toBe('UTC');
  });

  it('keeps the previous valid zone when a later refresh fails', () => {
    let valid = true;
    const clock = createClock({
      resolveTimeZone: () => (valid ? 'Asia/Kathmandu' : undefined),
    });
    expect(clock.timeZone()).toBe('Asia/Kathmandu');
    valid = false;
    expect(clock.refreshTimeZone()).toBe('Asia/Kathmandu');
  });

  it('uses the real Intl resolver by default and never throws', () => {
    const clock = createClock();
    expect(() => clock.now()).not.toThrow();
    expect(typeof clock.timeZone()).toBe('string');
    expect(clock.timeZone().length).toBeGreaterThan(0);
    expect(clock.refreshTimeZone().length).toBeGreaterThan(0);
  });
});
