/**
 * CSV export service (backup spec §3; architecture spec §6.1).
 *
 * Reads all records ordered deterministically, encodes spreadsheet CSV with
 * BOM, CRLF, RFC 4180 escaping, and formula-injection guards, then saves it
 * through the shared FileExporter Save As flow. CSV export never updates
 * last-backup fields; cancellation is silent.
 */
import { APP_DIRECTORIES, type AppPath, type FileExporter } from '@/platform/contracts';
import {
  IncidentCode,
  cancelled,
  isCancelled,
  type SafeSource,
  type SafeTrigger,
} from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { mappedFailure } from '@/core/operations';
import { buildCsvExport, CSV_HEADER } from '@/core/csv';
import { takeClockSnapshot } from '@/services/service-helpers';
import { readBackupSnapshot } from '@/db/repositories/backup-read-repo';
import type { ServiceResult } from '@/services/results';
import { createServiceRunner, mapPlatformFailure, writeOperationOptions } from '@/services/results';
import type { BaseServiceDeps } from '@/services/service-helpers';

export interface CsvServiceDeps extends BaseServiceDeps {
  readonly fileExporter: FileExporter;
  readonly exportsDirectory?: AppPath;
}

export interface CsvExportOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface CsvExportSuccess {
  readonly fileName: string;
}

export interface CsvService {
  exportCsv(options?: CsvExportOptions): Promise<ServiceResult<CsvExportSuccess>>;
}

export function createCsvService(deps: CsvServiceDeps): CsvService {
  const runner = createServiceRunner(deps);
  const exportsDirectory = deps.exportsDirectory ?? APP_DIRECTORIES.exports;

  return {
    exportCsv(options?: CsvExportOptions): Promise<ServiceResult<CsvExportSuccess>> {
      return runner.run<CsvExportSuccess>(
        writeOperationOptions(
          'csv.export',
          { source: options?.source ?? 'backup', trigger: options?.trigger ?? 'mutation' },
          { phase: 'serialize' },
        ),
        async (traceStep) => {
          const snapshotClock = takeClockSnapshot(deps.clock);
          const snapshotResult = await readBackupSnapshot(deps.db);
          if (!snapshotResult.ok) {
            return err(
              mappedFailure(IncidentCode.CSV_EXPORT_FAILED, {
                phase: 'serialize',
                reason: 'unknown',
              }),
            );
          }
          const snapshot = snapshotResult.value;

          let exportPayload: ReturnType<typeof buildCsvExport>;
          try {
            exportPayload = buildCsvExport(
              { entries: snapshot.entries, categories: snapshot.categories },
              snapshotClock.now,
              deps.clock.timeZone(),
            );
          } catch (_error) {
            return err(
              mappedFailure(IncidentCode.CSV_EXPORT_FAILED, {
                phase: 'serialize',
                reason: 'unknown',
              }),
            );
          }

          await traceStep('write_temp');
          let outcome: Awaited<ReturnType<FileExporter['saveTextFile']>>;
          try {
            outcome = await deps.fileExporter.saveTextFile({
              fileName: exportPayload.fileName,
              mimeType: exportPayload.mimeType,
              content: exportPayload.content,
              tempDirectory: exportsDirectory,
              verify: (readBack) =>
                readBack.startsWith(`\uFEFF${CSV_HEADER}\r\n`) && readBack.endsWith('\r\n'),
              failureCode: IncidentCode.CSV_EXPORT_FAILED,
            });
          } catch (_error) {
            return err(
              mappedFailure(IncidentCode.CSV_EXPORT_FAILED, {
                phase: 'write',
                reason: 'unknown',
              }),
            );
          }

          if (outcome.cleanupFailed) {
            await traceStep('cleanup_temp', { outcome: 'info', context: { phase: 'cleanup' } });
          }
          if (!outcome.ok) {
            if (isCancelled(outcome.error)) return err(cancelled());
            return err(mapPlatformFailure(outcome.error, IncidentCode.CSV_EXPORT_FAILED));
          }
          await traceStep('save_copy');
          return ok({ fileName: exportPayload.fileName });
        },
      );
    },
  };
}
