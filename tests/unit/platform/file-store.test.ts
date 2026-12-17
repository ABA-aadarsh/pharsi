import { IncidentCode } from '@/domain/errors';
import { APP_DIRECTORIES, cachePath, documentPath, type AppPath } from '@/platform/contracts';
import { createExpoFileStore } from '@/platform/file-store';
import * as MockFs from './helpers/expo-fs-mock';

jest.mock('expo-file-system', () => {
  const mockFs: typeof MockFs = jest.requireActual<typeof MockFs>('./helpers/expo-fs-mock');
  return mockFs;
});

function expectFailure(
  value: unknown,
): asserts value is { ok: false; error: { code: string; context: Record<string, unknown> } } {
  expect(value).toMatchObject({ ok: false });
}

describe('Expo AppFileStore adapter', () => {
  beforeEach(() => {
    MockFs.__reset();
  });

  it('ensures directories idempotently and resolves mock root URIs', async () => {
    const store = createExpoFileStore();
    expect(store.uriFor(documentPath('database', 'pharsi.db'))).toBe(
      'file:///mock/document/database/pharsi.db',
    );
    expect(store.uriFor(cachePath('exports'))).toBe('file:///mock/cache/exports');

    const first = await store.ensureDirectory(APP_DIRECTORIES.database);
    const second = await store.ensureDirectory(APP_DIRECTORIES.database);
    expect(first).toEqual({ ok: true, value: undefined });
    expect(second).toEqual({ ok: true, value: undefined });
    expect(MockFs.ops.filter((op) => op === 'Directory.create')).toHaveLength(2);
  });

  it('writes text atomically via a temp sibling and move, then reads it back', async () => {
    const store = createExpoFileStore();
    const target = documentPath('database', 'note.txt');
    const result = await store.writeText(target, 'hello world');
    expect(result.ok).toBe(true);
    expect(MockFs.__getFile('file:///mock/document/database/note.txt')).toBe('hello world');
    expect(MockFs.ops).toContain('File.write');
    expect(MockFs.ops).toContain('File.move');
    expect(MockFs.__allPaths().some((path) => path.includes('.pharsi-tmp-'))).toBe(false);

    expect(await store.readText(target)).toEqual({ ok: true, value: 'hello world' });
    expect(await store.size(target)).toEqual({ ok: true, value: 11 });
    expect(await store.exists(target)).toEqual({ ok: true, value: true });

    await store.writeText(target, 'replaced');
    expect(await store.readText(target)).toEqual({ ok: true, value: 'replaced' });
  });

  it('writes and reads bytes and treats missing files as null/zero/empty', async () => {
    const store = createExpoFileStore();
    const target = cachePath('exports', 'data.bin');
    const bytes = new Uint8Array([0, 1, 2, 255]);
    expect(await store.writeBytes(target, bytes)).toEqual({ ok: true, value: undefined });
    const read = await store.readBytes(target);
    expect(read.ok).toBe(true);
    if (read.ok) expect(Array.from(read.value ?? [])).toEqual([0, 1, 2, 255]);

    const missing = documentPath('database', 'missing.db');
    expect(await store.readText(missing)).toEqual({ ok: true, value: null });
    expect(await store.readBytes(missing)).toEqual({ ok: true, value: null });
    expect(await store.size(missing)).toEqual({ ok: true, value: 0 });
    expect(await store.exists(missing)).toEqual({ ok: true, value: false });
    expect(await store.stat(missing)).toEqual({ ok: true, value: null });
    expect(await store.listDirectory(documentPath('diagnostics'))).toEqual({
      ok: true,
      value: [],
    });
  });

  it('appends text, creating the parent directory and file when absent', async () => {
    const store = createExpoFileStore();
    const logFile = documentPath('diagnostics', 'diagnostics.0.jsonl');
    expect(await store.appendText(logFile, '{"a":1}\n')).toEqual({ ok: true, value: undefined });
    expect(await store.appendText(logFile, '{"b":2}\n')).toEqual({ ok: true, value: undefined });
    expect(await store.readText(logFile)).toEqual({
      ok: true,
      value: '{"a":1}\n{"b":2}\n',
    });
    expect(MockFs.ops).toContain('File.write.append');
  });

  it('lists directory entries deterministically with kinds and sizes', async () => {
    const store = createExpoFileStore();
    await store.writeText(documentPath('diagnostics', 'diagnostics.1.jsonl'), 'old');
    await store.writeText(documentPath('diagnostics', 'diagnostics.0.jsonl'), 'current');
    await store.ensureDirectory(documentPath('diagnostics', 'nested'));

    const listed = await store.listDirectory(documentPath('diagnostics'));
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value).toEqual([
        { name: 'diagnostics.0.jsonl', kind: 'file', sizeBytes: 7 },
        { name: 'diagnostics.1.jsonl', kind: 'file', sizeBytes: 3 },
        { name: 'nested', kind: 'directory', sizeBytes: 0 },
      ]);
    }

    const stat = await store.stat(documentPath('diagnostics'));
    expect(stat).toMatchObject({ ok: true, value: { kind: 'directory', sizeBytes: 0 } });
  });

  it('deletes files and directory trees; deleting a missing path succeeds', async () => {
    const store = createExpoFileStore();
    const dir = documentPath('diagnostics');
    const file = documentPath('diagnostics', 'diagnostics.0.jsonl');
    await store.writeText(file, 'log');
    expect(await store.delete(file)).toEqual({ ok: true, value: undefined });
    expect(await store.exists(file)).toEqual({ ok: true, value: false });
    expect(await store.delete(file)).toEqual({ ok: true, value: undefined });

    await store.writeText(documentPath('diagnostics', 'nested', 'a.txt'), 'a');
    expect(await store.delete(dir)).toEqual({ ok: true, value: undefined });
    expect(await store.exists(dir)).toEqual({ ok: true, value: false });
  });

  it('moves files with overwrite and reports a safe failure for a missing source', async () => {
    const store = createExpoFileStore();
    const from = documentPath('database', 'a.db');
    const to = documentPath('database', 'b.db');
    await store.writeText(from, 'new');
    await store.writeText(to, 'old');
    expect(await store.move(from, to)).toEqual({ ok: true, value: undefined });
    expect(await store.exists(from)).toEqual({ ok: true, value: false });
    expect(await store.readText(to)).toEqual({ ok: true, value: 'new' });

    const missing = await store.move(
      documentPath('database', 'missing.db'),
      documentPath('database', 'target.db'),
    );
    expect(missing).toMatchObject({
      ok: false,
      error: {
        kind: 'platform_failure',
        code: IncidentCode.UNEXPECTED_ERROR,
        context: { phase: 'swap', reason: 'unavailable' },
      },
    });
  });

  it('maps native throws to safe failures with no path or raw message', async () => {
    const store = createExpoFileStore();
    const target = documentPath('database', 'secretfile.db');
    MockFs.__failNext(
      'File.write',
      Object.assign(new Error('write failed for /mock/document/database/SECRET-999'), {
        code: 'EIO',
      }),
    );
    const writeResult = await store.writeText(target, 'body');
    expectFailure(writeResult);
    expect(writeResult.error.code).toBe(IncidentCode.UNEXPECTED_ERROR);
    expect(writeResult.error.context).toEqual({
      phase: 'write',
      reason: 'os_error',
      systemErrorCode: 'EIO',
    });
    expect(JSON.stringify(writeResult)).not.toContain('SECRET-999');
    expect(JSON.stringify(writeResult)).not.toContain('/mock/');

    MockFs.__failNext('File.text', new Error('read failed for CANARY-NOTE'));
    await store.writeText(target, 'body');
    const readResult = await store.readText(target);
    expectFailure(readResult);
    expect(readResult.error.context.phase).toBe('read');
    expect(JSON.stringify(readResult)).not.toContain('CANARY-NOTE');
  });

  it('cleans the temp sibling when the atomic move fails', async () => {
    const store = createExpoFileStore();
    const target = documentPath('database', 'pharsi.db');
    MockFs.__failNext('File.move', new Error('move failed'));
    const result = await store.writeText(target, 'content');
    expect(result.ok).toBe(false);
    expect(MockFs.__getFile('file:///mock/document/database/pharsi.db')).toBeNull();
    expect(MockFs.__allPaths().some((path) => path.includes('.pharsi-tmp-'))).toBe(false);
  });

  it('rejects invalid or traversal paths without touching native storage', async () => {
    const store = createExpoFileStore();
    const invalid: AppPath = documentPath('..', 'escape');
    const before = MockFs.ops.length;
    expect((await store.ensureDirectory(invalid)).ok).toBe(false);
    expect((await store.writeText(invalid, 'x')).ok).toBe(false);
    expect((await store.readText(invalid)).ok).toBe(false);
    expect((await store.delete(invalid)).ok).toBe(false);
    expect((await store.move(invalid, documentPath('database', 'ok.db'))).ok).toBe(false);
    expect(MockFs.ops.length).toBe(before);
  });
});
