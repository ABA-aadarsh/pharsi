import { backupErrorToSafeContext, validateBackup, serializeBackup } from '@/core/backup-codec';
import { buildDiagnosticsDocument, serializeDiagnosticsDocument } from '@/core/diagnostics-export';
import { createLogger } from '@/core/logger';
import { mappedFailure, runOperation } from '@/core/operations';
import { IncidentCode, type SafeContext } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { toLocalDate, type LocalDate } from '@/domain/dates';
import { BACKUP_FORMAT, BACKUP_FORMAT_VERSION } from '@/domain/backup';
import { MemoryLogStorage, createTestClock, makeIdGenerator, testUuid } from './core-test-helpers';

const TODAY = toLocalDate('2026-12-17') as LocalDate;
const FIXED_CLOCK = '2026-12-17T15:30:00.000Z';

const CANARY_AMOUNT_MINOR = 84736291;
const CANARY_AMOUNT_TEXT = '918273.64';
const CANARY_BUDGET_MINOR = 63849127;
const CANARY_NOTE = 'CANARY-NOTE-7f3a9c2e';
const CANARY_CATEGORY = 'CANARY-CATEGORY-5d8e1b42';
const CANARY_CATEGORY_ID = 'canary-cat-id-91b2';
const CANARY_HISTORICAL_DATE = '2019-08-27';
const CANARY_BACKUP_TEXT = 'CANARY-BACKUP-9e2d';
const CANARIES = [
  String(CANARY_AMOUNT_MINOR),
  CANARY_AMOUNT_TEXT,
  String(CANARY_BUDGET_MINOR),
  CANARY_NOTE,
  CANARY_CATEGORY,
  CANARY_CATEGORY_ID,
  CANARY_HISTORICAL_DATE,
  CANARY_BACKUP_TEXT,
];

function expectNoCanaries(serialized: string): void {
  for (const canary of CANARIES) {
    expect(serialized).not.toContain(canary);
  }
}

function canaryBackupWithInvalidNote() {
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    exportedAt: '2026-12-17T15:30:00.000Z',
    appVersion: '1.0.0',
    buildNumber: 1,
    data: {
      settings: {
        themeMode: 'system',
        reminderEnabled: true,
        reminderHour: 21,
        reminderMinute: 0,
        trackingStartedOn: '2026-12-17',
        captureSources: [] as string[],
      },
      categories: [
        {
          id: 'preset_expense_food_drink',
          kind: 'expense',
          name: 'Food & Drink',
          iconKey: 'utensils',
          colorKey: 'orange',
          sortOrder: 0,
          isArchived: false,
          archivedAt: null,
          createdOn: '2026-12-17',
          createdAt: FIXED_CLOCK,
          updatedAt: FIXED_CLOCK,
        },
        {
          id: 'preset_income_salary',
          kind: 'income',
          name: 'Salary',
          iconKey: 'briefcase',
          colorKey: 'blue',
          sortOrder: 0,
          isArchived: false,
          archivedAt: null,
          createdOn: '2026-12-17',
          createdAt: FIXED_CLOCK,
          updatedAt: FIXED_CLOCK,
        },
      ],
      entries: [
        {
          id: testUuid(700),
          kind: 'expense',
          amountMinor: CANARY_AMOUNT_MINOR,
          categoryId: 'preset_expense_food_drink',
          note: ` ${CANARY_NOTE}`,
          occurredOn: CANARY_HISTORICAL_DATE,
          createdAt: FIXED_CLOCK,
          updatedAt: FIXED_CLOCK,
        },
      ],
      budgetVersions: [
        {
          id: testUuid(701),
          scope: 'overall',
          categoryId: null,
          effectiveFromMonth: 202612,
          amountMinor: CANARY_BUDGET_MINOR,
          createdAt: FIXED_CLOCK,
          updatedAt: FIXED_CLOCK,
        },
      ],
    },
  };
}

describe('core canary privacy suite', () => {
  it('never leaks financial canaries into backup validation errors or serialization', () => {
    const result = validateBackup(canaryBackupWithInvalidNote(), { today: TODAY });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('validation');
      if (result.error.kind === 'validation') {
        expect(result.error.reason).toBe('note_not_normalised');
      }
      expectNoCanaries(JSON.stringify(result.error));
      expectNoCanaries(result.error.message);
      expectNoCanaries(JSON.stringify(backupErrorToSafeContext(result.error)));
    }

    // A valid backup with canary content is a file export, never a log record.
    const validBackup = canaryBackupWithInvalidNote();
    const firstEntry = validBackup.data.entries[0];
    if (firstEntry === undefined) throw new Error('missing canary entry');
    firstEntry.note = CANARY_NOTE;
    const validated = validateBackup(validBackup, { today: TODAY });
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      const text = serializeBackup(validated.value);
      expect(text).toContain(CANARY_NOTE);
      expect(text).toContain(String(CANARY_AMOUNT_MINOR));
    }
  });

  it('keeps canaries out of log files, incidents, and diagnostics for representative failures', async () => {
    const storage = new MemoryLogStorage();
    const clock = createTestClock(FIXED_CLOCK);
    const ids = makeIdGenerator(1);
    const logger = createLogger({
      storage,
      now: clock.now,
      newId: ids,
      appVersion: '1.0.0',
      buildNumber: 1,
      androidApiLevel: 35,
    });
    const env = { logger, now: clock.now, newId: ids };

    // DB write failure with hostile extra context keys.
    const dbResult = await runOperation(
      {
        ...env,
        operation: 'entry.create',
        source: 'add',
        context: { phase: 'write' },
      },
      () =>
        Promise.resolve(
          err(
            mappedFailure(IncidentCode.DB_WRITE_FAILED, {
              phase: 'write',
              reason: 'constraint',
              note: CANARY_NOTE,
              amountMinor: CANARY_AMOUNT_MINOR,
              categoryName: CANARY_CATEGORY,
              occurredOn: CANARY_HISTORICAL_DATE,
            } as unknown as SafeContext),
          ),
        ),
    );
    expect(dbResult.ok).toBe(false);

    // Backup failure with canary-laden safe context attempt.
    const backupResult = await runOperation(
      {
        ...env,
        operation: 'backup.export',
        source: 'backup',
        context: {
          phase: 'temp_write',
          note: CANARY_BACKUP_TEXT,
          amountMinor: CANARY_BUDGET_MINOR,
        } as unknown as SafeContext,
      },
      () =>
        Promise.resolve(
          err(
            mappedFailure(IncidentCode.BACKUP_WRITE_FAILED, {
              phase: 'system_copy',
              note: CANARY_NOTE,
            } as unknown as SafeContext),
          ),
        ),
    );
    expect(backupResult.ok).toBe(false);

    // Restore validation failure derived from a backup with canary values.
    const invalidBackup = validateBackup(canaryBackupWithInvalidNote(), { today: TODAY });
    expect(invalidBackup.ok).toBe(false);
    const restoreResult = await runOperation(
      { ...env, operation: 'backup.restore.preview', source: 'restore' },
      () => {
        if (invalidBackup.ok) return Promise.resolve(ok('unexpected'));
        const context = backupErrorToSafeContext(invalidBackup.error);
        return Promise.resolve(err(mappedFailure(IncidentCode.RESTORE_VALIDATION_FAILED, context)));
      },
    );
    expect(restoreResult.ok).toBe(false);

    // Unexpected throw whose raw message and stack first line contain canaries.
    const unexpectedResult = await runOperation(
      { ...env, operation: 'font.load', source: 'startup' },
      () => {
        throw new Error(
          `${CANARY_NOTE} ${CANARY_CATEGORY} ${CANARY_HISTORICAL_DATE} ${CANARY_AMOUNT_TEXT} ${String(CANARY_AMOUNT_MINOR)}`,
        );
      },
    );
    expect(unexpectedResult.ok).toBe(false);

    // Raw incident with hostile context keys.
    await logger.recordIncident({
      incidentId: testUuid(800),
      correlationId: testUuid(801),
      code: IncidentCode.LOG_READ_FAILED,
      operation: 'log.read',
      summary: 'Reading one or more diagnostic log files failed.',
      errorName: 'Error',
      context: {
        phase: 'read_logs',
        note: CANARY_NOTE,
        categoryId: CANARY_CATEGORY_ID,
        amountMinor: CANARY_AMOUNT_MINOR,
      },
    });

    const read = await logger.readLogs();
    const allLogText = [...storage.files.values()].join('\n');
    expect(allLogText.length).toBeGreaterThan(0);
    expectNoCanaries(allLogText);
    expectNoCanaries(JSON.stringify(read.incidents));
    expectNoCanaries(JSON.stringify(read.traces));
    expect(read.incidents.length).toBeGreaterThanOrEqual(5);
    expect(read.traces.some((trace) => trace.outcome === 'failed')).toBe(true);

    // Diagnostics export with a mixed valid/invalid log snapshot and hostile probes.
    const document = await buildDiagnosticsDocument({
      now: () => new Date(FIXED_CLOCK),
      app: () => ({
        name: 'Pharsi',
        version: '1.0.0',
        buildNumber: 1,
        packageName: 'com.pharsi.app',
        expoSdk: '58.0.0',
        reactNative: '0.88.0',
        note: CANARY_NOTE,
        amountMinor: CANARY_AMOUNT_MINOR,
      }),
      device: () => ({
        manufacturer: 'Google',
        model: 'Pixel 6',
        androidVersion: '15',
        apiLevel: 35,
        timeZone: 'UTC',
      }),
      database: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
      settings: () => ({
        onboardingCompleted: true,
        themeMode: 'system',
        reminderEnabled: true,
        reminderHour: 21,
        reminderMinute: 0,
        lastBackupAt: null,
        lastBackupFileName: null,
        note: CANARY_NOTE,
        amountMinor: CANARY_AMOUNT_MINOR,
      }),
      reminder: () => ({
        permissionStatus: 'granted',
        scheduledCount: 1,
        matchingSchedule: true,
      }),
      logs: () => ({
        ...read,
        incidents: [
          ...read.incidents,
          {
            v: 1,
            kind: 'incident',
            incidentId: testUuid(999),
            occurredAt: FIXED_CLOCK,
            code: 'FUTURE_CODE',
            operation: 'entry.create',
            correlationId: testUuid(998),
            severity: 'error',
            summary: CANARY_NOTE,
            errorName: 'Error',
            stackFrames: [],
            context: { note: CANARY_NOTE },
            appVersion: '1.0.0',
            buildNumber: 1,
            androidApiLevel: 35,
          },
          {
            v: 1,
            kind: 'trace',
            ts: FIXED_CLOCK,
            operation: 'entry.create',
            correlationId: testUuid(997),
            event: 'operation',
            outcome: 'ok',
            durationMs: 1,
            context: { note: CANARY_NOTE, amountMinor: CANARY_AMOUNT_MINOR },
          },
        ],
      }),
    });
    const diagnosticsText = serializeDiagnosticsDocument(document);
    expectNoCanaries(diagnosticsText);
    expect(diagnosticsText).not.toContain('"amountMinor"');
    expect(diagnosticsText).not.toContain('"note"');
    expect(diagnosticsText).not.toContain('"categoryId"');
    // Logs read status degrades because invalid records were skipped, but export succeeds.
    expect(document.state.log.unreadableLines).toBeGreaterThanOrEqual(2);
  });

  it('keeps capture canaries out of backup errors, logs, and diagnostics export', async () => {
    const canaryPackage = 'com.canary.bank';
    const canaryLabel = 'CANARY_BANK_LABEL_42';
    const canaryAmount = 'CANARY_AMOUNT_9182.64';
    const canaryPhrase = 'CANARY_PHRASE_7f3a9c2e';
    const canaryText = 'CANARY_NOTIFICATION_TEXT_5d8e';
    const canaryInvalidPackage = 'CANARY-BAD-PACKAGE';
    const captureCanaries = [
      canaryPackage,
      canaryLabel,
      canaryAmount,
      canaryPhrase,
      canaryText,
      canaryInvalidPackage,
    ];

    // Backup validation rejects unsafe capture sources without echoing values.
    const invalidBackup = structuredClone(canaryBackupWithInvalidNote());
    invalidBackup.data.entries = [];
    invalidBackup.data.settings.captureSources = [canaryInvalidPackage];
    const backupResult = validateBackup(invalidBackup, { today: TODAY });
    expect(backupResult.ok).toBe(false);
    if (!backupResult.ok) {
      expect(backupResult.error.kind).toBe('validation');
      if (backupResult.error.kind === 'validation') {
        expect(backupResult.error.reason).toBe('invalid_settings');
        expect(backupResult.error.path).toBe('data.settings.captureSources');
      }
      const serializedError = JSON.stringify(backupResult.error);
      for (const canary of captureCanaries) expect(serializedError).not.toContain(canary);
      const contextText = JSON.stringify(backupErrorToSafeContext(backupResult.error));
      for (const canary of captureCanaries) expect(contextText).not.toContain(canary);
    }

    const storage = new MemoryLogStorage();
    const clock = createTestClock(FIXED_CLOCK);
    const ids = makeIdGenerator(1);
    const logger = createLogger({
      storage,
      now: clock.now,
      newId: ids,
      appVersion: '1.1.0',
      buildNumber: 3,
      androidApiLevel: 35,
    });
    const env = { logger, now: clock.now, newId: ids };

    const failures = [
      {
        operation: 'capture.getSettings' as const,
        code: IncidentCode.CAPTURE_STATUS_CHECK_FAILED,
        context: { phase: 'capture', step: 'read_config', reason: 'unavailable' },
      },
      {
        operation: 'capture.listInstalledApps' as const,
        code: IncidentCode.CAPTURE_APPS_LIST_FAILED,
        context: { phase: 'capture', step: 'list_apps', reason: 'unavailable' },
      },
      {
        operation: 'capture.syncConfig' as const,
        code: IncidentCode.CAPTURE_SYNC_FAILED,
        context: { phase: 'capture', step: 'config_sync', reason: 'unavailable' },
      },
      {
        operation: 'capture.takeCapture' as const,
        code: IncidentCode.CAPTURE_READ_FAILED,
        context: { phase: 'capture', step: 'take_capture', reason: 'os_error' },
      },
      {
        operation: 'capture.consumeServiceFailures' as const,
        code: IncidentCode.CAPTURE_SERVICE_FAILED,
        context: { phase: 'capture', step: 'parse_notification', reason: 'unknown' },
      },
    ] as const;

    for (const failure of failures) {
      const result = await runOperation(
        {
          ...env,
          operation: failure.operation,
          source: 'capture',
          context: failure.context,
        },
        () =>
          Promise.resolve(
            err(
              mappedFailure(failure.code, {
                ...failure.context,
                packageName: canaryPackage,
                sourcePackage: canaryPackage,
                sourceAppLabel: canaryLabel,
                appLabel: canaryLabel,
                amountMinor: 918264,
                amount: canaryAmount,
                phrase: canaryPhrase,
                notificationText: canaryText,
                title: canaryText,
                body: canaryText,
              } as unknown as SafeContext),
            ),
          ),
      );
      expect(result.ok).toBe(false);
    }

    // A raw incident with capture codes and hostile keys is also sanitized.
    await logger.recordIncident({
      incidentId: testUuid(900),
      correlationId: testUuid(901),
      code: IncidentCode.CAPTURE_SERVICE_FAILED,
      operation: 'capture.consumeServiceFailures',
      summary:
        'The notification listener caught an error while handling one or more notifications.',
      errorName: 'Error',
      context: {
        phase: 'capture',
        step: 'store_pending',
        reason: 'constraint',
        packageName: canaryPackage,
        appLabel: canaryLabel,
        amount: canaryAmount,
        phrase: canaryPhrase,
        notificationText: canaryText,
      },
    });

    const read = await logger.readLogs();
    const allLogText = [...storage.files.values()].join('\n');
    expect(read.incidents.length).toBeGreaterThanOrEqual(failures.length);
    for (const canary of captureCanaries) {
      expect(allLogText).not.toContain(canary);
      expect(JSON.stringify(read)).not.toContain(canary);
    }
    for (const incident of read.incidents) {
      expect(incident.context).not.toHaveProperty('packageName');
      expect(incident.context).not.toHaveProperty('sourcePackage');
      expect(incident.context).not.toHaveProperty('sourceAppLabel');
      expect(incident.context).not.toHaveProperty('appLabel');
      expect(incident.context).not.toHaveProperty('amountMinor');
      expect(incident.context).not.toHaveProperty('amount');
      expect(incident.context).not.toHaveProperty('phrase');
      expect(incident.context).not.toHaveProperty('notificationText');
      expect(incident.context).not.toHaveProperty('title');
      expect(incident.context).not.toHaveProperty('body');
    }
    expect(read.traces.every((trace) => trace.context.source === 'capture')).toBe(true);

    const document = await buildDiagnosticsDocument({
      now: () => new Date(FIXED_CLOCK),
      app: () => ({
        name: 'Pharsi',
        version: '1.1.0',
        buildNumber: 3,
        packageName: 'com.pharsi.app',
        expoSdk: '58.0.0',
        reactNative: '0.88.0',
      }),
      device: () => ({
        manufacturer: 'Google',
        model: 'Pixel 6',
        androidVersion: '15',
        apiLevel: 35,
        timeZone: 'UTC',
      }),
      database: () => ({ status: 'ok', schemaVersion: 2, integrityCheck: 'ok' }),
      settings: () => ({
        onboardingCompleted: true,
        themeMode: 'system',
        reminderEnabled: true,
        reminderHour: 21,
        reminderMinute: 0,
        lastBackupAt: null,
        lastBackupFileName: null,
      }),
      reminder: () => ({
        permissionStatus: 'granted',
        scheduledCount: 1,
        matchingSchedule: true,
      }),
      logs: () => read,
    });
    const diagnosticsText = serializeDiagnosticsDocument(document);
    for (const canary of captureCanaries) {
      expect(diagnosticsText).not.toContain(canary);
    }
    const contextKeys = document.incidents.flatMap((incident) => Object.keys(incident.context));
    for (const forbiddenKey of [
      'packageName',
      'sourcePackage',
      'sourceAppLabel',
      'appLabel',
      'amountMinor',
      'amount',
      'phrase',
      'notificationText',
      'title',
      'body',
    ]) {
      expect(contextKeys).not.toContain(forbiddenKey);
    }
    expect(
      document.incidents.some((incident) => incident.code === IncidentCode.CAPTURE_SERVICE_FAILED),
    ).toBe(true);
    expect(document.trace.some((trace) => trace.operation === 'capture.syncConfig')).toBe(true);
  });
});
