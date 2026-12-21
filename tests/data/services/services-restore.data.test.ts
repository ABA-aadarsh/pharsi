import { DATABASE_PATHS, appPath, createPlatformFailure } from '@/platform/contracts';
import { IncidentCode, cancelled, type SafeContext } from '@/domain/errors';
import { err } from '@/domain/result';
import { getSettings } from '@/db/repositories/settings-repo';
import { createEntry as repoCreateEntry, getEntryById } from '@/db/repositories/entries-repo';
import { listCategories } from '@/db/repositories/categories-repo';
import { listBudgetVersionsForExport, setBudget } from '@/db/repositories/budgets-repo';
import { getCaptureConfig, replaceCaptureSources } from '@/db/repositories/capture-repo';
import { captureSources } from '@/db/schema';
import { OVERALL_TARGET } from '@/domain/budgets';
import { sanitizePickedDisplayName } from '@/services/restore-service';
import type { ServiceContainer } from '@/services/app-bootstrap';
import {
  backupContent,
  emptyEntriesFixture,
  makeBackupFixture,
  makeV1BackupFixture,
  pickedFromFixture,
  uuid,
  validateFixture,
} from './restore-fixtures';
import { ld, mk } from '../helpers/fixtures';
import {
  createRecoveryRestoreEnv,
  createRestoreTestEnv,
  databaseFileName,
  pickerOutcome,
  readDbFileSettings,
  type RestoreTestEnv,
} from './restore-harness';

const ALLOWED_CONTEXT_KEYS: ReadonlySet<string> = new Set([
  'phase',
  'step',
  'reason',
  'path',
  'fileSizeBytes',
  'formatVersion',
  'expectedFormatVersion',
  'schemaVersion',
  'expectedSchemaVersion',
  'expectedCount',
  'actualCount',
  'sqliteCode',
  'sqliteMessage',
  'systemErrorCode',
  'source',
  'trigger',
]);

function expectSafeContext(context: SafeContext): void {
  for (const key of Object.keys(context)) {
    expect(ALLOWED_CONTEXT_KEYS.has(key)).toBe(true);
  }
}

async function dbFileNames(store: RestoreTestEnv['store']): Promise<string[]> {
  const listed = await store.listDirectory(DATABASE_PATHS.directory);
  if (!listed.ok) throw new Error('listDirectory failed');
  return listed.value
    .filter((entry) => entry.kind === 'file')
    .map((entry) => entry.name)
    .sort();
}

async function seedOldData(env: RestoreTestEnv): Promise<void> {
  const created = await repoCreateEntry(env.db, {
    id: uuid(500),
    kind: 'expense',
    amountMinor: 12_300,
    categoryId: 'preset_expense_food_drink',
    note: 'old entry',
    occurredOn: '2030-01-01',
    today: ld('2030-01-01'),
    nowUtc: '2030-01-01T09:00:00.000Z',
  });
  if (!created.ok) throw new Error('old entry seed failed');
  const budget = await setBudget(env.db, {
    target: OVERALL_TARGET,
    amountMinor: 999_900,
    currentMonth: mk(203001),
    nowUtc: '2030-01-01T09:01:00.000Z',
    newVersionId: uuid(501),
  });
  if (!budget.ok) throw new Error('old budget seed failed');
  const sources = await replaceCaptureSources(env.db, {
    packages: ['com.example.old'],
    nowUtc: '2030-01-01T09:02:00.000Z',
  });
  if (!sources.ok) throw new Error('old capture source seed failed');
}

describe('restore service pick + preview validation (data)', () => {
  it('picks with the 25 MiB limit, validates, derives preview data, sanitizes the picked name, and keeps names out of logs', async () => {
    const env = await createRestoreTestEnv();
    const fixture = makeBackupFixture();
    const canaryName = `CANARY-PICKED-FILE\u0007\n${'x'.repeat(300)}.json`;
    env.filePicker.setNextOutcome(pickerOutcome(backupContent(fixture), canaryName));

    const result = await env.container.restore.pickAndValidateBackup({
      source: 'backup',
      trigger: 'mutation',
    });
    if (!result.ok) throw new Error('expected valid backup');
    expect(env.filePicker.requests).toHaveLength(1);
    expect(env.filePicker.requests[0]).toMatchObject({ maxBytes: 26_214_400 });

    const prepared = result.value;
    expect(prepared.pickedDisplayName).toBe(sanitizePickedDisplayName(canaryName));
    expect(prepared.pickedDisplayName).not.toMatch(/[\u0000-\u001F\u007F-\u009F]/u);
    expect(Array.from(prepared.pickedDisplayName)).toHaveLength(255);
    expect(prepared.preview).toEqual({
      exportedAt: '2029-12-31T10:00:00.000Z',
      appVersion: '1.0.0',
      buildNumber: 1,
      entryCount: 2,
      categoryCount: 3,
      dateRange: { min: '2029-12-30', max: '2029-12-31' },
      trackingStartedOn: '2029-12-20',
    });
    expect(prepared.hasCurrentDataToBackUp).toBe(false);
    expect(prepared.backup.counts).toEqual({ categories: 3, entries: 2, budgetVersions: 2 });
    expect(prepared.backup.data.categories[0]?.nameKey).toBe('food & drink');
    expect(prepared.backup.data.budgetVersions[0]?.targetKey).toBe('overall');

    const logsText = JSON.stringify(await env.logger.readLogs());
    expect(logsText).not.toContain('CANARY-PICKED-FILE');
    expect(logsText).not.toContain('xxxxx');
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
    env.cleanup();
  });

  it('reports backup-first availability from live entries or budgets only', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.filePicker.setNextOutcome(pickerOutcome(backupContent(makeBackupFixture()), 'backup.json'));
    const first = await env.container.restore.pickAndValidateBackup();
    if (!first.ok) throw new Error('expected preview');
    expect(first.value.hasCurrentDataToBackUp).toBe(true);
    env.cleanup();

    const budgetOnly = await createRestoreTestEnv();
    const budget = await setBudget(budgetOnly.db, {
      target: OVERALL_TARGET,
      amountMinor: 1_000,
      currentMonth: mk(203001),
      nowUtc: '2030-01-01T09:00:00.000Z',
      newVersionId: uuid(510),
    });
    if (!budget.ok) throw new Error('budget seed failed');
    budgetOnly.filePicker.setNextOutcome(
      pickerOutcome(backupContent(makeBackupFixture()), 'backup.json'),
    );
    const second = await budgetOnly.container.restore.pickAndValidateBackup();
    if (!second.ok) throw new Error('expected preview');
    expect(second.value.hasCurrentDataToBackUp).toBe(true);
    budgetOnly.cleanup();
  });

  it('preview for an empty-records backup reports zero records and no date range', async () => {
    const env = await createRestoreTestEnv();
    env.filePicker.setNextOutcome(
      pickerOutcome(backupContent(emptyEntriesFixture()), 'empty.json'),
    );
    const result = await env.container.restore.pickAndValidateBackup();
    if (!result.ok) throw new Error('expected empty preview');
    expect(result.value.preview.entryCount).toBe(0);
    expect(result.value.preview.dateRange).toBeNull();
    expect(result.value.preview.categoryCount).toBe(3);
    env.cleanup();
  });

  it('cancellation is silent with no incident and one cancelled trace', async () => {
    const env = await createRestoreTestEnv();
    env.filePicker.setNextOutcome({ ok: false, error: cancelled(), cleanupFailed: false });
    const result = await env.container.restore.pickAndValidateBackup();
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected cancel');
    expect(result.error.kind).toBe('cancelled');
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.some(
        (trace) =>
          trace.operation === 'backup.restore.preview' &&
          trace.event === 'operation' &&
          trace.outcome === 'cancelled',
      ),
    ).toBe(true);
    env.cleanup();
  });

  it('maps picker copy/read failure and oversized files to safe read incidents', async () => {
    const env = await createRestoreTestEnv();
    env.filePicker.setNextOutcome({
      ok: false,
      error: createPlatformFailure({
        code: IncidentCode.RESTORE_FILE_READ_FAILED,
        context: { phase: 'pick_copy', reason: 'permission', fileSizeBytes: 400 },
      }),
      cleanupFailed: true,
    });
    const readFailure = await env.container.restore.pickAndValidateBackup({ source: 'backup' });
    if (readFailure.ok) throw new Error('expected read failure');
    expect(readFailure.error).toMatchObject({
      kind: 'failure',
      code: IncidentCode.RESTORE_FILE_READ_FAILED,
      operation: 'backup.restore.preview',
    });
    if (readFailure.error.kind !== 'failure') throw new Error('expected failure');
    expect(readFailure.error.context).toMatchObject({
      phase: 'pick_copy',
      reason: 'permission',
      fileSizeBytes: 400,
    });
    expectSafeContext(readFailure.error.context);

    env.filePicker.setNextOutcome({
      ok: true,
      value: {
        fileName: 'CANARY-OVERSIZED.json',
        sizeBytes: 26_214_401,
        content: '{}',
      },
      cleanupFailed: false,
    });
    const tooLarge = await env.container.restore.pickAndValidateBackup();
    if (tooLarge.ok) throw new Error('expected too-large failure');
    expect(tooLarge.error).toMatchObject({
      kind: 'failure',
      code: IncidentCode.RESTORE_FILE_TOO_LARGE,
    });
    if (tooLarge.error.kind !== 'failure') throw new Error('expected failure');
    expect(tooLarge.error.context).toMatchObject({
      phase: 'read',
      fileSizeBytes: 26_214_401,
    });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(2);
    expect(logs.incidents.map((incident) => incident.code).sort()).toEqual(
      [IncidentCode.RESTORE_FILE_READ_FAILED, IncidentCode.RESTORE_FILE_TOO_LARGE].sort(),
    );
    const logsText = JSON.stringify(logs);
    expect(logsText).not.toContain('CANARY-OVERSIZED');
    expect(logsText).not.toContain('pick_copy.json');
    env.cleanup();
  });

  it('maps invalid JSON and invalid UTF-8 to RESTORE_PARSE_FAILED without content snippets or position keys', async () => {
    const env = await createRestoreTestEnv();
    const content = '{"format":"pharsi-backup","note":"CANARY-NOTE-7f3a",';
    env.filePicker.setNextOutcome(pickerOutcome(content, 'CANARY-FILE-parse.json'));
    const parseFailure = await env.container.restore.pickAndValidateBackup();
    if (parseFailure.ok) throw new Error('expected parse failure');
    expect(parseFailure.error).toMatchObject({
      kind: 'failure',
      code: IncidentCode.RESTORE_PARSE_FAILED,
    });
    if (parseFailure.error.kind !== 'failure') throw new Error('expected failure');
    expect(parseFailure.error.context.phase).toBe('parse');
    expect(parseFailure.error.context.reason).toBe('parse');
    expect(parseFailure.error.context).not.toHaveProperty('position');
    expectSafeContext(parseFailure.error.context);

    env.filePicker.setNextOutcome({
      ok: false,
      error: createPlatformFailure({
        code: IncidentCode.RESTORE_PARSE_FAILED,
        context: { phase: 'parse', reason: 'utf8', fileSizeBytes: 3 },
      }),
      cleanupFailed: false,
    });
    const utf8Failure = await env.container.restore.pickAndValidateBackup();
    if (utf8Failure.ok) throw new Error('expected utf8 failure');
    if (utf8Failure.error.kind !== 'failure') throw new Error('expected failure');
    expect(utf8Failure.error.code).toBe(IncidentCode.RESTORE_PARSE_FAILED);
    expect(utf8Failure.error.context).toMatchObject({
      phase: 'parse',
      reason: 'utf8',
      fileSizeBytes: 3,
    });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(2);
    const logsText = JSON.stringify(logs);
    expect(logsText).not.toContain('CANARY-NOTE-7f3a');
    expect(logsText).not.toContain('CANARY-FILE-parse');
    env.cleanup();
  });

  it('rejects a newer formatVersion before validation with RESTORE_UNSUPPORTED_VERSION', async () => {
    const env = await createRestoreTestEnv();
    const fixture = makeBackupFixture();
    fixture.formatVersion = 3;
    env.filePicker.setNextOutcome(pickerOutcome(backupContent(fixture), 'future.json'));
    const result = await env.container.restore.pickAndValidateBackup();
    if (result.ok) throw new Error('expected unsupported version');
    expect(result.error).toMatchObject({
      kind: 'failure',
      code: IncidentCode.RESTORE_UNSUPPORTED_VERSION,
    });
    if (result.error.kind !== 'failure') throw new Error('expected failure');
    expect(result.error.context).toMatchObject({
      phase: 'version_check',
      reason: 'unsupported_version',
      formatVersion: 3,
      expectedFormatVersion: 2,
    });
    expectSafeContext(result.error.context);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]?.code).toBe(IncidentCode.RESTORE_UNSUPPORTED_VERSION);
    env.cleanup();
  });

  it('validates and restores a v1 backup with an empty watched-app list', async () => {
    const env = await createRestoreTestEnv();
    const fixture = makeV1BackupFixture();
    env.filePicker.setNextOutcome(pickerOutcome(backupContent(fixture), 'v1.json'));
    const picked = await env.container.restore.pickAndValidateBackup();
    if (!picked.ok) throw new Error('expected v1 valid backup');
    expect(picked.value.backup.formatVersion).toBe(1);
    expect(picked.value.backup.data.settings.captureSources).toEqual([]);

    await seedOldData(env);
    const outcome = await env.container.restore.applyRestore(
      picked.value.backup,
      picked.value.pickedDisplayName,
    );
    expect(outcome.outcome).toBe('restored');
    if (outcome.outcome !== 'restored') throw new Error('expected v1 restore success');
    const sources = await getCaptureConfig(outcome.container.database);
    if (!sources.ok) throw new Error('capture config query failed');
    expect(sources.value.sourcePackages).toEqual([]);
    const restored = await getEntryById(outcome.container.database, uuid(200));
    if (!restored.ok) throw new Error('entry query failed');
    expect(restored.value).not.toBeNull();
    env.cleanup();
  });

  it('rejects invalid v2 captureSources with allowlisted reason/path and no value leakage', async () => {
    const cases: readonly {
      readonly label: string;
      readonly mutate: (fixture: ReturnType<typeof makeBackupFixture>) => void;
      readonly canary?: string;
    }[] = [
      {
        label: 'missing key',
        mutate: (fixture) => {
          delete fixture.data.settings.captureSources;
        },
      },
      {
        label: 'unsorted array',
        mutate: (fixture) => {
          fixture.data.settings.captureSources = ['com.example.wallet', 'com.example.bank'];
        },
      },
      {
        label: 'duplicate entries',
        mutate: (fixture) => {
          fixture.data.settings.captureSources = ['com.example.bank', 'com.example.bank'];
        },
      },
      {
        label: 'invalid package',
        mutate: (fixture) => {
          fixture.data.settings.captureSources = ['CANARY-BAD-PACKAGE'];
        },
        canary: 'CANARY-BAD-PACKAGE',
      },
      {
        label: 'own package',
        mutate: (fixture) => {
          fixture.data.settings.captureSources = ['com.pharsi.app'];
        },
      },
      {
        label: 'more than 100 sources',
        mutate: (fixture) => {
          fixture.data.settings.captureSources = Array.from(
            { length: 101 },
            (_, index) => `com.example.app${String(index).padStart(3, '0')}`,
          );
        },
      },
    ];
    for (const testCase of cases) {
      const env = await createRestoreTestEnv();
      const fixture = makeBackupFixture();
      testCase.mutate(fixture);
      env.filePicker.setNextOutcome(pickerOutcome(backupContent(fixture), 'bad-sources.json'));
      const result = await env.container.restore.pickAndValidateBackup();
      if (result.ok) throw new Error(`expected validation failure: ${testCase.label}`);
      expect(result.error).toMatchObject({
        kind: 'failure',
        code: IncidentCode.RESTORE_VALIDATION_FAILED,
      });
      if (result.error.kind !== 'failure') throw new Error('expected failure');
      expect(result.error.context.reason).toBe('invalid_settings');
      expect(result.error.context.path).toBe('data.settings.captureSources');
      expectSafeContext(result.error.context);
      const logsText = JSON.stringify(await env.logger.readLogs());
      if (testCase.canary !== undefined) expect(logsText).not.toContain(testCase.canary);
      expect(logsText).not.toContain('"com.example.wallet"');
      env.cleanup();
    }
  });

  it.each([
    {
      name: 'unknown category',
      mutate: (fixture: ReturnType<typeof makeBackupFixture>) => {
        const entry = fixture.data.entries[0];
        if (entry !== undefined) entry.categoryId = 'CANARY-MISSING-CATEGORY';
      },
      reason: 'unknown_category',
      pathPrefix: 'data.entries[0].categoryId',
    },
    {
      name: 'wrong category kind',
      mutate: (fixture: ReturnType<typeof makeBackupFixture>) => {
        const entry = fixture.data.entries[0];
        if (entry !== undefined) entry.categoryId = 'preset_income_salary';
      },
      reason: 'wrong_category_kind',
      pathPrefix: 'data.entries[0].categoryId',
    },
    {
      name: 'duplicate entry id',
      mutate: (fixture: ReturnType<typeof makeBackupFixture>) => {
        const entry = fixture.data.entries[1];
        const first = fixture.data.entries[0];
        if (entry !== undefined && first !== undefined) entry.id = first.id;
      },
      reason: 'duplicate_id',
      pathPrefix: 'data.entries[1].id',
    },
    {
      name: 'future date beyond one-day tolerance',
      mutate: (fixture: ReturnType<typeof makeBackupFixture>) => {
        const entry = fixture.data.entries[0];
        if (entry !== undefined) entry.occurredOn = '2030-01-03';
      },
      reason: 'future_date',
      pathPrefix: 'data.entries[0].occurredOn',
    },
    {
      name: 'archived category with a future non-null budget',
      mutate: (fixture: ReturnType<typeof makeBackupFixture>) => {
        fixture.data.budgetVersions.push({
          id: uuid(399),
          scope: 'category',
          categoryId: uuid(100),
          effectiveFromMonth: 203001,
          amountMinor: 5_000,
          createdAt: '2029-12-31T10:00:00.000Z',
          updatedAt: '2029-12-31T10:00:00.000Z',
        });
      },
      reason: 'archived_category_budget',
      pathPrefix: 'data.budgetVersions[2].effectiveFromMonth',
    },
    {
      name: 'note not normalised',
      mutate: (fixture: ReturnType<typeof makeBackupFixture>) => {
        const entry = fixture.data.entries[0];
        if (entry !== undefined) entry.note = ' CANARY-NOTE-7f3a';
      },
      reason: 'note_not_normalised',
      pathPrefix: 'data.entries[0].note',
    },
  ])(
    'maps validation failure ($name) to RESTORE_VALIDATION_FAILED with allowlisted reason/path and no value leakage',
    async ({ mutate, reason, pathPrefix }) => {
      const env = await createRestoreTestEnv();
      const fixture = makeBackupFixture();
      mutate(fixture);
      env.filePicker.setNextOutcome(
        pickerOutcome(backupContent(fixture), 'CANARY-FILE-validation.json'),
      );
      const result = await env.container.restore.pickAndValidateBackup();
      if (result.ok) throw new Error('expected validation failure');
      expect(result.error).toMatchObject({
        kind: 'failure',
        code: IncidentCode.RESTORE_VALIDATION_FAILED,
        operation: 'backup.restore.preview',
      });
      if (result.error.kind !== 'failure') throw new Error('expected failure');
      expect(result.error.context.reason).toBe(reason);
      expect(result.error.context.path).toBe(pathPrefix);
      expectSafeContext(result.error.context);
      expect(result.error.context).not.toHaveProperty('value');

      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(1);
      expect(logs.incidents[0]?.code).toBe(IncidentCode.RESTORE_VALIDATION_FAILED);
      const logsText = JSON.stringify(logs);
      for (const canary of [
        'CANARY-NOTE-7f3a',
        'CANARY-MISSING-CATEGORY',
        'CANARY-FILE-validation',
        'Archived Cafe',
        'lunch',
      ]) {
        expect(logsText).not.toContain(canary);
      }
      env.cleanup();
    },
  );

  it('rejects unknown JSON keys as RESTORE_VALIDATION_FAILED schema', async () => {
    const env = await createRestoreTestEnv();
    const fixture = makeBackupFixture();
    Object.assign(fixture, { unexpectedKey: 'CANARY-EXTRA' });
    env.filePicker.setNextOutcome(pickerOutcome(backupContent(fixture), 'extra.json'));
    const result = await env.container.restore.pickAndValidateBackup();
    if (result.ok) throw new Error('expected schema failure');
    if (result.error.kind !== 'failure') throw new Error('expected failure');
    expect(result.error.code).toBe(IncidentCode.RESTORE_VALIDATION_FAILED);
    expect(result.error.context.reason).toBe('schema');
    expect(result.error.context.path?.startsWith('data.')).toBe(true);
    const logsText = JSON.stringify(await env.logger.readLogs());
    expect(logsText).not.toContain('CANARY-EXTRA');
    env.cleanup();
  });

  it('maps negative or invalid picked sizes and rejected pickers to RESTORE_FILE_READ_FAILED', async () => {
    const env = await createRestoreTestEnv();
    env.filePicker.setNextOutcome({
      ok: true,
      value: { fileName: 'bad-size.json', sizeBytes: -1, content: '{}' },
      cleanupFailed: false,
    });
    const negative = await env.container.restore.pickAndValidateBackup();
    if (negative.ok) throw new Error('expected invalid size failure');
    if (negative.error.kind !== 'failure') throw new Error('expected failure');
    expect(negative.error.code).toBe(IncidentCode.RESTORE_FILE_READ_FAILED);
    expect(negative.error.context).toMatchObject({ phase: 'read', reason: 'unknown' });

    const pickSpy = jest
      .spyOn(env.filePicker, 'pickTextFile')
      .mockRejectedValueOnce(new Error('picker exploded'));
    const rejected = await env.container.restore.pickAndValidateBackup();
    pickSpy.mockRestore();
    if (rejected.ok) throw new Error('expected rejection failure');
    if (rejected.error.kind !== 'failure') throw new Error('expected failure');
    expect(rejected.error.code).toBe(IncidentCode.RESTORE_FILE_READ_FAILED);
    expect(rejected.error.context).toMatchObject({ phase: 'pick_copy', reason: 'unknown' });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(2);
    expect(logs.incidents.map((incident) => incident.code)).toEqual([
      IncidentCode.RESTORE_FILE_READ_FAILED,
      IncidentCode.RESTORE_FILE_READ_FAILED,
    ]);
    env.cleanup();
  });

  it('treats an unreadable live data probe as no current data for backup-first', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.failNextQuery(new Error('SQLITE_IOERR: disk I/O error'));
    env.filePicker.setNextOutcome(pickerOutcome(backupContent(makeBackupFixture()), 'probe.json'));
    const result = await env.container.restore.pickAndValidateBackup();
    if (!result.ok) throw new Error('expected preview despite probe failure');
    expect(result.value.hasCurrentDataToBackUp).toBe(false);
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
    env.cleanup();
  });

  it('prepareRestoreFromPickedFile validates without picking and creates one incident on failure', async () => {
    const env = await createRestoreTestEnv();
    const valid = pickedFromFixture(makeBackupFixture(), 'direct.json');
    const okResult = await env.container.restore.prepareRestoreFromPickedFile(valid);
    if (!okResult.ok) throw new Error('expected direct validation success');
    expect(okResult.value.preview.entryCount).toBe(2);
    expect(env.filePicker.requests).toHaveLength(0);

    const fixture = makeBackupFixture();
    fixture.formatVersion = 9;
    const bad = pickedFromFixture(fixture, 'direct-bad.json');
    const badResult = await env.container.restore.prepareRestoreFromPickedFile(bad);
    if (badResult.ok) throw new Error('expected unsupported version');
    expect(badResult.error.kind).toBe('failure');
    if (badResult.error.kind !== 'failure') throw new Error('expected failure');
    expect(badResult.error.code).toBe(IncidentCode.RESTORE_UNSUPPORTED_VERSION);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    env.cleanup();
  });
});

describe('restore service apply success (data, temp files + sql.js)', () => {
  it('replaces live data, writes restored settings and last-backup fields, cleans up, and reconciles without prompting', async () => {
    const env = await createRestoreTestEnv({ permission: 'undetermined' });
    await seedOldData(env);
    const validated = validateFixture(makeBackupFixture());
    const pickedName = `\u0007my\nbackup ${'z'.repeat(300)}.json`;
    const outcome = await env.container.restore.applyRestore(validated, pickedName, {
      kind: 'open',
      database: env.liveOpened,
    });
    expect(outcome.outcome).toBe('restored');
    if (outcome.outcome !== 'restored') throw new Error('expected restore success');

    const storedName = sanitizePickedDisplayName(pickedName);
    expect(storedName.length).toBeLessThanOrEqual(255);
    expect(Array.from(storedName)).toHaveLength(255);
    expect(storedName).not.toMatch(/[\u0000-\u001F\u007F-\u009F]/u);

    const newContainer: ServiceContainer = outcome.container;
    expect(outcome.settings.themeMode).toBe('dark');
    expect(outcome.reminder?.ok).toBe(true);
    if (outcome.reminder?.ok === true) {
      expect(outcome.reminder.value).toMatchObject({
        kind: 'pausedPermission',
        permissionStatus: 'undetermined',
      });
    }
    expect(env.scheduler.calls).toContain('listScheduledReminders');
    expect(env.scheduler.calls).not.toContain('requestPermission');

    const settings = await getSettings(newContainer.database);
    if (!settings.ok || settings.value === null) throw new Error('missing restored settings');
    expect(settings.value).toMatchObject({
      themeMode: 'dark',
      reminderEnabled: true,
      reminderHour: 8,
      reminderMinute: 30,
      onboardingCompletedAt: '2030-01-01T10:00:00.000Z',
      trackingStartedOn: '2029-12-20',
      lastBackupAt: '2029-12-31T10:00:00.000Z',
      lastBackupFileName: storedName,
      createdAt: '2030-01-01T10:00:00.000Z',
      updatedAt: '2030-01-01T10:00:00.000Z',
    });

    const oldEntry = await getEntryById(newContainer.database, uuid(500));
    if (!oldEntry.ok) throw new Error('old entry query failed');
    expect(oldEntry.value).toBeNull();
    const restoredEntry = await getEntryById(newContainer.database, uuid(200));
    if (!restoredEntry.ok) throw new Error('restored entry query failed');
    expect(restoredEntry.value).toMatchObject({
      id: uuid(200),
      amountMinor: 25_000,
      note: 'lunch',
      occurredOn: '2029-12-30',
    });
    const categories = await listCategories(newContainer.database);
    if (!categories.ok) throw new Error('categories query failed');
    expect(categories.value).toHaveLength(3);
    expect(categories.value.find((category) => category.id === uuid(100))).toMatchObject({
      name: 'Archived Cafe',
      nameKey: 'archived cafe',
      isArchived: true,
    });
    const budgets = await listBudgetVersionsForExport(newContainer.database);
    if (!budgets.ok) throw new Error('budgets query failed');
    expect(budgets.value).toHaveLength(2);
    expect(budgets.value.map((version) => version.targetKey).sort()).toEqual([
      'overall',
      'preset_expense_food_drink',
    ]);

    const sources = await getCaptureConfig(newContainer.database);
    if (!sources.ok) throw new Error('capture config query failed');
    expect(sources.value.sourcePackages).toEqual(['com.example.bank', 'com.example.wallet']);
    const sourceRows = await newContainer.database.select().from(captureSources).all();
    expect(
      sourceRows
        .map((row) => ({ packageName: row.packageName, addedAt: row.addedAt }))
        .sort((a, b) => (a.packageName < b.packageName ? -1 : 1)),
    ).toEqual([
      { packageName: 'com.example.bank', addedAt: '2030-01-01T10:00:00.000Z' },
      { packageName: 'com.example.wallet', addedAt: '2030-01-01T10:00:00.000Z' },
    ]);

    expect(await dbFileNames(env.store)).toEqual([databaseFileName()]);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.some(
        (trace) =>
          trace.operation === 'backup.restore' &&
          trace.event === 'operation' &&
          trace.outcome === 'ok',
      ),
    ).toBe(true);
    const logsText = JSON.stringify(logs);
    expect(logsText).not.toContain(storedName);
    expect(logsText).not.toContain('zzzzz');
    env.cleanup();
  });

  it('keeps exportedAt when it is in the past and clamps future exportedAt to restore start', async () => {
    const env = await createRestoreTestEnv();
    await env.container.restore.applyRestore(validateFixture(makeBackupFixture()), 'past.json');
    const pastFixture = makeBackupFixture();
    pastFixture.exportedAt = '2029-12-31T10:00:00.000Z';
    const pastValidated = validateFixture(pastFixture);
    // Fresh env because the first restore left a new container.
    env.cleanup();

    const pastEnv = await createRestoreTestEnv();
    const pastOutcome = await pastEnv.container.restore.applyRestore(pastValidated, 'past.json');
    if (pastOutcome.outcome !== 'restored') throw new Error('expected past restore');
    const pastSettings = await getSettings(pastOutcome.container.database);
    if (!pastSettings.ok || pastSettings.value === null) throw new Error('missing settings');
    expect(pastSettings.value.lastBackupAt).toBe('2029-12-31T10:00:00.000Z');
    pastEnv.cleanup();

    const futureEnv = await createRestoreTestEnv();
    const futureFixture = makeBackupFixture();
    futureFixture.exportedAt = '2030-01-01T12:00:00.000Z';
    const futureOutcome = await futureEnv.container.restore.applyRestore(
      validateFixture(futureFixture),
      'future.json',
    );
    if (futureOutcome.outcome !== 'restored') throw new Error('expected future restore');
    const futureSettings = await getSettings(futureOutcome.container.database);
    if (!futureSettings.ok || futureSettings.value === null) throw new Error('missing settings');
    expect(futureSettings.value.lastBackupAt).toBe('2030-01-01T10:00:00.000Z');
    futureEnv.cleanup();
  });

  it('does not undo restore when reminder reconcile fails', async () => {
    const env = await createRestoreTestEnv();
    env.scheduler.failNext('listScheduledReminders');
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'reminder-fail.json',
    );
    expect(outcome.outcome).toBe('restored');
    if (outcome.outcome !== 'restored') throw new Error('expected restore success');
    expect(outcome.reminder?.ok).toBe(false);
    if (outcome.reminder !== null && !outcome.reminder.ok) {
      expect(outcome.reminder.error.kind).toBe('failure');
      if (outcome.reminder.error.kind === 'failure') {
        expect(outcome.reminder.error.code).toBe(IncidentCode.REMINDER_STATE_CHECK_FAILED);
      }
    }
    const entry = await getEntryById(outcome.container.database, uuid(200));
    if (!entry.ok) throw new Error('entry query failed');
    expect(entry.value).not.toBeNull();
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.REMINDER_STATE_CHECK_FAILED,
      operation: 'reminder.reconcile',
    });
    expect(logs.incidents[0]?.context).toMatchObject({
      source: 'restore',
      trigger: 'restore_complete',
    });
    env.cleanup();
  });

  it('schedules restored reminder without prompting when permission is granted', async () => {
    const env = await createRestoreTestEnv({ permission: 'granted' });
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'granted.json',
    );
    if (outcome.outcome !== 'restored') throw new Error('expected restore success');
    expect(outcome.reminder?.ok).toBe(true);
    expect(env.scheduler.calls).not.toContain('requestPermission');
    expect(env.scheduler.scheduled).toHaveLength(1);
    expect(env.scheduler.scheduled[0]).toMatchObject({ hour: 8, minute: 30 });
    env.cleanup();
  });

  it('archives stale .old files aside and deletes stale, current-old, and prior rollback files only on commit', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    const staleOld = new Uint8Array([9, 9, 9]);
    const priorRollback = new Uint8Array([7, 7, 7]);
    await env.store.writeBytes(DATABASE_PATHS.old, staleOld);
    await env.store.writeBytes(
      appPath('document', 'database', 'pharsi.db.rollback.prior-attempt'),
      priorRollback,
    );
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'commit-cleanup.json',
    );
    expect(outcome.outcome).toBe('restored');
    expect(await dbFileNames(env.store)).toEqual([databaseFileName()]);
    expect(
      env.store.moves.some(
        (move) =>
          move.from.segments.join('/').endsWith('pharsi.db.old') &&
          move.to.segments.join('/').includes('pharsi.db.rollback.'),
      ),
    ).toBe(true);
    const deletedNames = env.store.deletes.map((pathValue) => pathValue.segments.join('/'));
    expect(deletedNames.some((name) => name.endsWith('pharsi.db.rollback.prior-attempt'))).toBe(
      true,
    );
    expect(deletedNames.some((name) => name.endsWith('pharsi.db.old'))).toBe(true);
    env.cleanup();
  });
});

describe('restore failure injection leaves the old database usable and visible', () => {
  async function expectOldUsable(env: RestoreTestEnv, container?: ServiceContainer): Promise<void> {
    const target = container ?? env.container;
    const oldEntry = await getEntryById(target.database, uuid(500));
    if (!oldEntry.ok) throw new Error('old entry query failed');
    expect(oldEntry.value).toMatchObject({ id: uuid(500), amountMinor: 12_300, note: 'old entry' });
    const restoredEntry = await getEntryById(target.database, uuid(200));
    if (!restoredEntry.ok) throw new Error('restored entry query failed');
    expect(restoredEntry.value).toBeNull();
    const settings = await getSettings(target.database);
    if (!settings.ok || settings.value === null) throw new Error('missing old settings');
    expect(settings.value.themeMode).toBe('system');
    expect(settings.value.trackingStartedOn).toBe('2030-01-01');
    const oldSources = await getCaptureConfig(target.database);
    if (!oldSources.ok) throw new Error('old capture config query failed');
    expect(oldSources.value.sourcePackages).toEqual(['com.example.old']);
  }

  it('staging open failure returns RESTORE_STAGING_FAILED and keeps live data', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.failNextOpenStaging();
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'stage-open.json',
    );
    expect(outcome.outcome).toBe('failed');
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure).toMatchObject({
      code: IncidentCode.RESTORE_STAGING_FAILED,
      operation: 'backup.restore',
    });
    expect(outcome.failure.context.phase).toBe('stage');
    expectSafeContext(outcome.failure.context);
    expect(outcome.recovery.kind).toBe('unchanged');
    await expectOldUsable(env);
    expect(await dbFileNames(env.store)).toEqual([]);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    env.cleanup();
  });

  it('staging migration failure cleans staging and leaves live untouched', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.wrapNextStagingConnection({
      onExec(sql) {
        if (sql.includes('CREATE TABLE')) throw new Error('SQLITE_ERROR: migration failure');
      },
    });
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'stage-migrate.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_STAGING_FAILED);
    expect(outcome.failure.context.phase).toBe('stage');
    expect(outcome.recovery.kind).toBe('unchanged');
    await expectOldUsable(env);
    expect(await dbFileNames(env.store)).toEqual([]);
    env.cleanup();
  });

  it('staging insert failure rolls back and leaks no financial canaries in logs', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.wrapNextStagingConnection({
      onRun(sql) {
        if (sql.startsWith('INSERT INTO entries')) {
          throw new Error('SQLITE_CONSTRAINT: CHECK constraint failed: entries');
        }
      },
    });
    const fixture = makeBackupFixture();
    const entry = fixture.data.entries[0];
    if (entry !== undefined) {
      entry.note = 'CANARY-NOTE-7f3a';
    }
    const category = fixture.data.categories[0];
    if (category !== undefined) {
      category.name = 'Canary Cafe';
    }
    const outcome = await env.container.restore.applyRestore(
      validateFixture(fixture),
      'CANARY-PICKED-apply-name.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_STAGING_FAILED);
    expect(outcome.failure.context).toMatchObject({ phase: 'stage', reason: 'constraint' });
    expectSafeContext(outcome.failure.context);
    expect(outcome.recovery.kind).toBe('unchanged');
    await expectOldUsable(env);
    expect(await dbFileNames(env.store)).toEqual([]);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    const logsText = JSON.stringify(logs);
    for (const canary of [
      'CANARY-NOTE-7f3a',
      'Canary Cafe',
      'CANARY-PICKED-apply-name',
      '25000',
      '2029-12-30',
    ]) {
      expect(logsText).not.toContain(canary);
    }
    env.cleanup();
  });

  it('staging count verification failure reports expected/actual counts and cleans staging', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.wrapNextStagingConnection({
      onQuery(sql, _params, rows) {
        if (sql.includes('COUNT(*) AS count FROM entries')) return [{ count: 0 }];
        return rows;
      },
    });
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'stage-count.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_STAGING_FAILED);
    expect(outcome.failure.context).toMatchObject({
      phase: 'verify',
      expectedCount: 2,
      actualCount: 0,
    });
    expectSafeContext(outcome.failure.context);
    await expectOldUsable(env);
    expect(await dbFileNames(env.store)).toEqual([]);
    env.cleanup();
  });

  it('staging count verification includes capture sources and reports expected/actual counts', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.wrapNextStagingConnection({
      onQuery(sql, _params, rows) {
        if (sql.includes('COUNT(*) AS count FROM capture_sources')) return [{ count: 1 }];
        return rows;
      },
    });
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'stage-capture-count.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_STAGING_FAILED);
    expect(outcome.failure.context).toMatchObject({
      phase: 'verify',
      expectedCount: 2,
      actualCount: 1,
    });
    expectSafeContext(outcome.failure.context);
    await expectOldUsable(env);
    expect(await dbFileNames(env.store)).toEqual([]);
    env.cleanup();
  });

  it('staging close failure returns RESTORE_STAGING_FAILED and removes the staging file', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.failNextCloseStaging();
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'stage-close.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_STAGING_FAILED);
    expect(outcome.recovery.kind).toBe('unchanged');
    await expectOldUsable(env);
    expect(await dbFileNames(env.store)).toEqual([]);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    env.cleanup();
  });

  it('checkpoint failure aborts before touching live files or WAL/SHM', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    const wal = new Uint8Array([1, 1, 1, 1]);
    const shm = new Uint8Array([2, 2, 2, 2]);
    await env.store.writeBytes(DATABASE_PATHS.liveWal, wal);
    await env.store.writeBytes(DATABASE_PATHS.liveShm, shm);
    const movesBefore = env.store.moves.length;
    env.opener.failNextCheckpoint();
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'checkpoint-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_SWAP_FAILED);
    expect(outcome.failure.context).toMatchObject({ phase: 'checkpoint' });
    expect(outcome.recovery.kind).toBe('unchanged');
    expect(env.store.moves.length).toBe(movesBefore);
    const walAfter = await env.store.readBytes(DATABASE_PATHS.liveWal);
    const shmAfter = await env.store.readBytes(DATABASE_PATHS.liveShm);
    if (!walAfter.ok || !shmAfter.ok || walAfter.value === null || shmAfter.value === null) {
      throw new Error('missing wal/shm');
    }
    expect(Array.from(walAfter.value)).toEqual([1, 1, 1, 1]);
    expect(Array.from(shmAfter.value)).toEqual([2, 2, 2, 2]);
    await expectOldUsable(env);
    expect(await dbFileNames(env.store)).toEqual(['pharsi.db-shm', 'pharsi.db-wal']);
    env.cleanup();
  });

  it('close live failure aborts with RESTORE_SWAP_FAILED phase checkpoint/step close_live', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.failNextCloseLive();
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'close-live-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_SWAP_FAILED);
    expect(outcome.failure.context).toMatchObject({
      phase: 'checkpoint',
      step: 'close_live',
    });
    expectSafeContext(outcome.failure.context);
    expect(outcome.recovery.kind).toBe('unchanged');
    await expectOldUsable(env);
    expect(await dbFileNames(env.store)).toEqual([]);
    env.cleanup();
  });

  it('swap old rename failure undoes nothing, reopens the old live DB, and cleans staging', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    const wal = new Uint8Array([3, 3, 3]);
    const shm = new Uint8Array([4, 4, 4]);
    await env.store.writeBytes(DATABASE_PATHS.liveWal, wal);
    await env.store.writeBytes(DATABASE_PATHS.liveShm, shm);
    env.store.failNextMove(
      (from, to) =>
        from.segments.join('/').endsWith('pharsi.db') &&
        to.segments.join('/').endsWith('pharsi.db.old'),
    );
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'swap-old-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_SWAP_FAILED);
    expect(outcome.failure.context.phase).toBe('swap');
    expect(outcome.recovery.kind).toBe('reopened');
    if (outcome.recovery.kind !== 'reopened') throw new Error('expected reopened recovery');
    await expectOldUsable(env, outcome.recovery.container);
    expect(outcome.recovery.settings.themeMode).toBe('system');
    const walAfter = await env.store.readBytes(DATABASE_PATHS.liveWal);
    const shmAfter = await env.store.readBytes(DATABASE_PATHS.liveShm);
    if (!walAfter.ok || !shmAfter.ok || walAfter.value === null || shmAfter.value === null) {
      throw new Error('missing wal/shm');
    }
    expect(Array.from(walAfter.value)).toEqual([3, 3, 3]);
    expect(Array.from(shmAfter.value)).toEqual([4, 4, 4]);
    const names = await dbFileNames(env.store);
    expect(names).toEqual(['pharsi.db', 'pharsi.db-shm', 'pharsi.db-wal']);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.RESTORE_SWAP_FAILED,
      operation: 'backup.restore',
    });
    env.cleanup();
  });

  it('swap WAL rename failure undoes the main rename and preserves WAL/SHM bytes', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    const wal = new Uint8Array([5, 5, 5, 5, 5]);
    const shm = new Uint8Array([6, 6, 6, 6, 6]);
    await env.store.writeBytes(DATABASE_PATHS.liveWal, wal);
    await env.store.writeBytes(DATABASE_PATHS.liveShm, shm);
    env.store.failNextMove(
      (from, to) =>
        from.segments.join('/').endsWith('pharsi.db-wal') &&
        to.segments.join('/').endsWith('pharsi.db.old-wal'),
    );
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'swap-wal-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_SWAP_FAILED);
    expect(outcome.failure.context.phase).toBe('swap');
    expect(outcome.recovery.kind).toBe('reopened');
    if (outcome.recovery.kind !== 'reopened') throw new Error('expected reopened');
    await expectOldUsable(env, outcome.recovery.container);
    const walAfter = await env.store.readBytes(DATABASE_PATHS.liveWal);
    const shmAfter = await env.store.readBytes(DATABASE_PATHS.liveShm);
    if (!walAfter.ok || !shmAfter.ok || walAfter.value === null || shmAfter.value === null) {
      throw new Error('missing wal/shm');
    }
    expect(Array.from(walAfter.value)).toEqual([5, 5, 5, 5, 5]);
    expect(Array.from(shmAfter.value)).toEqual([6, 6, 6, 6, 6]);
    expect(await dbFileNames(env.store)).toEqual(['pharsi.db', 'pharsi.db-shm', 'pharsi.db-wal']);
    env.cleanup();
  });

  it('swap staging rename failure undoes renames and restores archived stale .old files', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    const staleOld = new Uint8Array([8, 8, 8]);
    await env.store.writeBytes(DATABASE_PATHS.old, staleOld);
    env.store.failNextMove(
      (from, to) =>
        (from.segments[from.segments.length - 1] ?? '').startsWith('pharsi.restore.') &&
        (to.segments[to.segments.length - 1] ?? '') === 'pharsi.db',
    );
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'swap-new-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_SWAP_FAILED);
    expect(outcome.failure.context.phase).toBe('swap');
    expect(outcome.recovery.kind).toBe('reopened');
    if (outcome.recovery.kind !== 'reopened') throw new Error('expected reopened');
    await expectOldUsable(env, outcome.recovery.container);
    const names = await dbFileNames(env.store);
    expect(names).toEqual(['pharsi.db', 'pharsi.db.old']);
    const staleAfter = await env.store.readBytes(DATABASE_PATHS.old);
    if (!staleAfter.ok || staleAfter.value === null) throw new Error('missing stale old');
    expect(Array.from(staleAfter.value)).toEqual([8, 8, 8]);
    env.cleanup();
  });

  it('verify reopen failure rolls back, moves the failed new DB aside, and reopens the old DB', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.failNextOpenLive();
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'verify-reopen-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_VERIFY_FAILED);
    expect(outcome.failure.context.phase).toBe('reopen');
    expect(outcome.recovery.kind).toBe('reopened');
    if (outcome.recovery.kind !== 'reopened') throw new Error('expected reopened');
    await expectOldUsable(env, outcome.recovery.container);
    const names = await dbFileNames(env.store);
    expect(names).toContain('pharsi.db');
    expect(names.some((name) => name.startsWith('pharsi.failed-restore.'))).toBe(true);
    expect(names.some((name) => name.endsWith('.old'))).toBe(false);
    expect(names.some((name) => name.startsWith('pharsi.restore.'))).toBe(false);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.RESTORE_VERIFY_FAILED,
      operation: 'backup.restore',
    });
    env.cleanup();
  });

  it('verify count mismatch where count query fails reports expected/actual counts and rolls back', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.wrapNextLiveConnection({
      onQuery(sql, _params, rows) {
        if (sql.includes('COUNT(*) AS count FROM entries')) return [{ count: 1 }];
        return rows;
      },
    });
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'verify-count-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_VERIFY_FAILED);
    expect(outcome.failure.context).toMatchObject({
      phase: 'verify',
      expectedCount: 2,
      actualCount: 1,
    });
    expectSafeContext(outcome.failure.context);
    expect(outcome.recovery.kind).toBe('reopened');
    if (outcome.recovery.kind !== 'reopened') throw new Error('expected reopened');
    await expectOldUsable(env, outcome.recovery.container);
    expect(await dbFileNames(env.store)).toContain('pharsi.db');
    env.cleanup();
  });

  it('verify capture source count mismatch reports expected/actual counts and rolls back', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.wrapNextLiveConnection({
      onQuery(sql, _params, rows) {
        if (sql.includes('COUNT(*) AS count FROM capture_sources')) return [{ count: 1 }];
        return rows;
      },
    });
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'verify-capture-count-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_VERIFY_FAILED);
    expect(outcome.failure.context).toMatchObject({
      phase: 'verify',
      expectedCount: 2,
      actualCount: 1,
    });
    expectSafeContext(outcome.failure.context);
    expect(outcome.recovery.kind).toBe('reopened');
    if (outcome.recovery.kind !== 'reopened') throw new Error('expected reopened');
    await expectOldUsable(env, outcome.recovery.container);
    env.cleanup();
  });

  it('verify rollback failure keeps .old files and reports recovery-required', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.failNextOpenLive();
    env.store.failNextMove(
      (from, to) =>
        from.segments.join('/').endsWith('pharsi.db.old') &&
        to.segments.join('/').endsWith('pharsi.db'),
    );
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'verify-rollback-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_VERIFY_FAILED);
    expect(outcome.recovery.kind).toBe('recovery');
    const names = await dbFileNames(env.store);
    expect(names).toContain('pharsi.db.old');
    expect(names.some((name) => name.startsWith('pharsi.restore.'))).toBe(false);
    const oldFile = await env.store.readBytes(DATABASE_PATHS.old);
    if (!oldFile.ok || oldFile.value === null) throw new Error('old db file was deleted');
    const oldSettings = await readDbFileSettings(oldFile.value);
    expect(oldSettings).not.toBeNull();
    expect(oldSettings?.['theme_mode']).toBe('system');
    env.cleanup();
  });

  it('restores WAL/SHM bytes and retained stale files on verify rollback', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    const wal = new Uint8Array([9, 8, 7, 6]);
    const shm = new Uint8Array([5, 4, 3, 2]);
    await env.store.writeBytes(DATABASE_PATHS.liveWal, wal);
    await env.store.writeBytes(DATABASE_PATHS.liveShm, shm);
    await env.store.writeBytes(
      appPath('document', 'database', 'pharsi.db.rollback.earlier'),
      new Uint8Array([1, 2]),
    );
    env.opener.failNextOpenLive();
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'wal-preserve.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_VERIFY_FAILED);
    expect(outcome.recovery.kind).toBe('reopened');
    if (outcome.recovery.kind !== 'reopened') throw new Error('expected reopened');
    await expectOldUsable(env, outcome.recovery.container);
    const walAfter = await env.store.readBytes(DATABASE_PATHS.liveWal);
    const shmAfter = await env.store.readBytes(DATABASE_PATHS.liveShm);
    if (!walAfter.ok || !shmAfter.ok || walAfter.value === null || shmAfter.value === null) {
      throw new Error('WAL/SHM were not restored');
    }
    expect(Array.from(walAfter.value)).toEqual([9, 8, 7, 6]);
    expect(Array.from(shmAfter.value)).toEqual([5, 4, 3, 2]);
    const names = await dbFileNames(env.store);
    expect(names).toContain('pharsi.db.rollback.earlier');
    expect(names.some((name) => name.endsWith('.old-wal'))).toBe(false);
    expect(names.some((name) => name.endsWith('.old-shm'))).toBe(false);
    expect(
      env.store.moves.some(
        (move) =>
          move.from.segments.join('/').endsWith('pharsi.db-wal') &&
          move.to.segments.join('/').endsWith('pharsi.db.old-wal'),
      ),
    ).toBe(true);
    env.cleanup();
  });

  it('staging foreign key failure returns RESTORE_STAGING_FAILED with constraint context', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.wrapNextStagingConnection({
      onQuery(sql, _params, rows) {
        if (sql === 'PRAGMA foreign_key_check') return [{ table: 'entries', rowid: 1 }];
        return rows;
      },
    });
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'stage-fk.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_STAGING_FAILED);
    expect(outcome.failure.context).toMatchObject({
      phase: 'verify',
      reason: 'constraint',
      actualCount: 1,
    });
    await expectOldUsable(env);
    expect(await dbFileNames(env.store)).toEqual([]);
    env.cleanup();
  });

  it('staging integrity failure and query throw map to RESTORE_STAGING_FAILED', async () => {
    const envIntegrity = await createRestoreTestEnv();
    await seedOldData(envIntegrity);
    envIntegrity.opener.wrapNextStagingConnection({
      onQuery(sql, _params, rows) {
        if (sql === 'PRAGMA integrity_check') return [{ integrity_check: 'corrupt' }];
        return rows;
      },
    });
    const integrityOutcome = await envIntegrity.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'stage-integrity.json',
    );
    if (integrityOutcome.outcome !== 'failed') throw new Error('expected failure');
    expect(integrityOutcome.failure.code).toBe(IncidentCode.RESTORE_STAGING_FAILED);
    expect(integrityOutcome.failure.context).toMatchObject({ phase: 'verify', reason: 'unknown' });
    await expectOldUsable(envIntegrity);
    envIntegrity.cleanup();

    const envThrow = await createRestoreTestEnv();
    await seedOldData(envThrow);
    envThrow.opener.wrapNextStagingConnection({
      onQuery(sql, _params, rows) {
        if (sql === 'PRAGMA integrity_check') throw new Error('SQLITE_IOERR: disk I/O error');
        return rows;
      },
    });
    const throwOutcome = await envThrow.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'stage-throw.json',
    );
    if (throwOutcome.outcome !== 'failed') throw new Error('expected failure');
    expect(throwOutcome.failure.code).toBe(IncidentCode.RESTORE_STAGING_FAILED);
    expect(throwOutcome.failure.context.phase).toBe('verify');
    await expectOldUsable(envThrow);
    envThrow.cleanup();
  });

  it('emits a cleanup trace when staging cleanup fails after a staging error', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.wrapNextStagingConnection({
      onRun(sql) {
        if (sql.startsWith('INSERT INTO entries')) throw new Error('SQLITE_CONSTRAINT: failed');
      },
    });
    jest.spyOn(env.opener, 'removeDatabaseFile').mockRejectedValueOnce(new Error('cleanup boom'));
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'stage-cleanup-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_STAGING_FAILED);
    const logs = await env.logger.readLogs();
    expect(
      logs.traces.some(
        (trace) =>
          trace.operation === 'backup.restore' &&
          trace.event === 'step' &&
          trace.context.step === 'cleanup_temp',
      ),
    ).toBe(true);
    env.cleanup();
  });

  it('verify settings tracking mismatch rolls back and verifies counts query errors roll back', async () => {
    const envSettings = await createRestoreTestEnv();
    await seedOldData(envSettings);
    envSettings.opener.wrapNextLiveConnection({
      onQuery(sql, _params, rows) {
        if (sql.includes('FROM app_settings WHERE id = 1')) {
          const first = rows[0];
          if (first !== undefined) return [{ ...first, trackingStartedOn: '2029-12-21' }];
        }
        return rows;
      },
    });
    const settingsOutcome = await envSettings.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'verify-settings.json',
    );
    if (settingsOutcome.outcome !== 'failed') throw new Error('expected failure');
    expect(settingsOutcome.failure.code).toBe(IncidentCode.RESTORE_VERIFY_FAILED);
    expect(settingsOutcome.failure.context).toMatchObject({
      phase: 'verify',
      reason: 'invalid_settings',
    });
    expect(settingsOutcome.recovery.kind).toBe('reopened');
    if (settingsOutcome.recovery.kind === 'reopened') {
      await expectOldUsable(envSettings, settingsOutcome.recovery.container);
    }
    envSettings.cleanup();

    const envThrow = await createRestoreTestEnv();
    await seedOldData(envThrow);
    envThrow.opener.wrapNextLiveConnection({
      onQuery(sql, _params, rows) {
        if (sql.includes('COUNT(*) AS count FROM entries')) throw new Error('query boom');
        return rows;
      },
    });
    const throwOutcome = await envThrow.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'verify-query-throw.json',
    );
    if (throwOutcome.outcome !== 'failed') throw new Error('expected failure');
    expect(throwOutcome.failure.code).toBe(IncidentCode.RESTORE_VERIFY_FAILED);
    expect(throwOutcome.failure.context.phase).toBe('verify');
    envThrow.cleanup();
  });

  it('verify failure when reopening the new DB cannot open falls back cleanly', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.opener.wrapNextLiveConnection({
      onExec(sql) {
        if (sql === 'PRAGMA foreign_keys = ON') throw new Error('SQLITE_ERROR: pragma failed');
      },
    });
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'verify-open-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_VERIFY_FAILED);
    expect(outcome.failure.context.phase).toBe('verify');
    expect(outcome.recovery.kind).toBe('reopened');
    if (outcome.recovery.kind === 'reopened') {
      await expectOldUsable(env, outcome.recovery.container);
    }
    env.cleanup();
  });

  it('reports recovery-required when reopening the old DB fails after a rolled-back verify failure', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    const openFailure = createPlatformFailure({
      code: IncidentCode.DB_OPEN_FAILED,
      context: { phase: 'open', reason: 'unavailable' },
    });
    const openSpy = jest.spyOn(env.opener, 'openLive');
    openSpy.mockResolvedValueOnce(err(openFailure));
    openSpy.mockResolvedValueOnce(err(openFailure));
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'reopen-both-fail.json',
    );
    openSpy.mockRestore();
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_VERIFY_FAILED);
    expect(outcome.recovery.kind).toBe('recovery');
    env.cleanup();
  });

  it('staging failure keeps live data when the old live DB cannot be opened during swap failure recovery', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.store.failNextMove(
      (from, to) =>
        from.segments.join('/').endsWith('pharsi.db') &&
        to.segments.join('/').endsWith('pharsi.db.old'),
    );
    jest.spyOn(env.opener, 'openLive').mockResolvedValueOnce(
      err(
        createPlatformFailure({
          code: IncidentCode.DB_OPEN_FAILED,
          context: { phase: 'open', reason: 'unavailable' },
        }),
      ),
    );
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'swap-reopen-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_SWAP_FAILED);
    expect(outcome.recovery.kind).toBe('recovery');
    env.cleanup();
  });

  it('emits a cleanup trace only when commit cleanup fails after a successful restore', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    jest.spyOn(env.store, 'listDirectory').mockResolvedValueOnce(
      err(
        createPlatformFailure({
          code: IncidentCode.UNEXPECTED_ERROR,
          context: { phase: 'read', reason: 'os_error' },
        }),
      ),
    );
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'commit-cleanup-trace.json',
    );
    expect(outcome.outcome).toBe('restored');
    const logs = await env.logger.readLogs();
    expect(
      logs.traces.some(
        (trace) =>
          trace.operation === 'backup.restore' &&
          trace.event === 'step' &&
          trace.context.step === 'cleanup_temp',
      ),
    ).toBe(true);
    env.cleanup();
  });

  it('emits a cleanup trace when deleting old files reports failure after commit', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    const deleteSpy = jest.spyOn(env.store, 'delete');
    deleteSpy.mockResolvedValueOnce(
      err(
        createPlatformFailure({
          code: IncidentCode.UNEXPECTED_ERROR,
          context: { phase: 'cleanup', reason: 'os_error' },
        }),
      ),
    );
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'commit-delete-trace.json',
    );
    expect(outcome.outcome).toBe('restored');
    deleteSpy.mockRestore();
    const logs = await env.logger.readLogs();
    expect(
      logs.traces.some(
        (trace) =>
          trace.operation === 'backup.restore' &&
          trace.event === 'step' &&
          trace.context.step === 'cleanup_temp',
      ),
    ).toBe(true);
    env.cleanup();
  });

  it('aborts without touching live data when staging cleanup throws after swap failure', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.store.failNextMove(
      (from, to) =>
        from.segments[from.segments.length - 1]?.startsWith('pharsi.restore.') === true &&
        to.segments[to.segments.length - 1] === 'pharsi.db',
    );
    jest.spyOn(env.opener, 'removeDatabaseFile').mockRejectedValueOnce(new Error('cleanup boom'));
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'swap-cleanup-throw.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_SWAP_FAILED);
    env.cleanup();
  });

  it('swap cleanup still reports failure when staging file is already missing', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    env.store.failNextMove(
      (from, to) =>
        from.segments[from.segments.length - 1]?.startsWith('pharsi.restore.') === true &&
        to.segments[to.segments.length - 1] === 'pharsi.db',
    );
    const removeSpy = jest.spyOn(env.opener, 'removeDatabaseFile').mockResolvedValueOnce(
      err(
        createPlatformFailure({
          code: IncidentCode.RESTORE_STAGING_FAILED,
          context: { phase: 'cleanup', reason: 'unavailable' },
        }),
      ),
    );
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'swap-cleanup-fail.json',
    );
    removeSpy.mockRestore();
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_SWAP_FAILED);
    const logs = await env.logger.readLogs();
    expect(logs.traces.some((trace) => trace.context.step === 'cleanup_temp')).toBe(true);
    env.cleanup();
  });

  it('keeps stale .old and prior rollback files (not deleted) when a later phase fails', async () => {
    const env = await createRestoreTestEnv();
    await seedOldData(env);
    const stale = new Uint8Array([4, 4, 4]);
    const prior = new Uint8Array([6, 6, 6]);
    await env.store.writeBytes(DATABASE_PATHS.old, stale);
    const priorPath = appPath('document', 'database', 'pharsi.db.rollback.prior');
    await env.store.writeBytes(priorPath, prior);
    env.store.failNextMove(
      (from, to) =>
        (from.segments[from.segments.length - 1] ?? '').startsWith('pharsi.restore.') &&
        (to.segments[to.segments.length - 1] ?? '') === 'pharsi.db',
    );
    const outcome = await env.container.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'retain-stale.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_SWAP_FAILED);
    const staleAfter = await env.store.readBytes(DATABASE_PATHS.old);
    const priorAfter = await env.store.readBytes(priorPath);
    if (!staleAfter.ok || staleAfter.value === null) throw new Error('stale old deleted');
    if (!priorAfter.ok || priorAfter.value === null) throw new Error('prior rollback deleted');
    expect(Array.from(staleAfter.value)).toEqual([4, 4, 4]);
    expect(Array.from(priorAfter.value)).toEqual([6, 6, 6]);
    env.cleanup();
  });
});

describe('restore from Recovery with unusable live database', () => {
  it.each(['corrupt', 'absent'] as const)(
    'restores successfully from a %s live database file',
    async (liveFile) => {
      const env = await createRecoveryRestoreEnv({ liveFile });
      env.filePicker.setNextOutcome(
        pickerOutcome(backupContent(makeBackupFixture()), 'recovery.json'),
      );
      const picked = await env.restore.pickAndValidateBackup({ source: 'recovery' });
      if (!picked.ok) throw new Error('expected valid recovery preview');
      expect(picked.value.hasCurrentDataToBackUp).toBe(false);
      const outcome = await env.restore.applyRestore(
        picked.value.backup,
        picked.value.pickedDisplayName,
      );
      expect(outcome.outcome).toBe('restored');
      if (outcome.outcome !== 'restored') throw new Error('expected recovery restore');
      const settings = await getSettings(outcome.container.database);
      if (!settings.ok || settings.value === null) throw new Error('missing settings');
      expect(settings.value.themeMode).toBe('dark');
      expect(settings.value.onboardingCompletedAt).toBe('2030-01-01T10:00:00.000Z');
      expect(settings.value.trackingStartedOn).toBe('2029-12-20');
      expect(settings.value.lastBackupFileName).toBe('recovery.json');
      const entry = await getEntryById(outcome.container.database, uuid(200));
      if (!entry.ok) throw new Error('entry query failed');
      expect(entry.value).not.toBeNull();
      expect((await env.logger.readLogs()).incidents).toHaveLength(0);
      const names = await dbFileNames(env.store);
      expect(names).toEqual([databaseFileName()]);
      expect(env.scheduler.calls).not.toContain('requestPermission');
      env.cleanup();
    },
  );

  it('keeps Recovery unchanged when verify fails and rolls back to the unusable files', async () => {
    const env = await createRecoveryRestoreEnv({ liveFile: 'corrupt' });
    env.opener.failNextOpenLive();
    const outcome = await env.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'recovery-verify-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_VERIFY_FAILED);
    expect(outcome.recovery.kind).toBe('unchanged');
    const liveBytes = await env.store.readBytes(DATABASE_PATHS.live);
    if (!liveBytes.ok || liveBytes.value === null) throw new Error('corrupt live lost');
    expect(Array.from(liveBytes.value)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const names = await dbFileNames(env.store);
    expect(names.some((name) => name.startsWith('pharsi.failed-restore.'))).toBe(true);
    env.cleanup();
  });

  it('returns a failure without touching the live path when staging fails during recovery', async () => {
    const env = await createRecoveryRestoreEnv({ liveFile: 'corrupt' });
    env.opener.failNextOpenStaging();
    const outcome = await env.restore.applyRestore(
      validateFixture(makeBackupFixture()),
      'recovery-fail.json',
    );
    if (outcome.outcome !== 'failed') throw new Error('expected failure');
    expect(outcome.failure.code).toBe(IncidentCode.RESTORE_STAGING_FAILED);
    expect(outcome.recovery.kind).toBe('unchanged');
    const names = await dbFileNames(env.store);
    expect(names).toEqual([databaseFileName()]);
    const liveBytes = await env.store.readBytes(DATABASE_PATHS.live);
    if (!liveBytes.ok || liveBytes.value === null) throw new Error('corrupt live lost');
    expect(Array.from(liveBytes.value)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    env.cleanup();
  });
});

describe('restore preview context helper', () => {
  it('hasCurrentDataToBackUp ignores categories and settings when no entries or budgets exist', async () => {
    const env = await createRestoreTestEnv();
    const fixture = makeBackupFixture();
    env.filePicker.setNextOutcome(pickerOutcome(backupContent(fixture)));
    const result = await env.container.restore.pickAndValidateBackup();
    if (!result.ok) throw new Error('expected preview');
    expect(result.value.hasCurrentDataToBackUp).toBe(false);
    env.cleanup();
  });
});
