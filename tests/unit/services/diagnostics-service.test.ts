import {
  DIAGNOSTICS_LIMIT_COVERAGE,
  diagnosticsDocumentSchema,
  type DatabaseStateProbe,
  type DiagnosticsDocument,
} from '@/core/diagnostics-export';
import { createLogger, encodeLogLine, type Logger } from '@/core/logger';
import { mappedFailure, runOperation } from '@/core/operations';
import type { AppSettings } from '@/db/repositories/settings-repo';
import type { LogIncidentRecord, LogTraceRecord } from '@/domain/diagnostics';
import { IncidentCode, cancelled, type SafeContext } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import {
  createDiagnosticsService,
  buildDiagnosticsSnapshotFromLogs,
  createConnectionDatabaseProbe,
  verifyDiagnosticsExportContent,
  type DiagnosticsService,
} from '@/services/diagnostics-service';
import { getIncidentTechnicalSummary } from '@/copy/presenters';
import {
  createFakeAppInfo,
  createFakeClock,
  createFakeFileExporter,
  createFakeIdGenerator,
  createFakeNotificationScheduler,
  type FakeAppInfo,
  type FakeClock,
  type FakeFileExporter,
  type FakeNotificationScheduler,
} from '@/testing/platform-fakes';
import {
  createPlatformFailure,
  type AppInfo,
  type SqliteConnection,
  type SqliteValue,
} from '@/platform/contracts';
import { MemoryLogStorage, testUuid } from '../core/core-test-helpers';

const NOW = '2026-12-17T15:30:00.000Z';
const ZONE = 'Asia/Kathmandu';

function makeSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    id: 1,
    themeMode: 'system',
    reminderEnabled: true,
    reminderHour: 21,
    reminderMinute: 0,
    onboardingCompletedAt: null,
    trackingStartedOn: null,
    lastBackupAt: null,
    lastBackupFileName: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

interface HarnessOptions {
  readonly settings?: AppSettings | null;
  readonly appInfo?: AppInfo;
  readonly scheduler?: FakeNotificationScheduler;
  readonly exporter?: FakeFileExporter;
  readonly databaseConnection?: SqliteConnection | null;
  readonly probeDatabase?: () => DatabaseStateProbe | Promise<DatabaseStateProbe>;
  readonly storage?: MemoryLogStorage;
  readonly onFirstDegraded?: (incident: LogIncidentRecord) => void;
}

interface Harness {
  readonly clock: FakeClock;
  readonly ids: ReturnType<typeof createFakeIdGenerator>;
  readonly storage: MemoryLogStorage;
  readonly logger: Logger;
  readonly appInfo: FakeAppInfo;
  readonly scheduler: FakeNotificationScheduler;
  readonly exporter: FakeFileExporter;
  readonly service: DiagnosticsService;
  readonly setSettings: (next: AppSettings | null) => void;
  readonly logs: () => Promise<Awaited<ReturnType<Logger['readLogs']>>>;
}

function makeHarness(options: HarnessOptions = {}): Harness {
  const clock = createFakeClock(NOW, ZONE);
  const ids = createFakeIdGenerator(100);
  const storage = options.storage ?? new MemoryLogStorage();
  const logger = createLogger({
    storage,
    now: () => clock.now(),
    newId: () => ids.newId(),
    appVersion: '1.0.0',
    buildNumber: 1,
    androidApiLevel: 35,
    ...(options.onFirstDegraded !== undefined ? { onFirstDegraded: options.onFirstDegraded } : {}),
  });
  const appInfo = createFakeAppInfo();
  const scheduler = options.scheduler ?? createFakeNotificationScheduler();
  const exporter = options.exporter ?? createFakeFileExporter();
  let currentSettings: AppSettings | null =
    options.settings === undefined ? makeSettings() : options.settings;
  const service = createDiagnosticsService({
    db: null,
    clock,
    ids,
    logger,
    appInfo: options.appInfo ?? appInfo,
    notifications: scheduler,
    fileExporter: exporter,
    databaseConnection: options.databaseConnection ?? null,
    readSettings: () => {
      if (currentSettings === null) return Promise.reject(new Error('settings unavailable'));
      return Promise.resolve(currentSettings);
    },
    ...(options.probeDatabase !== undefined ? { probeDatabase: options.probeDatabase } : {}),
  });
  return {
    clock,
    ids,
    storage,
    logger,
    appInfo,
    scheduler,
    exporter,
    service,
    setSettings: (next) => {
      currentSettings = next;
    },
    logs: () => logger.readLogs(),
  };
}

async function exportDocument(harness: Harness): Promise<{
  readonly document: DiagnosticsDocument;
  readonly content: string;
  readonly fileName: string;
  readonly verify: ((text: string) => boolean) | undefined;
}> {
  const result = await harness.service.exportDiagnostics();
  expect(result.ok).toBe(true);
  if (!result.ok || result.value.outcome !== 'saved') {
    throw new Error('Expected saved diagnostics export');
  }
  const request = harness.exporter.requests[harness.exporter.requests.length - 1];
  if (request === undefined) throw new Error('Missing exporter request');
  const parsed: unknown = JSON.parse(request.content);
  const validated = diagnosticsDocumentSchema.safeParse(parsed);
  expect(validated.success).toBe(true);
  return {
    document: parsed as DiagnosticsDocument,
    content: request.content,
    fileName: result.value.fileName,
    verify: request.verify,
  };
}

describe('diagnostics service state probes and export document', () => {
  it('builds the exact golden document from successful state probes', async () => {
    const harness = makeHarness({
      settings: makeSettings({
        onboardingCompletedAt: '2026-12-16T10:00:00.000Z',
        themeMode: 'dark',
        reminderEnabled: true,
        reminderHour: 21,
        reminderMinute: 0,
        lastBackupAt: '2026-12-16T15:30:00.000Z',
        lastBackupFileName: 'pharsi-backup-20261216-211500.json',
      }),
      probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
    });
    harness.scheduler.scheduled = [
      { id: 'n1', hour: 21, minute: 0, kind: 'daily_check_in' },
      { id: 'n2', hour: 8, minute: 0, kind: null },
    ];
    const { document, content, fileName, verify } = await exportDocument(harness);
    expect(Object.keys(document)).toEqual([
      'format',
      'formatVersion',
      'generatedAt',
      'app',
      'device',
      'state',
      'incidents',
      'trace',
      'limits',
    ]);
    expect(document.format).toBe('pharsi-diagnostics');
    expect(document.formatVersion).toBe(1);
    expect(document.generatedAt).toBe(NOW);
    expect(document.app).toEqual({
      name: 'Pharsi',
      version: '1.0.0',
      buildNumber: 1,
      packageName: 'com.pharsi.app',
      expoSdk: '58.0.0',
      reactNative: '0.88.2',
    });
    expect(document.device).toEqual({
      manufacturer: 'Google',
      model: 'Pixel 6',
      androidVersion: '15',
      apiLevel: 35,
      timeZone: ZONE,
    });
    expect(document.state).toEqual({
      database: { status: 'ok', schemaVersion: 1, integrityCheck: 'ok' },
      onboardingCompleted: true,
      themeMode: 'dark',
      reminder: {
        preferenceEnabled: true,
        hour: 21,
        minute: 0,
        permissionStatus: 'granted',
        scheduledCount: 1,
        matchingSchedule: true,
      },
      backup: {
        lastBackupAt: '2026-12-16T15:30:00.000Z',
        lastBackupFileName: 'pharsi-backup-20261216-211500.json',
        lastBackupAgeDays: 1,
        stale: false,
      },
      log: {
        writeStatus: 'ok',
        readStatus: 'ok',
        filesPresent: 0,
        unwrittenIncidents: 0,
        unreadableLines: 0,
      },
    });
    expect(document.incidents).toEqual([]);
    expect(document.trace).toEqual([]);
    expect(document.limits).toEqual({ coverage: DIAGNOSTICS_LIMIT_COVERAGE });
    expect(fileName).toBe('pharsi-diagnostics-20261217-211500.json');
    expect(content.endsWith('\n')).toBe(true);
    expect(content.startsWith('\uFEFF')).toBe(false);
    expect(content).toBe(`${JSON.stringify(document, null, 2)}\n`);
    const request = harness.exporter.requests[0];
    expect(request?.mimeType).toBe('application/json');
    expect(request?.failureCode).toBe(IncidentCode.DIAGNOSTICS_EXPORT_FAILED);
    expect(verify?.(content)).toBe(true);
    expect(verify?.('not json')).toBe(false);
    expect(verify?.('[]')).toBe(false);
    expect(verify?.(JSON.stringify({ format: 'other', formatVersion: 1 }))).toBe(false);
    expect(verifyDiagnosticsExportContent(content)).toBe(true);
    expect(
      verifyDiagnosticsExportContent('{"format":"pharsi-diagnostics","formatVersion":2}'),
    ).toBe(false);

    const logs = await harness.logs();
    expect(logs.incidents).toEqual([]);
    expect(logs.traces.map((trace) => trace.event)).toEqual(['step', 'step', 'operation']);
    expect(logs.traces[0]).toMatchObject({ operation: 'diagnostics.export', outcome: 'info' });
    expect(logs.traces[1]).toMatchObject({ operation: 'diagnostics.export', outcome: 'info' });
    expect(logs.traces[2]).toMatchObject({ operation: 'diagnostics.export', outcome: 'ok' });
  });

  it('reports never-backed-up and stale backup states and preserves the sanitized display label exception', async () => {
    const harness = makeHarness({
      probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
    });
    const never = await exportDocument(harness);
    expect(never.document.state.backup).toEqual({
      lastBackupAt: null,
      lastBackupFileName: null,
      lastBackupAgeDays: null,
      stale: true,
    });

    harness.setSettings(
      makeSettings({
        lastBackupAt: '2026-12-10T06:00:00.000Z',
        lastBackupFileName: 'Owner backup (restored)\u0007.json',
      }),
    );
    const stale = await exportDocument(harness);
    expect(stale.document.state.backup).toEqual({
      lastBackupAt: '2026-12-10T06:00:00.000Z',
      lastBackupFileName: 'Owner backup (restored).json',
      lastBackupAgeDays: 7,
      stale: true,
    });
    const serializedLogs = [...harness.storage.files.values()].join('\n');
    expect(serializedLogs).not.toContain('Owner backup (restored)');
  });

  it('applies reminder preference/time/permission semantics for every schedule state', async () => {
    const scenarios = [
      {
        name: 'pref on one matching',
        enabled: true,
        scheduled: [{ id: 'a', hour: 21, minute: 0, kind: 'daily_check_in' as const }],
        permission: 'granted' as const,
        expected: { scheduledCount: 1, matchingSchedule: true, permissionStatus: 'granted' },
      },
      {
        name: 'pref on two matching',
        enabled: true,
        scheduled: [
          { id: 'a', hour: 21, minute: 0, kind: 'daily_check_in' as const },
          { id: 'b', hour: 21, minute: 0, kind: 'daily_check_in' as const },
        ],
        permission: 'granted' as const,
        expected: { scheduledCount: 2, matchingSchedule: false, permissionStatus: 'granted' },
      },
      {
        name: 'pref on wrong time',
        enabled: true,
        scheduled: [{ id: 'a', hour: 20, minute: 0, kind: 'daily_check_in' as const }],
        permission: 'denied' as const,
        expected: { scheduledCount: 1, matchingSchedule: false, permissionStatus: 'denied' },
      },
      {
        name: 'pref off zero reminders',
        enabled: false,
        scheduled: [{ id: 'a', hour: 8, minute: 0, kind: null }],
        permission: 'granted' as const,
        expected: { scheduledCount: 0, matchingSchedule: true, permissionStatus: 'granted' },
      },
      {
        name: 'pref off with reminder left',
        enabled: false,
        scheduled: [{ id: 'a', hour: 21, minute: 0, kind: 'daily_check_in' as const }],
        permission: 'undetermined' as const,
        expected: { scheduledCount: 1, matchingSchedule: false, permissionStatus: 'undetermined' },
      },
    ];
    for (const scenario of scenarios) {
      const scheduler = createFakeNotificationScheduler({ permission: scenario.permission });
      scheduler.scheduled = [...scenario.scheduled];
      const harness = makeHarness({
        settings: makeSettings({ reminderEnabled: scenario.enabled }),
        scheduler,
        probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
      });
      const { document } = await exportDocument(harness);
      expect(document.state.reminder).toMatchObject({
        preferenceEnabled: scenario.enabled,
        hour: 21,
        minute: 0,
        ...scenario.expected,
      });
    }
  });

  it('falls back to unavailable/null with a safe trace when reminder permission or schedule probes fail', async () => {
    const permissionHarness = makeHarness({
      probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
    });
    permissionHarness.scheduler.failNext('getPermissionStatus');
    const permissionDoc = await exportDocument(permissionHarness);
    expect(permissionDoc.document.state.reminder).toEqual({
      preferenceEnabled: true,
      hour: 21,
      minute: 0,
      permissionStatus: 'unavailable',
      scheduledCount: null,
      matchingSchedule: null,
    });
    expect(
      permissionDoc.document.trace.some(
        (trace) =>
          trace.event === 'step' &&
          trace.outcome === 'failed' &&
          trace.context.componentName === 'diagnostics.probe.reminder',
      ),
    ).toBe(true);
    expect(permissionDoc.document.incidents).toEqual([]);

    const listHarness = makeHarness({
      probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
    });
    listHarness.scheduler.failNext('listScheduledReminders');
    const listDoc = await exportDocument(listHarness);
    expect(listDoc.document.state.reminder).toMatchObject({
      permissionStatus: 'unavailable',
      scheduledCount: null,
      matchingSchedule: null,
    });
    expect(listDoc.document.incidents).toEqual([]);
  });

  it('falls back to null settings/backup and keeps OS reminder data when settings cannot be read', async () => {
    const harness = makeHarness({
      settings: null,
      probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
    });
    harness.scheduler.scheduled = [{ id: 'a', hour: 21, minute: 0, kind: 'daily_check_in' }];
    const { document } = await exportDocument(harness);
    expect(document.state).toMatchObject({
      onboardingCompleted: null,
      themeMode: null,
      backup: {
        lastBackupAt: null,
        lastBackupFileName: null,
        lastBackupAgeDays: null,
        stale: null,
      },
      reminder: {
        preferenceEnabled: null,
        hour: null,
        minute: null,
        permissionStatus: 'granted',
        scheduledCount: 1,
        matchingSchedule: null,
      },
    });
    expect(
      document.trace.some(
        (trace) =>
          trace.event === 'step' && trace.context.componentName === 'diagnostics.probe.settings',
      ),
    ).toBe(true);
    expect(document.incidents).toEqual([]);
  });

  it('reports database unavailable/failed/unavailable integrity states from probes without incidents', async () => {
    const unavailable = makeHarness({
      databaseConnection: null,
      settings: makeSettings(),
    });
    const first = await exportDocument(unavailable);
    expect(first.document.state.database).toEqual({
      status: 'unavailable',
      schemaVersion: null,
      integrityCheck: 'unavailable',
    });

    const failedHarness = makeHarness({
      probeDatabase: () => ({
        status: 'unavailable',
        schemaVersion: 1,
        integrityCheck: 'failed',
      }),
    });
    const second = await exportDocument(failedHarness);
    expect(second.document.state.database).toEqual({
      status: 'unavailable',
      schemaVersion: 1,
      integrityCheck: 'failed',
    });

    const throwing = makeHarness({
      probeDatabase: () => {
        throw new Error('probe exploded');
      },
    });
    const third = await exportDocument(throwing);
    expect(third.document.state.database).toEqual({
      status: 'unavailable',
      schemaVersion: null,
      integrityCheck: 'unavailable',
    });
    expect(
      third.document.trace.some(
        (trace) =>
          trace.event === 'step' &&
          trace.outcome === 'failed' &&
          trace.context.componentName === 'diagnostics.probe.database',
      ),
    ).toBe(true);
    expect(third.document.incidents).toEqual([]);
  });

  it('sanitizes connection PRAGMA database probes for ok/failed/corrupt/missing/throw cases', async () => {
    const makeConnection = (
      handler: (sql: string) => readonly Record<string, SqliteValue>[],
    ): SqliteConnection => ({
      exec: () => Promise.resolve(),
      run: () => Promise.resolve(),
      query: (sql) => Promise.resolve(handler(sql)),
      close: () => Promise.resolve(),
    });
    const okProbe = createConnectionDatabaseProbe(
      makeConnection((sql) =>
        sql.includes('user_version') ? [{ user_version: 1 }] : [{ quick_check: 'ok' }],
      ),
    );
    expect(await okProbe()).toEqual({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' });

    const corruptProbe = createConnectionDatabaseProbe(
      makeConnection((sql) =>
        sql.includes('user_version') ? [{ user_version: 4 }] : [{ quick_check: 'corrupt' }],
      ),
    );
    expect(await corruptProbe()).toEqual({
      status: 'unavailable',
      schemaVersion: 4,
      integrityCheck: 'failed',
    });

    const oddProbe = createConnectionDatabaseProbe(
      makeConnection((sql) =>
        sql.includes('user_version') ? [{ user_version: -2 }] : [{ quick_check: 7 }],
      ),
    );
    expect(await oddProbe()).toEqual({
      status: 'unavailable',
      schemaVersion: null,
      integrityCheck: 'unavailable',
    });

    const emptyProbe = createConnectionDatabaseProbe(
      makeConnection((sql) => (sql.includes('user_version') ? [] : [{ quick_check: 'ok' }])),
    );
    expect(await emptyProbe()).toEqual({
      status: 'ok',
      schemaVersion: null,
      integrityCheck: 'ok',
    });

    const throwSecond = createConnectionDatabaseProbe(
      makeConnection((sql) => {
        if (sql.includes('user_version')) return [{ user_version: 3 }];
        throw new Error('quick check failed');
      }),
    );
    expect(await throwSecond()).toEqual({
      status: 'unavailable',
      schemaVersion: 3,
      integrityCheck: 'unavailable',
    });

    const throwFirst = createConnectionDatabaseProbe(
      makeConnection(() => {
        throw new Error('no database');
      }),
    );
    expect(await throwFirst()).toEqual({
      status: 'unavailable',
      schemaVersion: null,
      integrityCheck: 'unavailable',
    });
  });

  it('falls back to unknown app/device metadata with traces when AppInfo or time zone probes fail', async () => {
    const brokenAppInfo: AppInfo = {
      get: () => {
        throw new Error('app info exploded');
      },
    };
    const harness = makeHarness({
      appInfo: brokenAppInfo,
      probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
    });
    const { document } = await exportDocument(harness);
    expect(document.app).toEqual({
      name: 'unknown',
      version: 'unknown',
      buildNumber: 0,
      packageName: 'unknown',
      expoSdk: 'unknown',
      reactNative: 'unknown',
    });
    expect(document.device).toEqual({
      manufacturer: 'unknown',
      model: 'unknown',
      androidVersion: 'unknown',
      apiLevel: 0,
      timeZone: 'unknown',
    });
    const probeFailures = document.trace
      .filter((trace) => trace.event === 'step' && trace.outcome === 'failed')
      .map((trace) => trace.context.componentName);
    expect(probeFailures).toEqual(
      expect.arrayContaining(['diagnostics.probe.app', 'diagnostics.probe.device']),
    );
    expect(document.incidents).toEqual([]);
  });
});

describe('diagnostics logs, incidents snapshot, and read health', () => {
  it('exports stored and unwritten incidents/traces with degraded log state and recovers cleanly', async () => {
    const degradedIncidents: LogIncidentRecord[] = [];
    const harness = makeHarness({
      probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
      onFirstDegraded: (incident) => degradedIncidents.push(incident),
    });
    harness.storage.failAppend = true;
    const recordResult = await harness.logger.recordIncident({
      incidentId: testUuid(500),
      correlationId: testUuid(501),
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.create',
      summary: getIncidentTechnicalSummary(IncidentCode.DB_WRITE_FAILED),
      errorName: 'Error',
      stack: 'Error: canary 483921\n    at save (src/db/write.ts:1:1)',
      context: { phase: 'write', source: 'add' },
    });
    expect(recordResult.ok).toBe(false);
    expect(degradedIncidents).toHaveLength(1);
    const degraded = await exportDocument(harness);
    expect(degraded.document.state.log).toMatchObject({
      writeStatus: 'degraded',
      filesPresent: 0,
      unreadableLines: 0,
    });
    expect(degraded.document.state.log.unwrittenIncidents).toBe(2);
    expect(degraded.document.incidents.map((incident) => incident.code)).toEqual(
      expect.arrayContaining([IncidentCode.DB_WRITE_FAILED, IncidentCode.LOG_WRITE_FAILED]),
    );
    const runningIncident = degraded.document.incidents.find(
      (incident) => incident.code === IncidentCode.DB_WRITE_FAILED,
    );
    expect(runningIncident?.correlationId).toBe(testUuid(501));
    expect(runningIncident?.operation).toBe('entry.create');
    expect(JSON.stringify(degraded.document)).not.toContain('483921');
    expect(degraded.content).not.toContain('483921');

    harness.storage.failAppend = false;
    await harness.logger.emitTrace({
      operation: 'entry.create',
      correlationId: testUuid(502),
      event: 'operation',
      outcome: 'ok',
      durationMs: 3,
      context: { phase: 'write', source: 'add' },
    });
    const recoveredLogs = await harness.logs();
    expect(recoveredLogs.writeStatus).toBe('ok');
    expect(recoveredLogs.unwrittenIncidents).toBe(0);
    expect(recoveredLogs.filesPresent).toBe(1);
    expect(
      recoveredLogs.traces.some(
        (trace) => trace.event === 'log.recovered' && trace.operation === 'log.write',
      ),
    ).toBe(true);
    const recovered = await exportDocument(harness);
    expect(recovered.document.state.log).toMatchObject({
      writeStatus: 'ok',
      unwrittenIncidents: 0,
      filesPresent: 1,
    });
  });

  it('counts corrupt and schema-invalid stored lines as unreadable partial reads without incidents', async () => {
    const harness = makeHarness({
      probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
    });
    const validTrace: LogTraceRecord = {
      v: 1,
      kind: 'trace',
      ts: '2026-12-17T15:20:00.000Z',
      operation: 'entry.create',
      correlationId: testUuid(900),
      event: 'operation',
      outcome: 'ok',
      durationMs: 5,
      context: { phase: 'write' },
    };
    harness.storage.files.set(
      0,
      [
        encodeLogLine(validTrace),
        '{"broken": true}\n',
        `${JSON.stringify({ ...validTrace, kind: 'trace', extraKey: 1 })}\n`,
      ].join(''),
    );
    const snapshotResult = await harness.service.listIncidents();
    expect(snapshotResult.ok).toBe(true);
    if (!snapshotResult.ok) return;
    expect(snapshotResult.value.logHealth).toMatchObject({
      writeStatus: 'ok',
      readStatus: 'partial',
      filesPresent: 1,
      unreadableLines: 2,
    });
    expect(snapshotResult.value.incidents).toEqual([]);
    const { document } = await exportDocument(harness);
    expect(document.state.log).toMatchObject({
      readStatus: 'partial',
      filesPresent: 1,
      unreadableLines: 2,
    });
    expect(document.incidents).toEqual([]);
    expect(document.trace.map((trace) => trace.correlationId)).toEqual(
      expect.arrayContaining([testUuid(900)]),
    );
  });

  it('records LOG_READ_FAILED and marks logs partial when stored log files cannot be read', async () => {
    const harness = makeHarness({
      probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
    });
    harness.storage.failRead = true;
    const snapshotResult = await harness.service.listIncidents();
    expect(snapshotResult.ok).toBe(true);
    if (!snapshotResult.ok) return;
    expect(snapshotResult.value.logHealth).toMatchObject({
      readStatus: 'partial',
      filesPresent: 0,
      unwrittenIncidents: 0,
    });
    expect(snapshotResult.value.logAvailable).toBe(false);
    const listedReadFailed = snapshotResult.value.incidents.find(
      (entry) => entry.incident.code === IncidentCode.LOG_READ_FAILED,
    );
    expect(listedReadFailed?.incident).toMatchObject({
      operation: 'log.read',
      context: { phase: 'read_logs', reason: 'unavailable' },
    });

    const exported = await exportDocument(harness);
    expect(exported.document.state.log).toMatchObject({
      readStatus: 'partial',
      filesPresent: 0,
    });
    expect(
      exported.document.incidents.some(
        (incident) => incident.code === IncidentCode.LOG_READ_FAILED,
      ),
    ).toBe(true);
  });

  it('returns a LOG_READ_FAILED failure result when the log reader throws', async () => {
    const harness = makeHarness({
      probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
    });
    const spy = jest
      .spyOn(harness.logger, 'readLogs')
      .mockRejectedValueOnce(new Error('reader exploded'));
    const result = await harness.service.listIncidents();
    spy.mockRestore();
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const failure = result.error;
    expect(failure.code).toBe(IncidentCode.LOG_READ_FAILED);
    expect(failure.operation).toBe('log.read');
    expect(failure.context.phase).toBe('read_logs');
    const logs = await harness.logs();
    expect(
      logs.incidents.filter((incident) => incident.code === IncidentCode.LOG_READ_FAILED),
    ).toHaveLength(1);
    expect(logs.traces.some((trace) => trace.correlationId === failure.correlationId)).toBe(true);
  });

  it('lists newest-first deduped incidents with correlation traces, latest 50, and total count', async () => {
    const harness = makeHarness({
      probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
    });
    const lines: string[] = [];
    for (let index = 0; index < 55; index += 1) {
      const occurredAt = new Date(Date.UTC(2026, 11, 17, 10, 0, 0) + index * 1000).toISOString();
      const record: LogIncidentRecord = {
        v: 1,
        kind: 'incident',
        incidentId: testUuid(1000 + index),
        occurredAt,
        code: IncidentCode.DB_QUERY_FAILED,
        operation: 'db.query',
        correlationId: testUuid(2000 + index),
        severity: 'error',
        summary: getIncidentTechnicalSummary(IncidentCode.DB_QUERY_FAILED),
        errorName: 'Error',
        stackFrames: [],
        context: { phase: 'query' },
        appVersion: '1.0.0',
        buildNumber: 1,
        androidApiLevel: 35,
      };
      lines.push(encodeLogLine(record));
      if (index === 0) {
        // Older duplicate of the newest record must be replaced by the newer copy.
        lines.push(
          encodeLogLine({
            ...record,
            incidentId: testUuid(1054),
            occurredAt: '2026-12-17T09:00:00.000Z',
          }),
        );
      }
    }
    // Traces in non-chronological file order for two correlations.
    const traceFor = (
      correlationId: string,
      ts: string,
      event: 'operation' | 'step',
      context: SafeContext,
    ): LogTraceRecord => ({
      v: 1,
      kind: 'trace',
      ts,
      operation: 'db.query',
      correlationId,
      event,
      outcome: event === 'operation' ? 'failed' : 'info',
      ...(event === 'operation' ? { durationMs: 0 } : {}),
      context,
    });
    lines.push(
      encodeLogLine(
        traceFor(testUuid(2054), '2026-12-17T10:00:55.000Z', 'operation', { phase: 'query' }),
      ),
    );
    lines.push(
      encodeLogLine(
        traceFor(testUuid(2054), '2026-12-17T10:00:54.000Z', 'step', {
          phase: 'query',
          step: 'start',
        }),
      ),
    );
    lines.push(
      encodeLogLine(
        traceFor(testUuid(2000), '2026-12-17T10:00:01.000Z', 'operation', { phase: 'query' }),
      ),
    );
    harness.storage.files.set(0, lines.join(''));

    const result = await harness.service.listIncidents({
      source: 'diagnostics',
      trigger: 'screen_load',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.totalIncidentCount).toBe(55);
    expect(result.value.incidents).toHaveLength(50);
    expect(result.value.incidents[0]?.incident.incidentId).toBe(testUuid(1054));
    expect(result.value.incidents[0]?.incident.occurredAt).toBe('2026-12-17T10:00:54.000Z');
    expect(result.value.incidents[0]?.traces.map((trace) => trace.event)).toEqual([
      'step',
      'operation',
    ]);
    expect(result.value.incidents[0]?.traces[0]?.context.step).toBe('start');
    expect(result.value.incidents[0]?.view.code).toBe(IncidentCode.DB_QUERY_FAILED);
    expect(result.value.incidents[0]?.view.title).toBeTruthy();
    const timestamps = result.value.incidents.map((entry) => entry.incident.occurredAt);
    const sorted = [...timestamps].sort((a, b) => b.localeCompare(a));
    expect(timestamps).toEqual(sorted);
  });

  it('builds snapshots from logs with dedupe/trace ordering helpers', () => {
    const incident = (index: number, occurredAt: string): LogIncidentRecord => ({
      v: 1,
      kind: 'incident',
      incidentId: testUuid(3000 + index),
      occurredAt,
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      correlationId: testUuid(4000 + index),
      severity: 'error',
      summary: getIncidentTechnicalSummary(IncidentCode.DB_QUERY_FAILED),
      errorName: 'Error',
      stackFrames: [],
      context: { phase: 'query' },
      appVersion: '1.0.0',
      buildNumber: 1,
      androidApiLevel: 35,
    });
    const traces: LogTraceRecord[] = [
      {
        v: 1,
        kind: 'trace',
        ts: '2026-12-17T10:00:02.000Z',
        operation: 'db.query',
        correlationId: testUuid(4001),
        event: 'operation',
        outcome: 'failed',
        durationMs: 0,
        context: { phase: 'query' },
      },
      {
        v: 1,
        kind: 'trace',
        ts: '2026-12-17T10:00:01.000Z',
        operation: 'db.query',
        correlationId: testUuid(4001),
        event: 'step',
        outcome: 'info',
        context: { phase: 'query', step: 'start' },
      },
    ];
    const snapshot = buildDiagnosticsSnapshotFromLogs(
      {
        incidents: [
          incident(1, '2026-12-17T10:00:01.000Z'),
          incident(1, '2026-12-17T10:00:03.000Z'),
          incident(2, '2026-12-17T10:00:02.000Z'),
        ],
        traces,
        writeStatus: 'ok',
        readStatus: 'partial',
        filesPresent: 2,
        unwrittenIncidents: 1,
        unreadableLines: 4,
        unwrittenTraces: 0,
        droppedUnwritten: 0,
        logAvailable: true,
      },
      1,
    );
    expect(snapshot.totalIncidentCount).toBe(2);
    expect(snapshot.incidents).toHaveLength(1);
    expect(snapshot.incidents[0]?.incident.occurredAt).toBe('2026-12-17T10:00:03.000Z');
    expect(snapshot.incidents[0]?.traces.map((trace) => trace.event)).toEqual([
      'step',
      'operation',
    ]);
    expect(snapshot.logHealth).toEqual({
      writeStatus: 'ok',
      readStatus: 'partial',
      filesPresent: 2,
      unwrittenIncidents: 1,
      unreadableLines: 4,
    });
    expect(snapshot.logAvailable).toBe(true);
  });
});

describe('diagnostics export failure paths, cancellation, and canaries', () => {
  it('maps save failure phases to DIAGNOSTICS_EXPORT_FAILED with one incident and matching correlation', async () => {
    const phases = ['temp_write', 'temp_verify', 'system_copy'] as const;
    for (const phase of phases) {
      const harness = makeHarness();
      harness.exporter.setNextOutcome({
        ok: false,
        error: createPlatformFailure({
          code: IncidentCode.DIAGNOSTICS_EXPORT_FAILED,
          context: { phase, reason: 'disk' },
          retryable: true,
        }),
        cleanupFailed: false,
      });
      const result = await harness.service.exportDiagnostics();
      expect(result.ok).toBe(false);
      if (result.ok || result.error.kind !== 'failure') throw new Error('expected failure');
      const failure = result.error;
      expect(failure.code).toBe(IncidentCode.DIAGNOSTICS_EXPORT_FAILED);
      expect(failure.operation).toBe('diagnostics.export');
      expect(failure.context.phase).toBe(phase);
      expect(failure.context.reason).toBe('disk');
      const logs = await harness.logs();
      expect(logs.incidents).toHaveLength(1);
      const incident = logs.incidents[0];
      expect(incident).toMatchObject({
        code: IncidentCode.DIAGNOSTICS_EXPORT_FAILED,
        operation: 'diagnostics.export',
        correlationId: failure.correlationId,
        context: { phase, reason: 'disk' },
      });
      expect(
        logs.traces.some(
          (trace) =>
            trace.correlationId === failure.correlationId &&
            trace.event === 'operation' &&
            trace.outcome === 'failed',
        ),
      ).toBe(true);
    }
  });

  it('maps a thrown exporter failure to phase write with one incident', async () => {
    const harness = makeHarness();
    jest
      .spyOn(harness.exporter, 'saveTextFile')
      .mockRejectedValueOnce(new Error('exporter exploded'));
    const result = await harness.service.exportDiagnostics();
    expect(result.ok).toBe(false);
    if (result.ok || result.error.kind !== 'failure') throw new Error('expected failure');
    expect(result.error.code).toBe(IncidentCode.DIAGNOSTICS_EXPORT_FAILED);
    expect(result.error.context.phase).toBe('write');
    const logs = await harness.logs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]?.code).toBe(IncidentCode.DIAGNOSTICS_EXPORT_FAILED);
  });

  it('traces cleanup failures without masking success or adding a second incident', async () => {
    const harness = makeHarness();
    harness.exporter.setNextOutcome({
      ok: true,
      value: { fileName: 'pharsi-diagnostics-20261217-211500.json' },
      cleanupFailed: true,
    });
    const result = await harness.service.exportDiagnostics();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.outcome).toBe('saved');
    const logs = await harness.logs();
    expect(logs.incidents).toEqual([]);
    expect(
      logs.traces.some(
        (trace) =>
          trace.event === 'step' &&
          trace.context.step === 'cleanup_temp' &&
          trace.context.phase === 'cleanup',
      ),
    ).toBe(true);

    const failedHarness = makeHarness();
    failedHarness.exporter.setNextOutcome({
      ok: false,
      error: createPlatformFailure({
        code: IncidentCode.DIAGNOSTICS_EXPORT_FAILED,
        context: { phase: 'system_copy', reason: 'unknown' },
      }),
      cleanupFailed: true,
    });
    const failed = await failedHarness.service.exportDiagnostics();
    expect(failed.ok).toBe(false);
    const failedLogs = await failedHarness.logs();
    expect(failedLogs.incidents).toHaveLength(1);
    expect(failedLogs.traces.some((trace) => trace.context.step === 'cleanup_temp')).toBe(true);
  });

  it('keeps cancellation silent with no incident and a cancelled completion trace', async () => {
    const harness = makeHarness();
    harness.exporter.setNextOutcome({ ok: false, error: cancelled(), cleanupFailed: false });
    const result = await harness.service.exportDiagnostics({
      source: 'recovery',
      trigger: 'mutation',
    });
    expect(result).toEqual(ok({ outcome: 'cancelled' }));
    const logs = await harness.logs();
    expect(logs.incidents).toEqual([]);
    const completion = logs.traces.find((trace) => trace.event === 'operation');
    expect(completion).toMatchObject({
      operation: 'diagnostics.export',
      outcome: 'cancelled',
      context: { source: 'recovery', trigger: 'mutation' },
    });
  });

  it('reports database unavailable and includes the fatal startup incident for Recovery export', async () => {
    const harness = makeHarness({
      settings: null,
      databaseConnection: null,
    });
    await runOperation(
      {
        logger: harness.logger,
        now: () => harness.clock.now(),
        newId: () => harness.ids.newId(),
        operation: 'app.startup',
        source: 'startup',
        context: { phase: 'open' },
      },
      () =>
        err(mappedFailure(IncidentCode.DB_OPEN_FAILED, { phase: 'open', reason: 'unavailable' })),
    );
    const result = await harness.service.exportDiagnostics({
      source: 'recovery',
      trigger: 'mutation',
    });
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.outcome !== 'saved') throw new Error('expected saved');
    const request = harness.exporter.requests[harness.exporter.requests.length - 1];
    if (request === undefined) throw new Error('missing request');
    const parsed: unknown = JSON.parse(request.content);
    expect(diagnosticsDocumentSchema.safeParse(parsed).success).toBe(true);
    const document = parsed as DiagnosticsDocument;
    expect(document.state.database).toEqual({
      status: 'unavailable',
      schemaVersion: null,
      integrityCheck: 'unavailable',
    });
    expect(document.state.onboardingCompleted).toBeNull();
    expect(document.state.themeMode).toBeNull();
    expect(document.state.backup.stale).toBeNull();
    expect(document.incidents).toHaveLength(1);
    expect(document.incidents[0]).toMatchObject({
      code: IncidentCode.DB_OPEN_FAILED,
      operation: 'app.startup',
      context: { phase: 'open', source: 'startup' },
    });
    expect(document.incidents[0]?.correlationId).toBeTruthy();
    expect(
      document.trace.some(
        (trace) =>
          trace.context.source === 'recovery' &&
          trace.operation === 'diagnostics.export' &&
          trace.event === 'operation',
      ),
    ).toBe(false);
  });

  it('includes an unwritten fatal startup incident in Recovery export when log writes fail', async () => {
    const harness = makeHarness({ settings: null, databaseConnection: null });
    harness.storage.failAppend = true;
    await runOperation(
      {
        logger: harness.logger,
        now: () => harness.clock.now(),
        newId: () => harness.ids.newId(),
        operation: 'app.startup',
        source: 'startup',
        context: { phase: 'open' },
      },
      () =>
        err(mappedFailure(IncidentCode.DB_OPEN_FAILED, { phase: 'open', reason: 'unavailable' })),
    );
    const result = await harness.service.exportDiagnostics({
      source: 'recovery',
      trigger: 'mutation',
    });
    expect(result.ok).toBe(true);
    if (!result.ok || result.value.outcome !== 'saved') throw new Error('expected saved');
    const request = harness.exporter.requests[harness.exporter.requests.length - 1];
    if (request === undefined) throw new Error('missing request');
    const parsed: unknown = JSON.parse(request.content);
    expect(diagnosticsDocumentSchema.safeParse(parsed).success).toBe(true);
    const document = parsed as DiagnosticsDocument;
    expect(document.state.database.status).toBe('unavailable');
    expect(document.state.log.writeStatus).toBe('degraded');
    expect(document.state.log.filesPresent).toBe(0);
    expect(document.state.log.unwrittenIncidents).toBeGreaterThanOrEqual(1);
    expect(
      document.incidents.some(
        (incident) =>
          incident.code === IncidentCode.DB_OPEN_FAILED && incident.operation === 'app.startup',
      ),
    ).toBe(true);
  });

  it('never leaks canary amounts, notes, categories, or raw error messages into logs or export', async () => {
    const harness = makeHarness({
      probeDatabase: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
    });
    const canaries = ['483921', 'Rs 4,83,921', 'canary-note-7f3a', 'Food & Drink', '2019-08-27'];
    const error = new Error(`483921 Rs 4,83,921 canary-note-7f3a Food & Drink 2019-08-27`);
    await harness.logger.recordIncident({
      incidentId: testUuid(600),
      correlationId: testUuid(601),
      code: IncidentCode.UNEXPECTED_ERROR,
      operation: 'entry.create',
      summary: getIncidentTechnicalSummary(IncidentCode.UNEXPECTED_ERROR),
      errorName: 'Error',
      stack: error.stack,
      context: {
        phase: 'write',
        note: 'canary-note-7f3a',
        amount: 483921,
        category: 'Food & Drink',
      },
    });
    const { content } = await exportDocument(harness);
    const logFiles = [...harness.storage.files.values()].join('\n');
    for (const canary of canaries) {
      expect(content).not.toContain(canary);
      expect(logFiles).not.toContain(canary);
    }
    expect(content).not.toContain('note');
    expect(content).not.toContain('amount');
    expect(content).not.toContain('category');
  });
});
