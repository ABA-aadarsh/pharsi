/**
 * Diagnostics logger core: strict Zod record schemas, rotation decisions,
 * serialized write queue, in-memory fallback buffers, health state, recovery
 * flush, and merged reading (diagnostics spec §4, §4.4; architecture §7).
 *
 * No Expo, React Native, or database imports. Storage is injected through the
 * `LogStorage` interface; a production file sink lives in `src/platform`.
 */
import { z } from 'zod';
import { err, ok, type Result } from '@/domain/result';
import {
  IncidentCode,
  PERMISSION_STATUSES,
  SAFE_PHASES,
  SAFE_REASONS,
  SAFE_SOURCES,
  SAFE_STEPS,
  SAFE_TRIGGERS,
} from '@/domain/errors';
import { isUuidV4, isValidUtcTimestamp } from '@/domain/validation';
import {
  ERROR_NAME_PATTERN,
  LOG_FILE_COUNT,
  LOG_MAX_BYTES,
  LOG_RECORD_VERSION,
  MAX_STACK_FRAMES,
  MAX_STACK_FRAME_LENGTH,
  OPERATION_NAMES,
  SAFE_CONTEXT_CODE_PATTERN,
  SAFE_CONTEXT_PATH_PATTERN,
  SAFE_CONTEXT_SQLITE_MESSAGE_PATTERN,
  COMPONENT_NAME_PATTERN,
  UNWRITTEN_INCIDENT_LIMIT,
  UNWRITTEN_TRACE_LIMIT,
  extractErrorName,
  readErrorStack,
  sanitizeContext,
  sanitizeErrorName,
  scrubStack,
  type LogIncidentRecord,
  type LogTraceRecord,
  type OperationName,
  type TraceEvent,
  type TraceOutcome,
} from '@/domain/diagnostics';
import { getIncidentTechnicalSummary } from '@/copy/presenters';

export const LOG_FILE_NAMES = {
  0: 'diagnostics.0.jsonl',
  1: 'diagnostics.1.jsonl',
  2: 'diagnostics.2.jsonl',
} as const;

export type LogFileIndex = 0 | 1 | 2;

export function logFileName(index: LogFileIndex): string {
  return LOG_FILE_NAMES[index];
}

/** Injected log file storage (implemented by the Phase 4 platform sink/fakes). */
export interface LogStorage {
  exists(file: LogFileIndex): Promise<boolean>;
  size(file: LogFileIndex): Promise<number>;
  append(file: LogFileIndex, text: string): Promise<void>;
  read(file: LogFileIndex): Promise<string | null>;
  rename(from: LogFileIndex, to: LogFileIndex): Promise<void>;
  delete(file: LogFileIndex): Promise<void>;
}

export interface LogFailure {
  readonly reason: 'write_failed' | 'invalid_record';
  readonly message: string;
  readonly record?: LogTraceRecord | LogIncidentRecord | undefined;
}

export interface TraceInput {
  readonly operation: OperationName;
  readonly correlationId: string;
  readonly event: TraceEvent;
  readonly outcome: TraceOutcome;
  readonly durationMs?: number | undefined;
  readonly context?: unknown;
}

export interface IncidentInput {
  readonly incidentId: string;
  readonly correlationId: string;
  readonly code: IncidentCode;
  readonly operation: OperationName;
  readonly summary: string;
  readonly errorName?: string | undefined;
  readonly stack?: string | undefined;
  readonly context?: unknown;
}

export interface LoggerOptions {
  readonly storage: LogStorage;
  readonly now: () => Date;
  readonly newId: () => string;
  readonly appVersion: string;
  readonly buildNumber: number;
  readonly androidApiLevel: number;
  readonly onFirstDegraded?: (incident: LogIncidentRecord) => void;
}

export interface LoggerHealth {
  readonly writeStatus: 'ok' | 'degraded';
  readonly readStatus: 'ok' | 'partial';
  readonly filesPresent: number;
  readonly unwrittenIncidents: number;
  readonly unwrittenTraces: number;
  readonly unreadableLines: number;
  readonly failureCount: number;
  readonly droppedUnwritten: number;
}

export interface LogReadResult {
  readonly incidents: readonly LogIncidentRecord[];
  readonly traces: readonly LogTraceRecord[];
  readonly writeStatus: 'ok' | 'degraded';
  readonly readStatus: 'ok' | 'partial';
  readonly filesPresent: number;
  readonly unwrittenIncidents: number;
  readonly unwrittenTraces: number;
  readonly unreadableLines: number;
  readonly droppedUnwritten: number;
  readonly logAvailable: boolean;
}

const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/u;
const WRITE_FAILED_MESSAGE = 'Diagnostic log write failed.';
const INVALID_RECORD_MESSAGE = 'Invalid diagnostic log record.';
const READ_ORDER: readonly LogFileIndex[] = [2, 1, 0];
const READ_SETTLE_TIMEOUT_MS = 1_000;

const safeContextSchema = z.strictObject({
  phase: z.enum(SAFE_PHASES).optional(),
  step: z.enum(SAFE_STEPS).optional(),
  reason: z.enum(SAFE_REASONS).optional(),
  path: z.string().regex(SAFE_CONTEXT_PATH_PATTERN).optional(),
  fileSizeBytes: z.number().int().min(0).max(1_000_000_000).optional(),
  formatVersion: z.number().int().min(-1).max(1_000_000).optional(),
  expectedFormatVersion: z.number().int().min(1).max(1_000_000).optional(),
  schemaVersion: z.number().int().min(0).max(1_000_000).optional(),
  expectedSchemaVersion: z.number().int().min(1).max(1_000_000).optional(),
  expectedCount: z.number().int().min(0).max(1_000_000).optional(),
  actualCount: z.number().int().min(0).max(1_000_000).optional(),
  scheduledCount: z.number().int().min(0).max(100).optional(),
  matchingSchedule: z.boolean().optional(),
  sqliteCode: z.number().int().min(-1_000_000).max(1_000_000).optional(),
  sqliteMessage: z.string().regex(SAFE_CONTEXT_SQLITE_MESSAGE_PATTERN).optional(),
  systemErrorCode: z.string().regex(SAFE_CONTEXT_CODE_PATTERN).optional(),
  permissionStatus: z.enum(PERMISSION_STATUSES).optional(),
  source: z.enum(SAFE_SOURCES).optional(),
  trigger: z.enum(SAFE_TRIGGERS).optional(),
  componentName: z.string().regex(COMPONENT_NAME_PATTERN).optional(),
  unreadableLines: z.number().int().min(0).max(1_000_000).optional(),
  unwrittenIncidents: z.number().int().min(0).max(1_000).optional(),
  logFiles: z.number().int().min(0).max(10).optional(),
  retryable: z.boolean().optional(),
});

const uuidSchema = z.string().refine(isUuidV4, 'Invalid UUID v4');
const timestampSchema = z.string().refine(isValidUtcTimestamp, 'Invalid UTC timestamp');

export const traceRecordSchema = z
  .strictObject({
    v: z.literal(LOG_RECORD_VERSION),
    kind: z.literal('trace'),
    ts: timestampSchema,
    operation: z.enum(OPERATION_NAMES),
    correlationId: uuidSchema,
    event: z.enum(['operation', 'step', 'log.recovered']),
    outcome: z.enum(['ok', 'failed', 'cancelled', 'info']),
    durationMs: z.number().int().min(0).optional(),
    context: safeContextSchema,
  })
  .superRefine((record, ctx) => {
    if (record.event === 'operation') {
      if (record.durationMs === undefined) {
        ctx.addIssue({ code: 'custom', path: ['durationMs'], message: 'durationMs is required' });
      }
    } else if (record.durationMs !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['durationMs'],
        message: 'durationMs is only allowed for operation events',
      });
    }
    if (record.event === 'step' && record.context.step === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['context', 'step'],
        message: 'step context is required',
      });
    }
    if (
      record.event === 'log.recovered' &&
      (record.operation !== 'log.write' || record.outcome !== 'ok')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['event'],
        message: 'log.recovered must be log.write with outcome ok',
      });
    }
  });

const incidentRecordSchema = z.strictObject({
  v: z.literal(LOG_RECORD_VERSION),
  kind: z.literal('incident'),
  incidentId: uuidSchema,
  occurredAt: timestampSchema,
  code: z.enum(IncidentCode),
  operation: z.enum(OPERATION_NAMES),
  correlationId: uuidSchema,
  severity: z.literal('error'),
  summary: z
    .string()
    .min(1)
    .max(500)
    .refine((value) => !CONTROL_CHARS.test(value), 'Control characters are not allowed'),
  errorName: z.string().regex(ERROR_NAME_PATTERN),
  stackFrames: z
    .array(
      z
        .string()
        .max(MAX_STACK_FRAME_LENGTH)
        .refine((value) => !CONTROL_CHARS.test(value), 'Control characters are not allowed')
        .refine((value) => value.startsWith('at '), 'Stack frame must start with at '),
    )
    .max(MAX_STACK_FRAMES),
  context: safeContextSchema,
  appVersion: z
    .string()
    .min(1)
    .max(64)
    .refine((value) => !CONTROL_CHARS.test(value), 'Control characters are not allowed'),
  buildNumber: z.number().int().min(0),
  androidApiLevel: z.number().int().min(0).max(10_000),
});

export type ParsedTraceRecord = z.infer<typeof traceRecordSchema>;
export type ParsedIncidentRecord = z.infer<typeof incidentRecordSchema>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** UTF-8 byte length of a string (for exact rotation boundary decisions). */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = index + 1 < text.length ? text.charCodeAt(index + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** Compact JSON line including terminating newline. */
export function encodeLogLine(record: LogTraceRecord | LogIncidentRecord): string {
  return `${JSON.stringify(record)}\n`;
}

function normalizeTraceRecord(data: ParsedTraceRecord): LogTraceRecord {
  return {
    v: LOG_RECORD_VERSION,
    kind: 'trace',
    ts: data.ts,
    operation: data.operation,
    correlationId: data.correlationId,
    event: data.event,
    outcome: data.outcome,
    ...(data.durationMs !== undefined ? { durationMs: data.durationMs } : {}),
    context: sanitizeContext(data.context),
  };
}

function normalizeIncidentRecord(data: ParsedIncidentRecord): LogIncidentRecord {
  return {
    v: LOG_RECORD_VERSION,
    kind: 'incident',
    incidentId: data.incidentId,
    occurredAt: data.occurredAt,
    code: data.code,
    operation: data.operation,
    correlationId: data.correlationId,
    severity: 'error',
    summary: data.summary,
    errorName: data.errorName,
    stackFrames: [...data.stackFrames],
    context: sanitizeContext(data.context),
    appVersion: data.appVersion,
    buildNumber: data.buildNumber,
    androidApiLevel: data.androidApiLevel,
  };
}

function parseLogLine(line: string): LogTraceRecord | LogIncidentRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch (_error) {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed.kind === 'trace') return parseTraceRecordValue(parsed);
  if (parsed.kind === 'incident') return parseIncidentRecordValue(parsed);
  return null;
}

/** Validate and normalize one trace record candidate with the strict schema. */
export function parseTraceRecordValue(value: unknown): LogTraceRecord | null {
  const result = traceRecordSchema.safeParse(value);
  return result.success ? normalizeTraceRecord(result.data) : null;
}

/** Validate and normalize one incident record candidate with the strict schema. */
export function parseIncidentRecordValue(value: unknown): LogIncidentRecord | null {
  const result = incidentRecordSchema.safeParse(value);
  return result.success ? normalizeIncidentRecord(result.data) : null;
}

function splitLogLines(content: string): readonly string[] {
  if (content.length === 0) return [];
  const lines = content.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

type NewEntry =
  | { readonly kind: 'trace'; readonly record: LogTraceRecord; readonly synthetic?: boolean }
  | { readonly kind: 'incident'; readonly record: LogIncidentRecord; readonly synthetic?: boolean };

type BufferedEntry =
  | {
      readonly kind: 'trace';
      readonly record: LogTraceRecord;
      readonly seq: number;
      readonly synthetic: boolean;
    }
  | {
      readonly kind: 'incident';
      readonly record: LogIncidentRecord;
      readonly seq: number;
      readonly synthetic: boolean;
    };

function compareTimestampsDesc(a: string, b: string): number {
  return b.localeCompare(a);
}

async function waitForSettled(promise: Promise<void>, timeoutMs: number): Promise<void> {
  if (timeoutMs <= 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      promise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export class Logger {
  private readonly storage: LogStorage;
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly appVersion: string;
  private readonly buildNumber: number;
  private readonly androidApiLevel: number;
  private readonly onFirstDegraded: ((incident: LogIncidentRecord) => void) | undefined;

  private buffer: BufferedEntry[] = [];
  private nextSeq = 1;
  private writeStatus: 'ok' | 'degraded' = 'ok';
  private readStatus: 'ok' | 'partial' = 'ok';
  private filesPresent = 0;
  private unreadableLines = 0;
  private failureCount = 0;
  private droppedUnwritten = 0;
  private syntheticEmitted = false;
  private tail: Promise<void> = Promise.resolve();

  constructor(options: LoggerOptions) {
    this.storage = options.storage;
    this.now = options.now;
    this.newId = options.newId;
    this.appVersion = options.appVersion;
    this.buildNumber = options.buildNumber;
    this.androidApiLevel = options.androidApiLevel;
    this.onFirstDegraded = options.onFirstDegraded;
  }

  private enqueueTask<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(() => task());
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private buildTraceRecordInternal(input: TraceInput): LogTraceRecord | null {
    const context = sanitizeContext(input.context);
    const candidate: LogTraceRecord = {
      v: LOG_RECORD_VERSION,
      kind: 'trace',
      ts: this.now().toISOString(),
      operation: input.operation,
      correlationId: input.correlationId,
      event: input.event,
      outcome: input.outcome,
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
      context,
    };
    const parsed = traceRecordSchema.safeParse(candidate);
    return parsed.success ? normalizeTraceRecord(parsed.data) : null;
  }

  private buildIncidentRecordInternal(input: IncidentInput): LogIncidentRecord | null {
    const candidate: LogIncidentRecord = {
      v: LOG_RECORD_VERSION,
      kind: 'incident',
      incidentId: input.incidentId,
      occurredAt: this.now().toISOString(),
      code: input.code,
      operation: input.operation,
      correlationId: input.correlationId,
      severity: 'error',
      summary: input.summary,
      errorName: sanitizeErrorName(input.errorName),
      stackFrames: scrubStack(input.stack),
      context: sanitizeContext(input.context),
      appVersion: this.appVersion,
      buildNumber: this.buildNumber,
      androidApiLevel: this.androidApiLevel,
    };
    const parsed = incidentRecordSchema.safeParse(candidate);
    return parsed.success ? normalizeIncidentRecord(parsed.data) : null;
  }

  private bufferEntry(entry: NewEntry): BufferedEntry {
    const seq = this.nextSeq;
    this.nextSeq += 1;
    const buffered: BufferedEntry =
      entry.kind === 'trace'
        ? { kind: 'trace', record: entry.record, seq, synthetic: entry.synthetic === true }
        : {
            kind: 'incident',
            record: entry.record,
            seq,
            synthetic: entry.synthetic === true,
          };
    this.buffer.push(buffered);
    this.trimBuffer();
    return buffered;
  }

  private trimBuffer(): void {
    for (const kind of ['trace', 'incident'] as const) {
      const limit = kind === 'trace' ? UNWRITTEN_TRACE_LIMIT : UNWRITTEN_INCIDENT_LIMIT;
      let count = this.buffer.filter((entry) => entry.kind === kind).length;
      while (count > limit) {
        const index = this.buffer.findIndex((entry) => entry.kind === kind);
        if (index === -1) break;
        this.buffer.splice(index, 1);
        this.droppedUnwritten += 1;
        count -= 1;
      }
    }
  }

  private isBuffered(seq: number): boolean {
    return this.buffer.some((entry) => entry.seq === seq);
  }

  private removeBuffered(seq: number): void {
    const index = this.buffer.findIndex((entry) => entry.seq === seq);
    if (index >= 0) this.buffer.splice(index, 1);
  }

  private flushOrder(): readonly BufferedEntry[] {
    const synthetic: BufferedEntry[] = [];
    const rest: BufferedEntry[] = [];
    for (const entry of this.buffer) {
      if (entry.kind === 'incident' && entry.synthetic) synthetic.push(entry);
      else rest.push(entry);
    }
    synthetic.sort((a, b) => a.seq - b.seq);
    rest.sort((a, b) => a.seq - b.seq);
    return [...synthetic, ...rest];
  }

  private countEntries(): { incidents: number; traces: number } {
    let incidents = 0;
    let traces = 0;
    for (const entry of this.buffer) {
      if (entry.kind === 'incident') incidents += 1;
      else traces += 1;
    }
    return { incidents, traces };
  }

  private createSyntheticIncident(error: unknown): LogIncidentRecord | null {
    try {
      return this.buildIncidentRecordInternal({
        incidentId: this.newId(),
        correlationId: this.newId(),
        code: IncidentCode.LOG_WRITE_FAILED,
        operation: 'log.write',
        summary: getIncidentTechnicalSummary(IncidentCode.LOG_WRITE_FAILED),
        errorName: extractErrorName(error),
        stack: readErrorStack(error),
        context: { phase: 'write' },
      });
    } catch (_error) {
      return null;
    }
  }

  private handleFailure(error: unknown): void {
    this.failureCount += 1;
    this.writeStatus = 'degraded';
    if (this.syntheticEmitted) return;
    this.syntheticEmitted = true;
    const synthetic = this.createSyntheticIncident(error);
    if (synthetic === null) return;
    this.bufferEntry({ kind: 'incident', record: synthetic, synthetic: true });
    const callback = this.onFirstDegraded;
    if (callback !== undefined) {
      try {
        callback(synthetic);
      } catch (_notifyError) {
        return;
      }
    }
  }

  private async rotateFiles(): Promise<void> {
    if (await this.storage.exists(2)) await this.storage.delete(2);
    if (await this.storage.exists(1)) await this.storage.rename(1, 2);
    if (await this.storage.exists(0)) await this.storage.rename(0, 1);
  }

  private async appendRecordToDisk(record: LogTraceRecord | LogIncidentRecord): Promise<void> {
    const line = encodeLogLine(record);
    const lineBytes = utf8ByteLength(line);
    const currentSize = await this.storage.size(0);
    if (currentSize + lineBytes > LOG_MAX_BYTES) {
      await this.rotateFiles();
    }
    await this.storage.append(0, line);
  }

  private async tryRecover(): Promise<boolean> {
    const ordered = this.flushOrder();
    for (const entry of ordered) {
      try {
        await this.appendRecordToDisk(entry.record);
        this.removeBuffered(entry.seq);
      } catch (error) {
        this.handleFailure(error);
        return false;
      }
    }
    let recoveryRecord: LogTraceRecord | null;
    try {
      recoveryRecord = this.buildTraceRecordInternal({
        operation: 'log.write',
        correlationId: this.newId(),
        event: 'log.recovered',
        outcome: 'ok',
        context: {},
      });
    } catch (error) {
      this.handleFailure(error);
      return false;
    }
    if (recoveryRecord === null) {
      this.failureCount += 1;
      return false;
    }
    try {
      await this.appendRecordToDisk(recoveryRecord);
    } catch (error) {
      this.handleFailure(error);
      return false;
    }
    this.buffer = [];
    this.writeStatus = 'ok';
    return true;
  }

  private async processRecord(entry: NewEntry): Promise<Result<void, LogFailure>> {
    if (this.writeStatus === 'degraded') {
      const buffered = this.bufferEntry(entry);
      const recovered = await this.tryRecover();
      if (recovered && !this.isBuffered(buffered.seq)) return ok(undefined);
      return err({ reason: 'write_failed', message: WRITE_FAILED_MESSAGE });
    }
    try {
      await this.appendRecordToDisk(entry.record);
      return ok(undefined);
    } catch (error) {
      this.bufferEntry(entry);
      this.handleFailure(error);
      return err({ reason: 'write_failed', message: WRITE_FAILED_MESSAGE });
    }
  }

  /** Emit a trace record. Never throws; returns a Result for callers. */
  async emitTrace(input: TraceInput): Promise<Result<LogTraceRecord, LogFailure>> {
    try {
      const record = this.buildTraceRecordInternal(input);
      if (record === null) {
        return err({ reason: 'invalid_record', message: INVALID_RECORD_MESSAGE });
      }
      const result = await this.enqueueTask(() => this.processRecord({ kind: 'trace', record }));
      if (!result.ok) return err({ ...result.error, record });
      return ok(record);
    } catch (_error) {
      return err({ reason: 'write_failed', message: WRITE_FAILED_MESSAGE });
    }
  }

  /** Record an incident. Never throws; returns a Result for callers. */
  async recordIncident(input: IncidentInput): Promise<Result<LogIncidentRecord, LogFailure>> {
    try {
      const record = this.buildIncidentRecordInternal(input);
      if (record === null) {
        return err({ reason: 'invalid_record', message: INVALID_RECORD_MESSAGE });
      }
      const result = await this.enqueueTask(() => this.processRecord({ kind: 'incident', record }));
      if (!result.ok) return err({ ...result.error, record });
      return ok(record);
    } catch (_error) {
      return err({ reason: 'write_failed', message: WRITE_FAILED_MESSAGE });
    }
  }

  getHealth(): LoggerHealth {
    const counts = this.countEntries();
    return {
      writeStatus: this.writeStatus,
      readStatus: this.readStatus,
      filesPresent: this.filesPresent,
      unwrittenIncidents: counts.incidents,
      unwrittenTraces: counts.traces,
      unreadableLines: this.unreadableLines,
      failureCount: this.failureCount,
      droppedUnwritten: this.droppedUnwritten,
    };
  }

  /** Wait (bounded) for queued writes to settle before collecting logs. */
  async flushPending(timeoutMs = READ_SETTLE_TIMEOUT_MS): Promise<void> {
    await waitForSettled(this.tail, timeoutMs);
  }

  private mergeBufferedEntries(
    entries: readonly BufferedEntry[],
    incidentMap: Map<string, LogIncidentRecord>,
    traces: LogTraceRecord[],
  ): void {
    const ordered = [...entries].sort((a, b) => a.seq - b.seq);
    for (const entry of ordered) {
      if (entry.kind === 'incident') incidentMap.set(entry.record.incidentId, entry.record);
      else traces.push(entry.record);
    }
  }

  private async recordLogReadFailure(incidentMap: Map<string, LogIncidentRecord>): Promise<void> {
    try {
      const input: IncidentInput = {
        incidentId: this.newId(),
        correlationId: this.newId(),
        code: IncidentCode.LOG_READ_FAILED,
        operation: 'log.read',
        summary: getIncidentTechnicalSummary(IncidentCode.LOG_READ_FAILED),
        errorName: 'Error',
        context: { phase: 'read_logs', reason: 'unavailable' },
      };
      const result = await this.recordIncident(input);
      if (result.ok) {
        incidentMap.set(result.value.incidentId, result.value);
      } else if (result.error.record !== undefined && result.error.record.kind === 'incident') {
        incidentMap.set(result.error.record.incidentId, result.error.record);
      }
    } catch (_error) {
      return;
    }
  }

  /**
   * Read all log files oldest to newest plus unwritten buffers. Corrupt or
   * schema-invalid lines are skipped and counted; incidents are deduped by ID
   * and returned newest first; traces stay oldest to newest.
   */
  async readLogs(): Promise<LogReadResult> {
    try {
      await waitForSettled(this.tail, READ_SETTLE_TIMEOUT_MS);
      const bufferedSnapshot = [...this.buffer];
      const maxBufferedSeq =
        bufferedSnapshot.length === 0
          ? 0
          : bufferedSnapshot.reduce((max, entry) => Math.max(max, entry.seq), 0);
      const incidentMap = new Map<string, LogIncidentRecord>();
      const traces: LogTraceRecord[] = [];
      let unreadable = 0;
      let filesPresent = 0;
      let readErrors = 0;

      for (const index of READ_ORDER) {
        let content: string | null;
        try {
          content = await this.storage.read(index);
        } catch (_error) {
          readErrors += 1;
          continue;
        }
        if (content === null) continue;
        filesPresent += 1;
        for (const line of splitLogLines(content)) {
          if (line.length === 0) {
            unreadable += 1;
            continue;
          }
          const parsed = parseLogLine(line);
          if (parsed === null) {
            unreadable += 1;
            continue;
          }
          if (parsed.kind === 'trace') traces.push(parsed);
          else incidentMap.set(parsed.incidentId, parsed);
        }
      }

      this.mergeBufferedEntries(bufferedSnapshot, incidentMap, traces);

      if (readErrors > 0) {
        await this.recordLogReadFailure(incidentMap);
        const newer = this.buffer.filter((entry) => entry.seq > maxBufferedSeq);
        this.mergeBufferedEntries(newer, incidentMap, traces);
      }

      this.readStatus = readErrors > 0 || unreadable > 0 ? 'partial' : 'ok';
      this.filesPresent = filesPresent;
      this.unreadableLines = unreadable;
      const counts = this.countEntries();
      const logAvailable = !(readErrors === LOG_FILE_COUNT && filesPresent === 0);
      const incidents = [...incidentMap.values()].sort(
        (a, b) =>
          compareTimestampsDesc(a.occurredAt, b.occurredAt) ||
          compareTimestampsDesc(a.incidentId, b.incidentId),
      );
      return {
        incidents,
        traces,
        writeStatus: this.writeStatus,
        readStatus: this.readStatus,
        filesPresent,
        unwrittenIncidents: counts.incidents,
        unwrittenTraces: counts.traces,
        unreadableLines: unreadable,
        droppedUnwritten: this.droppedUnwritten,
        logAvailable,
      };
    } catch (_error) {
      const incidentMap = new Map<string, LogIncidentRecord>();
      const traces: LogTraceRecord[] = [];
      this.mergeBufferedEntries([...this.buffer], incidentMap, traces);
      const counts = this.countEntries();
      return {
        incidents: [...incidentMap.values()],
        traces,
        writeStatus: this.writeStatus,
        readStatus: 'partial',
        filesPresent: this.filesPresent,
        unwrittenIncidents: counts.incidents,
        unwrittenTraces: counts.traces,
        unreadableLines: this.unreadableLines,
        droppedUnwritten: this.droppedUnwritten,
        logAvailable: false,
      };
    }
  }
}

export function createLogger(options: LoggerOptions): Logger {
  return new Logger(options);
}

/** Re-export schema helpers used by diagnostics validation/tests. */
export { incidentRecordSchema, safeContextSchema };
