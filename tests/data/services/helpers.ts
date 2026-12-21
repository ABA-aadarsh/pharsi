/**
 * Service test harness: real sql.js schema/migrations, deterministic platform
 * fakes, and the real core Logger writing to an in-memory fake LogSink.
 * Data-project tests only: no Expo or React Native modules are loaded.
 */
import type { Database } from 'sql.js';
import { createLogger, type LogStorage } from '@/core/logger';
import {
  createAppDatabase,
  ensureSchemaVersion,
  type AppDatabase,
  type SqliteConnection,
} from '@/db/database';
import {
  isAppFailure,
  isValidationError,
  type AppFailure,
  type PermissionStatus,
  type ValidationError,
} from '@/domain/errors';
import { createServiceContainer, type ServiceContainer } from '@/services/app-bootstrap';
import type { ServiceResult } from '@/services/results';
import type {
  AppFileStore,
  AppInfo,
  FileExporter,
  FilePicker,
  IdGenerator,
  OpenedSqliteDatabase,
  SqliteOpener,
} from '@/platform/contracts';
import {
  createFakeAppInfo,
  createFakeClock,
  createFakeFileExporter,
  createFakeFilePicker,
  createFakeIdGenerator,
  createFakeLogSink,
  createFakeMessageCapturePort,
  createFakeNotificationScheduler,
  createFakeSqliteOpener,
  createMemoryFileStore,
  type FakeAppInfo,
  type FakeClock,
  type FakeFileExporter,
  type FakeFilePicker,
  type FakeLogSink,
  type FakeMessageCapturePort,
  type FakeNotificationScheduler,
  type FakeSqliteOpener,
} from '@/testing/platform-fakes';
import {
  createSqlJsConnection,
  loadCommittedMigrations,
  loadSqlJs,
} from '../helpers/sqljs-harness';

export const DEFAULT_CLOCK_ISO = '2030-01-01T10:00:00.000Z';
export const DEFAULT_TIME_ZONE = 'Asia/Kathmandu';

export interface TestLoggerBundle {
  readonly logger: ReturnType<typeof createLogger>;
  readonly sink: FakeLogSink;
}

export function createTestLogger(clock: FakeClock, ids: IdGenerator): TestLoggerBundle {
  const sink = createFakeLogSink();
  const storage: LogStorage = {
    async exists(file): Promise<boolean> {
      const result = await sink.exists(file);
      if (!result.ok) throw new Error(result.error.summary);
      return result.value;
    },
    async size(file): Promise<number> {
      const result = await sink.size(file);
      if (!result.ok) throw new Error(result.error.summary);
      return result.value;
    },
    async append(file, text): Promise<void> {
      const result = await sink.append(file, text);
      if (!result.ok) throw new Error(result.error.summary);
    },
    async read(file): Promise<string | null> {
      const result = await sink.read(file);
      if (!result.ok) throw new Error(result.error.summary);
      return result.value;
    },
    async rename(from, to): Promise<void> {
      const result = await sink.rename(from, to);
      if (!result.ok) throw new Error(result.error.summary);
    },
    async delete(file): Promise<void> {
      const result = await sink.delete(file);
      if (!result.ok) throw new Error(result.error.summary);
    },
  };
  const logger = createLogger({
    storage,
    now: () => clock.now(),
    newId: () => ids.newId(),
    appVersion: '1.0.0',
    buildNumber: 1,
    androidApiLevel: 35,
  });
  return { logger, sink };
}

export interface ServiceTestEnvironment {
  readonly raw: Database;
  readonly db: AppDatabase;
  readonly connection: SqliteConnection;
  readonly clock: FakeClock;
  readonly ids: IdGenerator;
  readonly scheduler: FakeNotificationScheduler;
  readonly messageCapture: FakeMessageCapturePort;
  readonly logger: ReturnType<typeof createLogger>;
  readonly sink: FakeLogSink;
  readonly services: ServiceContainer;
  readonly fileExporter: FakeFileExporter;
  readonly filePicker: FakeFilePicker;
  readonly fileStore: AppFileStore;
  readonly opener: FakeSqliteOpener;
  readonly appInfo: FakeAppInfo;
  failNextQuery(error?: Error): void;
  /** Skip N successful queries, then throw on the next query once. */
  failQueryAfter(skipQueries: number, error?: Error): void;
  close(): void;
}

export interface ServiceEnvOptions {
  readonly clockIso?: string;
  readonly timeZone?: string;
  readonly permission?: PermissionStatus;
  readonly applyMigrations?: boolean;
  readonly fileExporter?: FileExporter;
  readonly filePicker?: FilePicker;
  readonly fileStore?: AppFileStore;
  readonly opener?: SqliteOpener;
  readonly appInfo?: AppInfo;
  readonly liveDatabase?: OpenedSqliteDatabase | null;
  readonly messageCapture?: FakeMessageCapturePort;
}

export async function createServiceEnv(
  options: ServiceEnvOptions = {},
): Promise<ServiceTestEnvironment> {
  const SQL = await loadSqlJs();
  const raw = new SQL.Database();
  const baseConnection = createSqlJsConnection(raw);
  let pendingQueryFailure: Error | null = null;
  let pendingSkipQueries = 0;

  const connection: SqliteConnection = {
    async exec(sql: string): Promise<void> {
      await baseConnection.exec(sql);
    },
    async run(sql: string, params): Promise<void> {
      await baseConnection.run(sql, params);
    },
    async query(sql: string, params) {
      if (pendingQueryFailure !== null) {
        if (pendingSkipQueries > 0) {
          pendingSkipQueries -= 1;
        } else {
          const failure = pendingQueryFailure;
          pendingQueryFailure = null;
          throw failure;
        }
      }
      return baseConnection.query(sql, params);
    },
    async close(): Promise<void> {
      await baseConnection.close();
    },
  };

  await connection.exec('PRAGMA foreign_keys = ON');
  const committedMigrations = loadCommittedMigrations();
  if (options.applyMigrations ?? true) {
    const migrationResult = await ensureSchemaVersion(connection, committedMigrations);
    if (!migrationResult.ok) {
      throw new Error(`Migration failed: ${migrationResult.error.code}`);
    }
  }
  const db = createAppDatabase(connection);
  const clock = createFakeClock(
    options.clockIso ?? DEFAULT_CLOCK_ISO,
    options.timeZone ?? DEFAULT_TIME_ZONE,
  );
  const ids = createFakeIdGenerator(1);
  const scheduler = createFakeNotificationScheduler({
    permission: options.permission ?? 'granted',
  });
  const messageCapture = options.messageCapture ?? createFakeMessageCapturePort();
  const { logger, sink } = createTestLogger(clock, ids);
  const defaultFileExporter = createFakeFileExporter();
  const defaultFilePicker = createFakeFilePicker();
  const defaultFileStore = createMemoryFileStore();
  const defaultOpener = createFakeSqliteOpener();
  const defaultAppInfo = createFakeAppInfo();
  const fileExporter = options.fileExporter ?? defaultFileExporter;
  const filePicker = options.filePicker ?? defaultFilePicker;
  const fileStore = options.fileStore ?? defaultFileStore;
  const opener = options.opener ?? defaultOpener;
  const appInfo = options.appInfo ?? defaultAppInfo;
  const liveDatabase =
    options.liveDatabase === undefined
      ? {
          connection,
          file: opener.paths.live,
          journalMode: 'wal' as const,
          staging: false,
        }
      : options.liveDatabase;
  const services = createServiceContainer({
    db,
    clock,
    ids,
    logger,
    notifications: scheduler,
    messageCapture,
    fileExporter,
    filePicker,
    fileStore,
    opener,
    appInfo,
    liveDatabase,
  });

  let closed = false;
  return {
    raw,
    db,
    connection,
    clock,
    ids,
    scheduler,
    messageCapture,
    logger,
    sink,
    services,
    fileExporter: fileExporter as FakeFileExporter,
    filePicker: filePicker as FakeFilePicker,
    fileStore,
    opener: opener as FakeSqliteOpener,
    appInfo: appInfo as FakeAppInfo,
    failNextQuery(error = new Error('SQLITE_IOERR: disk I/O error')): void {
      pendingQueryFailure = error;
      pendingSkipQueries = 0;
    },
    failQueryAfter(skipQueries: number, error = new Error('SQLITE_IOERR: disk I/O error')): void {
      pendingQueryFailure = error;
      pendingSkipQueries = skipQueries;
    },
    close(): void {
      if (!closed) {
        closed = true;
        raw.close();
      }
    },
  };
}

/** Assert-style helpers for service results (throw plain Errors on mismatch). */
export function serviceFailure<T>(result: ServiceResult<T>): AppFailure {
  if (result.ok) throw new Error('Expected failure result but got ok');
  if (!isAppFailure(result.error)) {
    throw new Error(`Expected AppFailure but got ${result.error.kind}`);
  }
  return result.error;
}

export function serviceValidation<T>(result: ServiceResult<T>): ValidationError {
  if (result.ok) throw new Error('Expected validation error but got ok');
  if (!isValidationError(result.error)) {
    throw new Error(`Expected ValidationError but got ${result.error.kind}`);
  }
  return result.error;
}
