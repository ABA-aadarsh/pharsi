#!/usr/bin/env node
/**
 * Diagnostics artifact verifier (testing spec §5.2 flow 07, §5.3; diagnostics
 * spec §9). Validates a `pharsi-diagnostics` JSON export against the exact
 * format v1 schema, ordering/limits, required incident evidence, and canary
 * absence. Exits 1 with clear errors on any issue; prints a concise summary on
 * success.
 *
 * Usage:
 *   node scripts/verify-diagnostics-artifact.mjs <path>
 *     [--require-code CODE]...  (default: RESTORE_VALIDATION_FAILED)
 *     [--canary TEXT]...        (additional canary strings to scan for)
 */
import fs from 'node:fs';
import process from 'node:process';

const DIAGNOSTICS_FORMAT = 'pharsi-diagnostics';
const DIAGNOSTICS_FORMAT_VERSION = 1;
const COVERAGE_TEXT =
  'Native Android crashes that kill the process before JavaScript runs cannot be captured by the app logger.';
const DEFAULT_REQUIRED_CODES = ['RESTORE_VALIDATION_FAILED'];
const DEFAULT_CANARIES = ['483921', 'Rs 4,83,921', 'canary-note-7f3a', 'Food & Drink'];
const MAX_INCIDENTS = 50;
const MAX_TRACES = 100;

const OPERATION_NAMES = [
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
];

const INCIDENT_CODES = [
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

const SAFE_PHASES = [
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
];

const SAFE_STEPS = [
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
];

const SAFE_REASONS = [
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
];

const SAFE_SOURCES = [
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
];

const SAFE_TRIGGERS = [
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
];

const PERMISSION_STATUSES = ['granted', 'denied', 'undetermined', 'unavailable'];
const SAFE_CONTEXT_KEYS = [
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
];

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const UTC_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/;
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/u;
const PATH_PATTERN = /^data\.[A-Za-z0-9_.\[\]]{1,140}$/;
const SQLITE_MESSAGE_PATTERN = /^[A-Za-z0-9_ .,:()\[\]+\-]{0,200}$/;
const SYSTEM_ERROR_CODE_PATTERN = /^[A-Za-z0-9_.\-]{1,60}$/;
const COMPONENT_NAME_PATTERN = /^[A-Za-z0-9_.\-]{1,80}$/;
const ERROR_NAME_PATTERN = /^[A-Za-z0-9_]{1,60}$/;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIntegerInRange(value, min, max) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function isNullableIntegerInRange(value, min, max) {
  return value === null || isIntegerInRange(value, min, max);
}

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInMonth(year, month) {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

function isValidTimestamp(text) {
  if (typeof text !== 'string') return false;
  const match = UTC_TIMESTAMP_PATTERN.exec(text);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (year < 1 || year > 9999) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > daysInMonth(year, month)) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  return true;
}

function checkKeys(record, expectedKeys, path, errors) {
  const actual = Object.keys(record);
  const expected = new Set(expectedKeys);
  for (const key of expectedKeys) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) {
      errors.push(`${path}.${key}: missing required key`);
    }
  }
  for (const key of actual) {
    if (!expected.has(key)) errors.push(`${path}.${key}: unexpected key`);
  }
}

function validateSafeContext(context, path, errors) {
  if (!isRecord(context)) {
    errors.push(`${path}: expected an object`);
    return;
  }
  const allowed = new Set(SAFE_CONTEXT_KEYS);
  for (const [key, value] of Object.entries(context)) {
    if (!allowed.has(key)) {
      errors.push(`${path}.${key}: key is not allowed in safe context`);
      continue;
    }
    const fieldPath = `${path}.${key}`;
    switch (key) {
      case 'phase':
        if (!SAFE_PHASES.includes(value)) errors.push(`${fieldPath}: invalid phase`);
        break;
      case 'step':
        if (!SAFE_STEPS.includes(value)) errors.push(`${fieldPath}: invalid step`);
        break;
      case 'reason':
        if (!SAFE_REASONS.includes(value)) errors.push(`${fieldPath}: invalid reason`);
        break;
      case 'path':
        if (typeof value !== 'string' || !PATH_PATTERN.test(value)) {
          errors.push(`${fieldPath}: invalid validation path`);
        }
        break;
      case 'fileSizeBytes':
        if (!isIntegerInRange(value, 0, 1_000_000_000)) {
          errors.push(`${fieldPath}: invalid integer range`);
        }
        break;
      case 'formatVersion':
        if (!isIntegerInRange(value, -1, 1_000_000)) {
          errors.push(`${fieldPath}: invalid integer range`);
        }
        break;
      case 'expectedFormatVersion':
      case 'expectedSchemaVersion':
        if (!isIntegerInRange(value, 1, 1_000_000)) {
          errors.push(`${fieldPath}: invalid integer range`);
        }
        break;
      case 'schemaVersion':
      case 'expectedCount':
      case 'actualCount':
      case 'unreadableLines':
        if (!isIntegerInRange(value, 0, 1_000_000)) {
          errors.push(`${fieldPath}: invalid integer range`);
        }
        break;
      case 'scheduledCount':
        if (!isIntegerInRange(value, 0, 100)) errors.push(`${fieldPath}: invalid integer range`);
        break;
      case 'matchingSchedule':
      case 'retryable':
        if (typeof value !== 'boolean') errors.push(`${fieldPath}: expected a boolean`);
        break;
      case 'sqliteCode':
        if (!isIntegerInRange(value, -1_000_000, 1_000_000)) {
          errors.push(`${fieldPath}: invalid integer range`);
        }
        break;
      case 'sqliteMessage':
        if (typeof value !== 'string' || !SQLITE_MESSAGE_PATTERN.test(value)) {
          errors.push(`${fieldPath}: invalid sqlite message`);
        }
        break;
      case 'systemErrorCode':
        if (typeof value !== 'string' || !SYSTEM_ERROR_CODE_PATTERN.test(value)) {
          errors.push(`${fieldPath}: invalid system error code`);
        }
        break;
      case 'permissionStatus':
        if (!PERMISSION_STATUSES.includes(value))
          errors.push(`${fieldPath}: invalid permission status`);
        break;
      case 'source':
        if (!SAFE_SOURCES.includes(value)) errors.push(`${fieldPath}: invalid source`);
        break;
      case 'trigger':
        if (!SAFE_TRIGGERS.includes(value)) errors.push(`${fieldPath}: invalid trigger`);
        break;
      case 'componentName':
        if (typeof value !== 'string' || !COMPONENT_NAME_PATTERN.test(value)) {
          errors.push(`${fieldPath}: invalid component name`);
        }
        break;
      case 'unwrittenIncidents':
        if (!isIntegerInRange(value, 0, 1_000)) errors.push(`${fieldPath}: invalid integer range`);
        break;
      case 'logFiles':
        if (!isIntegerInRange(value, 0, 10)) errors.push(`${fieldPath}: invalid integer range`);
        break;
      default:
        errors.push(`${fieldPath}: unhandled safe context key`);
    }
  }
}

function validateTrace(record, path, errors) {
  if (!isRecord(record)) {
    errors.push(`${path}: expected an object`);
    return;
  }
  if (record.event === 'operation') {
    checkKeys(
      record,
      [
        'v',
        'kind',
        'ts',
        'operation',
        'correlationId',
        'event',
        'outcome',
        'durationMs',
        'context',
      ],
      path,
      errors,
    );
  } else {
    checkKeys(
      record,
      ['v', 'kind', 'ts', 'operation', 'correlationId', 'event', 'outcome', 'context'],
      path,
      errors,
    );
  }
  if (record.v !== 1) errors.push(`${path}.v: expected 1`);
  if (record.kind !== 'trace') errors.push(`${path}.kind: expected "trace"`);
  if (!isValidTimestamp(record.ts)) errors.push(`${path}.ts: invalid UTC timestamp`);
  if (!OPERATION_NAMES.includes(record.operation)) {
    errors.push(`${path}.operation: invalid operation name`);
  }
  if (typeof record.correlationId !== 'string' || !UUID_V4_PATTERN.test(record.correlationId)) {
    errors.push(`${path}.correlationId: expected a UUID v4`);
  }
  if (!['operation', 'step', 'log.recovered'].includes(record.event)) {
    errors.push(`${path}.event: invalid trace event`);
  }
  if (!['ok', 'failed', 'cancelled', 'info'].includes(record.outcome)) {
    errors.push(`${path}.outcome: invalid trace outcome`);
  }
  if (record.event === 'operation') {
    if (!isIntegerInRange(record.durationMs, 0, Number.MAX_SAFE_INTEGER)) {
      errors.push(`${path}.durationMs: required non-negative integer for operation events`);
    }
  } else if (Object.prototype.hasOwnProperty.call(record, 'durationMs')) {
    errors.push(`${path}.durationMs: only allowed for operation events`);
  }
  validateSafeContext(record.context, `${path}.context`, errors);
  if (record.event === 'step' && isRecord(record.context) && record.context.step === undefined) {
    errors.push(`${path}.context.step: step context is required for step events`);
  }
  if (
    record.event === 'log.recovered' &&
    (record.operation !== 'log.write' || record.outcome !== 'ok')
  ) {
    errors.push(`${path}: log.recovered requires operation log.write and outcome ok`);
  }
}

function validateIncident(record, path, errors) {
  if (!isRecord(record)) {
    errors.push(`${path}: expected an object`);
    return;
  }
  checkKeys(
    record,
    [
      'v',
      'kind',
      'incidentId',
      'occurredAt',
      'code',
      'operation',
      'correlationId',
      'severity',
      'summary',
      'errorName',
      'stackFrames',
      'context',
      'appVersion',
      'buildNumber',
      'androidApiLevel',
    ],
    path,
    errors,
  );
  if (record.v !== 1) errors.push(`${path}.v: expected 1`);
  if (record.kind !== 'incident') errors.push(`${path}.kind: expected "incident"`);
  if (typeof record.incidentId !== 'string' || !UUID_V4_PATTERN.test(record.incidentId)) {
    errors.push(`${path}.incidentId: expected a UUID v4`);
  }
  if (!isValidTimestamp(record.occurredAt)) {
    errors.push(`${path}.occurredAt: invalid UTC timestamp`);
  }
  if (!INCIDENT_CODES.includes(record.code)) {
    errors.push(`${path}.code: unknown incident code`);
  }
  if (!OPERATION_NAMES.includes(record.operation)) {
    errors.push(`${path}.operation: invalid operation name`);
  }
  if (typeof record.correlationId !== 'string' || !UUID_V4_PATTERN.test(record.correlationId)) {
    errors.push(`${path}.correlationId: expected a UUID v4`);
  }
  if (record.severity !== 'error') errors.push(`${path}.severity: expected "error"`);
  if (
    typeof record.summary !== 'string' ||
    record.summary.length < 1 ||
    record.summary.length > 500 ||
    CONTROL_CHARS.test(record.summary)
  ) {
    errors.push(`${path}.summary: expected 1-500 safe characters`);
  }
  if (typeof record.errorName !== 'string' || !ERROR_NAME_PATTERN.test(record.errorName)) {
    errors.push(`${path}.errorName: invalid sanitized error name`);
  }
  if (!Array.isArray(record.stackFrames)) {
    errors.push(`${path}.stackFrames: expected an array`);
  } else {
    if (record.stackFrames.length > 40) errors.push(`${path}.stackFrames: at most 40 frames`);
    record.stackFrames.forEach((frame, index) => {
      if (
        typeof frame !== 'string' ||
        frame.length > 300 ||
        CONTROL_CHARS.test(frame) ||
        !frame.startsWith('at ')
      ) {
        errors.push(`${path}.stackFrames[${index}]: invalid stack frame`);
      }
    });
  }
  validateSafeContext(record.context, `${path}.context`, errors);
  if (
    typeof record.appVersion !== 'string' ||
    record.appVersion.length < 1 ||
    record.appVersion.length > 64 ||
    CONTROL_CHARS.test(record.appVersion)
  ) {
    errors.push(`${path}.appVersion: expected 1-64 safe characters`);
  }
  if (!isIntegerInRange(record.buildNumber, 0, Number.MAX_SAFE_INTEGER)) {
    errors.push(`${path}.buildNumber: expected a non-negative integer`);
  }
  if (!isIntegerInRange(record.androidApiLevel, 0, 10_000)) {
    errors.push(`${path}.androidApiLevel: expected an integer from 0 to 10000`);
  }
}

function validateApp(app, errors) {
  if (!isRecord(app)) {
    errors.push('$.app: expected an object');
    return;
  }
  checkKeys(
    app,
    ['name', 'version', 'buildNumber', 'packageName', 'expoSdk', 'reactNative'],
    '$.app',
    errors,
  );
  for (const key of ['name', 'version', 'packageName', 'expoSdk', 'reactNative']) {
    if (typeof app[key] !== 'string' || app[key].length < 1) {
      errors.push(`$.app.${key}: expected a non-empty string`);
    }
  }
  if (!isIntegerInRange(app.buildNumber, 0, Number.MAX_SAFE_INTEGER)) {
    errors.push('$.app.buildNumber: expected a non-negative integer');
  }
}

function validateDevice(device, errors) {
  if (!isRecord(device)) {
    errors.push('$.device: expected an object');
    return;
  }
  checkKeys(
    device,
    ['manufacturer', 'model', 'androidVersion', 'apiLevel', 'timeZone'],
    '$.device',
    errors,
  );
  for (const key of ['manufacturer', 'model', 'androidVersion', 'timeZone']) {
    if (typeof device[key] !== 'string') errors.push(`$.device.${key}: expected a string`);
  }
  if (!isIntegerInRange(device.apiLevel, 0, Number.MAX_SAFE_INTEGER)) {
    errors.push('$.device.apiLevel: expected a non-negative integer');
  }
}

function validateState(state, errors) {
  if (!isRecord(state)) {
    errors.push('$.state: expected an object');
    return;
  }
  checkKeys(
    state,
    ['database', 'onboardingCompleted', 'themeMode', 'reminder', 'backup', 'log'],
    '$.state',
    errors,
  );
  if (state.onboardingCompleted !== null && typeof state.onboardingCompleted !== 'boolean') {
    errors.push('$.state.onboardingCompleted: expected a boolean or null');
  }
  if (state.themeMode !== null && !['system', 'light', 'dark'].includes(state.themeMode)) {
    errors.push('$.state.themeMode: expected system, light, dark, or null');
  }

  if (!isRecord(state.database)) {
    errors.push('$.state.database: expected an object');
  } else {
    checkKeys(
      state.database,
      ['status', 'schemaVersion', 'integrityCheck'],
      '$.state.database',
      errors,
    );
    if (!['ok', 'unavailable'].includes(state.database.status)) {
      errors.push('$.state.database.status: expected "ok" or "unavailable"');
    }
    if (!isNullableIntegerInRange(state.database.schemaVersion, 0, 1_000_000)) {
      errors.push('$.state.database.schemaVersion: expected an integer or null');
    }
    if (!['ok', 'failed', 'unavailable'].includes(state.database.integrityCheck)) {
      errors.push('$.state.database.integrityCheck: expected "ok", "failed", or "unavailable"');
    }
  }

  if (!isRecord(state.reminder)) {
    errors.push('$.state.reminder: expected an object');
  } else {
    checkKeys(
      state.reminder,
      [
        'preferenceEnabled',
        'hour',
        'minute',
        'permissionStatus',
        'scheduledCount',
        'matchingSchedule',
      ],
      '$.state.reminder',
      errors,
    );
    const reminder = state.reminder;
    if (reminder.preferenceEnabled !== null && typeof reminder.preferenceEnabled !== 'boolean') {
      errors.push('$.state.reminder.preferenceEnabled: expected a boolean or null');
    }
    if (!isNullableIntegerInRange(reminder.hour, 0, 23)) {
      errors.push('$.state.reminder.hour: expected an integer 0-23 or null');
    }
    if (!isNullableIntegerInRange(reminder.minute, 0, 59)) {
      errors.push('$.state.reminder.minute: expected an integer 0-59 or null');
    }
    if (!PERMISSION_STATUSES.includes(reminder.permissionStatus)) {
      errors.push('$.state.reminder.permissionStatus: invalid permission status');
    }
    if (!isNullableIntegerInRange(reminder.scheduledCount, 0, 100)) {
      errors.push('$.state.reminder.scheduledCount: expected an integer 0-100 or null');
    }
    if (reminder.matchingSchedule !== null && typeof reminder.matchingSchedule !== 'boolean') {
      errors.push('$.state.reminder.matchingSchedule: expected a boolean or null');
    }
  }

  if (!isRecord(state.backup)) {
    errors.push('$.state.backup: expected an object');
  } else {
    checkKeys(
      state.backup,
      ['lastBackupAt', 'lastBackupFileName', 'lastBackupAgeDays', 'stale'],
      '$.state.backup',
      errors,
    );
    const backup = state.backup;
    if (backup.lastBackupAt !== null && !isValidTimestamp(backup.lastBackupAt)) {
      errors.push('$.state.backup.lastBackupAt: expected a UTC timestamp or null');
    }
    if (backup.lastBackupFileName !== null && typeof backup.lastBackupFileName !== 'string') {
      errors.push('$.state.backup.lastBackupFileName: expected a string or null');
    }
    if (!isNullableIntegerInRange(backup.lastBackupAgeDays, 0, 1_000_000)) {
      errors.push('$.state.backup.lastBackupAgeDays: expected an integer or null');
    }
    if (backup.stale !== null && typeof backup.stale !== 'boolean') {
      errors.push('$.state.backup.stale: expected a boolean or null');
    }
  }

  if (!isRecord(state.log)) {
    errors.push('$.state.log: expected an object');
  } else {
    checkKeys(
      state.log,
      ['writeStatus', 'readStatus', 'filesPresent', 'unwrittenIncidents', 'unreadableLines'],
      '$.state.log',
      errors,
    );
    const log = state.log;
    if (!['ok', 'degraded'].includes(log.writeStatus)) {
      errors.push('$.state.log.writeStatus: expected "ok" or "degraded"');
    }
    if (!['ok', 'partial'].includes(log.readStatus)) {
      errors.push('$.state.log.readStatus: expected "ok" or "partial"');
    }
    if (!isIntegerInRange(log.filesPresent, 0, 10)) {
      errors.push('$.state.log.filesPresent: expected an integer 0-10');
    }
    if (!isIntegerInRange(log.unwrittenIncidents, 0, 1_000)) {
      errors.push('$.state.log.unwrittenIncidents: expected an integer 0-1000');
    }
    if (!isIntegerInRange(log.unreadableLines, 0, 1_000_000)) {
      errors.push('$.state.log.unreadableLines: expected an integer 0-1000000');
    }
  }
}

function validateDocument(document, errors) {
  if (!isRecord(document)) {
    errors.push('$: expected a JSON object');
    return;
  }
  checkKeys(
    document,
    [
      'format',
      'formatVersion',
      'generatedAt',
      'app',
      'device',
      'state',
      'incidents',
      'trace',
      'limits',
    ],
    '$',
    errors,
  );
  if (document.format !== DIAGNOSTICS_FORMAT) {
    errors.push(`$.format: expected "${DIAGNOSTICS_FORMAT}"`);
  }
  if (document.formatVersion !== DIAGNOSTICS_FORMAT_VERSION) {
    errors.push(`$.formatVersion: expected ${String(DIAGNOSTICS_FORMAT_VERSION)}`);
  }
  if (!isValidTimestamp(document.generatedAt)) {
    errors.push('$.generatedAt: invalid UTC timestamp');
  }
  validateApp(document.app, errors);
  validateDevice(document.device, errors);
  validateState(document.state, errors);

  if (!isRecord(document.limits)) {
    errors.push('$.limits: expected an object');
  } else {
    checkKeys(document.limits, ['coverage'], '$.limits', errors);
    if (document.limits.coverage !== COVERAGE_TEXT) {
      errors.push('$.limits.coverage: coverage text does not match the v1 document');
    }
  }

  if (!Array.isArray(document.incidents)) {
    errors.push('$.incidents: expected an array');
  } else {
    if (document.incidents.length > MAX_INCIDENTS) {
      errors.push(`$.incidents: at most ${String(MAX_INCIDENTS)} incidents are allowed`);
    }
    const seenIds = new Set();
    document.incidents.forEach((incident, index) => {
      const path = `$.incidents[${String(index)}]`;
      validateIncident(incident, path, errors);
      if (isRecord(incident)) {
        if (typeof incident.incidentId === 'string') {
          if (seenIds.has(incident.incidentId)) {
            errors.push(`${path}.incidentId: duplicate incident id`);
          }
          seenIds.add(incident.incidentId);
        }
        if (index > 0) {
          const previous = document.incidents[index - 1];
          if (
            isRecord(previous) &&
            isValidTimestamp(previous.occurredAt) &&
            isValidTimestamp(incident.occurredAt)
          ) {
            if (incident.occurredAt > previous.occurredAt) {
              errors.push(`${path}: incidents must be newest first`);
            } else if (
              incident.occurredAt === previous.occurredAt &&
              typeof previous.incidentId === 'string' &&
              typeof incident.incidentId === 'string' &&
              incident.incidentId > previous.incidentId
            ) {
              errors.push(`${path}: incidents at the same time must be ordered by id descending`);
            }
          }
        }
      }
    });
  }

  if (!Array.isArray(document.trace)) {
    errors.push('$.trace: expected an array');
  } else {
    if (document.trace.length > MAX_TRACES) {
      errors.push(`$.trace: at most ${String(MAX_TRACES)} trace records are allowed`);
    }
    document.trace.forEach((trace, index) => {
      const path = `$.trace[${String(index)}]`;
      validateTrace(trace, path, errors);
      if (index > 0) {
        const previous = document.trace[index - 1];
        if (
          isRecord(previous) &&
          isRecord(trace) &&
          isValidTimestamp(previous.ts) &&
          isValidTimestamp(trace.ts) &&
          trace.ts < previous.ts
        ) {
          errors.push(`${path}: trace records must be oldest to newest`);
        }
      }
    });
  }
}

function parseCli(argv) {
  let filePath = null;
  const requiredCodes = [];
  const canaries = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--require-code' || arg === '--canary') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${arg} requires a value`);
      }
      if (arg === '--require-code') requiredCodes.push(value);
      else canaries.push(value);
      index += 1;
      continue;
    }
    if (arg.startsWith('--require-code=')) {
      requiredCodes.push(arg.slice('--require-code='.length));
      continue;
    }
    if (arg.startsWith('--canary=')) {
      canaries.push(arg.slice('--canary='.length));
      continue;
    }
    if (arg.startsWith('--')) throw new Error(`Unknown option: ${arg}`);
    if (filePath !== null) throw new Error(`Unexpected extra argument: ${arg}`);
    filePath = arg;
  }
  if (filePath === null) throw new Error('Missing diagnostics artifact path');
  return {
    filePath,
    requiredCodes: requiredCodes.length > 0 ? requiredCodes : DEFAULT_REQUIRED_CODES,
    canaries: [...DEFAULT_CANARIES, ...canaries.filter((value) => value.length > 0)],
  };
}

function verifyArtifact(filePath, requiredCodes, canaries) {
  const errors = [];
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    return {
      errors: [`Cannot read file: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
  if (raw.startsWith('\uFEFF')) {
    errors.push('File must be UTF-8 without a BOM');
    raw = raw.slice(1);
  }
  let document;
  try {
    document = JSON.parse(raw);
  } catch (error) {
    return {
      errors: [`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
  validateDocument(document, errors);

  if (isRecord(document) && Array.isArray(document.incidents)) {
    for (const code of requiredCodes) {
      const matches = document.incidents.filter(
        (incident) => isRecord(incident) && incident.code === code,
      );
      if (matches.length === 0) {
        errors.push(`Required incident code not found: ${code}`);
        continue;
      }
      for (const incident of matches) {
        if (
          typeof incident.correlationId !== 'string' ||
          !UUID_V4_PATTERN.test(incident.correlationId)
        ) {
          errors.push(`Incident ${code}: missing or invalid correlationId`);
        }
        if (!OPERATION_NAMES.includes(incident.operation)) {
          errors.push(`Incident ${code}: missing or invalid operation`);
        }
        if (!isRecord(incident.context)) {
          errors.push(`Incident ${code}: missing context`);
        }
      }
    }
  }

  const serialized = JSON.stringify(document);
  for (const canary of canaries) {
    if (raw.includes(canary) || serialized.includes(canary)) {
      errors.push(`Canary leak detected: "${canary}"`);
    }
  }

  return {
    errors,
    summary: {
      incidentCount: Array.isArray(document?.incidents) ? document.incidents.length : 0,
      traceCount: Array.isArray(document?.trace) ? document.trace.length : 0,
      requiredCodes,
      canaryCount: canaries.length,
    },
  };
}

function main() {
  let parsed;
  try {
    parsed = parseCli(process.argv.slice(2));
  } catch (error) {
    console.error(
      `verify-diagnostics-artifact: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
    return;
  }
  const result = verifyArtifact(parsed.filePath, parsed.requiredCodes, parsed.canaries);
  if (result.errors.length > 0) {
    console.error(`verify-diagnostics-artifact: FAILED (${parsed.filePath})`);
    for (const error of result.errors) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }
  const summary = result.summary;
  console.log(
    `verify-diagnostics-artifact: OK (${parsed.filePath}) — ${DIAGNOSTICS_FORMAT} v${String(DIAGNOSTICS_FORMAT_VERSION)}, ${String(summary.incidentCount)} incident(s), ${String(summary.traceCount)} trace(s), codes: ${summary.requiredCodes.join(', ')}, ${String(summary.canaryCount)} canaries clean`,
  );
}

main();
