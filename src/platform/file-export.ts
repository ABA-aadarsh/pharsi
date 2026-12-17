/**
 * Save As file exporter (architecture spec §6.1; backup spec §2, §3;
 * diagnostics spec §9).
 *
 * Flow: write temp -> read back and verify -> saveDocuments Save As -> succeed
 * only for exactly one result with `error === null` -> clean temp in every
 * path. Native failures map to the caller-supplied incident code with safe
 * phases. The adapter never logs incidents; `cleanupFailed` is returned so the
 * service can trace cleanup without masking the primary result.
 */
import {
  errorCodes,
  isErrorWithCode,
  saveDocuments,
  type SaveDocumentsOptions,
  type SaveDocumentsResponse,
} from '@react-native-documents/picker';
import { cancelled, type IncidentCode, type SafeContext } from '@/domain/errors';
import { err, ok, type Result } from '@/domain/result';
import {
  createPlatformFailure,
  isValidAppPath,
  platformFailureFromUnknown,
  recodePlatformFailure,
  type AppFileStore,
  type AppPath,
  type FileExporter,
  type PlatformFailure,
  type SaveTextFileOutcome,
  type SaveTextFileRequest,
  type SaveTextFileSuccess,
} from '@/platform/contracts';
import { expoFileStore } from '@/platform/file-store';

type SaveDocumentsFn = (options: SaveDocumentsOptions) => Promise<readonly SaveDocumentsResponse[]>;

let exportTempSequence = 0;

function nextExportTempId(): string {
  exportTempSequence += 1;
  return `${Date.now().toString(36)}-${String(exportTempSequence)}`;
}

export interface FileExporterOptions {
  readonly fileStore?: AppFileStore;
  readonly save?: SaveDocumentsFn;
  readonly newId?: () => string;
}

function makeFailure(code: IncidentCode, context: SafeContext, retryable = false): PlatformFailure {
  return createPlatformFailure({ code, context, retryable });
}

async function runSaveDocuments(
  save: SaveDocumentsFn,
  options: SaveDocumentsOptions,
  failureCode: IncidentCode,
): Promise<
  Result<readonly SaveDocumentsResponse[], PlatformFailure | ReturnType<typeof cancelled>>
> {
  try {
    const responses = await save(options);
    return ok(responses);
  } catch (error) {
    if (isErrorWithCode(error) && error.code === errorCodes.OPERATION_CANCELED) {
      return err(cancelled());
    }
    return err(
      platformFailureFromUnknown(error, {
        code: failureCode,
        phase: 'system_copy',
        context: { step: 'save_copy' },
      }),
    );
  }
}

export function createFileExporter(options: FileExporterOptions = {}): FileExporter {
  const fileStore = options.fileStore ?? expoFileStore;
  const save: SaveDocumentsFn = options.save ?? ((saveOptions) => saveDocuments(saveOptions));
  const newId = options.newId ?? nextExportTempId;

  return {
    async saveTextFile(request: SaveTextFileRequest): Promise<SaveTextFileOutcome> {
      const validDirectory =
        isValidAppPath(request.tempDirectory) && request.tempDirectory.segments.length > 0;
      const tempDirectory: AppPath = validDirectory
        ? request.tempDirectory
        : { root: 'cache', segments: [] };
      const tempPath: AppPath = {
        root: tempDirectory.root,
        segments: [...tempDirectory.segments, `.pharsi-export-${newId()}.tmp`],
      };

      const cleanup = async (): Promise<boolean> => {
        if (!validDirectory) return true;
        try {
          const result = await fileStore.delete(tempPath);
          return result.ok;
        } catch (_cleanupError) {
          return false;
        }
      };

      const performExport = async (): Promise<
        Result<SaveTextFileSuccess, PlatformFailure | ReturnType<typeof cancelled>>
      > => {
        if (!validDirectory) {
          return err(
            makeFailure(request.failureCode, {
              phase: 'temp_write',
              step: 'write_temp',
              reason: 'unknown',
            }),
          );
        }

        const writeResult = await fileStore.writeText(tempPath, request.content);
        if (!writeResult.ok) {
          return err(
            recodePlatformFailure(writeResult.error, request.failureCode, {
              phase: 'temp_write',
              step: 'write_temp',
            }),
          );
        }

        const readResult = await fileStore.readText(tempPath);
        if (!readResult.ok) {
          return err(
            recodePlatformFailure(readResult.error, request.failureCode, {
              phase: 'temp_verify',
              step: 'verify_temp',
            }),
          );
        }
        const readBack = readResult.value;
        if (readBack === null || readBack.length === 0 || readBack !== request.content) {
          return err(
            makeFailure(request.failureCode, {
              phase: 'temp_verify',
              step: 'verify_temp',
              reason: 'unknown',
            }),
          );
        }
        if (request.verify !== undefined) {
          let verified = false;
          try {
            verified = request.verify(readBack);
          } catch (_verifyError) {
            verified = false;
          }
          if (!verified) {
            return err(
              makeFailure(request.failureCode, {
                phase: 'temp_verify',
                step: 'verify_temp',
                reason: 'unknown',
              }),
            );
          }
        }

        let sourceUri: string;
        try {
          sourceUri = fileStore.uriFor(tempPath);
        } catch (error) {
          return err(
            platformFailureFromUnknown(error, {
              code: request.failureCode,
              phase: 'write',
              context: { step: 'save_copy' },
            }),
          );
        }

        const saveResult = await runSaveDocuments(
          save,
          {
            sourceUris: [sourceUri],
            fileName: request.fileName,
            mimeType: request.mimeType,
            copy: false,
          },
          request.failureCode,
        );
        if (!saveResult.ok) {
          return err(saveResult.error);
        }

        const responses = saveResult.value;
        const count = Array.isArray(responses) ? responses.length : -1;
        const single = count === 1 ? responses[0] : undefined;
        if (count !== 1 || single === undefined || single.error !== null) {
          const context: SafeContext = {
            phase: 'system_copy',
            step: 'save_copy',
            reason: 'unknown',
            ...(count >= 0 && count <= 1_000_000 ? { actualCount: count } : {}),
          };
          return err(makeFailure(request.failureCode, context));
        }

        return ok({ fileName: request.fileName });
      };

      let primary: Result<SaveTextFileSuccess, PlatformFailure | ReturnType<typeof cancelled>>;
      try {
        primary = await performExport();
      } catch (error) {
        primary = err(
          platformFailureFromUnknown(error, {
            code: request.failureCode,
            phase: 'write',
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

export const fileExporter: FileExporter = createFileExporter();
