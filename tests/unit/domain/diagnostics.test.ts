import {
  COMPONENT_NAME_PATTERN,
  ERROR_NAME_PATTERN,
  MAX_STACK_FRAMES,
  MAX_STACK_FRAME_LENGTH,
  OPERATION_NAMES,
  SAFE_CONTEXT_CODE_PATTERN,
  SAFE_CONTEXT_KEYS,
  SAFE_CONTEXT_PATH_PATTERN,
  SAFE_CONTEXT_SQLITE_MESSAGE_PATTERN,
  extractErrorName,
  extractStackTrace,
  isLogIncidentCode,
  isOperationName,
  isSafeContextKey,
  isSafePhaseValue,
  isSafeReasonValue,
  isSafeSourceValue,
  isSafeStepValue,
  isSafeTriggerValue,
  isValidSafeContextValue,
  readErrorStack,
  sanitizeContext,
  sanitizeContextWithReport,
  sanitizeErrorName,
  scrubStack,
} from '@/domain/diagnostics';
import { IncidentCode } from '@/domain/errors';

const VALID_CONTEXT = {
  phase: 'validate',
  step: 'validate_source',
  reason: 'unknown_category',
  path: 'data.entries[12].categoryId',
  fileSizeBytes: 4821,
  formatVersion: 1,
  expectedFormatVersion: 1,
  schemaVersion: 1,
  expectedSchemaVersion: 1,
  expectedCount: 2,
  actualCount: 1,
  scheduledCount: 1,
  matchingSchedule: true,
  sqliteCode: 19,
  sqliteMessage: 'UNIQUE constraint failed: categories.name_key',
  systemErrorCode: 'EACCES',
  permissionStatus: 'granted',
  source: 'restore',
  trigger: 'user_retry',
  componentName: 'diagnostics.probe.logs',
  unreadableLines: 3,
  unwrittenIncidents: 2,
  logFiles: 3,
  retryable: false,
} as const;

describe('diagnostics domain constants and guards', () => {
  it('lists the canonical operations and recognizes them', () => {
    expect(OPERATION_NAMES).toContain('backup.restore.preview');
    expect(OPERATION_NAMES).toContain('log.write');
    expect(OPERATION_NAMES).toContain('react.render');
    for (const operation of [
      'capture.getSettings',
      'capture.saveWatchedApps',
      'capture.syncConfig',
      'capture.listInstalledApps',
      'capture.takeCapture',
      'capture.consumeServiceFailures',
    ]) {
      expect(OPERATION_NAMES).toContain(operation);
      expect(isOperationName(operation)).toBe(true);
    }
    expect(OPERATION_NAMES).toHaveLength(43);
    expect(isOperationName('entry.create')).toBe(true);
    expect(isOperationName('entries.create')).toBe(false);
    expect(isOperationName(null)).toBe(false);
  });

  it('validates path regex and safe field patterns', () => {
    expect(SAFE_CONTEXT_PATH_PATTERN.test('data.entries[12].amountMinor')).toBe(true);
    expect(SAFE_CONTEXT_PATH_PATTERN.test('data.settings')).toBe(true);
    expect(SAFE_CONTEXT_PATH_PATTERN.test('data.')).toBe(false);
    expect(SAFE_CONTEXT_PATH_PATTERN.test('formatVersion')).toBe(false);
    expect(SAFE_CONTEXT_PATH_PATTERN.test('data.a-b')).toBe(false);
    expect(SAFE_CONTEXT_PATH_PATTERN.test(`data.${'a'.repeat(141)}`)).toBe(false);
    expect(SAFE_CONTEXT_SQLITE_MESSAGE_PATTERN.test('UNIQUE constraint (a, b)')).toBe(true);
    expect(SAFE_CONTEXT_SQLITE_MESSAGE_PATTERN.test('bad\u0000message')).toBe(false);
    expect(SAFE_CONTEXT_CODE_PATTERN.test('EACCES')).toBe(true);
    expect(SAFE_CONTEXT_CODE_PATTERN.test('bad code')).toBe(false);
    expect(COMPONENT_NAME_PATTERN.test('probe.logs')).toBe(true);
    expect(COMPONENT_NAME_PATTERN.test('probe logs')).toBe(false);
    expect(ERROR_NAME_PATTERN.test('BackupValidationError')).toBe(true);
    expect(ERROR_NAME_PATTERN.test('bad name')).toBe(false);
  });

  it('recognizes allowlisted keys and enum guards', () => {
    expect(SAFE_CONTEXT_KEYS).toHaveLength(24);
    expect(isSafeContextKey('amountMinor')).toBe(false);
    expect(isSafeContextKey('phase')).toBe(true);
    expect(isSafePhaseValue('write')).toBe(true);
    expect(isSafePhaseValue('not_a_phase')).toBe(false);
    expect(isSafeStepValue('verify_counts')).toBe(true);
    expect(isSafeStepValue('bad')).toBe(false);
    expect(isSafeReasonValue('archived_category_budget')).toBe(true);
    expect(isSafeReasonValue('bad')).toBe(false);
    expect(isSafeSourceValue('diagnostics')).toBe(true);
    expect(isSafeSourceValue('capture')).toBe(true);
    expect(isSafeSourceValue('bad')).toBe(false);
    expect(isSafePhaseValue('capture')).toBe(true);
    for (const step of [
      'config_sync',
      'list_apps',
      'take_capture',
      'read_config',
      'parse_notification',
      'store_pending',
      'post_notification',
      'consume_service_health',
    ]) {
      expect(isSafeStepValue(step)).toBe(true);
    }
    expect(isSafeTriggerValue('notification_tap')).toBe(true);
    expect(isSafeTriggerValue('bad')).toBe(false);
    expect(isLogIncidentCode(IncidentCode.LOG_READ_FAILED)).toBe(true);
    expect(isLogIncidentCode('NOT_A_CODE')).toBe(false);
    expect(isLogIncidentCode(42)).toBe(false);
  });
});

describe('safe context sanitizer', () => {
  it('keeps every allowlisted key with a valid value and reports nothing dropped', () => {
    const result = sanitizeContextWithReport(VALID_CONTEXT);
    expect(result.droppedKeys).toEqual([]);
    expect(result.context).toEqual(VALID_CONTEXT);
    expect(sanitizeContext(VALID_CONTEXT)).toEqual(VALID_CONTEXT);
  });

  it('drops unknown keys and wrong-typed or out-of-pattern values without throwing', () => {
    const result = sanitizeContextWithReport({
      phase: 'validate',
      amountMinor: 123456789,
      note: 'CANARY-NOTE',
      categoryName: 'CANARY-CATEGORY',
      path: 'not-a-path',
      fileSizeBytes: -1,
      formatVersion: 1_000_001,
      expectedFormatVersion: 0,
      schemaVersion: -1,
      expectedSchemaVersion: 0,
      expectedCount: 1.5,
      actualCount: 1_000_001,
      scheduledCount: 101,
      matchingSchedule: 'yes',
      sqliteCode: 1_000_001,
      sqliteMessage: 'bad; DROP TABLE',
      systemErrorCode: 'bad code',
      permissionStatus: 'maybe',
      source: 'nowhere',
      trigger: 'never',
      componentName: 'bad name',
      unreadableLines: -1,
      unwrittenIncidents: 1_001,
      logFiles: 11,
      retryable: 1,
      step: 'nope',
      reason: 'nope',
    });
    expect(result.context).toEqual({ phase: 'validate' });
    expect(result.droppedKeys).toEqual(
      expect.arrayContaining([
        'amountMinor',
        'note',
        'categoryName',
        'path',
        'fileSizeBytes',
        'permissionStatus',
        'retryable',
      ]),
    );
    expect(JSON.stringify(result)).not.toContain('CANARY');
  });

  it('accepts values at every numeric and enum boundary', () => {
    expect(isValidSafeContextValue('fileSizeBytes', 0)).toBe(true);
    expect(isValidSafeContextValue('fileSizeBytes', 1_000_000_000)).toBe(true);
    expect(isValidSafeContextValue('formatVersion', -1)).toBe(true);
    expect(isValidSafeContextValue('formatVersion', 1_000_000)).toBe(true);
    expect(isValidSafeContextValue('expectedFormatVersion', 1_000_000)).toBe(true);
    expect(isValidSafeContextValue('sqliteCode', -1_000_000)).toBe(true);
    expect(isValidSafeContextValue('sqliteCode', 1_000_000)).toBe(true);
    expect(isValidSafeContextValue('scheduledCount', 0)).toBe(true);
    expect(isValidSafeContextValue('scheduledCount', 100)).toBe(true);
    expect(isValidSafeContextValue('unwrittenIncidents', 1_000)).toBe(true);
    expect(isValidSafeContextValue('logFiles', 10)).toBe(true);
    expect(isValidSafeContextValue('unreadableLines', 1_000_000)).toBe(true);
    expect(isValidSafeContextValue('sqliteMessage', '')).toBe(true);
    expect(isValidSafeContextValue('componentName', 'a'.repeat(80))).toBe(true);
    expect(isValidSafeContextValue('componentName', 'a'.repeat(81))).toBe(false);
    expect(isValidSafeContextValue('systemErrorCode', 'a'.repeat(60))).toBe(true);
    expect(isValidSafeContextValue('systemErrorCode', 'a'.repeat(61))).toBe(false);
    expect(isValidSafeContextValue('sqliteMessage', 'a'.repeat(201))).toBe(false);
  });

  it('accepts capture vocabulary and still rejects unknown keys and values', () => {
    const captureContext = {
      phase: 'capture',
      step: 'consume_service_health',
      reason: 'os_error',
      source: 'capture',
      trigger: 'app_foreground',
    };
    expect(sanitizeContextWithReport(captureContext)).toEqual({
      context: captureContext,
      droppedKeys: [],
    });
    for (const step of [
      'config_sync',
      'list_apps',
      'take_capture',
      'read_config',
      'parse_notification',
      'store_pending',
      'post_notification',
      'consume_service_health',
    ]) {
      expect(sanitizeContext({ phase: 'capture', step }).step).toBe(step);
    }
    const rejected = sanitizeContextWithReport({
      source: 'capture',
      phase: 'not_a_phase',
      step: 'not_a_step',
      packageName: 'com.canary.bank',
      appLabel: 'CANARY APP',
      amount: 'CANARY_AMOUNT',
      phrase: 'CANARY_PHRASE',
      notificationText: 'CANARY_PHRASE_7f3a',
    });
    expect(rejected.context).toEqual({ source: 'capture' });
    expect(rejected.droppedKeys).toEqual(
      expect.arrayContaining([
        'phase',
        'step',
        'packageName',
        'appLabel',
        'amount',
        'phrase',
        'notificationText',
      ]),
    );
    expect(JSON.stringify(rejected)).not.toContain('CANARY');
    expect(SAFE_CONTEXT_KEYS).not.toContain('packageName');
    expect(SAFE_CONTEXT_KEYS).not.toContain('amount');
    expect(SAFE_CONTEXT_KEYS).not.toContain('phrase');
  });

  it('handles non-objects, arrays, and throwing inputs safely', () => {
    expect(sanitizeContextWithReport(null)).toEqual({ context: {}, droppedKeys: [] });
    expect(sanitizeContextWithReport('text')).toEqual({ context: {}, droppedKeys: [] });
    expect(sanitizeContextWithReport([1, 2])).toEqual({ context: {}, droppedKeys: [] });
    const throwing = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('boom');
        },
        getOwnPropertyDescriptor() {
          throw new Error('boom');
        },
      },
    );
    expect(sanitizeContextWithReport(throwing)).toEqual({ context: {}, droppedKeys: [] });
  });
});

describe('error name and stack scrubbing', () => {
  it('sanitizes error constructor names', () => {
    expect(sanitizeErrorName('BackupValidationError')).toBe('BackupValidationError');
    expect(sanitizeErrorName('bad name')).toBe('Error');
    expect(sanitizeErrorName('a'.repeat(61))).toBe('Error');
    expect(sanitizeErrorName(undefined)).toBe('Error');
    expect(extractErrorName(new RangeError('x'))).toBe('RangeError');
    expect(extractErrorName({ name: 'Custom_Error2' })).toBe('Custom_Error2');
    expect(extractErrorName({ name: 'bad name!' })).toBe('Error');
    expect(extractErrorName(null)).toBe('Error');

    class OddError extends Error {
      override name = 'bad name!';
    }
    expect(extractErrorName(new OddError('x'))).toBe('OddError');

    const throwing = new Proxy(
      {},
      {
        get() {
          throw new Error('getter threw');
        },
      },
    );
    expect(extractErrorName(throwing)).toBe('Error');
    expect(readErrorStack(throwing)).toBeUndefined();

    const throwingStackObject = {
      get stack(): string {
        throw new Error('stack getter threw');
      },
    };
    expect(readErrorStack(throwingStackObject)).toBeUndefined();
    const throwingNameObject = {
      get name(): string {
        throw new Error('name getter threw');
      },
    };
    expect(extractErrorName(throwingNameObject)).toBe('Error');
  });

  it('keeps only at-frames, drops the message line, strips controls, truncates and caps', () => {
    const stack = [
      'Error: CANARY-MESSAGE-123456',
      '    at validateBackup (src/core/backup-codec.ts:118:11)',
      'not a frame',
      '    at second\u0000frame (src/a.ts:1:2)',
      '  \tat third (src/b.ts:3:4)',
    ].join('\n');
    expect(scrubStack(stack)).toEqual([
      'at validateBackup (src/core/backup-codec.ts:118:11)',
      'at secondframe (src/a.ts:1:2)',
      'at third (src/b.ts:3:4)',
    ]);
    expect(JSON.stringify(scrubStack(stack))).not.toContain('CANARY');
    expect(scrubStack('single line')).toEqual([]);
    expect(scrubStack(undefined)).toEqual([]);
    expect(scrubStack(42)).toEqual([]);
    expect(scrubStack('Error: x\n')).toEqual([]);
    const longFrame = `Error: x\nat ${'a'.repeat(400)}`;
    expect(scrubStack(longFrame)[0]).toHaveLength(MAX_STACK_FRAME_LENGTH);
    const manyFrames = [
      'Error: x',
      ...Array.from({ length: 60 }, (_, i) => `at frame${String(i)} (src/f.ts:${String(i)}:1)`),
    ].join('\n');
    expect(scrubStack(manyFrames)).toHaveLength(MAX_STACK_FRAMES);
  });

  it('reads raw stacks and scrubs error-like objects', () => {
    const error = new Error('CANARY');
    expect(readErrorStack(error)).toContain('CANARY');
    expect(extractStackTrace(error).join('\n')).not.toContain('CANARY');
    expect(readErrorStack({ stack: 'Error: x\nat f (a:1:2)' })).toBe('Error: x\nat f (a:1:2)');
    expect(readErrorStack(null)).toBeUndefined();
    expect(extractStackTrace(null)).toEqual([]);
  });
});
