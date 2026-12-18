/**
 * Diagnostics service: state probes, merged log collection, incident listing,
 * and diagnostics export (diagnostics spec §4.4, §7, §9; architecture §7).
 *
 * Pure service layer: no Expo or React Native imports. It consumes injected
 * platform contracts, the core logger, and the core diagnostics export builder.
 * Probe failures are contained individually (safe trace + fallback) and never
 * recursively raise incidents except `LOG_READ_FAILED` for unreadable logs.
 */
import {
  APP_DIRECTORIES,
  type AppInfo,
  type AppPath,
  type Clock,
  type FileExporter,
  type IdGenerator,
  type NotificationScheduler,
  type SqliteConnection,
} from '@/platform/contracts';
import type { OperationLogger } from '@/core/operations';
import type { LoggerHealth, LogReadResult } from '@/core/logger';
import {
  DIAGNOSTICS_FORMAT,
  DIAGNOSTICS_FORMAT_VERSION,
  buildDiagnosticsExport,
  type DatabaseStateProbe,
  type DiagnosticsProbes,
  type ReminderStateProbe,
} from '@/core/diagnostics-export';
import { buildIncidentNoticeView, type IncidentNoticeView } from '@/copy/presenters';
import type { AppDatabase } from '@/db/database';
import { getSettings, type AppSettings } from '@/db/repositories/settings-repo';
import {
  DIAGNOSTICS_MAX_INCIDENTS,
  type LogIncidentRecord,
  type LogTraceRecord,
} from '@/domain/diagnostics';
import {
  IncidentCode,
  cancelled,
  isAppFailure,
  isCancelled,
  type SafeSource,
  type SafeTrigger,
} from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { REMINDER_DATA_KIND } from '@/platform/contracts';
import { mappedFailure } from '@/core/operations';
import type { FailureOnlyResult, ServiceResult } from '@/services/results';
import { createServiceRunner, mapPlatformFailure, writeOperationOptions } from '@/services/results';

export const DIAGNOSTICS_SETTLE_TIMEOUT_MS = 1_000;

/** Logger capabilities required by the diagnostics service (production Logger satisfies). */
export interface DiagnosticsLogger extends OperationLogger {
  readLogs?: () => Promise<LogReadResult>;
  flushPending?: (timeoutMs?: number) => Promise<void>;
  getHealth?: () => LoggerHealth;
}

export interface DiagnosticsIncidentEntry {
  readonly incident: LogIncidentRecord;
  readonly traces: readonly LogTraceRecord[];
  readonly view: IncidentNoticeView;
}

export interface DiagnosticsLogHealth {
  readonly writeStatus: 'ok' | 'degraded';
  readonly readStatus: 'ok' | 'partial';
  readonly filesPresent: number;
  readonly unwrittenIncidents: number;
  readonly unreadableLines: number;
}

export interface DiagnosticsSnapshot {
  /** Newest first, deduped, capped at 50. */
  readonly incidents: readonly DiagnosticsIncidentEntry[];
  /** Deduped incident count before the 50-entry display cap. */
  readonly totalIncidentCount: number;
  readonly logHealth: DiagnosticsLogHealth;
  readonly logAvailable: boolean;
}

export interface DiagnosticsListOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface DiagnosticsExportOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export type DiagnosticsExportOutcome =
  { readonly outcome: 'saved'; readonly fileName: string } | { readonly outcome: 'cancelled' };

export interface DiagnosticsService {
  /** Read merged stored + unwritten logs for the Diagnostics screen. */
  listIncidents(options?: DiagnosticsListOptions): Promise<FailureOnlyResult<DiagnosticsSnapshot>>;
  /** Build, serialize, and save the diagnostics report through Save As. */
  exportDiagnostics(
    options?: DiagnosticsExportOptions,
  ): Promise<ServiceResult<DiagnosticsExportOutcome>>;
}

export interface DiagnosticsServiceDeps {
  /** Live app database, or null when the database is unavailable (Recovery). */
  readonly db: AppDatabase | null;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly logger: DiagnosticsLogger;
  readonly appInfo: AppInfo;
  readonly notifications: NotificationScheduler;
  readonly fileExporter: FileExporter;
  readonly exportsDirectory?: AppPath;
  /** Connection used for the database state probe; null in Recovery. */
  readonly databaseConnection?: SqliteConnection | null;
  /** Test seam: settings reader (throws/returns when unavailable). */
  readonly readSettings?: () => Promise<AppSettings>;
  /** Test seam: database state probe override. */
  readonly probeDatabase?: () => DatabaseStateProbe | Promise<DatabaseStateProbe>;
}

function firstColumnValue(rows: readonly Record<string, unknown>[]): unknown {
  const row = rows[0];
  if (row === undefined) return undefined;
  return Object.values(row)[0];
}

/**
 * Default database state probe: `PRAGMA user_version` + `PRAGMA quick_check`.
 * Returns `unavailable` when the connection is absent or a probe fails; never
 * raises an incident or includes table counts.
 */
export function createConnectionDatabaseProbe(
  connection: SqliteConnection | null,
): () => Promise<DatabaseStateProbe> {
  return async (): Promise<DatabaseStateProbe> => {
    if (connection === null) {
      return { status: 'unavailable', schemaVersion: null, integrityCheck: 'unavailable' };
    }
    let schemaVersion: number | null = null;
    try {
      const versionRows = await connection.query('PRAGMA user_version');
      const versionValue = firstColumnValue(versionRows);
      if (
        typeof versionValue === 'number' &&
        Number.isSafeInteger(versionValue) &&
        versionValue >= 0 &&
        versionValue <= 1_000_000
      ) {
        schemaVersion = versionValue;
      }
      const checkRows = await connection.query('PRAGMA quick_check');
      const checkValue = firstColumnValue(checkRows);
      if (checkValue === 'ok') {
        return { status: 'ok', schemaVersion, integrityCheck: 'ok' };
      }
      if (typeof checkValue === 'string') {
        return { status: 'unavailable', schemaVersion, integrityCheck: 'failed' };
      }
      return { status: 'unavailable', schemaVersion, integrityCheck: 'unavailable' };
    } catch (_error) {
      return { status: 'unavailable', schemaVersion, integrityCheck: 'unavailable' };
    }
  };
}

async function defaultReadSettings(db: AppDatabase | null): Promise<AppSettings> {
  if (db === null) throw new Error('Settings unavailable');
  const result = await getSettings(db);
  if (!result.ok || result.value === null) throw new Error('Settings unavailable');
  return result.value;
}

function compareTimestampDesc(a: string, b: string): number {
  return b.localeCompare(a);
}

function orderedCorrelationTraces(
  traces: readonly LogTraceRecord[],
  correlationId: string,
): readonly LogTraceRecord[] {
  const indexed: { readonly record: LogTraceRecord; readonly index: number }[] = [];
  let index = 0;
  for (const trace of traces) {
    if (trace.correlationId !== correlationId) {
      index += 1;
      continue;
    }
    indexed.push({ record: trace, index });
    index += 1;
  }
  indexed.sort((a, b) => a.record.ts.localeCompare(b.record.ts) || a.index - b.index);
  return indexed.map((entry) => entry.record);
}

/**
 * Build the Diagnostics screen snapshot from merged log read output:
 * incidents deduped by id and newest first (max 50), each carrying the
 * chronological traces sharing its correlation ID.
 */
export function buildDiagnosticsSnapshotFromLogs(
  logs: LogReadResult,
  limit: number = DIAGNOSTICS_MAX_INCIDENTS,
): DiagnosticsSnapshot {
  const incidentById = new Map<string, LogIncidentRecord>();
  for (const incident of logs.incidents) {
    const existing = incidentById.get(incident.incidentId);
    if (existing === undefined || incident.occurredAt >= existing.occurredAt) {
      incidentById.set(incident.incidentId, incident);
    }
  }
  const sorted = [...incidentById.values()].sort(
    (a, b) =>
      compareTimestampDesc(a.occurredAt, b.occurredAt) ||
      compareTimestampDesc(a.incidentId, b.incidentId),
  );
  const capped = sorted.slice(0, Math.max(0, limit));
  const incidents: DiagnosticsIncidentEntry[] = capped.map((incident) => ({
    incident,
    traces: orderedCorrelationTraces(logs.traces, incident.correlationId),
    view: buildIncidentNoticeView({
      code: incident.code,
      incidentId: incident.incidentId,
      summary: incident.summary,
    }),
  }));
  return {
    incidents,
    totalIncidentCount: sorted.length,
    logHealth: {
      writeStatus: logs.writeStatus,
      readStatus: logs.readStatus,
      filesPresent: logs.filesPresent,
      unwrittenIncidents: logs.unwrittenIncidents,
      unreadableLines: logs.unreadableLines,
    },
    logAvailable: logs.logAvailable,
  };
}

/** Validate read-back diagnostics text before invoking the Save As picker. */
export function verifyDiagnosticsExportContent(readBack: string): boolean {
  try {
    const parsed: unknown = JSON.parse(readBack);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false;
    const record = parsed as Record<string, unknown>;
    return (
      record.format === DIAGNOSTICS_FORMAT && record.formatVersion === DIAGNOSTICS_FORMAT_VERSION
    );
  } catch (_error) {
    return false;
  }
}

async function readLogsSettled(logger: DiagnosticsLogger): Promise<LogReadResult> {
  if (logger.flushPending !== undefined) {
    await logger.flushPending(DIAGNOSTICS_SETTLE_TIMEOUT_MS);
  }
  if (logger.readLogs === undefined) throw new Error('Diagnostic log reader unavailable');
  return logger.readLogs();
}

interface ReminderProbeInput {
  readonly notifications: NotificationScheduler;
  readonly settings: AppSettings | null;
}

function buildReminderProbe(input: ReminderProbeInput): Promise<ReminderStateProbe> {
  const { notifications, settings } = input;
  return (async (): Promise<ReminderStateProbe> => {
    const permissionResult = await notifications.getPermissionStatus();
    if (!permissionResult.ok) throw new Error('Reminder permission unavailable');
    const listResult = await notifications.listScheduledReminders();
    if (!listResult.ok) throw new Error('Reminder schedule unavailable');
    const checkIns = listResult.value.filter((record) => record.kind === REMINDER_DATA_KIND);
    const scheduledCount = Math.min(100, checkIns.length);
    let matchingSchedule: boolean | null = null;
    if (settings !== null) {
      if (!settings.reminderEnabled) {
        matchingSchedule = scheduledCount === 0;
      } else {
        const matches = checkIns.filter(
          (record) =>
            record.hour === settings.reminderHour && record.minute === settings.reminderMinute,
        ).length;
        matchingSchedule = matches === 1;
      }
    }
    return {
      permissionStatus: permissionResult.value,
      scheduledCount,
      matchingSchedule,
    };
  })();
}

export function createDiagnosticsService(deps: DiagnosticsServiceDeps): DiagnosticsService {
  const runner = createServiceRunner(deps);
  const exportsDirectory = deps.exportsDirectory ?? APP_DIRECTORIES.exports;

  const readSettings: () => Promise<AppSettings> =
    deps.readSettings ?? (() => defaultReadSettings(deps.db));

  const defaultProbeDatabase = createConnectionDatabaseProbe(deps.databaseConnection ?? null);
  const probeDatabase = async (): Promise<DatabaseStateProbe> =>
    deps.probeDatabase !== undefined ? deps.probeDatabase() : defaultProbeDatabase();

  const buildProbes = (): DiagnosticsProbes => {
    let cachedSettings: AppSettings | null = null;
    return {
      app: () => {
        const snapshot = deps.appInfo.get();
        return {
          name: snapshot.appName,
          version: snapshot.appVersion,
          buildNumber: snapshot.buildNumber,
          packageName: snapshot.packageName,
          expoSdk: snapshot.expoSdk,
          reactNative: snapshot.reactNative,
        };
      },
      device: () => {
        const snapshot = deps.appInfo.get();
        return {
          manufacturer: snapshot.manufacturer,
          model: snapshot.model,
          androidVersion: snapshot.osVersion,
          apiLevel: snapshot.apiLevel,
          timeZone: deps.clock.timeZone(),
        };
      },
      database: () => probeDatabase(),
      settings: async () => {
        const settings = await readSettings();
        cachedSettings = settings;
        return {
          onboardingCompleted: settings.onboardingCompletedAt !== null,
          themeMode: settings.themeMode,
          reminderEnabled: settings.reminderEnabled,
          reminderHour: settings.reminderHour,
          reminderMinute: settings.reminderMinute,
          lastBackupAt: settings.lastBackupAt,
          lastBackupFileName: settings.lastBackupFileName,
        };
      },
      reminder: () =>
        buildReminderProbe({
          notifications: deps.notifications,
          settings: cachedSettings,
        }),
      logs: async () => {
        const logs = await readLogsSettled(deps.logger);
        return {
          writeStatus: logs.writeStatus,
          readStatus: logs.readStatus,
          filesPresent: logs.filesPresent,
          unwrittenIncidents: logs.unwrittenIncidents,
          unreadableLines: logs.unreadableLines,
          incidents: [...logs.incidents],
          traces: [...logs.traces],
          logAvailable: logs.logAvailable,
        };
      },
      now: () => deps.clock.now(),
      newId: () => deps.ids.newId(),
      emitTrace: (input) => deps.logger.emitTrace(input),
    };
  };

  return {
    listIncidents(
      options?: DiagnosticsListOptions,
    ): Promise<FailureOnlyResult<DiagnosticsSnapshot>> {
      const source: SafeSource = options?.source ?? 'diagnostics';
      const contextOptions = {
        source,
        ...(options?.trigger !== undefined ? { trigger: options.trigger } : {}),
      };
      return runner.runFailureOnly(
        writeOperationOptions('log.read', contextOptions, { phase: 'read_logs' }),
        async () => {
          try {
            const logs = await readLogsSettled(deps.logger);
            return ok(buildDiagnosticsSnapshotFromLogs(logs));
          } catch (_error) {
            return err(
              mappedFailure(IncidentCode.LOG_READ_FAILED, {
                phase: 'read_logs',
                reason: 'unavailable',
                source: contextOptions.source,
              }),
            );
          }
        },
      );
    },

    async exportDiagnostics(
      options?: DiagnosticsExportOptions,
    ): Promise<ServiceResult<DiagnosticsExportOutcome>> {
      const raw = await runner.run<DiagnosticsExportOutcome>(
        writeOperationOptions(
          'diagnostics.export',
          {
            source: options?.source ?? 'diagnostics',
            trigger: options?.trigger ?? 'mutation',
          },
          { phase: 'build' },
        ),
        async (traceStep) => {
          let payload: Awaited<ReturnType<typeof buildDiagnosticsExport>>;
          try {
            payload = await buildDiagnosticsExport(buildProbes());
          } catch (_error) {
            return err(
              mappedFailure(IncidentCode.DIAGNOSTICS_EXPORT_FAILED, {
                phase: 'build',
                reason: 'unknown',
              }),
            );
          }

          await traceStep('write_temp');
          let outcome: Awaited<ReturnType<FileExporter['saveTextFile']>>;
          try {
            outcome = await deps.fileExporter.saveTextFile({
              fileName: payload.fileName,
              mimeType: payload.mimeType,
              content: payload.content,
              tempDirectory: exportsDirectory,
              verify: (readBack) => verifyDiagnosticsExportContent(readBack),
              failureCode: IncidentCode.DIAGNOSTICS_EXPORT_FAILED,
            });
          } catch (_error) {
            return err(
              mappedFailure(IncidentCode.DIAGNOSTICS_EXPORT_FAILED, {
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
            return err(mapPlatformFailure(outcome.error, IncidentCode.DIAGNOSTICS_EXPORT_FAILED));
          }
          await traceStep('save_copy');
          return ok({ outcome: 'saved' as const, fileName: payload.fileName });
        },
      );

      if (raw.ok) return raw;
      if (isCancelled(raw.error)) return ok({ outcome: 'cancelled' });
      if (isAppFailure(raw.error)) return err(raw.error);
      return err(
        mappedFailure(IncidentCode.DIAGNOSTICS_EXPORT_FAILED, {
          phase: 'build',
          reason: 'unknown',
        }),
      );
    },
  };
}
