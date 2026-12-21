import {
  IncidentCode,
  INCIDENT_CODES,
  PERMISSION_STATUSES,
  SAFE_PHASES,
  SAFE_REASONS,
  SAFE_SOURCES,
  SAFE_STEPS,
  SAFE_TRIGGERS,
  VALIDATION_ERROR_CODES,
  appFailure,
  cancelled,
  isAppError,
  isAppFailure,
  isCancelled,
  isDomainError,
  isValidationError,
  validationError,
  type AppFailure,
  type SafeContext,
} from '@/domain/errors';

const EXPECTED_INCIDENT_CODES = [
  'ASSET_LOAD_FAILED',
  'UNCAUGHT_EXCEPTION',
  'UNHANDLED_PROMISE_REJECTION',
  'REACT_RENDER_ERROR',
  'UNEXPECTED_ERROR',
  'DB_OPEN_FAILED',
  'DB_MIGRATION_FAILED',
  'DB_SCHEMA_NEWER_THAN_APP',
  'DB_INTEGRITY_CHECK_FAILED',
  'DB_QUERY_FAILED',
  'DB_WRITE_FAILED',
  'BACKUP_SERIALIZE_FAILED',
  'BACKUP_WRITE_FAILED',
  'BACKUP_TIMESTAMP_UPDATE_FAILED',
  'CSV_EXPORT_FAILED',
  'RESTORE_FILE_READ_FAILED',
  'RESTORE_FILE_TOO_LARGE',
  'RESTORE_PARSE_FAILED',
  'RESTORE_UNSUPPORTED_VERSION',
  'RESTORE_VALIDATION_FAILED',
  'RESTORE_STAGING_FAILED',
  'RESTORE_SWAP_FAILED',
  'RESTORE_VERIFY_FAILED',
  'DIAGNOSTICS_EXPORT_FAILED',
  'LOG_WRITE_FAILED',
  'LOG_READ_FAILED',
  'REMINDER_STATE_CHECK_FAILED',
  'REMINDER_PERMISSION_REQUEST_FAILED',
  'REMINDER_SCHEDULE_FAILED',
  'REMINDER_CANCEL_FAILED',
  'REMINDER_RESPONSE_HANDLING_FAILED',
  'SYSTEM_SETTINGS_OPEN_FAILED',
  'CAPTURE_STATUS_CHECK_FAILED',
  'CAPTURE_APPS_LIST_FAILED',
  'CAPTURE_SYNC_FAILED',
  'CAPTURE_READ_FAILED',
  'CAPTURE_PERMISSION_REQUEST_FAILED',
  'CAPTURE_SERVICE_FAILED',
];

describe('Incident code registry', () => {
  it('contains exactly the 38 diagnostics spec codes with exact strings', () => {
    expect(EXPECTED_INCIDENT_CODES).toHaveLength(38);
    expect(INCIDENT_CODES).toEqual(EXPECTED_INCIDENT_CODES);
    expect(INCIDENT_CODES).toHaveLength(38);
    expect(new Set(INCIDENT_CODES).size).toBe(38);
    for (const code of EXPECTED_INCIDENT_CODES) {
      expect(IncidentCode[code as keyof typeof IncidentCode]).toBe(code);
    }
    expect(Object.values(IncidentCode)).toEqual(EXPECTED_INCIDENT_CODES);
  });
});

describe('Safe context vocabularies', () => {
  it('keeps canonical phase/step/reason/source/trigger values without duplicates', () => {
    expect(new Set(SAFE_PHASES).size).toBe(SAFE_PHASES.length);
    expect(new Set(SAFE_STEPS).size).toBe(SAFE_STEPS.length);
    expect(new Set(SAFE_REASONS).size).toBe(SAFE_REASONS.length);
    expect(new Set(SAFE_SOURCES).size).toBe(SAFE_SOURCES.length);
    expect(new Set(SAFE_TRIGGERS).size).toBe(SAFE_TRIGGERS.length);
    expect(SAFE_PHASES).toContain('system_copy');
    expect(SAFE_PHASES).toContain('cleanup');
    expect(SAFE_PHASES).toContain('capture');
    expect(SAFE_STEPS).toContain('rollback_verify');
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
      expect(SAFE_STEPS).toContain(step);
    }
    expect(SAFE_REASONS).toContain('archived_category_budget');
    expect(SAFE_REASONS).toContain('unknown');
    expect(SAFE_SOURCES).toContain('notification');
    expect(SAFE_SOURCES).toContain('capture');
    expect(SAFE_TRIGGERS).toContain('notification_tap');
    expect(PERMISSION_STATUSES).toEqual(['granted', 'denied', 'undetermined', 'unavailable']);
  });

  it('exposes validation error codes without duplicates', () => {
    const codes = VALIDATION_ERROR_CODES;
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of [
      'name_required',
      'name_too_long',
      'name_in_use',
      'last_active_category',
      'category_in_use',
      'category_archived',
      'kind_mismatch',
      'amount_invalid',
      'date_invalid',
      'note_invalid',
      'input_invalid',
      'source_invalid',
    ]) {
      expect(codes).toContain(code);
    }
  });
});

describe('Error constructors and guards', () => {
  it('builds a validation error with optional details', () => {
    expect(validationError('name_required')).toEqual({
      kind: 'validation',
      code: 'name_required',
    });
    const context: SafeContext = { phase: 'validate', reason: 'schema', retryable: false };
    expect(
      validationError('input_invalid', { field: 'name', path: 'data.entries[0]', context }),
    ).toEqual({
      kind: 'validation',
      code: 'input_invalid',
      field: 'name',
      path: 'data.entries[0]',
      context,
    });
  });

  it('builds Cancelled and AppFailure values', () => {
    expect(cancelled()).toEqual({ kind: 'cancelled' });
    const input: Omit<AppFailure, 'kind'> = {
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.create',
      incidentId: 'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
      correlationId: '6a1f9a3e-0d6d-4ec1-a3f1-8a1d5f0d1b2c',
      summary: 'A database write or transaction failed.',
      context: { phase: 'write', retryable: true },
      retryable: true,
    };
    expect(appFailure(input)).toEqual({ kind: 'failure', ...input });
  });

  it('narrows errors with runtime guards and rejects non-errors', () => {
    const validation = validationError('amount_invalid');
    const failure = appFailure({
      code: IncidentCode.UNEXPECTED_ERROR,
      operation: 'test',
      incidentId: 'id',
      correlationId: 'cid',
      summary: 'summary',
      context: {},
      retryable: false,
    });
    const cancel = cancelled();
    expect(isValidationError(validation)).toBe(true);
    expect(isValidationError(failure)).toBe(false);
    expect(isAppFailure(failure)).toBe(true);
    expect(isAppFailure(validation)).toBe(false);
    expect(isCancelled(cancel)).toBe(true);
    expect(isCancelled(validation)).toBe(false);
    expect(isAppError(validation)).toBe(true);
    expect(isAppError(failure)).toBe(true);
    expect(isAppError(cancel)).toBe(false);
    expect(isDomainError(validation)).toBe(true);
    expect(isDomainError(cancel)).toBe(true);
    expect(isDomainError(null)).toBe(false);
    expect(isDomainError('failure')).toBe(false);
    expect(isValidationError(undefined)).toBe(false);
    expect(isCancelled({ kind: 'other' })).toBe(false);
    expect(isAppFailure({})).toBe(false);
  });
});
