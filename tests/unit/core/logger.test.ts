import {
  LOG_FILE_NAMES,
  createLogger,
  encodeLogLine,
  incidentRecordSchema,
  logFileName,
  parseIncidentRecordValue,
  parseTraceRecordValue,
  traceRecordSchema,
  utf8ByteLength,
  type IncidentInput,
  type Logger,
  type LoggerOptions,
  type TraceInput,
} from '@/core/logger';
import {
  LOG_MAX_BYTES,
  UNWRITTEN_INCIDENT_LIMIT,
  UNWRITTEN_TRACE_LIMIT,
  type LogIncidentRecord,
  type LogTraceRecord,
} from '@/domain/diagnostics';
import { IncidentCode } from '@/domain/errors';
import { MemoryLogStorage, createTestClock, makeIdGenerator, testUuid } from './core-test-helpers';

const BASE_CLOCK = '2026-12-17T15:30:00.000Z';

function traceInput(overrides: Partial<TraceInput> = {}): TraceInput {
  return {
    operation: 'entry.create',
    correlationId: testUuid(900),
    event: 'operation',
    outcome: 'ok',
    durationMs: 12,
    context: { phase: 'write', source: 'add' },
    ...overrides,
  };
}

function incidentInput(overrides: Partial<IncidentInput> = {}): IncidentInput {
  return {
    incidentId: testUuid(800),
    correlationId: testUuid(900),
    code: IncidentCode.DB_WRITE_FAILED,
    operation: 'entry.create',
    summary: 'A database write or transaction failed.',
    errorName: 'Error',
    context: { phase: 'write' },
    ...overrides,
  };
}

interface Harness {
  readonly storage: MemoryLogStorage;
  readonly clock: ReturnType<typeof createTestClock>;
  readonly ids: () => string;
  readonly logger: Logger;
  readonly degraded: LogIncidentRecord[];
}

function makeHarness(overrides: Partial<LoggerOptions> = {}): Harness {
  const storage = new MemoryLogStorage();
  const clock = createTestClock(BASE_CLOCK);
  const ids = makeIdGenerator(1);
  const degraded: LogIncidentRecord[] = [];
  const logger = createLogger({
    storage,
    now: clock.now,
    newId: ids,
    appVersion: '1.0.0',
    buildNumber: 1,
    androidApiLevel: 35,
    onFirstDegraded: (incident) => degraded.push(incident),
    ...overrides,
  });
  return { storage, clock, ids, logger, degraded };
}

function storedLines(storage: MemoryLogStorage): readonly unknown[] {
  const content = storage.files.get(0) ?? '';
  return content
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as unknown);
}

describe('strict log record schemas', () => {
  const baseTrace = {
    v: 1,
    kind: 'trace',
    ts: '2026-12-17T15:30:00.000Z',
    operation: 'entry.create',
    correlationId: testUuid(1),
    event: 'step',
    outcome: 'info',
    context: { phase: 'write', step: 'start', source: 'add' },
  };

  const baseIncident = {
    v: 1,
    kind: 'incident',
    incidentId: testUuid(2),
    occurredAt: '2026-12-17T15:30:00.000Z',
    code: 'DB_WRITE_FAILED',
    operation: 'entry.create',
    correlationId: testUuid(1),
    severity: 'error',
    summary: 'A database write or transaction failed.',
    errorName: 'Error',
    stackFrames: ['at save (src/core/operations.ts:10:2)'],
    context: { phase: 'write' },
    appVersion: '1.0.0',
    buildNumber: 1,
    androidApiLevel: 35,
  };

  it('validates trace event-specific rules and rejects extras', () => {
    expect(traceRecordSchema.safeParse(baseTrace).success).toBe(true);
    expect(
      traceRecordSchema.safeParse({
        ...baseTrace,
        event: 'operation',
        outcome: 'ok',
        durationMs: 5,
        context: { phase: 'write' },
      }).success,
    ).toBe(true);
    expect(
      traceRecordSchema.safeParse({
        ...baseTrace,
        event: 'log.recovered',
        operation: 'log.write',
        outcome: 'ok',
        context: {},
      }).success,
    ).toBe(true);

    expect(
      traceRecordSchema.safeParse({ ...baseTrace, event: 'operation', durationMs: undefined })
        .success,
    ).toBe(false);
    expect(
      traceRecordSchema.safeParse({
        ...baseTrace,
        event: 'operation',
        durationMs: -1,
      }).success,
    ).toBe(false);
    expect(traceRecordSchema.safeParse({ ...baseTrace, durationMs: 5 }).success).toBe(false);
    expect(traceRecordSchema.safeParse({ ...baseTrace, context: { phase: 'write' } }).success).toBe(
      false,
    );
    expect(traceRecordSchema.safeParse({ ...baseTrace, operation: 'entries.create' }).success).toBe(
      false,
    );
    expect(traceRecordSchema.safeParse({ ...baseTrace, correlationId: 'not-uuid' }).success).toBe(
      false,
    );
    expect(traceRecordSchema.safeParse({ ...baseTrace, ts: '2026-12-17' }).success).toBe(false);
    expect(traceRecordSchema.safeParse({ ...baseTrace, extra: 'CANARY' }).success).toBe(false);
    expect(
      traceRecordSchema.safeParse({
        ...baseTrace,
        context: { ...baseTrace.context, note: 'CANARY' },
      }).success,
    ).toBe(false);
    expect(
      traceRecordSchema.safeParse({
        ...baseTrace,
        event: 'log.recovered',
        operation: 'log.write',
        outcome: 'failed',
        context: {},
      }).success,
    ).toBe(false);
  });

  it('validates incident schema fields and rejects extras or unsafe values', () => {
    expect(incidentRecordSchema.safeParse(baseIncident).success).toBe(true);
    expect(incidentRecordSchema.safeParse({ ...baseIncident, extra: 1 }).success).toBe(false);
    expect(incidentRecordSchema.safeParse({ ...baseIncident, code: 'NOPE' }).success).toBe(false);
    expect(
      incidentRecordSchema.safeParse({ ...baseIncident, incidentId: 'not-a-uuid' }).success,
    ).toBe(false);
    expect(incidentRecordSchema.safeParse({ ...baseIncident, summary: '' }).success).toBe(false);
    expect(
      incidentRecordSchema.safeParse({ ...baseIncident, summary: 'bad\u0000summary' }).success,
    ).toBe(false);
    expect(incidentRecordSchema.safeParse({ ...baseIncident, errorName: 'bad name' }).success).toBe(
      false,
    );
    expect(
      incidentRecordSchema.safeParse({
        ...baseIncident,
        stackFrames: ['Error: CANARY'],
      }).success,
    ).toBe(false);
    expect(
      incidentRecordSchema.safeParse({
        ...baseIncident,
        stackFrames: ['at bad\u0000frame'],
      }).success,
    ).toBe(false);
    expect(
      incidentRecordSchema.safeParse({
        ...baseIncident,
        stackFrames: Array.from({ length: 41 }, () => 'at frame'),
      }).success,
    ).toBe(false);
    expect(
      incidentRecordSchema.safeParse({
        ...baseIncident,
        context: { phase: 'write', amountMinor: 123456 },
      }).success,
    ).toBe(false);
    expect(incidentRecordSchema.safeParse({ ...baseIncident, severity: 'warn' }).success).toBe(
      false,
    );
    expect(incidentRecordSchema.safeParse({ ...baseIncident, buildNumber: -1 }).success).toBe(
      false,
    );
  });

  it('exports parsing helpers that reject malformed records', () => {
    expect(parseTraceRecordValue(baseTrace)?.kind).toBe('trace');
    expect(parseTraceRecordValue({ ...baseTrace, extra: 1 })).toBeNull();
    expect(parseIncidentRecordValue(baseIncident)?.kind).toBe('incident');
    expect(parseIncidentRecordValue({ ...baseIncident, extra: 1 })).toBeNull();
  });
});

describe('logger writing, sanitization, and rotation', () => {
  it('writes compact JSON lines, sanitizes context, scrubs stacks, and reports file names', async () => {
    const h = makeHarness();
    expect(logFileName(0)).toBe('diagnostics.0.jsonl');
    expect(LOG_FILE_NAMES[2]).toBe('diagnostics.2.jsonl');

    const traceResult = await h.logger.emitTrace(
      traceInput({
        context: {
          phase: 'write',
          source: 'add',
          note: 'CANARY-NOTE',
          amountMinor: 123456789,
        },
      }),
    );
    expect(traceResult.ok).toBe(true);
    const incidentResult = await h.logger.recordIncident(
      incidentInput({
        stack: 'Error: CANARY-RAW-MESSAGE 123456\n    at doThing (src/core/x.ts:1:2)\nnot a frame',
        context: {
          phase: 'write',
          reason: 'constraint',
          note: 'CANARY-NOTE',
          categoryName: 'CANARY-CATEGORY',
        },
      }),
    );
    expect(incidentResult.ok).toBe(true);

    const content = h.storage.files.get(0) ?? '';
    expect(content.endsWith('\n')).toBe(true);
    expect(content).not.toContain('CANARY');
    expect(content).not.toContain('"note"');
    expect(content).not.toContain('amountMinor');
    expect(content).not.toContain('raw');
    const lines = content.trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toContain('\n  ');
    const trace = parseTraceRecordValue(JSON.parse(lines[0] ?? '') as unknown);
    expect(trace).toMatchObject({
      v: 1,
      kind: 'trace',
      ts: BASE_CLOCK,
      operation: 'entry.create',
      event: 'operation',
      outcome: 'ok',
      durationMs: 12,
      context: { phase: 'write', source: 'add' },
    });
    const incident = parseIncidentRecordValue(JSON.parse(lines[1] ?? '') as unknown);
    expect(incident).toMatchObject({
      v: 1,
      kind: 'incident',
      incidentId: testUuid(800),
      code: 'DB_WRITE_FAILED',
      operation: 'entry.create',
      correlationId: testUuid(900),
      severity: 'error',
      summary: 'A database write or transaction failed.',
      errorName: 'Error',
      stackFrames: ['at doThing (src/core/x.ts:1:2)'],
      context: { phase: 'write', reason: 'constraint' },
      appVersion: '1.0.0',
      buildNumber: 1,
      androidApiLevel: 35,
    });
    expect(encodeLogLine(trace as LogTraceRecord)).toBe(`${lines[0] ?? ''}\n`);

    expect(
      await h.logger.emitTrace(traceInput({ event: 'operation', durationMs: undefined })),
    ).toEqual({
      ok: false,
      error: { reason: 'invalid_record', message: 'Invalid diagnostic log record.' },
    });
    expect(
      await h.logger.recordIncident(incidentInput({ incidentId: 'not-a-uuid' })),
    ).toMatchObject({ ok: false, error: { reason: 'invalid_record' } });
    expect(h.storage.files.get(0)?.trim().split('\n')).toHaveLength(2);
  });

  it('computes UTF-8 byte lengths exactly', () => {
    expect(utf8ByteLength('abc')).toBe(3);
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength('€')).toBe(3);
    expect(utf8ByteLength('😀')).toBe(4);
    expect(utf8ByteLength('\ud800')).toBe(3);
    expect(utf8ByteLength('a😀é')).toBe(7);
  });

  it('rotates only when adding the line would exceed exact LOG_MAX_BYTES and keeps three files', async () => {
    const scratch = makeHarness();
    const sampleTrace = traceInput();
    await scratch.logger.emitTrace(sampleTrace);
    const scratchLine = scratch.storage.files.get(0) ?? '';
    const lineBytes = utf8ByteLength(scratchLine);
    expect(lineBytes).toBeLessThan(LOG_MAX_BYTES);

    // Exactly at boundary: no rotation.
    const exact = makeHarness();
    const filler = 'x'.repeat(LOG_MAX_BYTES - lineBytes);
    exact.storage.files.set(0, filler);
    const exactResult = await exact.logger.emitTrace(sampleTrace);
    expect(exactResult.ok).toBe(true);
    expect(exact.storage.files.has(1)).toBe(false);
    expect(exact.storage.files.get(0)).toBe(`${filler}${scratchLine}`);
    expect(utf8ByteLength(exact.storage.files.get(0) ?? '')).toBe(LOG_MAX_BYTES);

    // One byte over boundary: rotate .0 -> .1 and start new .0.
    const over = makeHarness();
    const overFiller = 'x'.repeat(LOG_MAX_BYTES - lineBytes + 1);
    over.storage.files.set(0, overFiller);
    over.storage.files.set(1, 'old one\n');
    over.storage.files.set(2, 'old two\n');
    const overResult = await over.logger.emitTrace(sampleTrace);
    expect(overResult.ok).toBe(true);
    expect(over.storage.files.get(0)).toBe(scratchLine);
    expect(over.storage.files.get(1)).toBe(overFiller);
    expect(over.storage.files.get(2)).toBe('old one\n');
    expect(over.storage.operations).toEqual(['delete:2', 'rename:1->2', 'rename:0->1', 'append:0']);
  });

  it('never throws when the clock or storage size fails', async () => {
    const sizeHarness = makeHarness();
    sizeHarness.storage.failSize = true;
    const result = await sizeHarness.logger.emitTrace(traceInput());
    expect(result.ok).toBe(false);
    expect(sizeHarness.logger.getHealth().writeStatus).toBe('degraded');
    expect(sizeHarness.degraded).toHaveLength(1);

    const throwingClock = createLogger({
      storage: new MemoryLogStorage(),
      now: () => {
        throw new Error('clock broken');
      },
      newId: makeIdGenerator(1),
      appVersion: '1.0.0',
      buildNumber: 1,
      androidApiLevel: 35,
    });
    const clockResult = await throwingClock.emitTrace(traceInput());
    expect(clockResult.ok).toBe(false);
    const incidentResult = await throwingClock.recordIncident(incidentInput());
    expect(incidentResult.ok).toBe(false);
  });
});

describe('logger fallback, synthetic incident, and recovery', () => {
  it('buffers in memory, emits one synthetic LOG_WRITE_FAILED, and flushes in order on recovery', async () => {
    const h = makeHarness();
    h.storage.failAppend = true;

    const resultA = await h.logger.emitTrace(
      traceInput({ correlationId: testUuid(901), durationMs: 1 }),
    );
    expect(resultA.ok).toBe(false);
    if (!resultA.ok) expect(resultA.error.reason).toBe('write_failed');
    expect(h.logger.getHealth()).toMatchObject({
      writeStatus: 'degraded',
      unwrittenTraces: 1,
      unwrittenIncidents: 1,
      failureCount: 1,
    });
    expect(h.degraded).toHaveLength(1);
    expect(h.degraded[0]?.code).toBe(IncidentCode.LOG_WRITE_FAILED);
    expect(h.degraded[0]?.operation).toBe('log.write');
    expect(h.degraded[0]?.summary).toBe('Appending to or rotating the diagnostic log failed.');
    expect(h.degraded[0]?.context).toEqual({ phase: 'write' });

    const resultB = await h.logger.emitTrace(
      traceInput({ correlationId: testUuid(902), durationMs: 2 }),
    );
    expect(resultB.ok).toBe(false);
    const resultIncident = await h.logger.recordIncident(
      incidentInput({ incidentId: testUuid(801), correlationId: testUuid(903) }),
    );
    expect(resultIncident.ok).toBe(false);
    expect(h.logger.getHealth()).toMatchObject({
      writeStatus: 'degraded',
      unwrittenTraces: 2,
      unwrittenIncidents: 2,
      failureCount: 3,
    });
    expect(h.degraded).toHaveLength(1);

    h.storage.failAppend = false;
    const resultC = await h.logger.emitTrace(
      traceInput({ correlationId: testUuid(904), durationMs: 3 }),
    );
    expect(resultC.ok).toBe(true);
    expect(h.logger.getHealth()).toMatchObject({
      writeStatus: 'ok',
      unwrittenTraces: 0,
      unwrittenIncidents: 0,
    });
    const lines = storedLines(h.storage);
    expect(lines).toHaveLength(6);
    const first = parseIncidentRecordValue(lines[0]);
    expect(first?.code).toBe(IncidentCode.LOG_WRITE_FAILED);
    expect(first?.operation).toBe('log.write');
    const sequence = lines.map((line) => {
      const incident = parseIncidentRecordValue(line);
      if (incident !== null) return `incident:${incident.code}`;
      const trace = parseTraceRecordValue(line);
      if (trace !== null) return `trace:${trace.event}:${trace.correlationId}`;
      return 'invalid';
    });
    expect(sequence).toEqual([
      'incident:LOG_WRITE_FAILED',
      `trace:operation:${testUuid(901)}`,
      `trace:operation:${testUuid(902)}`,
      `incident:DB_WRITE_FAILED`,
      `trace:operation:${testUuid(904)}`,
      `trace:log.recovered:${testUuid(3)}`,
    ]);
    const recovered = parseTraceRecordValue(lines[5]);
    expect(recovered).toMatchObject({
      operation: 'log.write',
      event: 'log.recovered',
      outcome: 'ok',
      context: {},
      ts: BASE_CLOCK,
    });
    expect(recovered?.durationMs).toBeUndefined();
  });

  it('treats rotation failure as a write failure and recovers after repair', async () => {
    const h = makeHarness();
    const filler = 'x'.repeat(LOG_MAX_BYTES);
    h.storage.files.set(0, filler);
    h.storage.failRename = true;
    const result = await h.logger.emitTrace(traceInput());
    expect(result.ok).toBe(false);
    expect(h.logger.getHealth().writeStatus).toBe('degraded');
    expect(h.degraded).toHaveLength(1);
    expect(h.storage.files.get(0)).toBe(filler);

    h.storage.failRename = false;
    const recovered = await h.logger.emitTrace(
      traceInput({ correlationId: testUuid(905), durationMs: 4 }),
    );
    expect(recovered.ok).toBe(true);
    expect(h.logger.getHealth()).toMatchObject({ writeStatus: 'ok', unwrittenIncidents: 0 });
    expect(h.storage.files.get(1)).toBe(filler);
    const lines = storedLines(h.storage);
    expect(lines).toHaveLength(4);
    expect(parseIncidentRecordValue(lines[0])?.code).toBe(IncidentCode.LOG_WRITE_FAILED);
    expect(parseTraceRecordValue(lines[3])?.event).toBe('log.recovered');
  });

  it('keeps already flushed records out of the buffer when recovery fails midway', async () => {
    const h = makeHarness();
    h.storage.failAppend = true;
    await h.logger.emitTrace(traceInput({ correlationId: testUuid(911), durationMs: 1 }));
    await h.logger.emitTrace(traceInput({ correlationId: testUuid(912), durationMs: 2 }));
    expect(h.logger.getHealth().unwrittenTraces).toBe(2);
    expect(h.storage.appendCalls).toBe(2);

    h.storage.failAppend = false;
    h.storage.failAppendAtCall = h.storage.appendCalls + 3;
    const partial = await h.logger.emitTrace(
      traceInput({ correlationId: testUuid(913), durationMs: 3 }),
    );
    expect(partial.ok).toBe(false);
    expect(h.logger.getHealth()).toMatchObject({ writeStatus: 'degraded', unwrittenTraces: 2 });
    expect(storedLines(h.storage)).toHaveLength(2);

    h.storage.failAppendAtCall = null;
    const success = await h.logger.emitTrace(
      traceInput({ correlationId: testUuid(914), durationMs: 4 }),
    );
    expect(success.ok).toBe(true);
    expect(h.logger.getHealth()).toMatchObject({ writeStatus: 'ok', unwrittenTraces: 0 });
    const sequence = storedLines(h.storage).map((line) => {
      const incident = parseIncidentRecordValue(line);
      if (incident !== null) return `incident:${incident.code}`;
      return `trace:${parseTraceRecordValue(line)?.correlationId ?? 'bad'}`;
    });
    expect(sequence).toEqual([
      'incident:LOG_WRITE_FAILED',
      `trace:${testUuid(911)}`,
      `trace:${testUuid(912)}`,
      `trace:${testUuid(913)}`,
      `trace:${testUuid(914)}`,
      `trace:${testUuid(3)}`,
    ]);
  });

  it('caps fallback buffers and tracks droppedUnwritten', async () => {
    const h = makeHarness();
    h.storage.failAppend = true;
    for (let index = 0; index < 105; index += 1) {
      await h.logger.emitTrace(
        traceInput({ correlationId: testUuid(1000 + index), durationMs: index }),
      );
    }
    for (let index = 0; index < 55; index += 1) {
      await h.logger.recordIncident(
        incidentInput({
          incidentId: testUuid(2000 + index),
          correlationId: testUuid(3000 + index),
        }),
      );
    }
    const degraded = h.logger.getHealth();
    expect(degraded.writeStatus).toBe('degraded');
    expect(degraded.unwrittenTraces).toBe(UNWRITTEN_TRACE_LIMIT);
    expect(degraded.unwrittenIncidents).toBe(UNWRITTEN_INCIDENT_LIMIT);
    expect(degraded.droppedUnwritten).toBe(5 + 6);
    expect(h.degraded).toHaveLength(1);

    h.storage.failAppend = false;
    const recovered = await h.logger.emitTrace(
      traceInput({ correlationId: testUuid(4000), durationMs: 9 }),
    );
    expect(recovered.ok).toBe(true);
    const health = h.logger.getHealth();
    expect(health).toMatchObject({ writeStatus: 'ok', unwrittenTraces: 0, unwrittenIncidents: 0 });
    expect(health.droppedUnwritten).toBe(5 + 6 + 1);
    const lines = storedLines(h.storage);
    expect(lines).toHaveLength(UNWRITTEN_TRACE_LIMIT + UNWRITTEN_INCIDENT_LIMIT + 1);
    expect(parseTraceRecordValue(lines[lines.length - 1])?.event).toBe('log.recovered');
  });

  it('notifies once even when the degraded callback throws', async () => {
    let calls = 0;
    const h = makeHarness({
      onFirstDegraded: () => {
        calls += 1;
        throw new Error('callback failed');
      },
    });
    h.storage.failAppend = true;
    await h.logger.emitTrace(traceInput());
    await h.logger.emitTrace(traceInput({ correlationId: testUuid(931) }));
    expect(calls).toBe(1);
    expect(h.logger.getHealth()).toMatchObject({ writeStatus: 'degraded', unwrittenIncidents: 1 });
  });
});

describe('logger reading, merging, and failure handling', () => {
  it('merges files oldest to newest, dedupes incidents, orders newest first, and counts corrupt lines', async () => {
    const h = makeHarness();
    h.clock.set('2026-12-17T10:00:00.000Z');
    await h.logger.emitTrace(traceInput({ correlationId: testUuid(950) }));
    await h.logger.recordIncident(
      incidentInput({
        incidentId: testUuid(951),
        correlationId: testUuid(950),
      }),
    );
    h.clock.set('2026-12-17T11:00:00.000Z');
    await h.logger.recordIncident(
      incidentInput({ incidentId: testUuid(952), correlationId: testUuid(950) }),
    );
    const originalLines = (h.storage.files.get(0) ?? '').trim().split('\n');
    expect(originalLines).toHaveLength(3);
    const traceLine = originalLines[0] ?? '';
    const firstIncidentLine = originalLines[1] ?? '';
    const secondIncidentLine = originalLines[2] ?? '';
    const invalidSchema = JSON.stringify({
      ...(JSON.parse(traceLine) as Record<string, unknown>),
      extra: 'CANARY-EXTRA',
    });

    const storage = new MemoryLogStorage();
    storage.files.set(
      2,
      [traceLine, 'not json at all', invalidSchema, '', '{"kind":"mystery"}'].join('\n') + '\n',
    );
    storage.files.set(1, `${firstIncidentLine}\n${firstIncidentLine}\n`);
    storage.files.set(0, `${secondIncidentLine}\n`);
    const logger = createLogger({
      storage,
      now: h.clock.now,
      newId: makeIdGenerator(500),
      appVersion: '1.0.0',
      buildNumber: 1,
      androidApiLevel: 35,
    });

    const result = await logger.readLogs();
    expect(result.readStatus).toBe('partial');
    expect(result.writeStatus).toBe('ok');
    expect(result.filesPresent).toBe(3);
    expect(result.unreadableLines).toBe(4);
    expect(result.logAvailable).toBe(true);
    expect(result.traces).toHaveLength(1);
    expect(result.traces[0]?.correlationId).toBe(testUuid(950));
    expect(result.incidents.map((incident) => incident.incidentId)).toEqual([
      testUuid(952),
      testUuid(951),
    ]);
    expect(JSON.stringify(result)).not.toContain('CANARY');
    expect(logger.getHealth()).toMatchObject({
      readStatus: 'partial',
      filesPresent: 3,
      unreadableLines: 4,
    });
  });

  it('includes unwritten traces and incidents while degraded', async () => {
    const h = makeHarness();
    h.storage.failAppend = true;
    await h.logger.emitTrace(traceInput({ correlationId: testUuid(960) }));
    const result = await h.logger.readLogs();
    expect(result.writeStatus).toBe('degraded');
    expect(result.readStatus).toBe('ok');
    expect(result.filesPresent).toBe(0);
    expect(result.unwrittenIncidents).toBe(1);
    expect(result.unwrittenTraces).toBe(1);
    expect(result.traces).toHaveLength(1);
    expect(result.traces[0]?.correlationId).toBe(testUuid(960));
    expect(result.incidents.map((incident) => incident.code)).toEqual([
      IncidentCode.LOG_WRITE_FAILED,
    ]);
    expect(result.logAvailable).toBe(true);
  });

  it('creates LOG_READ_FAILED and marks logs unavailable when all reads fail', async () => {
    const h = makeHarness();
    await h.logger.emitTrace(traceInput());
    h.storage.failRead = true;
    const failed = await h.logger.readLogs();
    expect(failed.readStatus).toBe('partial');
    expect(failed.filesPresent).toBe(0);
    expect(failed.logAvailable).toBe(false);
    expect(
      failed.incidents.some((incident) => incident.code === IncidentCode.LOG_READ_FAILED),
    ).toBe(true);
    expect(failed.traces).toHaveLength(0);
    expect(h.logger.getHealth().readStatus).toBe('partial');

    h.storage.failRead = false;
    const recovered = await h.logger.readLogs();
    expect(recovered.readStatus).toBe('ok');
    expect(recovered.filesPresent).toBe(1);
    expect(recovered.logAvailable).toBe(true);
    expect(
      recovered.incidents.some((incident) => incident.code === IncidentCode.LOG_READ_FAILED),
    ).toBe(true);
    expect(recovered.traces).toHaveLength(1);
  });

  it('handles partial file read failures while keeping available records', async () => {
    const h = makeHarness();
    await h.logger.emitTrace(traceInput({ correlationId: testUuid(970) }));
    const line = h.storage.files.get(0) ?? '';
    const storage = new MemoryLogStorage();
    storage.files.set(2, line);
    storage.files.set(0, line);
    storage.failReadIndex = 2;
    const logger = createLogger({
      storage,
      now: h.clock.now,
      newId: makeIdGenerator(600),
      appVersion: '1.0.0',
      buildNumber: 1,
      androidApiLevel: 35,
    });
    const result = await logger.readLogs();
    expect(result.readStatus).toBe('partial');
    expect(result.filesPresent).toBe(1);
    expect(result.logAvailable).toBe(true);
    expect(result.traces).toHaveLength(1);
    expect(
      result.incidents.some((incident) => incident.code === IncidentCode.LOG_READ_FAILED),
    ).toBe(true);
  });

  it('flushPending resolves after queued writes settle', async () => {
    const h = makeHarness();
    const pending = h.logger.emitTrace(traceInput());
    await h.logger.flushPending();
    await pending;
    expect(h.logger.getHealth().unwrittenTraces).toBe(0);
    await h.logger.flushPending(0);
  });

  it('handles id failures while creating a synthetic incident and during recovery', async () => {
    const noIdsStorage = new MemoryLogStorage();
    noIdsStorage.failAppend = true;
    const noIdsLogger = createLogger({
      storage: noIdsStorage,
      now: createTestClock(BASE_CLOCK).now,
      newId: () => {
        throw new Error('no ids');
      },
      appVersion: '1.0.0',
      buildNumber: 1,
      androidApiLevel: 35,
    });
    const noSynthetic = await noIdsLogger.emitTrace(traceInput());
    expect(noSynthetic.ok).toBe(false);
    expect(noIdsLogger.getHealth()).toMatchObject({
      writeStatus: 'degraded',
      unwrittenTraces: 1,
      unwrittenIncidents: 0,
    });

    let calls = 0;
    const storage = new MemoryLogStorage();
    const logger = createLogger({
      storage,
      now: createTestClock(BASE_CLOCK).now,
      newId: () => {
        calls += 1;
        if (calls === 3) throw new Error('recovery id failed');
        return testUuid(calls);
      },
      appVersion: '1.0.0',
      buildNumber: 1,
      androidApiLevel: 35,
    });
    storage.failAppend = true;
    await logger.emitTrace(traceInput({ correlationId: testUuid(921) }));
    storage.failAppend = false;
    const failedRecovery = await logger.emitTrace(traceInput({ correlationId: testUuid(922) }));
    expect(failedRecovery.ok).toBe(false);
    expect(logger.getHealth()).toMatchObject({
      writeStatus: 'degraded',
      unwrittenTraces: 0,
      unwrittenIncidents: 0,
    });
    expect(storedLines(storage)).toHaveLength(3);
    const recovered = await logger.emitTrace(traceInput({ correlationId: testUuid(923) }));
    expect(recovered.ok).toBe(true);
    expect(logger.getHealth().writeStatus).toBe('ok');
    expect(storedLines(storage)).toHaveLength(5);
  });

  it('stays degraded when the recovery trace record cannot be built or appended', async () => {
    let calls = 0;
    const storage = new MemoryLogStorage();
    const logger = createLogger({
      storage,
      now: createTestClock(BASE_CLOCK).now,
      newId: () => {
        calls += 1;
        return calls === 3 ? 'not-a-uuid' : testUuid(calls);
      },
      appVersion: '1.0.0',
      buildNumber: 1,
      androidApiLevel: 35,
    });
    storage.failAppend = true;
    await logger.emitTrace(traceInput({ correlationId: testUuid(931) }));
    storage.failAppend = false;
    const failedBuild = await logger.emitTrace(traceInput({ correlationId: testUuid(932) }));
    expect(failedBuild.ok).toBe(false);
    expect(logger.getHealth()).toMatchObject({
      writeStatus: 'degraded',
      unwrittenTraces: 0,
      unwrittenIncidents: 0,
    });
    expect(storedLines(storage)).toHaveLength(3);
    const recovered = await logger.emitTrace(traceInput({ correlationId: testUuid(933) }));
    expect(recovered.ok).toBe(true);
    expect(logger.getHealth().writeStatus).toBe('ok');

    const h = makeHarness();
    h.storage.failAppend = true;
    await h.logger.emitTrace(traceInput({ correlationId: testUuid(941) }));
    h.storage.failAppend = false;
    h.storage.failAppendAtCall = h.storage.appendCalls + 4;
    const failedAppend = await h.logger.emitTrace(traceInput({ correlationId: testUuid(942) }));
    expect(failedAppend.ok).toBe(false);
    expect(h.logger.getHealth()).toMatchObject({
      writeStatus: 'degraded',
      unwrittenTraces: 0,
      unwrittenIncidents: 0,
    });
    expect(storedLines(h.storage)).toHaveLength(3);
    h.storage.failAppendAtCall = null;
    const secondRecovery = await h.logger.emitTrace(traceInput({ correlationId: testUuid(943) }));
    expect(secondRecovery.ok).toBe(true);
    expect(h.logger.getHealth().writeStatus).toBe('ok');
    expect(storedLines(h.storage)).toHaveLength(5);
  });

  it('records LOG_READ_FAILED in memory when the log is unwritable and never throws on bad reads', async () => {
    const h = makeHarness();
    await h.logger.emitTrace(traceInput());
    h.storage.failRead = true;
    h.storage.failAppend = true;
    const result = await h.logger.readLogs();
    expect(result.writeStatus).toBe('degraded');
    expect(result.readStatus).toBe('partial');
    expect(result.logAvailable).toBe(false);
    const codes = result.incidents.map((incident) => incident.code);
    expect(codes).toContain(IncidentCode.LOG_READ_FAILED);
    expect(codes).toContain(IncidentCode.LOG_WRITE_FAILED);

    const throwingIdsStorage = new MemoryLogStorage();
    throwingIdsStorage.failRead = true;
    const throwingIdsLogger = createLogger({
      storage: throwingIdsStorage,
      now: createTestClock(BASE_CLOCK).now,
      newId: () => {
        throw new Error('no ids on read failure');
      },
      appVersion: '1.0.0',
      buildNumber: 1,
      androidApiLevel: 35,
    });
    const noIdResult = await throwingIdsLogger.readLogs();
    expect(noIdResult.readStatus).toBe('partial');
    expect(noIdResult.logAvailable).toBe(false);
    expect(noIdResult.incidents).toEqual([]);

    const badContent = makeHarness();
    badContent.storage.read = () => Promise.resolve(42 as unknown as string);
    const fallback = await badContent.logger.readLogs();
    expect(fallback.readStatus).toBe('partial');
    expect(fallback.logAvailable).toBe(false);
    expect(fallback.incidents).toEqual([]);
    expect(fallback.traces).toEqual([]);
  });
});
