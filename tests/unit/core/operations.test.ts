import {
  createOperationRunner,
  mappedFailure,
  runOperation,
  type OperationEnvironment,
  type OperationLogger,
} from '@/core/operations';
import {
  createLogger,
  parseIncidentRecordValue,
  parseTraceRecordValue,
  type IncidentInput,
  type Logger,
  type LogFailure,
  type TraceInput,
} from '@/core/logger';
import type { LogIncidentRecord, LogTraceRecord } from '@/domain/diagnostics';
import {
  IncidentCode,
  appFailure,
  cancelled,
  validationError,
  type DomainError,
  type SafeContext,
} from '@/domain/errors';
import { ok, err, type Result } from '@/domain/result';
import { MemoryLogStorage, createTestClock, makeIdGenerator } from './core-test-helpers';

interface RuntimeHarness {
  readonly storage: MemoryLogStorage;
  readonly clock: ReturnType<typeof createTestClock>;
  readonly ids: () => string;
  readonly logger: Logger;
  readonly env: OperationEnvironment;
}

function makeRuntime(): RuntimeHarness {
  const storage = new MemoryLogStorage();
  const clock = createTestClock('2026-12-17T15:30:00.000Z');
  const ids = makeIdGenerator(1);
  const logger = createLogger({
    storage,
    now: clock.now,
    newId: makeIdGenerator(100),
    appVersion: '1.0.0',
    buildNumber: 1,
    androidApiLevel: 35,
  });
  return { storage, clock, ids, logger, env: { logger, now: clock.now, newId: ids } };
}

function records(storage: MemoryLogStorage): readonly (LogTraceRecord | LogIncidentRecord)[] {
  const content = storage.files.get(0) ?? '';
  const result: (LogTraceRecord | LogIncidentRecord)[] = [];
  for (const line of content.split('\n')) {
    if (line.length === 0) continue;
    const parsed: unknown = JSON.parse(line);
    const trace = parseTraceRecordValue(parsed);
    if (trace !== null) {
      result.push(trace);
      continue;
    }
    const incident = parseIncidentRecordValue(parsed);
    if (incident !== null) result.push(incident);
  }
  return result;
}

function traces(storage: MemoryLogStorage): readonly LogTraceRecord[] {
  return records(storage).filter((record): record is LogTraceRecord => record.kind === 'trace');
}

function incidents(storage: MemoryLogStorage): readonly LogIncidentRecord[] {
  return records(storage).filter(
    (record): record is LogIncidentRecord => record.kind === 'incident',
  );
}

function fakeFailureLogger(behaviour: 'reject' | 'error-result'): OperationLogger & {
  traceCalls: number;
  incidentCalls: number;
} {
  const state = {
    traceCalls: 0,
    incidentCalls: 0,
    emitTrace(_input: TraceInput): Promise<Result<never, LogFailure>> {
      state.traceCalls += 1;
      if (behaviour === 'reject') return Promise.reject(new Error('logger write exploded'));
      return Promise.resolve(
        err({ reason: 'write_failed', message: 'Diagnostic log write failed.' }),
      );
    },
    recordIncident(_input: IncidentInput): Promise<Result<never, LogFailure>> {
      state.incidentCalls += 1;
      if (behaviour === 'reject') return Promise.reject(new Error('logger incident exploded'));
      return Promise.resolve(
        err({ reason: 'write_failed', message: 'Diagnostic log write failed.' }),
      );
    },
  };
  return state;
}

function throwRaw(value: unknown): never {
  throw value as Error;
}

describe('runOperation traces and outcomes', () => {
  it('emits one completion trace on success with correlation ID, duration, and safe context', async () => {
    const h = makeRuntime();
    const result = await runOperation(
      {
        ...h.env,
        operation: 'entry.create',
        source: 'add',
        context: { phase: 'write', trigger: 'mutation' },
      },
      () => {
        h.clock.advance(125);
        return ok('created');
      },
    );
    expect(result).toEqual({ ok: true, value: 'created' });
    const loggedTraces = traces(h.storage);
    expect(loggedTraces).toHaveLength(1);
    expect(loggedTraces[0]?.correlationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(loggedTraces[0]).toMatchObject({
      operation: 'entry.create',
      event: 'operation',
      outcome: 'ok',
      durationMs: 125,
      context: { phase: 'write', trigger: 'mutation', source: 'add' },
    });
    expect(incidents(h.storage)).toHaveLength(0);
  });

  it('emits correlated step traces sanitized and ignores logger failures', async () => {
    const h = makeRuntime();
    await runOperation(
      {
        ...h.env,
        operation: 'backup.restore.preview',
        source: 'restore',
        context: { phase: 'validate' },
      },
      async (traceStep) => {
        await traceStep('validate_source', {
          outcome: 'ok',
          context: {
            phase: 'validate',
            reason: 'schema',
            note: 'CANARY-NOTE',
            amountMinor: 123456,
          } as unknown as SafeContext,
        });
        await traceStep('parse_source');
        return ok(undefined);
      },
    );
    const loggedTraces = traces(h.storage);
    expect(loggedTraces).toHaveLength(3);
    const completion = loggedTraces[2];
    const firstStep = loggedTraces[0];
    const secondStep = loggedTraces[1];
    expect(firstStep).toMatchObject({
      operation: 'backup.restore.preview',
      event: 'step',
      outcome: 'ok',
      context: {
        phase: 'validate',
        step: 'validate_source',
        reason: 'schema',
        source: 'restore',
      },
    });
    expect(firstStep?.durationMs).toBeUndefined();
    expect(firstStep?.correlationId).toBe(completion?.correlationId);
    expect(secondStep).toMatchObject({
      event: 'step',
      outcome: 'info',
      context: { phase: 'validate', step: 'parse_source', source: 'restore' },
    });
    expect(secondStep?.correlationId).toBe(completion?.correlationId);
    expect(completion?.outcome).toBe('ok');
    expect(JSON.stringify(loggedTraces)).not.toContain('CANARY');

    const failing = fakeFailureLogger('reject');
    const loggerResult = await runOperation(
      { ...h.env, logger: failing, operation: 'entry.create' },
      async (traceStep) => {
        await traceStep('start');
        return ok(42);
      },
    );
    expect(loggerResult).toEqual({ ok: true, value: 42 });
    expect(failing.traceCalls).toBe(2);
  });

  it('does not trace validation results or throws and creates no incident', async () => {
    const h = makeRuntime();
    const validation = validationError('name_in_use', { field: 'name' });
    const returned = await runOperation({ ...h.env, operation: 'category.create' }, () =>
      Promise.resolve(err(validation)),
    );
    expect(returned).toEqual({ ok: false, error: validation });
    expect(records(h.storage)).toHaveLength(0);

    const thrown = await runOperation({ ...h.env, operation: 'category.create' }, () => {
      throwRaw(validation);
    });
    expect(thrown).toEqual({ ok: false, error: validation });
    expect(records(h.storage)).toHaveLength(0);
  });

  it('traces cancellation with outcome cancelled and creates no incident', async () => {
    const h = makeRuntime();
    const returnCancel = cancelled();
    const returned = await runOperation(
      { ...h.env, operation: 'backup.export', source: 'backup' },
      () => {
        h.clock.advance(20);
        return err(returnCancel);
      },
    );
    expect(returned).toEqual({ ok: false, error: returnCancel });
    const loggedTraces = traces(h.storage);
    expect(loggedTraces).toHaveLength(1);
    expect(loggedTraces[0]).toMatchObject({
      operation: 'backup.export',
      event: 'operation',
      outcome: 'cancelled',
      durationMs: 20,
      context: { source: 'backup' },
    });
    expect(incidents(h.storage)).toHaveLength(0);

    const thrown = await runOperation({ ...h.env, operation: 'backup.export' }, () => {
      throwRaw(cancelled());
    });
    expect(thrown).toEqual({ ok: false, error: cancelled() });
    expect(traces(h.storage)).toHaveLength(2);
    expect(incidents(h.storage)).toHaveLength(0);
  });
});

describe('runOperation incidents and error mapping', () => {
  it('logs a known returned AppFailure exactly once with shared correlation ID', async () => {
    const h = makeRuntime();
    const mapped = mappedFailure(
      IncidentCode.DB_WRITE_FAILED,
      { phase: 'write', reason: 'constraint' },
      { retryable: true },
    );
    const result = await runOperation(
      {
        ...h.env,
        operation: 'entry.create',
        source: 'add',
        context: { phase: 'write' },
      },
      async (traceStep) => {
        await traceStep('start', { outcome: 'ok' });
        return err(mapped);
      },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('failure');
    if (result.error.kind !== 'failure') return;
    const failure = result.error;
    expect(failure).toMatchObject({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.create',
      summary: 'A database write or transaction failed.',
      retryable: true,
      context: { phase: 'write', reason: 'constraint', source: 'add' },
    });
    expect(failure.incidentId).toMatch(/^[0-9a-f-]{36}$/);
    expect(failure.correlationId).toMatch(/^[0-9a-f-]{36}$/);

    const allIncidents = incidents(h.storage);
    expect(allIncidents).toHaveLength(1);
    const incident = allIncidents[0];
    expect(incident).toMatchObject({
      incidentId: failure.incidentId,
      correlationId: failure.correlationId,
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.create',
      severity: 'error',
      summary: 'A database write or transaction failed.',
      errorName: 'Error',
      stackFrames: [],
      context: { phase: 'write', reason: 'constraint', source: 'add' },
    });
    const allTraces = traces(h.storage);
    expect(allTraces).toHaveLength(2);
    expect(allTraces[0]).toMatchObject({
      event: 'step',
      context: { phase: 'write', step: 'start', source: 'add' },
    });
    expect(allTraces[0]?.correlationId).toBe(failure.correlationId);
    expect(allTraces[1]).toMatchObject({
      event: 'operation',
      outcome: 'failed',
      correlationId: failure.correlationId,
      context: { phase: 'write', reason: 'constraint', source: 'add' },
    });
  });

  it('maps thrown AppFailure objects once with safe error name and completion trace', async () => {
    const h = makeRuntime();
    const thrownFailure = appFailure({
      code: IncidentCode.BACKUP_WRITE_FAILED,
      operation: 'backup.export',
      incidentId: '',
      correlationId: '',
      summary: 'ignored',
      context: { phase: 'system_copy' },
      retryable: false,
    });
    const result = await runOperation(
      { ...h.env, operation: 'backup.export', source: 'backup' },
      () => {
        throwRaw(thrownFailure);
      },
    );
    expect(result.ok).toBe(false);
    if (!result.ok && result.error.kind === 'failure') {
      expect(result.error.code).toBe(IncidentCode.BACKUP_WRITE_FAILED);
      expect(result.error.summary).toBe('Writing or copying the backup file failed.');
      expect(result.error.operation).toBe('backup.export');
      expect(result.error.incidentId.length).toBeGreaterThan(0);
      expect(result.error.correlationId.length).toBeGreaterThan(0);
    }
    expect(incidents(h.storage)).toHaveLength(1);
    expect(traces(h.storage)).toHaveLength(1);
    expect(traces(h.storage)[0]).toMatchObject({ outcome: 'failed' });
  });

  it('maps an unexpected throw to UNEXPECTED_ERROR, scrubs stack, and never stores raw messages', async () => {
    const h = makeRuntime();
    const canary = 'CANARY-RAW-MESSAGE-987654321';
    class BackupValidationError extends Error {
      override name = 'BackupValidationError';
    }
    const thrown = new BackupValidationError(canary);
    const result = await runOperation(
      {
        ...h.env,
        operation: 'backup.restore.preview',
        source: 'restore',
        context: { phase: 'validate' },
      },
      () => {
        throw thrown;
      },
    );
    expect(result.ok).toBe(false);
    if (result.ok || result.error.kind !== 'failure') throw new Error('expected failure');
    const failure = result.error;
    expect(failure).toMatchObject({
      code: IncidentCode.UNEXPECTED_ERROR,
      operation: 'backup.restore.preview',
      summary: 'An unexpected error occurred during an operation.',
      retryable: false,
      context: { phase: 'validate', source: 'restore' },
    });
    const loggedIncident = incidents(h.storage)[0];
    expect(loggedIncident).toBeDefined();
    if (loggedIncident === undefined) throw new Error('missing incident');
    expect(loggedIncident).toMatchObject({
      incidentId: failure.incidentId,
      correlationId: failure.correlationId,
      code: IncidentCode.UNEXPECTED_ERROR,
      operation: 'backup.restore.preview',
      errorName: 'BackupValidationError',
      context: { phase: 'validate', source: 'restore' },
    });
    expect(loggedIncident.stackFrames.length).toBeGreaterThan(0);
    expect(loggedIncident.stackFrames[0]?.startsWith('at ')).toBe(true);
    expect(JSON.stringify(loggedIncident)).not.toContain(canary);
    expect(JSON.stringify(loggedIncident)).not.toContain('BackupValidationError:');
    expect(h.storage.files.get(0) ?? '').not.toContain(canary);
    const completion = traces(h.storage)[0];
    expect(completion).toMatchObject({
      outcome: 'failed',
      correlationId: failure.correlationId,
      context: { phase: 'validate', source: 'restore' },
    });
  });

  it('maps non-Error throws safely and avoids double incident logging from nested runs', async () => {
    const h = makeRuntime();
    const thrownString = await runOperation({ ...h.env, operation: 'font.load' }, () => {
      throwRaw('CANARY-STRING-987654');
    });
    expect(thrownString.ok).toBe(false);
    if (!thrownString.ok && thrownString.error.kind === 'failure') {
      expect(thrownString.error.code).toBe(IncidentCode.UNEXPECTED_ERROR);
      expect(thrownString.error.summary).toBe('An unexpected error occurred during an operation.');
    }
    const firstIncident = incidents(h.storage)[0];
    expect(firstIncident?.errorName).toBe('Error');
    expect(firstIncident?.stackFrames).toEqual([]);
    expect(JSON.stringify(firstIncident)).not.toContain('CANARY');

    const before = incidents(h.storage).length;
    const outer = await runOperation(
      { ...h.env, operation: 'entry.update', source: 'edit' },
      async () => {
        const inner = await runOperation({ ...h.env, operation: 'entry.update' }, () =>
          Promise.resolve(err(mappedFailure(IncidentCode.DB_WRITE_FAILED, { phase: 'write' }))),
        );
        return inner;
      },
    );
    expect(outer.ok).toBe(false);
    expect(incidents(h.storage)).toHaveLength(before + 1);
    expect(incidents(h.storage).at(-1)?.code).toBe(IncidentCode.DB_WRITE_FAILED);
  });

  it('does not fail business results when logging rejects or returns errors', async () => {
    const h = makeRuntime();
    for (const behaviour of ['reject', 'error-result'] as const) {
      const failing = fakeFailureLogger(behaviour);
      const success = await runOperation(
        { ...h.env, logger: failing, operation: 'entry.create' },
        () => Promise.resolve(ok('ok-value')),
      );
      expect(success).toEqual({ ok: true, value: 'ok-value' });

      const failureResult = await runOperation(
        { ...h.env, logger: failing, operation: 'entry.create' },
        () => Promise.resolve(err(mappedFailure(IncidentCode.DB_QUERY_FAILED, { phase: 'query' }))),
      );
      expect(failureResult.ok).toBe(false);
      if (!failureResult.ok && failureResult.error.kind === 'failure') {
        expect(failureResult.error.code).toBe(IncidentCode.DB_QUERY_FAILED);
        expect(failureResult.error.incidentId.length).toBeGreaterThan(0);
      }
      expect(failing.incidentCalls).toBe(1);
    }

    const unexpected = await runOperation(
      { ...h.env, logger: fakeFailureLogger('reject'), operation: 'entry.create' },
      () => {
        throw new Error('boom');
      },
    );
    expect(unexpected.ok).toBe(false);
  });

  it('supports createOperationRunner and preserves success Result values', async () => {
    const h = makeRuntime();
    const run = createOperationRunner(h.env);
    const value = await run({ operation: 'settings.update', source: 'settings' }, () => {
      h.clock.advance(50);
      return ok({ changed: true });
    });
    expect(value).toEqual({ ok: true, value: { changed: true } });
    expect(traces(h.storage)[0]).toMatchObject({ outcome: 'ok', durationMs: 50 });
  });

  it('tolerates clock failures, backwards durations, and non-domain result errors', async () => {
    const h = makeRuntime();
    const throwingClock = await runOperation(
      {
        ...h.env,
        operation: 'entry.create',
        now: () => {
          throw new Error('clock failed');
        },
      },
      () => ok('still works'),
    );
    expect(throwingClock).toEqual({ ok: true, value: 'still works' });
    expect(traces(h.storage).at(-1)).toMatchObject({ outcome: 'ok', durationMs: 0 });

    const invalidClock = await runOperation(
      { ...h.env, operation: 'entry.create', now: () => new Date('invalid') },
      () => ok('still works'),
    );
    expect(invalidClock).toEqual({ ok: true, value: 'still works' });

    const backwards = await runOperation({ ...h.env, operation: 'entry.create' }, () => {
      h.clock.advance(-500);
      return ok('backwards');
    });
    expect(backwards).toEqual({ ok: true, value: 'backwards' });
    expect(traces(h.storage).at(-1)).toMatchObject({ outcome: 'ok', durationMs: 0 });

    const weirdResult = {
      ok: false,
      error: { notADomainError: true },
    } as unknown as Result<string, DomainError>;
    const mapped = await runOperation<string>({ ...h.env, operation: 'entry.create' }, () =>
      Promise.resolve(weirdResult),
    );
    expect(mapped.ok).toBe(false);
    if (!mapped.ok && mapped.error.kind === 'failure') {
      expect(mapped.error.code).toBe(IncidentCode.UNEXPECTED_ERROR);
    }
    expect(incidents(h.storage).at(-1)?.code).toBe(IncidentCode.UNEXPECTED_ERROR);
  });
});
