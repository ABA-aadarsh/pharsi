/**
 * Settings repository (domain spec §6.1, §8.1). Functions receive an injected
 * Drizzle handle and never log incidents.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { IncidentCode, validationError, type SafeReason } from '@/domain/errors';
import { ok, err, type Result } from '@/domain/result';
import {
  MIN_LOCAL_DATE,
  compareLocalDates,
  isValidLocalDate,
  toLocalDate,
  type LocalDate,
} from '@/domain/dates';
import { compareUtcTimestamps, isValidUtcTimestamp } from '@/domain/validation';
import { createDbFailure, runQuery, runWrite, type DbResult } from '@/db/errors';
import type { AppDatabase } from '@/db/database';
import { appSettings, type AppSettingsRow } from '@/db/schema';

export const THEME_MODES = ['system', 'light', 'dark'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export interface AppSettings {
  readonly id: 1;
  readonly themeMode: ThemeMode;
  readonly reminderEnabled: boolean;
  readonly reminderHour: number;
  readonly reminderMinute: number;
  readonly onboardingCompletedAt: string | null;
  readonly trackingStartedOn: LocalDate | null;
  readonly lastBackupAt: string | null;
  readonly lastBackupFileName: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

function isThemeMode(value: unknown): value is ThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isNullOrString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function parseBooleanish(value: unknown): boolean | null {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  return null;
}

/**
 * Validate a settings record from either Drizzle (boolean) or raw SQL (0/1).
 * Returns a safe reason instead of a raw value on failure.
 */
export function parseSettingsRecord(
  record: Readonly<Record<string, unknown>>,
): Result<AppSettings, SafeReason> {
  if (record.id !== 1) return err('invalid_settings');

  const themeMode = record.themeMode;
  if (!isThemeMode(themeMode)) return err('invalid_settings');

  const reminderEnabled = parseBooleanish(record.reminderEnabled);
  if (reminderEnabled === null) return err('invalid_settings');

  const reminderHour = record.reminderHour;
  if (typeof reminderHour !== 'number' || !Number.isInteger(reminderHour)) {
    return err('invalid_settings');
  }
  if (reminderHour < 0 || reminderHour > 23) return err('invalid_settings');

  const reminderMinute = record.reminderMinute;
  if (typeof reminderMinute !== 'number' || !Number.isInteger(reminderMinute)) {
    return err('invalid_settings');
  }
  if (reminderMinute < 0 || reminderMinute > 59) return err('invalid_settings');

  const onboardingCompletedAt = record.onboardingCompletedAt;
  const trackingStartedOn = record.trackingStartedOn;
  if (!isNullOrString(onboardingCompletedAt) || !isNullOrString(trackingStartedOn)) {
    return err('invalid_settings');
  }
  if ((onboardingCompletedAt === null) !== (trackingStartedOn === null)) {
    return err('invalid_settings');
  }
  if (onboardingCompletedAt !== null && trackingStartedOn !== null) {
    if (!isValidUtcTimestamp(onboardingCompletedAt)) return err('invalid_settings');
    if (!isValidLocalDate(trackingStartedOn)) return err('invalid_settings');
    if (compareLocalDates(trackingStartedOn, MIN_LOCAL_DATE) < 0) {
      return err('invalid_settings');
    }
  }

  const lastBackupAt = record.lastBackupAt;
  const lastBackupFileName = record.lastBackupFileName;
  if (!isNullOrString(lastBackupAt) || !isNullOrString(lastBackupFileName)) {
    return err('invalid_settings');
  }
  if ((lastBackupAt === null) !== (lastBackupFileName === null)) {
    return err('invalid_settings');
  }
  if (lastBackupAt !== null && !isValidUtcTimestamp(lastBackupAt)) {
    return err('invalid_settings');
  }

  const createdAt = record.createdAt;
  const updatedAt = record.updatedAt;
  if (typeof createdAt !== 'string' || typeof updatedAt !== 'string') {
    return err('invalid_settings');
  }
  if (!isValidUtcTimestamp(createdAt) || !isValidUtcTimestamp(updatedAt)) {
    return err('invalid_settings');
  }
  if (compareUtcTimestamps(updatedAt, createdAt) < 0) return err('invalid_settings');

  const trackingDate =
    trackingStartedOn === null ? null : (toLocalDate(trackingStartedOn) as LocalDate);

  return ok({
    id: 1,
    themeMode,
    reminderEnabled,
    reminderHour,
    reminderMinute,
    onboardingCompletedAt,
    trackingStartedOn: trackingDate,
    lastBackupAt,
    lastBackupFileName,
    createdAt,
    updatedAt,
  });
}

function parseRowResult(row: AppSettingsRow, operation: string): DbResult<AppSettings> {
  const parsed = parseSettingsRecord({ ...row });
  if (!parsed.ok) {
    return err(
      createDbFailure({
        code: IncidentCode.DB_WRITE_FAILED,
        operation,
        context: { phase: 'write', reason: 'invalid_settings' },
      }),
    );
  }
  return ok(parsed.value);
}

export async function getSettings(db: AppDatabase): Promise<DbResult<AppSettings | null>> {
  return runQuery('settings.get', async () => {
    const row = await db.select().from(appSettings).where(eq(appSettings.id, 1)).get();
    if (row === undefined) return ok(null);
    const parsed = parseSettingsRecord({ ...row });
    if (!parsed.ok) {
      return err(
        createDbFailure({
          code: IncidentCode.DB_QUERY_FAILED,
          operation: 'settings.get',
          context: { phase: 'query', reason: 'invalid_settings' },
        }),
      );
    }
    return ok(parsed.value);
  });
}

export interface UpdateThemeInput {
  readonly themeMode: string;
  readonly nowUtc: string;
}

export async function updateThemeMode(
  db: AppDatabase,
  input: UpdateThemeInput,
): Promise<DbResult<AppSettings>> {
  if (!isThemeMode(input.themeMode)) {
    return err(validationError('input_invalid', { field: 'themeMode' }));
  }
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  const themeMode = input.themeMode;
  return runWrite('settings.updateThemeMode', async () => {
    const row = (
      await db
        .update(appSettings)
        .set({ themeMode, updatedAt: input.nowUtc })
        .where(eq(appSettings.id, 1))
        .returning()
        .all()
    )[0];
    if (row === undefined) {
      return err(
        createDbFailure({
          code: IncidentCode.DB_WRITE_FAILED,
          operation: 'settings.updateThemeMode',
          context: { phase: 'write', reason: 'not_found' },
        }),
      );
    }
    return parseRowResult(row, 'settings.updateThemeMode');
  });
}

export interface UpdateReminderInput {
  readonly reminderEnabled: boolean;
  readonly reminderHour: number;
  readonly reminderMinute: number;
  readonly nowUtc: string;
}

export async function updateReminderSettings(
  db: AppDatabase,
  input: UpdateReminderInput,
): Promise<DbResult<AppSettings>> {
  if (typeof input.reminderEnabled !== 'boolean') {
    return err(validationError('input_invalid', { field: 'reminderEnabled' }));
  }
  if (!Number.isInteger(input.reminderHour) || input.reminderHour < 0 || input.reminderHour > 23) {
    return err(validationError('input_invalid', { field: 'reminderHour' }));
  }
  if (
    !Number.isInteger(input.reminderMinute) ||
    input.reminderMinute < 0 ||
    input.reminderMinute > 59
  ) {
    return err(validationError('input_invalid', { field: 'reminderMinute' }));
  }
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  return runWrite('settings.updateReminder', async () => {
    const row = (
      await db
        .update(appSettings)
        .set({
          reminderEnabled: input.reminderEnabled,
          reminderHour: input.reminderHour,
          reminderMinute: input.reminderMinute,
          updatedAt: input.nowUtc,
        })
        .where(eq(appSettings.id, 1))
        .returning()
        .all()
    )[0];
    if (row === undefined) {
      return err(
        createDbFailure({
          code: IncidentCode.DB_WRITE_FAILED,
          operation: 'settings.updateReminder',
          context: { phase: 'write', reason: 'not_found' },
        }),
      );
    }
    return parseRowResult(row, 'settings.updateReminder');
  });
}

export interface CompleteOnboardingInput {
  readonly themeMode: string;
  readonly reminderEnabled: boolean;
  readonly reminderHour: number;
  readonly reminderMinute: number;
  readonly localDate: string;
  readonly nowUtc: string;
}

export async function completeOnboarding(
  db: AppDatabase,
  input: CompleteOnboardingInput,
): Promise<DbResult<AppSettings>> {
  if (!isThemeMode(input.themeMode)) {
    return err(validationError('input_invalid', { field: 'themeMode' }));
  }
  if (typeof input.reminderEnabled !== 'boolean') {
    return err(validationError('input_invalid', { field: 'reminderEnabled' }));
  }
  if (!Number.isInteger(input.reminderHour) || input.reminderHour < 0 || input.reminderHour > 23) {
    return err(validationError('input_invalid', { field: 'reminderHour' }));
  }
  if (
    !Number.isInteger(input.reminderMinute) ||
    input.reminderMinute < 0 ||
    input.reminderMinute > 59
  ) {
    return err(validationError('input_invalid', { field: 'reminderMinute' }));
  }
  const localDate = toLocalDate(input.localDate);
  if (localDate === null || compareLocalDates(localDate, MIN_LOCAL_DATE) < 0) {
    return err(validationError('date_invalid', { field: 'trackingStartedOn' }));
  }
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  const themeMode = input.themeMode;
  const nowUtc = input.nowUtc;
  return runWrite('settings.completeOnboarding', async () => {
    const row = (
      await db
        .update(appSettings)
        .set({
          themeMode,
          reminderEnabled: input.reminderEnabled,
          reminderHour: input.reminderHour,
          reminderMinute: input.reminderMinute,
          onboardingCompletedAt: nowUtc,
          trackingStartedOn: localDate,
          updatedAt: nowUtc,
        })
        .where(and(eq(appSettings.id, 1), isNull(appSettings.onboardingCompletedAt)))
        .returning()
        .all()
    )[0];
    if (row === undefined) {
      const existing = await db
        .select({ onboardingCompletedAt: appSettings.onboardingCompletedAt })
        .from(appSettings)
        .where(eq(appSettings.id, 1))
        .get();
      if (existing === undefined) {
        return err(
          createDbFailure({
            code: IncidentCode.DB_WRITE_FAILED,
            operation: 'settings.completeOnboarding',
            context: { phase: 'write', reason: 'not_found' },
          }),
        );
      }
      return err(validationError('input_invalid', { field: 'onboarding' }));
    }
    return parseRowResult(row, 'settings.completeOnboarding');
  });
}

export interface UpdateLastBackupInput {
  readonly lastBackupAt: string;
  readonly lastBackupFileName: string;
  readonly nowUtc: string;
}

export async function updateLastBackupInfo(
  db: AppDatabase,
  input: UpdateLastBackupInput,
): Promise<DbResult<AppSettings>> {
  if (!isValidUtcTimestamp(input.lastBackupAt)) {
    return err(validationError('input_invalid', { field: 'lastBackupAt' }));
  }
  if (input.lastBackupFileName.length === 0 || Array.from(input.lastBackupFileName).length > 255) {
    return err(validationError('input_invalid', { field: 'lastBackupFileName' }));
  }
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  return runWrite('settings.updateLastBackup', async () => {
    const row = (
      await db
        .update(appSettings)
        .set({
          lastBackupAt: input.lastBackupAt,
          lastBackupFileName: input.lastBackupFileName,
          updatedAt: input.nowUtc,
        })
        .where(eq(appSettings.id, 1))
        .returning()
        .all()
    )[0];
    if (row === undefined) {
      return err(
        createDbFailure({
          code: IncidentCode.DB_WRITE_FAILED,
          operation: 'settings.updateLastBackup',
          context: { phase: 'write', reason: 'not_found' },
        }),
      );
    }
    return parseRowResult(row, 'settings.updateLastBackup');
  });
}

export async function setReminderEnabled(
  db: AppDatabase,
  enabled: boolean,
  current: AppSettings,
  nowUtc: string,
): Promise<DbResult<AppSettings>> {
  return updateReminderSettings(db, {
    reminderEnabled: enabled,
    reminderHour: current.reminderHour,
    reminderMinute: current.reminderMinute,
    nowUtc,
  });
}
