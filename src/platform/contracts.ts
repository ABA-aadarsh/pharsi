/**
 * Pure platform adapter contracts (architecture spec §6, backup spec §4-5,
 * diagnostics spec §4, product spec FR-032/FR-033).
 *
 * This file MUST stay free of Expo and React Native imports. Services and core
 * depend on these interfaces; production adapters live in sibling files and
 * deterministic fakes live in `src/testing/platform-fakes.ts`.
 *
 * Adapters map native failures to a `PlatformFailure` that carries only an
 * existing incident code, the fixed technical summary for that code, an
 * allowlisted `SafeContext`, and a retryable hint. Adapters never log incidents
 * and never return raw native errors. User cancellation is a domain `Cancelled`
 * outcome, never an incident.
 */
import { getIncidentTechnicalSummary } from '@/copy/presenters';
import { SAFE_CONTEXT_CODE_PATTERN, sanitizeContext } from '@/domain/diagnostics';
import {
  type Cancelled,
  type IncidentCode,
  type PermissionStatus,
  type SafeContext,
  type SafePhase,
  type SafeReason,
} from '@/domain/errors';
import type { Result } from '@/domain/result';

// ---------------------------------------------------------------------------
// Shared result and failure shapes
// ---------------------------------------------------------------------------

export interface PlatformFailure {
  readonly kind: 'platform_failure';
  readonly code: IncidentCode;
  readonly summary: string;
  readonly context: SafeContext;
  readonly retryable: boolean;
}

export type PlatformResult<T> = Result<T, PlatformFailure>;
export type PlatformOutcome<T> = Result<T, PlatformFailure | Cancelled>;

export interface PlatformFailureInput {
  readonly code: IncidentCode;
  readonly context?: SafeContext;
  readonly retryable?: boolean;
}

/** Build a sanitized platform failure with the fixed summary for its code. */
export function createPlatformFailure(input: PlatformFailureInput): PlatformFailure {
  return {
    kind: 'platform_failure',
    code: input.code,
    summary: getIncidentTechnicalSummary(input.code),
    context: sanitizeContext(input.context ?? {}),
    retryable: input.retryable ?? false,
  };
}

export function isPlatformFailure(value: unknown): value is PlatformFailure {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    value.kind === 'platform_failure'
  );
}

/**
 * Re-code a lower-level platform failure to the incident code required by the
 * caller's operation while preserving safe context.
 */
export function recodePlatformFailure(
  failure: PlatformFailure,
  code: IncidentCode,
  extraContext: SafeContext = {},
  retryable?: boolean,
): PlatformFailure {
  return createPlatformFailure({
    code,
    context: { ...failure.context, ...sanitizeContext(extraContext) },
    retryable: retryable ?? failure.retryable,
  });
}

const SAFE_NUMBER_CODE_MAX = 1_000_000;

function safeCodeString(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > 60) return undefined;
  return SAFE_CONTEXT_CODE_PATTERN.test(value) ? value : undefined;
}

function classifyNativeErrorReason(message: string): SafeReason {
  const lower = message.toLowerCase();
  if (
    lower.includes('permission') ||
    lower.includes('read-only') ||
    lower.includes('readonly') ||
    lower.includes('eacces') ||
    lower.includes('access denied')
  ) {
    return 'permission';
  }
  if (lower.includes('no space') || lower.includes('disk') || lower.includes('full')) {
    return 'disk';
  }
  if (
    lower.includes('locked') ||
    lower.includes('busy') ||
    lower.includes('not found') ||
    lower.includes('no such file') ||
    lower.includes('unavailable') ||
    lower.includes('unable to open') ||
    lower.includes('exists')
  ) {
    return 'unavailable';
  }
  return 'os_error';
}

function readSafeErrorText(error: unknown): string {
  try {
    if (error instanceof Error) return error.message;
    if (typeof error === 'object' && error !== null && 'message' in error) {
      const message = error.message;
      return typeof message === 'string' ? message : '';
    }
    return '';
  } catch (_error) {
    return '';
  }
}

function readSafeNativeCodes(error: unknown): {
  readonly systemErrorCode?: string;
  readonly sqliteCode?: number;
} {
  try {
    if (typeof error !== 'object' || error === null || !('code' in error)) return {};
    const rawCode = error.code;
    if (
      typeof rawCode === 'number' &&
      Number.isSafeInteger(rawCode) &&
      Math.abs(rawCode) <= SAFE_NUMBER_CODE_MAX
    ) {
      return { sqliteCode: rawCode };
    }
    const code = safeCodeString(rawCode);
    return code === undefined ? {} : { systemErrorCode: code };
  } catch (_error) {
    return {};
  }
}

export interface NativeFailureMapping {
  readonly code: IncidentCode;
  readonly phase: SafePhase;
  readonly reason?: SafeReason;
  readonly retryable?: boolean;
  readonly context?: SafeContext;
}

/**
 * Convert any unknown native throwable into a safe PlatformFailure. Only a
 * fixed, allowlisted error code and a classified reason are carried; raw error
 * messages, paths, and error objects are never included.
 */
export function platformFailureFromUnknown(
  error: unknown,
  mapping: NativeFailureMapping,
): PlatformFailure {
  const codes = readSafeNativeCodes(error);
  const reason =
    mapping.reason ??
    classifyNativeErrorReason(`${readSafeErrorText(error)} ${codes.systemErrorCode ?? ''}`);
  return createPlatformFailure({
    code: mapping.code,
    context: {
      ...(mapping.context ?? {}),
      phase: mapping.phase,
      reason,
      ...(codes.systemErrorCode !== undefined ? { systemErrorCode: codes.systemErrorCode } : {}),
      ...(codes.sqliteCode !== undefined ? { sqliteCode: codes.sqliteCode } : {}),
    },
    retryable:
      mapping.retryable ??
      (reason === 'disk' || reason === 'unavailable' || reason === 'permission'),
  });
}

// ---------------------------------------------------------------------------
// Clock, IDs, app info
// ---------------------------------------------------------------------------

export interface Clock {
  now(): Date;
  timeZone(): string;
  /** Re-read the device time zone; called when the app returns to the foreground. */
  refreshTimeZone(): string;
}

export interface IdGenerator {
  /** Return a fresh lowercase UUID v4. */
  newId(): string;
}

export interface AppInfoSnapshot {
  readonly appName: string;
  readonly appVersion: string;
  readonly buildNumber: number;
  readonly packageName: string;
  readonly osVersion: string;
  readonly apiLevel: number;
  readonly manufacturer: string;
  readonly model: string;
  readonly expoSdk: string;
  readonly reactNative: string;
}

/** App and device metadata for About and diagnostics; never unique device IDs. */
export interface AppInfo {
  get(): AppInfoSnapshot;
}

// ---------------------------------------------------------------------------
// App-private paths and file store
// ---------------------------------------------------------------------------

export type FileStoreRoot = 'document' | 'cache';

export const FILE_STORE_ROOTS: readonly FileStoreRoot[] = ['document', 'cache'];

/** Root-relative app-private path. Segments are single path names, never `..`. */
export interface AppPath {
  readonly root: FileStoreRoot;
  readonly segments: readonly string[];
}

export function appPath(root: FileStoreRoot, ...segments: string[]): AppPath {
  return { root, segments };
}

export function documentPath(...segments: string[]): AppPath {
  return { root: 'document', segments };
}

export function cachePath(...segments: string[]): AppPath {
  return { root: 'cache', segments };
}

export function appendPath(path: AppPath, ...segments: string[]): AppPath {
  return { root: path.root, segments: [...path.segments, ...segments] };
}

export function parentPath(path: AppPath): AppPath | null {
  if (path.segments.length === 0) return null;
  return { root: path.root, segments: path.segments.slice(0, -1) };
}

export function isValidPathSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment !== '.' &&
    segment !== '..' &&
    !segment.includes('/') &&
    !segment.includes('\\') &&
    !/[\u0000-\u001F\u007F]/u.test(segment)
  );
}

export function isValidAppPath(path: AppPath): boolean {
  const roots: readonly string[] = FILE_STORE_ROOTS;
  if (!roots.includes(path.root)) return false;
  return path.segments.every(isValidPathSegment);
}

export const DATABASE_DIRECTORY_NAME = 'database';
export const DIAGNOSTICS_DIRECTORY_NAME = 'diagnostics';
export const EXPORTS_DIRECTORY_NAME = 'exports';
export const DATABASE_FILE_NAME = 'pharsi.db';
export const DATABASE_WAL_FILE_NAME = 'pharsi.db-wal';
export const DATABASE_SHM_FILE_NAME = 'pharsi.db-shm';
export const DATABASE_OLD_FILE_NAME = 'pharsi.db.old';
export const DATABASE_OLD_WAL_FILE_NAME = 'pharsi.db.old-wal';
export const DATABASE_OLD_SHM_FILE_NAME = 'pharsi.db.old-shm';
export const DATABASE_ROLLBACK_PREFIX = 'pharsi.db.rollback.';
export const STAGING_DATABASE_PREFIX = 'pharsi.restore.';
export const STAGING_DATABASE_SUFFIX = '.db';
export const FAILED_RESTORE_DATABASE_PREFIX = 'pharsi.failed-restore.';

export const APP_DIRECTORIES = {
  database: documentPath(DATABASE_DIRECTORY_NAME),
  diagnostics: documentPath(DIAGNOSTICS_DIRECTORY_NAME),
  exports: cachePath(EXPORTS_DIRECTORY_NAME),
} as const;

export interface DatabasePaths {
  readonly directory: AppPath;
  readonly live: AppPath;
  readonly liveWal: AppPath;
  readonly liveShm: AppPath;
  readonly old: AppPath;
  readonly oldWal: AppPath;
  readonly oldShm: AppPath;
  readonly rollbackPrefix: string;
  readonly stagingPrefix: string;
  readonly stagingSuffix: string;
}

export const DATABASE_PATHS: DatabasePaths = {
  directory: APP_DIRECTORIES.database,
  live: documentPath(DATABASE_DIRECTORY_NAME, DATABASE_FILE_NAME),
  liveWal: documentPath(DATABASE_DIRECTORY_NAME, DATABASE_WAL_FILE_NAME),
  liveShm: documentPath(DATABASE_DIRECTORY_NAME, DATABASE_SHM_FILE_NAME),
  old: documentPath(DATABASE_DIRECTORY_NAME, DATABASE_OLD_FILE_NAME),
  oldWal: documentPath(DATABASE_DIRECTORY_NAME, DATABASE_OLD_WAL_FILE_NAME),
  oldShm: documentPath(DATABASE_DIRECTORY_NAME, DATABASE_OLD_SHM_FILE_NAME),
  rollbackPrefix: DATABASE_ROLLBACK_PREFIX,
  stagingPrefix: STAGING_DATABASE_PREFIX,
  stagingSuffix: STAGING_DATABASE_SUFFIX,
};

export type DatabaseSidecarPart = 'main' | 'wal' | 'shm';

function sidecarSuffix(part: DatabaseSidecarPart): string {
  if (part === 'wal') return '-wal';
  if (part === 'shm') return '-shm';
  return '';
}

export function stagingDatabasePath(stagingId: string): AppPath {
  return documentPath(
    DATABASE_DIRECTORY_NAME,
    `${STAGING_DATABASE_PREFIX}${stagingId}${STAGING_DATABASE_SUFFIX}`,
  );
}

export function rollbackDatabasePath(stagingId: string, part: DatabaseSidecarPart): AppPath {
  return documentPath(
    DATABASE_DIRECTORY_NAME,
    `${DATABASE_ROLLBACK_PREFIX}${stagingId}${sidecarSuffix(part)}`,
  );
}

export function failedRestoreDatabasePath(stagingId: string, part: DatabaseSidecarPart): AppPath {
  return documentPath(
    DATABASE_DIRECTORY_NAME,
    `${FAILED_RESTORE_DATABASE_PREFIX}${stagingId}.db${sidecarSuffix(part)}`,
  );
}

export interface AppFileMetadata {
  readonly kind: 'file' | 'directory';
  readonly sizeBytes: number;
  readonly modificationTimeMs: number | null;
  readonly creationTimeMs: number | null;
}

export interface AppDirectoryEntry {
  readonly name: string;
  readonly kind: 'file' | 'directory';
  readonly sizeBytes: number;
}

/**
 * Async, Result-based access to app-private storage. Every method maps native
 * failures to a safe PlatformFailure; no raw paths or file contents appear in
 * error context. Missing files/directories are normal outcomes for reads,
 * size, delete, list, and stat. `move` replaces the destination when present.
 */
export interface AppFileStore {
  /** App-private `file://` URI for a validated path; never log this value. */
  uriFor(path: AppPath): string;
  ensureDirectory(path: AppPath): Promise<PlatformResult<void>>;
  /** Atomic replace: temp sibling write then move. Creates parent directories. */
  writeText(path: AppPath, content: string): Promise<PlatformResult<void>>;
  /** Atomic replace: temp sibling write then move. Creates parent directories. */
  writeBytes(path: AppPath, content: Uint8Array): Promise<PlatformResult<void>>;
  /** Returns null when the file or its directory does not exist. */
  readText(path: AppPath): Promise<PlatformResult<string | null>>;
  /** Returns null when the file or its directory does not exist. */
  readBytes(path: AppPath): Promise<PlatformResult<Uint8Array | null>>;
  /** Append UTF-8 text; creates the file and parent directories when absent. */
  appendText(path: AppPath, content: string): Promise<PlatformResult<void>>;
  exists(path: AppPath): Promise<PlatformResult<boolean>>;
  /** Byte size; returns 0 when the file does not exist. */
  size(path: AppPath): Promise<PlatformResult<number>>;
  /** Deletes a file or directory tree; missing paths succeed. */
  delete(path: AppPath): Promise<PlatformResult<void>>;
  /** Moves/renames a file or directory, replacing an existing destination. */
  move(from: AppPath, to: AppPath): Promise<PlatformResult<void>>;
  /** Entries in a directory; a missing directory returns an empty list. */
  listDirectory(path: AppPath): Promise<PlatformResult<readonly AppDirectoryEntry[]>>;
  /** Metadata for a path; returns null when the path does not exist. */
  stat(path: AppPath): Promise<PlatformResult<AppFileMetadata | null>>;
}

// ---------------------------------------------------------------------------
// File exporter and picker (architecture §6.1, backup spec §4.1)
// ---------------------------------------------------------------------------

/**
 * Optional pure check run against the read-back temp file before the system
 * Save As picker opens (for example JSON.parse or CSV header validation).
 * Returning false or throwing is a `temp_verify` failure.
 */
export type FileContentVerifier = (content: string) => boolean;

export interface SaveTextFileRequest {
  readonly fileName: string;
  readonly mimeType: string;
  readonly content: string;
  /** Cache directory for the temp file, normally `APP_DIRECTORIES.exports`. */
  readonly tempDirectory: AppPath;
  readonly verify?: FileContentVerifier;
  /** Incident code to attach to every non-cancelled failure. */
  readonly failureCode: IncidentCode;
}

export interface SaveTextFileSuccess {
  /** The app-generated file name supplied by the caller. */
  readonly fileName: string;
}

/**
 * `cleanupFailed` is reported separately so callers can emit a cleanup trace
 * without masking the primary result. Cancellation is `Cancelled`.
 */
export type SaveTextFileOutcome =
  | { readonly ok: true; readonly value: SaveTextFileSuccess; readonly cleanupFailed: boolean }
  | {
      readonly ok: false;
      readonly error: PlatformFailure | Cancelled;
      readonly cleanupFailed: boolean;
    };

export interface FileExporter {
  /**
   * Write temp file -> read back and verify -> open Save As via
   * `saveDocuments` -> succeed only for exactly one result with `error === null`
   * -> clean the temp file in every path.
   */
  saveTextFile(request: SaveTextFileRequest): Promise<SaveTextFileOutcome>;
}

export interface PickTextFileRequest {
  readonly maxBytes: number;
  /** Incident code for pick/copy/read failures; defaults to RESTORE_FILE_READ_FAILED. */
  readonly failureCode?: IncidentCode;
  /** Incident code for files above maxBytes; defaults to RESTORE_FILE_TOO_LARGE. */
  readonly tooLargeCode?: IncidentCode;
  /** Incident code for invalid UTF-8; defaults to RESTORE_PARSE_FAILED. */
  readonly parseFailureCode?: IncidentCode;
}

export interface PickedTextFile {
  /** Display name from the picker. Never logged by the adapter. */
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly content: string;
}

export type PickTextFileOutcome =
  | { readonly ok: true; readonly value: PickedTextFile; readonly cleanupFailed: boolean }
  | {
      readonly ok: false;
      readonly error: PlatformFailure | Cancelled;
      readonly cleanupFailed: boolean;
    };

export interface FilePicker {
  /**
   * Pick any file type, copy to cache, enforce maxBytes, decode strict UTF-8
   * with one optional stripped BOM, and clean the cache copy in every path.
   */
  pickTextFile(request: PickTextFileRequest): Promise<PickTextFileOutcome>;
}

// ---------------------------------------------------------------------------
// Notifications (architecture §6.3, product spec FR-032 to FR-036)
// ---------------------------------------------------------------------------

export const NOTIFICATION_CHANNEL_ID = 'daily-check-in';
export const NOTIFICATION_CHANNEL_NAME = 'Daily check-in';
export const NOTIFICATION_CHANNEL_DESCRIPTION = "A daily reminder to review today's records.";
export const NOTIFICATION_CHANNEL_LIGHT_COLOR = '#2B63F0';
export const REMINDER_DATA_KIND = 'daily_check_in';
export const REMINDER_CHECK_IN_URL = '/today?checkIn=1';

export type ReminderNotificationKind = typeof REMINDER_DATA_KIND;
export type ReminderCheckInUrl = typeof REMINDER_CHECK_IN_URL;

export interface ScheduledReminderRecord {
  readonly id: string;
  /** Present only when the scheduled trigger carries a daily hour. */
  readonly hour: number | null;
  /** Present only when the scheduled trigger carries a daily minute. */
  readonly minute: number | null;
  /** `daily_check_in` when data.kind matches; otherwise null. */
  readonly kind: ReminderNotificationKind | null;
}

export interface DailyReminderInput {
  readonly hour: number;
  readonly minute: number;
}

export interface ReminderNotificationData {
  readonly kind: ReminderNotificationKind;
  readonly url: ReminderCheckInUrl;
}

/** Validated notification response. Invalid payloads map to `ignored`. */
export type ReminderResponseEvent =
  { readonly kind: 'tap'; readonly data: ReminderNotificationData } | { readonly kind: 'ignored' };

export interface PlatformSubscription {
  remove(): void;
}

export interface NotificationScheduler {
  /** Register the foreground handler (banner/list/sound on, badge off). */
  setNotificationHandler(): PlatformResult<void>;
  ensureChannel(): Promise<PlatformResult<void>>;
  getPermissionStatus(): Promise<PlatformResult<PermissionStatus>>;
  /** Ensures the channel, then requests permission (Android system dialog). */
  requestPermission(): Promise<PlatformResult<PermissionStatus>>;
  /** Returns every scheduled request mapped to a safe reminder record. */
  listScheduledReminders(): Promise<PlatformResult<readonly ScheduledReminderRecord[]>>;
  /** Ensures the channel and schedules one DAILY best-effort check-in. */
  scheduleDailyReminder(
    input: DailyReminderInput,
  ): Promise<PlatformResult<{ readonly id: string }>>;
  cancelReminder(id: string): Promise<PlatformResult<void>>;
  cancelReminders(ids: readonly string[]): Promise<PlatformResult<void>>;
  openSettings(): Promise<PlatformResult<void>>;
  /** Cold-start response: null when none, `ignored` for an invalid payload. */
  getLastResponse(): Promise<PlatformResult<ReminderResponseEvent | null>>;
  clearLastResponse(): Promise<PlatformResult<void>>;
  /** Warm response listener; invalid payloads are delivered as `ignored`. */
  subscribeToResponses(
    listener: (event: ReminderResponseEvent) => void,
  ): PlatformResult<PlatformSubscription>;
}

// ---------------------------------------------------------------------------
// Log sink (diagnostics spec §4, architecture §7)
// ---------------------------------------------------------------------------

export type LogFileIndex = 0 | 1 | 2;

export const LOG_FILE_NAMES_BY_INDEX: Readonly<Record<LogFileIndex, string>> = {
  0: 'diagnostics.0.jsonl',
  1: 'diagnostics.1.jsonl',
  2: 'diagnostics.2.jsonl',
};

export interface LogFilePresence {
  readonly index: LogFileIndex;
  readonly name: string;
  readonly sizeBytes: number;
}

export interface LogFileContent {
  readonly index: LogFileIndex;
  readonly name: string;
  readonly content: string;
}

/**
 * Result-based storage primitives for the rotating diagnostic log. Rotation
 * policy (delete .2, rename .1 -> .2, .0 -> .1, start new .0) stays in
 * `src/core/logger.ts`; this sink only provides file primitives and ordered
 * reads. Core `LogStorage` bridging lives in `src/platform/logger-sink.ts`.
 */
export interface LogSink {
  exists(file: LogFileIndex): Promise<PlatformResult<boolean>>;
  /** Byte size; missing file returns 0. */
  size(file: LogFileIndex): Promise<PlatformResult<number>>;
  append(file: LogFileIndex, text: string): Promise<PlatformResult<void>>;
  /** Returns null when the file is missing. */
  read(file: LogFileIndex): Promise<PlatformResult<string | null>>;
  rename(from: LogFileIndex, to: LogFileIndex): Promise<PlatformResult<void>>;
  delete(file: LogFileIndex): Promise<PlatformResult<void>>;
  /** Present log files ordered by index 0, 1, 2 (current first). */
  listFiles(): Promise<PlatformResult<readonly LogFilePresence[]>>;
  /** Present log files ordered oldest to newest (2, 1, 0). */
  readAll(): Promise<PlatformResult<readonly LogFileContent[]>>;
}

// ---------------------------------------------------------------------------
// Async SQLite connection and opener (architecture §6.2)
// ---------------------------------------------------------------------------

export type SqliteValue = string | number | null | Uint8Array;

/** Structurally identical to `src/db/database.ts` `SqliteConnection`. */
export interface SqliteConnection {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqliteValue[]): Promise<void>;
  query(
    sql: string,
    params?: readonly SqliteValue[],
  ): Promise<readonly Record<string, SqliteValue>[]>;
  close(): Promise<void>;
}

export type SqliteJournalMode = 'wal' | 'delete';

export const LIVE_BUSY_TIMEOUT_MS = 5000;
export const STAGING_BUSY_TIMEOUT_MS = 5000;

export interface OpenedSqliteDatabase {
  readonly connection: SqliteConnection;
  readonly file: AppPath;
  readonly journalMode: SqliteJournalMode;
  readonly staging: boolean;
}

export interface SqliteOpener {
  readonly paths: DatabasePaths;
  openLive(): Promise<PlatformResult<OpenedSqliteDatabase>>;
  /** Open a fresh `pharsi.restore.<uuid>.db` file with DELETE journal mode. */
  openStaging(): Promise<PlatformResult<OpenedSqliteDatabase>>;
  checkpoint(connection: SqliteConnection): Promise<PlatformResult<void>>;
  close(database: OpenedSqliteDatabase): Promise<PlatformResult<void>>;
  /** Delete a database file and its -wal/-shm/-journal sidecars. */
  removeDatabaseFile(file: AppPath): Promise<PlatformResult<void>>;
  /** Rename/move a database file via the app file store, replacing target. */
  moveDatabaseFile(from: AppPath, to: AppPath): Promise<PlatformResult<void>>;
}
