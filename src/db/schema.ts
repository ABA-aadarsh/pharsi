/**
 * Drizzle SQLite schema for Pharsi (domain spec §6, §7).
 *
 * This file is the source of truth for the database structure. The generated
 * migration SQL in `drizzle/` mirrors this schema: `0000_init` adds the seed
 * rows and `PRAGMA user_version = 1`, and `0001_capture_settings` adds
 * `capture_sources` and `PRAGMA user_version = 2`. `src/db/schema.ts` never
 * imports Expo or React Native so it can be used by drizzle-kit and Node data
 * tests.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { KINDS, COLOR_KEYS, ICON_KEYS } from '@/domain/validation';

const THEME_MODES = ['system', 'light', 'dark'] as const;
const BUDGET_SCOPES = ['overall', 'category'] as const;

export const appSettings = sqliteTable(
  'app_settings',
  {
    id: integer('id').primaryKey(),
    themeMode: text('theme_mode', { enum: THEME_MODES }).notNull().default('system'),
    reminderEnabled: integer('reminder_enabled', { mode: 'boolean' }).notNull().default(true),
    reminderHour: integer('reminder_hour').notNull().default(21),
    reminderMinute: integer('reminder_minute').notNull().default(0),
    onboardingCompletedAt: text('onboarding_completed_at'),
    trackingStartedOn: text('tracking_started_on'),
    lastBackupAt: text('last_backup_at'),
    lastBackupFileName: text('last_backup_file_name'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (_table) => [
    check('app_settings_id_check', sql`id = 1`),
    check('app_settings_theme_mode_check', sql`theme_mode IN ('system','light','dark')`),
    check('app_settings_reminder_enabled_check', sql`reminder_enabled IN (0,1)`),
    check('app_settings_reminder_hour_check', sql`reminder_hour BETWEEN 0 AND 23`),
    check('app_settings_reminder_minute_check', sql`reminder_minute BETWEEN 0 AND 59`),
    check(
      'app_settings_onboarding_pair_check',
      sql`(onboarding_completed_at IS NULL AND tracking_started_on IS NULL) OR (onboarding_completed_at IS NOT NULL AND tracking_started_on IS NOT NULL)`,
    ),
    check(
      'app_settings_backup_pair_check',
      sql`(last_backup_at IS NULL AND last_backup_file_name IS NULL) OR (last_backup_at IS NOT NULL AND last_backup_file_name IS NOT NULL)`,
    ),
    check('app_settings_timestamp_order_check', sql`updated_at >= created_at`),
  ],
);

export const categories = sqliteTable(
  'categories',
  {
    id: text('id').primaryKey().notNull(),
    kind: text('kind', { enum: KINDS }).notNull(),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    iconKey: text('icon_key', { enum: ICON_KEYS }).notNull(),
    colorKey: text('color_key', { enum: COLOR_KEYS }).notNull(),
    sortOrder: integer('sort_order').notNull(),
    isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
    archivedAt: text('archived_at'),
    createdOn: text('created_on').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('categories_kind_id_uq').on(table.kind, table.id),
    uniqueIndex('categories_active_name_uq')
      .on(table.kind, table.nameKey)
      .where(sql`is_archived = 0`),
    index('categories_list_idx').on(table.kind, table.isArchived, table.sortOrder),
    check('categories_kind_check', sql`kind IN ('expense','income')`),
    check('categories_name_length_check', sql`length(name) BETWEEN 1 AND 30`),
    check('categories_name_key_length_check', sql`length(name_key) BETWEEN 1 AND 60`),
    check('categories_sort_order_check', sql`sort_order >= 0`),
    check('categories_is_archived_check', sql`is_archived IN (0,1)`),
    check(
      'categories_archived_state_check',
      sql`(is_archived = 1 AND archived_at IS NOT NULL) OR (is_archived = 0 AND archived_at IS NULL)`,
    ),
    check(
      'categories_created_on_shape_check',
      sql`created_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`,
    ),
    check('categories_timestamp_order_check', sql`updated_at >= created_at`),
  ],
);

export const entries = sqliteTable(
  'entries',
  {
    id: text('id').primaryKey().notNull(),
    kind: text('kind', { enum: KINDS }).notNull(),
    amountMinor: integer('amount_minor').notNull(),
    categoryId: text('category_id').notNull(),
    note: text('note'),
    occurredOn: text('occurred_on').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('entries_occurred_idx').on(table.occurredOn),
    index('entries_category_occurred_idx').on(table.categoryId, table.occurredOn),
    index('entries_kind_occurred_idx').on(table.kind, table.occurredOn),
    index('entries_created_idx').on(table.createdAt),
    check('entries_kind_check', sql`kind IN ('expense','income')`),
    check(
      'entries_amount_minor_check',
      sql`typeof(amount_minor) = 'integer' AND amount_minor BETWEEN 1 AND 9999999999`,
    ),
    check('entries_note_check', sql`note IS NULL OR length(note) BETWEEN 1 AND 200`),
    check(
      'entries_occurred_on_shape_check',
      sql`occurred_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`,
    ),
    check('entries_timestamp_order_check', sql`updated_at >= created_at`),
    foreignKey({
      columns: [table.kind, table.categoryId],
      foreignColumns: [categories.kind, categories.id],
    })
      .onUpdate('restrict')
      .onDelete('restrict'),
  ],
);

export const budgetVersions = sqliteTable(
  'budget_versions',
  {
    id: text('id').primaryKey().notNull(),
    targetKey: text('target_key').notNull(),
    scope: text('scope', { enum: BUDGET_SCOPES }).notNull(),
    categoryId: text('category_id'),
    effectiveFromMonth: integer('effective_from_month').notNull(),
    amountMinor: integer('amount_minor'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('budget_versions_target_month_uq').on(table.targetKey, table.effectiveFromMonth),
    index('budget_versions_category_idx').on(table.categoryId, table.effectiveFromMonth),
    check('budget_versions_scope_check', sql`scope IN ('overall','category')`),
    check(
      'budget_versions_amount_minor_check',
      sql`amount_minor IS NULL OR (typeof(amount_minor) = 'integer' AND amount_minor BETWEEN 1 AND 9999999999)`,
    ),
    check(
      'budget_versions_effective_month_check',
      sql`effective_from_month BETWEEN 200001 AND 999912 AND (effective_from_month % 100) BETWEEN 1 AND 12`,
    ),
    check('budget_versions_timestamp_order_check', sql`updated_at >= created_at`),
    check(
      'budget_versions_target_consistency_check',
      sql`(scope = 'overall' AND category_id IS NULL AND target_key = 'overall') OR (scope = 'category' AND category_id IS NOT NULL AND target_key = category_id)`,
    ),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [categories.id],
    })
      .onUpdate('restrict')
      .onDelete('restrict'),
  ],
);

export const captureSources = sqliteTable(
  'capture_sources',
  {
    packageName: text('package_name').primaryKey().notNull(),
    addedAt: text('added_at').notNull(),
  },
  () => [
    check('capture_sources_package_name_length_check', sql`length(package_name) BETWEEN 3 AND 255`),
    check(
      'capture_sources_package_name_chars_check',
      sql`package_name NOT GLOB '*[^A-Za-z0-9_.]*'`,
    ),
    check('capture_sources_package_name_dot_check', sql`package_name LIKE '%.%'`),
    check('capture_sources_package_name_not_own_check', sql`package_name <> 'com.pharsi.app'`),
  ],
);

export type AppSettingsRow = typeof appSettings.$inferSelect;
export type NewAppSettingsRow = typeof appSettings.$inferInsert;
export type CategoryRow = typeof categories.$inferSelect;
export type NewCategoryRow = typeof categories.$inferInsert;
export type EntryRow = typeof entries.$inferSelect;
export type NewEntryRow = typeof entries.$inferInsert;
export type BudgetVersionRow = typeof budgetVersions.$inferSelect;
export type NewBudgetVersionRow = typeof budgetVersions.$inferInsert;
export type CaptureSourceRow = typeof captureSources.$inferSelect;
export type NewCaptureSourceRow = typeof captureSources.$inferInsert;
