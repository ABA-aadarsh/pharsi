/**
 * Valid backup fixtures and helpers for backup/restore data tests.
 */
import { validateBackup } from '@/core/backup-codec';
import type { ValidatedBackup } from '@/domain/backup';
import { toLocalDate, type LocalDate } from '@/domain/dates';
import type { PickedTextFile } from '@/platform/contracts';

export const TEST_TODAY = '2030-01-01' as LocalDate;
export const FIXED_CLOCK_ISO = '2030-01-01T10:00:00.000Z';
export const FIXED_TIME_ZONE = 'Asia/Kathmandu';

export function ld(text: string): LocalDate {
  const value = toLocalDate(text);
  if (value === null) throw new Error(`Invalid date ${text}`);
  return value;
}

export function uuid(n: number): string {
  const hex = n.toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${hex}`;
}

export interface FixtureSettings {
  themeMode: string;
  reminderEnabled: boolean;
  reminderHour: number;
  reminderMinute: number;
  trackingStartedOn: string;
  captureSources?: string[];
}

export interface FixtureCategory {
  id: string;
  kind: string;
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

export interface FixtureEntry {
  id: string;
  kind: string;
  amountMinor: number;
  categoryId: string;
  note: string | null;
  occurredOn: string;
  createdAt: string;
  updatedAt: string;
}

export interface FixtureBudgetVersion {
  id: string;
  scope: string;
  categoryId: string | null;
  effectiveFromMonth: number;
  amountMinor: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface BackupFixture {
  format: string;
  formatVersion: number;
  exportedAt: string;
  appVersion: string;
  buildNumber: number;
  data: {
    settings: FixtureSettings;
    categories: FixtureCategory[];
    entries: FixtureEntry[];
    budgetVersions: FixtureBudgetVersion[];
  };
}

const CATEGORY_TIME = '2029-12-20T10:00:00.000Z';

export function makeBackupFixture(): BackupFixture {
  return {
    format: 'pharsi-backup',
    formatVersion: 2,
    exportedAt: '2029-12-31T10:00:00.000Z',
    appVersion: '1.0.0',
    buildNumber: 1,
    data: {
      settings: {
        themeMode: 'dark',
        reminderEnabled: true,
        reminderHour: 8,
        reminderMinute: 30,
        trackingStartedOn: '2029-12-20',
        captureSources: ['com.example.bank', 'com.example.wallet'],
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
          createdOn: '2029-12-20',
          createdAt: CATEGORY_TIME,
          updatedAt: CATEGORY_TIME,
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
          createdOn: '2029-12-20',
          createdAt: CATEGORY_TIME,
          updatedAt: CATEGORY_TIME,
        },
        {
          id: uuid(100),
          kind: 'expense',
          name: 'Archived Cafe',
          iconKey: 'coffee',
          colorKey: 'brown',
          sortOrder: 1,
          isArchived: true,
          archivedAt: '2029-12-25T10:00:00.000Z',
          createdOn: '2029-12-20',
          createdAt: CATEGORY_TIME,
          updatedAt: '2029-12-25T10:00:00.000Z',
        },
      ],
      entries: [
        {
          id: uuid(200),
          kind: 'expense',
          amountMinor: 25_000,
          categoryId: 'preset_expense_food_drink',
          note: 'lunch',
          occurredOn: '2029-12-30',
          createdAt: '2029-12-30T10:00:00.000Z',
          updatedAt: '2029-12-30T10:00:00.000Z',
        },
        {
          id: uuid(201),
          kind: 'income',
          amountMinor: 100_000,
          categoryId: 'preset_income_salary',
          note: null,
          occurredOn: '2029-12-31',
          createdAt: '2029-12-31T10:00:00.000Z',
          updatedAt: '2029-12-31T10:00:00.000Z',
        },
      ],
      budgetVersions: [
        {
          id: uuid(300),
          scope: 'overall',
          categoryId: null,
          effectiveFromMonth: 202912,
          amountMinor: 500_000,
          createdAt: '2029-12-20T10:00:00.000Z',
          updatedAt: '2029-12-20T10:00:00.000Z',
        },
        {
          id: uuid(301),
          scope: 'category',
          categoryId: 'preset_expense_food_drink',
          effectiveFromMonth: 202912,
          amountMinor: 100_000,
          createdAt: '2029-12-20T10:00:00.000Z',
          updatedAt: '2029-12-20T10:00:00.000Z',
        },
      ],
    },
  };
}

export function backupContent(fixture: BackupFixture): string {
  return `${JSON.stringify(fixture, null, 2)}\n`;
}

export function pickedFromFixture(
  fixture: BackupFixture,
  fileName = 'pharsi-backup-20291231-154500.json',
): PickedTextFile {
  const content = backupContent(fixture);
  return {
    fileName,
    sizeBytes: new TextEncoder().encode(content).length,
    content,
  };
}

export function validateFixture(
  fixture: BackupFixture,
  today: LocalDate = TEST_TODAY,
): ValidatedBackup {
  const result = validateBackup(fixture, { today });
  if (!result.ok) {
    throw new Error(`Fixture invalid: ${result.error.kind} ${result.error.path}`);
  }
  return result.value;
}

export function makeV1BackupFixture(): BackupFixture {
  const fixture = makeBackupFixture();
  fixture.formatVersion = 1;
  delete fixture.data.settings.captureSources;
  return fixture;
}

export function emptyEntriesFixture(): BackupFixture {
  const fixture = makeBackupFixture();
  fixture.data.entries = [];
  fixture.data.budgetVersions = [];
  return fixture;
}
