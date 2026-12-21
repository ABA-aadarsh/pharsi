/**
 * Backup export service (backup spec §1, §2; architecture spec §6.1;
 * FR-060/FR-061).
 *
 * Reads one consistent snapshot inside a single read transaction, serializes
 * the readable JSON backup, hands it to the injected FileExporter (temp write,
 * temp verify, Save As, system copy), and records the last-backup metadata
 * only after the save succeeds. Cancellation is silent; a timestamp update
 * failure after the file was saved is reported as a partial success with its
 * own incident, never as a failed backup.
 */
import {
  APP_DIRECTORIES,
  type AppInfo,
  type AppPath,
  type FileExporter,
} from '@/platform/contracts';
import {
  IncidentCode,
  cancelled,
  isAppFailure,
  isCancelled,
  type AppFailure,
  type SafeSource,
  type SafeTrigger,
} from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { mappedFailure } from '@/core/operations';
import {
  BACKUP_MIME_TYPE,
  backupFileName,
  parseBackupText,
  serializeBackup,
} from '@/core/backup-codec';
import { readBackupSnapshot } from '@/db/repositories/backup-read-repo';
import { updateLastBackupInfo } from '@/db/repositories/settings-repo';
import type { ServiceResult } from '@/services/results';
import { createServiceRunner, mapPlatformFailure, writeOperationOptions } from '@/services/results';
import type { BaseServiceDeps } from '@/services/service-helpers';
import { takeClockSnapshot } from '@/services/service-helpers';

export interface BackupServiceDeps extends BaseServiceDeps {
  readonly fileExporter: FileExporter;
  readonly appInfo: AppInfo;
  /** Override for tests; production uses the cache exports directory. */
  readonly exportsDirectory?: AppPath;
}

export interface BackupExportOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface BackupExportSaved {
  readonly outcome: 'saved';
  readonly fileName: string;
  /** UTC timestamp recorded as last_backup_at on success. */
  readonly savedAt: string;
}

export interface BackupExportPartial {
  readonly outcome: 'partial';
  readonly fileName: string;
  readonly savedAt: string;
  /** Logged BACKUP_TIMESTAMP_UPDATE_FAILED incident for ErrorNotice/Details. */
  readonly failure: AppFailure;
}

export interface BackupExportCancelled {
  readonly outcome: 'cancelled';
}

export type BackupExportResult = BackupExportSaved | BackupExportPartial | BackupExportCancelled;

export interface BackupService {
  exportBackup(options?: BackupExportOptions): Promise<ServiceResult<BackupExportResult>>;
}

export function createBackupService(deps: BackupServiceDeps): BackupService {
  const runner = createServiceRunner(deps);
  const exportsDirectory = deps.exportsDirectory ?? APP_DIRECTORIES.exports;

  return {
    async exportBackup(options?: BackupExportOptions): Promise<ServiceResult<BackupExportResult>> {
      let savedFileName = '';
      let savedAt = '';

      const raw = await runner.run<BackupExportResult>(
        writeOperationOptions(
          'backup.export',
          { source: options?.source ?? 'backup', trigger: options?.trigger ?? 'mutation' },
          { phase: 'serialize' },
        ),
        async (traceStep) => {
          const snapshotClock = takeClockSnapshot(deps.clock);
          const snapshotResult = await readBackupSnapshot(deps.db);
          if (!snapshotResult.ok) {
            return err(
              mappedFailure(IncidentCode.BACKUP_SERIALIZE_FAILED, {
                phase: 'serialize',
                reason: 'unknown',
              }),
            );
          }
          const snapshot = snapshotResult.value;
          if (snapshot.settings.trackingStartedOn === null) {
            return err(
              mappedFailure(IncidentCode.BACKUP_SERIALIZE_FAILED, {
                phase: 'serialize',
                reason: 'invalid_settings',
              }),
            );
          }

          const appInfo = deps.appInfo.get();
          const fileName = backupFileName(snapshotClock.now, deps.clock.timeZone());
          savedFileName = fileName;
          savedAt = snapshotClock.nowUtc;

          let content: string;
          try {
            content = serializeBackup({
              exportedAt: snapshotClock.nowUtc,
              appVersion: appInfo.appVersion,
              buildNumber: appInfo.buildNumber,
              data: {
                settings: {
                  themeMode: snapshot.settings.themeMode,
                  reminderEnabled: snapshot.settings.reminderEnabled,
                  reminderHour: snapshot.settings.reminderHour,
                  reminderMinute: snapshot.settings.reminderMinute,
                  trackingStartedOn: snapshot.settings.trackingStartedOn,
                  captureSources: snapshot.captureSources,
                },
                categories: snapshot.categories,
                entries: snapshot.entries,
                budgetVersions: snapshot.budgetVersions,
              },
            });
          } catch (_error) {
            return err(
              mappedFailure(IncidentCode.BACKUP_SERIALIZE_FAILED, {
                phase: 'serialize',
                reason: 'unknown',
              }),
            );
          }

          // Verify the serialized document matches the strict v2 schema before
          // touching the file system; a mismatch is a serialization failure.
          const serializedCheck = parseBackupText(content, { today: snapshotClock.localDate });
          if (!serializedCheck.ok) {
            const reason =
              serializedCheck.error.kind === 'validation' ? serializedCheck.error.reason : 'schema';
            return err(
              mappedFailure(IncidentCode.BACKUP_SERIALIZE_FAILED, {
                phase: 'serialize',
                reason,
              }),
            );
          }

          await traceStep('write_temp');
          let exportOutcome: Awaited<ReturnType<FileExporter['saveTextFile']>>;
          try {
            exportOutcome = await deps.fileExporter.saveTextFile({
              fileName,
              mimeType: BACKUP_MIME_TYPE,
              content,
              tempDirectory: exportsDirectory,
              verify: (readBack) =>
                parseBackupText(readBack, { today: snapshotClock.localDate }).ok,
              failureCode: IncidentCode.BACKUP_WRITE_FAILED,
            });
          } catch (_error) {
            return err(
              mappedFailure(IncidentCode.BACKUP_WRITE_FAILED, {
                phase: 'write',
                reason: 'unknown',
              }),
            );
          }

          if (exportOutcome.cleanupFailed) {
            await traceStep('cleanup_temp', { outcome: 'info', context: { phase: 'cleanup' } });
          }
          if (!exportOutcome.ok) {
            if (isCancelled(exportOutcome.error)) return err(cancelled());
            return err(mapPlatformFailure(exportOutcome.error, IncidentCode.BACKUP_WRITE_FAILED));
          }

          await traceStep('save_copy');
          const commitNow = deps.clock.now().toISOString();
          savedAt = commitNow;
          const updateResult = await updateLastBackupInfo(deps.db, {
            lastBackupAt: commitNow,
            lastBackupFileName: fileName,
            nowUtc: commitNow,
          });
          if (!updateResult.ok) {
            return err(
              mappedFailure(IncidentCode.BACKUP_TIMESTAMP_UPDATE_FAILED, {
                phase: 'write',
                reason: 'unknown',
              }),
            );
          }
          return ok({ outcome: 'saved', fileName, savedAt: commitNow });
        },
      );

      if (raw.ok) return raw;
      if (isCancelled(raw.error)) return ok({ outcome: 'cancelled' });
      if (
        isAppFailure(raw.error) &&
        raw.error.code === IncidentCode.BACKUP_TIMESTAMP_UPDATE_FAILED
      ) {
        return ok({
          outcome: 'partial',
          fileName: savedFileName,
          savedAt,
          failure: raw.error,
        });
      }
      return raw;
    },
  };
}
