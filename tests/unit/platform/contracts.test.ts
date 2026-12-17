import { getIncidentTechnicalSummary } from '@/copy/presenters';
import { IncidentCode } from '@/domain/errors';
import {
  APP_DIRECTORIES,
  DATABASE_PATHS,
  LOG_FILE_NAMES_BY_INDEX,
  NOTIFICATION_CHANNEL_ID,
  REMINDER_CHECK_IN_URL,
  appendPath,
  cachePath,
  createPlatformFailure,
  documentPath,
  failedRestoreDatabasePath,
  isValidAppPath,
  isValidPathSegment,
  parentPath,
  platformFailureFromUnknown,
  recodePlatformFailure,
  rollbackDatabasePath,
  stagingDatabasePath,
} from '@/platform/contracts';

describe('platform contracts', () => {
  it('defines the fixed app-private paths used by logs, exports, and databases', () => {
    expect(APP_DIRECTORIES.database).toEqual(documentPath('database'));
    expect(APP_DIRECTORIES.diagnostics).toEqual(documentPath('diagnostics'));
    expect(APP_DIRECTORIES.exports).toEqual(cachePath('exports'));

    expect(DATABASE_PATHS.directory).toEqual(documentPath('database'));
    expect(DATABASE_PATHS.live).toEqual(documentPath('database', 'pharsi.db'));
    expect(DATABASE_PATHS.liveWal).toEqual(documentPath('database', 'pharsi.db-wal'));
    expect(DATABASE_PATHS.liveShm).toEqual(documentPath('database', 'pharsi.db-shm'));
    expect(DATABASE_PATHS.old).toEqual(documentPath('database', 'pharsi.db.old'));
    expect(DATABASE_PATHS.oldWal).toEqual(documentPath('database', 'pharsi.db.old-wal'));
    expect(DATABASE_PATHS.oldShm).toEqual(documentPath('database', 'pharsi.db.old-shm'));

    expect(stagingDatabasePath('abc-123')).toEqual(
      documentPath('database', 'pharsi.restore.abc-123.db'),
    );
    expect(rollbackDatabasePath('abc', 'main')).toEqual(
      documentPath('database', 'pharsi.db.rollback.abc'),
    );
    expect(rollbackDatabasePath('abc', 'wal')).toEqual(
      documentPath('database', 'pharsi.db.rollback.abc-wal'),
    );
    expect(rollbackDatabasePath('abc', 'shm')).toEqual(
      documentPath('database', 'pharsi.db.rollback.abc-shm'),
    );
    expect(failedRestoreDatabasePath('abc', 'main')).toEqual(
      documentPath('database', 'pharsi.failed-restore.abc.db'),
    );
    expect(failedRestoreDatabasePath('abc', 'wal')).toEqual(
      documentPath('database', 'pharsi.failed-restore.abc.db-wal'),
    );
  });

  it('builds and validates root-relative app paths without traversal segments', () => {
    const base = documentPath('diagnostics');
    expect(appendPath(base, 'diagnostics.0.jsonl')).toEqual(
      documentPath('diagnostics', 'diagnostics.0.jsonl'),
    );
    expect(parentPath(documentPath('database', 'pharsi.db'))).toEqual(documentPath('database'));
    expect(parentPath(documentPath())).toBeNull();

    expect(isValidPathSegment('pharsi.db')).toBe(true);
    expect(isValidPathSegment('..')).toBe(false);
    expect(isValidPathSegment('.')).toBe(false);
    expect(isValidPathSegment('')).toBe(false);
    expect(isValidPathSegment('a/b')).toBe(false);
    expect(isValidPathSegment('a\\b')).toBe(false);
    expect(isValidPathSegment('bad\u0000name')).toBe(false);

    expect(isValidAppPath(DATABASE_PATHS.live)).toBe(true);
    expect(isValidAppPath(documentPath('..'))).toBe(false);
    expect(isValidAppPath(cachePath('exports', '..', 'escape'))).toBe(false);
  });

  it('exposes the fixed notification and log constants', () => {
    expect(NOTIFICATION_CHANNEL_ID).toBe('daily-check-in');
    expect(REMINDER_CHECK_IN_URL).toBe('/today?checkIn=1');
    expect(LOG_FILE_NAMES_BY_INDEX).toEqual({
      0: 'diagnostics.0.jsonl',
      1: 'diagnostics.1.jsonl',
      2: 'diagnostics.2.jsonl',
    });
  });

  it('builds sanitized platform failures with fixed summaries', () => {
    const failure = createPlatformFailure({
      code: IncidentCode.BACKUP_WRITE_FAILED,
      context: { phase: 'temp_write', step: 'write_temp', reason: 'disk' },
      retryable: true,
    });
    expect(failure.kind).toBe('platform_failure');
    expect(failure.code).toBe(IncidentCode.BACKUP_WRITE_FAILED);
    expect(failure.summary).toBe(getIncidentTechnicalSummary(IncidentCode.BACKUP_WRITE_FAILED));
    expect(failure.context).toEqual({
      phase: 'temp_write',
      step: 'write_temp',
      reason: 'disk',
    });
    expect(failure.retryable).toBe(true);
  });

  it('maps unknown native errors to safe context without raw messages or paths', () => {
    const raw = Object.assign(
      new Error('Cannot write /data/user/0/com.pharsi.app/files/SECRET-AMOUNT-483921'),
      { code: 'EACCES' },
    );
    const failure = platformFailureFromUnknown(raw, {
      code: IncidentCode.CSV_EXPORT_FAILED,
      phase: 'temp_write',
    });
    expect(failure.code).toBe(IncidentCode.CSV_EXPORT_FAILED);
    expect(failure.context).toEqual({
      phase: 'temp_write',
      reason: 'permission',
      systemErrorCode: 'EACCES',
    });
    expect(JSON.stringify(failure)).not.toContain('SECRET-AMOUNT');
    expect(JSON.stringify(failure)).not.toContain('/data/user');
    expect(failure.retryable).toBe(true);
  });

  it('ignores unsafe error codes and maps numeric codes as sqliteCode', () => {
    const unsafe = Object.assign(new Error('disk full'), { code: 'bad code with spaces!!' });
    const failure = platformFailureFromUnknown(unsafe, {
      code: IncidentCode.DB_OPEN_FAILED,
      phase: 'open',
      reason: 'disk',
    });
    expect(failure.context.systemErrorCode).toBeUndefined();
    expect(failure.context.reason).toBe('disk');

    const numeric = Object.assign(new Error('sqlite issue'), { code: 5 });
    const sqliteFailure = platformFailureFromUnknown(numeric, {
      code: IncidentCode.DB_WRITE_FAILED,
      phase: 'write',
    });
    expect(sqliteFailure.context.sqliteCode).toBe(5);
  });

  it('re-codes failures for the caller operation while merging safe context', () => {
    const base = createPlatformFailure({
      code: IncidentCode.UNEXPECTED_ERROR,
      context: { phase: 'write', reason: 'permission', systemErrorCode: 'EACCES' },
      retryable: true,
    });
    const recoded = recodePlatformFailure(base, IncidentCode.RESTORE_SWAP_FAILED, {
      phase: 'swap',
    });
    expect(recoded.code).toBe(IncidentCode.RESTORE_SWAP_FAILED);
    expect(recoded.summary).toBe(getIncidentTechnicalSummary(IncidentCode.RESTORE_SWAP_FAILED));
    expect(recoded.context).toEqual({
      phase: 'swap',
      reason: 'permission',
      systemErrorCode: 'EACCES',
    });
    expect(recoded.retryable).toBe(true);
  });
});
