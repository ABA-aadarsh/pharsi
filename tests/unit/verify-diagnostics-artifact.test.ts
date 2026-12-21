import {
  REPO_ROOT,
  createTempDirectory,
  removeTempDirectory,
  runNodeScript,
  writeTextFile,
} from './script-helpers';

const COVERAGE_TEXT =
  'Native Android crashes that kill the process before JavaScript runs cannot be captured by the app logger.';

function uuid(index: number): string {
  return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
}

function makeTraceRecord(
  index: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    v: 1,
    kind: 'trace',
    ts: new Date(Date.UTC(2026, 11, 17, 15, 30, 0) + index * 1000).toISOString(),
    operation: 'backup.restore.preview',
    correlationId: 'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    event: 'operation',
    outcome: 'failed',
    durationMs: 5,
    context: { phase: 'validate', source: 'backup' },
    ...overrides,
  };
}

function makeIncidentRecord(
  index: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    v: 1,
    kind: 'incident',
    incidentId: uuid(100 + index),
    occurredAt: new Date(Date.UTC(2026, 11, 17, 15, 30, 0) + index * 1000).toISOString(),
    code: 'RESTORE_VALIDATION_FAILED',
    operation: 'backup.restore.preview',
    correlationId: uuid(500 + index),
    severity: 'error',
    summary: 'The selected file failed Pharsi backup validation.',
    errorName: 'BackupValidationError',
    stackFrames: ['at validateBackup (src/core/backup-codec.ts:118:11)'],
    context: {
      phase: 'validate',
      reason: 'unknown_category',
      path: 'data.entries[12].categoryId',
    },
    appVersion: '1.0.0',
    buildNumber: 1,
    androidApiLevel: 35,
    ...overrides,
  };
}

function makeValidDocument(): Record<string, unknown> {
  return {
    format: 'pharsi-diagnostics',
    formatVersion: 1,
    generatedAt: '2026-12-17T15:40:00.000Z',
    app: {
      name: 'Pharsi',
      version: '1.0.0',
      buildNumber: 1,
      packageName: 'com.pharsi.app',
      expoSdk: '58.0.0',
      reactNative: '0.88.2',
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
    incidents: [makeIncidentRecord(0)],
    trace: [
      makeTraceRecord(0, {
        event: 'step',
        outcome: 'info',
        durationMs: undefined,
        context: { phase: 'validate', step: 'start' },
      }),
      makeTraceRecord(1),
    ].map((trace) => {
      const copy = { ...trace };
      if (copy.durationMs === undefined) delete copy.durationMs;
      return copy;
    }),
    limits: { coverage: COVERAGE_TEXT },
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe('scripts/verify-diagnostics-artifact.mjs', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = createTempDirectory('pharsi-verifier-');
  });

  afterEach(() => {
    removeTempDirectory(tempDir);
  });

  function runVerifier(contents: unknown, args: readonly string[] = [], raw = false) {
    const filePath = `${tempDir}/pharsi-diagnostics-20261217-211500.json`;
    writeTextFile(filePath, raw ? String(contents) : `${JSON.stringify(contents, null, 2)}\n`);
    return runNodeScript('scripts/verify-diagnostics-artifact.mjs', [filePath, ...args], {
      cwd: REPO_ROOT,
    });
  }

  it('accepts a valid format v1 document and prints a concise summary', () => {
    const result = runVerifier(makeValidDocument());
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('verify-diagnostics-artifact: OK');
    expect(result.stdout).toContain('1 incident(s)');
    expect(result.stdout).toContain('2 trace(s)');
    expect(result.stdout).toContain('RESTORE_VALIDATION_FAILED');

    const withFlag = runVerifier(makeValidDocument(), [
      '--require-code',
      'RESTORE_VALIDATION_FAILED',
      '--canary',
      'CANARY-CUSTOM-123456',
    ]);
    expect(withFlag.status).toBe(0);
  });

  it('rejects missing required incident codes (default and CLI)', () => {
    const document = makeValidDocument();
    document.incidents = [
      makeIncidentRecord(0, { code: 'DB_OPEN_FAILED', operation: 'app.startup' }),
    ];
    const result = runVerifier(document);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Required incident code not found: RESTORE_VALIDATION_FAILED');

    const custom = runVerifier(makeValidDocument(), ['--require-code=DB_OPEN_FAILED']);
    expect(custom.status).toBe(1);
    expect(custom.stderr).toContain('Required incident code not found: DB_OPEN_FAILED');
  });

  it('rejects malformed documents, unknown keys, invalid values, and wrong coverage text', () => {
    const cases: readonly {
      readonly name: string;
      readonly mutate: (d: Record<string, unknown>) => void;
      readonly expected: string;
    }[] = [
      {
        name: 'wrong format',
        mutate: (d) => {
          d.format = 'other';
        },
        expected: '$.format',
      },
      {
        name: 'wrong formatVersion',
        mutate: (d) => {
          d.formatVersion = 2;
        },
        expected: '$.formatVersion',
      },
      {
        name: 'extra top-level key',
        mutate: (d) => {
          d.extra = true;
        },
        expected: '$.extra: unexpected key',
      },
      {
        name: 'missing app key',
        mutate: (d) => {
          const app = d.app as Record<string, unknown>;
          delete app.packageName;
        },
        expected: '$.app.packageName: missing required key',
      },
      {
        name: 'extra state key',
        mutate: (d) => {
          const state = d.state as Record<string, unknown>;
          state.counts = 3;
        },
        expected: '$.state.counts: unexpected key',
      },
      {
        name: 'wrong coverage text',
        mutate: (d) => {
          const limits = d.limits as Record<string, unknown>;
          limits.coverage = 'Native crashes are captured.';
        },
        expected: '$.limits.coverage',
      },
      {
        name: 'invalid database status',
        mutate: (d) => {
          const state = d.state as Record<string, unknown>;
          const database = state.database as Record<string, unknown>;
          database.status = 'broken';
        },
        expected: '$.state.database.status',
      },
      {
        name: 'invalid reminder hour',
        mutate: (d) => {
          const state = d.state as Record<string, unknown>;
          const reminder = state.reminder as Record<string, unknown>;
          reminder.hour = 24;
        },
        expected: '$.state.reminder.hour',
      },
      {
        name: 'invalid log count range',
        mutate: (d) => {
          const state = d.state as Record<string, unknown>;
          const log = state.log as Record<string, unknown>;
          log.filesPresent = 11;
        },
        expected: '$.state.log.filesPresent',
      },
      {
        name: 'extra incident key',
        mutate: (d) => {
          const incidents = d.incidents as Record<string, unknown>[];
          const first = incidents[0] as Record<string, unknown>;
          first.note = 'not allowed';
        },
        expected: '.note: unexpected key',
      },
      {
        name: 'invalid incident code',
        mutate: (d) => {
          const incidents = d.incidents as Record<string, unknown>[];
          const first = incidents[0] as Record<string, unknown>;
          first.code = 'MADE_UP_CODE';
        },
        expected: 'unknown incident code',
      },
      {
        name: 'invalid incident correlation UUID',
        mutate: (d) => {
          const incidents = d.incidents as Record<string, unknown>[];
          const first = incidents[0] as Record<string, unknown>;
          first.correlationId = 'not-a-uuid';
        },
        expected: 'correlationId',
      },
      {
        name: 'invalid safe context key',
        mutate: (d) => {
          const incidents = d.incidents as Record<string, unknown>[];
          const first = incidents[0] as Record<string, unknown>;
          first.context = { note: 'canary' };
        },
        expected: 'not allowed in safe context',
      },
      {
        name: 'invalid stack frame',
        mutate: (d) => {
          const incidents = d.incidents as Record<string, unknown>[];
          const first = incidents[0] as Record<string, unknown>;
          first.stackFrames = ['Error: message line'];
        },
        expected: 'stackFrames[0]',
      },
      {
        name: 'trace step with durationMs',
        mutate: (d) => {
          const trace = d.trace as Record<string, unknown>[];
          const step = trace[0] as Record<string, unknown>;
          step.durationMs = 4;
        },
        expected: 'durationMs',
      },
      {
        name: 'trace step missing context.step',
        mutate: (d) => {
          const trace = d.trace as Record<string, unknown>[];
          const step = trace[0] as Record<string, unknown>;
          step.context = { phase: 'validate' };
        },
        expected: 'context.step',
      },
    ];
    for (const testCase of cases) {
      const document = clone(makeValidDocument());
      testCase.mutate(document);
      const result = runVerifier(document);
      expect({ name: testCase.name, status: result.status }).toEqual({
        name: testCase.name,
        status: 1,
      });
      expect(result.stderr).toContain(testCase.expected);
    }
  });

  it('enforces incident newest-first ordering, dedupe, and the 50/100 limits', () => {
    const outOfOrder = clone(makeValidDocument());
    outOfOrder.incidents = [
      makeIncidentRecord(0, { occurredAt: '2026-12-17T15:30:00.000Z' }),
      makeIncidentRecord(1, { occurredAt: '2026-12-17T15:40:00.000Z' }),
    ];
    const orderResult = runVerifier(outOfOrder);
    expect(orderResult.status).toBe(1);
    expect(orderResult.stderr).toContain('incidents must be newest first');

    const duplicate = clone(makeValidDocument());
    const first = makeIncidentRecord(0);
    duplicate.incidents = [first, { ...makeIncidentRecord(1), incidentId: first.incidentId }];
    const duplicateResult = runVerifier(duplicate);
    expect(duplicateResult.status).toBe(1);
    expect(duplicateResult.stderr).toContain('duplicate incident id');

    const tooManyIncidents = clone(makeValidDocument());
    tooManyIncidents.incidents = Array.from({ length: 51 }, (_, index) =>
      makeIncidentRecord(50 - index),
    );
    const incidentsResult = runVerifier(tooManyIncidents);
    expect(incidentsResult.status).toBe(1);
    expect(incidentsResult.stderr).toContain('at most 50 incidents');

    const fiftyIncidents = clone(makeValidDocument());
    fiftyIncidents.incidents = Array.from({ length: 50 }, (_, index) =>
      makeIncidentRecord(49 - index),
    );
    expect(runVerifier(fiftyIncidents).status).toBe(0);

    const outOfOrderTraces = clone(makeValidDocument());
    outOfOrderTraces.trace = [makeTraceRecord(2), makeTraceRecord(1)];
    const traceOrder = runVerifier(outOfOrderTraces);
    expect(traceOrder.status).toBe(1);
    expect(traceOrder.stderr).toContain('trace records must be oldest to newest');

    const tooManyTraces = clone(makeValidDocument());
    tooManyTraces.trace = Array.from({ length: 101 }, (_, index) => makeTraceRecord(index));
    const tracesResult = runVerifier(tooManyTraces);
    expect(tracesResult.status).toBe(1);
    expect(tracesResult.stderr).toContain('at most 100 trace records');

    const hundredTraces = clone(makeValidDocument());
    hundredTraces.trace = Array.from({ length: 100 }, (_, index) => makeTraceRecord(index));
    expect(runVerifier(hundredTraces).status).toBe(0);
  });

  it('fails on default flow-07 canaries and custom --canary strings', () => {
    const defaultCanaries = ['483921', 'Rs 4,83,921', 'canary-note-7f3a', 'Food & Drink'];
    for (const canary of defaultCanaries) {
      const document = clone(makeValidDocument());
      const incidents = document.incidents as Record<string, unknown>[];
      const first = incidents[0] as Record<string, unknown>;
      first.summary = `Leaked ${canary}`;
      const result = runVerifier(document);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Canary leak detected');
    }

    const customDocument = clone(makeValidDocument());
    const app = customDocument.app as Record<string, unknown>;
    app.version = '0.0.0-CUSTOM-CANARY-777777';
    expect(runVerifier(customDocument).status).toBe(0);
    const customResult = runVerifier(customDocument, ['--canary', 'CUSTOM-CANARY-777777']);
    expect(customResult.status).toBe(1);
    expect(customResult.stderr).toContain('CUSTOM-CANARY-777777');
  });

  it('rejects BOM, invalid JSON, missing files, and bad CLI arguments', () => {
    const bom = runVerifier(`\uFEFF${JSON.stringify(makeValidDocument())}`, [], true);
    expect(bom.status).toBe(1);
    expect(bom.stderr).toContain('BOM');

    const invalidJson = runVerifier('{not json', [], true);
    expect(invalidJson.status).toBe(1);
    expect(invalidJson.stderr).toContain('Invalid JSON');

    const missing = runNodeScript(
      'scripts/verify-diagnostics-artifact.mjs',
      [`${tempDir}/does-not-exist.json`],
      { cwd: REPO_ROOT },
    );
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('Cannot read file');

    const noPath = runNodeScript('scripts/verify-diagnostics-artifact.mjs', [], {
      cwd: REPO_ROOT,
    });
    expect(noPath.status).toBe(1);
    expect(noPath.stderr).toContain('Missing diagnostics artifact path');

    const unknownFlag = runVerifier(makeValidDocument(), ['--unknown']);
    expect(unknownFlag.status).toBe(1);
    expect(unknownFlag.stderr).toContain('Unknown option: --unknown');

    const missingFlagValue = runVerifier(makeValidDocument(), ['--require-code']);
    expect(missingFlagValue.status).toBe(1);
    expect(missingFlagValue.stderr).toContain('--require-code requires a value');
  });

  it('accepts capture incident codes, operations, phases, steps, and sources', () => {
    const document = clone(makeValidDocument());
    const incidents = document.incidents as Record<string, unknown>[];
    const captureIncident = makeIncidentRecord(1, {
      code: 'CAPTURE_SYNC_FAILED',
      operation: 'capture.syncConfig',
      context: { phase: 'capture', step: 'config_sync', reason: 'unavailable', source: 'capture' },
    });
    incidents.unshift(captureIncident);
    const result = runVerifier(document, ['--require-code', 'CAPTURE_SYNC_FAILED']);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');

    const trace = clone(document);
    const traceList = trace.trace as Record<string, unknown>[];
    traceList.push(
      makeTraceRecord(2, {
        operation: 'capture.takeCapture',
        event: 'step',
        outcome: 'info',
        durationMs: undefined,
        context: { phase: 'capture', step: 'take_capture', source: 'capture' },
      }),
    );
    delete (traceList[traceList.length - 1] as Record<string, unknown>).durationMs;
    expect(runVerifier(trace).status).toBe(0);
  });
});
