/**
 * Restore file picker over expo-document-picker (architecture spec §6;
 * backup spec §4.1).
 *
 * Accepts any file type, asks the picker to copy the selection into the app
 * cache, enforces `maxBytes`, decodes strict UTF-8 (allowing and stripping one
 * leading BOM), and deletes the cache copy in every path. The picked display
 * name is returned to the caller but never placed in failure context or logs.
 */
import { getDocumentAsync, type DocumentPickerOptions } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { cancelled, IncidentCode } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import {
  createPlatformFailure,
  platformFailureFromUnknown,
  type FilePicker,
  type PickTextFileOutcome,
  type PickTextFileRequest,
  type PickedTextFile,
  type PlatformFailure,
  type PlatformOutcome,
} from '@/platform/contracts';

export const DEFAULT_PICK_FALLBACK_FILE_NAME = 'backup.json';
const MAX_DISPLAY_NAME_CODE_POINTS = 255;
const MAX_SAFE_FILE_SIZE_FIELD = 1_000_000_000;

export interface PickedFileHandle {
  readonly exists: boolean;
  readonly size: number;
  bytes(): Promise<Uint8Array>;
  delete(): void;
}

export interface FilePickerOptions {
  readonly pick?: (options: DocumentPickerOptions) => ReturnType<typeof getDocumentAsync>;
  readonly openPickedFile?: (uri: string) => PickedFileHandle;
}

function byteAt(bytes: Uint8Array, index: number): number | undefined {
  return bytes[index];
}

function isContinuation(value: number | undefined): value is number {
  return value !== undefined && value >= 0x80 && value <= 0xbf;
}

/**
 * Decode strict UTF-8 bytes. Returns null for any invalid byte sequence,
 * truncated sequence, overlong encoding, surrogate code point, or value above
 * U+10FFFF. One leading UTF-8 BOM is stripped.
 */
export function decodeStrictUtf8(bytes: Uint8Array): string | null {
  let index = 0;
  if (
    bytes.length >= 3 &&
    byteAt(bytes, 0) === 0xef &&
    byteAt(bytes, 1) === 0xbb &&
    byteAt(bytes, 2) === 0xbf
  ) {
    index = 3;
  }

  const chunks: string[] = [];
  let chunk = '';
  const flush = (): void => {
    if (chunk.length > 0) {
      chunks.push(chunk);
      chunk = '';
    }
  };
  const push = (text: string): void => {
    chunk += text;
    if (chunk.length >= 8192) flush();
  };

  while (index < bytes.length) {
    const b0 = byteAt(bytes, index);
    if (b0 === undefined) break;
    if (b0 <= 0x7f) {
      push(String.fromCharCode(b0));
      index += 1;
      continue;
    }

    if (b0 >= 0xc2 && b0 <= 0xdf) {
      const b1 = byteAt(bytes, index + 1);
      if (!isContinuation(b1)) return null;
      const codePoint = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      push(String.fromCharCode(codePoint));
      index += 2;
      continue;
    }

    if (b0 >= 0xe0 && b0 <= 0xef) {
      const b1 = byteAt(bytes, index + 1);
      const b2 = byteAt(bytes, index + 2);
      if (!isContinuation(b1) || !isContinuation(b2)) return null;
      if (b0 === 0xe0 && b1 < 0xa0) return null;
      if (b0 === 0xed && b1 > 0x9f) return null;
      const codePoint = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      push(String.fromCharCode(codePoint));
      index += 3;
      continue;
    }

    if (b0 >= 0xf0 && b0 <= 0xf4) {
      const b1 = byteAt(bytes, index + 1);
      const b2 = byteAt(bytes, index + 2);
      const b3 = byteAt(bytes, index + 3);
      if (!isContinuation(b1) || !isContinuation(b2) || !isContinuation(b3)) return null;
      if (b0 === 0xf0 && b1 < 0x90) return null;
      if (b0 === 0xf4 && b1 > 0x8f) return null;
      const codePoint =
        ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      if (codePoint < 0x10000 || codePoint > 0x10ffff) return null;
      push(String.fromCodePoint(codePoint));
      index += 4;
      continue;
    }

    return null;
  }

  flush();
  return chunks.join('');
}

function sanitizeDisplayName(name: unknown): string {
  if (typeof name !== 'string') return DEFAULT_PICK_FALLBACK_FILE_NAME;
  const cleaned = name.replace(/[\u0000-\u001F\u007F-\u009F]/gu, '').trim();
  if (cleaned.length === 0) return DEFAULT_PICK_FALLBACK_FILE_NAME;
  return Array.from(cleaned).slice(0, MAX_DISPLAY_NAME_CODE_POINTS).join('');
}

function safeSizeContext(value: number | null): { readonly fileSizeBytes?: number } {
  if (value === null || !Number.isFinite(value) || value < 0) return {};
  return { fileSizeBytes: Math.min(Math.trunc(value), MAX_SAFE_FILE_SIZE_FIELD) };
}

function makeFailure(
  code: IncidentCode,
  context: Parameters<typeof createPlatformFailure>[0]['context'],
  retryable = false,
): PlatformFailure {
  return createPlatformFailure({
    code,
    ...(context !== undefined ? { context } : {}),
    retryable,
  });
}

export function createFilePicker(options: FilePickerOptions = {}): FilePicker {
  const pick = options.pick ?? getDocumentAsync;
  const openPickedFile =
    options.openPickedFile ?? ((uri: string): PickedFileHandle => new File(uri));

  return {
    async pickTextFile(request: PickTextFileRequest): Promise<PickTextFileOutcome> {
      const failureCode = request.failureCode ?? IncidentCode.RESTORE_FILE_READ_FAILED;
      const tooLargeCode = request.tooLargeCode ?? IncidentCode.RESTORE_FILE_TOO_LARGE;
      const parseFailureCode = request.parseFailureCode ?? IncidentCode.RESTORE_PARSE_FAILED;

      if (!Number.isSafeInteger(request.maxBytes) || request.maxBytes < 0) {
        return {
          ok: false,
          error: makeFailure(failureCode, { phase: 'read', reason: 'unknown' }),
          cleanupFailed: false,
        };
      }

      let pickResult: Awaited<ReturnType<typeof getDocumentAsync>>;
      try {
        pickResult = await pick({
          type: '*/*',
          copyToCacheDirectory: true,
          multiple: false,
          base64: false,
        });
      } catch (error) {
        return {
          ok: false,
          error: platformFailureFromUnknown(error, {
            code: failureCode,
            phase: 'pick_copy',
            context: { step: 'pick_source' },
          }),
          cleanupFailed: false,
        };
      }

      if (pickResult.canceled) {
        return { ok: false, error: cancelled(), cleanupFailed: false };
      }

      const asset = pickResult.assets[0];
      if (asset === undefined || typeof asset.uri !== 'string' || asset.uri.length === 0) {
        return {
          ok: false,
          error: makeFailure(failureCode, {
            phase: 'pick_copy',
            step: 'pick_source',
            reason: 'unknown',
          }),
          cleanupFailed: false,
        };
      }

      const pickedUri = asset.uri;
      const fileName = sanitizeDisplayName(asset.name);

      const cleanup = (): Promise<boolean> => {
        try {
          const handle = openPickedFile(pickedUri);
          if (handle.exists) handle.delete();
          return Promise.resolve(true);
        } catch (_cleanupError) {
          return Promise.resolve(false);
        }
      };

      const performPick = async (): Promise<PlatformOutcome<PickedTextFile>> => {
        let fileHandle: PickedFileHandle;
        try {
          fileHandle = openPickedFile(pickedUri);
        } catch (error) {
          return err(
            platformFailureFromUnknown(error, {
              code: failureCode,
              phase: 'read',
              context: {
                step: 'read_source',
                ...(typeof asset.size === 'number' ? safeSizeContext(asset.size) : {}),
              },
            }),
          );
        }

        let declaredSize: number | null = null;
        try {
          const metadataSize =
            typeof asset.size === 'number' && Number.isFinite(asset.size) && asset.size >= 0
              ? asset.size
              : null;
          const nativeSize =
            typeof fileHandle.size === 'number' &&
            Number.isFinite(fileHandle.size) &&
            fileHandle.size >= 0
              ? fileHandle.size
              : null;
          if (metadataSize !== null && nativeSize !== null) {
            declaredSize = Math.max(metadataSize, nativeSize);
          } else {
            declaredSize = metadataSize ?? nativeSize;
          }
        } catch (error) {
          return err(
            platformFailureFromUnknown(error, {
              code: failureCode,
              phase: 'read',
              context: { step: 'read_source' },
            }),
          );
        }

        if (declaredSize !== null && declaredSize > request.maxBytes) {
          return err(
            makeFailure(tooLargeCode, {
              phase: 'read',
              ...safeSizeContext(declaredSize),
            }),
          );
        }

        let bytes: Uint8Array;
        try {
          bytes = await fileHandle.bytes();
        } catch (error) {
          return err(
            platformFailureFromUnknown(error, {
              code: failureCode,
              phase: 'read',
              context: {
                step: 'read_source',
                ...(declaredSize !== null ? safeSizeContext(declaredSize) : {}),
              },
            }),
          );
        }

        if (bytes.byteLength > request.maxBytes) {
          return err(
            makeFailure(tooLargeCode, {
              phase: 'read',
              ...safeSizeContext(bytes.byteLength),
            }),
          );
        }

        const content = decodeStrictUtf8(bytes);
        if (content === null) {
          return err(
            makeFailure(parseFailureCode, {
              phase: 'parse',
              reason: 'utf8',
              ...safeSizeContext(bytes.byteLength),
            }),
          );
        }

        return ok({ fileName, sizeBytes: bytes.byteLength, content });
      };

      let primary: PlatformOutcome<PickedTextFile>;
      try {
        primary = await performPick();
      } catch (error) {
        primary = err(
          platformFailureFromUnknown(error, {
            code: failureCode,
            phase: 'read',
            context: { step: 'read_source' },
          }),
        );
      }

      const cleanupFailed = !(await cleanup());
      if (primary.ok) {
        return { ok: true, value: primary.value, cleanupFailed };
      }
      return { ok: false, error: primary.error, cleanupFailed };
    },
  };
}

export const filePicker: FilePicker = createFilePicker();
