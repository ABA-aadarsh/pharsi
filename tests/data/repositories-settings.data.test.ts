import {
  getSettings,
  parseSettingsRecord,
  setReminderEnabled,
  updateLastBackupInfo,
  updateReminderSettings,
  updateThemeMode,
  completeOnboarding,
  type UpdateLastBackupInput,
  type UpdateReminderInput,
} from '@/db/repositories/settings-repo';
import { IncidentCode, isValidationError, type ValidationError } from '@/domain/errors';
import { isDbFailure, type DbFailure } from '@/db/errors';
import {
  createTestDatabase,
  expectErr,
  expectOk,
  type TestSqlJsDatabase,
} from './helpers/sqljs-harness';
import { FIXED_NOW, LATER_NOW } from './helpers/fixtures';

let testDb: TestSqlJsDatabase;

beforeEach(async () => {
  testDb = await createTestDatabase();
});

afterEach(() => {
  testDb.close();
});

function requireDbFailure(error: unknown): DbFailure {
  if (!isDbFailure(error)) {
    throw new Error(`Expected DbFailure, got ${JSON.stringify(error)}`);
  }
  return error;
}

function requireValidationError(error: unknown): ValidationError {
  if (!isValidationError(error)) {
    throw new Error(`Expected ValidationError, got ${JSON.stringify(error)}`);
  }
  return error;
}

function invalidReminder(
  input: Record<string, unknown>,
): ReturnType<typeof updateReminderSettings> {
  return updateReminderSettings(testDb.db, input as unknown as UpdateReminderInput);
}

describe('settings-repo', () => {
  it('reads the seeded settings row with defaults', async () => {
    const settings = await expectOk(getSettings(testDb.db));
    expect(settings).toMatchObject({
      id: 1,
      themeMode: 'system',
      reminderEnabled: true,
      reminderHour: 21,
      reminderMinute: 0,
      onboardingCompletedAt: null,
      trackingStartedOn: null,
      lastBackupAt: null,
      lastBackupFileName: null,
    });
    expect(settings?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(settings?.updatedAt).toBe(settings?.createdAt);
  });

  it('returns null when the settings row is missing and maps schema read failures', async () => {
    await testDb.connection.exec('DELETE FROM app_settings');
    expect(await expectOk(getSettings(testDb.db))).toBeNull();

    await testDb.connection.exec('DROP TABLE app_settings');
    const failure = requireDbFailure(await expectErr(getSettings(testDb.db)));
    expect(failure.code).toBe(IncidentCode.DB_QUERY_FAILED);
    expect(failure.operation).toBe('settings.get');
    expect(failure.context.phase).toBe('query');
    expect(failure.context.reason).toBe('schema');
    expect(failure.context.sqliteMessage).toContain('no such table');
  });

  it('validates settings records from raw or Drizzle shapes', () => {
    const base = {
      id: 1,
      themeMode: 'system',
      reminderEnabled: 1,
      reminderHour: 21,
      reminderMinute: 0,
      onboardingCompletedAt: null,
      trackingStartedOn: null,
      lastBackupAt: null,
      lastBackupFileName: null,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    };
    expect(parseSettingsRecord(base).ok).toBe(true);
    expect(parseSettingsRecord({ ...base, reminderEnabled: true }).ok).toBe(true);
    expect(parseSettingsRecord({ ...base, reminderEnabled: 0 }).ok).toBe(true);
    expect(parseSettingsRecord({ ...base, reminderEnabled: false }).ok).toBe(true);

    const invalidRecords: Record<string, unknown>[] = [
      { ...base, id: 2 },
      { ...base, themeMode: 'sepia' },
      { ...base, reminderEnabled: 2 },
      { ...base, reminderHour: 24 },
      { ...base, reminderHour: 1.5 },
      { ...base, reminderHour: '21' },
      { ...base, reminderMinute: 60 },
      { ...base, reminderMinute: 0.5 },
      { ...base, onboardingCompletedAt: FIXED_NOW },
      { ...base, trackingStartedOn: '2026-12-17' },
      { ...base, onboardingCompletedAt: 'nope', trackingStartedOn: '2026-12-17' },
      { ...base, onboardingCompletedAt: FIXED_NOW, trackingStartedOn: 'nope' },
      { ...base, onboardingCompletedAt: FIXED_NOW, trackingStartedOn: '1999-12-31' },
      { ...base, onboardingCompletedAt: 5, trackingStartedOn: '2026-12-17' },
      { ...base, lastBackupAt: FIXED_NOW },
      { ...base, lastBackupFileName: 'backup.json' },
      { ...base, lastBackupAt: 'nope', lastBackupFileName: 'backup.json' },
      { ...base, lastBackupFileName: 7, lastBackupAt: FIXED_NOW },
      { ...base, createdAt: 'nope' },
      { ...base, updatedAt: 'nope' },
      { ...base, updatedAt: '2026-12-17T15:29:59.999Z', createdAt: FIXED_NOW },
    ];
    for (const record of invalidRecords) {
      expect(parseSettingsRecord(record)).toEqual({ ok: false, error: 'invalid_settings' });
    }
  });

  it('updates theme mode and maps validation, missing row, and constraint failures', async () => {
    const updated = await expectOk(
      updateThemeMode(testDb.db, { themeMode: 'dark', nowUtc: LATER_NOW }),
    );
    expect(updated.themeMode).toBe('dark');
    expect(updated.updatedAt).toBe(LATER_NOW);

    expect(
      requireValidationError(
        await expectErr(updateThemeMode(testDb.db, { themeMode: 'sepia', nowUtc: LATER_NOW })),
      ).code,
    ).toBe('input_invalid');
    expect(
      requireValidationError(
        await expectErr(
          updateThemeMode(testDb.db, { themeMode: 'light', nowUtc: 'not-a-timestamp' }),
        ),
      ).field,
    ).toBe('nowUtc');

    const constraint = requireDbFailure(
      await expectErr(
        updateThemeMode(testDb.db, {
          themeMode: 'light',
          nowUtc: '2000-01-01T00:00:00.000Z',
        }),
      ),
    );
    expect(constraint.code).toBe(IncidentCode.DB_WRITE_FAILED);
    expect(constraint.context.phase).toBe('write');
    expect(constraint.context.reason).toBe('constraint');

    await testDb.connection.exec('DELETE FROM app_settings');
    const missing = requireDbFailure(
      await expectErr(updateThemeMode(testDb.db, { themeMode: 'light', nowUtc: LATER_NOW })),
    );
    expect(missing.context.reason).toBe('not_found');
  });

  it('maps an invalid persisted settings row on write return', async () => {
    await testDb.connection.exec('PRAGMA ignore_check_constraints = ON');
    await testDb.connection.exec('UPDATE app_settings SET reminder_hour = 99 WHERE id = 1');
    await testDb.connection.exec('PRAGMA ignore_check_constraints = OFF');
    const result = requireDbFailure(
      await expectErr(updateThemeMode(testDb.db, { themeMode: 'dark', nowUtc: LATER_NOW })),
    );
    expect(result.code).toBe(IncidentCode.DB_WRITE_FAILED);
    expect(result.context.reason).toBe('invalid_settings');
  });

  it('updates reminder preference, time, and setReminderEnabled helper', async () => {
    const updated = await expectOk(
      updateReminderSettings(testDb.db, {
        reminderEnabled: false,
        reminderHour: 7,
        reminderMinute: 45,
        nowUtc: LATER_NOW,
      }),
    );
    expect(updated).toMatchObject({
      reminderEnabled: false,
      reminderHour: 7,
      reminderMinute: 45,
      updatedAt: LATER_NOW,
    });

    const enabled = await expectOk(setReminderEnabled(testDb.db, true, updated, LATER_NOW));
    expect(enabled.reminderEnabled).toBe(true);
    expect(enabled.reminderHour).toBe(7);
    expect(enabled.reminderMinute).toBe(45);

    expect(
      requireValidationError(await expectErr(invalidReminder({ ...updated, reminderEnabled: 1 }))),
    ).toMatchObject({ code: 'input_invalid', field: 'reminderEnabled' });
    expect(
      requireValidationError(await expectErr(invalidReminder({ ...updated, reminderHour: 24 })))
        .field,
    ).toBe('reminderHour');
    expect(
      requireValidationError(await expectErr(invalidReminder({ ...updated, reminderHour: 1.5 })))
        .field,
    ).toBe('reminderHour');
    expect(
      requireValidationError(await expectErr(invalidReminder({ ...updated, reminderMinute: 60 })))
        .field,
    ).toBe('reminderMinute');
    expect(
      requireValidationError(await expectErr(invalidReminder({ ...updated, reminderMinute: -1 })))
        .field,
    ).toBe('reminderMinute');
    expect(
      requireValidationError(await expectErr(invalidReminder({ ...updated, nowUtc: 'bad' }))).field,
    ).toBe('nowUtc');

    await testDb.connection.exec('DELETE FROM app_settings');
    const missing = requireDbFailure(
      await expectErr(
        updateReminderSettings(testDb.db, {
          reminderEnabled: true,
          reminderHour: 9,
          reminderMinute: 0,
          nowUtc: LATER_NOW,
        }),
      ),
    );
    expect(missing.context.reason).toBe('not_found');
  });

  it('completes onboarding once in a single update and rejects repeats', async () => {
    const completed = await expectOk(
      completeOnboarding(testDb.db, {
        themeMode: 'dark',
        reminderEnabled: false,
        reminderHour: 8,
        reminderMinute: 15,
        localDate: '2026-12-17',
        nowUtc: LATER_NOW,
      }),
    );
    expect(completed).toMatchObject({
      themeMode: 'dark',
      reminderEnabled: false,
      reminderHour: 8,
      reminderMinute: 15,
      onboardingCompletedAt: LATER_NOW,
      trackingStartedOn: '2026-12-17',
      updatedAt: LATER_NOW,
    });

    const repeat = requireValidationError(
      await expectErr(
        completeOnboarding(testDb.db, {
          themeMode: 'light',
          reminderEnabled: true,
          reminderHour: 9,
          reminderMinute: 0,
          localDate: '2026-12-18',
          nowUtc: '2026-12-18T00:00:00.000Z',
        }),
      ),
    );
    expect(repeat.code).toBe('input_invalid');
    expect(repeat.field).toBe('onboarding');
    expect((await expectOk(getSettings(testDb.db)))?.themeMode).toBe('dark');

    const base = {
      themeMode: 'system',
      reminderEnabled: true,
      reminderHour: 21,
      reminderMinute: 0,
      localDate: '2026-12-17',
      nowUtc: LATER_NOW,
    };
    const badInputs: Record<string, unknown>[] = [
      { ...base, themeMode: 'sepia' },
      { ...base, reminderEnabled: 1 },
      { ...base, reminderHour: 24 },
      { ...base, reminderMinute: 60 },
      { ...base, localDate: 'bad-date' },
      { ...base, localDate: '1999-12-31' },
      { ...base, nowUtc: 'bad' },
    ];
    for (const bad of badInputs) {
      const result = await completeOnboarding(
        testDb.db,
        bad as unknown as Parameters<typeof completeOnboarding>[1],
      );
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.kind).toBe('validation');
    }

    await testDb.connection.exec('DELETE FROM app_settings');
    const missing = requireDbFailure(
      await expectErr(
        completeOnboarding(testDb.db, {
          themeMode: 'system',
          reminderEnabled: true,
          reminderHour: 21,
          reminderMinute: 0,
          localDate: '2026-12-17',
          nowUtc: LATER_NOW,
        }),
      ),
    );
    expect(missing.code).toBe(IncidentCode.DB_WRITE_FAILED);
    expect(missing.context.reason).toBe('not_found');
  });

  it('updates last backup fields with validation and missing-row mapping', async () => {
    const updated = await expectOk(
      updateLastBackupInfo(testDb.db, {
        lastBackupAt: FIXED_NOW,
        lastBackupFileName: 'pharsi-backup-20261217-153000.json',
        nowUtc: LATER_NOW,
      }),
    );
    expect(updated.lastBackupAt).toBe(FIXED_NOW);
    expect(updated.lastBackupFileName).toBe('pharsi-backup-20261217-153000.json');
    expect(updated.updatedAt).toBe(LATER_NOW);

    const badInputs: Record<string, unknown>[] = [
      { lastBackupAt: 'bad', lastBackupFileName: 'a.json', nowUtc: LATER_NOW },
      { lastBackupAt: FIXED_NOW, lastBackupFileName: '', nowUtc: LATER_NOW },
      { lastBackupAt: FIXED_NOW, lastBackupFileName: 'x'.repeat(256), nowUtc: LATER_NOW },
      { lastBackupAt: FIXED_NOW, lastBackupFileName: 'a.json', nowUtc: 'bad' },
    ];
    for (const bad of badInputs) {
      const result = await updateLastBackupInfo(testDb.db, bad as unknown as UpdateLastBackupInput);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.kind).toBe('validation');
    }

    await testDb.connection.exec('DELETE FROM app_settings');
    const missing = requireDbFailure(
      await expectErr(
        updateLastBackupInfo(testDb.db, {
          lastBackupAt: FIXED_NOW,
          lastBackupFileName: 'a.json',
          nowUtc: LATER_NOW,
        }),
      ),
    );
    expect(missing.context.reason).toBe('not_found');
  });

  it('accepts a tracking date at the minimum boundary', async () => {
    const completed = await expectOk(
      completeOnboarding(testDb.db, {
        themeMode: 'system',
        reminderEnabled: true,
        reminderHour: 21,
        reminderMinute: 0,
        localDate: '2000-01-01',
        nowUtc: LATER_NOW,
      }),
    );
    expect(completed.trackingStartedOn).toBe('2000-01-01');
  });
});
