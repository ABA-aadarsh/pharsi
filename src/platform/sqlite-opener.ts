/**
 * Async SQLite opener and connection adapter over expo-sqlite (architecture
 * spec §6.2; backup spec §4.3).
 *
 * Uses only the async expo-sqlite API (`openDatabaseAsync`, `execAsync`,
 * `runAsync`, `getAllAsync`, `closeAsync`); no `*Sync` calls exist here.
 * `SqliteConnection` structurally matches `src/db/database.ts`, so database
 * code accepts this connection without this file importing `src/db`.
 * Open/pragma/checkpoint/swap failures return safe PlatformFailures; raw
 * connection methods may reject for the db layer to wrap.
 */
import * as SQLite from 'expo-sqlite';
import { IncidentCode, type SafePhase } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import {
  DATABASE_PATHS,
  LIVE_BUSY_TIMEOUT_MS,
  STAGING_BUSY_TIMEOUT_MS,
  createPlatformFailure,
  isValidAppPath,
  isValidPathSegment,
  platformFailureFromUnknown,
  recodePlatformFailure,
  stagingDatabasePath,
  type AppFileStore,
  type AppPath,
  type OpenedSqliteDatabase,
  type PlatformResult,
  type SqliteConnection,
  type SqliteJournalMode,
  type SqliteOpener,
  type SqliteValue,
} from '@/platform/contracts';
import { expoFileStore } from '@/platform/file-store';
import { createIdGenerator } from '@/platform/ids';

type SqliteBindValue = SQLite.SQLiteBindValue;

export interface SqliteOpenerOptions {
  readonly fileStore?: AppFileStore;
  readonly newId?: () => string;
}

export interface ApplyPragmasOptions {
  readonly journalMode: SqliteJournalMode;
  readonly busyTimeoutMs: number;
}

function toBindParams(params: readonly SqliteValue[] | undefined): SqliteBindValue[] {
  const result: SqliteBindValue[] = [];
  for (const param of params ?? []) {
    if (param instanceof Uint8Array) {
      result.push(new Uint8Array(param));
    } else {
      result.push(param);
    }
  }
  return result;
}

function normalizeCell(value: unknown): SqliteValue {
  if (value === null || typeof value === 'string' || typeof value === 'number') return value;
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (typeof value === 'boolean') return value ? 1 : 0;
  throw new TypeError('Unsupported SQLite result value');
}

function normalizeRows(
  rows: readonly Record<string, unknown>[],
): readonly Record<string, SqliteValue>[] {
  return rows.map((row) => {
    const normalized: Record<string, SqliteValue> = {};
    for (const [key, value] of Object.entries(row)) {
      normalized[key] = normalizeCell(value);
    }
    return normalized;
  });
}

/** Wrap an async expo-sqlite database in the structural SqliteConnection contract. */
export function createSqliteConnection(database: SQLite.SQLiteDatabase): SqliteConnection {
  return {
    exec(sql: string): Promise<void> {
      return database.execAsync(sql);
    },
    async run(sql: string, params?: readonly SqliteValue[]): Promise<void> {
      await database.runAsync(sql, toBindParams(params));
    },
    async query(
      sql: string,
      params?: readonly SqliteValue[],
    ): Promise<readonly Record<string, SqliteValue>[]> {
      const rows = await database.getAllAsync<Record<string, unknown>>(sql, toBindParams(params));
      return normalizeRows(rows);
    },
    close(): Promise<void> {
      return database.closeAsync();
    },
  };
}

function firstColumnValue(row: Record<string, SqliteValue> | undefined): SqliteValue | undefined {
  if (row === undefined) return undefined;
  return Object.values(row)[0];
}

/**
 * Apply connection PRAGMAs: foreign_keys ON, busy_timeout, journal_mode
 * (live WAL, staging DELETE), synchronous NORMAL. Rejects on failure; callers
 * map to a safe PlatformFailure.
 */
export async function applySqlitePragmas(
  connection: SqliteConnection,
  options: ApplyPragmasOptions,
): Promise<void> {
  await connection.exec('PRAGMA foreign_keys = ON');
  await connection.exec(`PRAGMA busy_timeout = ${String(options.busyTimeoutMs)}`);
  const foreignKeysRows = await connection.query('PRAGMA foreign_keys');
  if (firstColumnValue(foreignKeysRows[0]) !== 1) {
    throw new RangeError('PRAGMA foreign_keys could not be enabled');
  }
  const journalKeyword = options.journalMode === 'wal' ? 'WAL' : 'DELETE';
  await connection.exec(`PRAGMA journal_mode = ${journalKeyword}`);
  const journalRows = await connection.query('PRAGMA journal_mode');
  const journalValue = firstColumnValue(journalRows[0]);
  if (typeof journalValue !== 'string' || journalValue.toLowerCase() !== options.journalMode) {
    throw new RangeError('PRAGMA journal_mode could not be applied');
  }
  await connection.exec('PRAGMA synchronous = NORMAL');
}

function sidecarPath(file: AppPath, suffix: string): AppPath | null {
  const fileName = file.segments[file.segments.length - 1];
  if (fileName === undefined) return null;
  return {
    root: file.root,
    segments: [...file.segments.slice(0, -1), `${fileName}${suffix}`],
  };
}

export function createSqliteOpener(options: SqliteOpenerOptions = {}): SqliteOpener {
  const fileStore = options.fileStore ?? expoFileStore;
  const idGenerator = createIdGenerator();
  const newId = options.newId ?? ((): string => idGenerator.newId());

  const openAt = async (
    file: AppPath,
    journalMode: SqliteJournalMode,
    busyTimeoutMs: number,
    failureCode: IncidentCode,
    phase: SafePhase,
    staging: boolean,
  ): Promise<PlatformResult<OpenedSqliteDatabase>> => {
    const fileName = file.segments[file.segments.length - 1];
    if (!isValidAppPath(file) || fileName === undefined || !isValidPathSegment(fileName)) {
      return err(
        createPlatformFailure({
          code: failureCode,
          context: { phase, reason: 'unknown' },
        }),
      );
    }
    const directoryPath = DATABASE_PATHS.directory;
    const ensureResult = await fileStore.ensureDirectory(directoryPath);
    if (!ensureResult.ok) {
      return err(recodePlatformFailure(ensureResult.error, failureCode, { phase }));
    }

    let database: SQLite.SQLiteDatabase | null = null;
    try {
      const directoryUri = fileStore.uriFor(directoryPath);
      database = await SQLite.openDatabaseAsync(fileName, { useNewConnection: true }, directoryUri);
      const connection = createSqliteConnection(database);
      await applySqlitePragmas(connection, { journalMode, busyTimeoutMs });
      return ok({ connection, file, journalMode, staging });
    } catch (error) {
      if (database !== null) {
        try {
          await database.closeAsync();
        } catch (_closeError) {
          // Preserve the primary open/pragma failure.
        }
      }
      return err(platformFailureFromUnknown(error, { code: failureCode, phase }));
    }
  };

  return {
    paths: DATABASE_PATHS,

    openLive(): Promise<PlatformResult<OpenedSqliteDatabase>> {
      return openAt(
        DATABASE_PATHS.live,
        'wal',
        LIVE_BUSY_TIMEOUT_MS,
        IncidentCode.DB_OPEN_FAILED,
        'open',
        false,
      );
    },

    openStaging(): Promise<PlatformResult<OpenedSqliteDatabase>> {
      const stagingId = newId();
      const file = stagingDatabasePath(stagingId);
      return openAt(
        file,
        'delete',
        STAGING_BUSY_TIMEOUT_MS,
        IncidentCode.RESTORE_STAGING_FAILED,
        'stage',
        true,
      );
    },

    async checkpoint(connection: SqliteConnection): Promise<PlatformResult<void>> {
      try {
        const rows = await connection.query('PRAGMA wal_checkpoint(TRUNCATE)');
        const busy = firstColumnValue(rows[0]);
        if (rows.length === 0 || busy !== 0) {
          return err(
            createPlatformFailure({
              code: IncidentCode.RESTORE_SWAP_FAILED,
              context: { phase: 'checkpoint', reason: 'unavailable' },
              retryable: true,
            }),
          );
        }
        return ok(undefined);
      } catch (error) {
        return err(
          platformFailureFromUnknown(error, {
            code: IncidentCode.RESTORE_SWAP_FAILED,
            phase: 'checkpoint',
          }),
        );
      }
    },

    async close(database: OpenedSqliteDatabase): Promise<PlatformResult<void>> {
      try {
        await database.connection.close();
        return ok(undefined);
      } catch (error) {
        return err(
          platformFailureFromUnknown(error, {
            code: IncidentCode.RESTORE_SWAP_FAILED,
            phase: 'checkpoint',
            context: { step: 'close_live' },
          }),
        );
      }
    },

    async removeDatabaseFile(file: AppPath): Promise<PlatformResult<void>> {
      if (!isValidAppPath(file) || file.segments.length === 0) {
        return err(
          createPlatformFailure({
            code: IncidentCode.RESTORE_STAGING_FAILED,
            context: { phase: 'cleanup', reason: 'unknown' },
          }),
        );
      }
      const wal = sidecarPath(file, '-wal');
      const shm = sidecarPath(file, '-shm');
      const journal = sidecarPath(file, '-journal');
      const targets: AppPath[] = [
        ...(wal !== null ? [wal] : []),
        ...(shm !== null ? [shm] : []),
        ...(journal !== null ? [journal] : []),
        file,
      ];
      for (const target of targets) {
        const result = await fileStore.delete(target);
        if (!result.ok) {
          return err(
            recodePlatformFailure(result.error, IncidentCode.RESTORE_STAGING_FAILED, {
              phase: 'cleanup',
            }),
          );
        }
      }
      return ok(undefined);
    },

    async moveDatabaseFile(from: AppPath, to: AppPath): Promise<PlatformResult<void>> {
      const result = await fileStore.move(from, to);
      if (!result.ok) {
        return err(
          recodePlatformFailure(result.error, IncidentCode.RESTORE_SWAP_FAILED, {
            phase: 'swap',
          }),
        );
      }
      return ok(undefined);
    },
  };
}

export const sqliteOpener: SqliteOpener = createSqliteOpener();
