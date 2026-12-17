CREATE TABLE `app_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`theme_mode` text DEFAULT 'system' NOT NULL,
	`reminder_enabled` integer DEFAULT 1 NOT NULL,
	`reminder_hour` integer DEFAULT 21 NOT NULL,
	`reminder_minute` integer DEFAULT 0 NOT NULL,
	`onboarding_completed_at` text,
	`tracking_started_on` text,
	`last_backup_at` text,
	`last_backup_file_name` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "app_settings_id_check" CHECK(id = 1),
	CONSTRAINT "app_settings_theme_mode_check" CHECK(theme_mode IN ('system','light','dark')),
	CONSTRAINT "app_settings_reminder_enabled_check" CHECK(reminder_enabled IN (0,1)),
	CONSTRAINT "app_settings_reminder_hour_check" CHECK(reminder_hour BETWEEN 0 AND 23),
	CONSTRAINT "app_settings_reminder_minute_check" CHECK(reminder_minute BETWEEN 0 AND 59),
	CONSTRAINT "app_settings_onboarding_pair_check" CHECK((onboarding_completed_at IS NULL AND tracking_started_on IS NULL) OR (onboarding_completed_at IS NOT NULL AND tracking_started_on IS NOT NULL)),
	CONSTRAINT "app_settings_backup_pair_check" CHECK((last_backup_at IS NULL AND last_backup_file_name IS NULL) OR (last_backup_at IS NOT NULL AND last_backup_file_name IS NOT NULL)),
	CONSTRAINT "app_settings_timestamp_order_check" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`icon_key` text NOT NULL,
	`color_key` text NOT NULL,
	`sort_order` integer NOT NULL,
	`is_archived` integer DEFAULT 0 NOT NULL,
	`archived_at` text,
	`created_on` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "categories_kind_check" CHECK(kind IN ('expense','income')),
	CONSTRAINT "categories_name_length_check" CHECK(length(name) BETWEEN 1 AND 30),
	CONSTRAINT "categories_name_key_length_check" CHECK(length(name_key) BETWEEN 1 AND 60),
	CONSTRAINT "categories_sort_order_check" CHECK(sort_order >= 0),
	CONSTRAINT "categories_is_archived_check" CHECK(is_archived IN (0,1)),
	CONSTRAINT "categories_archived_state_check" CHECK((is_archived = 1 AND archived_at IS NOT NULL) OR (is_archived = 0 AND archived_at IS NULL)),
	CONSTRAINT "categories_created_on_shape_check" CHECK(created_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "categories_timestamp_order_check" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `categories_kind_id_uq` ON `categories` (`kind`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `categories_active_name_uq` ON `categories` (`kind`,`name_key`) WHERE is_archived = 0;--> statement-breakpoint
CREATE INDEX `categories_list_idx` ON `categories` (`kind`,`is_archived`,`sort_order`);--> statement-breakpoint
CREATE TABLE `entries` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`category_id` text NOT NULL,
	`note` text,
	`occurred_on` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`kind`,`category_id`) REFERENCES `categories`(`kind`,`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "entries_kind_check" CHECK(kind IN ('expense','income')),
	CONSTRAINT "entries_amount_minor_check" CHECK(typeof(amount_minor) = 'integer' AND amount_minor BETWEEN 1 AND 9999999999),
	CONSTRAINT "entries_note_check" CHECK(note IS NULL OR length(note) BETWEEN 1 AND 200),
	CONSTRAINT "entries_occurred_on_shape_check" CHECK(occurred_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
	CONSTRAINT "entries_timestamp_order_check" CHECK(updated_at >= created_at)
);
--> statement-breakpoint
CREATE INDEX `entries_occurred_idx` ON `entries` (`occurred_on`);--> statement-breakpoint
CREATE INDEX `entries_category_occurred_idx` ON `entries` (`category_id`,`occurred_on`);--> statement-breakpoint
CREATE INDEX `entries_kind_occurred_idx` ON `entries` (`kind`,`occurred_on`);--> statement-breakpoint
CREATE INDEX `entries_created_idx` ON `entries` (`created_at`);--> statement-breakpoint
CREATE TABLE `budget_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`target_key` text NOT NULL,
	`scope` text NOT NULL,
	`category_id` text,
	`effective_from_month` integer NOT NULL,
	`amount_minor` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE restrict ON DELETE restrict,
	CONSTRAINT "budget_versions_scope_check" CHECK(scope IN ('overall','category')),
	CONSTRAINT "budget_versions_amount_minor_check" CHECK(amount_minor IS NULL OR (typeof(amount_minor) = 'integer' AND amount_minor BETWEEN 1 AND 9999999999)),
	CONSTRAINT "budget_versions_effective_month_check" CHECK(effective_from_month BETWEEN 200001 AND 999912 AND (effective_from_month % 100) BETWEEN 1 AND 12),
	CONSTRAINT "budget_versions_timestamp_order_check" CHECK(updated_at >= created_at),
	CONSTRAINT "budget_versions_target_consistency_check" CHECK((scope = 'overall' AND category_id IS NULL AND target_key = 'overall') OR (scope = 'category' AND category_id IS NOT NULL AND target_key = category_id))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budget_versions_target_month_uq` ON `budget_versions` (`target_key`,`effective_from_month`);--> statement-breakpoint
CREATE INDEX `budget_versions_category_idx` ON `budget_versions` (`category_id`,`effective_from_month`);--> statement-breakpoint
INSERT INTO `app_settings` (`id`, `theme_mode`, `reminder_enabled`, `reminder_hour`, `reminder_minute`, `onboarding_completed_at`, `tracking_started_on`, `last_backup_at`, `last_backup_file_name`, `created_at`, `updated_at`) VALUES (1, 'system', 1, 21, 0, NULL, NULL, NULL, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
--> statement-breakpoint
INSERT INTO `categories` (`id`, `kind`, `name`, `name_key`, `icon_key`, `color_key`, `sort_order`, `is_archived`, `archived_at`, `created_on`, `created_at`, `updated_at`) VALUES
('preset_expense_food_drink', 'expense', 'Food & Drink', 'food & drink', 'utensils', 'orange', 0, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_expense_groceries', 'expense', 'Groceries', 'groceries', 'shopping-basket', 'green', 1, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_expense_transport', 'expense', 'Transport', 'transport', 'bus', 'sky', 2, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_expense_rent_housing', 'expense', 'Rent & Housing', 'rent & housing', 'house', 'blue', 3, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_expense_bills_utilities', 'expense', 'Bills & Utilities', 'bills & utilities', 'receipt-text', 'purple', 4, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_expense_mobile_internet', 'expense', 'Mobile & Internet', 'mobile & internet', 'smartphone', 'teal', 5, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_expense_health', 'expense', 'Health', 'health', 'heart-pulse', 'red', 6, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_expense_education', 'expense', 'Education', 'education', 'graduation-cap', 'blue', 7, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_expense_shopping', 'expense', 'Shopping', 'shopping', 'shopping-bag', 'pink', 8, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_expense_entertainment', 'expense', 'Entertainment', 'entertainment', 'clapperboard', 'yellow', 9, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_expense_family_gifts', 'expense', 'Family & Gifts', 'family & gifts', 'gift', 'brown', 10, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_expense_travel', 'expense', 'Travel', 'travel', 'plane', 'sky', 11, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_expense_other', 'expense', 'Other', 'other', 'ellipsis', 'slate', 12, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_income_salary', 'income', 'Salary', 'salary', 'briefcase', 'blue', 0, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_income_business', 'income', 'Business', 'business', 'store', 'purple', 1, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_income_freelance', 'income', 'Freelance', 'freelance', 'laptop', 'teal', 2, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_income_allowance', 'income', 'Allowance', 'allowance', 'hand-coins', 'green', 3, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_income_gifts', 'income', 'Gifts', 'gifts', 'gift', 'brown', 4, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('preset_income_other', 'income', 'Other', 'other', 'ellipsis', 'slate', 5, 0, NULL, date('now','localtime'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
--> statement-breakpoint
PRAGMA user_version = 1;
