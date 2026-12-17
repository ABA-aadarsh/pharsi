/**
 * Device clock and IANA time zone adapter (architecture spec §4, §6).
 * Uses Date and Intl only; safe fallback to "UTC" when Intl is unavailable.
 */
import type { Clock } from '@/platform/contracts';

export const FALLBACK_TIME_ZONE = 'UTC';

export interface ClockOptions {
  readonly now?: () => Date;
  readonly resolveTimeZone?: () => string | null | undefined;
}

function defaultResolveTimeZone(): string | null {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return typeof zone === 'string' && zone.length > 0 ? zone : null;
}

function isValidTimeZone(candidate: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate });
    return true;
  } catch (_error) {
    return false;
  }
}

function readZone(resolver: () => string | null | undefined): string | null {
  try {
    const candidate = resolver();
    if (typeof candidate !== 'string') return null;
    const trimmed = candidate.trim();
    if (trimmed.length === 0 || !isValidTimeZone(trimmed)) return null;
    return trimmed;
  } catch (_error) {
    return null;
  }
}

export function createClock(options: ClockOptions = {}): Clock {
  const nowFn = options.now ?? (() => new Date());
  const resolver = options.resolveTimeZone ?? defaultResolveTimeZone;
  let currentZone = FALLBACK_TIME_ZONE;
  let initialized = false;

  const refreshTimeZone = (): string => {
    const zone = readZone(resolver);
    if (zone !== null) {
      currentZone = zone;
    } else if (!initialized) {
      currentZone = FALLBACK_TIME_ZONE;
    }
    initialized = true;
    return currentZone;
  };

  return {
    now: (): Date => {
      const value = nowFn();
      return value instanceof Date ? new Date(value.getTime()) : new Date();
    },
    timeZone: (): string => {
      if (!initialized) refreshTimeZone();
      return currentZone;
    },
    refreshTimeZone,
  };
}

/** Production clock instance; refresh on foreground via `refreshTimeZone()`. */
export function createSystemClock(): Clock {
  return createClock();
}

export const systemClock: Clock = createSystemClock();
