/**
 * Rotating diagnostic log storage over AppFileStore (architecture spec §7;
 * diagnostics spec §4).
 *
 * Rotation policy lives only in `src/core/logger.ts`: `Logger` calls the
 * primitive `LogStorage` operations below, checks the exact current size
 * before appending, and deletes/renames `.2`/`.1`/`.0` itself. This module
 * provides Result-based `LogSink` primitives plus an adapter to the core
 * `LogStorage` interface. Because `Logger` expects rejected promises to detect
 * write/read failure, the adapter rejects with a safe `LogStorageError`
 * (never a raw native error or path); the Result-based sink itself never
 * throws.
 */
import type { LogStorage } from '@/core/logger';
import { IncidentCode, type SafePhase } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import {
  APP_DIRECTORIES,
  LOG_FILE_NAMES_BY_INDEX,
  appendPath,
  createPlatformFailure,
  platformFailureFromUnknown,
  recodePlatformFailure,
  type AppFileStore,
  type LogFileContent,
  type LogFileIndex,
  type LogFilePresence,
  type LogSink,
  type PlatformFailure,
  type PlatformResult,
} from '@/platform/contracts';

const READ_ORDER: readonly LogFileIndex[] = [2, 1, 0];
const LIST_ORDER: readonly LogFileIndex[] = [0, 1, 2];
const INDEX_BY_NAME: ReadonlyMap<string, LogFileIndex> = new Map([
  [LOG_FILE_NAMES_BY_INDEX[0], 0],
  [LOG_FILE_NAMES_BY_INDEX[1], 1],
  [LOG_FILE_NAMES_BY_INDEX[2], 2],
]);

/** Safe rejection used to bridge Result-based sink errors into core Logger. */
export class LogStorageError extends Error {
  readonly failure: PlatformFailure;

  constructor(failure: PlatformFailure) {
    super(failure.summary);
    this.name = 'LogStorageError';
    this.failure = failure;
  }
}

function logPath(index: LogFileIndex) {
  return appendPath(APP_DIRECTORIES.diagnostics, LOG_FILE_NAMES_BY_INDEX[index]);
}

async function guard<T>(
  code: IncidentCode,
  phase: SafePhase,
  run: () => Promise<PlatformResult<T>>,
): Promise<PlatformResult<T>> {
  try {
    return await run();
  } catch (error) {
    return err(platformFailureFromUnknown(error, { code, phase }));
  }
}

function asWriteFailure(failure: PlatformFailure): PlatformResult<never> {
  return err(
    recodePlatformFailure(failure, IncidentCode.LOG_WRITE_FAILED, {
      phase: 'write',
    }),
  );
}

function asReadFailure(failure: PlatformFailure): PlatformResult<never> {
  return err(
    recodePlatformFailure(failure, IncidentCode.LOG_READ_FAILED, {
      phase: 'read_logs',
    }),
  );
}

export function createLogSink(fileStore: AppFileStore): LogSink {
  const existsFile = (file: LogFileIndex): Promise<PlatformResult<boolean>> =>
    guard(IncidentCode.LOG_WRITE_FAILED, 'write', async () => {
      const result = await fileStore.exists(logPath(file));
      if (!result.ok) return asWriteFailure(result.error);
      return ok(result.value);
    });

  const sizeFile = (file: LogFileIndex): Promise<PlatformResult<number>> =>
    guard(IncidentCode.LOG_WRITE_FAILED, 'write', async () => {
      const result = await fileStore.size(logPath(file));
      if (!result.ok) return asWriteFailure(result.error);
      return ok(result.value);
    });

  const appendFile = (file: LogFileIndex, text: string): Promise<PlatformResult<void>> =>
    guard(IncidentCode.LOG_WRITE_FAILED, 'write', async () => {
      const result = await fileStore.appendText(logPath(file), text);
      if (!result.ok) return asWriteFailure(result.error);
      return ok(undefined);
    });

  const readFile = (file: LogFileIndex): Promise<PlatformResult<string | null>> =>
    guard(IncidentCode.LOG_READ_FAILED, 'read_logs', async () => {
      const result = await fileStore.readText(logPath(file));
      if (!result.ok) return asReadFailure(result.error);
      return ok(result.value);
    });

  const renameFile = (from: LogFileIndex, to: LogFileIndex): Promise<PlatformResult<void>> =>
    guard(IncidentCode.LOG_WRITE_FAILED, 'write', async () => {
      const result = await fileStore.move(logPath(from), logPath(to));
      if (!result.ok) return asWriteFailure(result.error);
      return ok(undefined);
    });

  const deleteFile = (file: LogFileIndex): Promise<PlatformResult<void>> =>
    guard(IncidentCode.LOG_WRITE_FAILED, 'write', async () => {
      const result = await fileStore.delete(logPath(file));
      if (!result.ok) return asWriteFailure(result.error);
      return ok(undefined);
    });

  const listFiles = (): Promise<PlatformResult<readonly LogFilePresence[]>> =>
    guard(IncidentCode.LOG_READ_FAILED, 'read_logs', async () => {
      const result = await fileStore.listDirectory(APP_DIRECTORIES.diagnostics);
      if (!result.ok) return asReadFailure(result.error);
      const byIndex = new Map<LogFileIndex, LogFilePresence>();
      for (const entry of result.value) {
        if (entry.kind !== 'file') continue;
        const index = INDEX_BY_NAME.get(entry.name);
        if (index === undefined) continue;
        byIndex.set(index, {
          index,
          name: LOG_FILE_NAMES_BY_INDEX[index],
          sizeBytes: entry.sizeBytes,
        });
      }
      const files: LogFilePresence[] = [];
      for (const index of LIST_ORDER) {
        const present = byIndex.get(index);
        if (present !== undefined) files.push(present);
      }
      return ok(files);
    });

  const readAll = (): Promise<PlatformResult<readonly LogFileContent[]>> =>
    guard(IncidentCode.LOG_READ_FAILED, 'read_logs', async () => {
      const contents: LogFileContent[] = [];
      for (const index of READ_ORDER) {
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
    });

  return {
    exists: existsFile,
    size: sizeFile,
    append: appendFile,
    read: readFile,
    rename: renameFile,
    delete: deleteFile,
    listFiles,
    readAll,
  };
}

async function unwrap<T>(
  promise: Promise<PlatformResult<T>>,
  fallbackCode: IncidentCode,
  fallbackPhase: SafePhase,
): Promise<T> {
  try {
    const result = await promise;
    if (result.ok) return result.value;
    throw new LogStorageError(result.error);
  } catch (error) {
    if (error instanceof LogStorageError) throw error;
    throw new LogStorageError(
      createPlatformFailure({
        code: fallbackCode,
        context: { phase: fallbackPhase, reason: 'unknown' },
      }),
    );
  }
}

/**
 * Adapt a Result-based LogSink to the core `LogStorage` interface expected by
 * `createLogger({ storage })`. Methods reject only with a safe
 * LogStorageError so `Logger` can enter degraded mode and buffer records.
 */
export function toCoreLogStorage(sink: LogSink): LogStorage {
  return {
    exists: (file) => unwrap(sink.exists(file), IncidentCode.LOG_WRITE_FAILED, 'write'),
    size: (file) => unwrap(sink.size(file), IncidentCode.LOG_WRITE_FAILED, 'write'),
    append: (file, text) => unwrap(sink.append(file, text), IncidentCode.LOG_WRITE_FAILED, 'write'),
    read: (file) => unwrap(sink.read(file), IncidentCode.LOG_READ_FAILED, 'read_logs'),
    rename: (from, to) => unwrap(sink.rename(from, to), IncidentCode.LOG_WRITE_FAILED, 'write'),
    delete: (file) => unwrap(sink.delete(file), IncidentCode.LOG_WRITE_FAILED, 'write'),
  };
}

/** Convenience factory: AppFileStore -> core-compatible LogStorage. */
export function createLoggerStorage(fileStore: AppFileStore): LogStorage {
  return toCoreLogStorage(createLogSink(fileStore));
}
