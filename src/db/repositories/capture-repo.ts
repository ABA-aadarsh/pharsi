/**
 * Capture settings repository (domain spec §6.5, capture spec §1.3, §2).
 *
 * Functions receive an injected Drizzle handle and never log incidents.
 */
import { asc } from 'drizzle-orm';
import type { CaptureConfig } from '@/domain/capture';
import { validationError } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { isValidUtcTimestamp } from '@/domain/validation';
import type { AppDatabase } from '@/db/database';
import { runQuery, runWrite, type DbResult } from '@/db/errors';
import { captureSources } from '@/db/schema';

export interface ReplaceCaptureSourcesInput {
  readonly packages: readonly string[];
  readonly nowUtc: string;
}

/** Read watched source packages sorted ascending by package name. */
export async function getCaptureConfig(db: AppDatabase): Promise<DbResult<CaptureConfig>> {
  return runQuery('capture.getConfig', async () => {
    const rows = await db
      .select({ packageName: captureSources.packageName })
      .from(captureSources)
      .orderBy(asc(captureSources.packageName))
      .all();
    return ok({ sourcePackages: rows.map((row) => row.packageName) });
  });
}

/**
 * Replace the watched source list in one transaction. Callers validate,
 * deduplicate, and sort packages before calling; database checks remain a
 * second line of defense and failures roll back the delete and inserts.
 */
export async function replaceCaptureSources(
  db: AppDatabase,
  input: ReplaceCaptureSourcesInput,
): Promise<DbResult<void>> {
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  return runWrite('capture.replaceSources', async () =>
    db.transaction(async (tx): Promise<DbResult<void>> => {
      await tx.delete(captureSources).run();
      if (input.packages.length > 0) {
        await tx
          .insert(captureSources)
          .values(
            input.packages.map((packageName) => ({
              packageName,
              addedAt: input.nowUtc,
            })),
          )
          .run();
      }
      return ok(undefined);
    }),
  );
}
