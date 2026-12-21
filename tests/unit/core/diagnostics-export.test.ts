import {
  DIAGNOSTICS_FORMAT,
  DIAGNOSTICS_FORMAT_VERSION,
  DIAGNOSTICS_LIMIT_COVERAGE,
  DIAGNOSTICS_MIME_TYPE,
  buildDiagnosticsDocument,
  buildDiagnosticsExport,
  diagnosticsDocumentSchema,
  diagnosticsFileName,
  serializeDiagnosticsDocument,
  type AppInfoProbe,
  type DatabaseStateProbe,
  type DeviceInfoProbe,
  type DiagnosticsProbes,
  type LogStateProbe,
  type ReminderStateProbe,
  type SettingsStateProbe,
} from '@/core/diagnostics-export';
import {
  createLogger,
  parseIncidentRecordValue,
  parseTraceRecordValue,
  type TraceInput,
} from '@/core/logger';
import { DIAGNOSTICS_MAX_INCIDENTS, DIAGNOSTICS_MAX_TRACE } from '@/domain/diagnostics';
import { IncidentCode } from '@/domain/errors';
import { MemoryLogStorage, createTestClock, makeIdGenerator, testUuid } from './core-test-helpers';

const NOW = new Date('2026-12-17T15:30:00.000Z');

function makeIncidentRecord(
  index: number,
  occurredAt = new Date(Date.UTC(2026, 11, 17, 10, 0, 0) + index * 1000).toISOString(),
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    v: 1,
    kind: 'incident',
    incidentId: testUuid(1000 + index),
    occurredAt,
    code: IncidentCode.DB_WRITE_FAILED,
    operation: 'entry.create',
    correlationId: testUuid(2000 + index),
    severity: 'error',
    summary: 'A database write or transaction failed.',
    errorName: 'Error',
    stackFrames: [],
    context: { phase: 'write' },
    appVersion: '1.0.0',
    buildNumber: 1,
    androidApiLevel: 35,
    ...overrides,
  };
}

function makeTraceRecord(
  index: number,
  ts = new Date(Date.UTC(2026, 11, 17, 10, 0, 0) + index * 1000).toISOString(),
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    v: 1,
    kind: 'trace',
    ts,
    operation: 'entry.create',
    correlationId: testUuid(3000 + index),
    event: 'operation',
    outcome: 'ok',
    durationMs: index,
    context: { phase: 'write' },
    ...overrides,
  };
}

interface ProbeHarness {
  probes: DiagnosticsProbes;
  emitted: TraceInput[];
}

function validProbes(overrides: Partial<DiagnosticsProbes> = {}): ProbeHarness {
  const emitted: TraceInput[] = [];
  const probes: DiagnosticsProbes = {
    now: () => NOW,
    newId: () => testUuid(999),
    emitTrace: (input) => {
      emitted.push(input);
      return Promise.resolve();
    },
    app: () => ({
      name: 'Pharsi',
      version: '1.0.0',
      buildNumber: 1,
      packageName: 'com.pharsi.app',
      expoSdk: '58.0.0',
      reactNative: '0.88.0',
    }),
    device: () => ({
      manufacturer: 'Google',
      model: 'sdk_gphone64_x86_64',
      androidVersion: '15',
      apiLevel: 35,
      timeZone: 'Asia/Kathmandu',
    }),
    database: () => ({ status: 'ok', schemaVersion: 1, integrityCheck: 'ok' }),
    settings: () => ({
      onboardingCompleted: true,
      themeMode: 'system',
      reminderEnabled: true,
      reminderHour: 21,
      reminderMinute: 0,
      lastBackupAt: '2026-12-16T15:30:00.000Z',
      lastBackupFileName: 'pharsi-backup-20261216-211500.json',
    }),
    reminder: () => ({
      permissionStatus: 'granted',
      scheduledCount: 1,
      matchingSchedule: true,
    }),
    logs: () => ({
      writeStatus: 'ok',
      readStatus: 'ok',
      filesPresent: 1,
      unwrittenIncidents: 0,
      unreadableLines: 0,
      incidents: [makeIncidentRecord(1), makeIncidentRecord(0)],
      traces: [makeTraceRecord(1), makeTraceRecord(0)],
    }),
    ...overrides,
  };
  return { probes, emitted };
}

describe('diagnostics export builder golden schema', () => {
  it('builds the exact golden document with all state keys and ordering', async () => {
    const { probes } = validProbes();
    const document = await buildDiagnosticsDocument(probes);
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
    expect(Object.keys(document.app)).toEqual([
      'name',
      'version',
      'buildNumber',
      'packageName',
      'expoSdk',
      'reactNative',
    ]);
    expect(Object.keys(document.device)).toEqual([
      'manufacturer',
      'model',
      'androidVersion',
      'apiLevel',
      'timeZone',
    ]);
    expect(Object.keys(document.state)).toEqual([
      'database',
      'onboardingCompleted',
      'themeMode',
      'reminder',
      'backup',
      'log',
    ]);
    expect(Object.keys(document.state.database)).toEqual([
      'status',
      'schemaVersion',
      'integrityCheck',
    ]);
    expect(Object.keys(document.state.reminder)).toEqual([
      'preferenceEnabled',
      'hour',
      'minute',
      'permissionStatus',
      'scheduledCount',
      'matchingSchedule',
    ]);
    expect(Object.keys(document.state.backup)).toEqual([
      'lastBackupAt',
      'lastBackupFileName',
      'lastBackupAgeDays',
      'stale',
    ]);
    expect(Object.keys(document.state.log)).toEqual([
      'writeStatus',
      'readStatus',
      'filesPresent',
      'unwrittenIncidents',
      'unreadableLines',
    ]);
    expect(document).toMatchObject({
      format: DIAGNOSTICS_FORMAT,
      formatVersion: DIAGNOSTICS_FORMAT_VERSION,
      generatedAt: NOW.toISOString(),
      app: {
        name: 'Pharsi',
        version: '1.0.0',
        buildNumber: 1,
        packageName: 'com.pharsi.app',
        expoSdk: '58.0.0',
        reactNative: '0.88.0',
      },
      device: {
        manufacturer: 'Google',
        model: 'sdk_gphone64_x86_64',
        androidVersion: '15',
        apiLevel: 35,
        timeZone: 'Asia/Kathmandu',
      },
      state: {
        database: { status: 'ok', schemaVersion: 1, integrityCheck: 'ok' },
        onboardingCompleted: true,
        themeMode: 'system',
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
          filesPresent: 1,
          unwrittenIncidents: 0,
          unreadableLines: 0,
        },
      },
      limits: { coverage: DIAGNOSTICS_LIMIT_COVERAGE },
    });
    expect(DIAGNOSTICS_LIMIT_COVERAGE).toBe(
      'Native Android crashes that kill the process before JavaScript runs cannot be captured by the app logger.',
    );
    expect(document.incidents.map((incident) => incident.occurredAt)).toEqual([
      '2026-12-17T10:00:01.000Z',
      '2026-12-17T10:00:00.000Z',
    ]);
    expect(document.trace.map((trace) => trace.ts)).toEqual([
      '2026-12-17T10:00:00.000Z',
      '2026-12-17T10:00:01.000Z',
    ]);
    expect(diagnosticsDocumentSchema.safeParse(document).success).toBe(true);
    expect(parseIncidentRecordValue(document.incidents[0])).not.toBeNull();
    expect(parseTraceRecordValue(document.trace[0])).not.toBeNull();

    const text = serializeDiagnosticsDocument(document);
    expect(text.endsWith('\n')).toBe(true);
    expect(text.charCodeAt(0)).not.toBe(0xfeff);
    expect(text).toContain('\n  "format": "pharsi-diagnostics",');
    expect(text).not.toContain('\n\t');
    expect(JSON.parse(text) as unknown).toEqual(document);
    expect(diagnosticsDocumentSchema.safeParse(JSON.parse(text) as unknown).success).toBe(true);
  });

  it('rejects extra keys on the strict golden schema', () => {
    expect(
      diagnosticsDocumentSchema.safeParse({ format: 'pharsi-diagnostics', extra: 'CANARY' })
        .success,
    ).toBe(false);
  });
});

describe('diagnostics export probes, failure fallbacks, and limits', () => {
  it('handles unavailable database and reminder probes and emits safe probe-failure traces', async () => {
    const { probes, emitted } = validProbes({
      database: () => ({ status: 'unavailable', schemaVersion: null, integrityCheck: 'failed' }),
      reminder: () => {
        throw new Error('CANARY-REMINDER-ERROR');
      },
    });
    const document = await buildDiagnosticsDocument(probes);
    expect(document.state.database).toEqual({
      status: 'unavailable',
      schemaVersion: null,
      integrityCheck: 'failed',
    });
    expect(document.state.reminder).toMatchObject({
      preferenceEnabled: true,
      hour: 21,
      minute: 0,
      permissionStatus: 'unavailable',
      scheduledCount: null,
      matchingSchedule: null,
    });
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toEqual({
      operation: 'diagnostics.export',
      correlationId: testUuid(999),
      event: 'step',
      outcome: 'failed',
      context: {
        phase: 'list_probes',
        step: 'start',
        reason: 'unavailable',
        source: 'diagnostics',
        componentName: 'diagnostics.probe.reminder',
      },
    });
    expect(JSON.stringify(emitted)).not.toContain('CANARY');
  });

  it('handles failing app, device, settings, and logs probes with safe fallbacks', async () => {
    const { probes, emitted } = validProbes({
      app: () => {
        throw new Error('app probe failed');
      },
      device: () => {
        throw new Error('device probe failed');
      },
      database: () => {
        throw new Error('db probe failed');
      },
      settings: () => {
        throw new Error('settings probe failed');
      },
      reminder: () => {
        throw new Error('reminder probe failed');
      },
      logs: () => {
        throw new Error('logs probe failed');
      },
      emitTrace: () => Promise.reject(new Error('logger unavailable')),
    });
    const document = await buildDiagnosticsDocument(probes);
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
      permissionStatus: 'unavailable',
      scheduledCount: null,
      matchingSchedule: null,
    });
    expect(document.state.backup).toEqual({
      lastBackupAt: null,
      lastBackupFileName: null,
      lastBackupAgeDays: null,
      stale: null,
    });
    expect(document.state.log).toEqual({
      writeStatus: 'degraded',
      readStatus: 'partial',
      filesPresent: 0,
      unwrittenIncidents: 0,
      unreadableLines: 0,
    });
    expect(document.incidents).toEqual([]);
    expect(document.trace).toEqual([]);
    expect(emitted).toEqual([]);
    expect(diagnosticsDocumentSchema.safeParse(document).success).toBe(true);
  });

  it('sanitizes probe fields and backup age/stale states without financial keys', async () => {
    const canary = 'CANARY-DIAGNOSTIC-987654321';
    const longFileName = 'f'.repeat(300);
    const { probes } = validProbes({
      app: () => ({
        name: 'Pharsi\u0000',
        version: '1.0.0',
        buildNumber: -5,
        packageName: 'com.pharsi.app',
        expoSdk: '',
        reactNative: null,
      }),
      device: () => ({
        manufacturer: 'Google\u0000',
        model: 'Pixel\t6',
        androidVersion: '15',
        apiLevel: 35,
        timeZone: 'UTC',
      }),
      database: () => ({ status: 'broken', schemaVersion: -1, integrityCheck: 'weird' }),
      settings: () =>
        ({
          onboardingCompleted: 'yes' as unknown as boolean,
          themeMode: 'neon',
          reminderEnabled: false,
          reminderHour: 30,
          reminderMinute: 60,
          lastBackupAt: '2026-12-10T15:30:00.000Z',
          lastBackupFileName: longFileName + '\u0000',
          note: canary,
          amountMinor: 918273645,
        }) as unknown as SettingsStateProbe,
      reminder: () => ({
        permissionStatus: 'granted',
        scheduledCount: 2,
        matchingSchedule: true,
      }),
      now: () => NOW,
    });
    const document = await buildDiagnosticsDocument(probes);
    expect(document.app).toMatchObject({
      name: 'Pharsi',
      buildNumber: 0,
      expoSdk: 'unknown',
      reactNative: 'unknown',
    });
    expect(document.state.database).toEqual({
      status: 'unavailable',
      schemaVersion: null,
      integrityCheck: 'unavailable',
    });
    expect(document.state.onboardingCompleted).toBeNull();
    expect(document.state.themeMode).toBeNull();
    expect(document.state.reminder).toEqual({
      preferenceEnabled: false,
      hour: null,
      minute: null,
      permissionStatus: 'granted',
      scheduledCount: 2,
      matchingSchedule: false,
    });
    expect(document.state.backup.lastBackupFileName).toHaveLength(255);
    expect(document.state.backup.lastBackupFileName).not.toContain('\u0000');
    expect(document.state.backup.lastBackupAgeDays).toBe(7);
    expect(document.state.backup.stale).toBe(true);
    const serialized = serializeDiagnosticsDocument(document);
    expect(serialized).not.toContain(canary);
    expect(serialized).not.toContain('918273645');
    expect(serialized).not.toContain('amountMinor');
    for (const forbiddenKey of ['amount', 'note', 'category', 'occurredOn', 'entries', 'budget']) {
      expect(serialized).not.toContain(`"${forbiddenKey}"`);
    }
  });

  it('handles never-backed-up, unreadable settings, reminder-off, and unavailable logs states', async () => {
    const never = await buildDiagnosticsDocument(
      validProbes({
        settings: () => ({
          onboardingCompleted: false,
          themeMode: null,
          reminderEnabled: false,
          reminderHour: 9,
          reminderMinute: 30,
          lastBackupAt: null,
          lastBackupFileName: 'should-not-appear.json',
        }),
        reminder: () => ({
          permissionStatus: 'denied',
          scheduledCount: 0,
          matchingSchedule: false,
        }),
      }).probes,
    );
    expect(never.state.backup).toEqual({
      lastBackupAt: null,
      lastBackupFileName: null,
      lastBackupAgeDays: null,
      stale: true,
    });
    expect(never.state.reminder).toMatchObject({
      preferenceEnabled: false,
      hour: 9,
      minute: 30,
      scheduledCount: 0,
      matchingSchedule: true,
    });

    const reminderOn = await buildDiagnosticsDocument(
      validProbes({
        reminder: () => ({
          permissionStatus: 'undetermined',
          scheduledCount: 0,
          matchingSchedule: false,
        }),
      }).probes,
    );
    expect(reminderOn.state.reminder.matchingSchedule).toBe(false);

    const noTimeZone = await buildDiagnosticsDocument(
      validProbes({
        device: () => ({ timeZone: 'Not/AZone' }),
      }).probes,
    );
    expect(noTimeZone.state.backup.lastBackupAgeDays).toBeNull();
    expect(noTimeZone.state.backup.stale).toBeNull();

    const logsPartial = await buildDiagnosticsDocument(
      validProbes({
        logs: () => ({
          writeStatus: 'degraded',
          readStatus: 'partial',
          filesPresent: 2,
          unwrittenIncidents: 3,
          unreadableLines: 4,
          incidents: [],
          traces: [],
          logAvailable: false,
        }),
      }).probes,
    );
    expect(logsPartial.state.log).toEqual({
      writeStatus: 'degraded',
      readStatus: 'partial',
      filesPresent: 2,
      unwrittenIncidents: 3,
      unreadableLines: 4,
    });
  });

  it('skips unknown/invalid log records, counts them, dedupes incidents, and applies limits in order', async () => {
    const incidents = Array.from({ length: 60 }, (_, index) => makeIncidentRecord(index));
    const traces = Array.from({ length: 120 }, (_, index) => makeTraceRecord(index));
    const shuffledIncidents = [...incidents].reverse();
    const shuffledTraces = [...traces].reverse();
    const duplicate = makeIncidentRecord(199, '2026-12-17T12:00:00.000Z', {
      incidentId: testUuid(1000),
    });
    const invalidIncident = makeIncidentRecord(200, '2026-12-17T12:00:00.000Z', {
      code: 'FUTURE_CODE',
      extra: 'CANARY-LOG',
    });
    const invalidTrace = makeTraceRecord(200, '2026-12-17T12:00:00.000Z', {
      context: { phase: 'write', note: 'CANARY-LOG' },
    });
    const document = await buildDiagnosticsDocument(
      validProbes({
        logs: () => ({
          writeStatus: 'ok',
          readStatus: 'ok',
          filesPresent: 1,
          unwrittenIncidents: 0,
          unreadableLines: 0,
          incidents: [...shuffledIncidents, duplicate, invalidIncident, 'not-an-object'],
          traces: [...shuffledTraces, invalidTrace, null],
        }),
      }).probes,
    );
    expect(document.incidents).toHaveLength(DIAGNOSTICS_MAX_INCIDENTS);
    expect(document.incidents[0]?.occurredAt).toBe('2026-12-17T12:00:00.000Z');
    for (let index = 1; index < document.incidents.length; index += 1) {
      const previousIncident = document.incidents[index - 1];
      const currentIncident = document.incidents[index];
      if (previousIncident === undefined || currentIncident === undefined)
        throw new Error('missing incident');
      expect(previousIncident.occurredAt >= currentIncident.occurredAt).toBe(true);
    }
    // Duplicate incident kept the newest copy (12:00:00 is newer than 10:00:00) and deduped.
    expect(document.incidents.some((incident) => incident.incidentId === testUuid(1000))).toBe(
      true,
    );
    expect(document.trace).toHaveLength(DIAGNOSTICS_MAX_TRACE);
    expect(document.trace[0]?.ts).toBe('2026-12-17T10:00:20.000Z');
    expect(document.trace[document.trace.length - 1]?.ts).toBe('2026-12-17T10:01:59.000Z');
    for (let index = 1; index < document.trace.length; index += 1) {
      const previousTrace = document.trace[index - 1];
      const currentTrace = document.trace[index];
      if (previousTrace === undefined || currentTrace === undefined)
        throw new Error('missing trace');
      expect(previousTrace.ts <= currentTrace.ts).toBe(true);
    }
    expect(document.state.log.readStatus).toBe('partial');
    expect(document.state.log.unreadableLines).toBe(4);
    const serialized = serializeDiagnosticsDocument(document);
    expect(serialized).not.toContain('CANARY');
    expect(serialized).not.toContain('FUTURE_CODE');
    expect(diagnosticsDocumentSchema.safeParse(document).success).toBe(true);
  });

  it('builds export payloads with filename, MIME, and serialized content', async () => {
    const { probes } = validProbes({
      device: () => ({
        manufacturer: 'Google',
        model: 'sdk_gphone64_x86_64',
        androidVersion: '15',
        apiLevel: 35,
        timeZone: 'UTC',
      }),
    });
    const payload = await buildDiagnosticsExport(probes);
    expect(payload.fileName).toBe('pharsi-diagnostics-20261217-153000.json');
    expect(payload.mimeType).toBe(DIAGNOSTICS_MIME_TYPE);
    expect(payload.mimeType).toBe('application/json');
    expect(payload.content).toBe(serializeDiagnosticsDocument(payload.document));
    expect(payload.content.endsWith('\n')).toBe(true);
    expect(diagnosticsFileName(NOW, 'Asia/Kathmandu')).toBe(
      'pharsi-diagnostics-20261217-211500.json',
    );

    const fallbackZone = await buildDiagnosticsExport(
      validProbes({
        device: () => ({
          manufacturer: 'Google',
          model: 'Pixel',
          androidVersion: '15',
          apiLevel: 35,
          timeZone: 'bad zone',
        }),
      }).probes,
    );
    expect(fallbackZone.fileName).toBe('pharsi-diagnostics-20261217-153000.json');

    const brokenClock = await buildDiagnosticsDocument(
      validProbes({
        now: () => new Date('invalid'),
      }).probes,
    );
    expect(Number.isNaN(Date.parse(brokenClock.generatedAt))).toBe(false);
    expect(diagnosticsDocumentSchema.safeParse(brokenClock).success).toBe(true);

    const throwingClock = await buildDiagnosticsDocument(
      validProbes({
        now: () => {
          throw new Error('no clock');
        },
      }).probes,
    );
    expect(diagnosticsDocumentSchema.safeParse(throwingClock).success).toBe(true);
  });

  it('handles null probe results, missing trace sinks, and sanitizes edge fields', async () => {
    const noSinkProbes: DiagnosticsProbes = {
      now: () => NOW,
      app: () => null as unknown as AppInfoProbe,
      device: () => null as unknown as DeviceInfoProbe,
      database: () => null as unknown as DatabaseStateProbe,
      settings: () => null as unknown as SettingsStateProbe,
      reminder: () => null as unknown as ReminderStateProbe,
      logs: () => null as unknown as LogStateProbe,
    };
    const noSinkDoc = await buildDiagnosticsDocument(noSinkProbes);
    expect(noSinkDoc.app.name).toBe('unknown');
    expect(noSinkDoc.device.model).toBe('unknown');
    expect(noSinkDoc.state.database).toEqual({
      status: 'unavailable',
      schemaVersion: null,
      integrityCheck: 'unavailable',
    });
    expect(noSinkDoc.state.backup.stale).toBeNull();
    expect(noSinkDoc.state.log).toEqual({
      writeStatus: 'degraded',
      readStatus: 'partial',
      filesPresent: 0,
      unwrittenIncidents: 0,
      unreadableLines: 0,
    });

    const base = validProbes().probes;
    const failingWithoutSink: DiagnosticsProbes = {
      now: base.now,
      app: base.app,
      device: base.device,
      database: () => {
        throw new Error('db down');
      },
      settings: base.settings,
      reminder: base.reminder,
      logs: base.logs,
    };
    const failingDoc = await buildDiagnosticsDocument(failingWithoutSink);
    expect(failingDoc.state.database.status).toBe('unavailable');

    const fileNameCases = await buildDiagnosticsDocument(
      validProbes({
        settings: () => ({
          onboardingCompleted: null,
          themeMode: 'light',
          reminderEnabled: 'yes' as unknown as boolean,
          reminderHour: 21,
          reminderMinute: 0,
          lastBackupAt: '2026-12-16T15:30:00.000Z',
          lastBackupFileName: null,
        }),
      }).probes,
    );
    expect(fileNameCases.state.onboardingCompleted).toBeNull();
    expect(fileNameCases.state.themeMode).toBe('light');
    expect(fileNameCases.state.reminder.preferenceEnabled).toBeNull();
    expect(fileNameCases.state.backup.lastBackupFileName).toBeNull();

    const controlFileName = await buildDiagnosticsDocument(
      validProbes({
        settings: () => ({
          onboardingCompleted: true,
          themeMode: 'dark',
          reminderEnabled: true,
          reminderHour: 21,
          reminderMinute: 0,
          lastBackupAt: '2026-12-16T15:30:00.000Z',
          lastBackupFileName: '\u0000\u0001',
        }),
      }).probes,
    );
    expect(controlFileName.state.backup.lastBackupFileName).toBeNull();

    const invalidBackupDate = await buildDiagnosticsDocument(
      validProbes({
        settings: () => ({
          onboardingCompleted: true,
          themeMode: 'system',
          reminderEnabled: true,
          reminderHour: 21,
          reminderMinute: 0,
          lastBackupAt: 'not-a-timestamp',
          lastBackupFileName: 'ignored.json',
        }),
      }).probes,
    );
    expect(invalidBackupDate.state.backup.lastBackupAt).toBeNull();
    expect(invalidBackupDate.state.backup.lastBackupFileName).toBeNull();
    expect(invalidBackupDate.state.backup.stale).toBe(true);
  });

  it('sanitizes reminder permission and schedule edge values', async () => {
    const unavailable = await buildDiagnosticsDocument(
      validProbes({
        reminder: () => ({
          permissionStatus: 'unavailable',
          scheduledCount: 0,
          matchingSchedule: true,
        }),
      }).probes,
    );
    expect(unavailable.state.reminder).toMatchObject({
      permissionStatus: 'unavailable',
      scheduledCount: 0,
      matchingSchedule: null,
    });

    const invalidValues = await buildDiagnosticsDocument(
      validProbes({
        reminder: () => ({
          permissionStatus: 'weird',
          scheduledCount: 500,
          matchingSchedule: 'yes' as unknown as boolean,
        }),
      }).probes,
    );
    expect(invalidValues.state.reminder).toMatchObject({
      permissionStatus: 'unavailable',
      scheduledCount: null,
      matchingSchedule: null,
    });

    const denied = await buildDiagnosticsDocument(
      validProbes({
        reminder: () => ({
          permissionStatus: 'denied',
          scheduledCount: 0,
          matchingSchedule: false,
        }),
      }).probes,
    );
    expect(denied.state.reminder).toMatchObject({
      permissionStatus: 'denied',
      scheduledCount: 0,
      matchingSchedule: false,
    });

    const prefOffUnknownCount = await buildDiagnosticsDocument(
      validProbes({
        settings: () => ({
          onboardingCompleted: true,
          themeMode: 'system',
          reminderEnabled: false,
          reminderHour: 21,
          reminderMinute: 0,
          lastBackupAt: null,
          lastBackupFileName: null,
        }),
        reminder: () => ({
          permissionStatus: 'granted',
          scheduledCount: null,
          matchingSchedule: true,
        }),
      }).probes,
    );
    expect(prefOffUnknownCount.state.reminder.matchingSchedule).toBe(true);
  });

  it('tolerates missing log arrays and duplicate older incident records', async () => {
    const missingArrays = await buildDiagnosticsDocument(
      validProbes({
        logs: () => ({
          writeStatus: 'ok',
          readStatus: 'ok',
          incidents: 'not-an-array' as unknown as readonly unknown[],
          traces: null as unknown as readonly unknown[],
        }),
      }).probes,
    );
    expect(missingArrays.incidents).toEqual([]);
    expect(missingArrays.trace).toEqual([]);
    expect(missingArrays.state.log.readStatus).toBe('ok');

    const duplicate = await buildDiagnosticsDocument(
      validProbes({
        logs: () => ({
          writeStatus: 'ok',
          readStatus: 'ok',
          incidents: [
            makeIncidentRecord(7, '2026-12-17T10:00:07.000Z'),
            makeIncidentRecord(7, '2026-12-17T10:00:06.000Z'),
          ],
          traces: [],
        }),
      }).probes,
    );
    expect(duplicate.incidents).toHaveLength(1);
    expect(duplicate.incidents[0]?.occurredAt).toBe('2026-12-17T10:00:07.000Z');
  });

  it('accepts capture operations and safe context values in diagnostics records', async () => {
    const { probes } = validProbes({
      logs: () => ({
        writeStatus: 'ok',
        readStatus: 'ok',
        filesPresent: 1,
        unwrittenIncidents: 0,
        unreadableLines: 0,
        incidents: [
          makeIncidentRecord(1, undefined, {
            code: IncidentCode.CAPTURE_SYNC_FAILED,
            operation: 'capture.syncConfig',
            summary: 'Mirroring capture configuration to the native listener store failed.',
            context: {
              phase: 'capture',
              step: 'config_sync',
              reason: 'unavailable',
              source: 'capture',
              trigger: 'mutation',
            },
          }),
        ],
        traces: [
          makeTraceRecord(1, undefined, {
            operation: 'capture.getSettings',
            context: {
              phase: 'capture',
              step: 'read_config',
              reason: 'unavailable',
              source: 'capture',
              trigger: 'screen_load',
            },
          }),
        ],
      }),
    });
    const document = await buildDiagnosticsDocument(probes);
    expect(diagnosticsDocumentSchema.safeParse(document).success).toBe(true);
    expect(document.incidents[0]?.code).toBe(IncidentCode.CAPTURE_SYNC_FAILED);
    expect(document.incidents[0]?.operation).toBe('capture.syncConfig');
    expect(document.incidents[0]?.context).toEqual({
      phase: 'capture',
      step: 'config_sync',
      reason: 'unavailable',
      source: 'capture',
      trigger: 'mutation',
    });
    expect(document.trace[0]?.operation).toBe('capture.getSettings');
    expect(document.trace[0]?.context.step).toBe('read_config');
  });

  it('works with a real logger for logs and trace emission', async () => {
    const storage = new MemoryLogStorage();
    const clock = createTestClock('2026-12-17T15:30:00.000Z');
    const logger = createLogger({
      storage,
      now: clock.now,
      newId: makeIdGenerator(100),
      appVersion: '1.0.0',
      buildNumber: 1,
      androidApiLevel: 35,
    });
    await logger.emitTrace({
      operation: 'entry.create',
      correlationId: testUuid(4000),
      event: 'operation',
      outcome: 'ok',
      durationMs: 5,
      context: { phase: 'write' },
    });
    const document = await buildDiagnosticsDocument({
      ...validProbes({
        logs: async () => logger.readLogs(),
        emitTrace: (input) => logger.emitTrace(input),
      }).probes,
    });
    expect(document.trace).toHaveLength(1);
    expect(document.trace[0]?.operation).toBe('entry.create');
    expect(document.state.log).toMatchObject({
      writeStatus: 'ok',
      readStatus: 'ok',
      filesPresent: 1,
    });
    expect(parseIncidentRecordValue(document.incidents[0])).toBeNull();
  });
});
