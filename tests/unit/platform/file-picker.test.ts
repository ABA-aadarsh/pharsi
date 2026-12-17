import type { DocumentPickerOptions, DocumentPickerResult } from 'expo-document-picker';
import { IncidentCode } from '@/domain/errors';
import { createFilePicker, decodeStrictUtf8 } from '@/platform/file-picker';

interface MockPickerState {
  readonly files: Map<string, Uint8Array>;
  readonly deleted: string[];
  deleteThrows: boolean;
  bytesThrows: boolean;
}

const mockPickerState: MockPickerState = {
  files: new Map(),
  deleted: [],
  deleteThrows: false,
  bytesThrows: false,
};

const mockGetDocumentAsync = jest.fn<Promise<DocumentPickerResult>, [DocumentPickerOptions?]>();

jest.mock('expo-document-picker', () => ({
  getDocumentAsync: (options?: DocumentPickerOptions) => mockGetDocumentAsync(options),
}));

jest.mock('expo-file-system', () => {
  class MockFile {
    readonly uri: string;

    constructor(uri: string) {
      this.uri = uri;
    }

    get exists(): boolean {
      return mockPickerState.files.has(this.uri);
    }

    get size(): number {
      return mockPickerState.files.get(this.uri)?.length ?? 0;
    }

    bytes(): Promise<Uint8Array> {
      if (mockPickerState.bytesThrows) {
        return Promise.reject(new Error('read failed at /cache/SECRET-NAME.tmp'));
      }
      const bytes = mockPickerState.files.get(this.uri);
      if (bytes === undefined) return Promise.reject(new Error('file missing'));
      return Promise.resolve(new Uint8Array(bytes));
    }

    delete(): void {
      if (mockPickerState.deleteThrows) {
        throw new Error('delete failed at /cache/CANARY-PATH.tmp');
      }
      mockPickerState.deleted.push(this.uri);
      mockPickerState.files.delete(this.uri);
    }
  }
  return { File: MockFile };
});

const encoder = new TextEncoder();

function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}

function setPickedFile(uri: string, bytes: Uint8Array): void {
  mockPickerState.files.set(uri, bytes);
}

function successResult(
  overrides: {
    uri?: string;
    name?: string | null;
    size?: number | null;
  } = {},
): DocumentPickerResult {
  const uri = overrides.uri ?? 'file:///cache/pick.tmp';
  const size =
    overrides.size === undefined ? (mockPickerState.files.get(uri)?.length ?? 0) : overrides.size;
  const result = {
    canceled: false,
    assets: [
      {
        uri,
        name: overrides.name === undefined ? 'backup.json' : overrides.name,
        error: null,
        type: 'application/json',
        nativeType: 'application/json',
        size,
        isVirtual: false,
        convertibleToMimeTypes: null,
        hasRequestedType: true,
        lastModified: 0,
      },
    ],
  };
  return result as unknown as DocumentPickerResult;
}

describe('strict UTF-8 decoder', () => {
  it('decodes ASCII and multi-byte valid sequences and strips one BOM', () => {
    expect(decodeStrictUtf8(utf8('hello'))).toBe('hello');
    expect(decodeStrictUtf8(new Uint8Array())).toBe('');
    expect(decodeStrictUtf8(new Uint8Array([0xef, 0xbb, 0xbf]))).toBe('');
    expect(decodeStrictUtf8(new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]))).toBe('{}');
    expect(decodeStrictUtf8(new Uint8Array([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61]))).toBe(
      '\uFEFFa',
    );
    expect(decodeStrictUtf8(utf8('Rs 1,25,000 — नमस्ते'))).toBe('Rs 1,25,000 — नमस्ते');
    expect(decodeStrictUtf8(utf8('pumpkin 🎃'))).toBe('pumpkin 🎃');
  });

  it.each([
    ['stray continuation', [0x80]],
    ['overlong two-byte', [0xc0, 0xaf]],
    ['overlong three-byte', [0xe0, 0x80, 0xaf]],
    ['surrogate code point', [0xed, 0xa0, 0x80]],
    ['truncated two-byte', [0xc2]],
    ['truncated three-byte', [0xe2, 0x82]],
    ['truncated four-byte', [0xf0, 0x9f, 0x8e]],
    ['above U+10FFFF', [0xf4, 0x90, 0x80, 0x80]],
    ['invalid lead byte', [0xf5, 0x80, 0x80, 0x80]],
    ['invalid continuation byte', [0xc2, 0x20]],
  ])('rejects %s', (_label, bytes) => {
    expect(decodeStrictUtf8(new Uint8Array(bytes))).toBeNull();
  });
});

describe('FilePicker adapter', () => {
  beforeEach(() => {
    mockGetDocumentAsync.mockReset();
    mockPickerState.files.clear();
    mockPickerState.deleted.length = 0;
    mockPickerState.deleteThrows = false;
    mockPickerState.bytesThrows = false;
  });

  it('accepts any file type, copies to cache, strips BOM, and cleans the cache copy', async () => {
    const payload = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('{"format":"pharsi-backup"}')]);
    setPickedFile('file:///cache/pick.tmp', payload);
    mockGetDocumentAsync.mockResolvedValue(successResult({ name: 'my backup.json' }));

    const picker = createFilePicker();
    const outcome = await picker.pickTextFile({ maxBytes: 25 * 1024 * 1024 });

    expect(outcome).toEqual({
      ok: true,
      value: {
        fileName: 'my backup.json',
        sizeBytes: payload.length,
        content: '{"format":"pharsi-backup"}',
      },
      cleanupFailed: false,
    });
    expect(mockGetDocumentAsync).toHaveBeenCalledWith({
      type: '*/*',
      copyToCacheDirectory: true,
      multiple: false,
      base64: false,
    });
    expect(mockPickerState.deleted).toEqual(['file:///cache/pick.tmp']);
    expect(mockPickerState.files.size).toBe(0);
  });

  it('returns Cancelled with no incident and no cleanup when the picker is cancelled', async () => {
    mockGetDocumentAsync.mockResolvedValue({ canceled: true, assets: null });
    const outcome = await createFilePicker().pickTextFile({ maxBytes: 100 });
    expect(outcome).toEqual({
      ok: false,
      error: { kind: 'cancelled' },
      cleanupFailed: false,
    });
    expect(mockPickerState.deleted).toEqual([]);
  });

  it('maps a picker throw to a safe pick_copy failure without the raw message', async () => {
    mockGetDocumentAsync.mockRejectedValue(
      Object.assign(new Error('picker failed /sdcard/SECRET.json'), { code: 'EACCES' }),
    );
    const outcome = await createFilePicker().pickTextFile({ maxBytes: 100 });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toMatchObject({
      kind: 'platform_failure',
      code: IncidentCode.RESTORE_FILE_READ_FAILED,
      context: { phase: 'pick_copy', step: 'pick_source', reason: 'permission' },
    });
    expect(JSON.stringify(outcome)).not.toContain('SECRET.json');
    expect(outcome.cleanupFailed).toBe(false);
  });

  it('rejects a file larger than maxBytes by metadata and by actual bytes', async () => {
    setPickedFile('file:///cache/big.tmp', utf8('12345'));
    mockGetDocumentAsync.mockResolvedValue(
      successResult({ uri: 'file:///cache/big.tmp', name: 'big.json', size: 500 }),
    );
    let outcome = await createFilePicker().pickTextFile({ maxBytes: 100 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toMatchObject({
        kind: 'platform_failure',
        code: IncidentCode.RESTORE_FILE_TOO_LARGE,
        context: { phase: 'read', fileSizeBytes: 500 },
      });
      expect(JSON.stringify(outcome)).not.toContain('big.json');
    }
    expect(mockPickerState.deleted).toEqual(['file:///cache/big.tmp']);

    mockPickerState.deleted.length = 0;
    setPickedFile('file:///cache/grown.tmp', utf8('12345'));
    mockGetDocumentAsync.mockResolvedValue(
      successResult({ uri: 'file:///cache/grown.tmp', name: 'grown.json', size: 3 }),
    );
    outcome = await createFilePicker().pickTextFile({ maxBytes: 4 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toMatchObject({
        kind: 'platform_failure',
        code: IncidentCode.RESTORE_FILE_TOO_LARGE,
        context: { phase: 'read', fileSizeBytes: 5 },
      });
    }
    expect(mockPickerState.deleted).toEqual(['file:///cache/grown.tmp']);
  });

  it('reports invalid UTF-8 as RESTORE_PARSE_FAILED with reason utf8 and cleans temp', async () => {
    const invalid = new Uint8Array([0x7b, 0xc0, 0xaf, 0x7d]);
    setPickedFile('file:///cache/bad.tmp', invalid);
    mockGetDocumentAsync.mockResolvedValue(
      successResult({ uri: 'file:///cache/bad.tmp', name: 'bad-name.json' }),
    );
    const outcome = await createFilePicker().pickTextFile({ maxBytes: 100 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toMatchObject({
        kind: 'platform_failure',
        code: IncidentCode.RESTORE_PARSE_FAILED,
        context: { phase: 'parse', reason: 'utf8', fileSizeBytes: 4 },
      });
      expect(JSON.stringify(outcome)).not.toContain('bad-name.json');
    }
    expect(mockPickerState.deleted).toEqual(['file:///cache/bad.tmp']);
  });

  it('maps a read failure to RESTORE_FILE_READ_FAILED phase read and still cleans up', async () => {
    setPickedFile('file:///cache/read.tmp', utf8('{}'));
    mockPickerState.bytesThrows = true;
    mockGetDocumentAsync.mockResolvedValue(successResult({ uri: 'file:///cache/read.tmp' }));
    const outcome = await createFilePicker().pickTextFile({ maxBytes: 100 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toMatchObject({
        kind: 'platform_failure',
        code: IncidentCode.RESTORE_FILE_READ_FAILED,
        context: { phase: 'read', step: 'read_source' },
      });
      expect(JSON.stringify(outcome)).not.toContain('SECRET-NAME');
    }
    expect(mockPickerState.deleted).toEqual(['file:///cache/read.tmp']);
  });

  it('handles missing assets, missing names, and invalid size limits safely', async () => {
    mockGetDocumentAsync.mockResolvedValue({ canceled: false, assets: [] });
    let outcome = await createFilePicker().pickTextFile({ maxBytes: 100 });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toMatchObject({
        kind: 'platform_failure',
        code: IncidentCode.RESTORE_FILE_READ_FAILED,
        context: { phase: 'pick_copy', step: 'pick_source' },
      });
    }
    expect(mockPickerState.deleted).toEqual([]);

    setPickedFile('file:///cache/noname.tmp', utf8('{}'));
    mockGetDocumentAsync.mockResolvedValue(
      successResult({ uri: 'file:///cache/noname.tmp', name: null }),
    );
    outcome = await createFilePicker().pickTextFile({ maxBytes: 100 });
    expect(outcome).toMatchObject({
      ok: true,
      value: { fileName: 'backup.json', content: '{}' },
    });

    mockGetDocumentAsync.mockReset();
    outcome = await createFilePicker().pickTextFile({ maxBytes: -1 });
    expect(outcome.ok).toBe(false);
    expect(mockGetDocumentAsync).not.toHaveBeenCalled();
  });

  it('supports caller-supplied incident codes for other export/import flows', async () => {
    setPickedFile('file:///cache/custom.tmp', utf8('12345'));
    mockGetDocumentAsync.mockResolvedValue(successResult({ uri: 'file:///cache/custom.tmp' }));
    const outcome = await createFilePicker().pickTextFile({
      maxBytes: 2,
      failureCode: IncidentCode.BACKUP_WRITE_FAILED,
      tooLargeCode: IncidentCode.CSV_EXPORT_FAILED,
      parseFailureCode: IncidentCode.DIAGNOSTICS_EXPORT_FAILED,
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toMatchObject({
        kind: 'platform_failure',
        code: IncidentCode.CSV_EXPORT_FAILED,
      });
    }
  });

  it('reports cleanup failure without masking success or a primary failure', async () => {
    setPickedFile('file:///cache/keep.tmp', utf8('{}'));
    mockPickerState.deleteThrows = true;
    mockGetDocumentAsync.mockResolvedValue(successResult({ uri: 'file:///cache/keep.tmp' }));
    const success = await createFilePicker().pickTextFile({ maxBytes: 100 });
    expect(success).toMatchObject({
      ok: true,
      value: { content: '{}' },
      cleanupFailed: true,
    });

    mockPickerState.deleteThrows = true;
    mockPickerState.bytesThrows = true;
    const failed = await createFilePicker().pickTextFile({ maxBytes: 100 });
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error).toMatchObject({
        kind: 'platform_failure',
        code: IncidentCode.RESTORE_FILE_READ_FAILED,
      });
    }
    expect(failed.cleanupFailed).toBe(true);
  });
});
