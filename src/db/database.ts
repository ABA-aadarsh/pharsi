/**
 * Database open, migration, version, and integrity pipeline (domain spec §10).
 *
 * This module is driver-agnostic: `SqliteConnection` is a tiny raw SQL
 * interface implemented by the Phase 4 expo-sqlite async adapter and by the
 * Node sql.js data-test harness. Repository functions receive the async Drizzle
 * handle (`AppDatabase`) built by that adapter. No Expo or React Native import
 * lives here.
 */
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import {
  drizzle,
  type RemoteCallback,
  type SqliteRemoteDatabase,
  type SqliteRemoteResult,
} from 'drizzle-orm/sqlite-proxy';
import { IncidentCode, type SafeContext, type SafePhase } from '@/domain/errors';
import { err, ok, type Result } from '@/domain/result';
import { createDbFailure, mapSqliteError, type DbFailure } from '@/db/errors';
import { APP_MIGRATIONS, type AppMigration } from '@/db/migrations';
import { parseSettingsRecord, type AppSettings } from '@/db/repositories/settings-repo';
import * as schema from '@/db/schema';

export const APP_SCHEMA_VERSION = 1;

export type SqliteValue = string | number | null | Uint8Array;

/**
 * Raw SQL connection contract. The platform adapter implements this over
 * expo-sqlite's async API; data tests implement it over sql.js. Every call
 * returns a promise so no database work runs synchronously on the JS thread.
 */
export interface SqliteConnection {
  /** Execute one SQL statement (or driver-supported script) without params. */
  exec(sql: string): Promise<void>;
  /** Execute one parameterized statement. */
  run(sql: string, params?: readonly SqliteValue[]): Promise<void>;
  /** Run a query and return rows as objects keyed by column alias. */
  query(
    sql: string,
    params?: readonly SqliteValue[],
  ): Promise<readonly Record<string, SqliteValue>[]>;
  close(): Promise<void>;
}

/** Async Drizzle database type shared by Phase 4 adapters and repositories. */
export type AppDatabase = SqliteRemoteDatabase<typeof schema>;

/** Common async Drizzle handle implemented by both `AppDatabase` and transactions. */
export type AppDatabaseExecutor = BaseSQLiteDatabase<'async', SqliteRemoteResult, typeof schema>;

type ProxyMethod = 'run' | 'all' | 'values' | 'get';

interface ProxyStatementResult {
  readonly rows: SqliteValue[] | SqliteValue[][] | undefined;
}

function toSqliteParam(param: unknown): SqliteValue {
  if (param === null || typeof param === 'string' || typeof param === 'number') {
    return param;
  }
  if (typeof param === 'boolean') return param ? 1 : 0;
  if (param instanceof Uint8Array) return param;
  throw new TypeError('Unsupported SQLite parameter type');
}

function rowValues(row: Readonly<Record<string, SqliteValue>>): SqliteValue[] {
  // SQLite returns result columns in SELECT order; object keys keep insertion
  // order for identifier aliases, which is what Drizzle's row mapper expects.
  return Object.values(row);
}

async function executeProxyStatement(
  connection: SqliteConnection,
  sql: string,
  params: readonly unknown[],
  method: ProxyMethod,
): Promise<ProxyStatementResult> {
  const sqliteParams = params.map(toSqliteParam);
  if (method === 'run') {
    await connection.run(sql, sqliteParams);
    return { rows: [] };
  }
  const rows = await connection.query(sql, sqliteParams);
  if (method === 'get') {
    const row = rows[0];
    return { rows: row === undefined ? undefined : rowValues(row) };
  }
  return { rows: rows.map(rowValues) };
}

/**
 * Adapt the async raw connection to Drizzle's async sqlite-proxy driver.
 *
 * `all` and `values` return ordered value arrays for every row; `get` returns
 * one row's value array (or undefined when there is no row); `run` returns an
 * empty row list.
 */
export function createAppDatabase(connection: SqliteConnection): AppDatabase {
  const callback = (
    sql: string,
    params: unknown[],
    method: ProxyMethod,
  ): Promise<ProxyStatementResult> => executeProxyStatement(connection, sql, params, method);
  // Drizzle's callback type declares `rows` as a required array even though its
  // sqlite-proxy session treats a falsy `rows` from `get` as "no row". Keep the
  // single boundary assertion here rather than lying in the connection layer.
  return drizzle(callback as unknown as RemoteCallback, { schema });
}

export type JournalMode = 'wal' | 'delete' | 'memory';

export interface OpenDatabaseOptions {
  /** Live databases use WAL; restore staging uses DELETE; in-memory skips WAL. */
  readonly journalMode?: JournalMode;
  readonly busyTimeoutMs?: number;
  /** Override for tests; production always uses the bundled migrations. */
  readonly migrations?: readonly AppMigration[];
}

export interface PragmaOptions {
  readonly journalMode?: JournalMode;
  readonly busyTimeoutMs?: number;
}

export type IntegrityCheckName = 'quick_check' | 'integrity_check';

export interface IntegrityCheckResult {
  readonly check: IntegrityCheckName;
}

export interface SchemaOutcome {
  readonly schemaVersion: number;
  readonly appliedMigrationTags: readonly string[];
}

export interface MigrationOutcome {
  readonly appliedMigrationTags: readonly string[];
  readonly appliedCount: number;
}

export interface PreparedAppDatabase {
  readonly connection: SqliteConnection;
  readonly schemaVersion: number;
  readonly appliedMigrationTags: readonly string[];
  readonly journalMode: JournalMode;
  readonly integrityCheck: IntegrityCheckName;
  readonly settings: AppSettings;
}

const MIGRATIONS_TABLE = '__drizzle_migrations';
const STATEMENT_BREAKPOINT = '--> statement-breakpoint';
const MIGRATIONS_TABLE_DDL = `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
  id SERIAL PRIMARY KEY,
  hash text NOT NULL,
  created_at numeric
)`;

function firstColumnValue(row: Record<string, SqliteValue> | undefined): SqliteValue | undefined {
  if (row === undefined) return undefined;
  const values = Object.values(row);
  return values[0];
}

export function splitMigrationStatements(sql: string): string[] {
  return sql
    .split(STATEMENT_BREAKPOINT)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

function validateBusyTimeout(busyTimeoutMs: number): number {
  if (!Number.isSafeInteger(busyTimeoutMs) || busyTimeoutMs < 0) {
    throw new RangeError('busyTimeoutMs must be a non-negative safe integer');
  }
  return busyTimeoutMs;
}

/**
 * Apply connection PRAGMAs. Rejects on driver failure; callers map to
 * DB_OPEN_FAILED.
 */
export async function applyConnectionPragmas(
  connection: SqliteConnection,
  options: PragmaOptions = {},
): Promise<void> {
  const journalMode = options.journalMode ?? 'wal';
  const busyTimeoutMs = validateBusyTimeout(options.busyTimeoutMs ?? 5000);
  await connection.exec('PRAGMA foreign_keys = ON');
  await connection.exec(`PRAGMA busy_timeout = ${String(busyTimeoutMs)}`);
  const fkRows = await connection.query('PRAGMA foreign_keys');
  const fkValue = firstColumnValue(fkRows[0]);
  if (fkValue !== 1) {
    throw new RangeError('PRAGMA foreign_keys could not be enabled');
  }
  if (journalMode !== 'memory') {
    await connection.exec(`PRAGMA journal_mode = ${journalMode === 'wal' ? 'WAL' : 'DELETE'}`);
    await connection.exec('PRAGMA synchronous = NORMAL');
  }
}

/** Read `PRAGMA user_version`; rejects if the driver returns an invalid value. */
export async function readUserVersion(connection: SqliteConnection): Promise<number> {
  const rows = await connection.query('PRAGMA user_version');
  const value = firstColumnValue(rows[0]);
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new RangeError('PRAGMA user_version returned an invalid value');
  }
  return value;
}

function operationFailure(
  code: DbFailure['code'],
  operation: string,
  phase: SafePhase,
  context: SafeContext = {},
): DbFailure {
  return createDbFailure({
    code,
    operation,
    context: { phase, ...context },
  });
}

async function readLastAppliedMillis(connection: SqliteConnection): Promise<number | null> {
  const rows = await connection.query(
    `SELECT created_at FROM ${MIGRATIONS_TABLE} ORDER BY created_at DESC LIMIT 1`,
  );
  const raw = firstColumnValue(rows[0]);
  if (raw === undefined || raw === null) return null;
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
  if (!Number.isFinite(value)) {
    throw new RangeError('Migration ledger created_at is invalid');
  }
  return value;
}

async function rollbackPreservingError(
  connection: SqliteConnection,
  originalError: unknown,
): Promise<never> {
  try {
    await connection.exec('ROLLBACK');
  } catch (_rollbackError) {
    throw originalError;
  }
  throw originalError;
}

/**
 * Execute pending migrations in journal order, each inside one transaction with
 * its ledger row. The migration that raises the schema version sets
 * `PRAGMA user_version` inside that same transaction.
 */
export async function runPendingMigrations(
  connection: SqliteConnection,
  migrations: readonly AppMigration[] = APP_MIGRATIONS,
  expectedFinalVersion?: number,
): Promise<Result<MigrationOutcome, DbFailure>> {
  try {
    await connection.exec(MIGRATIONS_TABLE_DDL);
    const lastAppliedMillis = await readLastAppliedMillis(connection);
    const pending = migrations.filter(
      (migration) => lastAppliedMillis === null || migration.folderMillis > lastAppliedMillis,
    );
    const appliedMigrationTags: string[] = [];

    for (const [index, migration] of pending.entries()) {
      const statements = splitMigrationStatements(migration.sql);
      if (statements.length === 0) {
        throw new RangeError('Migration has no SQL statements');
      }
      try {
        await connection.exec('BEGIN');
        for (const statement of statements) {
          await connection.exec(statement);
        }
        if (expectedFinalVersion !== undefined && index === pending.length - 1) {
          const versionInTransaction = await readUserVersion(connection);
          if (versionInTransaction !== expectedFinalVersion) {
            throw new RangeError(
              `Migration did not set user_version to expected schema version ${String(expectedFinalVersion)}`,
            );
          }
        }
        await connection.run(
          `INSERT INTO ${MIGRATIONS_TABLE} ("hash", "created_at") VALUES (?, ?)`,
          [migration.hash, migration.folderMillis],
        );
        await connection.exec('COMMIT');
      } catch (error) {
        return await rollbackPreservingError(connection, error);
      }
      appliedMigrationTags.push(migration.tag);
    }

    return ok({ appliedMigrationTags, appliedCount: appliedMigrationTags.length });
  } catch (error) {
    return err(
      mapSqliteError(error, {
        code: IncidentCode.DB_MIGRATION_FAILED,
        operation: 'database.migrate',
        phase: 'migrate',
      }),
    );
  }
}

/**
 * Check `user_version` against APP_SCHEMA_VERSION; reject newer schemas before
 * any migration work, otherwise apply pending migrations and verify the final
 * version.
 */
export async function ensureSchemaVersion(
  connection: SqliteConnection,
  migrations: readonly AppMigration[] = APP_MIGRATIONS,
): Promise<Result<SchemaOutcome, DbFailure>> {
  let currentVersion: number;
  try {
    currentVersion = await readUserVersion(connection);
  } catch (error) {
    return err(
      mapSqliteError(error, {
        code: IncidentCode.DB_OPEN_FAILED,
        operation: 'database.open',
        phase: 'version_check',
      }),
    );
  }

  if (currentVersion > APP_SCHEMA_VERSION) {
    return err(
      operationFailure(IncidentCode.DB_SCHEMA_NEWER_THAN_APP, 'database.migrate', 'version_check', {
        schemaVersion: currentVersion,
        expectedSchemaVersion: APP_SCHEMA_VERSION,
        reason: 'unsupported_version',
      }),
    );
  }

  if (currentVersion === APP_SCHEMA_VERSION) {
    return ok({ schemaVersion: currentVersion, appliedMigrationTags: [] });
  }

  const migrationResult = await runPendingMigrations(connection, migrations, APP_SCHEMA_VERSION);
  if (!migrationResult.ok) return migrationResult;

  if (migrationResult.value.appliedCount === 0) {
    return err(
      operationFailure(IncidentCode.DB_MIGRATION_FAILED, 'database.migrate', 'migrate', {
        reason: 'schema',
        schemaVersion: currentVersion,
        expectedSchemaVersion: APP_SCHEMA_VERSION,
      }),
    );
  }

  let finalVersion: number;
  try {
    finalVersion = await readUserVersion(connection);
  } catch (error) {
    return err(
      mapSqliteError(error, {
        code: IncidentCode.DB_MIGRATION_FAILED,
        operation: 'database.migrate',
        phase: 'migrate',
      }),
    );
  }

  if (finalVersion !== APP_SCHEMA_VERSION) {
    return err(
      operationFailure(IncidentCode.DB_MIGRATION_FAILED, 'database.migrate', 'migrate', {
        reason: 'schema',
        schemaVersion: finalVersion,
        expectedSchemaVersion: APP_SCHEMA_VERSION,
      }),
    );
  }

  return ok({
    schemaVersion: finalVersion,
    appliedMigrationTags: migrationResult.value.appliedMigrationTags,
  });
}

function isSingleOkRow(rows: readonly Record<string, SqliteValue>[]): boolean {
  if (rows.length !== 1) return false;
  const value = firstColumnValue(rows[0]);
  return value === 'ok';
}

/** Run `PRAGMA quick_check`, falling back to `integrity_check` when needed. */
export async function runIntegrityCheck(
  connection: SqliteConnection,
): Promise<Result<IntegrityCheckResult, DbFailure>> {
  try {
    const quickRows = await connection.query('PRAGMA quick_check');
    if (isSingleOkRow(quickRows)) {
      return ok({ check: 'quick_check' });
    }
    const fullRows = await connection.query('PRAGMA integrity_check');
    if (isSingleOkRow(fullRows)) {
      return ok({ check: 'integrity_check' });
    }
    return err(
      operationFailure(IncidentCode.DB_INTEGRITY_CHECK_FAILED, 'database.integrity', 'integrity', {
        reason: 'unknown',
      }),
    );
  } catch (error) {
    return err(
      mapSqliteError(error, {
        code: IncidentCode.DB_INTEGRITY_CHECK_FAILED,
        operation: 'database.integrity',
        phase: 'integrity',
      }),
    );
  }
}

const SETTINGS_SELECT_SQL = `SELECT
  id,
  theme_mode AS "themeMode",
  reminder_enabled AS "reminderEnabled",
  reminder_hour AS "reminderHour",
  reminder_minute AS "reminderMinute",
  onboarding_completed_at AS "onboardingCompletedAt",
  tracking_started_on AS "trackingStartedOn",
  last_backup_at AS "lastBackupAt",
  last_backup_file_name AS "lastBackupFileName",
  created_at AS "createdAt",
  updated_at AS "updatedAt"
FROM app_settings WHERE id = 1`;

/** Validate that the single settings row exists and satisfies invariants. */
export async function validateSettingsConnection(
  connection: SqliteConnection,
): Promise<Result<AppSettings, DbFailure>> {
  try {
    const rows = await connection.query(SETTINGS_SELECT_SQL);
    const row = rows[0];
    if (row === undefined) {
      return err(
        operationFailure(
          IncidentCode.DB_INTEGRITY_CHECK_FAILED,
          'database.integrity',
          'integrity',
          { reason: 'invalid_settings' },
        ),
      );
    }
    const parsed = parseSettingsRecord(row);
    if (!parsed.ok) {
      return err(
        operationFailure(
          IncidentCode.DB_INTEGRITY_CHECK_FAILED,
          'database.integrity',
          'integrity',
          { reason: 'invalid_settings' },
        ),
      );
    }
    return ok(parsed.value);
  } catch (error) {
    return err(
      mapSqliteError(error, {
        code: IncidentCode.DB_INTEGRITY_CHECK_FAILED,
        operation: 'database.integrity',
        phase: 'integrity',
      }),
    );
  }
}

/**
 * Full open sequence for a supplied connection: PRAGMAs, version check and
 * migrations, integrity check, and settings-row validation. Failure never
 * deletes or repairs data.
 */
export async function openAppDatabase(
  connection: SqliteConnection,
  options: OpenDatabaseOptions = {},
): Promise<Result<PreparedAppDatabase, DbFailure>> {
  const journalMode = options.journalMode ?? 'wal';
  try {
    await applyConnectionPragmas(connection, {
      journalMode,
      ...(options.busyTimeoutMs !== undefined ? { busyTimeoutMs: options.busyTimeoutMs } : {}),
    });
  } catch (error) {
    return err(
      mapSqliteError(error, {
        code: IncidentCode.DB_OPEN_FAILED,
        operation: 'database.open',
        phase: 'open',
      }),
    );
  }

  const schemaResult = await ensureSchemaVersion(connection, options.migrations ?? APP_MIGRATIONS);
  if (!schemaResult.ok) return schemaResult;

  const integrityResult = await runIntegrityCheck(connection);
  if (!integrityResult.ok) return integrityResult;

  const settingsResult = await validateSettingsConnection(connection);
  if (!settingsResult.ok) return settingsResult;

  return ok({
    connection,
    schemaVersion: schemaResult.value.schemaVersion,
    appliedMigrationTags: schemaResult.value.appliedMigrationTags,
    journalMode,
    integrityCheck: integrityResult.value.check,
    settings: settingsResult.value,
  });
}
