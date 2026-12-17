import {
  createDbFailure,
  extractSqliteErrorDetails,
  isDbFailure,
  mapSqliteError,
  runQuery,
  runWrite,
  toAppFailure,
} from '@/db/errors';
import { IncidentCode, validationError } from '@/domain/errors';
import { err, ok } from '@/domain/result';

describe('db errors and SQLite mapping', () => {
  it('extracts only safe SQLite metadata and classifies reasons', () => {
    expect(extractSqliteErrorDetails(new Error('UNIQUE constraint failed: t.x'))).toEqual({
      reason: 'constraint',
      sqliteMessage: 'UNIQUE constraint failed: t.x',
    });
    expect(extractSqliteErrorDetails('FOREIGN KEY constraint failed')).toEqual({
      reason: 'constraint',
      sqliteMessage: 'FOREIGN KEY constraint failed',
    });

    const coded = Object.assign(new Error('database or disk is full'), { code: 13 });
    expect(extractSqliteErrorDetails(coded)).toEqual({
      reason: 'disk',
      sqliteCode: 13,
      sqliteMessage: 'database or disk is full',
    });

    const busy = Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
    expect(extractSqliteErrorDetails(busy)).toEqual({
      reason: 'unavailable',
      systemErrorCode: 'SQLITE_BUSY',
      sqliteMessage: 'database is locked',
    });

    expect(
      extractSqliteErrorDetails(new Error('attempt to write a readonly database')).reason,
    ).toBe('permission');
    expect(extractSqliteErrorDetails(new Error('no such table: entries')).reason).toBe('schema');
    expect(extractSqliteErrorDetails(new Error('near "x": syntax error'))).toEqual({
      reason: 'schema',
    });
    expect(extractSqliteErrorDetails(new Error('plain failure')).reason).toBe('unknown');
    expect(extractSqliteErrorDetails({ code: 2_000_000, message: 'not allowed' })).toEqual({
      reason: 'unknown',
      sqliteMessage: 'not allowed',
    });
    expect(extractSqliteErrorDetails({ code: 'bad code!', message: 42 })).toEqual({
      reason: 'unknown',
    });
    expect(extractSqliteErrorDetails(42)).toEqual({ reason: 'unknown' });
    expect(extractSqliteErrorDetails(new Error('x'.repeat(300))).sqliteMessage).toHaveLength(200);
    expect(extractSqliteErrorDetails(new Error('message with \u0001 control'))).toEqual({
      reason: 'unknown',
    });
  });

  it('builds safe failures for every database incident code', () => {
    const codes = [
      IncidentCode.DB_OPEN_FAILED,
      IncidentCode.DB_MIGRATION_FAILED,
      IncidentCode.DB_SCHEMA_NEWER_THAN_APP,
      IncidentCode.DB_INTEGRITY_CHECK_FAILED,
      IncidentCode.DB_QUERY_FAILED,
      IncidentCode.DB_WRITE_FAILED,
    ] as const;
    for (const code of codes) {
      const failure = createDbFailure({
        code,
        operation: 'op',
        context: { phase: 'query' },
      });
      expect(failure).toMatchObject({
        kind: 'db_failure',
        code,
        operation: 'op',
        retryable: false,
        context: { phase: 'query' },
      });
      expect(failure.summary.length).toBeGreaterThan(0);
      expect(isDbFailure(failure)).toBe(true);
    }
    expect(isDbFailure(null)).toBe(false);
    expect(isDbFailure({ kind: 'validation' })).toBe(false);

    const mapped = mapSqliteError(
      Object.assign(new Error('CHECK constraint failed: x'), { code: 19 }),
      {
        code: IncidentCode.DB_WRITE_FAILED,
        operation: 'write.op',
        phase: 'write',
        reason: 'constraint',
        retryable: true,
      },
    );
    expect(mapped).toMatchObject({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'write.op',
      retryable: true,
      context: {
        phase: 'write',
        reason: 'constraint',
        sqliteCode: 19,
        sqliteMessage: 'CHECK constraint failed: x',
      },
    });
  });

  it('unwraps Drizzle-style wrapped causes before classifying SQLite metadata', () => {
    const sqliteError = Object.assign(new Error('database disk image is malformed'), { code: 11 });
    const wrapped = Object.assign(new Error('Failed query: PRAGMA quick_check\nparams: '), {
      cause: sqliteError,
    });
    expect(extractSqliteErrorDetails(wrapped)).toEqual({
      reason: 'disk',
      sqliteCode: 11,
      sqliteMessage: 'database disk image is malformed',
    });
    const cycle = Object.assign(new Error('plain'), {});
    cycle.cause = cycle;
    expect(extractSqliteErrorDetails(cycle)).toEqual({
      reason: 'unknown',
      sqliteMessage: 'plain',
    });
  });

  it('wraps query/write throws and rejections and preserves validation results', async () => {
    const validation = validationError('input_invalid', { field: 'x' });
    expect(await runQuery('q', () => ok(7))).toEqual({ ok: true, value: 7 });
    expect(await runQuery('q', () => err(validation))).toEqual({
      ok: false,
      error: validation,
    });
    expect(await runWrite('w', () => err(validation))).toEqual({
      ok: false,
      error: validation,
    });

    const queryResult = await runQuery('read.op', () => {
      throw new Error('no such table: entries');
    });
    expect(queryResult.ok).toBe(false);
    if (!queryResult.ok && isDbFailure(queryResult.error)) {
      expect(queryResult.error.code).toBe(IncidentCode.DB_QUERY_FAILED);
      expect(queryResult.error.operation).toBe('read.op');
      expect(queryResult.error.context.phase).toBe('query');
      expect(queryResult.error.context.reason).toBe('schema');
      expect(queryResult.error.context.sqliteMessage).toBe('no such table: entries');
    }

    const writeResult = await runWrite('write.op', () => {
      throw new Error('UNIQUE constraint failed: categories.id');
    });
    expect(writeResult.ok).toBe(false);
    if (!writeResult.ok && isDbFailure(writeResult.error)) {
      expect(writeResult.error.code).toBe(IncidentCode.DB_WRITE_FAILED);
      expect(writeResult.error.context.phase).toBe('write');
      expect(writeResult.error.context.reason).toBe('constraint');
    }

    const rejectedRead = await runQuery('read.reject', () =>
      Promise.reject(new Error('no such table: categories')),
    );
    expect(rejectedRead.ok).toBe(false);
    if (!rejectedRead.ok && isDbFailure(rejectedRead.error)) {
      expect(rejectedRead.error.code).toBe(IncidentCode.DB_QUERY_FAILED);
      expect(rejectedRead.error.context.reason).toBe('schema');
      expect(rejectedRead.error.context.sqliteMessage).toBe('no such table: categories');
    }

    const rejectedWrite = await runWrite('write.reject', () =>
      Promise.reject(new Error('FOREIGN KEY constraint failed')),
    );
    expect(rejectedWrite.ok).toBe(false);
    if (!rejectedWrite.ok && isDbFailure(rejectedWrite.error)) {
      expect(rejectedWrite.error.code).toBe(IncidentCode.DB_WRITE_FAILED);
      expect(rejectedWrite.error.context.phase).toBe('write');
      expect(rejectedWrite.error.context.reason).toBe('constraint');
      expect(rejectedWrite.error.context.sqliteMessage).toBe('FOREIGN KEY constraint failed');
    }
  });

  it('converts a DbFailure into a domain AppFailure', () => {
    const failure = createDbFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'entries.list',
      context: { phase: 'query', reason: 'schema', sqliteCode: 1 },
      retryable: true,
    });
    expect(toAppFailure(failure, { incidentId: 'inc-1', correlationId: 'corr-1' })).toEqual({
      kind: 'failure',
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'entries.list',
      incidentId: 'inc-1',
      correlationId: 'corr-1',
      summary: failure.summary,
      context: failure.context,
      retryable: true,
    });
  });
});
