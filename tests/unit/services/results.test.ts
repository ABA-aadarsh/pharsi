import { getIncidentTechnicalSummary } from '@/copy/presenters';
import { createLogger } from '@/core/logger';
import { mappedFailure } from '@/core/operations';
import { createDbFailure } from '@/db/errors';
import {
  IncidentCode,
  appFailure,
  cancelled,
  isAppFailure,
  isCancelled,
  isValidationError,
  validationError,
  type AppFailure,
} from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { createPlatformFailure } from '@/platform/contracts';
import {
  contextOptions,
  createServiceRunner,
  mapDbFailure,
  mapDbResult,
  mapPlatformFailure,
  queryOperationOptions,
  runServiceQuery,
  unwrapServiceResult,
  writeOperationOptions,
  type ServiceResult,
} from '@/services/results';
import { createFakeClock, createFakeIdGenerator } from '@/testing/platform-fakes';
import { MemoryLogStorage } from '../core/core-test-helpers';

function captureThrow(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  throw new Error('Expected action to throw');
}

function sampleFailure() {
  return appFailure({
    code: IncidentCode.DB_QUERY_FAILED,
    operation: 'entry.create',
    incidentId: '00000000-0000-4000-8000-000000000001',
    correlationId: '00000000-0000-4000-8000-000000000002',
    summary: getIncidentTechnicalSummary(IncidentCode.DB_QUERY_FAILED),
    context: { phase: 'query' },
    retryable: true,
  });
}

describe('service result helpers', () => {
  it('builds query and write operation options with safe context', () => {
    expect(queryOperationOptions()).toEqual({
      operation: 'db.query',
      context: { phase: 'query' },
    });
    expect(queryOperationOptions({ source: 'today', trigger: 'screen_load' })).toEqual({
      operation: 'db.query',
      source: 'today',
      context: { phase: 'query', source: 'today', trigger: 'screen_load' },
    });
    expect(writeOperationOptions('entry.create', { source: 'add', trigger: 'mutation' })).toEqual({
      operation: 'entry.create',
      source: 'add',
      context: { source: 'add', trigger: 'mutation' },
    });
    expect(writeOperationOptions('reminder.reconcile', undefined, { phase: 'list' })).toEqual({
      operation: 'reminder.reconcile',
      context: { phase: 'list' },
    });
    expect(contextOptions(undefined)).toBeUndefined();
    expect(contextOptions({})).toBeUndefined();
    expect(contextOptions({ source: 'today' })).toEqual({ source: 'today' });
    expect(contextOptions({ trigger: 'mutation' })).toEqual({ trigger: 'mutation' });
    expect(contextOptions({ source: 'today', trigger: 'mutation' })).toEqual({
      source: 'today',
      trigger: 'mutation',
    });
    expect(writeOperationOptions('entry.create', { source: 'add' })).toEqual({
      operation: 'entry.create',
      source: 'add',
      context: { source: 'add' },
    });
    expect(writeOperationOptions('entry.create', { trigger: 'mutation' })).toEqual({
      operation: 'entry.create',
      context: { trigger: 'mutation' },
    });
  });

  it('maps DB and platform failures to placeholder AppFailures and passes validation through', () => {
    const dbFailure = createDbFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'entries.list',
      context: { phase: 'query', reason: 'unknown' },
      retryable: true,
    });
    const mapped = mapDbFailure(dbFailure);
    expect(mapped).toMatchObject({
      kind: 'failure',
      code: IncidentCode.DB_QUERY_FAILED,
      summary: getIncidentTechnicalSummary(IncidentCode.DB_QUERY_FAILED),
      context: { phase: 'query', reason: 'unknown' },
      retryable: true,
      operation: '',
      incidentId: '',
      correlationId: '',
    });
    expect(mapDbFailure(dbFailure)).not.toBe(mapped);

    const dbErr = mapDbResult<string>(err(dbFailure));
    if (dbErr.ok) throw new Error('expected mapped error');
    expect(isAppFailure(dbErr.error)).toBe(true);

    const validation = validationError('name_in_use', { field: 'name' });
    const validationResult = mapDbResult<string>(err(validation));
    if (validationResult.ok) throw new Error('expected validation error');
    expect(validationResult.error).toBe(validation);

    expect(mapDbResult(ok('value'))).toEqual({ ok: true, value: 'value' });

    const platform = createPlatformFailure({
      code: IncidentCode.UNEXPECTED_ERROR,
      context: { phase: 'list', reason: 'unknown' },
      retryable: true,
    });
    const recoded = mapPlatformFailure(platform, IncidentCode.REMINDER_STATE_CHECK_FAILED, {
      phase: 'permission_check',
    });
    expect(recoded).toMatchObject({
      kind: 'failure',
      code: IncidentCode.REMINDER_STATE_CHECK_FAILED,
      summary: getIncidentTechnicalSummary(IncidentCode.REMINDER_STATE_CHECK_FAILED),
      context: { phase: 'permission_check', reason: 'unknown' },
      retryable: true,
    });
  });

  it('unwraps ok values and throws typed Error instances for failures, validation, and cancellation', () => {
    expect(unwrapServiceResult(ok(42))).toBe(42);

    const failure = sampleFailure();
    const thrownFailure = captureThrow(() => unwrapServiceResult(err(failure)));
    expect(thrownFailure).toBeInstanceOf(Error);
    expect(isAppFailure(thrownFailure)).toBe(true);
    expect(thrownFailure).toMatchObject({ ...failure });
    expect((thrownFailure as Error).message).toBe(failure.summary);

    const validation = validationError('amount_invalid', { field: 'amountMinor' });
    const thrownValidation = captureThrow(() => unwrapServiceResult(err(validation)));
    expect(thrownValidation).toBeInstanceOf(Error);
    expect(isValidationError(thrownValidation)).toBe(true);
    expect(thrownValidation).toMatchObject({ ...validation });
    expect((thrownValidation as Error).message).toContain('amount_invalid');

    const cancelledError = cancelled();
    const thrownCancelled = captureThrow(() => unwrapServiceResult(err(cancelledError)));
    expect(thrownCancelled).toBeInstanceOf(Error);
    expect(isCancelled(thrownCancelled)).toBe(true);
    expect((thrownCancelled as Error).message).toBe('Operation cancelled');
  });

  it('runs a Result-returning service function and unwraps success or throws the typed error', async () => {
    const value = await runServiceQuery(() => Promise.resolve(ok('done')));
    expect(value).toBe('done');

    const failure = sampleFailure();
    let caught: unknown = null;
    try {
      await runServiceQuery((): Promise<ServiceResult<string>> => Promise.resolve(err(failure)));
    } catch (error) {
      caught = error;
    }
    expect(isAppFailure(caught)).toBe(true);
    expect(caught).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED, operation: 'entry.create' });
  });

  it('runs operations through runOperation with tracing and failure-only narrowing', async () => {
    const clock = createFakeClock('2030-01-01T10:00:00.000Z');
    const ids = createFakeIdGenerator(1);
    const storage = new MemoryLogStorage();
    const logger = createLogger({
      storage,
      now: () => clock.now(),
      newId: () => ids.newId(),
      appVersion: '1.0.0',
      buildNumber: 1,
      androidApiLevel: 35,
    });
    const runner = createServiceRunner({ logger, clock, ids });

    const success = await runner.run(writeOperationOptions('entry.create', { source: 'add' }), () =>
      ok('created'),
    );
    expect(success).toEqual({ ok: true, value: 'created' });

    const failureOnly = await runner.runFailureOnly(
      queryOperationOptions({ source: 'today' }),
      () => ok(7),
    );
    expect(failureOnly).toEqual({ ok: true, value: 7 });

    const knownFailure = await runner.runFailureOnly(
      writeOperationOptions('entry.delete', { source: 'edit' }),
      () => err(mappedFailure(IncidentCode.DB_WRITE_FAILED, { phase: 'write' })),
    );
    if (knownFailure.ok) throw new Error('expected failure');
    expect(knownFailure.error).toMatchObject({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.delete',
      context: { phase: 'write', source: 'edit' },
    });
    expect(knownFailure.error.incidentId.length).toBeGreaterThan(0);
    expect(knownFailure.error.correlationId.length).toBeGreaterThan(0);

    // A failure-only handler returning validation is a programming error.
    const invalidFailureOnly = (): Promise<{ ok: false; error: AppFailure }> =>
      Promise.resolve(err(validationError('input_invalid'))) as unknown as Promise<{
        ok: false;
        error: AppFailure;
      }>;
    await expect(
      runner.runFailureOnly(queryOperationOptions(), invalidFailureOnly),
    ).rejects.toThrow(RangeError);

    // A regular handler may return validation/cancelled without incidents.
    const validationResult = await runner.run(
      writeOperationOptions('category.update', { source: 'settings' }),
      () => err(validationError('name_in_use')),
    );
    if (validationResult.ok) throw new Error('expected validation');
    expect(isValidationError(validationResult.error)).toBe(true);

    const cancelledResult = await runner.run(
      writeOperationOptions('entry.update', { source: 'edit' }),
      (): ServiceResult<string> => err(cancelled()),
    );
    if (cancelledResult.ok) throw new Error('expected cancelled');
    expect(isCancelled(cancelledResult.error)).toBe(true);

    const logs = await logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.delete',
      correlationId: knownFailure.error.correlationId,
      incidentId: knownFailure.error.incidentId,
    });
    expect(
      logs.traces.filter((trace) => trace.event === 'operation').map((trace) => trace.outcome),
    ).toEqual(['ok', 'ok', 'failed', 'cancelled']);
  });
});
