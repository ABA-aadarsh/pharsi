/**
 * Consistent backup read snapshot (backup spec §1.4, §4.2).
 */
import { asc, sql } from 'drizzle-orm';
import { IncidentCode } from '@/domain/errors';
import { ok, err } from '@/domain/result';
import { sortBudgetVersionsForExport } from '@/domain/budgets';
import type { Category } from '@/domain/categories';
import type { Entry } from '@/domain/entries';
import type { BudgetVersion } from '@/domain/budgets';
import type { LocalDate } from '@/domain/dates';
import type { AppDatabase } from '@/db/database';
import { createDbFailure, runQuery, type DbResult } from '@/db/errors';
import { mapBudgetVersionRow, mapCategoryRow, mapEntryRow } from '@/db/repositories/mappers';
import { parseSettingsRecord, type ThemeMode } from '@/db/repositories/settings-repo';
import { hasUserData } from '@/db/repositories/entries-repo';
import { appSettings, budgetVersions, captureSources, categories, entries } from '@/db/schema';

export { hasUserData };

export interface BackupSettingsSnapshot {
  readonly themeMode: ThemeMode;
  readonly reminderEnabled: boolean;
  readonly reminderHour: number;
  readonly reminderMinute: number;
  readonly trackingStartedOn: LocalDate | null;
}

export interface BackupSnapshot {
  readonly settings: BackupSettingsSnapshot;
  readonly captureSources: readonly string[];
  readonly categories: readonly Category[];
  readonly entries: readonly Entry[];
  readonly budgetVersions: readonly BudgetVersion[];
}

/**
 * Read all tables inside one read transaction so the exported backup is a
 * consistent snapshot. Categories, entries, and budget versions use the
 * deterministic export ordering from backup spec §1.4.
 */
export async function readBackupSnapshot(db: AppDatabase): Promise<DbResult<BackupSnapshot>> {
  return runQuery('backup.readSnapshot', async () =>
    db.transaction(async (tx) => {
      const settingsRow = await tx
        .select()
        .from(appSettings)
        .where(sql`id = 1`)
        .get();
      if (settingsRow === undefined) {
        return err(
          createDbFailure({
            code: IncidentCode.DB_QUERY_FAILED,
            operation: 'backup.readSnapshot',
            context: { phase: 'query', reason: 'invalid_settings' },
          }),
        );
      }
      const parsedSettings = parseSettingsRecord({ ...settingsRow });
      if (!parsedSettings.ok) {
        return err(
          createDbFailure({
            code: IncidentCode.DB_QUERY_FAILED,
            operation: 'backup.readSnapshot',
            context: { phase: 'query', reason: 'invalid_settings' },
          }),
        );
      }
      const settings = parsedSettings.value;

      const categoryRows = (
        await tx
          .select()
          .from(categories)
          .orderBy(
            sql`CASE WHEN kind = 'expense' THEN 0 ELSE 1 END`,
            asc(categories.sortOrder),
            asc(categories.id),
          )
          .all()
      ).map(mapCategoryRow);

      const entryRows = (
        await tx
          .select()
          .from(entries)
          .orderBy(asc(entries.occurredOn), asc(entries.createdAt), asc(entries.id))
          .all()
      ).map(mapEntryRow);

      const versionRows = (await tx.select().from(budgetVersions).all()).map(mapBudgetVersionRow);
      const orderedVersions = [...sortBudgetVersionsForExport(versionRows)];

      const sourceRows = await tx
        .select({ packageName: captureSources.packageName })
        .from(captureSources)
        .orderBy(asc(captureSources.packageName))
        .all();

      return ok({
        settings: {
          themeMode: settings.themeMode,
          reminderEnabled: settings.reminderEnabled,
          reminderHour: settings.reminderHour,
          reminderMinute: settings.reminderMinute,
          trackingStartedOn: settings.trackingStartedOn,
        },
        captureSources: sourceRows.map((row) => row.packageName),
        categories: categoryRows,
        entries: entryRows,
        budgetVersions: orderedVersions,
      });
    }),
  );
}
