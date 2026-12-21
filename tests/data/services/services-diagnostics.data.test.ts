import { diagnosticsDocumentSchema, type DiagnosticsDocument } from '@/core/diagnostics-export';
import { mappedFailure, runOperation } from '@/core/operations';
import { IncidentCode, type SafeContext } from '@/domain/errors';
import { err } from '@/domain/result';
import { getSettings } from '@/db/repositories/settings-repo';
import { createAppBootstrapper } from '@/services/app-bootstrap';
import {
  createFakeAppInfo,
  createFakeClock,
  createFakeFileExporter,
  createFakeFilePicker,
  createFakeIdGenerator,
  createFakeMessageCapturePort,
  createFakeNotificationScheduler,
  createFakeSqliteOpener,
  createMemoryFileStore,
} from '@/testing/platform-fakes';
import { createPlatformFailure } from '@/platform/contracts';
import { createServiceEnv, createTestLogger, serviceFailure } from './helpers';

describe('diagnostics service (data, real sql.js + fakes)', () => {
  it('probes real DB/settings state, exports a strict golden document, and keeps financial canaries out of logs and export', async () => {
    const env = await createServiceEnv();
    try {
      const onboarding = await env.services.settings.completeOnboarding({
        themeMode: 'dark',
        reminderEnabled: true,
        reminderHour: 21,
        reminderMinute: 0,
      });
      if (!onboarding.ok) throw new Error('onboarding seed failed');
      env.scheduler.scheduled = [{ id: 'n1', hour: 21, minute: 0, kind: 'daily_check_in' }];
      const savedBackup = await env.services.settings.updateLastBackupInfo({
        lastBackupAt: '2030-01-01T10:00:00.000Z',
        lastBackupFileName: 'owner-backup-label.json',
        source: 'settings',
        trigger: 'mutation',
      });
      if (!savedBackup.ok) throw new Error('backup metadata seed failed');

      const created = await env.services.entries.createEntry({
        kind: 'expense',
        amountMinor: 48_392_100,
        categoryId: 'preset_expense_food_drink',
        note: 'canary-note-7f3a',
        occurredOn: '2030-01-01',
        source: 'add',
      });
      if (!created.ok) throw new Error('entry seed failed');

      env.filePicker.setNextOutcome({
        ok: true,
        value: {
          fileName: 'not-a-backup.json',
          sizeBytes: 40,
          content: '{"note":"pharsi-canary-not-a-backup"}',
        },
        cleanupFailed: false,
      });
      const restore = await env.services.restore.pickAndValidateBackup({
        source: 'backup',
        trigger: 'mutation',
      });
      const restoreFailure = serviceFailure(restore);
      expect(restoreFailure).toMatchObject({
        code: IncidentCode.RESTORE_VALIDATION_FAILED,
        operation: 'backup.restore.preview',
      });

      const before = await getSettings(env.db);
      if (!before.ok || before.value === null) throw new Error('missing settings');
      const exported = await env.services.diagnostics.exportDiagnostics({
        source: 'diagnostics',
        trigger: 'mutation',
      });
      if (!exported.ok)
        throw new Error(`diagnostics export failed: ${serviceFailure(exported).code}`);
      expect(exported.value).toEqual({
        outcome: 'saved',
        fileName: 'pharsi-diagnostics-20300101-154500.json',
      });

      const request = env.fileExporter.requests[env.fileExporter.requests.length - 1];
      if (request === undefined) throw new Error('missing diagnostics export request');
      expect(request.fileName).toBe('pharsi-diagnostics-20300101-154500.json');
      expect(request.mimeType).toBe('application/json');
      expect(request.failureCode).toBe(IncidentCode.DIAGNOSTICS_EXPORT_FAILED);
      expect(request.verify?.(request.content)).toBe(true);
      expect(request.content.startsWith('\uFEFF')).toBe(false);
      expect(request.content.endsWith('\n')).toBe(true);

      const parsed: unknown = JSON.parse(request.content);
      const validated = diagnosticsDocumentSchema.safeParse(parsed);
      expect(validated.success).toBe(true);
      const document = parsed as DiagnosticsDocument;
      expect(document.state.database).toEqual({
        status: 'ok',
        schemaVersion: 2,
        integrityCheck: 'ok',
      });
      expect(document.state.onboardingCompleted).toBe(true);
      expect(document.state.themeMode).toBe('dark');
      expect(document.state.reminder).toEqual({
        preferenceEnabled: true,
        hour: 21,
        minute: 0,
        permissionStatus: 'granted',
        scheduledCount: 1,
        matchingSchedule: true,
      });
      expect(document.state.backup).toEqual({
        lastBackupAt: '2030-01-01T10:00:00.000Z',
        lastBackupFileName: 'owner-backup-label.json',
        lastBackupAgeDays: 0,
        stale: false,
      });
      expect(document.state.log).toMatchObject({
        writeStatus: 'ok',
        readStatus: 'ok',
        filesPresent: 1,
        unwrittenIncidents: 0,
        unreadableLines: 0,
      });
      expect(document.incidents.map((incident) => incident.code)).toEqual([
        IncidentCode.RESTORE_VALIDATION_FAILED,
      ]);
      expect(document.incidents[0]).toMatchObject({
        operation: 'backup.restore.preview',
        correlationId: restoreFailure.correlationId,
        appVersion: '1.0.0',
        buildNumber: 1,
        androidApiLevel: 35,
      });
      expect(document.incidents[0]?.context).toBeDefined();
      expect(document.trace.some((trace) => trace.operation === 'entry.create')).toBe(true);
      expect(document.limits.coverage).toContain('Native Android crashes');

      const canaries = [
        '483921',
        'Rs 4,83,921',
        'canary-note-7f3a',
        'Food & Drink',
        'not-a-backup.json',
        'pharsi-canary-not-a-backup',
      ];
      const logContent = [...env.sink.files.values()].join('\n');
      for (const canary of canaries) {
        expect(request.content).not.toContain(canary);
        expect(logContent).not.toContain(canary);
      }
      expect(logContent).not.toContain('owner-backup-label.json');
      expect(request.content).toContain('owner-backup-label.json');

      const after = await getSettings(env.db);
      if (!after.ok || after.value === null) throw new Error('missing settings after export');
      expect(after.value.lastBackupAt).toBe(before.value.lastBackupAt);
      expect(after.value.lastBackupFileName).toBe(before.value.lastBackupFileName);
      expect(after.value.updatedAt).toBe(before.value.updatedAt);

      const snapshot = await env.services.diagnostics.listIncidents({
        source: 'diagnostics',
        trigger: 'screen_load',
      });
      if (!snapshot.ok) throw new Error('expected diagnostics list');
      expect(snapshot.value.totalIncidentCount).toBe(1);
      expect(snapshot.value.incidents[0]?.incident.code).toBe(
        IncidentCode.RESTORE_VALIDATION_FAILED,
      );
      expect(snapshot.value.incidents[0]?.traces.length).toBeGreaterThan(0);
      expect(snapshot.value.logHealth).toMatchObject({
        writeStatus: 'ok',
        readStatus: 'ok',
        unwrittenIncidents: 0,
      });
    } finally {
      env.close();
    }
  });

  it('exports capture failures with only allowlisted context and drops capture canaries', async () => {
    const env = await createServiceEnv();
    try {
      const result = await runOperation(
        {
          logger: env.logger,
          now: () => env.clock.now(),
          newId: () => env.ids.newId(),
          operation: 'capture.consumeServiceFailures',
          source: 'capture',
          context: { phase: 'capture' },
        },
        () =>
          Promise.resolve(
            err(
              mappedFailure(IncidentCode.CAPTURE_SERVICE_FAILED, {
                phase: 'capture',
                step: 'parse_notification',
                reason: 'os_error',
                source: 'capture',
                trigger: 'app_foreground',
                packageName: 'com.canary.bank',
                sourcePackage: 'com.canary.bank',
                sourceAppLabel: 'CANARY BANK APP',
                amount: 'CANARY_AMOUNT_9182.64',
                notificationText: 'CANARY_PHRASE_7f3a9c2e',
              } as unknown as SafeContext),
            ),
          ),
      );
      expect(result.ok).toBe(false);

      const exported = await env.services.diagnostics.exportDiagnostics({
        source: 'capture',
        trigger: 'app_foreground',
      });
      if (!exported.ok)
        throw new Error(`diagnostics export failed: ${serviceFailure(exported).code}`);
      const request = env.fileExporter.requests[env.fileExporter.requests.length - 1];
      if (request === undefined) throw new Error('missing diagnostics export request');
      const parsed: unknown = JSON.parse(request.content);
      expect(diagnosticsDocumentSchema.safeParse(parsed).success).toBe(true);
      const document = parsed as DiagnosticsDocument;
      expect(document.incidents).toHaveLength(1);
      expect(document.incidents[0]).toMatchObject({
        code: IncidentCode.CAPTURE_SERVICE_FAILED,
        operation: 'capture.consumeServiceFailures',
        context: {
          phase: 'capture',
          step: 'parse_notification',
          reason: 'os_error',
          source: 'capture',
          trigger: 'app_foreground',
        },
      });
      expect(Object.keys(document.incidents[0]?.context ?? {}).sort()).toEqual([
        'phase',
        'reason',
        'source',
        'step',
        'trigger',
      ]);
      for (const canary of [
        'com.canary.bank',
        'CANARY BANK APP',
        'CANARY_AMOUNT_9182.64',
        'CANARY_PHRASE_7f3a9c2e',
      ]) {
        expect(request.content).not.toContain(canary);
      }
    } finally {
      env.close();
    }
  });

  it('exports diagnostics from Recovery with database unavailable and the fatal startup incident', async () => {
    const clock = createFakeClock('2030-01-01T10:00:00.000Z', 'Asia/Kathmandu');
    const ids = createFakeIdGenerator(1);
    const { logger } = createTestLogger(clock, ids);
    const opener = createFakeSqliteOpener();
    opener.failNext(
      'openLive',
      createPlatformFailure({
        code: IncidentCode.DB_OPEN_FAILED,
        context: { phase: 'open', reason: 'unavailable' },
      }),
    );
    const fileExporter = createFakeFileExporter();
    const scheduler = createFakeNotificationScheduler({ permission: 'denied' });
    const bootstrapper = createAppBootstrapper({
      opener,
      clock,
      ids,
      logger,
      notifications: scheduler,
      messageCapture: createFakeMessageCapturePort(),
      fileExporter,
      filePicker: createFakeFilePicker(),
      fileStore: createMemoryFileStore(),
      appInfo: createFakeAppInfo(),
    });
    const boot = await bootstrapper.bootstrap();
    const failure = serviceFailure(boot);
    expect(failure).toMatchObject({
      code: IncidentCode.DB_OPEN_FAILED,
      operation: 'app.startup',
    });

    const logs = await logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.DB_OPEN_FAILED,
      correlationId: failure.correlationId,
      incidentId: failure.incidentId,
    });

    const recoveryDiagnostics = bootstrapper.createRecoveryDiagnostics();
    const list = await recoveryDiagnostics.listIncidents({ source: 'recovery' });
    if (!list.ok) throw new Error('expected recovery list');
    expect(list.value.incidents.map((entry) => entry.incident.code)).toEqual([
      IncidentCode.DB_OPEN_FAILED,
    ]);

    const exported = await recoveryDiagnostics.exportDiagnostics({
      source: 'recovery',
      trigger: 'mutation',
    });
    if (!exported.ok) throw new Error(`recovery export failed: ${serviceFailure(exported).code}`);
    expect(exported.value.outcome).toBe('saved');
    const request = fileExporter.requests[fileExporter.requests.length - 1];
    if (request === undefined) throw new Error('missing recovery diagnostics request');
    const parsed: unknown = JSON.parse(request.content);
    const validated = diagnosticsDocumentSchema.safeParse(parsed);
    expect(validated.success).toBe(true);
    const document = parsed as DiagnosticsDocument;
    expect(document.state.database).toEqual({
      status: 'unavailable',
      schemaVersion: null,
      integrityCheck: 'unavailable',
    });
    expect(document.state.onboardingCompleted).toBeNull();
    expect(document.state.themeMode).toBeNull();
    expect(document.state.reminder).toEqual({
      preferenceEnabled: null,
      hour: null,
      minute: null,
      permissionStatus: 'denied',
      scheduledCount: 0,
      matchingSchedule: null,
    });
    expect(document.state.backup).toEqual({
      lastBackupAt: null,
      lastBackupFileName: null,
      lastBackupAgeDays: null,
      stale: null,
    });
    expect(document.state.log).toMatchObject({
      writeStatus: 'ok',
      readStatus: 'ok',
      filesPresent: 1,
      unwrittenIncidents: 0,
      unreadableLines: 0,
    });
    expect(document.incidents).toHaveLength(1);
    expect(document.incidents[0]).toMatchObject({
      code: IncidentCode.DB_OPEN_FAILED,
      operation: 'app.startup',
      correlationId: failure.correlationId,
      incidentId: failure.incidentId,
    });
    expect(
      document.trace.some(
        (trace) =>
          trace.operation === 'app.startup' &&
          trace.outcome === 'failed' &&
          trace.correlationId === failure.correlationId,
      ),
    ).toBe(true);
  });
});
