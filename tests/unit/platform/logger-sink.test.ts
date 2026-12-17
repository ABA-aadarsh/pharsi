import { LOG_FILE_NAMES, createLogger, encodeLogLine, utf8ByteLength } from '@/core/logger';
import { LOG_MAX_BYTES, LOG_RECORD_VERSION } from '@/domain/diagnostics';
import { IncidentCode } from '@/domain/errors';
import { documentPath } from '@/platform/contracts';
import {
  LogStorageError,
  createLogSink,
  createLoggerStorage,
  toCoreLogStorage,
} from '@/platform/logger-sink';
import {
  createFakeIdGenerator,
  createMemoryFileStore,
  type MemoryAppFileStore,
} from '@/testing/platform-fakes';

const BASE_TIME = '2026-12-17T15:30:00.000Z';
const CORRELATION_ID = '00000000-0000-4000-8000-000000000001';

function logFile(index: 0 | 1 | 2) {
  return documentPath('diagnostics', LOG_FILE_NAMES[index]);
}

function traceInput() {
  return {
    operation: 'entry.create' as const,
    correlationId: CORRELATION_ID,
    event: 'operation' as const,
    outcome: 'ok' as const,
    durationMs: 10,
    context: {},
  };
}

function expectedTraceLine(): string {
  const record = {
    v: LOG_RECORD_VERSION,
    kind: 'trace' as const,
    ts: BASE_TIME,
    operation: 'entry.create' as const,
    correlationId: CORRELATION_ID,
    event: 'operation' as const,
    outcome: 'ok' as const,
    durationMs: 10,
    context: {},
  };
  return encodeLogLine(record);
}

function makeLogger(fileStore: MemoryAppFileStore) {
  const ids = createFakeIdGenerator(10);
  return createLogger({
    storage: createLoggerStorage(fileStore),
    now: () => new Date(BASE_TIME),
    newId: () => ids.newId(),
    appVersion: '1.0.0',
    buildNumber: 1,
    androidApiLevel: 35,
  });
}

describe('logger file sink', () => {
  it('treats missing log files and directories gracefully', async () => {
    const fileStore = createMemoryFileStore();
    const sink = createLogSink(fileStore);

    expect(await sink.exists(0)).toEqual({ ok: true, value: false });
    expect(await sink.size(0)).toEqual({ ok: true, value: 0 });
    expect(await sink.read(0)).toEqual({ ok: true, value: null });
    expect(await sink.listFiles()).toEqual({ ok: true, value: [] });
    expect(await sink.readAll()).toEqual({ ok: true, value: [] });
  });

  it('appends to the diagnostics directory and reads files oldest to newest', async () => {
    const fileStore = createMemoryFileStore();
    const sink = createLogSink(fileStore);
    await sink.append(0, 'current\n');
    await sink.append(2, 'oldest\n');
    await sink.append(1, 'older\n');

    expect(fileStore.operations).toContain('appendText:document/diagnostics/diagnostics.0.jsonl');
    expect(await sink.exists(0)).toEqual({ ok: true, value: true });
    expect(await sink.size(0)).toEqual({ ok: true, value: 8 });
    expect(await sink.read(1)).toEqual({ ok: true, value: 'older\n' });

    expect(await sink.listFiles()).toEqual({
      ok: true,
      value: [
        { index: 0, name: 'diagnostics.0.jsonl', sizeBytes: 8 },
        { index: 1, name: 'diagnostics.1.jsonl', sizeBytes: 6 },
        { index: 2, name: 'diagnostics.2.jsonl', sizeBytes: 7 },
      ],
    });
    expect(await sink.readAll()).toEqual({
      ok: true,
      value: [
        { index: 2, name: 'diagnostics.2.jsonl', content: 'oldest\n' },
        { index: 1, name: 'diagnostics.1.jsonl', content: 'older\n' },
        { index: 0, name: 'diagnostics.0.jsonl', content: 'current\n' },
      ],
    });
  });

  it('renames and deletes log files through the primitives', async () => {
    const fileStore = createMemoryFileStore();
    const sink = createLogSink(fileStore);
    await sink.append(0, 'line\n');
    expect(await sink.rename(0, 1)).toEqual({ ok: true, value: undefined });
    expect(await sink.exists(0)).toEqual({ ok: true, value: false });
    expect(await sink.read(1)).toEqual({ ok: true, value: 'line\n' });
    expect(await sink.delete(1)).toEqual({ ok: true, value: undefined });
    expect(await sink.read(1)).toEqual({ ok: true, value: null });
    expect(await sink.delete(1)).toEqual({ ok: true, value: undefined });
  });

  it('returns safe Result failures for every sink primitive without throwing', async () => {
    const fileStore = createMemoryFileStore();
    const sink = createLogSink(fileStore);

    fileStore.failNext('appendText', { reason: 'disk', systemErrorCode: 'ENOSPC' });
    const append = await sink.append(0, 'line\n');
    expect(append).toMatchObject({
      ok: false,
      error: {
        kind: 'platform_failure',
        code: IncidentCode.LOG_WRITE_FAILED,
        context: { phase: 'write', reason: 'disk', systemErrorCode: 'ENOSPC' },
      },
    });
    expect(JSON.stringify(append)).not.toContain('diagnostics.0.jsonl');

    fileStore.failNext('readText', { reason: 'permission' });
    const read = await sink.read(0);
    expect(read).toMatchObject({
      ok: false,
      error: {
        code: IncidentCode.LOG_READ_FAILED,
        context: { phase: 'read_logs', reason: 'permission' },
      },
    });

    fileStore.failNext('listDirectory', { reason: 'os_error' });
    expect(await sink.listFiles()).toMatchObject({
      ok: false,
      error: { code: IncidentCode.LOG_READ_FAILED },
    });

    fileStore.failNext('move', { reason: 'os_error' });
    expect(await sink.rename(0, 1)).toMatchObject({
      ok: false,
      error: { code: IncidentCode.LOG_WRITE_FAILED },
    });

    fileStore.failNext('delete', { reason: 'os_error' });
    expect(await sink.delete(2)).toMatchObject({
      ok: false,
      error: { code: IncidentCode.LOG_WRITE_FAILED },
    });

    fileStore.failNext('exists', { reason: 'os_error' });
    expect(await sink.exists(0)).toMatchObject({
      ok: false,
      error: { code: IncidentCode.LOG_WRITE_FAILED },
    });

    fileStore.failNext('size', { reason: 'os_error' });
    expect(await sink.size(0)).toMatchObject({
      ok: false,
      error: { code: IncidentCode.LOG_WRITE_FAILED },
    });
  });

  it('rotates at the exact byte boundary using core Logger policy', async () => {
    const fileStore = createMemoryFileStore();
    const line = expectedTraceLine();
    const lineBytes = utf8ByteLength(line);
    const prefix = 'x'.repeat(LOG_MAX_BYTES - lineBytes);
    await fileStore.writeText(logFile(0), prefix);
    const logger = makeLogger(fileStore);

    // Exactly filling the 512 KiB budget must not rotate.
    expect((await logger.emitTrace(traceInput())).ok).toBe(true);
    expect(await fileStore.size(logFile(0))).toEqual({ ok: true, value: LOG_MAX_BYTES });
    expect(await fileStore.exists(logFile(1))).toEqual({ ok: true, value: false });

    // One more byte beyond the budget rotates .0 -> .1 and starts a new .0.
    expect((await logger.emitTrace(traceInput())).ok).toBe(true);
    const sink = createLogSink(fileStore);
    const afterRotation = await sink.readAll();
    expect(afterRotation.ok).toBe(true);
    if (afterRotation.ok) {
      expect(afterRotation.value.map((file) => file.index)).toEqual([1, 0]);
      expect(afterRotation.value[0]?.content.length).toBe(LOG_MAX_BYTES);
      expect(afterRotation.value[1]?.content).toBe(line);
    }
  });

  it('retains three files and deletes .2 during rotation', async () => {
    const fileStore = createMemoryFileStore();
    const line = expectedTraceLine();
    const big = 'y'.repeat(LOG_MAX_BYTES);
    await fileStore.writeText(logFile(0), big);
    await fileStore.writeText(logFile(1), 'middle\n');
    await fileStore.writeText(logFile(2), 'oldest\n');
    const logger = makeLogger(fileStore);

    expect((await logger.emitTrace(traceInput())).ok).toBe(true);
    expect(await fileStore.readText(logFile(2))).toEqual({ ok: true, value: 'middle\n' });
    expect(await fileStore.readText(logFile(1))).toEqual({ ok: true, value: big });
    expect(await fileStore.readText(logFile(0))).toEqual({ ok: true, value: line });
  });

  it('bridges Result failures to safe LogStorageError rejections for core Logger', async () => {
    const fileStore = createMemoryFileStore();
    const sink = createLogSink(fileStore);
    const storage = toCoreLogStorage(sink);
    fileStore.failNext('appendText', { reason: 'disk' });

    let caught: unknown;
    try {
      await storage.append(0, 'line\n');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(LogStorageError);
    expect((caught as LogStorageError).message).toBe(
      'Appending to or rotating the diagnostic log failed.',
    );
    expect(JSON.stringify((caught as LogStorageError).failure)).not.toContain('diagnostics');
  });

  it('degrades core Logger on sink failure and recovers through the sink', async () => {
    const fileStore = createMemoryFileStore();
    const logger = makeLogger(fileStore);
    fileStore.failAlways('appendText', { reason: 'disk' });

    const failed = await logger.emitTrace(traceInput());
    expect(failed.ok).toBe(false);
    expect(logger.getHealth().writeStatus).toBe('degraded');
    expect(logger.getHealth().unwrittenTraces).toBe(1);

    fileStore.clearFailures();
    const recovered = await logger.emitTrace({
      ...traceInput(),
      correlationId: '00000000-0000-4000-8000-000000000002',
      durationMs: 5,
    });
    expect(recovered.ok).toBe(true);
    expect(logger.getHealth().writeStatus).toBe('ok');
    const sink = createLogSink(fileStore);
    const all = await sink.readAll();
    expect(all.ok).toBe(true);
    if (all.ok) {
      const lines = all.value.flatMap((file) =>
        file.content
          .split('\n')
          .filter((line) => line.length > 0)
          .map((line) => JSON.parse(line) as { kind: string; code?: string; event?: string }),
      );
      expect(
        lines.some((record) => record.kind === 'incident' && record.code === 'LOG_WRITE_FAILED'),
      ).toBe(true);
      expect(
        lines.some((record) => record.kind === 'trace' && record.event === 'log.recovered'),
      ).toBe(true);
    }
  });
});
