/**
 * Application bootstrap and service container wiring (architecture spec §4;
 * FR-096).
 *
 * Production bootstrap is independent of Expo modules: it consumes injected
 * opener, file picker/exporter/store, app info, clock, ID generator, logger,
 * and notification scheduler contracts, opens `pharsi.db` through the shared
 * async pipeline (PRAGMAs, migrations, version/integrity/settings validation),
 * maps fatal startup failures to typed AppFailures logged once through
 * runOperation, and returns a ready service container. No global mutable
 * singleton exists; app root owns one container.
 */
import {
  createAppDatabase,
  openAppDatabase,
  type AppDatabase,
  type PreparedAppDatabase,
} from '@/db/database';
import { IncidentCode, type AppFailure } from '@/domain/errors';
import { err, ok, type Result } from '@/domain/result';
import {
  APP_DIRECTORIES,
  type AppFileStore,
  type AppInfo,
  type Clock,
  type FileExporter,
  type FilePicker,
  type IdGenerator,
  type NotificationScheduler,
  type OpenedSqliteDatabase,
  type SqliteOpener,
} from '@/platform/contracts';
import type { MessageCapturePort } from '@/platform/message-capture';
import { createBackupService, type BackupService } from '@/services/backup-service';
import { createBudgetService, type BudgetService } from '@/services/budget-service';
import { createCaptureService, type CaptureService } from '@/services/capture-service';
import { createCategoryService, type CategoryService } from '@/services/category-service';
import { createCsvService, type CsvService } from '@/services/csv-service';
import {
  createDiagnosticsService,
  type DiagnosticsLogger,
  type DiagnosticsService,
} from '@/services/diagnostics-service';
import { createEntryService, type EntryService } from '@/services/entry-service';
import { createReminderService, type ReminderService } from '@/services/reminder-service';
import { createRestoreService, type RestoreService } from '@/services/restore-service';
import {
  createServiceRunner,
  mapDbFailure,
  mapPlatformFailure,
  writeOperationOptions,
} from '@/services/results';
import { createSettingsService, type SettingsService } from '@/services/settings-service';

export interface ServiceContainerDeps {
  readonly db: AppDatabase;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly logger: DiagnosticsLogger;
  readonly notifications: NotificationScheduler;
  readonly messageCapture: MessageCapturePort;
  readonly fileExporter: FileExporter;
  readonly filePicker: FilePicker;
  readonly fileStore: AppFileStore;
  readonly opener: SqliteOpener;
  readonly appInfo: AppInfo;
  /** Opened live DB handle when the app opened it; null in Recovery. */
  readonly liveDatabase?: OpenedSqliteDatabase | null;
}

export interface ServiceContainer {
  readonly database: AppDatabase;
  readonly settings: SettingsService;
  readonly entries: EntryService;
  readonly categories: CategoryService;
  readonly budgets: BudgetService;
  readonly reminders: ReminderService;
  readonly backup: BackupService;
  readonly csv: CsvService;
  readonly restore: RestoreService;
  readonly diagnostics: DiagnosticsService;
  readonly capture: CaptureService;
}

/** Build all application services for one database handle and environment. */
export function createServiceContainer(deps: ServiceContainerDeps): ServiceContainer {
  const baseDeps = {
    db: deps.db,
    clock: deps.clock,
    ids: deps.ids,
    logger: deps.logger,
  };
  const liveDatabase = deps.liveDatabase ?? null;
  const buildRestoredContainer = (
    prepared: PreparedAppDatabase,
    opened: OpenedSqliteDatabase,
  ): ServiceContainer =>
    createServiceContainer({
      ...deps,
      db: createAppDatabase(prepared.connection),
      liveDatabase: opened,
    });

  return {
    database: deps.db,
    settings: createSettingsService(baseDeps),
    entries: createEntryService(baseDeps),
    categories: createCategoryService(baseDeps),
    budgets: createBudgetService(baseDeps),
    reminders: createReminderService({ ...baseDeps, notifications: deps.notifications }),
    capture: createCaptureService({
      ...baseDeps,
      port: deps.messageCapture,
      notifications: deps.notifications,
    }),
    backup: createBackupService({
      ...baseDeps,
      fileExporter: deps.fileExporter,
      appInfo: deps.appInfo,
      exportsDirectory: APP_DIRECTORIES.exports,
    }),
    csv: createCsvService({
      ...baseDeps,
      fileExporter: deps.fileExporter,
      exportsDirectory: APP_DIRECTORIES.exports,
    }),
    restore: createRestoreService({
      clock: deps.clock,
      ids: deps.ids,
      logger: deps.logger,
      opener: deps.opener,
      fileStore: deps.fileStore,
      filePicker: deps.filePicker,
      liveDatabase,
      liveDb: liveDatabase !== null ? deps.db : null,
      buildRestoredContainer,
    }),
    diagnostics: createDiagnosticsService({
      db: deps.db,
      clock: deps.clock,
      ids: deps.ids,
      logger: deps.logger,
      appInfo: deps.appInfo,
      notifications: deps.notifications,
      fileExporter: deps.fileExporter,
      exportsDirectory: APP_DIRECTORIES.exports,
      databaseConnection: liveDatabase !== null ? liveDatabase.connection : null,
    }),
  };
}

/** Alias kept for callers that prefer the shorter factory name. */
export function createServices(deps: ServiceContainerDeps): ServiceContainer {
  return createServiceContainer(deps);
}

export interface AppBootstrapDependencies {
  readonly opener: SqliteOpener;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly logger: DiagnosticsLogger;
  readonly notifications: NotificationScheduler;
  readonly messageCapture: MessageCapturePort;
  readonly fileExporter: FileExporter;
  readonly filePicker: FilePicker;
  readonly fileStore: AppFileStore;
  readonly appInfo: AppInfo;
}

export interface BootstrappedApp extends ServiceContainer {
  readonly prepared: PreparedAppDatabase;
}

export type BootstrapOutcome = Result<BootstrappedApp, AppFailure>;

export interface AppBootstrapper {
  bootstrap(): Promise<BootstrapOutcome>;
  /** Re-open the live database and rebuild the service container; never deletes data. */
  tryAgain(): Promise<BootstrapOutcome>;
  /** Restore service for Recovery when the live database cannot be opened. */
  createRecoveryRestore(): RestoreService;
  /** Diagnostics service for Recovery with database state reported unavailable. */
  createRecoveryDiagnostics(): DiagnosticsService;
}

export function createAppBootstrapper(dependencies: AppBootstrapDependencies): AppBootstrapper {
  const runner = createServiceRunner(dependencies);

  const buildContainer = (
    prepared: PreparedAppDatabase,
    opened: OpenedSqliteDatabase,
  ): ServiceContainer =>
    createServiceContainer({
      db: createAppDatabase(prepared.connection),
      clock: dependencies.clock,
      ids: dependencies.ids,
      logger: dependencies.logger,
      notifications: dependencies.notifications,
      messageCapture: dependencies.messageCapture,
      fileExporter: dependencies.fileExporter,
      filePicker: dependencies.filePicker,
      fileStore: dependencies.fileStore,
      opener: dependencies.opener,
      appInfo: dependencies.appInfo,
      liveDatabase: opened,
    });

  const attempt = (): Promise<BootstrapOutcome> =>
    runner.runFailureOnly(
      writeOperationOptions('app.startup', { source: 'startup' }, { phase: 'open' }),
      async (traceStep) => {
        await traceStep('start');
        const openedResult = await dependencies.opener.openLive();
        if (!openedResult.ok) {
          return err(
            mapPlatformFailure(openedResult.error, IncidentCode.DB_OPEN_FAILED, {
              phase: 'open',
            }),
          );
        }
        const opened = openedResult.value;
        const preparedResult = await openAppDatabase(opened.connection, {
          journalMode: opened.journalMode,
        });
        if (!preparedResult.ok) {
          // Best-effort close so Recovery/restore can operate on the file; the
          // primary startup failure is always returned and logged once.
          await dependencies.opener.close(opened);
          return err(mapDbFailure(preparedResult.error));
        }
        const prepared = preparedResult.value;
        const container = buildContainer(prepared, opened);
        return ok({ ...container, prepared });
      },
    );

  return {
    bootstrap: attempt,
    tryAgain: attempt,
    createRecoveryRestore(): RestoreService {
      return createRestoreService({
        clock: dependencies.clock,
        ids: dependencies.ids,
        logger: dependencies.logger,
        opener: dependencies.opener,
        fileStore: dependencies.fileStore,
        filePicker: dependencies.filePicker,
        liveDatabase: null,
        liveDb: null,
        buildRestoredContainer: (prepared, opened) => buildContainer(prepared, opened),
      });
    },
    createRecoveryDiagnostics(): DiagnosticsService {
      return createDiagnosticsService({
        db: null,
        clock: dependencies.clock,
        ids: dependencies.ids,
        logger: dependencies.logger,
        appInfo: dependencies.appInfo,
        notifications: dependencies.notifications,
        fileExporter: dependencies.fileExporter,
        exportsDirectory: APP_DIRECTORIES.exports,
        databaseConnection: null,
      });
    },
  };
}

/** One-shot bootstrap used by app root; call again (or use a bootstrapper) to retry. */
export function bootstrapApp(dependencies: AppBootstrapDependencies): Promise<BootstrapOutcome> {
  return createAppBootstrapper(dependencies).bootstrap();
}
