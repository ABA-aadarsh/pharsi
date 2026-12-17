import type { SaveDocumentsOptions, SaveDocumentsResponse } from '@react-native-documents/picker';
import { IncidentCode } from '@/domain/errors';
import { APP_DIRECTORIES } from '@/platform/contracts';
import { createFileExporter } from '@/platform/file-export';
import { createMemoryFileStore } from '@/testing/platform-fakes';

const mockSaveDocuments = jest.fn<
  Promise<readonly SaveDocumentsResponse[]>,
  [SaveDocumentsOptions]
>();

jest.mock('@react-native-documents/picker', () => ({
  saveDocuments: (options: SaveDocumentsOptions) => mockSaveDocuments(options),
  errorCodes: {
    OPERATION_CANCELED: 'OPERATION_CANCELED',
    IN_PROGRESS: 'ASYNC_OP_IN_PROGRESS',
    UNABLE_TO_OPEN_FILE_TYPE: 'UNABLE_TO_OPEN_FILE_TYPE',
    NULL_PRESENTER: 'NULL_PRESENTER',
  },
  isErrorWithCode: (error: unknown): boolean =>
    typeof error === 'object' && error !== null && 'code' in error,
}));

const BASE_REQUEST = {
  fileName: 'pharsi-backup-20261217-210000.json',
  mimeType: 'application/json',
  content: '{"format":"pharsi-backup"}\n',
  tempDirectory: APP_DIRECTORIES.exports,
  failureCode: IncidentCode.BACKUP_WRITE_FAILED,
};

function cancelledError(): Error {
  return Object.assign(new Error('picker cancelled'), { code: 'OPERATION_CANCELED' });
}

describe('FileExporter adapter', () => {
  beforeEach(() => {
    mockSaveDocuments.mockReset();
  });

  it('writes temp, verifies read-back, opens Save As, and cleans temp on success', async () => {
    const fileStore = createMemoryFileStore();
    const verify = jest.fn(() => true);
    mockSaveDocuments.mockImplementation(() => {
      fileStore.operations.push('saveDocuments');
      return Promise.resolve([{ uri: 'content://dest', name: 'renamed.json', error: null }]);
    });

    const exporter = createFileExporter({
      fileStore,
      newId: () => 'fixed-id',
    });
    const outcome = await exporter.saveTextFile({ ...BASE_REQUEST, verify });

    expect(outcome).toEqual({
      ok: true,
      value: { fileName: BASE_REQUEST.fileName },
      cleanupFailed: false,
    });
    expect(verify).toHaveBeenCalledWith(BASE_REQUEST.content);

    const ops = fileStore.operations;
    const writeIndex = ops.findIndex((op) => op.startsWith('writeText:'));
    const readIndex = ops.findIndex((op) => op.startsWith('readText:'));
    const saveIndex = ops.indexOf('saveDocuments');
    const deleteIndex = ops.findIndex((op) => op.startsWith('delete:'));
    expect(writeIndex).toBeGreaterThanOrEqual(0);
    expect(readIndex).toBeGreaterThan(writeIndex);
    expect(saveIndex).toBeGreaterThan(readIndex);
    expect(deleteIndex).toBeGreaterThan(saveIndex);

    const saveCall = mockSaveDocuments.mock.calls[0]?.[0];
    expect(saveCall).toEqual({
      sourceUris: ['file:///fake/cache/exports/.pharsi-export-fixed-id.tmp'],
      fileName: BASE_REQUEST.fileName,
      mimeType: 'application/json',
      copy: false,
    });
    expect(
      ops.some((op) => op.includes('writeText:') && op.includes('.pharsi-export-fixed-id.tmp')),
    ).toBe(true);
  });

  it('returns Cancelled without an incident when the Save As picker is cancelled', async () => {
    const fileStore = createMemoryFileStore();
    mockSaveDocuments.mockRejectedValue(cancelledError());
    const exporter = createFileExporter({ fileStore, newId: () => 'cancel-id' });

    const outcome = await exporter.saveTextFile(BASE_REQUEST);
    expect(outcome).toEqual({
      ok: false,
      error: { kind: 'cancelled' },
      cleanupFailed: false,
    });
    expect(fileStore.operations.some((op) => op.startsWith('delete:'))).toBe(true);
  });

  it.each([
    ['empty result array', []],
    [
      'multiple results',
      [
        { uri: 'content://one', name: 'one.json', error: null },
        { uri: 'content://two', name: 'two.json', error: null },
      ],
    ],
    [
      'single result with non-null error',
      [{ uri: 'content://one', name: 'picked.json', error: 'copy failed' }],
    ],
    ['single result with missing error field', [{ uri: 'content://one', name: 'picked.json' }]],
  ])(
    'treats %s as a system_copy failure even though saveDocuments resolved',
    async (_label, responses) => {
      const fileStore = createMemoryFileStore();
      mockSaveDocuments.mockResolvedValue(responses as unknown as readonly SaveDocumentsResponse[]);
      const exporter = createFileExporter({ fileStore, newId: () => 'copy-id' });

      const outcome = await exporter.saveTextFile(BASE_REQUEST);
      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.error).toMatchObject({
        kind: 'platform_failure',
        code: IncidentCode.BACKUP_WRITE_FAILED,
        context: { phase: 'system_copy', step: 'save_copy' },
      });
      expect(outcome.cleanupFailed).toBe(false);
      expect(JSON.stringify(outcome)).not.toContain('picked.json');
      expect(fileStore.operations.some((op) => op.startsWith('delete:'))).toBe(true);
    },
  );

  it('maps a rejected saveDocuments call to system_copy with no raw error data', async () => {
    const fileStore = createMemoryFileStore();
    mockSaveDocuments.mockRejectedValue(
      Object.assign(new Error('copy failed for /sdcard/SECRET-NAME.json'), {
        code: 'EACCES',
      }),
    );
    const exporter = createFileExporter({ fileStore, newId: () => 'reject-id' });

    const outcome = await exporter.saveTextFile(BASE_REQUEST);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toMatchObject({
      kind: 'platform_failure',
      code: IncidentCode.BACKUP_WRITE_FAILED,
      context: {
        phase: 'system_copy',
        step: 'save_copy',
        reason: 'permission',
        systemErrorCode: 'EACCES',
      },
    });
    expect(JSON.stringify(outcome)).not.toContain('SECRET-NAME');
    expect(JSON.stringify(outcome)).not.toContain('/sdcard');
    expect(outcome.cleanupFailed).toBe(false);
  });

  it('maps a temp write failure to temp_write and still attempts cleanup', async () => {
    const fileStore = createMemoryFileStore();
    fileStore.failNext('writeText', { reason: 'disk', systemErrorCode: 'ENOSPC' });
    const exporter = createFileExporter({ fileStore, newId: () => 'write-id' });

    const outcome = await exporter.saveTextFile(BASE_REQUEST);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toMatchObject({
      kind: 'platform_failure',
      code: IncidentCode.BACKUP_WRITE_FAILED,
      context: {
        phase: 'temp_write',
        step: 'write_temp',
        reason: 'disk',
        systemErrorCode: 'ENOSPC',
      },
    });
    expect(mockSaveDocuments).not.toHaveBeenCalled();
    expect(fileStore.operations.some((op) => op.startsWith('delete:'))).toBe(true);
  });

  it('maps a temp read-back failure to temp_verify', async () => {
    const fileStore = createMemoryFileStore();
    fileStore.failNext('readText', { reason: 'os_error' });
    const exporter = createFileExporter({ fileStore, newId: () => 'read-id' });

    const outcome = await exporter.saveTextFile(BASE_REQUEST);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toMatchObject({
      kind: 'platform_failure',
      code: IncidentCode.BACKUP_WRITE_FAILED,
      context: { phase: 'temp_verify', step: 'verify_temp' },
    });
    expect(mockSaveDocuments).not.toHaveBeenCalled();
    expect(fileStore.operations.some((op) => op.startsWith('delete:'))).toBe(true);
  });

  it('fails temp_verify for empty content, a false verifier, or a throwing verifier', async () => {
    const fileStore = createMemoryFileStore();
    const exporter = createFileExporter({ fileStore });

    const empty = await exporter.saveTextFile({ ...BASE_REQUEST, content: '' });
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.error).toMatchObject({
        kind: 'platform_failure',
        context: { phase: 'temp_verify', step: 'verify_temp' },
      });
    }

    const falseVerify = await exporter.saveTextFile({
      ...BASE_REQUEST,
      verify: () => false,
    });
    expect(falseVerify.ok).toBe(false);
    if (!falseVerify.ok) {
      expect(falseVerify.error).toMatchObject({
        kind: 'platform_failure',
        context: { phase: 'temp_verify', step: 'verify_temp' },
      });
    }

    const throwingVerify = await exporter.saveTextFile({
      ...BASE_REQUEST,
      verify: () => {
        throw new Error('bad json CANARY-VALUE');
      },
    });
    expect(throwingVerify.ok).toBe(false);
    if (!throwingVerify.ok) {
      expect(throwingVerify.error).toMatchObject({
        kind: 'platform_failure',
        context: { phase: 'temp_verify', step: 'verify_temp', reason: 'unknown' },
      });
      expect(JSON.stringify(throwingVerify)).not.toContain('CANARY-VALUE');
    }
    expect(mockSaveDocuments).not.toHaveBeenCalled();
  });

  it('maps an unexpected thrown error to a safe failure and preserves cleanup', async () => {
    const fileStore = createMemoryFileStore();
    fileStore.uriFor = () => {
      throw Object.assign(new Error('unexpected /secret/path CANARY'), { code: 'EUNEXPECTED' });
    };
    const exporter = createFileExporter({ fileStore, newId: () => 'unexpected-id' });

    const outcome = await exporter.saveTextFile(BASE_REQUEST);
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toMatchObject({
      kind: 'platform_failure',
      code: IncidentCode.BACKUP_WRITE_FAILED,
      context: { phase: 'write', reason: 'os_error', systemErrorCode: 'EUNEXPECTED' },
    });
    expect(JSON.stringify(outcome)).not.toContain('CANARY');
    expect(JSON.stringify(outcome)).not.toContain('/secret');
    expect(fileStore.operations.some((op) => op.startsWith('delete:'))).toBe(true);
  });

  it('never masks the primary outcome when cleanup fails', async () => {
    const fileStore = createMemoryFileStore();
    fileStore.failNext('delete', { reason: 'os_error' });
    mockSaveDocuments.mockResolvedValue([
      { uri: 'content://dest', name: 'file.json', error: null },
    ]);
    const exporter = createFileExporter({ fileStore, newId: () => 'cleanup-success' });

    const success = await exporter.saveTextFile(BASE_REQUEST);
    expect(success).toMatchObject({
      ok: true,
      value: { fileName: BASE_REQUEST.fileName },
      cleanupFailed: true,
    });

    const cancelStore = createMemoryFileStore();
    cancelStore.failNext('delete', { reason: 'os_error' });
    mockSaveDocuments.mockRejectedValue(cancelledError());
    const cancelled = await createFileExporter({ fileStore: cancelStore }).saveTextFile(
      BASE_REQUEST,
    );
    expect(cancelled).toEqual({
      ok: false,
      error: { kind: 'cancelled' },
      cleanupFailed: true,
    });

    const failStore = createMemoryFileStore();
    failStore.failNext('writeText', { reason: 'disk' });
    failStore.failNext('delete', { reason: 'os_error' });
    const failed = await createFileExporter({ fileStore: failStore }).saveTextFile(BASE_REQUEST);
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error).toMatchObject({
        kind: 'platform_failure',
        context: { phase: 'temp_write', step: 'write_temp', reason: 'disk' },
      });
    }
    expect(failed.cleanupFailed).toBe(true);
  });

  it('uses the caller failure code for CSV and diagnostics exports', async () => {
    const fileStore = createMemoryFileStore();
    fileStore.failNext('writeText', { reason: 'disk' });
    const exporter = createFileExporter({ fileStore });

    const csv = await exporter.saveTextFile({
      ...BASE_REQUEST,
      fileName: 'pharsi-entries-20261217-210000.csv',
      mimeType: 'text/csv',
      content: '\uFEFFDate,Type,Category,Amount (Rs),Note\r\n',
      failureCode: IncidentCode.CSV_EXPORT_FAILED,
    });
    expect(csv.ok).toBe(false);
    if (!csv.ok) {
      expect(csv.error).toMatchObject({
        kind: 'platform_failure',
        code: IncidentCode.CSV_EXPORT_FAILED,
      });
    }

    fileStore.failNext('writeText', { reason: 'disk' });
    const diagnostics = await exporter.saveTextFile({
      ...BASE_REQUEST,
      failureCode: IncidentCode.DIAGNOSTICS_EXPORT_FAILED,
    });
    expect(diagnostics.ok).toBe(false);
    if (!diagnostics.ok) {
      expect(diagnostics.error).toMatchObject({
        kind: 'platform_failure',
        code: IncidentCode.DIAGNOSTICS_EXPORT_FAILED,
      });
    }
  });
});
