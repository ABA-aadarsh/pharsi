/**
 * Shared internal helpers used by the application services: settings loading,
 * local clock snapshots, and safe total conversion. Never logs incidents.
 */
import { mappedFailure } from '@/core/operations';
import type { OperationLogger } from '@/core/operations';
import type { AppDatabase } from '@/db/database';
import { getSettings, type AppSettings } from '@/db/repositories/settings-repo';
import { localDateOf, monthKeyFromDate, type LocalDate, type MonthKey } from '@/domain/dates';
import { IncidentCode, type AppError } from '@/domain/errors';
import { toTotalMinorUnits, type MinorUnits } from '@/domain/money';
import { err, ok, type Result } from '@/domain/result';
import type { Clock, IdGenerator } from '@/platform/contracts';
import { mapDbResult } from '@/services/results';

export interface BaseServiceDeps {
  readonly db: AppDatabase;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly logger: OperationLogger;
}

export interface ClockSnapshot {
  readonly now: Date;
  readonly nowUtc: string;
  readonly localDate: LocalDate;
  readonly monthKey: MonthKey;
}

/** Current clock instant, UTC timestamp, local date, and local month key. */
export function takeClockSnapshot(clock: Clock): ClockSnapshot {
  const now = clock.now();
  const localDate = localDateOf(now, clock.timeZone());
  return {
    now,
    nowUtc: now.toISOString(),
    localDate,
    monthKey: monthKeyFromDate(localDate),
  };
}

/**
 * Load the single settings row. Missing row or repository failure becomes a
 * placeholder DB failure; repository validation never occurs for this read.
 */
export async function loadSettingsRow(db: AppDatabase): Promise<Result<AppSettings, AppError>> {
  const result = await getSettings(db);
  if (!result.ok) return mapDbResult(result);
  if (result.value === null) {
    return err(
      mappedFailure(IncidentCode.DB_QUERY_FAILED, { phase: 'query', reason: 'not_found' }),
    );
  }
  return ok(result.value);
}

/** Convert a non-negative integer total to branded MinorUnits, throwing on corruption. */
export function requireTotalMinor(value: number): MinorUnits {
  const total = toTotalMinorUnits(value);
  if (total === null) throw new RangeError('Invalid total amount value');
  return total;
}
