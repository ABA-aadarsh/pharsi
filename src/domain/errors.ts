/**
 * Error taxonomy, incident code registry, and safe context types
 * (architecture spec §5.1, diagnostics spec §2, §4.3, §5).
 *
 * This module is pure data and helpers. It performs no logging.
 */

/** Every incident code in diagnostics spec §5. Exact strings, no extras. */
export enum IncidentCode {
  ASSET_LOAD_FAILED = 'ASSET_LOAD_FAILED',
  UNCAUGHT_EXCEPTION = 'UNCAUGHT_EXCEPTION',
  UNHANDLED_PROMISE_REJECTION = 'UNHANDLED_PROMISE_REJECTION',
  REACT_RENDER_ERROR = 'REACT_RENDER_ERROR',
  UNEXPECTED_ERROR = 'UNEXPECTED_ERROR',
  DB_OPEN_FAILED = 'DB_OPEN_FAILED',
  DB_MIGRATION_FAILED = 'DB_MIGRATION_FAILED',
  DB_SCHEMA_NEWER_THAN_APP = 'DB_SCHEMA_NEWER_THAN_APP',
  DB_INTEGRITY_CHECK_FAILED = 'DB_INTEGRITY_CHECK_FAILED',
  DB_QUERY_FAILED = 'DB_QUERY_FAILED',
  DB_WRITE_FAILED = 'DB_WRITE_FAILED',
  BACKUP_SERIALIZE_FAILED = 'BACKUP_SERIALIZE_FAILED',
  BACKUP_WRITE_FAILED = 'BACKUP_WRITE_FAILED',
  BACKUP_TIMESTAMP_UPDATE_FAILED = 'BACKUP_TIMESTAMP_UPDATE_FAILED',
  CSV_EXPORT_FAILED = 'CSV_EXPORT_FAILED',
  RESTORE_FILE_READ_FAILED = 'RESTORE_FILE_READ_FAILED',
  RESTORE_FILE_TOO_LARGE = 'RESTORE_FILE_TOO_LARGE',
  RESTORE_PARSE_FAILED = 'RESTORE_PARSE_FAILED',
  RESTORE_UNSUPPORTED_VERSION = 'RESTORE_UNSUPPORTED_VERSION',
  RESTORE_VALIDATION_FAILED = 'RESTORE_VALIDATION_FAILED',
  RESTORE_STAGING_FAILED = 'RESTORE_STAGING_FAILED',
  RESTORE_SWAP_FAILED = 'RESTORE_SWAP_FAILED',
  RESTORE_VERIFY_FAILED = 'RESTORE_VERIFY_FAILED',
  DIAGNOSTICS_EXPORT_FAILED = 'DIAGNOSTICS_EXPORT_FAILED',
  LOG_WRITE_FAILED = 'LOG_WRITE_FAILED',
  LOG_READ_FAILED = 'LOG_READ_FAILED',
  REMINDER_STATE_CHECK_FAILED = 'REMINDER_STATE_CHECK_FAILED',
  REMINDER_PERMISSION_REQUEST_FAILED = 'REMINDER_PERMISSION_REQUEST_FAILED',
  REMINDER_SCHEDULE_FAILED = 'REMINDER_SCHEDULE_FAILED',
  REMINDER_CANCEL_FAILED = 'REMINDER_CANCEL_FAILED',
  REMINDER_RESPONSE_HANDLING_FAILED = 'REMINDER_RESPONSE_HANDLING_FAILED',
  SYSTEM_SETTINGS_OPEN_FAILED = 'SYSTEM_SETTINGS_OPEN_FAILED',
  CAPTURE_STATUS_CHECK_FAILED = 'CAPTURE_STATUS_CHECK_FAILED',
  CAPTURE_APPS_LIST_FAILED = 'CAPTURE_APPS_LIST_FAILED',
  CAPTURE_SYNC_FAILED = 'CAPTURE_SYNC_FAILED',
  CAPTURE_READ_FAILED = 'CAPTURE_READ_FAILED',
  CAPTURE_PERMISSION_REQUEST_FAILED = 'CAPTURE_PERMISSION_REQUEST_FAILED',
  CAPTURE_SERVICE_FAILED = 'CAPTURE_SERVICE_FAILED',
}

/** Runtime list of all 38 incident codes, in registry order. */
export const INCIDENT_CODES: readonly IncidentCode[] = Object.freeze(Object.values(IncidentCode));

/** Stable validation error codes (diagnostics spec §2 and domain rules). */
export type ValidationErrorCode =
  | 'name_required'
  | 'name_too_long'
  | 'name_invalid'
  | 'name_in_use'
  | 'last_active_category'
  | 'category_in_use'
  | 'category_archived'
  | 'category_not_found'
  | 'kind_mismatch'
  | 'kind_invalid'
  | 'amount_invalid'
  | 'date_invalid'
  | 'note_invalid'
  | 'icon_invalid'
  | 'color_invalid'
  | 'input_invalid'
  | 'source_invalid';

export const VALIDATION_ERROR_CODES: readonly ValidationErrorCode[] = Object.freeze([
  'name_required',
  'name_too_long',
  'name_invalid',
  'name_in_use',
  'last_active_category',
  'category_in_use',
  'category_archived',
  'category_not_found',
  'kind_mismatch',
  'kind_invalid',
  'amount_invalid',
  'date_invalid',
  'note_invalid',
  'icon_invalid',
  'color_invalid',
  'input_invalid',
  'source_invalid',
]);

/** Canonical safe phase values (diagnostics spec §4.3). */
export const SAFE_PHASES = [
  'init',
  'open',
  'migrate',
  'integrity',
  'query',
  'write',
  'serialize',
  'temp_write',
  'temp_verify',
  'pick',
  'pick_copy',
  'read',
  'parse',
  'version_check',
  'validate',
  'stage',
  'checkpoint',
  'swap',
  'reopen',
  'verify',
  'rollback',
  'channel',
  'permission_check',
  'permission_request',
  'list',
  'schedule',
  'cancel',
  'navigate',
  'list_probes',
  'read_logs',
  'build',
  'system_copy',
  'cleanup',
  'capture',
] as const;

export type SafePhase = (typeof SAFE_PHASES)[number];

/** Canonical safe step values (diagnostics spec §4.3). */
export const SAFE_STEPS = [
  'start',
  'permission',
  'cancel_existing',
  'channel',
  'schedule',
  'list_scheduled',
  'pick_source',
  'read_source',
  'parse_source',
  'validate_source',
  'build_staging',
  'insert_categories',
  'insert_entries',
  'insert_budgets',
  'insert_settings',
  'verify_counts',
  'close_live',
  'rename_old',
  'rename_new',
  'reopen_live',
  'verify_live',
  'rollback_swap',
  'rollback_verify',
  'write_temp',
  'verify_temp',
  'save_copy',
  'cleanup_temp',
  'config_sync',
  'list_apps',
  'take_capture',
  'read_config',
  'parse_notification',
  'store_pending',
  'post_notification',
  'consume_service_health',
] as const;

export type SafeStep = (typeof SAFE_STEPS)[number];

/** Canonical safe reason values (diagnostics spec §4.3). */
export const SAFE_REASONS = [
  'schema',
  'unsupported_version',
  'parse',
  'utf8',
  'duplicate_id',
  'duplicate_name',
  'duplicate_target_month',
  'unknown_category',
  'wrong_category_kind',
  'archived_category_budget',
  'invalid_category_id',
  'invalid_entry_id',
  'invalid_budget_id',
  'no_active_category',
  'missing_kind',
  'name_not_normalised',
  'note_not_normalised',
  'future_date',
  'date_out_of_range',
  'invalid_timestamp',
  'timestamp_order',
  'amount_out_of_range',
  'invalid_month',
  'invalid_settings',
  'too_many_records',
  'not_found',
  'constraint',
  'disk',
  'permission',
  'os_error',
  'unavailable',
  'unknown',
] as const;

export type SafeReason = (typeof SAFE_REASONS)[number];

/** Canonical safe source values (diagnostics spec §4.3). */
export const SAFE_SOURCES = [
  'startup',
  'foreground',
  'settings',
  'onboarding',
  'history',
  'today',
  'budgets',
  'add',
  'edit',
  'restore',
  'backup',
  'diagnostics',
  'recovery',
  'reminder',
  'notification',
  'global',
  'capture',
] as const;

export type SafeSource = (typeof SAFE_SOURCES)[number];

/** Canonical safe trigger values (diagnostics spec §4.3). */
export const SAFE_TRIGGERS = [
  'app_start',
  'app_foreground',
  'onboarding_start',
  'toggle_on',
  'toggle_off',
  'time_change',
  'try_again',
  'restore_complete',
  'notification_tap',
  'user_retry',
  'screen_load',
  'mutation',
] as const;

export type SafeTrigger = (typeof SAFE_TRIGGERS)[number];

export const PERMISSION_STATUSES = ['granted', 'denied', 'undetermined', 'unavailable'] as const;

export type PermissionStatus = (typeof PERMISSION_STATUSES)[number];

/**
 * Allowlisted safe context keys (diagnostics spec §4.3). Every key here is
 * non-financial technical metadata. Values must obey the allowlist rules when
 * they reach the logger; domain code only supplies this typed shape.
 */
export interface SafeContext {
  readonly phase?: SafePhase;
  readonly step?: SafeStep;
  readonly reason?: SafeReason;
  readonly path?: string;
  readonly fileSizeBytes?: number;
  readonly formatVersion?: number;
  readonly expectedFormatVersion?: number;
  readonly schemaVersion?: number;
  readonly expectedSchemaVersion?: number;
  readonly expectedCount?: number;
  readonly actualCount?: number;
  readonly scheduledCount?: number;
  readonly matchingSchedule?: boolean;
  readonly sqliteCode?: number;
  readonly sqliteMessage?: string;
  readonly systemErrorCode?: string;
  readonly permissionStatus?: PermissionStatus;
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
  readonly componentName?: string;
  readonly unreadableLines?: number;
  readonly unwrittenIncidents?: number;
  readonly logFiles?: number;
  readonly retryable?: boolean;
}

/**
 * Expected owner-input or business rejection. Never an incident, and never
 * carries raw input values.
 */
export interface ValidationError {
  readonly kind: 'validation';
  readonly code: ValidationErrorCode;
  readonly field?: string;
  readonly path?: string;
  readonly context?: SafeContext;
}

export interface ValidationErrorDetails {
  readonly field?: string;
  readonly path?: string;
  readonly context?: SafeContext;
}

/** Owner dismissed a picker. Never an incident. */
export interface Cancelled {
  readonly kind: 'cancelled';
}

/** Technical failure, logged once as an incident at its operation boundary. */
export interface AppFailure {
  readonly kind: 'failure';
  readonly code: IncidentCode;
  readonly operation: string;
  readonly incidentId: string;
  readonly correlationId: string;
  readonly summary: string;
  readonly context: SafeContext;
  readonly retryable: boolean;
}

export type AppFailureInput = Omit<AppFailure, 'kind'>;

/** Error union held by services and React Query (architecture spec §5.1). */
export type AppError = ValidationError | AppFailure;

/** Complete error union a fallible domain or platform operation can return. */
export type DomainError = AppError | Cancelled;

export function validationError(
  code: ValidationErrorCode,
  details: ValidationErrorDetails = {},
): ValidationError {
  return {
    kind: 'validation',
    code,
    ...(details.field !== undefined ? { field: details.field } : {}),
    ...(details.path !== undefined ? { path: details.path } : {}),
    ...(details.context !== undefined ? { context: details.context } : {}),
  };
}

export function cancelled(): Cancelled {
  return { kind: 'cancelled' };
}

export function appFailure(input: AppFailureInput): AppFailure {
  return { kind: 'failure', ...input };
}

export function isValidationError(value: unknown): value is ValidationError {
  return (
    typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'validation'
  );
}

export function isCancelled(value: unknown): value is Cancelled {
  return (
    typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'cancelled'
  );
}

export function isAppFailure(value: unknown): value is AppFailure {
  return typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'failure';
}

export function isAppError(value: unknown): value is AppError {
  return isValidationError(value) || isAppFailure(value);
}

export function isDomainError(value: unknown): value is DomainError {
  return isAppError(value) || isCancelled(value);
}
