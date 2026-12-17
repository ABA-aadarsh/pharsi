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
import type { AppDatabase } from '@/db/database';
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

export function getCategoryById(db: AppDatabase, categoryId: string): DbResult<Category | null> {
  return runQuery('categories.getById', () => {
    const row = db.select().from(categories).where(eq(categories.id, categoryId)).get();
    return ok(row === undefined ? null : mapCategoryRow(row));
  });
}

export function listCategories(
  db: AppDatabase,
  filter: CategoryListFilter = {},
): DbResult<Category[]> {
  return runQuery('categories.list', () => {
    const conditions: SQL[] = [];
    if (filter.kind !== undefined) conditions.push(eq(categories.kind, filter.kind));
    if (filter.includeArchived === false) conditions.push(eq(categories.isArchived, false));
    const rows =
      conditions.length === 0
        ? db.select().from(categories).all()
        : db
            .select()
            .from(categories)
            .where(and(...conditions))
            .all();
    return ok([...sortCategories(rows.map(mapCategoryRow))]);
  });
}

export function findActiveCategoryByName(
  db: AppDatabase,
  input: GetActiveCategoryByNameInput,
): DbResult<Category | null> {
  return runQuery('categories.findActiveByName', () => {
    const row = db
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

export function recentCategories(db: AppDatabase, kind: CategoryKind): DbResult<Category[]> {
  return runQuery('categories.recent', () => {
    const rows = db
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

export function nextCategorySortOrder(db: AppDatabase, kind: CategoryKind): DbResult<number> {
  return runQuery('categories.nextSortOrder', () => {
    const row = db.get<{ nextOrder: unknown } | undefined>(
      sql`SELECT COALESCE(MAX(sort_order), -1) + 1 AS "nextOrder" FROM categories WHERE kind = ${kind}`,
    );
    if (
      row === undefined ||
      typeof row.nextOrder !== 'number' ||
      !Number.isInteger(row.nextOrder)
    ) {
      throw new RangeError('Could not compute next category sort order');
    }
    return ok(row.nextOrder);
  });
}

export function createCategory(db: AppDatabase, input: CreateCategoryInput): DbResult<Category> {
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
  return runWrite('categories.create', () =>
    db.transaction((tx) => {
      const existing = tx.select().from(categories).all().map(mapCategoryRow);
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
      const row = tx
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
        .all()[0];
      if (row === undefined) throw new RangeError('Category insert returned no row');
      return ok(mapCategoryRow(row));
    }),
  );
}

export function updateCategory(db: AppDatabase, input: UpdateCategoryInput): DbResult<Category> {
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  return runWrite('categories.update', () =>
    db.transaction((tx) => {
      const all = tx.select().from(categories).all().map(mapCategoryRow);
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
      const row = tx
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
        .all()[0];
      if (row === undefined) throw new RangeError('Category update returned no row');
      return ok(mapCategoryRow(row));
    }),
  );
}

export function archiveCategory(db: AppDatabase, input: ArchiveCategoryInput): DbResult<Category> {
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
  return runWrite('categories.archive', () =>
    db.transaction((tx) => {
      const existingRow = tx
        .select()
        .from(categories)
        .where(eq(categories.id, input.categoryId))
        .get();
      if (existingRow === undefined) {
        return err(validationError('category_not_found', { field: 'categoryId' }));
      }
      const existing = mapCategoryRow(existingRow);
      if (existing.isArchived) return ok(existing);

      const countRow = tx.get<{ count: unknown } | undefined>(
        sql`SELECT COUNT(*) AS "count" FROM categories WHERE kind = ${existing.kind} AND is_archived = 0`,
      );
      if (countRow === undefined || typeof countRow.count !== 'number') {
        throw new RangeError('Could not count active categories');
      }
      if (countRow.count <= 1) {
        return err(validationError('last_active_category', { field: 'categoryId' }));
      }

      const latest = tx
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
      const future = tx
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

      const updatedRow = tx
        .update(categories)
        .set({
          isArchived: true,
          archivedAt: input.nowUtc,
          updatedAt: input.nowUtc,
        })
        .where(eq(categories.id, input.categoryId))
        .returning()
        .all()[0];
      if (updatedRow === undefined) throw new RangeError('Category archive returned no row');

      if (currentBudget !== null || hasFuture) {
        if (hasFuture) {
          tx.delete(budgetVersions)
            .where(
              and(
                eq(budgetVersions.targetKey, input.categoryId),
                gt(budgetVersions.effectiveFromMonth, currentMonth),
              ),
            )
            .run();
        }
        const existingCurrent = tx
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
          tx.update(budgetVersions)
            .set({ amountMinor: null, updatedAt: input.nowUtc })
            .where(eq(budgetVersions.id, existingCurrent.id))
            .run();
        } else {
          tx.insert(budgetVersions)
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

export function restoreCategory(db: AppDatabase, input: RestoreCategoryInput): DbResult<Category> {
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  return runWrite('categories.restore', () =>
    db.transaction((tx) => {
      const existingRow = tx
        .select()
        .from(categories)
        .where(eq(categories.id, input.categoryId))
        .get();
      if (existingRow === undefined) {
        return err(validationError('category_not_found', { field: 'categoryId' }));
      }
      const existing = mapCategoryRow(existingRow);
      if (!existing.isArchived) return ok(existing);

      const conflict = tx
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

      const row = tx
        .update(categories)
        .set({ isArchived: false, archivedAt: null, updatedAt: input.nowUtc })
        .where(eq(categories.id, input.categoryId))
        .returning()
        .all()[0];
      if (row === undefined) throw new RangeError('Category restore returned no row');
      return ok(mapCategoryRow(row));
    }),
  );
}

function countCategoryReferences(db: AppDatabase, categoryId: string): CategoryReferenceCounts {
  const entriesRow = db.get<{ count: unknown } | undefined>(
    sql`SELECT COUNT(*) AS "count" FROM entries WHERE category_id = ${categoryId}`,
  );
  const budgetRow = db.get<{ count: unknown } | undefined>(
    sql`SELECT COUNT(*) AS "count" FROM budget_versions WHERE category_id = ${categoryId}`,
  );
  const entries = entriesRow?.count;
  const budgets = budgetRow?.count;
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

export function getCategoryReferenceCounts(
  db: AppDatabase,
  categoryId: string,
): DbResult<CategoryReferenceCounts> {
  return runQuery('categories.referenceCounts', () => ok(countCategoryReferences(db, categoryId)));
}

export function hasCategoryReferences(db: AppDatabase, categoryId: string): DbResult<boolean> {
  return runQuery('categories.hasReferences', () => {
    const counts = countCategoryReferences(db, categoryId);
    return ok(counts.entries > 0 || counts.budgetVersions > 0);
  });
}

export function canDeleteCategory(db: AppDatabase, categoryId: string): DbResult<boolean> {
  return runQuery('categories.canDelete', () => {
    const counts = countCategoryReferences(db, categoryId);
    return ok(counts.entries === 0 && counts.budgetVersions === 0);
  });
}

export function deleteCategory(
  db: AppDatabase,
  input: DeleteCategoryInput,
): DbResult<{ readonly deletedId: string }> {
  return runWrite('categories.delete', () =>
    db.transaction((tx) => {
      const existing = tx
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.id, input.categoryId))
        .get();
      if (existing === undefined) {
        return err(validationError('category_not_found', { field: 'categoryId' }));
      }
      const counts = countCategoryReferences(tx, input.categoryId);
      if (counts.entries > 0 || counts.budgetVersions > 0) {
        return err(validationError('category_in_use', { field: 'categoryId' }));
      }
      tx.delete(categories).where(eq(categories.id, input.categoryId)).run();
      return ok({ deletedId: input.categoryId });
    }),
  );
}
