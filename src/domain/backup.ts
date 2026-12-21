/**
 * Pure backup format types and constants (backup spec §1, domain spec §1, §5).
 * Zod schemas and runtime validation live in `src/core/backup-codec.ts`.
 */
import type { LocalDate } from '@/domain/dates';
import type { Category } from '@/domain/categories';
import type { Entry } from '@/domain/entries';
import type { BudgetVersion } from '@/domain/budgets';

export const BACKUP_FORMAT = 'pharsi-backup' as const;
export const BACKUP_FORMAT_VERSION = 2 as const;
/** Format versions this codec validates: v1 (no capture sources) and v2. */
export type BackupFormatVersion = 1 | 2;
export const MAX_BACKUP_BYTES = 26_214_400;

export type BackupThemeMode = 'system' | 'light' | 'dark';

/** Settings as stored in a backup file (no onboarding/last-backup fields). */
export interface BackupSettingsDocument {
  readonly themeMode: BackupThemeMode;
  readonly reminderEnabled: boolean;
  readonly reminderHour: number;
  readonly reminderMinute: number;
  readonly trackingStartedOn: string;
  readonly captureSources: readonly string[];
}

export interface BackupSettingsSerializable {
  readonly themeMode: BackupThemeMode;
  readonly reminderEnabled: boolean;
  readonly reminderHour: number;
  readonly reminderMinute: number;
  readonly trackingStartedOn: string;
  readonly captureSources: readonly string[];
}

export interface BackupCategoryDocument {
  readonly id: string;
  readonly kind: 'expense' | 'income';
  readonly name: string;
  readonly iconKey: string;
  readonly colorKey: string;
  readonly sortOrder: number;
  readonly isArchived: boolean;
  readonly archivedAt: string | null;
  readonly createdOn: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BackupCategorySerializable {
  readonly id: string;
  readonly kind: 'expense' | 'income';
  readonly name: string;
  readonly iconKey: string;
  readonly colorKey: string;
  readonly sortOrder: number;
  readonly isArchived: boolean;
  readonly archivedAt: string | null;
  readonly createdOn: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BackupEntryDocument {
  readonly id: string;
  readonly kind: 'expense' | 'income';
  readonly amountMinor: number;
  readonly categoryId: string;
  readonly note: string | null;
  readonly occurredOn: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BackupEntrySerializable {
  readonly id: string;
  readonly kind: 'expense' | 'income';
  readonly amountMinor: number;
  readonly categoryId: string;
  readonly note: string | null;
  readonly occurredOn: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BackupBudgetVersionDocument {
  readonly id: string;
  readonly scope: 'overall' | 'category';
  readonly categoryId: string | null;
  readonly effectiveFromMonth: number;
  readonly amountMinor: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BackupBudgetVersionSerializable {
  readonly id: string;
  readonly scope: 'overall' | 'category';
  readonly categoryId: string | null;
  readonly effectiveFromMonth: number;
  readonly amountMinor: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface BackupDataDocument {
  readonly settings: BackupSettingsDocument;
  readonly categories: readonly BackupCategoryDocument[];
  readonly entries: readonly BackupEntryDocument[];
  readonly budgetVersions: readonly BackupBudgetVersionDocument[];
}

export interface BackupDocument {
  readonly format: typeof BACKUP_FORMAT;
  readonly formatVersion: BackupFormatVersion;
  readonly exportedAt: string;
  readonly appVersion: string;
  readonly buildNumber: number;
  readonly data: BackupDataDocument;
}

/** Input accepted by the deterministic serializer (derived fields are omitted on export). */
export interface BackupSerializeInput {
  readonly exportedAt: string;
  readonly appVersion: string;
  readonly buildNumber: number;
  readonly data: {
    readonly settings: BackupSettingsSerializable;
    readonly categories: readonly BackupCategorySerializable[];
    readonly entries: readonly BackupEntrySerializable[];
    readonly budgetVersions: readonly BackupBudgetVersionSerializable[];
  };
}

export interface BackupCounts {
  readonly categories: number;
  readonly entries: number;
  readonly budgetVersions: number;
}

export interface BackupDateRange {
  readonly min: LocalDate;
  readonly max: LocalDate;
}

export interface ValidatedBackupSettings {
  readonly themeMode: BackupThemeMode;
  readonly reminderEnabled: boolean;
  readonly reminderHour: number;
  readonly reminderMinute: number;
  readonly trackingStartedOn: LocalDate;
  readonly captureSources: readonly string[];
}

/** Validated backup with derived name keys, target keys, counts, and date range. */
export interface ValidatedBackup {
  readonly format: typeof BACKUP_FORMAT;
  readonly formatVersion: BackupFormatVersion;
  readonly exportedAt: string;
  readonly appVersion: string;
  readonly buildNumber: number;
  readonly data: {
    readonly settings: ValidatedBackupSettings;
    readonly categories: readonly Category[];
    readonly entries: readonly Entry[];
    readonly budgetVersions: readonly BudgetVersion[];
  };
  readonly counts: BackupCounts;
  readonly dateRange: BackupDateRange | null;
}

/** Restore validation reason values (backup spec §4.1, diagnostics spec §4.3). */
export const BACKUP_VALIDATION_REASONS = [
  'schema',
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
] as const;

export type BackupValidationReason = (typeof BACKUP_VALIDATION_REASONS)[number];
