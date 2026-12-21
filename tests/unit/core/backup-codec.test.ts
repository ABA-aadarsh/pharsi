import {
  BACKUP_FORMAT,
  BACKUP_VALIDATION_REASONS,
  MAX_BACKUP_BYTES,
  backupErrorToSafeContext,
  backupFileName,
  buildBackupDocument,
  decodeUtf8Strict,
  isBackupFileTooLarge,
  isBackupUnsupportedVersionError,
  isBackupValidationError,
  isBackupValidationReason,
  parseBackupBytes,
  parseBackupText,
  serializeBackup,
  validateBackup,
  validateBackupByteLength,
  type BackupShapeError,
} from '@/core/backup-codec';
import { SAFE_CONTEXT_PATH_PATTERN, sanitizeContext } from '@/domain/diagnostics';
import { toLocalDate, type LocalDate } from '@/domain/dates';
import { MAX_BACKUP_BYTES as DOMAIN_MAX_BACKUP_BYTES } from '@/domain/backup';

const TODAY = toLocalDate('2026-12-17') as LocalDate;
const TS = '2026-12-17T10:00:00.000Z';
const TS_LATER = '2026-12-17T11:00:00.000Z';
const ENTRY_UUID = '11111111-1111-4111-8111-111111111111';
const ENTRY_UUID_2 = '22222222-2222-4222-8222-222222222222';
const BUDGET_UUID = '33333333-3333-4333-8333-333333333333';
const BUDGET_UUID_2 = '44444444-4444-4444-8444-444444444444';
const CUSTOM_CATEGORY_UUID = '55555555-5555-4555-8555-555555555555';

interface FixtureCategory {
  id: string;
  kind: 'expense' | 'income';
  name: string;
  iconKey: string;
  colorKey: string;
  sortOrder: number;
  isArchived: boolean;
  archivedAt: string | null;
  createdOn: string;
  createdAt: string;
  updatedAt: string;
}

interface FixtureEntry {
  id: string;
  kind: 'expense' | 'income';
  amountMinor: number;
  categoryId: string;
  note: string | null;
  occurredOn: string;
  createdAt: string;
  updatedAt: string;
}

interface FixtureBudget {
  id: string;
  scope: 'overall' | 'category';
  categoryId: string | null;
  effectiveFromMonth: number;
  amountMinor: number | null;
  createdAt: string;
  updatedAt: string;
}

interface BackupFixture {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  exportedAt: string;
  appVersion: string;
  buildNumber: number;
  data: {
    settings: {
      themeMode: 'system' | 'light' | 'dark';
      reminderEnabled: boolean;
      reminderHour: number;
      reminderMinute: number;
      trackingStartedOn: string;
      captureSources: string[];
    };
    categories: FixtureCategory[];
    entries: FixtureEntry[];
    budgetVersions: FixtureBudget[];
  };
}

function baseBackup(): BackupFixture {
  return {
    format: BACKUP_FORMAT,
    formatVersion: 2,
    exportedAt: '2026-12-17T15:30:00.000Z',
    appVersion: '1.0.0',
    buildNumber: 1,
    data: {
      settings: {
        themeMode: 'system',
        reminderEnabled: true,
        reminderHour: 21,
        reminderMinute: 0,
        trackingStartedOn: '2026-12-17',
        captureSources: [],
      },
      categories: [
        {
          id: 'preset_expense_food_drink',
          kind: 'expense',
          name: 'Food & Drink',
          iconKey: 'utensils',
          colorKey: 'orange',
          sortOrder: 0,
          isArchived: false,
          archivedAt: null,
          createdOn: '2026-12-17',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'preset_income_salary',
          kind: 'income',
          name: 'Salary',
          iconKey: 'briefcase',
          colorKey: 'blue',
          sortOrder: 0,
          isArchived: false,
          archivedAt: null,
          createdOn: '2026-12-17',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      entries: [],
      budgetVersions: [],
    },
  };
}

function baseV1Backup(): Record<string, unknown> {
  const record = asRecord(clone(baseBackup()));
  record.formatVersion = 1;
  const data = asRecord(record.data as object);
  delete asRecord(data.settings as object).captureSources;
  return record;
}

function baseEntry(): FixtureEntry {
  return {
    id: ENTRY_UUID,
    kind: 'expense',
    amountMinor: 25000,
    categoryId: 'preset_expense_food_drink',
    note: null,
    occurredOn: '2026-12-17',
    createdAt: TS,
    updatedAt: TS,
  };
}

function baseBudget(): FixtureBudget {
  return {
    id: BUDGET_UUID,
    scope: 'overall',
    categoryId: null,
    effectiveFromMonth: 202612,
    amountMinor: 5000000,
    createdAt: TS,
    updatedAt: TS,
  };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function asRecord(value: object): Record<string, unknown> {
  return value as unknown as Record<string, unknown>;
}

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Missing fixture item at index ${String(index)}`);
  return item;
}

function errorOf(value: unknown, today: LocalDate = TODAY): BackupShapeError {
  const result = validateBackup(value, { today });
  if (result.ok) throw new Error('Expected backup validation to fail');
  return result.error;
}

function expectValidationReason(
  value: unknown,
  reason: string,
  options: { readonly today?: LocalDate; readonly path?: string } = {},
): void {
  const error = errorOf(value, options.today ?? TODAY);
  expect(error.kind).toBe('validation');
  if (error.kind !== 'validation') return;
  expect(error.code).toBe('RESTORE_VALIDATION_FAILED');
  expect(error.reason).toBe(reason);
  expect(isBackupValidationReason(error.reason)).toBe(true);
  expect(BACKUP_VALIDATION_REASONS).toContain(error.reason);
  expect(SAFE_CONTEXT_PATH_PATTERN.test(error.path)).toBe(true);
  if (options.path !== undefined) expect(error.path).toBe(options.path);
  expect(error.message).toBe('The selected file failed Pharsi backup validation.');
  expect(sanitizeContext(backupErrorToSafeContext(error))).toEqual({
    phase: 'validate',
    reason: error.reason,
    path: error.path,
  });
}

describe('backup validation meta and version handling', () => {
  it('accepts the minimal valid fixture and reports derived values', () => {
    const result = validateBackup(baseBackup(), { today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.formatVersion).toBe(2);
    expect(result.value.data.categories).toHaveLength(2);
    expect(result.value.data.categories[0]?.nameKey).toBe('food & drink');
    expect(result.value.data.settings.trackingStartedOn).toBe('2026-12-17');
    expect(result.value.data.settings.captureSources).toEqual([]);
    expect(result.value.counts).toEqual({ categories: 2, entries: 0, budgetVersions: 0 });
    expect(result.value.dateRange).toBeNull();
  });

  it('validates v1 backups with a strict v1 shape and yields an empty capture source list', () => {
    const v1 = baseV1Backup();
    const result = validateBackup(v1, { today: TODAY });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.formatVersion).toBe(1);
    expect(result.value.data.settings.captureSources).toEqual([]);

    const v1WithSources = clone(v1);
    const v1Data = asRecord(v1WithSources.data as object);
    asRecord(v1Data.settings as object).captureSources = [];
    expectValidationReason(v1WithSources, 'schema', { path: 'data.settings' });
  });

  it('validates v2 capture sources and rejects every violation at the safe path', () => {
    const valid = clone(baseBackup());
    valid.data.settings.captureSources = ['com.example.bank', 'com.example.wallet'];
    const validated = validateBackup(valid, { today: TODAY });
    expect(validated.ok).toBe(true);
    if (validated.ok) {
      expect(validated.value.data.settings.captureSources).toEqual([
        'com.example.bank',
        'com.example.wallet',
      ]);
    }

    const missing = clone(baseBackup());
    delete asRecord(missing.data.settings).captureSources;
    expectValidationReason(missing, 'invalid_settings', {
      path: 'data.settings.captureSources',
    });

    const tooMany = clone(baseBackup());
    tooMany.data.settings.captureSources = Array.from(
      { length: 101 },
      (_, index) => `com.example.app${String(index).padStart(3, '0')}`,
    );
    expectValidationReason(tooMany, 'invalid_settings', {
      path: 'data.settings.captureSources',
    });

    const maxAllowed = clone(baseBackup());
    maxAllowed.data.settings.captureSources = Array.from(
      { length: 100 },
      (_, index) => `com.example.app${String(index).padStart(3, '0')}`,
    );
    expect(validateBackup(maxAllowed, { today: TODAY }).ok).toBe(true);

    const badSources: readonly unknown[] = [
      'not-an-array',
      ['com.example.wallet', 'com.example.bank'],
      ['com.example.bank', 'com.example.bank'],
      ['com.example.bank', 42],
      ['CANARY-INVALID-PACKAGE'],
      ['com.CANARY-ünïcode.bank'],
      ['com.pharsi.app'],
      ['com.example.bank.'],
      ['com.example.bank '],
      [`${'a'.repeat(64)}.${'b'.repeat(191)}`],
    ];
    for (const sources of badSources) {
      const backup = clone(baseBackup());
      asRecord(backup.data.settings).captureSources = sources;
      const error = errorOf(backup);
      expect(error.kind).toBe('validation');
      if (error.kind !== 'validation') continue;
      expect(error.reason).toBe('invalid_settings');
      expect(error.path).toBe('data.settings.captureSources');
      expect(JSON.stringify(error)).not.toContain('CANARY');
    }
  });

  it('detects formatVersion > 2 separately before full validation', () => {
    const newer = { format: BACKUP_FORMAT, formatVersion: 3, unexpected: 'CANARY' };
    const result = validateBackup(newer, { today: TODAY });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toEqual({
      kind: 'unsupported_version',
      code: 'RESTORE_UNSUPPORTED_VERSION',
      reason: 'unsupported_version',
      path: 'data.meta.formatVersion',
      formatVersion: 3,
      expectedFormatVersion: 2,
      message: 'The backup format version is newer than this app supports.',
    });
    expect(isBackupUnsupportedVersionError(result.error)).toBe(true);
    expect(isBackupValidationError(result.error)).toBe(false);
    expect(JSON.stringify(result.error)).not.toContain('CANARY');
    expect(sanitizeContext(backupErrorToSafeContext(result.error))).toEqual({
      phase: 'version_check',
      reason: 'unsupported_version',
      path: 'data.meta.formatVersion',
      formatVersion: 3,
      expectedFormatVersion: 2,
    });
  });

  it('rejects wrong format before version-newer handling and invalid versions as schema', () => {
    const wrongFormat = clone(baseBackup());
    asRecord(wrongFormat).format = 'other';
    asRecord(wrongFormat).formatVersion = 99;
    const error = errorOf(wrongFormat);
    expect(error.kind).toBe('validation');
    if (error.kind === 'validation') {
      expect(error.reason).toBe('schema');
      expect(error.path).toBe('data.meta.format');
    }
    for (const version of [0, -1, 1.5, '1', null]) {
      const backup = clone(baseBackup());
      asRecord(backup).formatVersion = version;
      expectValidationReason(backup, 'schema', { path: 'data.meta.formatVersion' });
    }
    const missing = asRecord(clone(baseBackup()));
    delete missing.formatVersion;
    expectValidationReason(missing, 'schema', { path: 'data.meta.formatVersion' });
  });

  it('validates exportedAt, appVersion, buildNumber, and strict top-level keys', () => {
    const badTimestamp = clone(baseBackup());
    badTimestamp.exportedAt = '2026-12-17 15:30:00';
    expectValidationReason(badTimestamp, 'invalid_timestamp', {
      path: 'data.meta.exportedAt',
    });
    const badDateTimestamp = clone(baseBackup());
    badDateTimestamp.exportedAt = '2026-02-30T15:30:00.000Z';
    expectValidationReason(badDateTimestamp, 'invalid_timestamp');

    for (const appVersion of ['v1.0.0', '1.0', '1.0.0-beta', '']) {
      const backup = clone(baseBackup());
      backup.appVersion = appVersion;
      expectValidationReason(backup, 'schema', { path: 'data.meta.appVersion' });
    }
    for (const buildNumber of [-1, 1.5, 1_000_000_001]) {
      const backup = clone(baseBackup());
      backup.buildNumber = buildNumber;
      if (buildNumber === 1_000_000_001) {
        expect(validateBackup(backup, { today: TODAY }).ok).toBe(true);
      } else {
        expectValidationReason(backup, 'schema', { path: 'data.meta.buildNumber' });
      }
    }
    const extra = asRecord(clone(baseBackup()));
    extra.CANARY_KEY = 'CANARY-VALUE';
    const error = errorOf(extra);
    expect(error.kind).toBe('validation');
    if (error.kind === 'validation') {
      expect(error.reason).toBe('schema');
      expect(error.path).toBe('data.meta.root');
      expect(JSON.stringify(error)).not.toContain('CANARY');
    }
    expect(errorOf(null).kind).toBe('validation');
    expect(errorOf([]).kind).toBe('validation');
    const missingData = asRecord(clone(baseBackup()));
    delete missingData.data;
    expectValidationReason(missingData, 'schema');
  });
});

describe('backup validation settings', () => {
  it('rejects invalid settings values with allowlisted reasons and paths', () => {
    const cases: readonly [string, unknown, string][] = [
      ['themeMode', 'neon', 'invalid_settings'],
      ['reminderHour', 24, 'invalid_settings'],
      ['reminderHour', -1, 'invalid_settings'],
      ['reminderHour', 1.5, 'invalid_settings'],
      ['reminderMinute', 60, 'invalid_settings'],
      ['reminderMinute', -1, 'invalid_settings'],
    ];
    for (const [field, value, reason] of cases) {
      const backup = clone(baseBackup());
      asRecord(backup.data.settings)[field] = value;
      expectValidationReason(backup, reason, { path: `data.settings.${field}` });
    }
    const enabledWrong = clone(baseBackup());
    asRecord(enabledWrong.data.settings).reminderEnabled = 'yes';
    expectValidationReason(enabledWrong, 'schema');
    const extra = clone(baseBackup());
    asRecord(extra.data.settings).lastBackupAt = TS;
    expectValidationReason(extra, 'schema', { path: 'data.settings' });
  });

  it('strictly rejects unknown keys at top level, data, settings, and items', () => {
    const topExtra = asRecord(clone(baseBackup()));
    topExtra.CANARY_TOP = 'CANARY-VALUE';
    expectValidationReason(topExtra, 'schema', { path: 'data.meta.root' });

    const dataExtra = clone(baseBackup());
    asRecord(dataExtra.data).CANARY_DATA = 'CANARY-VALUE';
    expectValidationReason(dataExtra, 'schema', { path: 'data.root' });

    const settingsExtra = clone(baseBackup());
    asRecord(settingsExtra.data.settings).captureSourcesExtra = ['com.example.bank'];
    expectValidationReason(settingsExtra, 'schema', { path: 'data.settings' });

    const categoryExtra = clone(baseBackup());
    asRecord(at(categoryExtra.data.categories, 0)).CANARY_ITEM = 'CANARY-VALUE';
    expectValidationReason(categoryExtra, 'schema', { path: 'data.categories[0]' });

    const entryExtra = clone(baseBackup());
    entryExtra.data.entries.push({ ...baseEntry(), CANARY_ITEM: 'CANARY-VALUE' } as FixtureEntry);
    expectValidationReason(entryExtra, 'schema', { path: 'data.entries[0]' });

    const budgetExtra = clone(baseBackup());
    budgetExtra.data.budgetVersions.push({
      ...baseBudget(),
      CANARY_ITEM: 'CANARY-VALUE',
    } as FixtureBudget);
    expectValidationReason(budgetExtra, 'schema', { path: 'data.budgetVersions[0]' });
  });

  it('enforces tracking date range and one-day time-zone tolerance', () => {
    const tomorrow = clone(baseBackup());
    tomorrow.data.settings.trackingStartedOn = '2026-12-18';
    expect(validateBackup(tomorrow, { today: TODAY }).ok).toBe(true);
    const dayAfter = clone(baseBackup());
    dayAfter.data.settings.trackingStartedOn = '2026-12-19';
    expectValidationReason(dayAfter, 'future_date', { path: 'data.settings.trackingStartedOn' });
    const tooEarly = clone(baseBackup());
    tooEarly.data.settings.trackingStartedOn = '1999-12-31';
    expectValidationReason(tooEarly, 'date_out_of_range');
    const impossible = clone(baseBackup());
    impossible.data.settings.trackingStartedOn = '2026-02-30';
    expectValidationReason(impossible, 'date_out_of_range');
    const wrongType = clone(baseBackup());
    asRecord(wrongType.data.settings).trackingStartedOn = 20261217;
    expectValidationReason(wrongType, 'schema');
  });
});

describe('backup validation categories', () => {
  it('validates IDs, duplicates, names, and fixed keys', () => {
    const custom = clone(baseBackup());
    at(custom.data.categories, 0).id = CUSTOM_CATEGORY_UUID;
    expect(validateBackup(custom, { today: TODAY }).ok).toBe(true);
    const presetStyle = clone(baseBackup());
    at(presetStyle.data.categories, 0).id = 'preset_custom_1';
    expect(validateBackup(presetStyle, { today: TODAY }).ok).toBe(true);

    for (const badId of [
      'CATEGORY-1',
      '12345678-1234-1234-8123-123456789012',
      'preset_',
      'preset_X',
      'cat_1',
    ]) {
      const backup = clone(baseBackup());
      at(backup.data.categories, 0).id = badId;
      expectValidationReason(backup, 'invalid_category_id', {
        path: 'data.categories[0].id',
      });
    }
    const duplicateId = clone(baseBackup());
    at(duplicateId.data.categories, 1).id = at(duplicateId.data.categories, 0).id;
    expectValidationReason(duplicateId, 'duplicate_id', { path: 'data.categories[1].id' });

    const badKind = clone(baseBackup());
    asRecord(at(badKind.data.categories, 0)).kind = 'transfer';
    expectValidationReason(badKind, 'schema', { path: 'data.categories[0].kind' });

    for (const badName of [
      '',
      ' Food & Drink',
      'Food  & Drink',
      'Food & Drink ',
      'Cafe\u0301',
      'bad\u0000name',
      'a'.repeat(31),
    ]) {
      const backup = clone(baseBackup());
      at(backup.data.categories, 0).name = badName;
      expectValidationReason(backup, 'name_not_normalised', {
        path: 'data.categories[0].name',
      });
    }
    const emojiName = clone(baseBackup());
    at(emojiName.data.categories, 0).name = '😀'.repeat(30);
    expect(validateBackup(emojiName, { today: TODAY }).ok).toBe(true);
    const composedName = clone(baseBackup());
    at(composedName.data.categories, 0).name = 'Café';
    expect(validateBackup(composedName, { today: TODAY }).ok).toBe(true);
    const expandingName = clone(baseBackup());
    at(expandingName.data.categories, 0).name = 'İ'.repeat(30);
    expect(validateBackup(expandingName, { today: TODAY }).ok).toBe(true);

    const duplicateName = clone(baseBackup());
    duplicateName.data.categories.push({
      ...at(baseBackup().data.categories, 0),
      id: CUSTOM_CATEGORY_UUID,
      name: 'food & drink',
    });
    expectValidationReason(duplicateName, 'duplicate_name', {
      path: 'data.categories[2].name',
    });
    const archivedDuplicate = clone(baseBackup());
    archivedDuplicate.data.categories.push({
      ...at(baseBackup().data.categories, 0),
      id: CUSTOM_CATEGORY_UUID,
      isArchived: true,
      archivedAt: TS,
      name: 'food & drink',
    });
    expect(validateBackup(archivedDuplicate, { today: TODAY }).ok).toBe(true);
    const otherKindSameName = clone(baseBackup());
    otherKindSameName.data.categories.push({
      ...at(baseBackup().data.categories, 0),
      id: CUSTOM_CATEGORY_UUID,
      kind: 'income',
    });
    expect(validateBackup(otherKindSameName, { today: TODAY }).ok).toBe(true);

    const badIcon = clone(baseBackup());
    at(badIcon.data.categories, 0).iconKey = 'not-an-icon';
    expectValidationReason(badIcon, 'schema', { path: 'data.categories[0].iconKey' });
    const badColor = clone(baseBackup());
    at(badColor.data.categories, 0).colorKey = 'not-a-color';
    expectValidationReason(badColor, 'schema', { path: 'data.categories[0].colorKey' });
    const badSort = clone(baseBackup());
    at(badSort.data.categories, 0).sortOrder = -1;
    expectValidationReason(badSort, 'schema', { path: 'data.categories[0].sortOrder' });
    const extra = clone(baseBackup());
    asRecord(at(extra.data.categories, 0)).nameKey = 'food & drink';
    expectValidationReason(extra, 'schema', { path: 'data.categories[0]' });
  });

  it('validates archive consistency, dates, timestamps, and active category coverage', () => {
    const archivedNoTimestamp = clone(baseBackup());
    at(archivedNoTimestamp.data.categories, 0).isArchived = true;
    at(archivedNoTimestamp.data.categories, 0).archivedAt = null;
    expectValidationReason(archivedNoTimestamp, 'invalid_timestamp', {
      path: 'data.categories[0].archivedAt',
    });
    const activeWithTimestamp = clone(baseBackup());
    at(activeWithTimestamp.data.categories, 0).archivedAt = TS;
    expectValidationReason(activeWithTimestamp, 'invalid_timestamp');
    const badArchiveTimestamp = clone(baseBackup());
    at(badArchiveTimestamp.data.categories, 0).isArchived = true;
    at(badArchiveTimestamp.data.categories, 0).archivedAt = 'yesterday';
    expectValidationReason(badArchiveTimestamp, 'invalid_timestamp');

    const createdTomorrow = clone(baseBackup());
    at(createdTomorrow.data.categories, 0).createdOn = '2026-12-18';
    expect(validateBackup(createdTomorrow, { today: TODAY }).ok).toBe(true);
    const createdDayAfter = clone(baseBackup());
    at(createdDayAfter.data.categories, 0).createdOn = '2026-12-19';
    expectValidationReason(createdDayAfter, 'future_date', {
      path: 'data.categories[0].createdOn',
    });
    const createdBeforeMin = clone(baseBackup());
    at(createdBeforeMin.data.categories, 0).createdOn = '1999-12-31';
    expectValidationReason(createdBeforeMin, 'date_out_of_range');

    const badCreatedAt = clone(baseBackup());
    at(badCreatedAt.data.categories, 0).createdAt = '2026-12-17T10:00:00Z';
    expectValidationReason(badCreatedAt, 'invalid_timestamp', {
      path: 'data.categories[0].createdAt',
    });
    const badUpdatedAt = clone(baseBackup());
    at(badUpdatedAt.data.categories, 0).updatedAt = 'not-a-time';
    expectValidationReason(badUpdatedAt, 'invalid_timestamp', {
      path: 'data.categories[0].updatedAt',
    });
    const order = clone(baseBackup());
    at(order.data.categories, 0).createdAt = TS_LATER;
    at(order.data.categories, 0).updatedAt = TS;
    expectValidationReason(order, 'timestamp_order', {
      path: 'data.categories[0].updatedAt',
    });

    const allArchived = clone(baseBackup());
    for (const category of allArchived.data.categories) {
      category.isArchived = true;
      category.archivedAt = TS;
    }
    expectValidationReason(allArchived, 'no_active_category', { path: 'data.categories' });
    const emptyCategories = clone(baseBackup());
    emptyCategories.data.categories = [];
    expectValidationReason(emptyCategories, 'no_active_category', { path: 'data.categories' });
    const onlyExpense = clone(baseBackup());
    at(onlyExpense.data.categories, 1).isArchived = true;
    at(onlyExpense.data.categories, 1).archivedAt = TS;
    expectValidationReason(onlyExpense, 'missing_kind', { path: 'data.categories' });
    const oneActiveExpenseOnly = clone(baseBackup());
    oneActiveExpenseOnly.data.categories = [at(baseBackup().data.categories, 0)];
    expectValidationReason(oneActiveExpenseOnly, 'missing_kind', { path: 'data.categories' });
  });
});

describe('backup validation entries', () => {
  function backupWithEntry() {
    const backup = clone(baseBackup());
    backup.data.entries.push(baseEntry());
    return backup;
  }

  it('validates entry IDs, kind, amount, category reference, and note', () => {
    expect(validateBackup(backupWithEntry(), { today: TODAY }).ok).toBe(true);
    const badId = backupWithEntry();
    at(badId.data.entries, 0).id = 'ENTRY-1';
    expectValidationReason(badId, 'invalid_entry_id', { path: 'data.entries[0].id' });
    const duplicate = backupWithEntry();
    duplicate.data.entries.push({ ...baseEntry(), id: ENTRY_UUID });
    expectValidationReason(duplicate, 'duplicate_id', { path: 'data.entries[1].id' });
    const badKind = backupWithEntry();
    asRecord(at(badKind.data.entries, 0)).kind = 'transfer';
    expectValidationReason(badKind, 'schema', { path: 'data.entries[0].kind' });
    for (const amount of [0, -1, 1.5, 10_000_000_000]) {
      const backup = backupWithEntry();
      at(backup.data.entries, 0).amountMinor = amount;
      expectValidationReason(backup, 'amount_out_of_range', {
        path: 'data.entries[0].amountMinor',
      });
    }
    const badAmountType = backupWithEntry();
    asRecord(at(badAmountType.data.entries, 0)).amountMinor = '25000';
    expectValidationReason(badAmountType, 'schema');
    const unknownCategory = backupWithEntry();
    at(unknownCategory.data.entries, 0).categoryId = 'missing_category';
    expectValidationReason(unknownCategory, 'unknown_category', {
      path: 'data.entries[0].categoryId',
    });
    const wrongKind = backupWithEntry();
    at(wrongKind.data.entries, 0).kind = 'income';
    expectValidationReason(wrongKind, 'wrong_category_kind', {
      path: 'data.entries[0].categoryId',
    });
    const archivedCategory = backupWithEntry();
    archivedCategory.data.categories.push({
      ...at(baseBackup().data.categories, 0),
      id: CUSTOM_CATEGORY_UUID,
      isArchived: true,
      archivedAt: TS,
      name: 'Old Food',
    });
    at(archivedCategory.data.entries, 0).categoryId = CUSTOM_CATEGORY_UUID;
    expect(validateBackup(archivedCategory, { today: TODAY }).ok).toBe(true);

    const backfilled = backupWithEntry();
    at(backfilled.data.entries, 0).occurredOn = '2000-01-01';
    at(backfilled.data.categories, 0).createdOn = '2026-12-17';
    expect(validateBackup(backfilled, { today: TODAY }).ok).toBe(true);

    for (const note of [
      '',
      ' note',
      'two  spaces',
      'Cafe\u0301',
      'bad\u0000note',
      '😀'.repeat(201),
    ]) {
      const backup = backupWithEntry();
      at(backup.data.entries, 0).note = note;
      expectValidationReason(backup, 'note_not_normalised', {
        path: 'data.entries[0].note',
      });
    }
    const validNote = backupWithEntry();
    at(validNote.data.entries, 0).note = '😀'.repeat(200);
    expect(validateBackup(validNote, { today: TODAY }).ok).toBe(true);
    const nullNote = backupWithEntry();
    at(nullNote.data.entries, 0).note = null;
    expect(validateBackup(nullNote, { today: TODAY }).ok).toBe(true);
  });

  it('validates entry dates with one-day tolerance and timestamps', () => {
    const tomorrow = backupWithEntry();
    at(tomorrow.data.entries, 0).occurredOn = '2026-12-18';
    expect(validateBackup(tomorrow, { today: TODAY }).ok).toBe(true);
    const dayAfter = backupWithEntry();
    at(dayAfter.data.entries, 0).occurredOn = '2026-12-19';
    expectValidationReason(dayAfter, 'future_date', { path: 'data.entries[0].occurredOn' });
    const tooEarly = backupWithEntry();
    at(tooEarly.data.entries, 0).occurredOn = '1999-12-31';
    expectValidationReason(tooEarly, 'date_out_of_range');
    const impossible = backupWithEntry();
    at(impossible.data.entries, 0).occurredOn = '2026-02-30';
    expectValidationReason(impossible, 'date_out_of_range');
    const badCreated = backupWithEntry();
    at(badCreated.data.entries, 0).createdAt = '2026-12-17';
    expectValidationReason(badCreated, 'invalid_timestamp', {
      path: 'data.entries[0].createdAt',
    });
    const badUpdated = backupWithEntry();
    at(badUpdated.data.entries, 0).updatedAt = '2026-12-17T10:00:00.000+00:00';
    expectValidationReason(badUpdated, 'invalid_timestamp', {
      path: 'data.entries[0].updatedAt',
    });
    const order = backupWithEntry();
    at(order.data.entries, 0).createdAt = TS_LATER;
    at(order.data.entries, 0).updatedAt = TS;
    expectValidationReason(order, 'timestamp_order', { path: 'data.entries[0].updatedAt' });
    const extra = backupWithEntry();
    asRecord(at(extra.data.entries, 0)).createdOn = '2026-12-17';
    expectValidationReason(extra, 'schema', { path: 'data.entries[0]' });
  });
});

describe('backup validation budget versions', () => {
  it('validates IDs, scope/category rules, month, amount, and uniqueness', () => {
    const backup = clone(baseBackup());
    backup.data.budgetVersions.push(baseBudget());
    expect(validateBackup(backup, { today: TODAY }).ok).toBe(true);

    const badId = clone(baseBackup());
    badId.data.budgetVersions.push({ ...baseBudget(), id: 'BAD' });
    expectValidationReason(badId, 'invalid_budget_id', { path: 'data.budgetVersions[0].id' });
    const duplicate = clone(baseBackup());
    duplicate.data.budgetVersions.push(baseBudget(), {
      ...baseBudget(),
      effectiveFromMonth: 202701,
    });
    expectValidationReason(duplicate, 'duplicate_id', { path: 'data.budgetVersions[1].id' });
    const badScope = clone(baseBackup());
    badScope.data.budgetVersions.push(baseBudget());
    asRecord(at(badScope.data.budgetVersions, 0)).scope = 'wallet';
    expectValidationReason(badScope, 'schema', { path: 'data.budgetVersions[0].scope' });
    const overallWithCategory = clone(baseBackup());
    overallWithCategory.data.budgetVersions.push({
      ...baseBudget(),
      categoryId: 'preset_expense_food_drink',
    });
    expectValidationReason(overallWithCategory, 'schema', {
      path: 'data.budgetVersions[0].categoryId',
    });
    const categoryWithoutCategory = clone(baseBackup());
    categoryWithoutCategory.data.budgetVersions.push({
      ...baseBudget(),
      scope: 'category',
      categoryId: null,
    });
    expectValidationReason(categoryWithoutCategory, 'schema', {
      path: 'data.budgetVersions[0].categoryId',
    });
    const unknownCategory = clone(baseBackup());
    unknownCategory.data.budgetVersions.push({
      ...baseBudget(),
      scope: 'category',
      categoryId: 'missing',
    });
    expectValidationReason(unknownCategory, 'unknown_category', {
      path: 'data.budgetVersions[0].categoryId',
    });
    const incomeCategory = clone(baseBackup());
    incomeCategory.data.budgetVersions.push({
      ...baseBudget(),
      scope: 'category',
      categoryId: 'preset_income_salary',
    });
    expectValidationReason(incomeCategory, 'wrong_category_kind', {
      path: 'data.budgetVersions[0].categoryId',
    });
    for (const month of [0, 199912, 200000, 202600, 202613, 202612.5, 999913]) {
      const badMonth = clone(baseBackup());
      badMonth.data.budgetVersions.push({ ...baseBudget(), effectiveFromMonth: month });
      expectValidationReason(badMonth, 'invalid_month', {
        path: 'data.budgetVersions[0].effectiveFromMonth',
      });
    }
    for (const amount of [0, -1, 1.5, 10_000_000_000]) {
      const badAmount = clone(baseBackup());
      badAmount.data.budgetVersions.push({ ...baseBudget(), amountMinor: amount });
      expectValidationReason(badAmount, 'amount_out_of_range', {
        path: 'data.budgetVersions[0].amountMinor',
      });
    }
    const maxBoundary = clone(baseBackup());
    maxBoundary.data.budgetVersions.push(
      { ...baseBudget(), effectiveFromMonth: 200001, amountMinor: 9_999_999_999 },
      { ...baseBudget(), id: BUDGET_UUID_2, effectiveFromMonth: 999912, amountMinor: null },
    );
    expect(validateBackup(maxBoundary, { today: TODAY }).ok).toBe(true);

    const duplicateTarget = clone(baseBackup());
    duplicateTarget.data.budgetVersions.push(baseBudget(), {
      ...baseBudget(),
      id: BUDGET_UUID_2,
      amountMinor: 10,
    });
    expectValidationReason(duplicateTarget, 'duplicate_target_month', {
      path: 'data.budgetVersions[1].effectiveFromMonth',
    });
    const badCreated = clone(baseBackup());
    badCreated.data.budgetVersions.push({ ...baseBudget(), createdAt: 'bad' });
    expectValidationReason(badCreated, 'invalid_timestamp', {
      path: 'data.budgetVersions[0].createdAt',
    });
    const badUpdated = clone(baseBackup());
    badUpdated.data.budgetVersions.push({ ...baseBudget(), updatedAt: 'bad' });
    expectValidationReason(badUpdated, 'invalid_timestamp', {
      path: 'data.budgetVersions[0].updatedAt',
    });
    const order = clone(baseBackup());
    order.data.budgetVersions.push({
      ...baseBudget(),
      createdAt: TS_LATER,
      updatedAt: TS,
    });
    expectValidationReason(order, 'timestamp_order', {
      path: 'data.budgetVersions[0].updatedAt',
    });
  });

  it('enforces the archived-category budget rule', () => {
    const backup = clone(baseBackup());
    backup.data.categories.push({
      ...at(baseBackup().data.categories, 0),
      id: CUSTOM_CATEGORY_UUID,
      name: 'Other Active',
      sortOrder: 1,
    });
    at(backup.data.categories, 0).isArchived = true;
    at(backup.data.categories, 0).archivedAt = '2026-12-17T10:00:00.000Z';
    backup.data.budgetVersions.push({
      ...baseBudget(),
      scope: 'category',
      categoryId: 'preset_expense_food_drink',
      effectiveFromMonth: 202612,
      amountMinor: 100,
    });
    expect(validateBackup(backup, { today: TODAY }).ok).toBe(true);

    const futureNonNull = clone(backup);
    at(futureNonNull.data.budgetVersions, 0).effectiveFromMonth = 202701;
    expectValidationReason(futureNonNull, 'archived_category_budget', {
      path: 'data.budgetVersions[0].effectiveFromMonth',
    });
    const futureNull = clone(futureNonNull);
    at(futureNull.data.budgetVersions, 0).amountMinor = null;
    expect(validateBackup(futureNull, { today: TODAY }).ok).toBe(true);

    const activeFuture = clone(baseBackup());
    activeFuture.data.budgetVersions.push({
      ...baseBudget(),
      scope: 'category',
      categoryId: 'preset_expense_food_drink',
      effectiveFromMonth: 202701,
      amountMinor: 100,
    });
    expect(validateBackup(activeFuture, { today: TODAY }).ok).toBe(true);
  });
});

describe('backup validation privacy and safety', () => {
  it('never includes failing values in validation errors', () => {
    const canaryNote = 'CANARY_NOTE_7f3a9c2e';
    const canaryName = 'CANARY_CATEGORY_5d8e1b42';
    const canaryCategory = 'CANARY_CAT_ID_91b2';
    const canaryAmount = 12345678901;

    const badNote = clone(baseBackup());
    badNote.data.entries.push({ ...baseEntry(), note: ` ${canaryNote}` });
    const noteError = errorOf(badNote);
    expect(JSON.stringify(noteError)).not.toContain(canaryNote);

    const badName = clone(baseBackup());
    at(badName.data.categories, 0).name = ` ${canaryName}`;
    const nameError = errorOf(badName);
    expect(JSON.stringify(nameError)).not.toContain(canaryName);

    const badCategory = clone(baseBackup());
    badCategory.data.entries.push({ ...baseEntry(), categoryId: canaryCategory });
    const categoryError = errorOf(badCategory);
    expect(JSON.stringify(categoryError)).not.toContain(canaryCategory);

    const badAmount = clone(baseBackup());
    badAmount.data.entries.push({ ...baseEntry(), amountMinor: canaryAmount });
    const amountError = errorOf(badAmount);
    expect(JSON.stringify(amountError)).not.toContain(String(canaryAmount));

    const badDate = clone(baseBackup());
    badDate.data.entries.push({ ...baseEntry(), occurredOn: 'CANARY-DATE' });
    const dateError = errorOf(badDate);
    expect(JSON.stringify(dateError)).not.toContain('CANARY-DATE');

    const badErrorExtra = asRecord(clone(baseBackup()));
    badErrorExtra[canaryName] = canaryNote;
    const extraError = errorOf(badErrorExtra);
    expect(JSON.stringify(extraError)).not.toContain(canaryName);
    expect(JSON.stringify(extraError)).not.toContain(canaryNote);
  });

  it('maps validation reasons and guards helpers', () => {
    expect(isBackupValidationReason('unknown_category')).toBe(true);
    expect(isBackupValidationReason('not_a_reason')).toBe(false);
    expect(isBackupValidationReason(42)).toBe(false);
    expect(MAX_BACKUP_BYTES).toBe(26_214_400);
    expect(DOMAIN_MAX_BACKUP_BYTES).toBe(26_214_400);
    expect(isBackupFileTooLarge(MAX_BACKUP_BYTES)).toBe(false);
    expect(isBackupFileTooLarge(MAX_BACKUP_BYTES + 1)).toBe(true);
    expect(validateBackupByteLength(MAX_BACKUP_BYTES).ok).toBe(true);
    const tooLarge = validateBackupByteLength(MAX_BACKUP_BYTES + 1);
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) {
      expect(tooLarge.error.kind).toBe('too_large');
      expect(backupErrorToSafeContext(tooLarge.error)).toEqual({
        phase: 'read',
        fileSizeBytes: MAX_BACKUP_BYTES + 1,
      });
    }
    const negative = validateBackupByteLength(-1);
    expect(negative.ok).toBe(false);
    const validation = errorOf(null);
    expect(isBackupValidationError(validation)).toBe(true);
    expect(isBackupUnsupportedVersionError(validation)).toBe(false);
  });
});

describe('backup serialization and round-trip', () => {
  function richBackup() {
    const backup = clone(baseBackup());
    backup.data.categories.push(
      {
        id: CUSTOM_CATEGORY_UUID,
        kind: 'expense',
        name: 'Old Food',
        iconKey: 'utensils',
        colorKey: 'red',
        sortOrder: 1,
        isArchived: true,
        archivedAt: '2026-12-17T09:00:00.000Z',
        createdOn: '2026-01-01',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: TS,
      },
      {
        id: 'preset_income_business',
        kind: 'income',
        name: 'Business',
        iconKey: 'store',
        colorKey: 'purple',
        sortOrder: 1,
        isArchived: false,
        archivedAt: null,
        createdOn: '2026-12-17',
        createdAt: TS,
        updatedAt: TS,
      },
    );
    backup.data.entries.push(
      {
        ...baseEntry(),
        id: ENTRY_UUID_2,
        occurredOn: '2026-12-16',
        createdAt: TS_LATER,
        updatedAt: TS_LATER,
        note: 'team lunch',
      },
      {
        ...baseEntry(),
        id: ENTRY_UUID,
        occurredOn: '2026-12-16',
        createdAt: TS,
        updatedAt: TS,
        note: null,
      },
      {
        ...baseEntry(),
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        kind: 'income',
        amountMinor: 125050,
        categoryId: 'preset_income_salary',
        occurredOn: '2026-12-17',
        note: 'bonus',
      },
    );
    backup.data.budgetVersions.push(
      {
        ...baseBudget(),
        id: BUDGET_UUID_2,
        scope: 'category',
        categoryId: 'preset_expense_food_drink',
        effectiveFromMonth: 202701,
        amountMinor: 100,
      },
      {
        ...baseBudget(),
        id: BUDGET_UUID,
        effectiveFromMonth: 202612,
        amountMinor: 5000000,
      },
    );
    // Deliberately unsorted; export must sort deterministically.
    backup.data.settings.captureSources = ['com.example.wallet', 'com.example.bank'];
    backup.data.categories.reverse();
    backup.data.entries.reverse();
    backup.data.budgetVersions.reverse();
    return backup;
  }

  it('sorts deterministically and emits the exact file shape without derived columns', () => {
    const input = richBackup();
    const document = buildBackupDocument(input);
    expect(document.format).toBe('pharsi-backup');
    expect(document.formatVersion).toBe(2);
    expect(document.data.settings.captureSources).toEqual([
      'com.example.bank',
      'com.example.wallet',
    ]);
    expect(
      document.data.categories.map((category) => [category.kind, category.sortOrder, category.id]),
    ).toEqual([
      ['expense', 0, 'preset_expense_food_drink'],
      ['expense', 1, CUSTOM_CATEGORY_UUID],
      ['income', 0, 'preset_income_salary'],
      ['income', 1, 'preset_income_business'],
    ]);
    expect(document.data.entries.map((entry) => entry.id)).toEqual([
      ENTRY_UUID,
      ENTRY_UUID_2,
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    ]);
    expect(
      document.data.budgetVersions.map((version) => [
        version.scope,
        version.effectiveFromMonth,
        version.id,
      ]),
    ).toEqual([
      ['overall', 202612, BUDGET_UUID],
      ['category', 202701, BUDGET_UUID_2],
    ]);

    const text = serializeBackup(input);
    expect(text.startsWith('{')).toBe(true);
    expect(text.charCodeAt(0)).not.toBe(0xfeff);
    expect(text.endsWith('\n')).toBe(true);
    expect(text).toContain('\n  "format": "pharsi-backup",');
    expect(text).toContain('\n  "formatVersion": 2,');
    expect(text).toContain('\n      "captureSources": [');
    expect(text).not.toContain('"nameKey"');
    expect(text).not.toContain('"targetKey"');
    expect(text).not.toContain('onboardingCompletedAt');
    expect(text).not.toContain('lastBackupAt');
    const parsed = JSON.parse(text) as ReturnType<typeof buildBackupDocument>;
    expect(parsed).toEqual(document);
    expect(parsed.formatVersion).toBe(2);
    expect(parsed.data.settings.captureSources).toEqual(['com.example.bank', 'com.example.wallet']);

    const validated = validateBackup(parsed, { today: TODAY });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.value.formatVersion).toBe(2);
    expect(validated.value.data.settings.captureSources).toEqual([
      'com.example.bank',
      'com.example.wallet',
    ]);
    expect(validated.value.counts).toEqual({
      categories: 4,
      entries: 3,
      budgetVersions: 2,
    });
    expect(validated.value.dateRange).toEqual({
      min: '2026-12-16',
      max: '2026-12-17',
    });
    expect(validated.value.data.categories[0]?.nameKey).toBe('food & drink');
    const derivedIds = new Set(
      validated.value.data.budgetVersions.map(
        (version) => `${version.targetKey}:${String(version.effectiveFromMonth)}`,
      ),
    );
    expect(derivedIds.has('overall:202612')).toBe(true);
    expect(derivedIds.has('preset_expense_food_drink:202701')).toBe(true);

    // Re-serializing the validated object round-trips identically.
    const reexported = serializeBackup(validated.value);
    expect(reexported).toBe(text);
    const revalidated = validateBackup(JSON.parse(reexported) as unknown, { today: TODAY });
    expect(revalidated.ok).toBe(true);
    if (revalidated.ok) {
      expect(reexported).toBe(serializeBackup(revalidated.value));
      expect(revalidated.value.data.settings.captureSources).toEqual([
        'com.example.bank',
        'com.example.wallet',
      ]);
    }
  });

  it('serializes a validated v1 backup as current v2 with an empty capture source list', () => {
    const v1Text = `${JSON.stringify(baseV1Backup(), null, 2)}\n`;
    const validated = parseBackupText(v1Text, { today: TODAY });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.value.formatVersion).toBe(1);
    expect(validated.value.data.settings.captureSources).toEqual([]);
    const upgradedText = serializeBackup(validated.value);
    expect(upgradedText).toContain('\n  "formatVersion": 2,');
    expect(upgradedText).toContain('"captureSources": []');
    const upgraded = parseBackupText(upgradedText, { today: TODAY });
    expect(upgraded.ok).toBe(true);
    if (upgraded.ok) {
      expect(upgraded.value.formatVersion).toBe(2);
      expect(upgraded.value.data.settings.captureSources).toEqual([]);
    }
  });

  it('round-trips empty, archived, and boundary fixtures', () => {
    const empty = clone(baseBackup());
    const emptyText = serializeBackup(empty);
    const emptyValidated = validateBackup(JSON.parse(emptyText) as unknown, { today: TODAY });
    expect(emptyValidated.ok).toBe(true);
    if (emptyValidated.ok) {
      expect(emptyValidated.value.dateRange).toBeNull();
      expect(serializeBackup(emptyValidated.value)).toBe(emptyText);
    }

    const boundary = clone(baseBackup());
    boundary.data.settings.trackingStartedOn = '2000-01-01';
    at(boundary.data.categories, 0).createdOn = '2000-01-01';
    boundary.data.entries.push({
      ...baseEntry(),
      amountMinor: 9_999_999_999,
      occurredOn: '2000-01-01',
      note: '😀'.repeat(200),
    });
    boundary.data.budgetVersions.push({
      ...baseBudget(),
      effectiveFromMonth: 200001,
      amountMinor: 9_999_999_999,
    });
    const boundaryText = serializeBackup(boundary);
    const boundaryValidated = validateBackup(JSON.parse(boundaryText) as unknown, {
      today: TODAY,
    });
    expect(boundaryValidated.ok).toBe(true);
    if (boundaryValidated.ok) {
      expect(serializeBackup(boundaryValidated.value)).toBe(boundaryText);
    }

    const archived = richBackup();
    const archivedText = serializeBackup(archived);
    const archivedValidated = validateBackup(JSON.parse(archivedText) as unknown, {
      today: TODAY,
    });
    expect(archivedValidated.ok).toBe(true);
    if (archivedValidated.ok) expect(serializeBackup(archivedValidated.value)).toBe(archivedText);
  });

  it('builds local-time backup file names', () => {
    const instant = new Date('2026-12-17T15:30:00.000Z');
    expect(backupFileName(instant, 'UTC')).toBe('pharsi-backup-20261217-153000.json');
    expect(backupFileName(instant, 'Asia/Kathmandu')).toBe('pharsi-backup-20261217-211500.json');
  });
});

describe('backup text and byte parsing', () => {
  it('decodes strict UTF-8 and strips one BOM', () => {
    const hello = new TextEncoder().encode('héllo 😀');
    expect(decodeUtf8Strict(hello)).toEqual({ ok: true, value: 'héllo 😀' });
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...hello]);
    expect(decodeUtf8Strict(bom)).toEqual({ ok: true, value: 'héllo 😀' });
    const doubleBom = new Uint8Array([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61]);
    const doubleDecoded = decodeUtf8Strict(doubleBom);
    expect(doubleDecoded.ok).toBe(true);
    if (doubleDecoded.ok) expect(doubleDecoded.value).toBe('\uFEFFa');

    const invalidCases: readonly (readonly number[])[] = [
      [0x80],
      [0xc0, 0x80],
      [0xc2],
      [0xc2, 0x20],
      [0xe0, 0x80, 0x80],
      [0xe0, 0xa0],
      [0xed, 0xa0, 0x80],
      [0xe1, 0x80, 0x20],
      [0xf0, 0x80, 0x80, 0x80],
      [0xf0, 0x90, 0x80],
      [0xf4, 0x90, 0x80, 0x80],
      [0xf5, 0x80, 0x80, 0x80],
      [0xf1, 0x80, 0x20, 0x80],
    ];
    for (const bytes of invalidCases) {
      const decoded = decodeUtf8Strict(new Uint8Array(bytes));
      expect(decoded.ok).toBe(false);
      if (!decoded.ok) {
        expect(decoded.error).toMatchObject({
          kind: 'parse',
          code: 'RESTORE_PARSE_FAILED',
          reason: 'utf8',
          message: 'The restore file is not valid UTF-8 JSON.',
        });
        expect(backupErrorToSafeContext(decoded.error)).toEqual({
          phase: 'parse',
          reason: 'utf8',
        });
      }
    }
  });

  it('parses backup text with BOM and reports safe parse failures', () => {
    const text = serializeBackup(baseBackup());
    const parsed = parseBackupText(`\uFEFF${text}`, { today: TODAY });
    expect(parsed.ok).toBe(true);

    const malformed = parseBackupText('{"note":"CANARY-123","data":', { today: TODAY });
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.error.kind).toBe('parse');
      if (malformed.error.kind === 'parse') {
        expect(malformed.error.code).toBe('RESTORE_PARSE_FAILED');
        expect(malformed.error.reason).toBe('parse');
        expect(malformed.error.message).toBe('The restore file is not valid UTF-8 JSON.');
        if (malformed.error.position !== undefined) {
          expect(Number.isInteger(malformed.error.position)).toBe(true);
          expect(malformed.error.position).toBeGreaterThanOrEqual(0);
        }
      }
      expect(JSON.stringify(malformed.error)).not.toContain('CANARY');
      expect(backupErrorToSafeContext(malformed.error)).toEqual({
        phase: 'parse',
        reason: 'parse',
      });
    }

    const futureJson = parseBackupText('{"format":"pharsi-backup","formatVersion":3}', {
      today: TODAY,
    });
    expect(futureJson.ok).toBe(false);
    if (!futureJson.ok) {
      expect(futureJson.error.kind).toBe('unsupported_version');
    }
    const v2MissingShape = parseBackupText('{"format":"pharsi-backup","formatVersion":2}', {
      today: TODAY,
    });
    expect(v2MissingShape.ok).toBe(false);
    if (!v2MissingShape.ok) {
      expect(v2MissingShape.error.kind).toBe('validation');
    }
  });

  it('parses bytes with size limit, BOM, and strict UTF-8 errors', () => {
    const bytes = new TextEncoder().encode(serializeBackup(baseBackup()));
    const bomBytes = new Uint8Array([0xef, 0xbb, 0xbf, ...bytes]);
    expect(parseBackupBytes(bomBytes, { today: TODAY }).ok).toBe(true);

    const invalidBytes = new Uint8Array([0x7b, 0xc0, 0x80, 0x7d]);
    const invalid = parseBackupBytes(invalidBytes, { today: TODAY });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.error.kind).toBe('parse');
      expect(isBackupUnsupportedVersionError(invalid.error)).toBe(false);
    }

    const oversized = new Uint8Array(MAX_BACKUP_BYTES + 1);
    const tooLarge = parseBackupBytes(oversized, { today: TODAY });
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) {
      expect(tooLarge.error.kind).toBe('too_large');
      expect(tooLarge.error).toMatchObject({
        code: 'RESTORE_FILE_TOO_LARGE',
        fileSizeBytes: MAX_BACKUP_BYTES + 1,
      });
      const context = backupErrorToSafeContext(tooLarge.error);
      expect(context).toEqual({ phase: 'read', fileSizeBytes: MAX_BACKUP_BYTES + 1 });
    }
  });
});
