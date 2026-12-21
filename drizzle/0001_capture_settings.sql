CREATE TABLE `capture_sources` (
	`package_name` text PRIMARY KEY NOT NULL,
	`added_at` text NOT NULL,
	CONSTRAINT "capture_sources_package_name_length_check" CHECK(length(package_name) BETWEEN 3 AND 255),
	CONSTRAINT "capture_sources_package_name_chars_check" CHECK(package_name NOT GLOB '*[^A-Za-z0-9_.]*'),
	CONSTRAINT "capture_sources_package_name_dot_check" CHECK(package_name LIKE '%.%'),
	CONSTRAINT "capture_sources_package_name_not_own_check" CHECK(package_name <> 'com.pharsi.app')
);
--> statement-breakpoint
PRAGMA user_version = 2;
