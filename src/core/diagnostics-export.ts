/**
 * Diagnostics export builder (diagnostics spec §9). Builds the exact
 * `pharsi-diagnostics` document from injected safe state probes; no direct
 * Expo, React Native, or database access. Every probe is wrapped individually.
 */
import { z } from 'zod';
import { PERMISSION_STATUSES, type PermissionStatus, type SafeContext } from '@/domain/errors';
import {
  DIAGNOSTICS_FORMAT_VERSION,
  DIAGNOSTICS_MAX_INCIDENTS,
  DIAGNOSTICS_MAX_TRACE,
  type LogIncidentRecord,
  type LogTraceRecord,
} from '@/domain/diagnostics';
import { ageInLocalDays, isBackupStale } from '@/domain/dates';
import { isValidUtcTimestamp } from '@/domain/validation';
import {
  incidentRecordSchema,
  parseIncidentRecordValue,
  parseTraceRecordValue,
  traceRecordSchema,
  type TraceInput,
} from '@/core/logger';
import { localFileTimestamp } from '@/core/filenames';

export const DIAGNOSTICS_FORMAT = 'pharsi-diagnostics' as const;
export const DIAGNOSTICS_MIME_TYPE = 'application/json';
export { DIAGNOSTICS_FORMAT_VERSION };
export const DIAGNOSTICS_LIMIT_COVERAGE =
  'Native Android crashes that kill the process before JavaScript runs cannot be captured by the app logger.';

const DEFAULT_CORRELATION_ID = '00000000-0000-4000-8000-000000000000';
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/gu;

/** Local-time diagnostics file name: `pharsi-diagnostics-YYYYMMDD-HHmmss.json`. */
export function diagnosticsFileName(instant: Date, timeZone: string): string {
  return `pharsi-diagnostics-${localFileTimestamp(instant, timeZone)}.json`;
}

export interface AppInfoProbe {
  readonly name?: string | null;
  readonly version?: string | null;
  readonly buildNumber?: number | null;
  readonly packageName?: string | null;
  readonly expoSdk?: string | null;
  readonly reactNative?: string | null;
}

export interface DeviceInfoProbe {
  readonly manufacturer?: string | null;
  readonly model?: string | null;
  readonly androidVersion?: string | null;
  readonly apiLevel?: number | null;
  readonly timeZone?: string | null;
}

export interface DatabaseStateProbe {
  readonly status?: string | null;
  readonly schemaVersion?: number | null;
  readonly integrityCheck?: string | null;
}

export interface SettingsStateProbe {
  readonly onboardingCompleted?: boolean | null;
  readonly themeMode?: string | null;
  readonly reminderEnabled?: boolean | null;
  readonly reminderHour?: number | null;
  readonly reminderMinute?: number | null;
  readonly lastBackupAt?: string | null;
  readonly lastBackupFileName?: string | null;
}

export interface ReminderStateProbe {
  readonly permissionStatus?: string | null;
  readonly scheduledCount?: number | null;
  readonly matchingSchedule?: boolean | null;
}

export interface LogStateProbe {
  readonly writeStatus?: string | null;
  readonly readStatus?: string | null;
  readonly filesPresent?: number | null;
  readonly unwrittenIncidents?: number | null;
  readonly unreadableLines?: number | null;
  readonly incidents?: readonly unknown[];
  readonly traces?: readonly unknown[];
  readonly logAvailable?: boolean | null;
}

export type ProbeName = 'app' | 'device' | 'database' | 'settings' | 'reminder' | 'logs';

export interface DiagnosticsProbes {
  readonly app: () => AppInfoProbe | Promise<AppInfoProbe>;
  readonly device: () => DeviceInfoProbe | Promise<DeviceInfoProbe>;
  readonly database: () => DatabaseStateProbe | Promise<DatabaseStateProbe>;
  readonly settings: () => SettingsStateProbe | Promise<SettingsStateProbe>;
  readonly reminder: () => ReminderStateProbe | Promise<ReminderStateProbe>;
  readonly logs: () => LogStateProbe | Promise<LogStateProbe>;
  readonly now: () => Date;
  readonly newId?: () => string;
  readonly emitTrace?: (input: TraceInput) => Promise<unknown>;
}

export interface DiagnosticsAppSection {
  readonly name: string;
  readonly version: string;
  readonly buildNumber: number;
  readonly packageName: string;
  readonly expoSdk: string;
  readonly reactNative: string;
}

export interface DiagnosticsDeviceSection {
  readonly manufacturer: string;
  readonly model: string;
  readonly androidVersion: string;
  readonly apiLevel: number;
  readonly timeZone: string;
}

export interface DiagnosticsDatabaseSection {
  readonly status: 'ok' | 'unavailable';
  readonly schemaVersion: number | null;
  readonly integrityCheck: 'ok' | 'failed' | 'unavailable';
}

export interface DiagnosticsReminderSection {
  readonly preferenceEnabled: boolean | null;
  readonly hour: number | null;
  readonly minute: number | null;
  readonly permissionStatus: PermissionStatus;
  readonly scheduledCount: number | null;
  readonly matchingSchedule: boolean | null;
}

export interface DiagnosticsBackupSection {
  readonly lastBackupAt: string | null;
  readonly lastBackupFileName: string | null;
  readonly lastBackupAgeDays: number | null;
  readonly stale: boolean | null;
}

export interface DiagnosticsLogSection {
  readonly writeStatus: 'ok' | 'degraded';
  readonly readStatus: 'ok' | 'partial';
  readonly filesPresent: number;
  readonly unwrittenIncidents: number;
  readonly unreadableLines: number;
}

export interface DiagnosticsStateSection {
  readonly database: DiagnosticsDatabaseSection;
  readonly onboardingCompleted: boolean | null;
  readonly themeMode: 'system' | 'light' | 'dark' | null;
  readonly reminder: DiagnosticsReminderSection;
  readonly backup: DiagnosticsBackupSection;
  readonly log: DiagnosticsLogSection;
}

export interface DiagnosticsDocument {
  readonly format: typeof DIAGNOSTICS_FORMAT;
  readonly formatVersion: typeof DIAGNOSTICS_FORMAT_VERSION;
  readonly generatedAt: string;
  readonly app: DiagnosticsAppSection;
  readonly device: DiagnosticsDeviceSection;
  readonly state: DiagnosticsStateSection;
  readonly incidents: readonly LogIncidentRecord[];
  readonly trace: readonly LogTraceRecord[];
  readonly limits: { readonly coverage: typeof DIAGNOSTICS_LIMIT_COVERAGE };
}

/** Strict golden schema for the diagnostics document. */
export const diagnosticsDocumentSchema = z.strictObject({
  format: z.literal(DIAGNOSTICS_FORMAT),
  formatVersion: z.literal(DIAGNOSTICS_FORMAT_VERSION),
  generatedAt: z.string().refine(isValidUtcTimestamp),
  app: z.strictObject({
    name: z.string().min(1),
    version: z.string().min(1),
    buildNumber: z.number().int().min(0),
    packageName: z.string().min(1),
    expoSdk: z.string().min(1),
    reactNative: z.string().min(1),
  }),
  device: z.strictObject({
    manufacturer: z.string(),
    model: z.string(),
    androidVersion: z.string(),
    apiLevel: z.number().int().min(0),
    timeZone: z.string(),
  }),
  state: z.strictObject({
    database: z.strictObject({
      status: z.enum(['ok', 'unavailable']),
      schemaVersion: z.number().int().min(0).nullable(),
      integrityCheck: z.enum(['ok', 'failed', 'unavailable']),
    }),
    onboardingCompleted: z.boolean().nullable(),
    themeMode: z.enum(['system', 'light', 'dark']).nullable(),
    reminder: z.strictObject({
      preferenceEnabled: z.boolean().nullable(),
      hour: z.number().int().min(0).max(23).nullable(),
      minute: z.number().int().min(0).max(59).nullable(),
      permissionStatus: z.enum(PERMISSION_STATUSES),
      scheduledCount: z.number().int().min(0).max(100).nullable(),
      matchingSchedule: z.boolean().nullable(),
    }),
    backup: z.strictObject({
      lastBackupAt: z.string().refine(isValidUtcTimestamp).nullable(),
      lastBackupFileName: z.string().nullable(),
      lastBackupAgeDays: z.number().int().min(0).nullable(),
      stale: z.boolean().nullable(),
    }),
    log: z.strictObject({
      writeStatus: z.enum(['ok', 'degraded']),
      readStatus: z.enum(['ok', 'partial']),
      filesPresent: z.number().int().min(0).max(10),
      unwrittenIncidents: z.number().int().min(0).max(1_000),
      unreadableLines: z.number().int().min(0).max(1_000_000),
    }),
  }),
  incidents: z.array(incidentRecordSchema).max(DIAGNOSTICS_MAX_INCIDENTS),
  trace: z.array(traceRecordSchema).max(DIAGNOSTICS_MAX_TRACE),
  limits: z.strictObject({ coverage: z.literal(DIAGNOSTICS_LIMIT_COVERAGE) }),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function safeText(value: unknown, fallback: string, maxLength: number): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(CONTROL_CHARS, '').trim();
  if (cleaned.length === 0) return fallback;
  return cleaned.slice(0, maxLength);
}

function safeInt(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

function readNow(now: () => Date): Date {
  try {
    const value = now();
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  } catch (_error) {
    return new Date();
  }
  return new Date();
}

async function notifyProbeFailure(probes: DiagnosticsProbes, name: ProbeName): Promise<void> {
  const emitTrace = probes.emitTrace;
  if (emitTrace === undefined) return;
  try {
    const correlationId = probes.newId !== undefined ? probes.newId() : DEFAULT_CORRELATION_ID;
    const context: SafeContext = {
      phase: 'list_probes',
      step: 'start',
      reason: 'unavailable',
      source: 'diagnostics',
      componentName: `diagnostics.probe.${name}`,
    };
    await emitTrace({
      operation: 'diagnostics.export',
      correlationId,
      event: 'step',
      outcome: 'failed',
      context,
    });
  } catch (_error) {
    return;
  }
}

async function runProbe<T>(
  probes: DiagnosticsProbes,
  name: ProbeName,
  probe: () => T | Promise<T>,
  fallback: T,
): Promise<{ readonly value: T; readonly failed: boolean }> {
  try {
    const value = await probe();
    return { value, failed: false };
  } catch (_error) {
    await notifyProbeFailure(probes, name);
    return { value: fallback, failed: true };
  }
}

function sanitizeApp(value: unknown): DiagnosticsAppSection {
  const record = isRecord(value) ? value : {};
  return {
    name: safeText(record.name, 'unknown', 80),
    version: safeText(record.version, 'unknown', 64),
    buildNumber: safeInt(record.buildNumber, 0, 0, 1_000_000_000),
    packageName: safeText(record.packageName, 'unknown', 120),
    expoSdk: safeText(record.expoSdk, 'unknown', 64),
    reactNative: safeText(record.reactNative, 'unknown', 64),
  };
}

function sanitizeDevice(value: unknown): DiagnosticsDeviceSection {
  const record = isRecord(value) ? value : {};
  return {
    manufacturer: safeText(record.manufacturer, 'unknown', 80),
    model: safeText(record.model, 'unknown', 80),
    androidVersion: safeText(record.androidVersion, 'unknown', 40),
    apiLevel: safeInt(record.apiLevel, 0, 0, 10_000),
    timeZone: safeText(record.timeZone, 'unknown', 80),
  };
}

function sanitizeDatabase(value: unknown): DiagnosticsDatabaseSection {
  const record = isRecord(value) ? value : {};
  const status = record.status === 'ok' ? 'ok' : 'unavailable';
  const schemaVersion =
    typeof record.schemaVersion === 'number' &&
    Number.isSafeInteger(record.schemaVersion) &&
    record.schemaVersion >= 0 &&
    record.schemaVersion <= 1_000_000
      ? record.schemaVersion
      : null;
  const integrityCheck =
    record.integrityCheck === 'ok' ||
    record.integrityCheck === 'failed' ||
    record.integrityCheck === 'unavailable'
      ? record.integrityCheck
      : 'unavailable';
  return { status, schemaVersion, integrityCheck };
}

interface SanitizedSettings {
  readonly readable: boolean;
  readonly onboardingCompleted: boolean | null;
  readonly themeMode: 'system' | 'light' | 'dark' | null;
  readonly reminderEnabled: boolean | null;
  readonly reminderHour: number | null;
  readonly reminderMinute: number | null;
  readonly lastBackupAt: string | null;
  readonly lastBackupFileName: string | null;
}

function sanitizeBackupFileName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(CONTROL_CHARS, '');
  if (cleaned.length === 0) return null;
  return Array.from(cleaned).slice(0, 255).join('');
}

function sanitizeSettings(value: unknown, probeFailed: boolean): SanitizedSettings {
  if (probeFailed || !isRecord(value)) {
    return {
      readable: false,
      onboardingCompleted: null,
      themeMode: null,
      reminderEnabled: null,
      reminderHour: null,
      reminderMinute: null,
      lastBackupAt: null,
      lastBackupFileName: null,
    };
  }
  const record = value;
  const themeMode =
    record.themeMode === 'system' || record.themeMode === 'light' || record.themeMode === 'dark'
      ? record.themeMode
      : null;
  const lastBackupAt =
    typeof record.lastBackupAt === 'string' && isValidUtcTimestamp(record.lastBackupAt)
      ? record.lastBackupAt
      : null;
  return {
    readable: true,
    onboardingCompleted:
      typeof record.onboardingCompleted === 'boolean' ? record.onboardingCompleted : null,
    themeMode,
    reminderEnabled: typeof record.reminderEnabled === 'boolean' ? record.reminderEnabled : null,
    reminderHour: safeIntOrNull(record.reminderHour, 0, 23),
    reminderMinute: safeIntOrNull(record.reminderMinute, 0, 59),
    lastBackupAt,
    lastBackupFileName:
      lastBackupAt === null ? null : sanitizeBackupFileName(record.lastBackupFileName),
  };
}

function safeIntOrNull(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
    ? value
    : null;
}

function buildBackupSection(
  settings: SanitizedSettings,
  timeZone: string,
  now: Date,
): DiagnosticsBackupSection {
  if (!settings.readable) {
    return {
      lastBackupAt: null,
      lastBackupFileName: null,
      lastBackupAgeDays: null,
      stale: null,
    };
  }
  if (settings.lastBackupAt === null) {
    return {
      lastBackupAt: null,
      lastBackupFileName: null,
      lastBackupAgeDays: null,
      stale: true,
    };
  }
  let ageDays: number | null;
  try {
    ageDays = ageInLocalDays(settings.lastBackupAt, now, timeZone);
  } catch (_error) {
    ageDays = null;
  }
  return {
    lastBackupAt: settings.lastBackupAt,
    lastBackupFileName: settings.lastBackupFileName,
    lastBackupAgeDays: ageDays,
    stale: ageDays === null ? null : isBackupStale(ageDays),
  };
}

function sanitizeReminder(
  value: unknown,
  failed: boolean,
  preferenceEnabled: boolean | null,
): DiagnosticsReminderSection {
  if (failed || !isRecord(value)) {
    return {
      preferenceEnabled,
      hour: null,
      minute: null,
      permissionStatus: 'unavailable',
      scheduledCount: null,
      matchingSchedule: null,
    };
  }
  const record = value;
  const rawPermission = record.permissionStatus;
  const permissionStatus: PermissionStatus =
    rawPermission === 'granted' ||
    rawPermission === 'denied' ||
    rawPermission === 'undetermined' ||
    rawPermission === 'unavailable'
      ? rawPermission
      : 'unavailable';
  const scheduledCount = safeIntOrNull(record.scheduledCount, 0, 100);
  let matchingSchedule =
    typeof record.matchingSchedule === 'boolean' ? record.matchingSchedule : null;
  if (preferenceEnabled === false && scheduledCount !== null) {
    matchingSchedule = scheduledCount === 0;
  }
  if (permissionStatus === 'unavailable') matchingSchedule = null;
  return {
    preferenceEnabled,
    hour: null,
    minute: null,
    permissionStatus,
    scheduledCount,
    matchingSchedule,
  };
}

interface SanitizedLogs {
  readonly log: DiagnosticsLogSection;
  readonly incidents: readonly LogIncidentRecord[];
  readonly traces: readonly LogTraceRecord[];
}

function compareTimestampAsc(a: string, b: string): number {
  return a.localeCompare(b);
}

function compareTimestampDesc(a: string, b: string): number {
  return b.localeCompare(a);
}

function sanitizeLogs(value: unknown, failed: boolean): SanitizedLogs {
  const fallbackLog: DiagnosticsLogSection = {
    writeStatus: 'degraded',
    readStatus: 'partial',
    filesPresent: 0,
    unwrittenIncidents: 0,
    unreadableLines: 0,
  };
  if (failed || !isRecord(value)) {
    return { log: fallbackLog, incidents: [], traces: [] };
  }
  const record = value;
  const rawIncidents = isUnknownArray(record.incidents) ? record.incidents : [];
  const rawTraces = isUnknownArray(record.traces) ? record.traces : [];

  let skipped = 0;
  const incidentById = new Map<string, LogIncidentRecord>();
  for (const raw of rawIncidents) {
    const parsed = parseIncidentRecordValue(raw);
    if (parsed === null) {
      skipped += 1;
      continue;
    }
    const existing = incidentById.get(parsed.incidentId);
    if (existing === undefined || parsed.occurredAt >= existing.occurredAt) {
      incidentById.set(parsed.incidentId, parsed);
    }
  }
  const incidents = [...incidentById.values()]
    .sort(
      (a, b) =>
        compareTimestampDesc(a.occurredAt, b.occurredAt) ||
        compareTimestampDesc(a.incidentId, b.incidentId),
    )
    .slice(0, DIAGNOSTICS_MAX_INCIDENTS);

  const indexedTraces: { readonly record: LogTraceRecord; readonly index: number }[] = [];
  let traceIndex = 0;
  for (const raw of rawTraces) {
    const parsed = parseTraceRecordValue(raw);
    if (parsed === null) {
      skipped += 1;
      continue;
    }
    indexedTraces.push({ record: parsed, index: traceIndex });
    traceIndex += 1;
  }
  indexedTraces.sort((a, b) => compareTimestampAsc(a.record.ts, b.record.ts) || a.index - b.index);
  const traces = indexedTraces
    .slice(Math.max(0, indexedTraces.length - DIAGNOSTICS_MAX_TRACE))
    .map((entry) => entry.record);

  const writeStatus = record.writeStatus === 'degraded' ? 'degraded' : 'ok';
  let readStatus: 'ok' | 'partial' = record.readStatus === 'partial' ? 'partial' : 'ok';
  if (skipped > 0) readStatus = 'partial';
  if (record.logAvailable === false) readStatus = 'partial';
  const baseUnreadable = safeInt(record.unreadableLines, 0, 0, 1_000_000);
  const unreadableLines = Math.min(1_000_000, baseUnreadable + skipped);
  return {
    log: {
      writeStatus,
      readStatus,
      filesPresent: safeInt(record.filesPresent, 0, 0, 10),
      unwrittenIncidents: safeInt(record.unwrittenIncidents, 0, 0, 1_000),
      unreadableLines,
    },
    incidents,
    traces,
  };
}

/** Build the diagnostics document from safe injected probes. */
export async function buildDiagnosticsDocument(
  probes: DiagnosticsProbes,
): Promise<DiagnosticsDocument> {
  const now = readNow(probes.now);

  const appProbe = await runProbe(probes, 'app', probes.app, {});
  const deviceProbe = await runProbe(probes, 'device', probes.device, {});
  const databaseProbe = await runProbe(probes, 'database', probes.database, {});
  const settingsProbe = await runProbe(probes, 'settings', probes.settings, {});
  const reminderProbe = await runProbe(probes, 'reminder', probes.reminder, {});
  const logsProbe = await runProbe(probes, 'logs', probes.logs, {});

  const app = sanitizeApp(appProbe.value);
  const device = sanitizeDevice(deviceProbe.value);
  const database = sanitizeDatabase(databaseProbe.value);
  const settings = sanitizeSettings(settingsProbe.value, settingsProbe.failed);
  const backup = buildBackupSection(settings, device.timeZone, now);
  const reminderBase = sanitizeReminder(
    reminderProbe.value,
    reminderProbe.failed,
    settings.reminderEnabled,
  );
  const reminder: DiagnosticsReminderSection = {
    preferenceEnabled: settings.reminderEnabled,
    hour: settings.reminderHour,
    minute: settings.reminderMinute,
    permissionStatus: reminderBase.permissionStatus,
    scheduledCount: reminderBase.scheduledCount,
    matchingSchedule: reminderBase.matchingSchedule,
  };
  const logs = sanitizeLogs(logsProbe.value, logsProbe.failed);

  return {
    format: DIAGNOSTICS_FORMAT,
    formatVersion: DIAGNOSTICS_FORMAT_VERSION,
    generatedAt: now.toISOString(),
    app,
    device,
    state: {
      database,
      onboardingCompleted: settings.onboardingCompleted,
      themeMode: settings.themeMode,
      reminder,
      backup,
      log: logs.log,
    },
    incidents: logs.incidents,
    trace: logs.traces,
    limits: { coverage: DIAGNOSTICS_LIMIT_COVERAGE },
  };
}

/** Pretty JSON with 2 spaces and trailing newline, UTF-8 without BOM. */
export function serializeDiagnosticsDocument(document: DiagnosticsDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

export interface DiagnosticsExportPayload {
  readonly fileName: string;
  readonly mimeType: typeof DIAGNOSTICS_MIME_TYPE;
  readonly content: string;
  readonly document: DiagnosticsDocument;
}

/** Build the complete diagnostics export payload for the Save As flow. */
export async function buildDiagnosticsExport(
  probes: DiagnosticsProbes,
): Promise<DiagnosticsExportPayload> {
  const document = await buildDiagnosticsDocument(probes);
  const instant = new Date(document.generatedAt);
  let fileName: string;
  try {
    fileName = diagnosticsFileName(instant, document.device.timeZone);
  } catch (_error) {
    fileName = diagnosticsFileName(instant, 'UTC');
  }
  return {
    fileName,
    mimeType: DIAGNOSTICS_MIME_TYPE,
    content: serializeDiagnosticsDocument(document),
    document,
  };
}
