/**
 * Diagnostic record types, safe-context allowlist, sanitizer rules, and stack
 * scrubbing (diagnostics spec §4, §4.3, §8). Pure TypeScript: no npm packages,
 * React Native, Expo, or database imports.
 */
import {
  IncidentCode,
  PERMISSION_STATUSES,
  SAFE_PHASES,
  SAFE_REASONS,
  SAFE_SOURCES,
  SAFE_STEPS,
  SAFE_TRIGGERS,
  type SafeContext,
  type SafePhase,
  type SafeReason,
  type SafeSource,
  type SafeStep,
  type SafeTrigger,
} from '@/domain/errors';

export const DIAGNOSTICS_FORMAT_VERSION = 1;
export const LOG_MAX_BYTES = 524_288;
export const LOG_FILE_COUNT = 3;
export const DIAGNOSTICS_MAX_INCIDENTS = 50;
export const DIAGNOSTICS_MAX_TRACE = 100;
export const UNWRITTEN_INCIDENT_LIMIT = 50;
export const UNWRITTEN_TRACE_LIMIT = 100;

export const LOG_RECORD_VERSION = 1 as const;

/** Operation names used in traces and incidents (diagnostics spec §8). */
export const OPERATION_NAMES = [
  'app.startup',
  'db.open',
  'db.migrate',
  'db.integrity_check',
  'db.query',
  'db.write',
  'onboarding.complete',
  'settings.update',
  'reminder.state',
  'reminder.reconcile',
  'reminder.permission',
  'reminder.schedule',
  'reminder.cancel',
  'reminder.response',
  'notification.settings.open',
  'entry.create',
  'entry.update',
  'entry.delete',
  'category.create',
  'category.update',
  'category.archive',
  'category.restore',
  'category.delete',
  'budget.set',
  'budget.remove',
  'backup.export',
  'backup.restore.preview',
  'backup.restore',
  'csv.export',
  'diagnostics.export',
  'font.load',
  'log.write',
  'log.rotate',
  'log.read',
  'global.uncaught',
  'global.unhandled_rejection',
  'react.render',
  'capture.getSettings',
  'capture.saveWatchedApps',
  'capture.syncConfig',
  'capture.listInstalledApps',
  'capture.takeCapture',
  'capture.consumeServiceFailures',
] as const;

export type OperationName = (typeof OPERATION_NAMES)[number];

const OPERATION_NAME_SET: ReadonlySet<string> = new Set<string>(OPERATION_NAMES);

export function isOperationName(value: unknown): value is OperationName {
  return typeof value === 'string' && OPERATION_NAME_SET.has(value);
}

export const TRACE_EVENTS = ['operation', 'step', 'log.recovered'] as const;
export type TraceEvent = (typeof TRACE_EVENTS)[number];

export const TRACE_OUTCOMES = ['ok', 'failed', 'cancelled', 'info'] as const;
export type TraceOutcome = (typeof TRACE_OUTCOMES)[number];

export interface LogTraceRecord {
  readonly v: 1;
  readonly kind: 'trace';
  readonly ts: string;
  readonly operation: OperationName;
  readonly correlationId: string;
  readonly event: TraceEvent;
  readonly outcome: TraceOutcome;
  readonly durationMs?: number | undefined;
  readonly context: SafeContext;
}

export interface LogIncidentRecord {
  readonly v: 1;
  readonly kind: 'incident';
  readonly incidentId: string;
  readonly occurredAt: string;
  readonly code: IncidentCode;
  readonly operation: OperationName;
  readonly correlationId: string;
  readonly severity: 'error';
  readonly summary: string;
  readonly errorName: string;
  readonly stackFrames: readonly string[];
  readonly context: SafeContext;
  readonly appVersion: string;
  readonly buildNumber: number;
  readonly androidApiLevel: number;
}

export type LogRecord = LogTraceRecord | LogIncidentRecord;

/** Safe-context validation patterns (diagnostics spec §4.3). */
export const SAFE_CONTEXT_PATH_PATTERN = /^data\.[A-Za-z0-9_.\[\]]{1,140}$/;
export const SAFE_CONTEXT_SQLITE_MESSAGE_PATTERN = /^[A-Za-z0-9_ .,:()\[\]+\-]{0,200}$/;
export const SAFE_CONTEXT_CODE_PATTERN = /^[A-Za-z0-9_.\-]{1,60}$/;
export const COMPONENT_NAME_PATTERN = /^[A-Za-z0-9_.\-]{1,80}$/;
export const ERROR_NAME_PATTERN = /^[A-Za-z0-9_]{1,60}$/;

export const MAX_STACK_FRAMES = 40;
export const MAX_STACK_FRAME_LENGTH = 300;

export const SAFE_CONTEXT_KEYS = [
  'phase',
  'step',
  'reason',
  'path',
  'fileSizeBytes',
  'formatVersion',
  'expectedFormatVersion',
  'schemaVersion',
  'expectedSchemaVersion',
  'expectedCount',
  'actualCount',
  'scheduledCount',
  'matchingSchedule',
  'sqliteCode',
  'sqliteMessage',
  'systemErrorCode',
  'permissionStatus',
  'source',
  'trigger',
  'componentName',
  'unreadableLines',
  'unwrittenIncidents',
  'logFiles',
  'retryable',
] as const;

export type SafeContextKey = (typeof SAFE_CONTEXT_KEYS)[number];

const SAFE_CONTEXT_KEY_SET: ReadonlySet<string> = new Set<string>(SAFE_CONTEXT_KEYS);

export function isSafeContextKey(value: string): value is SafeContextKey {
  return SAFE_CONTEXT_KEY_SET.has(value);
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function isStringMatching(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

export function isSafePhaseValue(value: unknown): value is SafePhase {
  return isOneOf(value, SAFE_PHASES);
}

export function isSafeStepValue(value: unknown): value is SafeStep {
  return isOneOf(value, SAFE_STEPS);
}

export function isSafeReasonValue(value: unknown): value is SafeReason {
  return isOneOf(value, SAFE_REASONS);
}

export function isSafeSourceValue(value: unknown): value is SafeSource {
  return isOneOf(value, SAFE_SOURCES);
}

export function isSafeTriggerValue(value: unknown): value is SafeTrigger {
  return isOneOf(value, SAFE_TRIGGERS);
}

/** Validate one allowlisted key's value against the diagnostics spec table. */
export function isValidSafeContextValue(key: SafeContextKey, value: unknown): boolean {
  switch (key) {
    case 'phase':
      return isSafePhaseValue(value);
    case 'step':
      return isSafeStepValue(value);
    case 'reason':
      return isSafeReasonValue(value);
    case 'path':
      return isStringMatching(value, SAFE_CONTEXT_PATH_PATTERN);
    case 'fileSizeBytes':
      return isIntegerInRange(value, 0, 1_000_000_000);
    case 'formatVersion':
      return isIntegerInRange(value, -1, 1_000_000);
    case 'expectedFormatVersion':
    case 'expectedSchemaVersion':
      return isIntegerInRange(value, 1, 1_000_000);
    case 'schemaVersion':
      return isIntegerInRange(value, 0, 1_000_000);
    case 'expectedCount':
    case 'actualCount':
    case 'unreadableLines':
      return isIntegerInRange(value, 0, 1_000_000);
    case 'scheduledCount':
      return isIntegerInRange(value, 0, 100);
    case 'matchingSchedule':
    case 'retryable':
      return typeof value === 'boolean';
    case 'sqliteCode':
      return isIntegerInRange(value, -1_000_000, 1_000_000);
    case 'sqliteMessage':
      return isStringMatching(value, SAFE_CONTEXT_SQLITE_MESSAGE_PATTERN);
    case 'systemErrorCode':
      return isStringMatching(value, SAFE_CONTEXT_CODE_PATTERN);
    case 'permissionStatus':
      return isOneOf(value, PERMISSION_STATUSES);
    case 'source':
      return isSafeSourceValue(value);
    case 'trigger':
      return isSafeTriggerValue(value);
    case 'componentName':
      return isStringMatching(value, COMPONENT_NAME_PATTERN);
    case 'unwrittenIncidents':
      return isIntegerInRange(value, 0, 1_000);
    case 'logFiles':
      return isIntegerInRange(value, 0, 10);
  }
}

export interface ContextSanitizationResult {
  readonly context: SafeContext;
  readonly droppedKeys: readonly string[];
}

type MutableSafeContext = {
  -readonly [K in keyof SafeContext]: SafeContext[K];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Sanitize an unknown context object: keep only allowlisted keys whose values
 * pass their rule, drop everything else, and report dropped keys for tests and
 * development. Never throws.
 */
export function sanitizeContextWithReport(input: unknown): ContextSanitizationResult {
  try {
    if (!isRecord(input)) return { context: {}, droppedKeys: [] };
    const context: MutableSafeContext = {};
    const droppedKeys: string[] = [];

    for (const key of SAFE_CONTEXT_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
      const value = input[key];
      if (!isValidSafeContextValue(key, value)) {
        droppedKeys.push(key);
        continue;
      }
      switch (key) {
        case 'phase':
          context.phase = value as SafePhase;
          break;
        case 'step':
          context.step = value as SafeStep;
          break;
        case 'reason':
          context.reason = value as SafeReason;
          break;
        case 'path':
          context.path = value as string;
          break;
        case 'fileSizeBytes':
          context.fileSizeBytes = value as number;
          break;
        case 'formatVersion':
          context.formatVersion = value as number;
          break;
        case 'expectedFormatVersion':
          context.expectedFormatVersion = value as number;
          break;
        case 'schemaVersion':
          context.schemaVersion = value as number;
          break;
        case 'expectedSchemaVersion':
          context.expectedSchemaVersion = value as number;
          break;
        case 'expectedCount':
          context.expectedCount = value as number;
          break;
        case 'actualCount':
          context.actualCount = value as number;
          break;
        case 'scheduledCount':
          context.scheduledCount = value as number;
          break;
        case 'matchingSchedule':
          context.matchingSchedule = value as boolean;
          break;
        case 'sqliteCode':
          context.sqliteCode = value as number;
          break;
        case 'sqliteMessage':
          context.sqliteMessage = value as string;
          break;
        case 'systemErrorCode':
          context.systemErrorCode = value as string;
          break;
        case 'permissionStatus':
          context.permissionStatus = value as NonNullable<SafeContext['permissionStatus']>;
          break;
        case 'source':
          context.source = value as SafeSource;
          break;
        case 'trigger':
          context.trigger = value as SafeTrigger;
          break;
        case 'componentName':
          context.componentName = value as string;
          break;
        case 'unreadableLines':
          context.unreadableLines = value as number;
          break;
        case 'unwrittenIncidents':
          context.unwrittenIncidents = value as number;
          break;
        case 'logFiles':
          context.logFiles = value as number;
          break;
        case 'retryable':
          context.retryable = value as boolean;
          break;
      }
    }

    for (const key of Object.keys(input)) {
      if (!SAFE_CONTEXT_KEY_SET.has(key)) droppedKeys.push(key);
    }
    return { context, droppedKeys };
  } catch (_error) {
    return { context: {}, droppedKeys: [] };
  }
}

/** Sanitize an unknown context object to the allowlisted safe shape. Never throws. */
export function sanitizeContext(input: unknown): SafeContext {
  return sanitizeContextWithReport(input).context;
}

/** Sanitize an error constructor name: letters/digits/underscore, max 60, else "Error". */
export function sanitizeErrorName(value: unknown): string {
  if (typeof value === 'string' && ERROR_NAME_PATTERN.test(value)) return value;
  return 'Error';
}

export function extractErrorName(error: unknown): string {
  try {
    if (error instanceof Error) {
      const name = error.name;
      if (typeof name === 'string' && ERROR_NAME_PATTERN.test(name)) return name;
      return sanitizeErrorName(error.constructor.name);
    }
    if (isRecord(error) && typeof error.name === 'string') return sanitizeErrorName(error.name);
    return 'Error';
  } catch (_error) {
    return 'Error';
  }
}

/** Return the raw stack string of an error-like value if present. */
export function readErrorStack(error: unknown): string | undefined {
  try {
    if (error instanceof Error && typeof error.stack === 'string') return error.stack;
    if (isRecord(error) && typeof error.stack === 'string') return error.stack;
    return undefined;
  } catch (_error) {
    return undefined;
  }
}

const CONTROL_CHARS_PATTERN = /[\u0000-\u001F\u007F-\u009F]/gu;

/**
 * Filter a raw stack into safe frame lines: drop the first message line, keep
 * lines beginning with `at `, remove control characters, truncate to 300
 * characters, and cap at 40 frames.
 */
export function scrubStack(stack: unknown): string[] {
  if (typeof stack !== 'string') return [];
  const lines = stack.split(/\r?\n/);
  if (lines.length <= 1) return [];
  const frames: string[] = [];
  for (let index = 1; index < lines.length && frames.length < MAX_STACK_FRAMES; index += 1) {
    const line = lines[index];
    if (line === undefined) continue;
    const cleaned = line.replace(CONTROL_CHARS_PATTERN, '').trim();
    if (!cleaned.startsWith('at ')) continue;
    frames.push(cleaned.slice(0, MAX_STACK_FRAME_LENGTH));
  }
  return frames;
}

/** Scrub a stack directly from an error-like value. */
export function extractStackTrace(error: unknown): string[] {
  return scrubStack(readErrorStack(error));
}

export function isLogIncidentCode(value: unknown): value is IncidentCode {
  return isOneOf(value, Object.values(IncidentCode));
}
