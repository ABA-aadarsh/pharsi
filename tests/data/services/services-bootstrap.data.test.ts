import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Database } from 'sql.js';
import { ensureSchemaVersion, type SqliteConnection } from '@/db/database';
import { IncidentCode } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import {
  DATABASE_PATHS,
  createPlatformFailure,
  type AppPath,
  type IdGenerator,
  type OpenedSqliteDatabase,
  type PlatformFailure,
  type PlatformResult,
  type SqliteOpener,
} from '@/platform/contracts';
import { bootstrapApp, createAppBootstrapper, createServices } from '@/services/app-bootstrap';
import {
  createFakeAppInfo,
  createFakeClock,
  createFakeFileExporter,
  createFakeFilePicker,
  createFakeIdGenerator,
  createFakeMessageCapturePort,
  createFakeNotificationScheduler,
  createFakeSqliteOpener,
  createMemoryFileStore,
  type FakeClock,
  type FakeNotificationScheduler,
} from '@/testing/platform-fakes';
import {
  createSqlJsConnection,
  loadCommittedMigrations,
  loadSqlJs,
} from '../helpers/sqljs-harness';
import { createTestLogger, serviceFailure } from './helpers';

interface TempSqljsOpener {
  readonly opener: SqliteOpener;
  readonly filePath: string;
  failNextOpen(failure?: PlatformFailure): void;
  readFileBytes(): Uint8Array | null;
  writeFileBytes(bytes: Uint8Array): void;
  getRaw(): Database | null;
  closeCurrent(): Promise<void>;
  openCount(): number;
  closeCount(): number;
  cleanup(): void;
}

async function createTempSqljsOpener(): Promise<TempSqljsOpener> {
  const SQL = await loadSqlJs();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pharsi-bootstrap-'));
  const filePath = path.join(directory, 'pharsi.db');
  let nextOpenFailure: PlatformFailure | null = null;
  let currentRaw: Database | null = null;
  let lastOpened: OpenedSqliteDatabase | null = null;
  let opens = 0;
  let closes = 0;

  const opener: SqliteOpener = {
    paths: DATABASE_PATHS,
    openLive(): Promise<PlatformResult<OpenedSqliteDatabase>> {
      opens += 1;
      if (nextOpenFailure !== null) {
        const failure = nextOpenFailure;
        nextOpenFailure = null;
        return Promise.resolve(err(failure));
      }
      const raw = fs.existsSync(filePath)
        ? new SQL.Database(new Uint8Array(fs.readFileSync(filePath)))
        : new SQL.Database();
      currentRaw = raw;
      const connection: SqliteConnection = createSqlJsConnection(raw);
      const opened: OpenedSqliteDatabase = {
        connection,
        file: DATABASE_PATHS.live,
        journalMode: 'wal',
        staging: false,
      };
      lastOpened = opened;
      return Promise.resolve(ok(opened));
    },
    openStaging(): Promise<PlatformResult<OpenedSqliteDatabase>> {
      return Promise.resolve(
        err(
          createPlatformFailure({
            code: IncidentCode.RESTORE_STAGING_FAILED,
            context: { phase: 'stage', reason: 'unavailable' },
          }),
        ),
      );
    },
    checkpoint(): Promise<PlatformResult<void>> {
      return Promise.resolve(ok(undefined));
    },
    async close(database: OpenedSqliteDatabase): Promise<PlatformResult<void>> {
      closes += 1;
      if (currentRaw === null || lastOpened !== database) return ok(undefined);
      const bytes = currentRaw.export();
      fs.writeFileSync(filePath, Buffer.from(bytes));
      await database.connection.close();
      currentRaw = null;
      lastOpened = null;
      return ok(undefined);
    },
    removeDatabaseFile(_file: AppPath): Promise<PlatformResult<void>> {
      return Promise.resolve(ok(undefined));
    },
    moveDatabaseFile(_from: AppPath, _to: AppPath): Promise<PlatformResult<void>> {
      return Promise.resolve(ok(undefined));
    },
  };

  return {
    opener,
    filePath,
    failNextOpen(failure?: PlatformFailure): void {
      nextOpenFailure =
        failure ??
        createPlatformFailure({
          code: IncidentCode.UNEXPECTED_ERROR,
          context: { phase: 'open', reason: 'unavailable' },
        });
    },
    readFileBytes(): Uint8Array | null {
      if (!fs.existsSync(filePath)) return null;
      return new Uint8Array(fs.readFileSync(filePath));
    },
    writeFileBytes(bytes: Uint8Array): void {
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(filePath, Buffer.from(bytes));
    },
    getRaw(): Database | null {
      return currentRaw;
    },
    async closeCurrent(): Promise<void> {
      if (lastOpened !== null) {
        await opener.close(lastOpened);
      }
    },
    openCount: (): number => opens,
    closeCount: (): number => closes,
    cleanup(): void {
      if (currentRaw !== null) {
        currentRaw.close();
        currentRaw = null;
      }
      fs.rmSync(directory, { recursive: true, force: true });
    },
  };
}

async function createRawSqljsBytes(setup: (raw: Database) => void): Promise<Uint8Array> {
  const SQL = await loadSqlJs();
  const raw = new SQL.Database();
  setup(raw);
  const bytes = raw.export();
  raw.close();
  return bytes;
}

async function createMigratedSqljsBytes(setup: (raw: Database) => void): Promise<Uint8Array> {
  const SQL = await loadSqlJs();
  const raw = new SQL.Database();
  const connection = createSqlJsConnection(raw);
  await connection.exec('PRAGMA foreign_keys = ON');
  const migrated = await ensureSchemaVersion(connection, loadCommittedMigrations());
  if (!migrated.ok) throw new Error(`migration setup failed: ${migrated.error.code}`);
  setup(raw);
  const bytes = raw.export();
  raw.close();
  return bytes;
}

async function readSqlValue(bytes: Uint8Array, sql: string): Promise<unknown> {
  const SQL = await loadSqlJs();
  const raw = new SQL.Database(bytes);
  try {
    const result = raw.exec(sql);
    return result[0]?.values[0]?.[0];
  } finally {
    raw.close();
  }
}

describe('app bootstrap service (data, temp-file sql.js opener)', () => {
  let temp: TempSqljsOpener;
  let clock: FakeClock;
  let ids: IdGenerator;
  let logger: ReturnType<typeof createTestLogger>['logger'];
  let notifications: FakeNotificationScheduler;
  let deps: Parameters<typeof bootstrapApp>[0];

  beforeEach(async () => {
    temp = await createTempSqljsOpener();
    clock = createFakeClock('2030-01-01T10:00:00.000Z', 'Asia/Kathmandu');
    ids = createFakeIdGenerator(1);
    const bundle = createTestLogger(clock, ids);
    logger = bundle.logger;
    notifications = createFakeNotificationScheduler();
    deps = {
      opener: temp.opener,
      clock,
      ids,
      logger,
      notifications,
      messageCapture: createFakeMessageCapturePort(),
      fileExporter: createFakeFileExporter(),
      filePicker: createFakeFilePicker(),
      fileStore: createMemoryFileStore(),
      appInfo: createFakeAppInfo(),
    };
  });

  afterEach(async () => {
    await temp.closeCurrent();
    temp.cleanup();
  });

  it('opens a fresh database, runs migrations/integrity/settings validation, and returns a ready container', async () => {
    const result = await bootstrapApp(deps);
    if (!result.ok) throw new Error(`expected bootstrap success: ${result.error.code}`);
    const app = result.value;
    expect(app.prepared).toMatchObject({
      schemaVersion: 2,
      journalMode: 'wal',
      integrityCheck: 'quick_check',
      settings: {
        id: 1,
        themeMode: 'system',
        reminderEnabled: true,
        reminderHour: 21,
        reminderMinute: 0,
        onboardingCompletedAt: null,
        trackingStartedOn: null,
      },
    });
    expect(app.prepared.appliedMigrationTags).toHaveLength(2);
    expect(app.database).toBeDefined();
    expect(typeof app.settings.getSettings).toBe('function');
    expect(typeof app.entries.getTodayView).toBe('function');
    expect(typeof app.categories.listCategories).toBe('function');
    expect(typeof app.budgets.getThisMonthView).toBe('function');
    expect(typeof app.reminders.reconcileReminder).toBe('function');
    expect(typeof app.capture.getSettingsView).toBe('function');
    expect(typeof app.backup.exportBackup).toBe('function');
    expect(typeof app.csv.exportCsv).toBe('function');
    expect(typeof app.restore.applyRestore).toBe('function');
    const recoveryRestore = createAppBootstrapper(deps).createRecoveryRestore();
    expect(typeof recoveryRestore.pickAndValidateBackup).toBe('function');

    const categories = await app.categories.listCategories();
    if (!categories.ok) throw new Error('expected seeded categories');
    expect(categories.value).toHaveLength(19);
    const settings = await app.settings.getSettings();
    if (!settings.ok) throw new Error('expected settings');
    expect(settings.value.settings.onboardingCompletedAt).toBeNull();

    const aliasContainer = createServices({
      db: app.database,
      clock,
      ids,
      logger,
      notifications,
      messageCapture: createFakeMessageCapturePort(),
      fileExporter: createFakeFileExporter(),
      filePicker: createFakeFilePicker(),
      fileStore: createMemoryFileStore(),
      opener: createFakeSqliteOpener(),
      appInfo: createFakeAppInfo(),
    });
    const aliasCategories = await aliasContainer.categories.listCategories();
    if (!aliasCategories.ok) throw new Error('expected alias container categories');
    expect(aliasCategories.value).toHaveLength(19);

    const logs = await logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    const startup = logs.traces.find(
      (trace) => trace.operation === 'app.startup' && trace.event === 'operation',
    );
    expect(startup?.outcome).toBe('ok');
    expect(startup?.context).toMatchObject({ source: 'startup', phase: 'open' });
    expect(
      logs.traces.some(
        (trace) =>
          trace.operation === 'app.startup' &&
          trace.event === 'step' &&
          trace.context.step === 'start',
      ),
    ).toBe(true);
    expect(temp.openCount()).toBe(1);
  });

  it('persists data across close and re-bootstrap with tryAgain (new container, same data)', async () => {
    const first = await bootstrapApp(deps);
    if (!first.ok) throw new Error('expected first bootstrap');
    const created = await first.value.entries.createEntry({
      kind: 'expense',
      amountMinor: 2_500,
      categoryId: 'preset_expense_food_drink',
      note: 'persisted',
      occurredOn: '2030-01-01',
    });
    if (!created.ok) throw new Error('expected entry create');
    await temp.closeCurrent();
    expect(temp.readFileBytes()).not.toBeNull();

    const bootstrapper = createAppBootstrapper(deps);
    const second = await bootstrapper.tryAgain();
    if (!second.ok) throw new Error('expected re-bootstrap');
    expect(second.value).not.toBe(first.value);
    const loaded = await second.value.entries.getEntry(created.value.id);
    if (!loaded.ok) throw new Error('expected reloaded entry');
    expect(loaded.value?.entry).toMatchObject({
      id: created.value.id,
      amountMinor: 2_500,
      note: 'persisted',
    });
    expect((await logger.readLogs()).incidents).toHaveLength(0);
  });

  it('re-opens a replaced database file on the next bootstrap (restore-compatible path)', async () => {
    const first = await bootstrapApp(deps);
    if (!first.ok) throw new Error('expected first bootstrap');
    const created = await first.value.entries.createEntry({
      kind: 'expense',
      amountMinor: 2_500,
      categoryId: 'preset_expense_food_drink',
      note: null,
      occurredOn: '2030-01-01',
    });
    if (!created.ok) throw new Error('expected entry create');
    await temp.closeCurrent();

    const replacement = await createMigratedSqljsBytes((raw) => {
      raw.run("UPDATE app_settings SET theme_mode = 'dark'");
    });
    temp.writeFileBytes(replacement);

    const restored = await createAppBootstrapper(deps).bootstrap();
    if (!restored.ok) throw new Error('expected restored bootstrap');
    const settings = await restored.value.settings.getSettings();
    if (!settings.ok) throw new Error('expected restored settings');
    expect(settings.value.settings.themeMode).toBe('dark');
    const today = await restored.value.entries.getTodayView();
    if (!today.ok) throw new Error('expected today view');
    expect(today.value.entries).toEqual([]);
  });

  it('maps DB_OPEN_FAILED to one fatal incident and retries via tryAgain without deleting the file', async () => {
    const seededBytes = await createMigratedSqljsBytes(() => undefined);
    temp.writeFileBytes(seededBytes);
    temp.failNextOpen();

    const bootstrapper = createAppBootstrapper(deps);
    const failed = await bootstrapper.bootstrap();
    const failure = serviceFailure(failed);
    expect(failure).toMatchObject({
      code: IncidentCode.DB_OPEN_FAILED,
      operation: 'app.startup',
      context: { phase: 'open', source: 'startup' },
    });
    expect(temp.readFileBytes()).toEqual(seededBytes);
    expect(temp.openCount()).toBe(1);

    let logs = await logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.DB_OPEN_FAILED,
      operation: 'app.startup',
      correlationId: failure.correlationId,
      incidentId: failure.incidentId,
    });
    expect(
      logs.traces.find(
        (trace) => trace.event === 'operation' && trace.correlationId === failure.correlationId,
      )?.outcome,
    ).toBe('failed');

    const retried = await bootstrapper.tryAgain();
    if (!retried.ok) throw new Error('expected tryAgain success');
    expect(retried.value.prepared.schemaVersion).toBe(2);
    expect(temp.openCount()).toBe(2);
    logs = await logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
  });

  it('maps DB_SCHEMA_NEWER_THAN_APP, closes the connection, and preserves the file', async () => {
    const newerBytes = await createRawSqljsBytes((raw) => {
      raw.run('PRAGMA user_version = 999');
    });
    temp.writeFileBytes(newerBytes);
    const failure = serviceFailure(await bootstrapApp(deps));
    expect(failure).toMatchObject({
      code: IncidentCode.DB_SCHEMA_NEWER_THAN_APP,
      operation: 'app.startup',
      context: {
        phase: 'version_check',
        schemaVersion: 999,
        expectedSchemaVersion: 2,
        reason: 'unsupported_version',
        source: 'startup',
      },
    });
    expect(temp.closeCount()).toBe(1);
    const bytesAfter = temp.readFileBytes();
    expect(bytesAfter).not.toBeNull();
    if (bytesAfter === null) throw new Error('missing database file');
    expect(await readSqlValue(bytesAfter, 'PRAGMA user_version')).toBe(999);

    const logs = await logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.DB_SCHEMA_NEWER_THAN_APP,
      operation: 'app.startup',
      correlationId: failure.correlationId,
    });
  });

  it('maps DB_MIGRATION_FAILED, closes the connection, and leaves the data file in place', async () => {
    const brokenMigrationBytes = await createRawSqljsBytes((raw) => {
      raw.run(
        'CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)',
      );
      raw.run(
        "INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('ledger', 9999999999999)",
      );
    });
    temp.writeFileBytes(brokenMigrationBytes);
    const failure = serviceFailure(await bootstrapApp(deps));
    expect(failure).toMatchObject({
      code: IncidentCode.DB_MIGRATION_FAILED,
      operation: 'app.startup',
      context: { phase: 'migrate', source: 'startup' },
    });
    expect(temp.closeCount()).toBe(1);
    const bytesAfter = temp.readFileBytes();
    expect(bytesAfter).not.toBeNull();
    if (bytesAfter === null) throw new Error('missing database file');
    expect(
      await readSqlValue(
        bytesAfter,
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'app_settings'",
      ),
    ).toBe(0);
    const logs = await logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.DB_MIGRATION_FAILED,
      operation: 'app.startup',
      correlationId: failure.correlationId,
    });
  });

  it('maps a failed integrity/settings validation to DB_INTEGRITY_CHECK_FAILED and preserves existing data', async () => {
    const first = await bootstrapApp(deps);
    if (!first.ok) throw new Error('expected first bootstrap');
    const raw = temp.getRaw();
    if (raw === null) throw new Error('expected open raw database');
    raw.run('DELETE FROM app_settings');
    await temp.closeCurrent();

    const failure = serviceFailure(await bootstrapApp(deps));
    expect(failure).toMatchObject({
      code: IncidentCode.DB_INTEGRITY_CHECK_FAILED,
      operation: 'app.startup',
      context: { phase: 'integrity', reason: 'invalid_settings', source: 'startup' },
    });
    expect(temp.closeCount()).toBeGreaterThanOrEqual(2);
    const bytesAfter = temp.readFileBytes();
    expect(bytesAfter).not.toBeNull();
    if (bytesAfter === null) throw new Error('missing database file');
    expect(await readSqlValue(bytesAfter, 'SELECT COUNT(*) FROM categories')).toBe(19);
    const logs = await logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.DB_INTEGRITY_CHECK_FAILED,
      operation: 'app.startup',
      correlationId: failure.correlationId,
    });
  });
});
