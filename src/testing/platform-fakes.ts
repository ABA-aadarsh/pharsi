/**
 * Deterministic platform fakes for unit, data, and service tests (testing spec
 * §2). This module is excluded from production coverage and must never be
 * imported by production code.
 */
import {
  DATABASE_PATHS,
  LOG_FILE_NAMES_BY_INDEX,
  createPlatformFailure,
  isValidAppPath,
  stagingDatabasePath,
  type AppDirectoryEntry,
  type AppFileMetadata,
  type AppFileStore,
  type AppInfo,
  type AppInfoSnapshot,
  type AppPath,
  type Clock,
  type DailyReminderInput,
  type DatabasePaths,
  type FileExporter,
  type FilePicker,
  type IdGenerator,
  type LogFileContent,
  type LogFileIndex,
  type LogFilePresence,
  type LogSink,
  type NotificationScheduler,
  type PickTextFileOutcome,
  type PickTextFileRequest,
  type PlatformFailure,
  type PlatformResult,
  type PlatformSubscription,
  type ReminderResponseEvent,
  type SaveTextFileOutcome,
  type SaveTextFileRequest,
  type ScheduledReminderRecord,
  type SqliteConnection,
  type SqliteOpener,
  type SqliteValue,
  type OpenedSqliteDatabase,
} from '@/platform/contracts';
import {
  IncidentCode,
  type PermissionStatus,
  type SafePhase,
  type SafeReason,
} from '@/domain/errors';
import { err, ok } from '@/domain/result';
import type {
  CaptureNativeConfig,
  CaptureNativeStatus,
  CaptureServiceHealth,
  InstalledAppInfo,
  MessageCapturePort,
  PendingCaptureCandidate,
} from '@/platform/message-capture';

function testUuid(value: number): string {
  const hex = (value % 0xffffffffffff).toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${hex}`;
}

// ---------------------------------------------------------------------------
// Clock, IDs, AppInfo
// ---------------------------------------------------------------------------

export interface FakeClock extends Clock {
  setNow(iso: string): void;
  advance(ms: number): void;
  setTimeZone(zone: string): void;
  refreshCount(): number;
}

export function createFakeClock(
  initialIso = '2026-12-17T15:30:00.000Z',
  initialZone = 'Asia/Kathmandu',
): FakeClock {
  let millis = new Date(initialIso).getTime();
  let zone = initialZone;
  let refreshes = 0;
  return {
    now: (): Date => new Date(millis),
    timeZone: (): string => zone,
    refreshTimeZone: (): string => {
      refreshes += 1;
      return zone;
    },
    setNow: (iso: string): void => {
      millis = new Date(iso).getTime();
    },
    advance: (ms: number): void => {
      millis += ms;
    },
    setTimeZone: (nextZone: string): void => {
      zone = nextZone;
    },
    refreshCount: (): number => refreshes,
  };
}

export function createFakeIdGenerator(start = 1): IdGenerator {
  let nextValue = start;
  return {
    newId: (): string => {
      const value = nextValue;
      nextValue += 1;
      return testUuid(value);
    },
  };
}

export interface FakeAppInfo extends AppInfo {
  set(overrides: Partial<AppInfoSnapshot>): void;
}

const DEFAULT_APP_INFO: AppInfoSnapshot = {
  appName: 'Pharsi',
  appVersion: '1.0.0',
  buildNumber: 1,
  packageName: 'com.pharsi.app',
  osVersion: '15',
  apiLevel: 35,
  manufacturer: 'Google',
  model: 'Pixel 6',
  expoSdk: '58.0.0',
  reactNative: '0.88.2',
};

export function createFakeAppInfo(overrides: Partial<AppInfoSnapshot> = {}): FakeAppInfo {
  let snapshot: AppInfoSnapshot = { ...DEFAULT_APP_INFO, ...overrides };
  return {
    get: (): AppInfoSnapshot => ({ ...snapshot }),
    set: (next: Partial<AppInfoSnapshot>): void => {
      snapshot = { ...snapshot, ...next };
    },
  };
}

// ---------------------------------------------------------------------------
// In-memory AppFileStore
// ---------------------------------------------------------------------------

export type FileStoreOperation =
  | 'ensureDirectory'
  | 'writeText'
  | 'writeBytes'
  | 'readText'
  | 'readBytes'
  | 'appendText'
  | 'exists'
  | 'size'
  | 'delete'
  | 'move'
  | 'listDirectory'
  | 'stat';

export interface FileStoreFailureOptions {
  readonly phase?: SafePhase;
  readonly reason?: SafeReason;
  readonly systemErrorCode?: string;
  readonly retryable?: boolean;
}

function defaultPhase(operation: FileStoreOperation): SafePhase {
  if (operation === 'writeText' || operation === 'writeBytes' || operation === 'appendText') {
    return 'write';
  }
  if (operation === 'delete') return 'cleanup';
  if (operation === 'move') return 'swap';
  if (operation === 'ensureDirectory') return 'write';
  return 'read';
}

function makeFileStoreFailure(
  operation: FileStoreOperation,
  options: FileStoreFailureOptions = {},
): PlatformFailure {
  return createPlatformFailure({
    code: IncidentCode.UNEXPECTED_ERROR,
    context: {
      phase: options.phase ?? defaultPhase(operation),
      reason: options.reason ?? 'os_error',
      ...(options.systemErrorCode !== undefined
        ? { systemErrorCode: options.systemErrorCode }
        : {}),
    },
    retryable: options.retryable ?? false,
  });
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function encodeUtf8(text: string): Uint8Array {
  return encoder.encode(text);
}

function decodeUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

function pathKey(path: AppPath): string {
  return `${path.root}/${path.segments.join('/')}`;
}

function pathLabel(path: AppPath): string {
  return `${path.root}/${path.segments.join('/')}`;
}

function parentKeys(path: AppPath): string[] {
  const keys: string[] = [];
  let current: string = path.root;
  keys.push(current);
  for (let index = 0; index < path.segments.length - 1; index += 1) {
    const segment = path.segments[index];
    if (segment === undefined) continue;
    current = `${current}/${segment}`;
    keys.push(current);
  }
  return keys;
}

export class MemoryAppFileStore implements AppFileStore {
  private readonly files = new Map<string, Uint8Array>();
  private readonly directories = new Set<string>(['document', 'cache']);
  private readonly failures = new Map<
    FileStoreOperation,
    { readonly failure: PlatformFailure; readonly once: boolean }
  >();
  readonly operations: string[] = [];

  failNext(operation: FileStoreOperation, options: FileStoreFailureOptions = {}): void {
    this.failures.set(operation, {
      failure: makeFileStoreFailure(operation, options),
      once: true,
    });
  }

  failAlways(operation: FileStoreOperation, options: FileStoreFailureOptions = {}): void {
    this.failures.set(operation, {
      failure: makeFileStoreFailure(operation, options),
      once: false,
    });
  }

  clearFailures(): void {
    this.failures.clear();
  }

  private takeFailure(operation: FileStoreOperation): PlatformFailure | null {
    const entry = this.failures.get(operation);
    if (entry === undefined) return null;
    if (entry.once) this.failures.delete(operation);
    return entry.failure;
  }

  private invalidPath(operation: FileStoreOperation, path: AppPath): PlatformFailure | null {
    if (!isValidAppPath(path)) {
      return makeFileStoreFailure(operation, { reason: 'unknown', phase: defaultPhase(operation) });
    }
    return null;
  }

  private ensureDirectoryKeys(path: AppPath): void {
    this.directories.add(pathKey(path));
    if (path.segments.length === 0) return;
    for (const key of parentKeys(path)) this.directories.add(key);
  }

  private record(operation: string): void {
    this.operations.push(operation);
  }

  uriFor(path: AppPath): string {
    const suffix = path.segments.join('/');
    return `file:///fake/${path.root}${suffix.length === 0 ? '' : `/${suffix}`}`;
  }

  ensureDirectory(path: AppPath): Promise<PlatformResult<void>> {
    this.record(`ensureDirectory:${pathLabel(path)}`);
    const failure =
      this.takeFailure('ensureDirectory') ?? this.invalidPath('ensureDirectory', path);
    if (failure !== null) return Promise.resolve(err(failure));
    this.ensureDirectoryKeys(path);
    return Promise.resolve(ok(undefined));
  }

  writeText(path: AppPath, content: string): Promise<PlatformResult<void>> {
    return this.writeBytesOperation(path, encodeUtf8(content), 'writeText');
  }

  writeBytes(path: AppPath, content: Uint8Array): Promise<PlatformResult<void>> {
    return this.writeBytesOperation(path, content, 'writeBytes');
  }

  private writeBytesOperation(
    path: AppPath,
    content: Uint8Array,
    operation: 'writeText' | 'writeBytes',
  ): Promise<PlatformResult<void>> {
    this.record(`${operation}:${pathLabel(path)}`);
    const failure =
      this.takeFailure(operation) ??
      (path.segments.length === 0
        ? makeFileStoreFailure(operation, { reason: 'unknown' })
        : this.invalidPath(operation, path));
    if (failure !== null) return Promise.resolve(err(failure));
    this.ensureDirectoryKeys({
      root: path.root,
      segments: path.segments.slice(0, -1),
    });
    this.files.set(pathKey(path), new Uint8Array(content));
    return Promise.resolve(ok(undefined));
  }

  readText(path: AppPath): Promise<PlatformResult<string | null>> {
    this.record(`readText:${pathLabel(path)}`);
    const failure = this.takeFailure('readText') ?? this.invalidPath('readText', path);
    if (failure !== null) return Promise.resolve(err(failure));
    const bytes = this.files.get(pathKey(path));
    if (bytes === undefined) return Promise.resolve(ok(null));
    return Promise.resolve(ok(decodeUtf8(bytes)));
  }

  readBytes(path: AppPath): Promise<PlatformResult<Uint8Array | null>> {
    this.record(`readBytes:${pathLabel(path)}`);
    const failure = this.takeFailure('readBytes') ?? this.invalidPath('readBytes', path);
    if (failure !== null) return Promise.resolve(err(failure));
    const bytes = this.files.get(pathKey(path));
    if (bytes === undefined) return Promise.resolve(ok(null));
    return Promise.resolve(ok(new Uint8Array(bytes)));
  }

  appendText(path: AppPath, content: string): Promise<PlatformResult<void>> {
    this.record(`appendText:${pathLabel(path)}`);
    const failure =
      this.takeFailure('appendText') ??
      (path.segments.length === 0
        ? makeFileStoreFailure('appendText', { reason: 'unknown' })
        : this.invalidPath('appendText', path));
    if (failure !== null) return Promise.resolve(err(failure));
    this.ensureDirectoryKeys({
      root: path.root,
      segments: path.segments.slice(0, -1),
    });
    const existing = this.files.get(pathKey(path)) ?? new Uint8Array();
    const addition = encodeUtf8(content);
    const next = new Uint8Array(existing.length + addition.length);
    next.set(existing, 0);
    next.set(addition, existing.length);
    this.files.set(pathKey(path), next);
    return Promise.resolve(ok(undefined));
  }

  exists(path: AppPath): Promise<PlatformResult<boolean>> {
    this.record(`exists:${pathLabel(path)}`);
    const failure = this.takeFailure('exists') ?? this.invalidPath('exists', path);
    if (failure !== null) return Promise.resolve(err(failure));
    const key = pathKey(path);
    return Promise.resolve(ok(this.files.has(key) || this.directories.has(key)));
  }

  size(path: AppPath): Promise<PlatformResult<number>> {
    this.record(`size:${pathLabel(path)}`);
    const failure = this.takeFailure('size') ?? this.invalidPath('size', path);
    if (failure !== null) return Promise.resolve(err(failure));
    const bytes = this.files.get(pathKey(path));
    return Promise.resolve(ok(bytes === undefined ? 0 : bytes.length));
  }

  delete(path: AppPath): Promise<PlatformResult<void>> {
    this.record(`delete:${pathLabel(path)}`);
    const failure = this.takeFailure('delete') ?? this.invalidPath('delete', path);
    if (failure !== null) return Promise.resolve(err(failure));
    if (path.segments.length === 0) {
      return Promise.resolve(err(makeFileStoreFailure('delete', { reason: 'unknown' })));
    }
    const key = pathKey(path);
    this.files.delete(key);
    if (this.directories.has(key)) {
      const prefix = `${key}/`;
      for (const fileKey of [...this.files.keys()]) {
        if (fileKey.startsWith(prefix)) this.files.delete(fileKey);
      }
      for (const dirKey of [...this.directories]) {
        if (dirKey === key || dirKey.startsWith(prefix)) this.directories.delete(dirKey);
      }
    }
    return Promise.resolve(ok(undefined));
  }

  move(from: AppPath, to: AppPath): Promise<PlatformResult<void>> {
    this.record(`move:${pathLabel(from)}->${pathLabel(to)}`);
    const failure =
      this.takeFailure('move') ?? this.invalidPath('move', from) ?? this.invalidPath('move', to);
    if (failure !== null) return Promise.resolve(err(failure));
    const fromKey = pathKey(from);
    const toKey = pathKey(to);
    const fileBytes = this.files.get(fromKey);
    if (fileBytes !== undefined) {
      this.files.delete(fromKey);
      this.files.set(toKey, fileBytes);
      this.directories.delete(toKey);
      this.ensureDirectoryKeys({
        root: to.root,
        segments: to.segments.slice(0, -1),
      });
      return Promise.resolve(ok(undefined));
    }
    if (this.directories.has(fromKey)) {
      const prefix = `${fromKey}/`;
      this.directories.delete(fromKey);
      this.directories.add(toKey);
      for (const fileKey of [...this.files.keys()]) {
        if (fileKey.startsWith(prefix)) {
          const moved = this.files.get(fileKey);
          this.files.delete(fileKey);
          if (moved !== undefined) {
            this.files.set(`${toKey}/${fileKey.slice(prefix.length)}`, moved);
          }
        }
      }
      for (const dirKey of [...this.directories]) {
        if (dirKey.startsWith(prefix)) {
          this.directories.delete(dirKey);
          this.directories.add(`${toKey}/${dirKey.slice(prefix.length)}`);
        }
      }
      return Promise.resolve(ok(undefined));
    }
    return Promise.resolve(
      err(makeFileStoreFailure('move', { phase: 'swap', reason: 'unavailable' })),
    );
  }

  listDirectory(path: AppPath): Promise<PlatformResult<readonly AppDirectoryEntry[]>> {
    this.record(`listDirectory:${pathLabel(path)}`);
    const failure = this.takeFailure('listDirectory') ?? this.invalidPath('listDirectory', path);
    if (failure !== null) return Promise.resolve(err(failure));
    const base = pathKey(path);
    const prefix = `${base}/`;
    const entries: AppDirectoryEntry[] = [];
    for (const fileKey of this.files.keys()) {
      if (!fileKey.startsWith(prefix)) continue;
      const remainder = fileKey.slice(prefix.length);
      if (remainder.length === 0 || remainder.includes('/')) continue;
      entries.push({
        name: remainder,
        kind: 'file',
        sizeBytes: this.files.get(fileKey)?.length ?? 0,
      });
    }
    for (const dirKey of this.directories) {
      if (!dirKey.startsWith(prefix)) continue;
      const remainder = dirKey.slice(prefix.length);
      if (remainder.length === 0 || remainder.includes('/')) continue;
      entries.push({ name: remainder, kind: 'directory', sizeBytes: 0 });
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    return Promise.resolve(ok(entries));
  }

  stat(path: AppPath): Promise<PlatformResult<AppFileMetadata | null>> {
    this.record(`stat:${pathLabel(path)}`);
    const failure = this.takeFailure('stat') ?? this.invalidPath('stat', path);
    if (failure !== null) return Promise.resolve(err(failure));
    const key = pathKey(path);
    const bytes = this.files.get(key);
    if (bytes !== undefined) {
      return Promise.resolve(
        ok({
          kind: 'file',
          sizeBytes: bytes.length,
          modificationTimeMs: null,
          creationTimeMs: null,
        }),
      );
    }
    if (this.directories.has(key) || path.segments.length === 0) {
      return Promise.resolve(
        ok({
          kind: 'directory',
          sizeBytes: 0,
          modificationTimeMs: null,
          creationTimeMs: null,
        }),
      );
    }
    return Promise.resolve(ok(null));
  }
}

export function createMemoryFileStore(): MemoryAppFileStore {
  return new MemoryAppFileStore();
}

// ---------------------------------------------------------------------------
// FileExporter and FilePicker fakes
// ---------------------------------------------------------------------------

export interface FakeFileExporter extends FileExporter {
  readonly requests: SaveTextFileRequest[];
  setNextOutcome(outcome: SaveTextFileOutcome): void;
}

export function createFakeFileExporter(): FakeFileExporter {
  const requests: SaveTextFileRequest[] = [];
  let next: SaveTextFileOutcome | null = null;
  return {
    requests,
    setNextOutcome(outcome: SaveTextFileOutcome): void {
      next = outcome;
    },
    saveTextFile(request: SaveTextFileRequest): Promise<SaveTextFileOutcome> {
      requests.push(request);
      if (next !== null) {
        const outcome = next;
        next = null;
        return Promise.resolve(outcome);
      }
      return Promise.resolve({
        ok: true,
        value: { fileName: request.fileName },
        cleanupFailed: false,
      });
    },
  };
}

export interface FakeFilePicker extends FilePicker {
  readonly requests: PickTextFileRequest[];
  setNextOutcome(outcome: PickTextFileOutcome): void;
}

export function createFakeFilePicker(): FakeFilePicker {
  const requests: PickTextFileRequest[] = [];
  let next: PickTextFileOutcome | null = null;
  return {
    requests,
    setNextOutcome(outcome: PickTextFileOutcome): void {
      next = outcome;
    },
    pickTextFile(request: PickTextFileRequest): Promise<PickTextFileOutcome> {
      requests.push(request);
      if (next !== null) {
        const outcome = next;
        next = null;
        return Promise.resolve(outcome);
      }
      return Promise.resolve({
        ok: true,
        value: { fileName: 'pharsi-backup.json', sizeBytes: 2, content: '{}' },
        cleanupFailed: false,
      });
    },
  };
}

// ---------------------------------------------------------------------------
// NotificationScheduler fake
// ---------------------------------------------------------------------------

export type NotificationSchedulerOperation =
  | 'setNotificationHandler'
  | 'ensureChannel'
  | 'getPermissionStatus'
  | 'requestPermission'
  | 'listScheduledReminders'
  | 'scheduleDailyReminder'
  | 'cancelReminder'
  | 'cancelReminders'
  | 'openSettings'
  | 'getLastResponse'
  | 'clearLastResponse'
  | 'subscribeToResponses';

export interface FakeNotificationScheduler extends NotificationScheduler {
  readonly calls: string[];
  scheduled: ScheduledReminderRecord[];
  permission: PermissionStatus;
  channelEnsured: boolean;
  handlerConfigured: boolean;
  settingsOpenCount: number;
  lastResponse: ReminderResponseEvent | null;
  failNext(operation: NotificationSchedulerOperation, failure?: PlatformFailure): void;
  failAlways(operation: NotificationSchedulerOperation, failure?: PlatformFailure): void;
  emitResponse(event: ReminderResponseEvent): void;
}

function notificationFailureCode(operation: NotificationSchedulerOperation): IncidentCode {
  switch (operation) {
    case 'getPermissionStatus':
    case 'listScheduledReminders':
      return IncidentCode.REMINDER_STATE_CHECK_FAILED;
    case 'requestPermission':
      return IncidentCode.REMINDER_PERMISSION_REQUEST_FAILED;
    case 'ensureChannel':
    case 'scheduleDailyReminder':
      return IncidentCode.REMINDER_SCHEDULE_FAILED;
    case 'cancelReminder':
    case 'cancelReminders':
      return IncidentCode.REMINDER_CANCEL_FAILED;
    case 'openSettings':
      return IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED;
    case 'getLastResponse':
    case 'clearLastResponse':
    case 'subscribeToResponses':
      return IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED;
    case 'setNotificationHandler':
      return IncidentCode.UNEXPECTED_ERROR;
  }
}

function notificationFailurePhase(operation: NotificationSchedulerOperation): SafePhase {
  switch (operation) {
    case 'requestPermission':
      return 'permission_request';
    case 'getPermissionStatus':
      return 'permission_check';
    case 'listScheduledReminders':
      return 'list';
    case 'ensureChannel':
      return 'channel';
    case 'scheduleDailyReminder':
      return 'schedule';
    case 'cancelReminder':
    case 'cancelReminders':
      return 'cancel';
    case 'openSettings':
      return 'navigate';
    case 'clearLastResponse':
      return 'cleanup';
    case 'getLastResponse':
    case 'subscribeToResponses':
      return 'list';
    case 'setNotificationHandler':
      return 'init';
  }
}

function makeNotificationFailure(operation: NotificationSchedulerOperation): PlatformFailure {
  return createPlatformFailure({
    code: notificationFailureCode(operation),
    context: { phase: notificationFailurePhase(operation), reason: 'unknown' },
  });
}

export function createFakeNotificationScheduler(
  options: { readonly permission?: PermissionStatus } = {},
): FakeNotificationScheduler {
  const calls: string[] = [];
  const failures = new Map<
    NotificationSchedulerOperation,
    { readonly failure: PlatformFailure; readonly once: boolean }
  >();
  const listeners = new Set<(event: ReminderResponseEvent) => void>();
  let nextId = 1;

  const takeFailure = (operation: NotificationSchedulerOperation): PlatformFailure | null => {
    const entry = failures.get(operation);
    if (entry === undefined) return null;
    if (entry.once) failures.delete(operation);
    return entry.failure;
  };

  const scheduler: FakeNotificationScheduler = {
    calls,
    scheduled: [],
    permission: options.permission ?? 'granted',
    channelEnsured: false,
    handlerConfigured: false,
    settingsOpenCount: 0,
    lastResponse: null,

    failNext(operation: NotificationSchedulerOperation, failure?: PlatformFailure): void {
      failures.set(operation, {
        failure: failure ?? makeNotificationFailure(operation),
        once: true,
      });
    },

    failAlways(operation: NotificationSchedulerOperation, failure?: PlatformFailure): void {
      failures.set(operation, {
        failure: failure ?? makeNotificationFailure(operation),
        once: false,
      });
    },

    emitResponse(event: ReminderResponseEvent): void {
      for (const listener of [...listeners]) listener(event);
    },

    setNotificationHandler(): PlatformResult<void> {
      calls.push('setNotificationHandler');
      const failure = takeFailure('setNotificationHandler');
      if (failure !== null) return err(failure);
      scheduler.handlerConfigured = true;
      return ok(undefined);
    },

    ensureChannel(): Promise<PlatformResult<void>> {
      calls.push('ensureChannel');
      const failure = takeFailure('ensureChannel');
      if (failure !== null) return Promise.resolve(err(failure));
      scheduler.channelEnsured = true;
      return Promise.resolve(ok(undefined));
    },

    getPermissionStatus(): Promise<PlatformResult<PermissionStatus>> {
      calls.push('getPermissionStatus');
      const failure = takeFailure('getPermissionStatus');
      if (failure !== null) return Promise.resolve(err(failure));
      return Promise.resolve(ok(scheduler.permission));
    },

    async requestPermission(): Promise<PlatformResult<PermissionStatus>> {
      calls.push('requestPermission');
      const failure = takeFailure('requestPermission');
      if (failure !== null) return err(failure);
      const channelResult = await scheduler.ensureChannel();
      if (!channelResult.ok) return channelResult;
      return ok(scheduler.permission);
    },

    listScheduledReminders(): Promise<PlatformResult<readonly ScheduledReminderRecord[]>> {
      calls.push('listScheduledReminders');
      const failure = takeFailure('listScheduledReminders');
      if (failure !== null) return Promise.resolve(err(failure));
      return Promise.resolve(ok(scheduler.scheduled.map((record) => ({ ...record }))));
    },

    async scheduleDailyReminder(
      input: DailyReminderInput,
    ): Promise<PlatformResult<{ readonly id: string }>> {
      calls.push('scheduleDailyReminder');
      const failure = takeFailure('scheduleDailyReminder');
      if (failure !== null) return err(failure);
      const channelResult = await scheduler.ensureChannel();
      if (!channelResult.ok) return channelResult;
      const id = `fake-notification-${String(nextId)}`;
      nextId += 1;
      scheduler.scheduled = [
        ...scheduler.scheduled,
        { id, hour: input.hour, minute: input.minute, kind: 'daily_check_in' },
      ];
      return ok({ id });
    },

    cancelReminder(id: string): Promise<PlatformResult<void>> {
      calls.push(`cancelReminder:${id}`);
      const failure = takeFailure('cancelReminder');
      if (failure !== null) return Promise.resolve(err(failure));
      scheduler.scheduled = scheduler.scheduled.filter((record) => record.id !== id);
      return Promise.resolve(ok(undefined));
    },

    async cancelReminders(ids: readonly string[]): Promise<PlatformResult<void>> {
      calls.push('cancelReminders');
      const failure = takeFailure('cancelReminders');
      if (failure !== null) return err(failure);
      for (const id of ids) {
        const result = await scheduler.cancelReminder(id);
        if (!result.ok) return result;
      }
      return ok(undefined);
    },

    openSettings(): Promise<PlatformResult<void>> {
      calls.push('openSettings');
      const failure = takeFailure('openSettings');
      if (failure !== null) return Promise.resolve(err(failure));
      scheduler.settingsOpenCount += 1;
      return Promise.resolve(ok(undefined));
    },

    getLastResponse(): Promise<PlatformResult<ReminderResponseEvent | null>> {
      calls.push('getLastResponse');
      const failure = takeFailure('getLastResponse');
      if (failure !== null) return Promise.resolve(err(failure));
      return Promise.resolve(ok(scheduler.lastResponse));
    },

    clearLastResponse(): Promise<PlatformResult<void>> {
      calls.push('clearLastResponse');
      const failure = takeFailure('clearLastResponse');
      if (failure !== null) return Promise.resolve(err(failure));
      scheduler.lastResponse = null;
      return Promise.resolve(ok(undefined));
    },

    subscribeToResponses(
      listener: (event: ReminderResponseEvent) => void,
    ): PlatformResult<PlatformSubscription> {
      calls.push('subscribeToResponses');
      const failure = takeFailure('subscribeToResponses');
      if (failure !== null) return err(failure);
      listeners.add(listener);
      const subscription: PlatformSubscription = {
        remove: (): void => {
          listeners.delete(listener);
        },
      };
      return ok(subscription);
    },
  };

  return scheduler;
}

// ---------------------------------------------------------------------------
// Message capture port fake
// ---------------------------------------------------------------------------

export type FakeMessageCaptureOperation =
  | 'getStatus'
  | 'openNotificationAccessSettings'
  | 'openAppNotificationSettings'
  | 'listInstalledApps'
  | 'getAppIcon'
  | 'syncConfig'
  | 'takeCapture'
  | 'consumeServiceFailures';

export interface FakeMessageCaptureStatusState {
  notificationAccessGranted: boolean;
  notificationsEnabled: boolean;
}

export interface FakeMessageCaptureHealthState {
  failures: number;
  lastStep: CaptureServiceHealth['lastStep'];
  lastReason: CaptureServiceHealth['lastReason'];
}

export interface FakeMessageCapturePortState {
  status: FakeMessageCaptureStatusState;
  apps: InstalledAppInfo[];
  icons: Map<string, string | null>;
  config: { sourcePackages: string[] };
  pending: Map<string, PendingCaptureCandidate>;
  health: FakeMessageCaptureHealthState;
}

/** Replacements for individual port operations; call log and failures still run. */
export type FakeMessageCaptureOverrides = Partial<MessageCapturePort>;

export interface FakeMessageCapturePortOptions {
  /** Initial native status; both flags default to true. */
  readonly status?: Partial<CaptureNativeStatus>;
  readonly apps?: readonly InstalledAppInfo[];
  readonly icons?: Readonly<Record<string, string | null>>;
  readonly config?: Partial<CaptureNativeConfig>;
  readonly pending?: readonly PendingCaptureCandidate[];
  readonly health?: Partial<CaptureServiceHealth>;
  /** Replace an operation's in-memory behaviour; the call is still recorded. */
  readonly overrides?: FakeMessageCaptureOverrides;
}

export interface FakeMessageCapturePort extends MessageCapturePort {
  /** Ordered call log, including operation arguments for keyed calls. */
  readonly calls: string[];
  /** Configs passed to syncConfig in call order. */
  readonly syncConfigCalls: CaptureNativeConfig[];
  readonly openedAppSettingsPackages: string[];
  readonly iconRequests: string[];
  readonly takeCaptureIds: string[];
  openedAccessSettingsCount: number;
  readonly state: FakeMessageCapturePortState;
  setStatus(next: Partial<CaptureNativeStatus>): void;
  setApps(apps: readonly InstalledAppInfo[]): void;
  setIcon(packageName: string, base64Png: string | null): void;
  setConfig(config: Partial<CaptureNativeConfig>): void;
  setPending(candidates: readonly PendingCaptureCandidate[]): void;
  setHealth(next: Partial<CaptureServiceHealth>): void;
  failNext(operation: FakeMessageCaptureOperation, error?: Error): void;
  failAlways(operation: FakeMessageCaptureOperation, error?: Error): void;
  clearFailures(): void;
}

function makeMessageCaptureFailure(operation: FakeMessageCaptureOperation): Error {
  return new Error(`Fake message capture ${operation} failure`);
}

/**
 * In-memory MessageCapturePort fake: status flags, installed apps, icon map,
 * mirrored source config, pending candidates keyed by id, and service health
 * counters. Consumed failures reset health like the native store; syncConfig
 * records a copy and updates state; takeCapture removes and returns copies.
 */
export function createFakeMessageCapturePort(
  options: FakeMessageCapturePortOptions = {},
): FakeMessageCapturePort {
  const calls: string[] = [];
  const syncConfigCalls: CaptureNativeConfig[] = [];
  const openedAppSettingsPackages: string[] = [];
  const iconRequests: string[] = [];
  const takeCaptureIds: string[] = [];
  const failures = new Map<
    FakeMessageCaptureOperation,
    { readonly error: Error; readonly once: boolean }
  >();
  const overrides = options.overrides ?? {};

  const state: FakeMessageCapturePortState = {
    status: {
      notificationAccessGranted: options.status?.notificationAccessGranted ?? true,
      notificationsEnabled: options.status?.notificationsEnabled ?? true,
    },
    apps: (options.apps ?? []).map((app) => ({ ...app })),
    icons: new Map<string, string | null>(
      Object.entries(options.icons ?? {}).map(([packageName, icon]) => [packageName, icon]),
    ),
    config: { sourcePackages: [...(options.config?.sourcePackages ?? [])] },
    pending: new Map<string, PendingCaptureCandidate>(
      (options.pending ?? []).map((candidate) => [candidate.id, { ...candidate }]),
    ),
    health: {
      failures: options.health?.failures ?? 0,
      lastStep: options.health?.lastStep ?? null,
      lastReason: options.health?.lastReason ?? null,
    },
  };

  const takeFailure = (operation: FakeMessageCaptureOperation): Error | null => {
    const entry = failures.get(operation);
    if (entry === undefined) return null;
    if (entry.once) failures.delete(operation);
    return entry.error;
  };

  const port: FakeMessageCapturePort = {
    calls,
    syncConfigCalls,
    openedAppSettingsPackages,
    iconRequests,
    takeCaptureIds,
    openedAccessSettingsCount: 0,
    state,

    setStatus(next: Partial<CaptureNativeStatus>): void {
      state.status = { ...state.status, ...next };
    },

    setApps(apps: readonly InstalledAppInfo[]): void {
      state.apps = apps.map((app) => ({ ...app }));
    },

    setIcon(packageName: string, base64Png: string | null): void {
      state.icons.set(packageName, base64Png);
    },

    setConfig(config: Partial<CaptureNativeConfig>): void {
      state.config = {
        sourcePackages:
          config.sourcePackages !== undefined
            ? [...config.sourcePackages]
            : [...state.config.sourcePackages],
      };
    },

    setPending(candidates: readonly PendingCaptureCandidate[]): void {
      state.pending = new Map(
        candidates.map((candidate) => [candidate.id, { ...candidate }] as const),
      );
    },

    setHealth(next: Partial<CaptureServiceHealth>): void {
      state.health = {
        failures: next.failures ?? state.health.failures,
        lastStep: next.lastStep !== undefined ? next.lastStep : state.health.lastStep,
        lastReason: next.lastReason !== undefined ? next.lastReason : state.health.lastReason,
      };
    },

    failNext(operation: FakeMessageCaptureOperation, error?: Error): void {
      failures.set(operation, {
        error: error ?? makeMessageCaptureFailure(operation),
        once: true,
      });
    },

    failAlways(operation: FakeMessageCaptureOperation, error?: Error): void {
      failures.set(operation, {
        error: error ?? makeMessageCaptureFailure(operation),
        once: false,
      });
    },

    clearFailures(): void {
      failures.clear();
    },

    getStatus(): CaptureNativeStatus {
      calls.push('getStatus');
      const failure = takeFailure('getStatus');
      if (failure !== null) throw failure;
      if (overrides.getStatus !== undefined) return overrides.getStatus();
      return { ...state.status };
    },

    openNotificationAccessSettings(): void {
      calls.push('openNotificationAccessSettings');
      const failure = takeFailure('openNotificationAccessSettings');
      if (failure !== null) throw failure;
      if (overrides.openNotificationAccessSettings !== undefined) {
        overrides.openNotificationAccessSettings();
        return;
      }
      port.openedAccessSettingsCount += 1;
    },

    openAppNotificationSettings(packageName: string): void {
      calls.push(`openAppNotificationSettings:${packageName}`);
      openedAppSettingsPackages.push(packageName);
      const failure = takeFailure('openAppNotificationSettings');
      if (failure !== null) throw failure;
      if (overrides.openAppNotificationSettings !== undefined) {
        overrides.openAppNotificationSettings(packageName);
      }
    },

    async listInstalledApps(): Promise<readonly InstalledAppInfo[]> {
      calls.push('listInstalledApps');
      const failure = takeFailure('listInstalledApps');
      if (failure !== null) throw failure;
      if (overrides.listInstalledApps !== undefined) return overrides.listInstalledApps();
      return state.apps.map((app) => ({ ...app }));
    },

    async getAppIcon(packageName: string): Promise<string | null> {
      calls.push(`getAppIcon:${packageName}`);
      iconRequests.push(packageName);
      const failure = takeFailure('getAppIcon');
      if (failure !== null) throw failure;
      if (overrides.getAppIcon !== undefined) return overrides.getAppIcon(packageName);
      return state.icons.get(packageName) ?? null;
    },

    syncConfig(config: CaptureNativeConfig): void {
      calls.push('syncConfig');
      const failure = takeFailure('syncConfig');
      if (failure !== null) throw failure;
      const copy: CaptureNativeConfig = { sourcePackages: [...config.sourcePackages] };
      syncConfigCalls.push(copy);
      if (overrides.syncConfig !== undefined) {
        overrides.syncConfig(config);
        return;
      }
      state.config = { sourcePackages: [...config.sourcePackages] };
    },

    takeCapture(id: string): PendingCaptureCandidate | null {
      calls.push(`takeCapture:${id}`);
      takeCaptureIds.push(id);
      const failure = takeFailure('takeCapture');
      if (failure !== null) throw failure;
      if (overrides.takeCapture !== undefined) return overrides.takeCapture(id);
      const candidate = state.pending.get(id);
      if (candidate === undefined) return null;
      state.pending.delete(id);
      return { ...candidate };
    },

    consumeServiceFailures(): CaptureServiceHealth {
      calls.push('consumeServiceFailures');
      const failure = takeFailure('consumeServiceFailures');
      if (failure !== null) throw failure;
      if (overrides.consumeServiceFailures !== undefined) {
        return overrides.consumeServiceFailures();
      }
      const snapshot: CaptureServiceHealth = { ...state.health };
      state.health = { failures: 0, lastStep: null, lastReason: null };
      return snapshot;
    },
  };

  return port;
}

// ---------------------------------------------------------------------------
// LogSink fake
// ---------------------------------------------------------------------------

export type LogSinkOperation =
  'exists' | 'size' | 'append' | 'read' | 'rename' | 'delete' | 'listFiles' | 'readAll';

export interface FakeLogSink extends LogSink {
  readonly files: Map<LogFileIndex, string>;
  readonly calls: string[];
  failNext(operation: LogSinkOperation, failure?: PlatformFailure): void;
  failAlways(operation: LogSinkOperation, failure?: PlatformFailure): void;
}

function makeLogSinkFailure(operation: LogSinkOperation): PlatformFailure {
  const isRead = operation === 'read' || operation === 'listFiles' || operation === 'readAll';
  return createPlatformFailure({
    code: isRead ? IncidentCode.LOG_READ_FAILED : IncidentCode.LOG_WRITE_FAILED,
    context: { phase: isRead ? 'read_logs' : 'write', reason: 'os_error' },
  });
}

export function createFakeLogSink(
  initial: Partial<Record<LogFileIndex, string>> = {},
): FakeLogSink {
  const files = new Map<LogFileIndex, string>();
  for (const index of [0, 1, 2] as const) {
    const content = initial[index];
    if (content !== undefined) files.set(index, content);
  }
  const calls: string[] = [];
  const failures = new Map<
    LogSinkOperation,
    { readonly failure: PlatformFailure; readonly once: boolean }
  >();

  const takeFailure = (operation: LogSinkOperation): PlatformFailure | null => {
    const entry = failures.get(operation);
    if (entry === undefined) return null;
    if (entry.once) failures.delete(operation);
    return entry.failure;
  };

  const readFile = (file: LogFileIndex): Promise<PlatformResult<string | null>> => {
    calls.push(`read:${String(file)}`);
    const failure = takeFailure('read');
    if (failure !== null) return Promise.resolve(err(failure));
    const content = files.get(file);
    return Promise.resolve(ok(content === undefined ? null : content));
  };

  const sink: FakeLogSink = {
    files,
    calls,
    failNext(operation: LogSinkOperation, failure?: PlatformFailure): void {
      failures.set(operation, {
        failure: failure ?? makeLogSinkFailure(operation),
        once: true,
      });
    },
    failAlways(operation: LogSinkOperation, failure?: PlatformFailure): void {
      failures.set(operation, {
        failure: failure ?? makeLogSinkFailure(operation),
        once: false,
      });
    },

    exists(file: LogFileIndex): Promise<PlatformResult<boolean>> {
      calls.push(`exists:${String(file)}`);
      const failure = takeFailure('exists');
      if (failure !== null) return Promise.resolve(err(failure));
      return Promise.resolve(ok(files.has(file)));
    },

    size(file: LogFileIndex): Promise<PlatformResult<number>> {
      calls.push(`size:${String(file)}`);
      const failure = takeFailure('size');
      if (failure !== null) return Promise.resolve(err(failure));
      const content = files.get(file);
      return Promise.resolve(ok(content === undefined ? 0 : encoder.encode(content).length));
    },

    append(file: LogFileIndex, text: string): Promise<PlatformResult<void>> {
      calls.push(`append:${String(file)}`);
      const failure = takeFailure('append');
      if (failure !== null) return Promise.resolve(err(failure));
      files.set(file, `${files.get(file) ?? ''}${text}`);
      return Promise.resolve(ok(undefined));
    },

    read: readFile,

    rename(from: LogFileIndex, to: LogFileIndex): Promise<PlatformResult<void>> {
      calls.push(`rename:${String(from)}->${String(to)}`);
      const failure = takeFailure('rename');
      if (failure !== null) return Promise.resolve(err(failure));
      const content = files.get(from);
      if (content === undefined) {
        return Promise.resolve(
          err(
            createPlatformFailure({
              code: IncidentCode.LOG_WRITE_FAILED,
              context: { phase: 'write', reason: 'unavailable' },
            }),
          ),
        );
      }
      files.delete(from);
      files.set(to, content);
      return Promise.resolve(ok(undefined));
    },

    delete(file: LogFileIndex): Promise<PlatformResult<void>> {
      calls.push(`delete:${String(file)}`);
      const failure = takeFailure('delete');
      if (failure !== null) return Promise.resolve(err(failure));
      files.delete(file);
      return Promise.resolve(ok(undefined));
    },

    listFiles(): Promise<PlatformResult<readonly LogFilePresence[]>> {
      calls.push('listFiles');
      const failure = takeFailure('listFiles');
      if (failure !== null) return Promise.resolve(err(failure));
      const present: LogFilePresence[] = [];
      for (const index of [0, 1, 2] as const) {
        const content = files.get(index);
        if (content === undefined) continue;
        present.push({
          index,
          name: LOG_FILE_NAMES_BY_INDEX[index],
          sizeBytes: encoder.encode(content).length,
        });
      }
      return Promise.resolve(ok(present));
    },

    async readAll(): Promise<PlatformResult<readonly LogFileContent[]>> {
      calls.push('readAll');
      const failure = takeFailure('readAll');
      if (failure !== null) return err(failure);
      const contents: LogFileContent[] = [];
      for (const index of [2, 1, 0] as const) {
        const result = await readFile(index);
        if (!result.ok) return err(result.error);
        if (result.value === null) continue;
        contents.push({
          index,
          name: LOG_FILE_NAMES_BY_INDEX[index],
          content: result.value,
        });
      }
      return ok(contents);
    },
  };

  return sink;
}

// ---------------------------------------------------------------------------
// SQLite connection and opener fakes
// ---------------------------------------------------------------------------

export interface FakeSqliteConnection extends SqliteConnection {
  readonly execCalls: string[];
  readonly runCalls: { readonly sql: string; readonly params: readonly SqliteValue[] }[];
  readonly queryCalls: { readonly sql: string; readonly params: readonly SqliteValue[] }[];
  closeCount: number;
  rows: readonly Record<string, SqliteValue>[];
  failNext(operation: 'exec' | 'run' | 'query' | 'close', error?: Error): void;
}

export function createFakeSqliteConnection(): FakeSqliteConnection {
  const failures = new Map<
    'exec' | 'run' | 'query' | 'close',
    { readonly once: boolean; readonly error: Error }
  >();
  const takeFailure = (operation: 'exec' | 'run' | 'query' | 'close'): Error | null => {
    const entry = failures.get(operation);
    if (entry === undefined) return null;
    if (entry.once) failures.delete(operation);
    return entry.error;
  };
  const connection: FakeSqliteConnection = {
    execCalls: [],
    runCalls: [],
    queryCalls: [],
    closeCount: 0,
    rows: [],

    failNext(operation, error = new Error('fake sqlite failure')): void {
      failures.set(operation, { once: true, error });
    },

    exec(sql: string): Promise<void> {
      connection.execCalls.push(sql);
      const failure = takeFailure('exec');
      if (failure !== null) return Promise.reject(failure);
      return Promise.resolve();
    },

    run(sql: string, params?: readonly SqliteValue[]): Promise<void> {
      connection.runCalls.push({ sql, params: params ?? [] });
      const failure = takeFailure('run');
      if (failure !== null) return Promise.reject(failure);
      return Promise.resolve();
    },

    query(
      sql: string,
      params?: readonly SqliteValue[],
    ): Promise<readonly Record<string, SqliteValue>[]> {
      connection.queryCalls.push({ sql, params: params ?? [] });
      const failure = takeFailure('query');
      if (failure !== null) return Promise.reject(failure);
      return Promise.resolve(connection.rows);
    },

    close(): Promise<void> {
      connection.closeCount += 1;
      const failure = takeFailure('close');
      if (failure !== null) return Promise.reject(failure);
      return Promise.resolve();
    },
  };
  return connection;
}

export interface FakeSqliteOpener extends SqliteOpener {
  readonly calls: string[];
  liveConnection: SqliteConnection;
  stagingConnection: SqliteConnection;
  failNext(operation: keyof SqliteOpener, failure?: PlatformFailure): void;
}

function makeOpenerFailure(operation: keyof SqliteOpener): PlatformFailure {
  if (operation === 'openLive') {
    return createPlatformFailure({
      code: IncidentCode.DB_OPEN_FAILED,
      context: { phase: 'open', reason: 'unknown' },
    });
  }
  return createPlatformFailure({
    code: IncidentCode.RESTORE_STAGING_FAILED,
    context: { phase: 'stage', reason: 'unknown' },
  });
}

export function createFakeSqliteOpener(): FakeSqliteOpener {
  const calls: string[] = [];
  const failures = new Map<string, { readonly failure: PlatformFailure; readonly once: boolean }>();
  const liveConnection = createFakeSqliteConnection();
  const stagingConnection = createFakeSqliteConnection();
  const paths: DatabasePaths = DATABASE_PATHS;

  const takeFailure = (operation: string): PlatformFailure | null => {
    const entry = failures.get(operation);
    if (entry === undefined) return null;
    if (entry.once) failures.delete(operation);
    return entry.failure;
  };

  const opened = (
    connection: SqliteConnection,
    file: AppPath,
    journalMode: 'wal' | 'delete',
    staging: boolean,
  ): PlatformResult<OpenedSqliteDatabase> => ok({ connection, file, journalMode, staging });

  const opener: FakeSqliteOpener = {
    calls,
    liveConnection,
    stagingConnection,
    paths,
    failNext(operation: keyof SqliteOpener, failure?: PlatformFailure): void {
      failures.set(operation, {
        failure: failure ?? makeOpenerFailure(operation),
        once: true,
      });
    },

    openLive(): Promise<PlatformResult<OpenedSqliteDatabase>> {
      calls.push('openLive');
      const failure = takeFailure('openLive');
      if (failure !== null) return Promise.resolve(err(failure));
      return Promise.resolve(opened(liveConnection, paths.live, 'wal', false));
    },

    openStaging(): Promise<PlatformResult<OpenedSqliteDatabase>> {
      calls.push('openStaging');
      const failure = takeFailure('openStaging');
      if (failure !== null) return Promise.resolve(err(failure));
      return Promise.resolve(
        opened(stagingConnection, stagingDatabasePath('fake-staging'), 'delete', true),
      );
    },

    checkpoint(): Promise<PlatformResult<void>> {
      calls.push('checkpoint');
      const failure = takeFailure('checkpoint');
      if (failure !== null) return Promise.resolve(err(failure));
      return Promise.resolve(ok(undefined));
    },

    close(): Promise<PlatformResult<void>> {
      calls.push('close');
      const failure = takeFailure('close');
      if (failure !== null) return Promise.resolve(err(failure));
      return Promise.resolve(ok(undefined));
    },

    removeDatabaseFile(): Promise<PlatformResult<void>> {
      calls.push('removeDatabaseFile');
      const failure = takeFailure('removeDatabaseFile');
      if (failure !== null) return Promise.resolve(err(failure));
      return Promise.resolve(ok(undefined));
    },

    moveDatabaseFile(): Promise<PlatformResult<void>> {
      calls.push('moveDatabaseFile');
      const failure = takeFailure('moveDatabaseFile');
      if (failure !== null) return Promise.resolve(err(failure));
      return Promise.resolve(ok(undefined));
    },
  };
  return opener;
}
