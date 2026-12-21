/**
 * Restore service (backup spec §4, §5; architecture spec §6.2; FR-062 to
 * FR-066).
 *
 * Preview flow picks one file, enforces the 25 MiB limit, parses strict UTF-8
 * JSON, detects newer format versions, and validates the strict v1/v2 backup
 * with domain rules, returning only allowlisted safe failure context.
 *
 * Apply flow is all-or-nothing: build an independent staging database with
 * DELETE journal mode, run migrations, replace seed rows with backup data in
 * one transaction, verify counts/foreign keys/integrity, close the live DB
 * after a successful WAL checkpoint, archive stale `.old*` files aside, swap
 * files with full undo on failure, reopen through the normal bootstrap opener
 * and verify, then commit by deleting `.old*` and archived rollback files.
 * Failures before commit roll back and leave the previous database usable;
 * the old connection is reopened and a replacement container is returned when
 * it was closed. Reminder reconcile after restore never prompts and a
 * reconcile failure never undoes the restore.
 */
import {
  openAppDatabase,
  type AppDatabase,
  type PreparedAppDatabase,
  type SqliteConnection,
  type SqliteValue,
} from '@/db/database';
import type { DbFailure } from '@/db/errors';
import { extractSqliteErrorDetails } from '@/db/errors';
import { hasUserData } from '@/db/repositories/entries-repo';
import type { AppSettings } from '@/db/repositories/settings-repo';
import { backupErrorToSafeContext, MAX_BACKUP_BYTES, parseBackupText } from '@/core/backup-codec';
import { mappedFailure } from '@/core/operations';
import type { ValidatedBackup } from '@/domain/backup';
import { localDateOf, type LocalDate } from '@/domain/dates';
import { compareUtcTimestamps } from '@/domain/validation';
import {
  IncidentCode,
  cancelled,
  isCancelled,
  type AppFailure,
  type SafeContext,
  type SafePhase,
  type SafeSource,
  type SafeStep,
  type SafeTrigger,
} from '@/domain/errors';
import { err, ok, type Result } from '@/domain/result';
import {
  failedRestoreDatabasePath,
  rollbackDatabasePath,
  type AppFileStore,
  type AppPath,
  type Clock,
  type FilePicker,
  type IdGenerator,
  type OpenedSqliteDatabase,
  type PickedTextFile,
  type PlatformFailure,
  type SqliteOpener,
} from '@/platform/contracts';
import type { ServiceResult } from '@/services/results';
import { createServiceRunner, mapPlatformFailure, writeOperationOptions } from '@/services/results';
import type { ServiceContainer } from '@/services/app-bootstrap';
import type { ReminderReconcileOutcome } from '@/services/reminder-service';
import type { OperationLogger, TraceStepFn } from '@/core/operations';

const MAX_FILE_NAME_CODE_POINTS = 255;
const FALLBACK_DISPLAY_NAME = 'backup.json';
const RESTORE_READ_CODES: ReadonlySet<IncidentCode> = new Set([
  IncidentCode.RESTORE_FILE_READ_FAILED,
  IncidentCode.RESTORE_FILE_TOO_LARGE,
  IncidentCode.RESTORE_PARSE_FAILED,
]);

export interface RestoreServiceDeps {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly logger: OperationLogger;
  readonly opener: SqliteOpener;
  readonly fileStore: AppFileStore;
  readonly filePicker: FilePicker;
  /** Live DB connection when the app opened it; null in Recovery. */
  readonly liveDatabase: OpenedSqliteDatabase | null;
  /** Live Drizzle handle for the optional backup-first check; null in Recovery. */
  readonly liveDb: AppDatabase | null;
  /** Build a fresh service container for a reopened verified database. */
  readonly buildRestoredContainer: (
    prepared: PreparedAppDatabase,
    opened: OpenedSqliteDatabase,
  ) => ServiceContainer;
}

export interface RestoreContextOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface RestorePreviewData {
  readonly exportedAt: string;
  readonly appVersion: string;
  readonly buildNumber: number;
  readonly entryCount: number;
  readonly categoryCount: number;
  readonly dateRange: { readonly min: LocalDate; readonly max: LocalDate } | null;
  readonly trackingStartedOn: LocalDate;
}

export interface PreparedRestore {
  readonly backup: ValidatedBackup;
  /** Sanitized display label for the picked file; never logged. */
  readonly pickedDisplayName: string;
  readonly preview: RestorePreviewData;
  /** True when the live database is readable and has entries or budgets. */
  readonly hasCurrentDataToBackUp: boolean;
}

export type LiveDatabaseState =
  | { readonly kind: 'open'; readonly database: OpenedSqliteDatabase }
  | { readonly kind: 'unusable' };

export type RestoreFailureRecovery =
  | { readonly kind: 'unchanged' }
  | {
      readonly kind: 'reopened';
      readonly container: ServiceContainer;
      readonly settings: AppSettings;
    }
  | { readonly kind: 'recovery' };

export type RestoreApplyOutcome =
  | {
      readonly outcome: 'restored';
      readonly container: ServiceContainer;
      readonly settings: AppSettings;
      readonly reminder: ServiceResult<ReminderReconcileOutcome> | null;
    }
  | {
      readonly outcome: 'failed';
      readonly failure: AppFailure;
      readonly recovery: RestoreFailureRecovery;
    };

export interface RestoreService {
  pickAndValidateBackup(options?: RestoreContextOptions): Promise<ServiceResult<PreparedRestore>>;
  prepareRestoreFromPickedFile(
    picked: PickedTextFile,
    options?: RestoreContextOptions,
  ): Promise<ServiceResult<PreparedRestore>>;
  applyRestore(
    backup: ValidatedBackup,
    pickedDisplayName: string,
    existingLiveConnectionState?: LiveDatabaseState,
  ): Promise<RestoreApplyOutcome>;
}

/** Remove control characters and truncate to 255 code points for storage. */
export function sanitizePickedDisplayName(name: string): string {
  const cleaned = name.replace(/[\u0000-\u001F\u007F-\u009F]/gu, '').trim();
  if (cleaned.length === 0) return FALLBACK_DISPLAY_NAME;
  const points = Array.from(cleaned);
  const truncated = points.slice(0, MAX_FILE_NAME_CODE_POINTS).join('');
  return truncated.length === 0 ? FALLBACK_DISPLAY_NAME : truncated;
}

function safeSizeBytes(size: number): number {
  return Math.min(size, 1_000_000_000);
}

function buildPreviewData(backup: ValidatedBackup): RestorePreviewData {
  return {
    exportedAt: backup.exportedAt,
    appVersion: backup.appVersion,
    buildNumber: backup.buildNumber,
    entryCount: backup.counts.entries,
    categoryCount: backup.counts.categories,
    dateRange: backup.dateRange,
    trackingStartedOn: backup.data.settings.trackingStartedOn,
  };
}

function normalizeRestoreReadCode(code: IncidentCode): IncidentCode {
  return RESTORE_READ_CODES.has(code) ? code : IncidentCode.RESTORE_FILE_READ_FAILED;
}

function platformContext(failure: PlatformFailure, phase: SafePhase, step?: SafeStep): SafeContext {
  return {
    ...failure.context,
    phase,
    ...(step !== undefined ? { step } : {}),
  };
}

function dbContext(failure: DbFailure, phase: SafePhase): SafeContext {
  return {
    phase,
    ...(failure.context.reason !== undefined ? { reason: failure.context.reason } : {}),
    ...(failure.context.sqliteCode !== undefined ? { sqliteCode: failure.context.sqliteCode } : {}),
    ...(failure.context.systemErrorCode !== undefined
      ? { systemErrorCode: failure.context.systemErrorCode }
      : {}),
    ...(failure.context.sqliteMessage !== undefined
      ? { sqliteMessage: failure.context.sqliteMessage }
      : {}),
  };
}

function sqliteErrorContext(error: unknown, phase: SafePhase, step?: SafeStep): SafeContext {
  const details = extractSqliteErrorDetails(error);
  return {
    phase,
    ...(step !== undefined ? { step } : {}),
    reason: details.reason,
    ...(details.sqliteCode !== undefined ? { sqliteCode: details.sqliteCode } : {}),
    ...(details.systemErrorCode !== undefined ? { systemErrorCode: details.systemErrorCode } : {}),
    ...(details.sqliteMessage !== undefined ? { sqliteMessage: details.sqliteMessage } : {}),
  };
}

function firstColumnValue(row: Record<string, SqliteValue> | undefined): SqliteValue | undefined {
  if (row === undefined) return undefined;
  const values = Object.values(row);
  return values[0];
}

async function safeClose(opened: OpenedSqliteDatabase, opener: SqliteOpener): Promise<void> {
  try {
    await opener.close(opened);
  } catch (_error) {
    // Best-effort close; the primary outcome is preserved.
  }
}

interface StageInput {
  readonly backup: ValidatedBackup;
  readonly nowUtc: string;
  readonly lastBackupAt: string;
  readonly lastBackupFileName: string;
  readonly traceStep: TraceStepFn;
  readonly opener: SqliteOpener;
}

type StageOutcome =
  | { readonly ok: true; readonly file: AppPath }
  | { readonly ok: false; readonly context: SafeContext };

async function cleanupStagingFile(opener: SqliteOpener, file: AppPath): Promise<boolean> {
  try {
    const result = await opener.removeDatabaseFile(file);
    return result.ok;
  } catch (_error) {
    return false;
  }
}

async function cleanupStagingTracked(
  opener: SqliteOpener,
  file: AppPath,
  traceStep: TraceStepFn,
): Promise<void> {
  const cleaned = await cleanupStagingFile(opener, file);
  if (!cleaned) {
    await traceStep('cleanup_temp', { outcome: 'info', context: { phase: 'cleanup' } });
  }
}

async function insertStagedData(
  connection: SqliteConnection,
  input: StageInput,
): Promise<Result<void, SafeContext>> {
  const { backup, nowUtc, lastBackupAt, lastBackupFileName, traceStep } = input;
  const settings = backup.data.settings;
  try {
    await connection.exec('BEGIN');
    await traceStep('insert_settings');
    await connection.run('DELETE FROM budget_versions');
    await connection.run('DELETE FROM entries');
    await connection.run('DELETE FROM categories');
    await connection.run('DELETE FROM app_settings');
    await connection.run('DELETE FROM capture_sources');
    await connection.run(
      `INSERT INTO app_settings (
        id, theme_mode, reminder_enabled, reminder_hour, reminder_minute,
        onboarding_completed_at, tracking_started_on, last_backup_at,
        last_backup_file_name, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        1,
        settings.themeMode,
        settings.reminderEnabled ? 1 : 0,
        settings.reminderHour,
        settings.reminderMinute,
        nowUtc,
        settings.trackingStartedOn,
        lastBackupAt,
        lastBackupFileName,
        nowUtc,
        nowUtc,
      ],
    );

    await traceStep('insert_categories');
    for (const category of backup.data.categories) {
      await connection.run(
        `INSERT INTO categories (
          id, kind, name, name_key, icon_key, color_key, sort_order,
          is_archived, archived_at, created_on, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          category.id,
          category.kind,
          category.name,
          category.nameKey,
          category.iconKey,
          category.colorKey,
          category.sortOrder,
          category.isArchived ? 1 : 0,
          category.archivedAt,
          category.createdOn,
          category.createdAt,
          category.updatedAt,
        ],
      );
    }

    await traceStep('insert_entries');
    for (const entry of backup.data.entries) {
      await connection.run(
        `INSERT INTO entries (
          id, kind, amount_minor, category_id, note, occurred_on, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          entry.id,
          entry.kind,
          entry.amountMinor,
          entry.categoryId,
          entry.note,
          entry.occurredOn,
          entry.createdAt,
          entry.updatedAt,
        ],
      );
    }

    await traceStep('insert_budgets');
    for (const version of backup.data.budgetVersions) {
      await connection.run(
        `INSERT INTO budget_versions (
          id, target_key, scope, category_id, effective_from_month, amount_minor,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          version.id,
          version.targetKey,
          version.scope,
          version.categoryId,
          version.effectiveFromMonth,
          version.amountMinor,
          version.createdAt,
          version.updatedAt,
        ],
      );
    }

    for (const packageName of settings.captureSources) {
      await connection.run(`INSERT INTO capture_sources (package_name, added_at) VALUES (?, ?)`, [
        packageName,
        nowUtc,
      ]);
    }
    await connection.exec('COMMIT');
    return ok(undefined);
  } catch (error) {
    try {
      await connection.exec('ROLLBACK');
    } catch (_rollbackError) {
      // Preserve the primary staging failure.
    }
    return err(sqliteErrorContext(error, 'stage'));
  }
}

async function verifyStagedDatabase(
  connection: SqliteConnection,
  backup: ValidatedBackup,
): Promise<Result<void, SafeContext>> {
  try {
    const expected = backup.counts;
    const checks: readonly {
      readonly sql: string;
      readonly expected: number;
    }[] = [
      { sql: 'SELECT COUNT(*) AS count FROM categories', expected: expected.categories },
      { sql: 'SELECT COUNT(*) AS count FROM entries', expected: expected.entries },
      {
        sql: 'SELECT COUNT(*) AS count FROM budget_versions',
        expected: expected.budgetVersions,
      },
      {
        sql: 'SELECT COUNT(*) AS count FROM capture_sources',
        expected: backup.data.settings.captureSources.length,
      },
    ];
    for (const check of checks) {
      const rows = await connection.query(check.sql);
      const actual = firstColumnValue(rows[0]);
      if (
        typeof actual !== 'number' ||
        !Number.isSafeInteger(actual) ||
        actual !== check.expected
      ) {
        const actualCount =
          typeof actual === 'number' && Number.isSafeInteger(actual) && actual >= 0
            ? Math.min(actual, 1_000_000)
            : 0;
        return err({
          phase: 'verify',
          expectedCount: check.expected,
          actualCount,
        });
      }
    }
    const foreignKeyRows = await connection.query('PRAGMA foreign_key_check');
    if (foreignKeyRows.length > 0) {
      return err({
        phase: 'verify',
        reason: 'constraint',
        actualCount: Math.min(foreignKeyRows.length, 1_000_000),
      });
    }
    const integrityRows = await connection.query('PRAGMA integrity_check');
    const integrityValue = firstColumnValue(integrityRows[0]);
    if (integrityRows.length !== 1 || integrityValue !== 'ok') {
      return err({ phase: 'verify', reason: 'unknown' });
    }
    return ok(undefined);
  } catch (error) {
    return err(sqliteErrorContext(error, 'verify'));
  }
}

async function stageDatabase(input: StageInput): Promise<StageOutcome> {
  const { opener, traceStep } = input;
  await traceStep('build_staging');
  const openedResult = await opener.openStaging();
  if (!openedResult.ok) {
    return {
      ok: false,
      context: platformContext(openedResult.error, 'stage'),
    };
  }
  const staging = openedResult.value;
  const failAndCleanup = async (context: SafeContext): Promise<StageOutcome> => {
    await safeClose(staging, opener);
    await cleanupStagingTracked(opener, staging.file, traceStep);
    return { ok: false, context };
  };

  const preparedResult = await openAppDatabase(staging.connection, { journalMode: 'delete' });
  if (!preparedResult.ok) {
    return failAndCleanup(dbContext(preparedResult.error, 'stage'));
  }

  const insertResult = await insertStagedData(staging.connection, input);
  if (!insertResult.ok) {
    return failAndCleanup(insertResult.error);
  }

  await traceStep('verify_counts');
  const verifyResult = await verifyStagedDatabase(staging.connection, input.backup);
  if (!verifyResult.ok) {
    return failAndCleanup(verifyResult.error);
  }

  const closeResult = await opener.close(staging);
  if (!closeResult.ok) {
    return failAndCleanup(platformContext(closeResult.error, 'stage'));
  }
  return { ok: true, file: staging.file };
}

interface SwapMove {
  readonly from: AppPath;
  readonly to: AppPath;
}

interface SwapState {
  readonly archived: readonly SwapMove[];
  readonly liveToOld: readonly SwapMove[];
  readonly stagingFile: AppPath;
}

type SwapOutcome =
  | { readonly ok: true; readonly state: SwapState }
  | { readonly ok: false; readonly context: SafeContext };

async function moveFileSafe(
  fileStore: AppFileStore,
  from: AppPath,
  to: AppPath,
): Promise<Result<void, SafeContext>> {
  const result = await fileStore.move(from, to);
  if (result.ok) return ok(undefined);
  return err(platformContext(result.error, 'swap'));
}

async function reverseMoves(fileStore: AppFileStore, moves: readonly SwapMove[]): Promise<boolean> {
  let allOk = true;
  for (const move of [...moves].reverse()) {
    const result = await moveFileSafe(fileStore, move.to, move.from);
    if (!result.ok) allOk = false;
  }
  return allOk;
}

async function performSwap(
  opener: SqliteOpener,
  fileStore: AppFileStore,
  stagingFile: AppPath,
  archiveId: string,
): Promise<SwapOutcome> {
  const paths = opener.paths;
  const archived: SwapMove[] = [];
  const liveToOld: SwapMove[] = [];

  const undoPartial = async (): Promise<void> => {
    await reverseMoves(fileStore, liveToOld);
    await reverseMoves(fileStore, archived);
  };
  const fail = async (context: SafeContext): Promise<SwapOutcome> => {
    await undoPartial();
    return { ok: false, context };
  };

  const staleOldParts: readonly {
    readonly old: AppPath;
    readonly rollback: AppPath;
  }[] = [
    { old: paths.old, rollback: rollbackDatabasePath(archiveId, 'main') },
    { old: paths.oldWal, rollback: rollbackDatabasePath(archiveId, 'wal') },
    { old: paths.oldShm, rollback: rollbackDatabasePath(archiveId, 'shm') },
  ];
  for (const part of staleOldParts) {
    const existsResult = await fileStore.exists(part.old);
    if (!existsResult.ok) return fail(platformContext(existsResult.error, 'swap'));
    if (!existsResult.value) continue;
    const moveResult = await moveFileSafe(fileStore, part.old, part.rollback);
    if (!moveResult.ok) return fail(moveResult.error);
    archived.push({ from: part.old, to: part.rollback });
  }

  const liveParts: readonly { readonly live: AppPath; readonly old: AppPath }[] = [
    { live: paths.live, old: paths.old },
    { live: paths.liveWal, old: paths.oldWal },
    { live: paths.liveShm, old: paths.oldShm },
  ];
  for (const part of liveParts) {
    const existsResult = await fileStore.exists(part.live);
    if (!existsResult.ok) return fail(platformContext(existsResult.error, 'swap'));
    if (!existsResult.value) continue;
    const moveResult = await moveFileSafe(fileStore, part.live, part.old);
    if (!moveResult.ok) return fail(moveResult.error);
    liveToOld.push({ from: part.live, to: part.old });
  }

  const stagingMove = await moveFileSafe(fileStore, stagingFile, paths.live);
  if (!stagingMove.ok) return fail(stagingMove.error);

  return { ok: true, state: { archived, liveToOld, stagingFile } };
}

interface VerifyOpenSuccess {
  readonly ok: true;
  readonly opened: OpenedSqliteDatabase;
  readonly prepared: PreparedAppDatabase;
}

interface VerifyOpenFailure {
  readonly ok: false;
  readonly context: SafeContext;
}

async function verifyCountsOnConnection(
  connection: SqliteConnection,
  backup: ValidatedBackup,
): Promise<Result<void, SafeContext>> {
  const expected = backup.counts;
  const checks: readonly { readonly sql: string; readonly expected: number }[] = [
    { sql: 'SELECT COUNT(*) AS count FROM categories', expected: expected.categories },
    { sql: 'SELECT COUNT(*) AS count FROM entries', expected: expected.entries },
    { sql: 'SELECT COUNT(*) AS count FROM budget_versions', expected: expected.budgetVersions },
    {
      sql: 'SELECT COUNT(*) AS count FROM capture_sources',
      expected: backup.data.settings.captureSources.length,
    },
  ];
  for (const check of checks) {
    const rows = await connection.query(check.sql);
    const actual = firstColumnValue(rows[0]);
    if (typeof actual !== 'number' || !Number.isSafeInteger(actual) || actual !== check.expected) {
      return err({
        phase: 'verify',
        expectedCount: check.expected,
        actualCount:
          typeof actual === 'number' && Number.isSafeInteger(actual) && actual >= 0
            ? Math.min(actual, 1_000_000)
            : 0,
      });
    }
  }
  return ok(undefined);
}

async function reopenAndVerify(
  opener: SqliteOpener,
  backup: ValidatedBackup,
  expectedLastBackupAt: string,
): Promise<VerifyOpenSuccess | VerifyOpenFailure> {
  const openResult = await opener.openLive();
  if (!openResult.ok) {
    return { ok: false, context: platformContext(openResult.error, 'reopen') };
  }
  const opened = openResult.value;
  const preparedResult = await openAppDatabase(opened.connection, {
    journalMode: opened.journalMode,
  });
  if (!preparedResult.ok) {
    await safeClose(opened, opener);
    return { ok: false, context: dbContext(preparedResult.error, 'verify') };
  }
  const prepared = preparedResult.value;
  let countsResult: Result<void, SafeContext>;
  try {
    countsResult = await verifyCountsOnConnection(opened.connection, backup);
  } catch (error) {
    countsResult = err(sqliteErrorContext(error, 'verify'));
  }
  if (!countsResult.ok) {
    await safeClose(opened, opener);
    return { ok: false, context: countsResult.error };
  }
  if (
    prepared.settings.trackingStartedOn !== backup.data.settings.trackingStartedOn ||
    prepared.settings.lastBackupAt !== expectedLastBackupAt
  ) {
    await safeClose(opened, opener);
    return { ok: false, context: { phase: 'verify', reason: 'invalid_settings' } };
  }
  return { ok: true, opened, prepared };
}

async function moveOrDelete(fileStore: AppFileStore, from: AppPath, to: AppPath): Promise<void> {
  try {
    const moveResult = await fileStore.move(from, to);
    if (moveResult.ok) return;
  } catch (_error) {
    // Fall through to delete attempt below.
  }
  try {
    await fileStore.delete(from);
  } catch (_error) {
    // Best-effort cleanup of the failed new database; old files are untouched.
  }
}

async function rollbackFailedVerify(
  fileStore: AppFileStore,
  paths: SqliteOpener['paths'],
  state: SwapState,
  failedId: string,
): Promise<{ readonly rolledBack: boolean }> {
  // Move the failed new database and its sidecars aside (or delete them).
  const failedMain = failedRestoreDatabasePath(failedId, 'main');
  const failedWal = failedRestoreDatabasePath(failedId, 'wal');
  const failedShm = failedRestoreDatabasePath(failedId, 'shm');
  await moveOrDelete(fileStore, paths.live, failedMain);
  await moveOrDelete(fileStore, paths.liveWal, failedWal);
  await moveOrDelete(fileStore, paths.liveShm, failedShm);

  // Put the previous database and its WAL/SHM back under the live names.
  let rolledBack = true;
  const restoreParts: readonly SwapMove[] = [
    { from: paths.old, to: paths.live },
    { from: paths.oldWal, to: paths.liveWal },
    { from: paths.oldShm, to: paths.liveShm },
  ];
  for (const move of restoreParts) {
    const existsResult = await fileStore.exists(move.from);
    if (!existsResult.ok) {
      rolledBack = false;
      break;
    }
    if (!existsResult.value) continue;
    const moveResult = await moveFileSafe(fileStore, move.from, move.to);
    if (!moveResult.ok) {
      rolledBack = false;
      break;
    }
  }

  if (rolledBack) {
    // Restore stale `.old*` files archived at the start of this attempt.
    for (const archived of [...state.archived].reverse()) {
      await moveFileSafe(fileStore, archived.to, archived.from);
    }
  }
  return { rolledBack };
}

async function cleanupCommittedFiles(
  opener: SqliteOpener,
  fileStore: AppFileStore,
  state: SwapState,
): Promise<boolean> {
  const paths = opener.paths;
  const targets: AppPath[] = [
    paths.old,
    paths.oldWal,
    paths.oldShm,
    ...state.archived.map((move) => move.to),
    state.stagingFile,
  ];
  let cleanupOk = true;
  const listed = await fileStore.listDirectory(paths.directory);
  if (!listed.ok) {
    cleanupOk = false;
  } else {
    for (const entry of listed.value) {
      if (entry.kind === 'file' && entry.name.startsWith(paths.rollbackPrefix)) {
        targets.push({
          root: paths.directory.root,
          segments: [...paths.directory.segments, entry.name],
        });
      }
    }
  }
  for (const target of targets) {
    const result = await fileStore.delete(target);
    if (!result.ok) cleanupOk = false;
  }
  return cleanupOk;
}

export function createRestoreService(deps: RestoreServiceDeps): RestoreService {
  const runner = createServiceRunner(deps);
  const opener = deps.opener;
  const fileStore = deps.fileStore;
  const paths = opener.paths;

  const computeHasCurrentData = async (): Promise<boolean> => {
    if (deps.liveDatabase === null || deps.liveDb === null) return false;
    const result = await hasUserData(deps.liveDb);
    return result.ok ? result.value : false;
  };

  const buildPrepared = async (
    picked: PickedTextFile,
    today: LocalDate,
  ): Promise<Result<PreparedRestore, AppFailure>> => {
    if (!Number.isSafeInteger(picked.sizeBytes) || picked.sizeBytes < 0) {
      return err(
        mappedFailure(IncidentCode.RESTORE_FILE_READ_FAILED, {
          phase: 'read',
          reason: 'unknown',
        }),
      );
    }
    if (picked.sizeBytes > MAX_BACKUP_BYTES) {
      return err(
        mappedFailure(IncidentCode.RESTORE_FILE_TOO_LARGE, {
          phase: 'read',
          fileSizeBytes: safeSizeBytes(picked.sizeBytes),
        }),
      );
    }
    const parsed = parseBackupText(picked.content, { today });
    if (!parsed.ok) {
      const context: SafeContext = {
        ...backupErrorToSafeContext(parsed.error),
        fileSizeBytes: safeSizeBytes(picked.sizeBytes),
      };
      return err(mappedFailure(parsed.error.code, context));
    }
    const backup = parsed.value;
    const hasCurrentData = await computeHasCurrentData();
    return ok({
      backup,
      pickedDisplayName: sanitizePickedDisplayName(picked.fileName),
      preview: buildPreviewData(backup),
      hasCurrentDataToBackUp: hasCurrentData,
    });
  };

  const previewOptions = (
    options?: RestoreContextOptions,
  ): ReturnType<typeof writeOperationOptions> =>
    writeOperationOptions(
      'backup.restore.preview',
      { source: options?.source ?? 'restore', trigger: options?.trigger ?? 'mutation' },
      { phase: 'read' },
    );

  const pickAndValidateBackup = (
    options?: RestoreContextOptions,
  ): Promise<ServiceResult<PreparedRestore>> =>
    runner.run<PreparedRestore>(previewOptions(options), async (traceStep) => {
      await traceStep('pick_source');
      let pickOutcome: Awaited<ReturnType<FilePicker['pickTextFile']>>;
      try {
        pickOutcome = await deps.filePicker.pickTextFile({ maxBytes: MAX_BACKUP_BYTES });
      } catch (_error) {
        return err(
          mappedFailure(IncidentCode.RESTORE_FILE_READ_FAILED, {
            phase: 'pick_copy',
            reason: 'unknown',
          }),
        );
      }
      if (pickOutcome.cleanupFailed) {
        await traceStep('cleanup_temp', { outcome: 'info', context: { phase: 'cleanup' } });
      }
      if (!pickOutcome.ok) {
        if (isCancelled(pickOutcome.error)) return err(cancelled());
        return err(
          mapPlatformFailure(pickOutcome.error, normalizeRestoreReadCode(pickOutcome.error.code)),
        );
      }
      const clockNow = deps.clock.now();
      const today = localDateOf(clockNow, deps.clock.timeZone());
      await traceStep('parse_source');
      const prepared = await buildPrepared(pickOutcome.value, today);
      if (!prepared.ok) return prepared;
      await traceStep('validate_source');
      return ok(prepared.value);
    });

  const prepareRestoreFromPickedFile = (
    picked: PickedTextFile,
    options?: RestoreContextOptions,
  ): Promise<ServiceResult<PreparedRestore>> =>
    runner.run<PreparedRestore>(previewOptions(options), async (traceStep) => {
      const clockNow = deps.clock.now();
      const today = localDateOf(clockNow, deps.clock.timeZone());
      await traceStep('parse_source');
      const prepared = await buildPrepared(picked, today);
      if (!prepared.ok) return prepared;
      await traceStep('validate_source');
      return ok(prepared.value);
    });

  const applyRestore = async (
    backup: ValidatedBackup,
    pickedDisplayName: string,
    existingLiveConnectionState?: LiveDatabaseState,
  ): Promise<RestoreApplyOutcome> => {
    const liveState: LiveDatabaseState =
      existingLiveConnectionState ??
      (deps.liveDatabase !== null
        ? { kind: 'open', database: deps.liveDatabase }
        : { kind: 'unusable' });
    let failureRecovery: RestoreFailureRecovery = { kind: 'unchanged' };

    const reopenOldLive = async (): Promise<RestoreFailureRecovery> => {
      const openResult = await opener.openLive();
      if (!openResult.ok) return { kind: 'recovery' };
      const opened = openResult.value;
      const preparedResult = await openAppDatabase(opened.connection, {
        journalMode: opened.journalMode,
      });
      if (!preparedResult.ok) {
        await safeClose(opened, opener);
        return { kind: 'recovery' };
      }
      const container = deps.buildRestoredContainer(preparedResult.value, opened);
      return {
        kind: 'reopened',
        container,
        settings: preparedResult.value.settings,
      };
    };

    const raw = await runner.runFailureOnly<RestoreApplyOutcome>(
      writeOperationOptions(
        'backup.restore',
        { source: 'restore', trigger: 'mutation' },
        { phase: 'stage' },
      ),
      async (traceStep) => {
        const now = deps.clock.now();
        const nowUtc = now.toISOString();
        const lastBackupAt =
          compareUtcTimestamps(backup.exportedAt, nowUtc) <= 0 ? backup.exportedAt : nowUtc;
        const storageDisplayName = sanitizePickedDisplayName(pickedDisplayName);

        const stageResult = await stageDatabase({
          backup,
          nowUtc,
          lastBackupAt,
          lastBackupFileName: storageDisplayName,
          traceStep,
          opener,
        });
        if (!stageResult.ok) {
          return err(mappedFailure(IncidentCode.RESTORE_STAGING_FAILED, stageResult.context));
        }
        const stagingFile = stageResult.file;

        if (liveState.kind === 'open') {
          const checkpoint = await opener.checkpoint(liveState.database.connection);
          if (!checkpoint.ok) {
            await cleanupStagingTracked(opener, stagingFile, traceStep);
            failureRecovery = { kind: 'unchanged' };
            return err(
              mappedFailure(
                IncidentCode.RESTORE_SWAP_FAILED,
                platformContext(checkpoint.error, 'checkpoint'),
              ),
            );
          }
          await traceStep('close_live');
          const closed = await opener.close(liveState.database);
          if (!closed.ok) {
            await cleanupStagingTracked(opener, stagingFile, traceStep);
            failureRecovery = { kind: 'unchanged' };
            return err(
              mappedFailure(
                IncidentCode.RESTORE_SWAP_FAILED,
                platformContext(closed.error, 'checkpoint', 'close_live'),
              ),
            );
          }
        }

        await traceStep('rename_old');
        const swap = await performSwap(opener, fileStore, stagingFile, deps.ids.newId());
        if (!swap.ok) {
          await cleanupStagingTracked(opener, stagingFile, traceStep);
          failureRecovery =
            liveState.kind === 'open' ? await reopenOldLive() : { kind: 'unchanged' };
          return err(mappedFailure(IncidentCode.RESTORE_SWAP_FAILED, swap.context));
        }
        const swapState = swap.state;
        await traceStep('rename_new');

        await traceStep('reopen_live');
        const verified = await reopenAndVerify(opener, backup, lastBackupAt);
        if (!verified.ok) {
          await traceStep('rollback_swap');
          const rollback = await rollbackFailedVerify(
            fileStore,
            paths,
            swapState,
            deps.ids.newId(),
          );
          await cleanupStagingTracked(opener, stagingFile, traceStep);
          if (!rollback.rolledBack) {
            failureRecovery = { kind: 'recovery' };
          } else if (liveState.kind === 'open') {
            await traceStep('rollback_verify');
            failureRecovery = await reopenOldLive();
          } else {
            failureRecovery = { kind: 'unchanged' };
          }
          return err(mappedFailure(IncidentCode.RESTORE_VERIFY_FAILED, verified.context));
        }
        await traceStep('verify_live');

        const cleanupOk = await cleanupCommittedFiles(opener, fileStore, swapState);
        if (!cleanupOk) {
          await traceStep('cleanup_temp', { outcome: 'info', context: { phase: 'cleanup' } });
        }

        const container = deps.buildRestoredContainer(verified.prepared, verified.opened);
        const reminderResult = await container.reminders.reconcileReminder({
          allowPermissionPrompt: false,
          source: 'restore',
          trigger: 'restore_complete',
        });
        return ok({
          outcome: 'restored',
          container,
          settings: verified.prepared.settings,
          reminder: reminderResult,
        });
      },
    );

    if (raw.ok) return raw.value;
    return {
      outcome: 'failed',
      failure: raw.error,
      recovery: failureRecovery,
    };
  };

  return {
    pickAndValidateBackup,
    prepareRestoreFromPickedFile,
    applyRestore,
  };
}
