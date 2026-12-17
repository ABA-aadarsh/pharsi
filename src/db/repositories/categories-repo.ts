/**
 * Categories repository (domain spec §6.2, §7, §8.3).
 */
import { and, asc, desc, eq, getTableColumns, gt, lte, sql, type SQL } from 'drizzle-orm';
import { validationError } from '@/domain/errors';
import { ok, err } from '@/domain/result';
import {
  MIN_LOCAL_DATE,
  compareLocalDates,
  isValidMonthKey,
  parseMonthKey,
  toLocalDate,
  type MonthKey,
} from '@/domain/dates';
import { isValidBudgetVersionId, isValidUtcTimestamp } from '@/domain/validation';
import {
  isValidCategoryId,
  nextSortOrder,
  sortCategories,
  validateCategoryUpdate,
  validateNewCategory,
  type Category,
  type CategoryKind,
  type CategoryUpdatePatch,
} from '@/domain/categories';
import type { AppDatabase, AppDatabaseExecutor } from '@/db/database';
import { runQuery, runWrite, type DbResult } from '@/db/errors';
import { mapCategoryRow } from '@/db/repositories/mappers';
import { budgetVersions, categories, entries as entriesTable } from '@/db/schema';

export interface CategoryListFilter {
  readonly kind?: CategoryKind;
  readonly includeArchived?: boolean;
}

export interface GetActiveCategoryByNameInput {
  readonly kind: CategoryKind;
  readonly nameKey: string;
}

export interface CreateCategoryInput {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly iconKey: string;
  readonly colorKey: string;
  readonly createdOn: string;
  readonly nowUtc: string;
}

export interface UpdateCategoryInput {
  readonly categoryId: string;
  readonly kind?: string;
  readonly name?: string;
  readonly iconKey?: string;
  readonly colorKey?: string;
  readonly nowUtc: string;
}

export interface ArchiveCategoryInput {
  readonly categoryId: string;
  readonly currentMonth: MonthKey;
  readonly nowUtc: string;
  readonly newBudgetVersionId: string;
}

export interface RestoreCategoryInput {
  readonly categoryId: string;
  readonly nowUtc: string;
}

export interface CategoryReferenceCounts {
  readonly entries: number;
  readonly budgetVersions: number;
}

export interface DeleteCategoryInput {
  readonly categoryId: string;
}

export async function getCategoryById(
  db: AppDatabase,
  categoryId: string,
): Promise<DbResult<Category | null>> {
  return runQuery('categories.getById', async () => {
    const row = await db.select().from(categories).where(eq(categories.id, categoryId)).get();
    return ok(row === undefined ? null : mapCategoryRow(row));
  });
}

export async function listCategories(
  db: AppDatabase,
  filter: CategoryListFilter = {},
): Promise<DbResult<Category[]>> {
  return runQuery('categories.list', async () => {
    const conditions: SQL[] = [];
    if (filter.kind !== undefined) conditions.push(eq(categories.kind, filter.kind));
    if (filter.includeArchived === false) conditions.push(eq(categories.isArchived, false));
    const rows =
      conditions.length === 0
        ? await db.select().from(categories).all()
        : await db
            .select()
            .from(categories)
            .where(and(...conditions))
            .all();
    return ok([...sortCategories(rows.map(mapCategoryRow))]);
  });
}

export async function findActiveCategoryByName(
  db: AppDatabase,
  input: GetActiveCategoryByNameInput,
): Promise<DbResult<Category | null>> {
  return runQuery('categories.findActiveByName', async () => {
    const row = await db
      .select()
      .from(categories)
      .where(
        and(
          eq(categories.kind, input.kind),
          eq(categories.nameKey, input.nameKey),
          eq(categories.isArchived, false),
        ),
      )
      .get();
    return ok(row === undefined ? null : mapCategoryRow(row));
  });
}

export async function recentCategories(
  db: AppDatabase,
  kind: CategoryKind,
): Promise<DbResult<Category[]>> {
  return runQuery('categories.recent', async () => {
    const rows = await db
      .select({ ...getTableColumns(categories) })
      .from(categories)
      .leftJoin(
        entriesTable,
        and(eq(entriesTable.categoryId, categories.id), eq(entriesTable.kind, categories.kind)),
      )
      .where(and(eq(categories.kind, kind), eq(categories.isArchived, false)))
      .groupBy(categories.id)
      .orderBy(
        sql`max(${entriesTable.createdAt}) IS NULL ASC`,
        sql`max(${entriesTable.createdAt}) DESC`,
        asc(categories.sortOrder),
        asc(categories.nameKey),
        asc(categories.id),
      )
      .all();
    return ok(rows.map(mapCategoryRow));
  });
}

export async function nextCategorySortOrder(
  db: AppDatabase,
  kind: CategoryKind,
): Promise<DbResult<number>> {
  return runQuery('categories.nextSortOrder', async () => {
    const rows = await db.values<[unknown]>(
      sql`SELECT COALESCE(MAX(sort_order), -1) + 1 AS "nextOrder" FROM categories WHERE kind = ${kind}`,
    );
    const nextOrder = rows[0]?.[0];
    if (typeof nextOrder !== 'number' || !Number.isInteger(nextOrder)) {
      throw new RangeError('Could not compute next category sort order');
    }
    return ok(nextOrder);
  });
}

export async function createCategory(
  db: AppDatabase,
  input: CreateCategoryInput,
): Promise<DbResult<Category>> {
  if (!isValidCategoryId(input.id)) {
    return err(validationError('input_invalid', { field: 'id' }));
  }
  const createdOn = toLocalDate(input.createdOn);
  if (createdOn === null || compareLocalDates(createdOn, MIN_LOCAL_DATE) < 0) {
    return err(validationError('date_invalid', { field: 'createdOn' }));
  }
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  return runWrite('categories.create', async () =>
    db.transaction(async (tx) => {
      const existing = (await tx.select().from(categories).all()).map(mapCategoryRow);
      const validated = validateNewCategory(
        {
          kind: input.kind,
          name: input.name,
          iconKey: input.iconKey,
          colorKey: input.colorKey,
        },
        existing,
      );
      if (!validated.ok) return validated;
      const sortOrder = nextSortOrder(existing, validated.value.kind);
      const row = (
        await tx
          .insert(categories)
          .values({
            id: input.id,
            kind: validated.value.kind,
            name: validated.value.name,
            nameKey: validated.value.nameKey,
            iconKey: validated.value.iconKey,
            colorKey: validated.value.colorKey,
            sortOrder,
            isArchived: false,
            archivedAt: null,
            createdOn,
            createdAt: input.nowUtc,
            updatedAt: input.nowUtc,
          })
          .returning()
          .all()
      )[0];
      if (row === undefined) throw new RangeError('Category insert returned no row');
      return ok(mapCategoryRow(row));
    }),
  );
}

export async function updateCategory(
  db: AppDatabase,
  input: UpdateCategoryInput,
): Promise<DbResult<Category>> {
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  return runWrite('categories.update', async () =>
    db.transaction(async (tx) => {
      const all = (await tx.select().from(categories).all()).map(mapCategoryRow);
      const existing = all.find((category) => category.id === input.categoryId);
      if (existing === undefined) {
        return err(validationError('category_not_found', { field: 'categoryId' }));
      }
      const patch: CategoryUpdatePatch = {
        ...(input.kind !== undefined ? { kind: input.kind } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.iconKey !== undefined ? { iconKey: input.iconKey } : {}),
        ...(input.colorKey !== undefined ? { colorKey: input.colorKey } : {}),
      };
      const validated = validateCategoryUpdate(existing, patch, all);
      if (!validated.ok) return validated;
      const row = (
        await tx
          .update(categories)
          .set({
            name: validated.value.name,
            nameKey: validated.value.nameKey,
            iconKey: validated.value.iconKey,
            colorKey: validated.value.colorKey,
            updatedAt: input.nowUtc,
          })
          .where(eq(categories.id, input.categoryId))
          .returning()
          .all()
      )[0];
      if (row === undefined) throw new RangeError('Category update returned no row');
      return ok(mapCategoryRow(row));
    }),
  );
}

export async function archiveCategory(
  db: AppDatabase,
  input: ArchiveCategoryInput,
): Promise<DbResult<Category>> {
  if (!isValidMonthKey(input.currentMonth)) {
    return err(validationError('input_invalid', { field: 'currentMonth' }));
  }
  const currentMonth = parseMonthKey(input.currentMonth);
  if (currentMonth === null) {
    return err(validationError('input_invalid', { field: 'currentMonth' }));
  }
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  if (!isValidBudgetVersionId(input.newBudgetVersionId)) {
    return err(validationError('input_invalid', { field: 'newBudgetVersionId' }));
  }
  return runWrite('categories.archive', async () =>
    db.transaction(async (tx) => {
      const existingRow = await tx
        .select()
        .from(categories)
        .where(eq(categories.id, input.categoryId))
        .get();
      if (existingRow === undefined) {
        return err(validationError('category_not_found', { field: 'categoryId' }));
      }
      const existing = mapCategoryRow(existingRow);
      if (existing.isArchived) return ok(existing);

      const countRows = await tx.values<[unknown]>(
        sql`SELECT COUNT(*) AS "count" FROM categories WHERE kind = ${existing.kind} AND is_archived = 0`,
      );
      const count = countRows[0]?.[0];
      if (typeof count !== 'number') {
        throw new RangeError('Could not count active categories');
      }
      if (count <= 1) {
        return err(validationError('last_active_category', { field: 'categoryId' }));
      }

      const latest = await tx
        .select({ amountMinor: budgetVersions.amountMinor })
        .from(budgetVersions)
        .where(
          and(
            eq(budgetVersions.targetKey, input.categoryId),
            lte(budgetVersions.effectiveFromMonth, currentMonth),
          ),
        )
        .orderBy(desc(budgetVersions.effectiveFromMonth))
        .limit(1)
        .get();
      const currentBudget = latest?.amountMinor ?? null;
      const future = await tx
        .select({ id: budgetVersions.id })
        .from(budgetVersions)
        .where(
          and(
            eq(budgetVersions.targetKey, input.categoryId),
            gt(budgetVersions.effectiveFromMonth, currentMonth),
          ),
        )
        .limit(1)
        .get();
      const hasFuture = future !== undefined;

      const updatedRow = (
        await tx
          .update(categories)
          .set({
            isArchived: true,
            archivedAt: input.nowUtc,
            updatedAt: input.nowUtc,
          })
          .where(eq(categories.id, input.categoryId))
          .returning()
          .all()
      )[0];
      if (updatedRow === undefined) throw new RangeError('Category archive returned no row');

      if (currentBudget !== null || hasFuture) {
        if (hasFuture) {
          await tx
            .delete(budgetVersions)
            .where(
              and(
                eq(budgetVersions.targetKey, input.categoryId),
                gt(budgetVersions.effectiveFromMonth, currentMonth),
              ),
            )
            .run();
        }
        const existingCurrent = await tx
          .select()
          .from(budgetVersions)
          .where(
            and(
              eq(budgetVersions.targetKey, input.categoryId),
              eq(budgetVersions.effectiveFromMonth, currentMonth),
            ),
          )
          .get();
        if (existingCurrent !== undefined) {
          await tx
            .update(budgetVersions)
            .set({ amountMinor: null, updatedAt: input.nowUtc })
            .where(eq(budgetVersions.id, existingCurrent.id))
            .run();
        } else {
          await tx
            .insert(budgetVersions)
            .values({
              id: input.newBudgetVersionId,
              targetKey: input.categoryId,
              scope: 'category',
              categoryId: input.categoryId,
              effectiveFromMonth: currentMonth,
              amountMinor: null,
              createdAt: input.nowUtc,
              updatedAt: input.nowUtc,
            })
            .run();
        }
      }

      return ok(mapCategoryRow(updatedRow));
    }),
  );
}

export async function restoreCategory(
  db: AppDatabase,
  input: RestoreCategoryInput,
): Promise<DbResult<Category>> {
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  return runWrite('categories.restore', async () =>
    db.transaction(async (tx) => {
      const existingRow = await tx
        .select()
        .from(categories)
        .where(eq(categories.id, input.categoryId))
        .get();
      if (existingRow === undefined) {
        return err(validationError('category_not_found', { field: 'categoryId' }));
      }
      const existing = mapCategoryRow(existingRow);
      if (!existing.isArchived) return ok(existing);

      const conflict = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(
          and(
            eq(categories.kind, existing.kind),
            eq(categories.nameKey, existing.nameKey),
            eq(categories.isArchived, false),
          ),
        )
        .limit(1)
        .get();
      if (conflict !== undefined) {
        return err(validationError('name_in_use', { field: 'name' }));
      }

      const row = (
        await tx
          .update(categories)
          .set({ isArchived: false, archivedAt: null, updatedAt: input.nowUtc })
          .where(eq(categories.id, input.categoryId))
          .returning()
          .all()
      )[0];
      if (row === undefined) throw new RangeError('Category restore returned no row');
      return ok(mapCategoryRow(row));
    }),
  );
}

async function countCategoryReferences(
  db: AppDatabaseExecutor,
  categoryId: string,
): Promise<CategoryReferenceCounts> {
  const entriesRows = await db.values<[unknown]>(
    sql`SELECT COUNT(*) AS "count" FROM entries WHERE category_id = ${categoryId}`,
  );
  const budgetRows = await db.values<[unknown]>(
    sql`SELECT COUNT(*) AS "count" FROM budget_versions WHERE category_id = ${categoryId}`,
  );
  const entries = entriesRows[0]?.[0];
  const budgets = budgetRows[0]?.[0];
  if (
    typeof entries !== 'number' ||
    !Number.isInteger(entries) ||
    typeof budgets !== 'number' ||
    !Number.isInteger(budgets)
  ) {
    throw new RangeError('Could not count category references');
  }
  return { entries, budgetVersions: budgets };
}

export async function getCategoryReferenceCounts(
  db: AppDatabase,
  categoryId: string,
): Promise<DbResult<CategoryReferenceCounts>> {
  return runQuery('categories.referenceCounts', async () =>
    ok(await countCategoryReferences(db, categoryId)),
  );
}

export async function hasCategoryReferences(
  db: AppDatabase,
  categoryId: string,
): Promise<DbResult<boolean>> {
  return runQuery('categories.hasReferences', async () => {
    const counts = await countCategoryReferences(db, categoryId);
    return ok(counts.entries > 0 || counts.budgetVersions > 0);
  });
}

export async function canDeleteCategory(
  db: AppDatabase,
  categoryId: string,
): Promise<DbResult<boolean>> {
  return runQuery('categories.canDelete', async () => {
    const counts = await countCategoryReferences(db, categoryId);
    return ok(counts.entries === 0 && counts.budgetVersions === 0);
  });
}

export async function deleteCategory(
  db: AppDatabase,
  input: DeleteCategoryInput,
): Promise<DbResult<{ readonly deletedId: string }>> {
  return runWrite('categories.delete', async () =>
    db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.id, input.categoryId))
        .get();
      if (existing === undefined) {
        return err(validationError('category_not_found', { field: 'categoryId' }));
      }
      const counts = await countCategoryReferences(tx, input.categoryId);
      if (counts.entries > 0 || counts.budgetVersions > 0) {
        return err(validationError('category_in_use', { field: 'categoryId' }));
      }
      await tx.delete(categories).where(eq(categories.id, input.categoryId)).run();
      return ok({ deletedId: input.categoryId });
    }),
  );
}
