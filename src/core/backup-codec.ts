/**
 * Backup format v1/v2 codec: strict Zod shape schemas, domain/cross-field
 * validation, version-newer detection, deterministic serialization, UTF-8
 * decoding, parsing, and size limits (backup spec §1, §4.1; domain spec §5).
 *
 * Errors carry only allowlisted reasons and safe paths; failing values never
 * appear in error messages, paths, or contexts.
 */
import { z } from 'zod';
import { IncidentCode, type SafeContext } from '@/domain/errors';
import { MAX_CAPTURE_SOURCES, isValidCapturePackageName } from '@/domain/capture';
import {
  MIN_LOCAL_DATE,
  addDays,
  compareLocalDates,
  isValidLocalDate,
  isValidMonthKey,
  parseMonthKey,
  type LocalDate,
} from '@/domain/dates';
import { isValidAmountMinor, toMinorUnits } from '@/domain/money';
import {
  compareUtcTimestamps,
  countCodePoints,
  deriveNameKey,
  hasControlCharacters,
  isColorKey,
  isIconKey,
  isNormalizedText,
  isPresetStyleId,
  isValidUtcTimestamp,
  isUuidV4,
} from '@/domain/validation';
import { err, ok, type Result } from '@/domain/result';
import type { Category } from '@/domain/categories';
import type { Entry } from '@/domain/entries';
import type { BudgetVersion } from '@/domain/budgets';
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BACKUP_VALIDATION_REASONS,
  MAX_BACKUP_BYTES,
  type BackupBudgetVersionSerializable,
  type BackupCategorySerializable,
  type BackupDocument,
  type BackupEntrySerializable,
  type BackupFormatVersion,
  type BackupSerializeInput,
  type BackupValidationReason,
  type ValidatedBackup,
} from '@/domain/backup';
import { localFileTimestamp } from '@/core/filenames';

export const BACKUP_MIME_TYPE = 'application/json';
export const SUPPORTED_FORMAT_VERSION = 2 as const;

export { MAX_BACKUP_BYTES };
export { BACKUP_FORMAT, BACKUP_FORMAT_VERSION, BACKUP_VALIDATION_REASONS };

/** Local-time backup file name: `pharsi-backup-YYYYMMDD-HHmmss.json`. */
export function backupFileName(instant: Date, timeZone: string): string {
  return `pharsi-backup-${localFileTimestamp(instant, timeZone)}.json`;
}

export interface BackupValidationError {
  readonly kind: 'validation';
  readonly code: IncidentCode.RESTORE_VALIDATION_FAILED;
  readonly reason: BackupValidationReason;
  readonly path: string;
  readonly message: string;
}

export interface BackupUnsupportedVersionError {
  readonly kind: 'unsupported_version';
  readonly code: IncidentCode.RESTORE_UNSUPPORTED_VERSION;
  readonly reason: 'unsupported_version';
  readonly path: string;
  readonly formatVersion: number;
  readonly expectedFormatVersion: typeof SUPPORTED_FORMAT_VERSION;
  readonly message: string;
}

export interface BackupParseError {
  readonly kind: 'parse';
  readonly code: IncidentCode.RESTORE_PARSE_FAILED;
  readonly reason: 'parse' | 'utf8';
  readonly message: string;
  readonly position?: number | undefined;
}

export interface BackupTooLargeError {
  readonly kind: 'too_large';
  readonly code: IncidentCode.RESTORE_FILE_TOO_LARGE;
  readonly message: string;
  readonly fileSizeBytes: number;
}

export type BackupShapeError = BackupValidationError | BackupUnsupportedVersionError;
export type BackupTextError = BackupShapeError | BackupParseError;
export type BackupBytesError = BackupTextError | BackupTooLargeError;

export interface BackupValidationOptions {
  /** Validating device's local calendar date for range and one-day tolerance. */
  readonly today: LocalDate;
}

const VALIDATION_MESSAGE = 'The selected file failed Pharsi backup validation.';
const UNSUPPORTED_MESSAGE = 'The backup format version is newer than this app supports.';
const PARSE_MESSAGE = 'The restore file is not valid UTF-8 JSON.';
const TOO_LARGE_MESSAGE = 'The selected restore file exceeds the size limit.';

function validationFailure(reason: BackupValidationReason, path: string): BackupValidationError {
  return {
    kind: 'validation',
    code: IncidentCode.RESTORE_VALIDATION_FAILED,
    reason,
    path,
    message: VALIDATION_MESSAGE,
  };
}

function unsupportedFailure(formatVersion: number): BackupUnsupportedVersionError {
  return {
    kind: 'unsupported_version',
    code: IncidentCode.RESTORE_UNSUPPORTED_VERSION,
    reason: 'unsupported_version',
    path: 'data.meta.formatVersion',
    formatVersion,
    expectedFormatVersion: SUPPORTED_FORMAT_VERSION,
    message: UNSUPPORTED_MESSAGE,
  };
}

function parseFailure(reason: 'parse' | 'utf8', position?: number): BackupParseError {
  return {
    kind: 'parse',
    code: IncidentCode.RESTORE_PARSE_FAILED,
    reason,
    message: PARSE_MESSAGE,
    ...(position !== undefined ? { position } : {}),
  };
}

function tooLargeFailure(fileSizeBytes: number): BackupTooLargeError {
  return {
    kind: 'too_large',
    code: IncidentCode.RESTORE_FILE_TOO_LARGE,
    message: TOO_LARGE_MESSAGE,
    fileSizeBytes,
  };
}

/** Convert any backup codec error to the allowlisted safe incident context. */
export function backupErrorToSafeContext(error: BackupBytesError): SafeContext {
  switch (error.kind) {
    case 'unsupported_version':
      return {
        phase: 'version_check',
        reason: 'unsupported_version',
        path: error.path,
        formatVersion: error.formatVersion,
        expectedFormatVersion: error.expectedFormatVersion,
      };
    case 'validation':
      return { phase: 'validate', reason: error.reason, path: error.path };
    case 'parse':
      return { phase: 'parse', reason: error.reason };
    case 'too_large':
      return { phase: 'read', fileSizeBytes: error.fileSizeBytes };
  }
}

export function isBackupFileTooLarge(byteLength: number): boolean {
  return byteLength > MAX_BACKUP_BYTES;
}

/** Validate the restore byte-size limit before decoding. */
export function validateBackupByteLength(byteLength: number): Result<number, BackupTooLargeError> {
  if (!Number.isSafeInteger(byteLength) || byteLength < 0) {
    return err(tooLargeFailure(0));
  }
  if (isBackupFileTooLarge(byteLength)) return err(tooLargeFailure(byteLength));
  return ok(byteLength);
}

/** Zod strict shape schemas: exact keys and primitive types only per version. */
const settingsShapeSchemaV1 = z.strictObject({
  themeMode: z.string(),
  reminderEnabled: z.boolean(),
  reminderHour: z.number(),
  reminderMinute: z.number(),
  trackingStartedOn: z.string(),
});

// captureSources is validated semantically so every violation (missing,
// wrong type, length, order, duplicates, invalid package) maps to the single
// allowlisted invalid_settings failure at data.settings.captureSources.
const settingsShapeSchemaV2 = z.strictObject({
  themeMode: z.string(),
  reminderEnabled: z.boolean(),
  reminderHour: z.number(),
  reminderMinute: z.number(),
  trackingStartedOn: z.string(),
  captureSources: z.unknown().optional(),
});

const categoryShapeSchema = z.strictObject({
  id: z.string(),
  kind: z.string(),
  name: z.string(),
  iconKey: z.string(),
  colorKey: z.string(),
  sortOrder: z.number(),
  isArchived: z.boolean(),
  archivedAt: z.string().nullable(),
  createdOn: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const entryShapeSchema = z.strictObject({
  id: z.string(),
  kind: z.string(),
  amountMinor: z.number(),
  categoryId: z.string(),
  note: z.string().nullable(),
  occurredOn: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const budgetShapeSchema = z.strictObject({
  id: z.string(),
  scope: z.string(),
  categoryId: z.string().nullable(),
  effectiveFromMonth: z.number(),
  amountMinor: z.number().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const backupShapeSchemaV1 = z.strictObject({
  format: z.string(),
  formatVersion: z.number(),
  exportedAt: z.string(),
  appVersion: z.string(),
  buildNumber: z.number(),
  data: z.strictObject({
    settings: settingsShapeSchemaV1,
    categories: z.array(categoryShapeSchema),
    entries: z.array(entryShapeSchema),
    budgetVersions: z.array(budgetShapeSchema),
  }),
});

const backupShapeSchemaV2 = z.strictObject({
  format: z.string(),
  formatVersion: z.number(),
  exportedAt: z.string(),
  appVersion: z.string(),
  buildNumber: z.number(),
  data: z.strictObject({
    settings: settingsShapeSchemaV2,
    categories: z.array(categoryShapeSchema),
    entries: z.array(entryShapeSchema),
    budgetVersions: z.array(budgetShapeSchema),
  }),
});

type BackupShapeV1 = z.infer<typeof backupShapeSchemaV1>;
type BackupShapeV2 = z.infer<typeof backupShapeSchemaV2>;
type BackupShape = BackupShapeV1 | BackupShapeV2;

interface RawSettingsShape {
  readonly themeMode: string;
  readonly reminderEnabled: boolean;
  readonly reminderHour: number;
  readonly reminderMinute: number;
  readonly trackingStartedOn: string;
  readonly captureSources?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function detectNewerFormatVersion(value: unknown): number | null {
  if (!isRecord(value)) return null;
  if (value.format !== BACKUP_FORMAT) return null;
  const version = value.formatVersion;
  if (
    typeof version === 'number' &&
    Number.isInteger(version) &&
    version > SUPPORTED_FORMAT_VERSION
  ) {
    return version;
  }
  return null;
}

const SAFE_SEGMENT = /^[A-Za-z0-9_]+$/;

function formatDataPath(segments: readonly PropertyKey[]): string {
  let result = 'data';
  for (const segment of segments) {
    if (typeof segment === 'number' && Number.isSafeInteger(segment) && segment >= 0) {
      result += `[${String(segment)}]`;
      continue;
    }
    if (typeof segment === 'string' && SAFE_SEGMENT.test(segment)) {
      result += `.${segment}`;
      continue;
    }
    result += '._';
  }
  if (result === 'data') return 'data.root';
  return result;
}

function pathFromZodIssue(path: readonly PropertyKey[] | undefined): string {
  if (path === undefined || path.length === 0) return 'data.meta.root';
  if (path[0] === 'data') {
    if (path.length === 1) return 'data.root';
    return formatDataPath(path.slice(1));
  }
  const rest = path.map((segment) => (typeof segment === 'number' ? segment : String(segment)));
  return `data.meta.${formatDataPath(rest).slice('data.'.length)}`;
}

function metaPath(field: string): string {
  return `data.meta.${field}`;
}

function settingsPath(field?: string): string {
  return field === undefined ? 'data.settings' : `data.settings.${field}`;
}

function categoryPath(index: number, field?: string): string {
  const base = `data.categories[${String(index)}]`;
  return field === undefined ? base : `${base}.${field}`;
}

function entryPath(index: number, field?: string): string {
  const base = `data.entries[${String(index)}]`;
  return field === undefined ? base : `${base}.${field}`;
}

function budgetPath(index: number, field?: string): string {
  const base = `data.budgetVersions[${String(index)}]`;
  return field === undefined ? base : `${base}.${field}`;
}

function validateDateText(
  text: string,
  maxDate: LocalDate,
  path: string,
): Result<LocalDate, BackupValidationError> {
  if (!isValidLocalDate(text) || compareLocalDates(text, MIN_LOCAL_DATE) < 0) {
    return err(validationFailure('date_out_of_range', path));
  }
  if (compareLocalDates(text, maxDate) > 0) {
    return err(validationFailure('future_date', path));
  }
  return ok(text);
}

function validateTimestamps(
  createdAt: string,
  updatedAt: string,
  createdPath: string,
  updatedPath: string,
): BackupValidationError | null {
  if (!isValidUtcTimestamp(createdAt)) {
    return validationFailure('invalid_timestamp', createdPath);
  }
  if (!isValidUtcTimestamp(updatedAt)) {
    return validationFailure('invalid_timestamp', updatedPath);
  }
  if (compareUtcTimestamps(updatedAt, createdAt) < 0) {
    return validationFailure('timestamp_order', updatedPath);
  }
  return null;
}

function validateMeta(raw: BackupShape): BackupValidationError | null {
  if (raw.format !== BACKUP_FORMAT) {
    return validationFailure('schema', metaPath('format'));
  }
  if (
    !Number.isSafeInteger(raw.formatVersion) ||
    (raw.formatVersion !== 1 && raw.formatVersion !== 2)
  ) {
    return validationFailure('schema', metaPath('formatVersion'));
  }
  if (!isValidUtcTimestamp(raw.exportedAt)) {
    return validationFailure('invalid_timestamp', metaPath('exportedAt'));
  }
  if (!/^\d+\.\d+\.\d+$/.test(raw.appVersion)) {
    return validationFailure('schema', metaPath('appVersion'));
  }
  if (!Number.isSafeInteger(raw.buildNumber) || raw.buildNumber < 0) {
    return validationFailure('schema', metaPath('buildNumber'));
  }
  return null;
}

interface ValidatedSettings {
  readonly themeMode: 'system' | 'light' | 'dark';
  readonly reminderEnabled: boolean;
  readonly reminderHour: number;
  readonly reminderMinute: number;
  readonly trackingStartedOn: LocalDate;
  readonly captureSources: readonly string[];
}

function validateCaptureSources(
  rawSources: unknown,
): Result<readonly string[], BackupValidationError> {
  if (!Array.isArray(rawSources) || rawSources.length > MAX_CAPTURE_SOURCES) {
    return err(validationFailure('invalid_settings', settingsPath('captureSources')));
  }
  const sources: string[] = [];
  let previous: string | null = null;
  for (const source of rawSources) {
    if (typeof source !== 'string' || !isValidCapturePackageName(source)) {
      return err(validationFailure('invalid_settings', settingsPath('captureSources')));
    }
    if (previous !== null && !(previous < source)) {
      return err(validationFailure('invalid_settings', settingsPath('captureSources')));
    }
    previous = source;
    sources.push(source);
  }
  return ok(sources);
}

function validateSettingsShape(
  settings: RawSettingsShape,
  maxDate: LocalDate,
  formatVersion: BackupFormatVersion,
): Result<ValidatedSettings, BackupValidationError> {
  if (
    settings.themeMode !== 'system' &&
    settings.themeMode !== 'light' &&
    settings.themeMode !== 'dark'
  ) {
    return err(validationFailure('invalid_settings', settingsPath('themeMode')));
  }
  if (
    !Number.isSafeInteger(settings.reminderHour) ||
    settings.reminderHour < 0 ||
    settings.reminderHour > 23
  ) {
    return err(validationFailure('invalid_settings', settingsPath('reminderHour')));
  }
  if (
    !Number.isSafeInteger(settings.reminderMinute) ||
    settings.reminderMinute < 0 ||
    settings.reminderMinute > 59
  ) {
    return err(validationFailure('invalid_settings', settingsPath('reminderMinute')));
  }
  const dateResult = validateDateText(
    settings.trackingStartedOn,
    maxDate,
    settingsPath('trackingStartedOn'),
  );
  if (!dateResult.ok) return dateResult;
  const captureSourcesResult =
    formatVersion === 2
      ? validateCaptureSources(settings.captureSources)
      : ok<readonly string[]>([]);
  if (!captureSourcesResult.ok) return captureSourcesResult;
  return ok({
    themeMode: settings.themeMode,
    reminderEnabled: settings.reminderEnabled,
    reminderHour: settings.reminderHour,
    reminderMinute: settings.reminderMinute,
    trackingStartedOn: dateResult.value,
    captureSources: captureSourcesResult.value,
  });
}

function validateCategories(
  rawCategories: readonly BackupShape['data']['categories'][number][],
  maxDate: LocalDate,
): Result<
  { readonly categories: readonly Category[]; readonly byId: ReadonlyMap<string, Category> },
  BackupValidationError
> {
  const categories: Category[] = [];
  const byId = new Map<string, Category>();
  const activeNames = new Map<string, number>();

  for (let index = 0; index < rawCategories.length; index += 1) {
    const raw = rawCategories[index];
    if (raw === undefined) continue;
    if (!isUuidV4(raw.id) && !isPresetStyleId(raw.id)) {
      return err(validationFailure('invalid_category_id', categoryPath(index, 'id')));
    }
    if (byId.has(raw.id)) {
      return err(validationFailure('duplicate_id', categoryPath(index, 'id')));
    }
    if (raw.kind !== 'expense' && raw.kind !== 'income') {
      return err(validationFailure('schema', categoryPath(index, 'kind')));
    }
    if (
      !isNormalizedText(raw.name) ||
      countCodePoints(raw.name) < 1 ||
      countCodePoints(raw.name) > 30
    ) {
      return err(validationFailure('name_not_normalised', categoryPath(index, 'name')));
    }
    if (hasControlCharacters(raw.name)) {
      return err(validationFailure('name_not_normalised', categoryPath(index, 'name')));
    }
    const nameKey = deriveNameKey(raw.name);
    if (countCodePoints(nameKey) < 1 || countCodePoints(nameKey) > 60) {
      return err(validationFailure('name_not_normalised', categoryPath(index, 'name')));
    }
    if (!raw.isArchived) {
      const activeKey = `${raw.kind}\u0000${nameKey}`;
      if (activeNames.has(activeKey)) {
        return err(validationFailure('duplicate_name', categoryPath(index, 'name')));
      }
      activeNames.set(activeKey, index);
    }
    if (!isIconKey(raw.iconKey)) {
      return err(validationFailure('schema', categoryPath(index, 'iconKey')));
    }
    if (!isColorKey(raw.colorKey)) {
      return err(validationFailure('schema', categoryPath(index, 'colorKey')));
    }
    if (!Number.isSafeInteger(raw.sortOrder) || raw.sortOrder < 0) {
      return err(validationFailure('schema', categoryPath(index, 'sortOrder')));
    }
    if (raw.isArchived) {
      if (raw.archivedAt === null || !isValidUtcTimestamp(raw.archivedAt)) {
        return err(validationFailure('invalid_timestamp', categoryPath(index, 'archivedAt')));
      }
    } else if (raw.archivedAt !== null) {
      return err(validationFailure('invalid_timestamp', categoryPath(index, 'archivedAt')));
    }
    const createdOnResult = validateDateText(
      raw.createdOn,
      maxDate,
      categoryPath(index, 'createdOn'),
    );
    if (!createdOnResult.ok) return createdOnResult;
    const timestampFailure = validateTimestamps(
      raw.createdAt,
      raw.updatedAt,
      categoryPath(index, 'createdAt'),
      categoryPath(index, 'updatedAt'),
    );
    if (timestampFailure !== null) return err(timestampFailure);

    const category: Category = {
      id: raw.id,
      kind: raw.kind,
      name: raw.name,
      nameKey,
      iconKey: raw.iconKey,
      colorKey: raw.colorKey,
      sortOrder: raw.sortOrder,
      isArchived: raw.isArchived,
      archivedAt: raw.archivedAt,
      createdOn: createdOnResult.value,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    };
    categories.push(category);
    byId.set(category.id, category);
  }

  let activeExpense = 0;
  let activeIncome = 0;
  for (const category of categories) {
    if (category.isArchived) continue;
    if (category.kind === 'expense') activeExpense += 1;
    else activeIncome += 1;
  }
  if (categories.length === 0 || activeExpense + activeIncome === 0) {
    return err(validationFailure('no_active_category', 'data.categories'));
  }
  if (activeExpense === 0 || activeIncome === 0) {
    return err(validationFailure('missing_kind', 'data.categories'));
  }
  return ok({ categories, byId });
}

function validateEntries(
  rawEntries: readonly BackupShape['data']['entries'][number][],
  categoriesById: ReadonlyMap<string, Category>,
  maxDate: LocalDate,
): Result<readonly Entry[], BackupValidationError> {
  const entries: Entry[] = [];
  const seenIds = new Set<string>();

  for (let index = 0; index < rawEntries.length; index += 1) {
    const raw = rawEntries[index];
    if (raw === undefined) continue;
    if (!isUuidV4(raw.id)) {
      return err(validationFailure('invalid_entry_id', entryPath(index, 'id')));
    }
    if (seenIds.has(raw.id)) {
      return err(validationFailure('duplicate_id', entryPath(index, 'id')));
    }
    seenIds.add(raw.id);
    if (raw.kind !== 'expense' && raw.kind !== 'income') {
      return err(validationFailure('schema', entryPath(index, 'kind')));
    }
    if (!isValidAmountMinor(raw.amountMinor)) {
      return err(validationFailure('amount_out_of_range', entryPath(index, 'amountMinor')));
    }
    const category = categoriesById.get(raw.categoryId);
    if (category === undefined) {
      return err(validationFailure('unknown_category', entryPath(index, 'categoryId')));
    }
    if (category.kind !== raw.kind) {
      return err(validationFailure('wrong_category_kind', entryPath(index, 'categoryId')));
    }
    if (raw.note !== null) {
      if (
        hasControlCharacters(raw.note) ||
        !isNormalizedText(raw.note) ||
        countCodePoints(raw.note) < 1 ||
        countCodePoints(raw.note) > 200
      ) {
        return err(validationFailure('note_not_normalised', entryPath(index, 'note')));
      }
    }
    const occurredResult = validateDateText(
      raw.occurredOn,
      maxDate,
      entryPath(index, 'occurredOn'),
    );
    if (!occurredResult.ok) return occurredResult;
    const timestampFailure = validateTimestamps(
      raw.createdAt,
      raw.updatedAt,
      entryPath(index, 'createdAt'),
      entryPath(index, 'updatedAt'),
    );
    if (timestampFailure !== null) return err(timestampFailure);
    const amountMinor = toMinorUnits(raw.amountMinor);
    if (amountMinor === null) {
      return err(validationFailure('amount_out_of_range', entryPath(index, 'amountMinor')));
    }
    entries.push({
      id: raw.id,
      kind: raw.kind,
      amountMinor,
      categoryId: raw.categoryId,
      note: raw.note,
      occurredOn: occurredResult.value,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    });
  }
  return ok(entries);
}

function validateBudgetVersions(
  rawVersions: readonly BackupShape['data']['budgetVersions'][number][],
  categoriesById: ReadonlyMap<string, Category>,
): Result<readonly BudgetVersion[], BackupValidationError> {
  const versions: BudgetVersion[] = [];
  const seenIds = new Set<string>();
  const seenTargets = new Set<string>();

  for (let index = 0; index < rawVersions.length; index += 1) {
    const raw = rawVersions[index];
    if (raw === undefined) continue;
    if (!isUuidV4(raw.id)) {
      return err(validationFailure('invalid_budget_id', budgetPath(index, 'id')));
    }
    if (seenIds.has(raw.id)) {
      return err(validationFailure('duplicate_id', budgetPath(index, 'id')));
    }
    seenIds.add(raw.id);
    if (raw.scope !== 'overall' && raw.scope !== 'category') {
      return err(validationFailure('schema', budgetPath(index, 'scope')));
    }

    let targetKey: string;
    if (raw.scope === 'overall') {
      if (raw.categoryId !== null) {
        return err(validationFailure('schema', budgetPath(index, 'categoryId')));
      }
      targetKey = 'overall';
    } else {
      if (raw.categoryId === null) {
        return err(validationFailure('schema', budgetPath(index, 'categoryId')));
      }
      const category = categoriesById.get(raw.categoryId);
      if (category === undefined) {
        return err(validationFailure('unknown_category', budgetPath(index, 'categoryId')));
      }
      if (category.kind !== 'expense') {
        return err(validationFailure('wrong_category_kind', budgetPath(index, 'categoryId')));
      }
      targetKey = raw.categoryId;
    }

    if (!isValidMonthKey(raw.effectiveFromMonth)) {
      return err(validationFailure('invalid_month', budgetPath(index, 'effectiveFromMonth')));
    }
    if (raw.amountMinor !== null && !isValidAmountMinor(raw.amountMinor)) {
      return err(validationFailure('amount_out_of_range', budgetPath(index, 'amountMinor')));
    }
    const timestampFailure = validateTimestamps(
      raw.createdAt,
      raw.updatedAt,
      budgetPath(index, 'createdAt'),
      budgetPath(index, 'updatedAt'),
    );
    if (timestampFailure !== null) return err(timestampFailure);

    const targetMonthKey = `${targetKey}\u0000${String(raw.effectiveFromMonth)}`;
    if (seenTargets.has(targetMonthKey)) {
      return err(
        validationFailure('duplicate_target_month', budgetPath(index, 'effectiveFromMonth')),
      );
    }
    seenTargets.add(targetMonthKey);

    const monthKey = parseMonthKey(raw.effectiveFromMonth);
    if (monthKey === null) {
      return err(validationFailure('invalid_month', budgetPath(index, 'effectiveFromMonth')));
    }
    let amountMinor: BudgetVersion['amountMinor'] = null;
    if (raw.amountMinor !== null) {
      const parsedAmount = toMinorUnits(raw.amountMinor);
      if (parsedAmount === null) {
        return err(validationFailure('amount_out_of_range', budgetPath(index, 'amountMinor')));
      }
      amountMinor = parsedAmount;
    }
    versions.push({
      id: raw.id,
      targetKey,
      scope: raw.scope,
      categoryId: raw.categoryId,
      effectiveFromMonth: monthKey,
      amountMinor,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    });
  }

  for (let index = 0; index < versions.length; index += 1) {
    const version = versions[index];
    if (version === undefined) continue;
    if (
      version.scope !== 'category' ||
      version.categoryId === null ||
      version.amountMinor === null ||
      version.targetKey === 'overall'
    ) {
      continue;
    }
    const category = categoriesById.get(version.categoryId);
    if (category === undefined || !category.isArchived || category.archivedAt === null) continue;
    const archivedMonth = Number(
      `${category.archivedAt.slice(0, 4)}${category.archivedAt.slice(5, 7)}`,
    );
    if (version.effectiveFromMonth > archivedMonth) {
      return err(
        validationFailure('archived_category_budget', budgetPath(index, 'effectiveFromMonth')),
      );
    }
  }
  return ok(versions);
}

function computeDateRange(entries: readonly Entry[]): ValidatedBackup['dateRange'] {
  if (entries.length === 0) return null;
  let min: LocalDate | null = null;
  let max: LocalDate | null = null;
  for (const entry of entries) {
    if (min === null || compareLocalDates(entry.occurredOn, min) < 0) min = entry.occurredOn;
    if (max === null || compareLocalDates(entry.occurredOn, max) > 0) max = entry.occurredOn;
  }
  if (min === null || max === null) return null;
  return { min, max };
}

/**
 * Strictly validate a parsed backup value for format version 1 or 2.
 * A newer `formatVersion` with the right `format` is reported separately as
 * `unsupported_version` before any other validation.
 */
export function validateBackup(
  value: unknown,
  options: BackupValidationOptions,
): Result<ValidatedBackup, BackupShapeError> {
  const newerVersion = detectNewerFormatVersion(value);
  if (newerVersion !== null) return err(unsupportedFailure(newerVersion));

  const shapeSchema =
    isRecord(value) && value.formatVersion === 1 ? backupShapeSchemaV1 : backupShapeSchemaV2;
  const shapeResult = shapeSchema.safeParse(value);
  if (!shapeResult.success) {
    const firstIssue = shapeResult.error.issues[0];
    return err(validationFailure('schema', pathFromZodIssue(firstIssue?.path)));
  }
  const raw: BackupShape = shapeResult.data;
  const metaFailure = validateMeta(raw);
  if (metaFailure !== null) return err(metaFailure);
  const formatVersion: BackupFormatVersion = raw.formatVersion === 2 ? 2 : 1;

  const maxDate = addDays(options.today, 1);
  const settingsResult = validateSettingsShape(raw.data.settings, maxDate, formatVersion);
  if (!settingsResult.ok) return settingsResult;
  const categoriesResult = validateCategories(raw.data.categories, maxDate);
  if (!categoriesResult.ok) return categoriesResult;
  const entriesResult = validateEntries(raw.data.entries, categoriesResult.value.byId, maxDate);
  if (!entriesResult.ok) return entriesResult;
  const budgetsResult = validateBudgetVersions(
    raw.data.budgetVersions,
    categoriesResult.value.byId,
  );
  if (!budgetsResult.ok) return budgetsResult;

  const entries = entriesResult.value;
  const budgetVersions = budgetsResult.value;
  return ok({
    format: BACKUP_FORMAT,
    formatVersion,
    exportedAt: raw.exportedAt,
    appVersion: raw.appVersion,
    buildNumber: raw.buildNumber,
    data: {
      settings: settingsResult.value,
      categories: categoriesResult.value.categories,
      entries,
      budgetVersions,
    },
    counts: {
      categories: categoriesResult.value.categories.length,
      entries: entries.length,
      budgetVersions: budgetVersions.length,
    },
    dateRange: computeDateRange(entries),
  });
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function sortCategoriesForExport(
  categories: readonly BackupCategorySerializable[],
): readonly BackupCategorySerializable[] {
  return [...categories].sort((a, b) => {
    const kindOrderA = a.kind === 'expense' ? 0 : 1;
    const kindOrderB = b.kind === 'expense' ? 0 : 1;
    return kindOrderA - kindOrderB || a.sortOrder - b.sortOrder || compareStrings(a.id, b.id);
  });
}

function sortEntriesForExport(
  entries: readonly BackupEntrySerializable[],
): readonly BackupEntrySerializable[] {
  return [...entries].sort(
    (a, b) =>
      compareStrings(a.occurredOn, b.occurredOn) ||
      compareStrings(a.createdAt, b.createdAt) ||
      compareStrings(a.id, b.id),
  );
}

function budgetTargetKey(version: BackupBudgetVersionSerializable): string {
  return version.scope === 'overall' ? 'overall' : (version.categoryId ?? '');
}

function sortBudgetsForExport(
  versions: readonly BackupBudgetVersionSerializable[],
): readonly BackupBudgetVersionSerializable[] {
  return [...versions].sort((a, b) => {
    const targetA = budgetTargetKey(a);
    const targetB = budgetTargetKey(b);
    let targetOrder: number;
    if (targetA === targetB) targetOrder = 0;
    else if (targetA === 'overall') targetOrder = -1;
    else if (targetB === 'overall') targetOrder = 1;
    else targetOrder = compareStrings(targetA, targetB);
    return targetOrder || a.effectiveFromMonth - b.effectiveFromMonth || compareStrings(a.id, b.id);
  });
}

/** Build the deterministic file-shaped backup object (derived fields omitted). */
export function buildBackupDocument(input: BackupSerializeInput): BackupDocument {
  const categories = sortCategoriesForExport(input.data.categories);
  const entries = sortEntriesForExport(input.data.entries);
  const budgetVersions = sortBudgetsForExport(input.data.budgetVersions);
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    exportedAt: input.exportedAt,
    appVersion: input.appVersion,
    buildNumber: input.buildNumber,
    data: {
      settings: {
        themeMode: input.data.settings.themeMode,
        reminderEnabled: input.data.settings.reminderEnabled,
        reminderHour: input.data.settings.reminderHour,
        reminderMinute: input.data.settings.reminderMinute,
        trackingStartedOn: input.data.settings.trackingStartedOn,
        captureSources: [...input.data.settings.captureSources].sort(compareStrings),
      },
      categories: categories.map((category) => ({
        id: category.id,
        kind: category.kind,
        name: category.name,
        iconKey: category.iconKey,
        colorKey: category.colorKey,
        sortOrder: category.sortOrder,
        isArchived: category.isArchived,
        archivedAt: category.archivedAt,
        createdOn: category.createdOn,
        createdAt: category.createdAt,
        updatedAt: category.updatedAt,
      })),
      entries: entries.map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        amountMinor: entry.amountMinor,
        categoryId: entry.categoryId,
        note: entry.note,
        occurredOn: entry.occurredOn,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      })),
      budgetVersions: budgetVersions.map((version) => ({
        id: version.id,
        scope: version.scope,
        categoryId: version.categoryId,
        effectiveFromMonth: version.effectiveFromMonth,
        amountMinor: version.amountMinor,
        createdAt: version.createdAt,
        updatedAt: version.updatedAt,
      })),
    },
  };
}

/** Deterministic pretty JSON text: UTF-8, no BOM, 2 spaces, trailing newline. */
export function serializeBackup(input: BackupSerializeInput): string {
  return `${JSON.stringify(buildBackupDocument(input), null, 2)}\n`;
}

/**
 * Strict UTF-8 decode (RFC 3629): strips one leading UTF-8 BOM if present,
 * rejects invalid/overlong/surrogate/truncated sequences.
 */
export function decodeUtf8Strict(bytes: Uint8Array): Result<string, BackupParseError> {
  let offset = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    offset = 3;
  }
  const parts: string[] = [];
  let buffer = '';
  const flush = (): void => {
    if (buffer.length > 0) {
      parts.push(buffer);
      buffer = '';
    }
  };
  const invalid = (): Result<string, BackupParseError> => err(parseFailure('utf8'));

  while (offset < bytes.length) {
    const b0 = bytes[offset];
    if (b0 === undefined) break;
    if (b0 <= 0x7f) {
      buffer += String.fromCodePoint(b0);
      offset += 1;
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      const b1 = bytes[offset + 1];
      if (b1 === undefined || b1 < 0x80 || b1 > 0xbf) return invalid();
      const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      buffer += String.fromCodePoint(cp);
      offset += 2;
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      const b1 = bytes[offset + 1];
      const b2 = bytes[offset + 2];
      if (b1 === undefined || b2 === undefined) return invalid();
      if (b0 === 0xe0) {
        if (b1 < 0xa0 || b1 > 0xbf) return invalid();
      } else if (b0 === 0xed) {
        if (b1 < 0x80 || b1 > 0x9f) return invalid();
      } else if (b1 < 0x80 || b1 > 0xbf) {
        return invalid();
      }
      if (b2 < 0x80 || b2 > 0xbf) return invalid();
      const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      if (cp >= 0xd800 && cp <= 0xdfff) return invalid();
      buffer += String.fromCodePoint(cp);
      offset += 3;
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      const b1 = bytes[offset + 1];
      const b2 = bytes[offset + 2];
      const b3 = bytes[offset + 3];
      if (b1 === undefined || b2 === undefined || b3 === undefined) return invalid();
      if (b0 === 0xf0) {
        if (b1 < 0x90 || b1 > 0xbf) return invalid();
      } else if (b0 === 0xf4) {
        if (b1 < 0x80 || b1 > 0x8f) return invalid();
      } else if (b1 < 0x80 || b1 > 0xbf) {
        return invalid();
      }
      if (b2 < 0x80 || b2 > 0xbf || b3 < 0x80 || b3 > 0xbf) return invalid();
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      if (cp < 0x10000 || cp > 0x10ffff) return invalid();
      buffer += String.fromCodePoint(cp);
      offset += 4;
    } else {
      return invalid();
    }
    if (buffer.length >= 4096) flush();
  }
  flush();
  return ok(parts.join(''));
}

function extractJsonErrorPosition(message: string): number | undefined {
  const match = /position\s+(\d+)/i.exec(message);
  if (match === null) return undefined;
  const value = Number(match[1]);
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/** Parse backup JSON text (strips one leading BOM) then validate. */
export function parseBackupText(
  text: string,
  options: BackupValidationOptions,
): Result<ValidatedBackup, BackupTextError> {
  const withoutBom = text.startsWith('\uFEFF') ? text.slice(1) : text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(withoutBom);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const position = extractJsonErrorPosition(message);
    return err(parseFailure('parse', position));
  }
  return validateBackup(parsed, options);
}

/** Enforce 25 MiB limit, decode strict UTF-8, parse, and validate a backup file. */
export function parseBackupBytes(
  bytes: Uint8Array,
  options: BackupValidationOptions,
): Result<ValidatedBackup, BackupBytesError> {
  const sizeResult = validateBackupByteLength(bytes.length);
  if (!sizeResult.ok) return sizeResult;
  const decoded = decodeUtf8Strict(bytes);
  if (!decoded.ok) return decoded;
  return parseBackupText(decoded.value, options);
}

/** Type guard for a validation failure (not unsupported version). */
export function isBackupValidationError(error: BackupShapeError): error is BackupValidationError {
  return error.kind === 'validation';
}

/** Type guard for a newer-format-version failure. */
export function isBackupUnsupportedVersionError(
  error: BackupTextError | BackupBytesError,
): error is BackupUnsupportedVersionError {
  return error.kind === 'unsupported_version';
}

/** Allowed reason check for callers mapping error contexts. */
export function isBackupValidationReason(value: unknown): value is BackupValidationReason {
  return (
    typeof value === 'string' && (BACKUP_VALIDATION_REASONS as readonly string[]).includes(value)
  );
}
