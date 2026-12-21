/**
 * Real temporary-directory sql.js harness for restore service data tests
 * (testing spec §3.2). Files live on disk under an OS temp directory; the
 * opener persists sql.js database images to those files on close, just like
 * the production opener writes the live/staging database files. No SQL mocks
 * are used.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Database } from 'sql.js';
import {
  APP_SCHEMA_VERSION,
  createAppDatabase,
  openAppDatabase,
  type AppDatabase,
  type PreparedAppDatabase,
  type SqliteConnection,
  type SqliteValue,
} from '@/db/database';
import {
  IncidentCode,
  type PermissionStatus,
  type SafePhase,
  type SafeReason,
} from '@/domain/errors';
import { err, ok, type Result } from '@/domain/result';
import {
  DATABASE_PATHS,
  appPath,
  createPlatformFailure,
  stagingDatabasePath,
  type AppDirectoryEntry,
  type AppFileMetadata,
  type AppFileStore,
  type AppPath,
  type IdGenerator,
  type OpenedSqliteDatabase,
  type PickTextFileOutcome,
  type PlatformFailure,
  type PlatformResult,
  type SqliteOpener,
} from '@/platform/contracts';
import { createServiceContainer, type ServiceContainer } from '@/services/app-bootstrap';
import { createRestoreService, type RestoreService } from '@/services/restore-service';
import {
  createFakeAppInfo,
  createFakeClock,
  createFakeFileExporter,
  createFakeFilePicker,
  createFakeIdGenerator,
  createFakeMessageCapturePort,
  createFakeNotificationScheduler,
  type FakeAppInfo,
  type FakeClock,
  type FakeFileExporter,
  type FakeFilePicker,
  type FakeLogSink,
  type FakeNotificationScheduler,
} from '@/testing/platform-fakes';
import { createSqlJsConnection, loadSqlJs } from '../helpers/sqljs-harness';
import { createTestLogger } from './helpers';
import { FIXED_CLOCK_ISO, FIXED_TIME_ZONE, uuid } from './restore-fixtures';

export function appPathKey(pathValue: AppPath): string {
  return `${pathValue.root}/${pathValue.segments.join('/')}`;
}

function failure(phase: SafePhase, reason: SafeReason = 'os_error'): PlatformFailure {
  return createPlatformFailure({
    code: IncidentCode.UNEXPECTED_ERROR,
    context: { phase, reason },
  });
}

/** Real filesystem-backed AppFileStore rooted in an OS temp directory. */
export class TempFileStore implements AppFileStore {
  readonly rootDir: string;
  readonly moves: { readonly from: AppPath; readonly to: AppPath }[] = [];
  readonly deletes: AppPath[] = [];
  private moveFailures: {
    readonly match: (from: AppPath, to: AppPath) => boolean;
    readonly once: boolean;
  }[] = [];

  constructor(prefix = 'pharsi-restore-') {
    this.rootDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    fs.mkdirSync(path.join(this.rootDir, 'document'), { recursive: true });
    fs.mkdirSync(path.join(this.rootDir, 'cache'), { recursive: true });
  }

  failNextMove(match: (from: AppPath, to: AppPath) => boolean): void {
    this.moveFailures.push({ match, once: true });
  }

  failAlwaysMove(match: (from: AppPath, to: AppPath) => boolean): void {
    this.moveFailures.push({ match, once: false });
  }

  clearMoveFailures(): void {
    this.moveFailures = [];
  }

  private rootPath(pathValue: AppPath): string {
    return path.join(this.rootDir, pathValue.root);
  }

  private fsPath(pathValue: AppPath): string {
    return path.join(this.rootPath(pathValue), ...pathValue.segments);
  }

  uriFor(pathValue: AppPath): string {
    return `file:///${this.fsPath(pathValue).replace(/\\/g, '/')}`;
  }

  ensureDirectory(pathValue: AppPath): Promise<PlatformResult<void>> {
    try {
      fs.mkdirSync(this.fsPath(pathValue), { recursive: true });
      return Promise.resolve(ok(undefined));
    } catch (_error) {
      return Promise.resolve(err(failure('write')));
    }
  }

  writeText(pathValue: AppPath, content: string): Promise<PlatformResult<void>> {
    return this.writeBytes(pathValue, new TextEncoder().encode(content));
  }

  writeBytes(pathValue: AppPath, content: Uint8Array): Promise<PlatformResult<void>> {
    try {
      const target = this.fsPath(pathValue);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.from(content));
      return Promise.resolve(ok(undefined));
    } catch (_error) {
      return Promise.resolve(err(failure('write')));
    }
  }

  readText(pathValue: AppPath): Promise<PlatformResult<string | null>> {
    try {
      const target = this.fsPath(pathValue);
      if (!fs.existsSync(target)) return Promise.resolve(ok(null));
      return Promise.resolve(ok(fs.readFileSync(target, 'utf8')));
    } catch (_error) {
      return Promise.resolve(err(failure('read')));
    }
  }

  readBytes(pathValue: AppPath): Promise<PlatformResult<Uint8Array | null>> {
    try {
      const target = this.fsPath(pathValue);
      if (!fs.existsSync(target)) return Promise.resolve(ok(null));
      return Promise.resolve(ok(new Uint8Array(fs.readFileSync(target))));
    } catch (_error) {
      return Promise.resolve(err(failure('read')));
    }
  }

  appendText(pathValue: AppPath, content: string): Promise<PlatformResult<void>> {
    try {
      const target = this.fsPath(pathValue);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.appendFileSync(target, content, 'utf8');
      return Promise.resolve(ok(undefined));
    } catch (_error) {
      return Promise.resolve(err(failure('write')));
    }
  }

  exists(pathValue: AppPath): Promise<PlatformResult<boolean>> {
    return Promise.resolve(ok(fs.existsSync(this.fsPath(pathValue))));
  }

  size(pathValue: AppPath): Promise<PlatformResult<number>> {
    try {
      const target = this.fsPath(pathValue);
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        return Promise.resolve(ok(0));
      }
      return Promise.resolve(ok(fs.statSync(target).size));
    } catch (_error) {
      return Promise.resolve(err(failure('read')));
    }
  }

  delete(pathValue: AppPath): Promise<PlatformResult<void>> {
    try {
      const target = this.fsPath(pathValue);
      if (fs.existsSync(target)) {
        this.deletes.push(pathValue);
        const stat = fs.statSync(target);
        if (stat.isDirectory()) fs.rmSync(target, { recursive: true, force: true });
        else fs.unlinkSync(target);
      }
      return Promise.resolve(ok(undefined));
    } catch (_error) {
      return Promise.resolve(err(failure('cleanup')));
    }
  }

  move(from: AppPath, to: AppPath): Promise<PlatformResult<void>> {
    this.moves.push({ from, to });
    const failureIndex = this.moveFailures.findIndex((entry) => entry.match(from, to));
    if (failureIndex >= 0) {
      const entry = this.moveFailures[failureIndex];
      if (entry !== undefined && entry.once) this.moveFailures.splice(failureIndex, 1);
      return Promise.resolve(err(failure('swap')));
    }
    try {
      const source = this.fsPath(from);
      const target = this.fsPath(to);
      if (!fs.existsSync(source)) {
        return Promise.resolve(err(failure('swap', 'unavailable')));
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (fs.existsSync(target)) fs.unlinkSync(target);
      fs.renameSync(source, target);
      return Promise.resolve(ok(undefined));
    } catch (_error) {
      return Promise.resolve(err(failure('swap')));
    }
  }

  listDirectory(pathValue: AppPath): Promise<PlatformResult<readonly AppDirectoryEntry[]>> {
    try {
      const target = this.fsPath(pathValue);
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
        return Promise.resolve(ok([]));
      }
      const entries: AppDirectoryEntry[] = fs.readdirSync(target).map((name) => {
        const stat = fs.statSync(path.join(target, name));
        return {
          name,
          kind: stat.isDirectory() ? 'directory' : 'file',
          sizeBytes: stat.isDirectory() ? 0 : stat.size,
        };
      });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      return Promise.resolve(ok(entries));
    } catch (_error) {
      return Promise.resolve(err(failure('read')));
    }
  }

  stat(pathValue: AppPath): Promise<PlatformResult<AppFileMetadata | null>> {
    try {
      const target = this.fsPath(pathValue);
      if (!fs.existsSync(target)) return Promise.resolve(ok(null));
      const stat = fs.statSync(target);
      return Promise.resolve(
        ok({
          kind: stat.isDirectory() ? 'directory' : 'file',
          sizeBytes: stat.isDirectory() ? 0 : stat.size,
          modificationTimeMs: stat.mtimeMs,
          creationTimeMs: stat.birthtimeMs,
        }),
      );
    } catch (_error) {
      return Promise.resolve(err(failure('read')));
    }
  }

  cleanup(): void {
    fs.rmSync(this.rootDir, { recursive: true, force: true });
  }
}

export interface ConnectionHooks {
  readonly onExec?: (sql: string) => void;
  readonly onRun?: (sql: string, params: readonly SqliteValue[]) => void;
  readonly onQuery?: (
    sql: string,
    params: readonly SqliteValue[],
    rows: readonly Record<string, SqliteValue>[],
  ) => readonly Record<string, SqliteValue>[];
}

export function withConnectionHooks(
  base: SqliteConnection,
  hooks: ConnectionHooks,
): SqliteConnection {
  return {
    async exec(sql: string): Promise<void> {
      hooks.onExec?.(sql);
      await base.exec(sql);
    },
    async run(sql: string, params?: readonly SqliteValue[]): Promise<void> {
      hooks.onRun?.(sql, params ?? []);
      await base.run(sql, params);
    },
    async query(
      sql: string,
      params?: readonly SqliteValue[],
    ): Promise<readonly Record<string, SqliteValue>[]> {
      const rows = await base.query(sql, params);
      if (hooks.onQuery === undefined) return rows;
      return hooks.onQuery(sql, params ?? [], rows);
    },
    async close(): Promise<void> {
      await base.close();
    },
  };
}

interface OpenEntry {
  readonly raw: Database;
  readonly closed: boolean;
}

export interface TempSqljsOpener extends SqliteOpener {
  readonly calls: string[];
  readonly store: TempFileStore;
  readonly stagingFiles: AppPath[];
  failNextOpenStaging(): void;
  failNextOpenLive(): void;
  failNextCheckpoint(): void;
  failNextCloseStaging(): void;
  failNextCloseLive(): void;
  wrapNextStagingConnection(hooks: ConnectionHooks): void;
  wrapNextLiveConnection(hooks: ConnectionHooks): void;
  closeAll(): void;
}

export async function createTempSqljsOpener(store: TempFileStore): Promise<TempSqljsOpener> {
  const SQL = await loadSqlJs();
  const calls: string[] = [];
  const stagingFiles: AppPath[] = [];
  const entries = new Map<SqliteConnection, OpenEntry>();
  const allRaw = new Set<Database>();
  let nextId = 1;
  let failOpenStaging = false;
  let failOpenLive = false;
  let failCheckpoint = false;
  let failCloseStaging = false;
  let failCloseLive = false;
  let stagingHooks: ConnectionHooks | null = null;
  let liveHooks: ConnectionHooks | null = null;

  const openRaw = async (
    file: AppPath,
    hooks: ConnectionHooks | null,
  ): Promise<
    Result<{ readonly opened: OpenedSqliteDatabase; readonly raw: Database }, PlatformFailure>
  > => {
    const bytesResult = await store.readBytes(file);
    if (!bytesResult.ok) {
      return err(
        createPlatformFailure({
          code: IncidentCode.DB_OPEN_FAILED,
          context: { phase: 'open', reason: 'os_error' },
        }),
      );
    }
    let raw: Database;
    try {
      raw = bytesResult.value === null ? new SQL.Database() : new SQL.Database(bytesResult.value);
    } catch (_error) {
      return err(
        createPlatformFailure({
          code: IncidentCode.DB_OPEN_FAILED,
          context: { phase: 'open', reason: 'unknown' },
        }),
      );
    }
    // Force SQLite to parse the file header now so corrupt bytes surface as
    // an open failure rather than a later query surprise.
    try {
      raw.exec('SELECT COUNT(*) FROM sqlite_master');
    } catch (_error) {
      raw.close();
      return err(
        createPlatformFailure({
          code: IncidentCode.DB_OPEN_FAILED,
          context: { phase: 'open', reason: 'unknown' },
        }),
      );
    }
    const baseConnection = createSqlJsConnection(raw);
    const connection = hooks === null ? baseConnection : withConnectionHooks(baseConnection, hooks);
    const opened: OpenedSqliteDatabase = {
      connection,
      file,
      journalMode: file === DATABASE_PATHS.live ? 'wal' : 'delete',
      staging: file !== DATABASE_PATHS.live,
    };
    entries.set(connection, { raw, closed: false });
    allRaw.add(raw);
    return ok({ opened, raw });
  };

  const opener: TempSqljsOpener = {
    paths: DATABASE_PATHS,
    calls,
    store,
    stagingFiles,
    failNextOpenStaging(): void {
      failOpenStaging = true;
    },
    failNextOpenLive(): void {
      failOpenLive = true;
    },
    failNextCheckpoint(): void {
      failCheckpoint = true;
    },
    failNextCloseStaging(): void {
      failCloseStaging = true;
    },
    failNextCloseLive(): void {
      failCloseLive = true;
    },
    wrapNextStagingConnection(hooks: ConnectionHooks): void {
      stagingHooks = hooks;
    },
    wrapNextLiveConnection(hooks: ConnectionHooks): void {
      liveHooks = hooks;
    },

    async openLive(): Promise<PlatformResult<OpenedSqliteDatabase>> {
      calls.push('openLive');
      if (failOpenLive) {
        failOpenLive = false;
        return err(
          createPlatformFailure({
            code: IncidentCode.DB_OPEN_FAILED,
            context: { phase: 'open', reason: 'unavailable' },
          }),
        );
      }
      const hooks = liveHooks;
      liveHooks = null;
      const result = await openRaw(DATABASE_PATHS.live, hooks);
      if (!result.ok) return result;
      return ok(result.value.opened);
    },

    async openStaging(): Promise<PlatformResult<OpenedSqliteDatabase>> {
      calls.push('openStaging');
      if (failOpenStaging) {
        failOpenStaging = false;
        return err(
          createPlatformFailure({
            code: IncidentCode.RESTORE_STAGING_FAILED,
            context: { phase: 'stage', reason: 'disk' },
          }),
        );
      }
      const id = uuid(9000 + nextId);
      nextId += 1;
      const file = stagingDatabasePath(id);
      stagingFiles.push(file);
      const hooks = stagingHooks;
      stagingHooks = null;
      const result = await openRaw(file, hooks);
      if (!result.ok) return result;
      return ok(result.value.opened);
    },

    checkpoint(): Promise<PlatformResult<void>> {
      calls.push('checkpoint');
      if (failCheckpoint) {
        failCheckpoint = false;
        return Promise.resolve(
          err(
            createPlatformFailure({
              code: IncidentCode.RESTORE_SWAP_FAILED,
              context: { phase: 'checkpoint', reason: 'unavailable' },
            }),
          ),
        );
      }
      return Promise.resolve(ok(undefined));
    },

    async close(database: OpenedSqliteDatabase): Promise<PlatformResult<void>> {
      calls.push(database.staging ? 'closeStaging' : 'closeLive');
      if (database.staging && failCloseStaging) {
        failCloseStaging = false;
        return err(
          createPlatformFailure({
            code: IncidentCode.RESTORE_STAGING_FAILED,
            context: { phase: 'stage', reason: 'unavailable' },
          }),
        );
      }
      if (!database.staging && failCloseLive) {
        failCloseLive = false;
        return err(
          createPlatformFailure({
            code: IncidentCode.RESTORE_SWAP_FAILED,
            context: { phase: 'checkpoint', step: 'close_live', reason: 'unavailable' },
          }),
        );
      }
      const entry = entries.get(database.connection);
      if (entry === undefined) return ok(undefined);
      if (entry.closed) return ok(undefined);
      try {
        const bytes = entry.raw.export();
        entry.raw.close();
        entries.set(database.connection, { raw: entry.raw, closed: true });
        allRaw.delete(entry.raw);
        const written = await store.writeBytes(database.file, bytes);
        if (!written.ok) return err(failure('write'));
        return ok(undefined);
      } catch (_error) {
        return err(failure('write'));
      }
    },

    async removeDatabaseFile(file: AppPath): Promise<PlatformResult<void>> {
      calls.push('removeDatabaseFile');
      const segments = file.segments;
      const base = segments[segments.length - 1] ?? '';
      const parent = segments.slice(0, -1);
      const sidecars = ['-wal', '-shm', '-journal'].map((suffix) =>
        appPath(file.root, ...parent, `${base}${suffix}`),
      );
      for (const target of [...sidecars, file]) {
        const deleted = await store.delete(target);
        if (!deleted.ok) return deleted;
      }
      return ok(undefined);
    },

    async moveDatabaseFile(from: AppPath, to: AppPath): Promise<PlatformResult<void>> {
      calls.push('moveDatabaseFile');
      const result = await store.move(from, to);
      if (!result.ok) {
        return err(
          createPlatformFailure({
            code: IncidentCode.RESTORE_SWAP_FAILED,
            context: { phase: 'swap', reason: 'os_error' },
          }),
        );
      }
      return ok(undefined);
    },

    closeAll(): void {
      for (const raw of [...allRaw]) {
        try {
          raw.close();
        } catch (_error) {
          // Teardown only.
        }
        allRaw.delete(raw);
      }
      entries.clear();
    },
  };
  return opener;
}

export interface RestoreTestEnv {
  readonly store: TempFileStore;
  readonly opener: TempSqljsOpener;
  readonly clock: FakeClock;
  readonly ids: IdGenerator;
  readonly logger: ReturnType<typeof createTestLogger>['logger'];
  readonly sink: FakeLogSink;
  readonly scheduler: FakeNotificationScheduler;
  readonly appInfo: FakeAppInfo;
  readonly filePicker: FakeFilePicker;
  readonly fileExporter: FakeFileExporter;
  readonly container: ServiceContainer;
  readonly db: AppDatabase;
  readonly liveOpened: OpenedSqliteDatabase;
  failNextQuery(error?: Error): void;
  cleanup(): void;
}

export interface RestoreTestEnvOptions {
  readonly clockIso?: string;
  readonly timeZone?: string;
  readonly permission?: PermissionStatus;
  readonly onboardingComplete?: boolean;
}

export async function createRestoreTestEnv(
  options: RestoreTestEnvOptions = {},
): Promise<RestoreTestEnv> {
  const store = new TempFileStore();
  const opener = await createTempSqljsOpener(store);
  const clock = createFakeClock(
    options.clockIso ?? FIXED_CLOCK_ISO,
    options.timeZone ?? FIXED_TIME_ZONE,
  );
  const ids = createFakeIdGenerator(1);
  const { logger, sink } = createTestLogger(clock, ids);
  const scheduler = createFakeNotificationScheduler({
    permission: options.permission ?? 'granted',
  });
  const messageCapture = createFakeMessageCapturePort();
  const appInfo = createFakeAppInfo();
  const filePicker = createFakeFilePicker();
  const fileExporter = createFakeFileExporter();
  let nextQueryFailure: Error | null = null;
  opener.wrapNextLiveConnection({
    onQuery(_sql, _params, rows) {
      if (nextQueryFailure !== null) {
        const failure = nextQueryFailure;
        nextQueryFailure = null;
        throw failure;
      }
      return rows;
    },
  });

  const openResult = await opener.openLive();
  if (!openResult.ok) throw new Error('failed to open initial live database');
  const liveOpened = openResult.value;
  const preparedResult = await openAppDatabase(liveOpened.connection, { journalMode: 'wal' });
  if (!preparedResult.ok) {
    throw new Error(`initial open failed: ${preparedResult.error.code}`);
  }
  const db = createAppDatabase(liveOpened.connection);
  const buildContainer = (
    prepared: PreparedAppDatabase,
    opened: OpenedSqliteDatabase,
  ): ServiceContainer =>
    createServiceContainer({
      db: createAppDatabase(prepared.connection),
      clock,
      ids,
      logger,
      notifications: scheduler,
      messageCapture,
      fileExporter,
      filePicker,
      fileStore: store,
      opener,
      appInfo,
      liveDatabase: opened,
    });
  const container = buildContainer(preparedResult.value, liveOpened);

  if (options.onboardingComplete ?? true) {
    const onboarding = await container.settings.completeOnboarding({
      themeMode: 'system',
      reminderEnabled: true,
      reminderHour: 21,
      reminderMinute: 0,
    });
    if (!onboarding.ok) throw new Error('onboarding seed failed');
  }

  return {
    store,
    opener,
    clock,
    ids,
    logger,
    sink,
    scheduler,
    appInfo,
    filePicker,
    fileExporter,
    container,
    db,
    liveOpened,
    failNextQuery(error = new Error('SQLITE_IOERR: disk I/O error')): void {
      nextQueryFailure = error;
    },
    cleanup(): void {
      opener.closeAll();
      store.cleanup();
    },
  };
}

export interface RecoveryRestoreEnv {
  readonly store: TempFileStore;
  readonly opener: TempSqljsOpener;
  readonly clock: FakeClock;
  readonly ids: IdGenerator;
  readonly logger: ReturnType<typeof createTestLogger>['logger'];
  readonly sink: FakeLogSink;
  readonly scheduler: FakeNotificationScheduler;
  readonly appInfo: FakeAppInfo;
  readonly filePicker: FakeFilePicker;
  readonly fileExporter: FakeFileExporter;
  readonly restore: RestoreService;
  cleanup(): void;
}

export async function createRecoveryRestoreEnv(options: {
  readonly liveFile: 'corrupt' | 'absent';
  readonly clockIso?: string;
}): Promise<RecoveryRestoreEnv> {
  const store = new TempFileStore();
  if (options.liveFile === 'corrupt') {
    await store.writeBytes(DATABASE_PATHS.live, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
  }
  const opener = await createTempSqljsOpener(store);
  const clock = createFakeClock(options.clockIso ?? FIXED_CLOCK_ISO, FIXED_TIME_ZONE);
  const ids = createFakeIdGenerator(1);
  const { logger, sink } = createTestLogger(clock, ids);
  const scheduler = createFakeNotificationScheduler({ permission: 'granted' });
  const messageCapture = createFakeMessageCapturePort();
  const appInfo = createFakeAppInfo();
  const filePicker = createFakeFilePicker();
  const fileExporter = createFakeFileExporter();
  const buildContainer = (
    prepared: PreparedAppDatabase,
    opened: OpenedSqliteDatabase,
  ): ServiceContainer =>
    createServiceContainer({
      db: createAppDatabase(prepared.connection),
      clock,
      ids,
      logger,
      notifications: scheduler,
      messageCapture,
      fileExporter,
      filePicker,
      fileStore: store,
      opener,
      appInfo,
      liveDatabase: opened,
    });
  const restore = createRestoreService({
    clock,
    ids,
    logger,
    opener,
    fileStore: store,
    filePicker,
    liveDatabase: null,
    liveDb: null,
    buildRestoredContainer: buildContainer,
  });
  return {
    store,
    opener,
    clock,
    ids,
    logger,
    sink,
    scheduler,
    appInfo,
    filePicker,
    fileExporter,
    restore,
    cleanup(): void {
      opener.closeAll();
      store.cleanup();
    },
  };
}

export async function readDbFileSettings(
  bytes: Uint8Array,
): Promise<Record<string, unknown> | null> {
  const SQL = await loadSqlJs();
  let raw: Database | null = null;
  try {
    raw = new SQL.Database(bytes);
    const statement = raw.prepare('SELECT * FROM app_settings WHERE id = 1');
    try {
      if (!statement.step()) return null;
      return statement.getAsObject();
    } finally {
      statement.free();
    }
  } catch (_error) {
    return null;
  } finally {
    raw?.close();
  }
}

export function databaseFileName(): string {
  return 'pharsi.db';
}

export function migrationVersionExpected(): number {
  return APP_SCHEMA_VERSION;
}

export function pickerOutcome(content: string, fileName = 'backup.json'): PickTextFileOutcome {
  const sizeBytes = new TextEncoder().encode(content).length;
  return { ok: true, value: { fileName, sizeBytes, content }, cleanupFailed: false };
}
