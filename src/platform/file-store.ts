/**
 * App-private file store over the Expo SDK 58 File/Directory/Paths API
 * (architecture spec §6, §6.2, §7; backup spec §4.3).
 *
 * SDK 58 exposes async `text()`, `bytes()`, `write()`, and `move()`; metadata,
 * existence checks, directory creation/listing, and deletion are synchronous
 * native calls wrapped here in async Result-returning methods. No raw path,
 * file content, or native error message appears in failure context.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { IncidentCode, type SafeContext, type SafePhase } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import {
  createPlatformFailure,
  isValidAppPath,
  parentPath,
  platformFailureFromUnknown,
  type AppDirectoryEntry,
  type AppFileMetadata,
  type AppFileStore,
  type AppPath,
  type PlatformFailure,
  type PlatformResult,
} from '@/platform/contracts';

let tempSequence = 0;

function nextTempName(): string {
  tempSequence += 1;
  return `.pharsi-tmp-${Date.now().toString(36)}-${String(tempSequence)}`;
}

function normalizeRootUri(uri: string): string {
  return uri.replace(/\/+$/u, '');
}

function joinUri(rootUri: string, segments: readonly string[]): string {
  if (segments.length === 0) return normalizeRootUri(rootUri);
  return `${normalizeRootUri(rootUri)}/${segments.join('/')}`;
}

function invalidPathFailure(phase: SafePhase): PlatformFailure {
  return createPlatformFailure({
    code: IncidentCode.UNEXPECTED_ERROR,
    context: { phase, reason: 'unknown' },
  });
}

function fileFailure(error: unknown, phase: SafePhase, context: SafeContext = {}): PlatformFailure {
  return platformFailureFromUnknown(error, {
    code: IncidentCode.UNEXPECTED_ERROR,
    phase,
    ...(Object.keys(context).length > 0 ? { context } : {}),
  });
}

function isFileInstance(entry: Directory | File): entry is File {
  return !(entry instanceof Directory);
}

export interface ExpoFileStoreOptions {
  readonly documentRootUri?: string;
  readonly cacheRootUri?: string;
}

export function createExpoFileStore(options: ExpoFileStoreOptions = {}): AppFileStore {
  const documentRootUri = normalizeRootUri(options.documentRootUri ?? Paths.document.uri);
  const cacheRootUri = normalizeRootUri(options.cacheRootUri ?? Paths.cache.uri);

  const rootUriFor = (path: AppPath): string =>
    path.root === 'document' ? documentRootUri : cacheRootUri;

  const uriFor = (path: AppPath): string => joinUri(rootUriFor(path), path.segments);

  const ensureDirectoryNative = (path: AppPath): void => {
    const directory = new Directory(uriFor(path));
    directory.create({ idempotent: true, intermediates: true });
  };

  const readMetadataNative = (path: AppPath): AppFileMetadata | null => {
    const uri = uriFor(path);
    const info = Paths.info(uri);
    if (!info.exists) return null;
    if (info.isDirectory === true) {
      const dirInfo = new Directory(uri).info();
      return {
        kind: 'directory',
        sizeBytes: typeof dirInfo.size === 'number' && dirInfo.size >= 0 ? dirInfo.size : 0,
        modificationTimeMs:
          typeof dirInfo.modificationTime === 'number' ? dirInfo.modificationTime : null,
        creationTimeMs: typeof dirInfo.creationTime === 'number' ? dirInfo.creationTime : null,
      };
    }
    const fileInfo = new File(uri).info();
    return {
      kind: 'file',
      sizeBytes: typeof fileInfo.size === 'number' && fileInfo.size >= 0 ? fileInfo.size : 0,
      modificationTimeMs:
        typeof fileInfo.modificationTime === 'number' ? fileInfo.modificationTime : null,
      creationTimeMs: typeof fileInfo.creationTime === 'number' ? fileInfo.creationTime : null,
    };
  };

  const deleteQuietly = (path: AppPath): void => {
    try {
      const uri = uriFor(path);
      const info = Paths.info(uri);
      if (!info.exists) return;
      if (info.isDirectory === true) {
        new Directory(uri).delete();
      } else {
        new File(uri).delete();
      }
    } catch (_cleanupError) {
      // Best-effort cleanup only; callers preserve the primary outcome.
      return;
    }
  };

  const atomicWrite = async (
    path: AppPath,
    writeContent: (file: File) => Promise<void>,
  ): Promise<PlatformResult<void>> => {
    if (!isValidAppPath(path) || path.segments.length === 0) {
      return err(invalidPathFailure('write'));
    }
    const parent = parentPath(path);
    const lastSegment = path.segments[path.segments.length - 1];
    if (parent === null || lastSegment === undefined) {
      return err(invalidPathFailure('write'));
    }
    const tempPath: AppPath = {
      root: path.root,
      segments: [...parent.segments, nextTempName()],
    };
    let tempWritten = false;
    try {
      ensureDirectoryNative(parent);
      const tempFile = new File(uriFor(tempPath));
      await writeContent(tempFile);
      tempWritten = true;
      const destination = new File(uriFor(path));
      await tempFile.move(destination, { overwrite: true });
      return ok(undefined);
    } catch (error) {
      if (tempWritten) deleteQuietly(tempPath);
      return err(fileFailure(error, 'write'));
    }
  };

  return {
    uriFor,

    ensureDirectory(path: AppPath): Promise<PlatformResult<void>> {
      if (!isValidAppPath(path)) return Promise.resolve(err(invalidPathFailure('write')));
      try {
        ensureDirectoryNative(path);
        return Promise.resolve(ok(undefined));
      } catch (error) {
        return Promise.resolve(err(fileFailure(error, 'write')));
      }
    },

    writeText(path: AppPath, content: string): Promise<PlatformResult<void>> {
      return atomicWrite(path, async (tempFile) => {
        await tempFile.write(content);
      });
    },

    writeBytes(path: AppPath, content: Uint8Array): Promise<PlatformResult<void>> {
      return atomicWrite(path, async (tempFile) => {
        await tempFile.write(content);
      });
    },

    async readText(path: AppPath): Promise<PlatformResult<string | null>> {
      if (!isValidAppPath(path) || path.segments.length === 0) {
        return err(invalidPathFailure('read'));
      }
      try {
        const file = new File(uriFor(path));
        if (!file.exists) return ok(null);
        const content = await file.text();
        return ok(content);
      } catch (error) {
        return err(fileFailure(error, 'read'));
      }
    },

    async readBytes(path: AppPath): Promise<PlatformResult<Uint8Array | null>> {
      if (!isValidAppPath(path) || path.segments.length === 0) {
        return err(invalidPathFailure('read'));
      }
      try {
        const file = new File(uriFor(path));
        if (!file.exists) return ok(null);
        const content = await file.bytes();
        return ok(content);
      } catch (error) {
        return err(fileFailure(error, 'read'));
      }
    },

    async appendText(path: AppPath, content: string): Promise<PlatformResult<void>> {
      if (!isValidAppPath(path) || path.segments.length === 0) {
        return err(invalidPathFailure('write'));
      }
      const parent = parentPath(path);
      if (parent === null) return err(invalidPathFailure('write'));
      try {
        ensureDirectoryNative(parent);
        const file = new File(uriFor(path));
        await file.write(content, { append: true });
        return ok(undefined);
      } catch (error) {
        return err(fileFailure(error, 'write'));
      }
    },

    exists(path: AppPath): Promise<PlatformResult<boolean>> {
      if (!isValidAppPath(path)) return Promise.resolve(err(invalidPathFailure('read')));
      try {
        return Promise.resolve(ok(Paths.info(uriFor(path)).exists));
      } catch (error) {
        return Promise.resolve(err(fileFailure(error, 'read')));
      }
    },

    size(path: AppPath): Promise<PlatformResult<number>> {
      if (!isValidAppPath(path) || path.segments.length === 0) {
        return Promise.resolve(err(invalidPathFailure('read')));
      }
      try {
        const metadata = readMetadataNative(path);
        return Promise.resolve(ok(metadata === null ? 0 : metadata.sizeBytes));
      } catch (error) {
        return Promise.resolve(err(fileFailure(error, 'read')));
      }
    },

    delete(path: AppPath): Promise<PlatformResult<void>> {
      if (!isValidAppPath(path) || path.segments.length === 0) {
        return Promise.resolve(err(invalidPathFailure('cleanup')));
      }
      try {
        const uri = uriFor(path);
        const info = Paths.info(uri);
        if (!info.exists) return Promise.resolve(ok(undefined));
        if (info.isDirectory === true) {
          new Directory(uri).delete();
        } else {
          new File(uri).delete();
        }
        return Promise.resolve(ok(undefined));
      } catch (error) {
        return Promise.resolve(err(fileFailure(error, 'cleanup')));
      }
    },

    async move(from: AppPath, to: AppPath): Promise<PlatformResult<void>> {
      if (
        !isValidAppPath(from) ||
        !isValidAppPath(to) ||
        from.segments.length === 0 ||
        to.segments.length === 0
      ) {
        return err(invalidPathFailure('swap'));
      }
      const destinationParent = parentPath(to);
      if (destinationParent === null) return err(invalidPathFailure('swap'));
      try {
        const fromUri = uriFor(from);
        const info = Paths.info(fromUri);
        if (!info.exists) {
          return err(
            createPlatformFailure({
              code: IncidentCode.UNEXPECTED_ERROR,
              context: { phase: 'swap', reason: 'unavailable' },
            }),
          );
        }
        ensureDirectoryNative(destinationParent);
        const toUri = uriFor(to);
        if (info.isDirectory === true) {
          const sourceDirectory = new Directory(fromUri);
          const targetDirectory = new Directory(toUri);
          await sourceDirectory.move(targetDirectory, { overwrite: true });
        } else {
          const sourceFile = new File(fromUri);
          const targetFile = new File(toUri);
          await sourceFile.move(targetFile, { overwrite: true });
        }
        return ok(undefined);
      } catch (error) {
        return err(fileFailure(error, 'swap'));
      }
    },

    listDirectory(path: AppPath): Promise<PlatformResult<readonly AppDirectoryEntry[]>> {
      if (!isValidAppPath(path)) return Promise.resolve(err(invalidPathFailure('read')));
      try {
        const uri = uriFor(path);
        const info = Paths.info(uri);
        if (!info.exists) return Promise.resolve(ok([]));
        if (info.isDirectory !== true) {
          return Promise.resolve(
            err(
              createPlatformFailure({
                code: IncidentCode.UNEXPECTED_ERROR,
                context: { phase: 'read', reason: 'unknown' },
              }),
            ),
          );
        }
        const entries = new Directory(uri).list().map((entry): AppDirectoryEntry => {
          if (isFileInstance(entry)) {
            const size = entry.size;
            return {
              name: entry.name,
              kind: 'file',
              sizeBytes: typeof size === 'number' && size >= 0 ? size : 0,
            };
          }
          return { name: entry.name, kind: 'directory', sizeBytes: 0 };
        });
        entries.sort((a, b) => a.name.localeCompare(b.name));
        return Promise.resolve(ok(entries));
      } catch (error) {
        return Promise.resolve(err(fileFailure(error, 'read')));
      }
    },

    stat(path: AppPath): Promise<PlatformResult<AppFileMetadata | null>> {
      if (!isValidAppPath(path)) return Promise.resolve(err(invalidPathFailure('read')));
      try {
        return Promise.resolve(ok(readMetadataNative(path)));
      } catch (error) {
        return Promise.resolve(err(fileFailure(error, 'read')));
      }
    },
  };
}

export const expoFileStore: AppFileStore = createExpoFileStore();
