/**
 * Typed database failures and SQLite error mapping (domain spec §10,
 * diagnostics spec §4.3 and §5). Repositories never log incidents; they return
 * safe typed failures that the service boundary converts with `toAppFailure`.
 */
import {
  IncidentCode,
  appFailure,
  type AppFailure,
  type SafeContext,
  type SafePhase,
  type SafeReason,
  type ValidationError,
} from '@/domain/errors';
import { err, type Result } from '@/domain/result';

export type DbFailureCode =
  | IncidentCode.DB_OPEN_FAILED
  | IncidentCode.DB_MIGRATION_FAILED
  | IncidentCode.DB_SCHEMA_NEWER_THAN_APP
  | IncidentCode.DB_INTEGRITY_CHECK_FAILED
  | IncidentCode.DB_QUERY_FAILED
  | IncidentCode.DB_WRITE_FAILED;

export interface DbFailure {
  readonly kind: 'db_failure';
  readonly code: DbFailureCode;
  readonly operation: string;
  readonly summary: string;
  readonly context: SafeContext;
  readonly retryable: boolean;
}

export type DbResult<T> = Result<T, ValidationError | DbFailure>;

const FAILURE_SUMMARIES: Readonly<Record<DbFailureCode, string>> = {
  [IncidentCode.DB_OPEN_FAILED]: 'The SQLite database could not be opened or configured.',
  [IncidentCode.DB_MIGRATION_FAILED]: 'Applying database migrations failed.',
  [IncidentCode.DB_SCHEMA_NEWER_THAN_APP]: 'The database schema is newer than this app supports.',
  [IncidentCode.DB_INTEGRITY_CHECK_FAILED]:
    'The database failed its integrity check or settings were invalid.',
  [IncidentCode.DB_QUERY_FAILED]: 'A database read failed.',
  [IncidentCode.DB_WRITE_FAILED]: 'A database write or transaction failed.',
};

export interface CreateDbFailureInput {
  readonly code: DbFailureCode;
  readonly operation: string;
  readonly context: SafeContext;
  readonly retryable?: boolean;
}

export function createDbFailure(input: CreateDbFailureInput): DbFailure {
  return {
    kind: 'db_failure',
    code: input.code,
    operation: input.operation,
    summary: FAILURE_SUMMARIES[input.code],
    context: input.context,
    retryable: input.retryable ?? false,
  };
}

export function isDbFailure(value: unknown): value is DbFailure {
  return (
    typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'db_failure'
  );
}

const SAFE_CODE_PATTERN = /^[A-Za-z0-9_.\-]{1,60}$/;
const SAFE_SQLITE_MESSAGE_PATTERN = /^[A-Za-z0-9_ .,:()[\]+\-]{0,200}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function sanitizeSqliteMessage(message: string): string | undefined {
  const truncated = message.slice(0, 200);
  return SAFE_SQLITE_MESSAGE_PATTERN.test(truncated) ? truncated : undefined;
}

function classifySqliteReason(message: string): SafeReason {
  const lower = message.toLowerCase();
  if (
    lower.includes('unique constraint') ||
    lower.includes('foreign key') ||
    lower.includes('check constraint') ||
    lower.includes('not null') ||
    lower.includes('constraint')
  ) {
    return 'constraint';
  }
  if (
    lower.includes('disk') ||
    lower.includes('database or disk is full') ||
    lower.includes('ioerr')
  ) {
    return 'disk';
  }
  if (lower.includes('permission') || lower.includes('readonly') || lower.includes('read-only')) {
    return 'permission';
  }
  if (
    lower.includes('locked') ||
    lower.includes('busy') ||
    lower.includes('unable to open database file')
  ) {
    return 'unavailable';
  }
  if (
    lower.includes('syntax error') ||
    lower.includes('no such table') ||
    lower.includes('no such column') ||
    lower.includes('already exists')
  ) {
    return 'schema';
  }
  return 'unknown';
}

export interface SqliteErrorDetails {
  readonly sqliteCode?: number;
  readonly sqliteMessage?: string;
  readonly systemErrorCode?: string;
  readonly reason: SafeReason;
}

const MAX_CAUSE_DEPTH = 4;

function unwrapErrorCause(error: unknown): unknown {
  let current = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH; depth += 1) {
    if (!isRecord(current) || current.cause === undefined || current.cause === current) {
      break;
    }
    current = current.cause;
  }
  return current;
}

/** Extract only allowlisted SQLite error metadata; never raw error objects. */
export function extractSqliteErrorDetails(error: unknown): SqliteErrorDetails {
  // Drizzle wraps driver rejections in DrizzleQueryError with the SQLite error
  // as `cause`; classify the underlying driver error when present.
  const source = unwrapErrorCause(error);
  let message = '';
  let sqliteCode: number | undefined;
  let systemErrorCode: string | undefined;

  if (source instanceof Error) message = source.message;
  else if (typeof source === 'string') message = source;

  if (isRecord(source)) {
    const rawCode = source.code;
    if (
      typeof rawCode === 'number' &&
      Number.isInteger(rawCode) &&
      rawCode >= -1_000_000 &&
      rawCode <= 1_000_000
    ) {
      sqliteCode = rawCode;
    } else if (typeof rawCode === 'string' && SAFE_CODE_PATTERN.test(rawCode)) {
      systemErrorCode = rawCode;
    }
    if (typeof source.message === 'string') message = source.message;
  }

  const sqliteMessage = message.length === 0 ? undefined : sanitizeSqliteMessage(message);
  const reason = classifySqliteReason(message);
  return {
    ...(sqliteCode !== undefined ? { sqliteCode } : {}),
    ...(sqliteMessage !== undefined ? { sqliteMessage } : {}),
    ...(systemErrorCode !== undefined ? { systemErrorCode } : {}),
    reason,
  };
}

export interface MapSqliteErrorOptions {
  readonly code: DbFailureCode;
  readonly operation: string;
  readonly phase: SafePhase;
  readonly reason?: SafeReason;
  readonly retryable?: boolean;
}

export function mapSqliteError(error: unknown, options: MapSqliteErrorOptions): DbFailure {
  const details = extractSqliteErrorDetails(error);
  const context: SafeContext = {
    phase: options.phase,
    reason: options.reason ?? details.reason,
    ...(details.sqliteCode !== undefined ? { sqliteCode: details.sqliteCode } : {}),
    ...(details.sqliteMessage !== undefined ? { sqliteMessage: details.sqliteMessage } : {}),
    ...(details.systemErrorCode !== undefined ? { systemErrorCode: details.systemErrorCode } : {}),
  };
  return createDbFailure({
    code: options.code,
    operation: options.operation,
    context,
    ...(options.retryable !== undefined ? { retryable: options.retryable } : {}),
  });
}

/** Run an async read and map thrown/rejected failures to a safe typed failure. */
export async function runQuery<T>(
  operation: string,
  fn: () => DbResult<T> | Promise<DbResult<T>>,
): Promise<DbResult<T>> {
  try {
    return await fn();
  } catch (error) {
    return err(
      mapSqliteError(error, {
        code: IncidentCode.DB_QUERY_FAILED,
        operation,
        phase: 'query',
      }),
    );
  }
}

/** Run an async write/transaction and map thrown/rejected failures to a typed failure. */
export async function runWrite<T>(
  operation: string,
  fn: () => DbResult<T> | Promise<DbResult<T>>,
): Promise<DbResult<T>> {
  try {
    return await fn();
  } catch (error) {
    return err(
      mapSqliteError(error, {
        code: IncidentCode.DB_WRITE_FAILED,
        operation,
        phase: 'write',
      }),
    );
  }
}

export interface AppFailureIdentity {
  readonly incidentId: string;
  readonly correlationId: string;
}

/** Convert a repository/database failure into the domain AppFailure shape. */
export function toAppFailure(failure: DbFailure, identity: AppFailureIdentity): AppFailure {
  return appFailure({
    code: failure.code,
    operation: failure.operation,
    incidentId: identity.incidentId,
    correlationId: identity.correlationId,
    summary: failure.summary,
    context: failure.context,
    retryable: failure.retryable,
  });
}
