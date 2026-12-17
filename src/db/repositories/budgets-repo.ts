/**
 * Budget versions repository (domain spec §6.4, §8.4, §9).
 */
import { and, asc, desc, eq, gt, lte, sql, type SQL } from 'drizzle-orm';
import { validationError } from '@/domain/errors';
import { ok, err } from '@/domain/result';
import {
  completeTrackedMonths,
  isValidLocalDate,
  monthEndDate,
  monthStartDate,
  parseMonthKey,
  type LocalDate,
  type MonthKey,
} from '@/domain/dates';
import { isValidBudgetVersionId, isValidUtcTimestamp } from '@/domain/validation';
import { toMinorUnits, type MinorUnits } from '@/domain/money';
import {
  HISTORY_MONTHS,
  OVERALL_TARGET,
  buildBudgetHistoryRows,
  categoryTarget,
  scopeHistoryStartOn,
  sortBudgetVersionsForExport,
  targetKeyOf,
  validateBudgetEditTarget,
  type BudgetHistoryRows,
  type BudgetHistoryScope,
  type BudgetTarget,
  type BudgetVersion,
} from '@/domain/budgets';
import type { Category } from '@/domain/categories';
import type { AppDatabase } from '@/db/database';
import { runQuery, runWrite, type DbResult } from '@/db/errors';
import {
  mapBudgetVersionRow,
  mapCategoryRow,
  mapEntryRow,
  requireMinorUnits,
  requireTotalMinorUnits,
} from '@/db/repositories/mappers';
import { budgetVersions, categories, entries, type BudgetVersionRow } from '@/db/schema';

export interface GetBudgetForMonthInput {
  readonly target: BudgetTarget;
  readonly monthKey: MonthKey;
}

export interface SetBudgetRepositoryInput {
  readonly target: BudgetTarget;
  readonly amountMinor: number;
  readonly currentMonth: MonthKey;
  readonly nowUtc: string;
  readonly newVersionId: string;
}

export interface RemoveBudgetRepositoryInput {
  readonly target: BudgetTarget;
  readonly currentMonth: MonthKey;
  readonly nowUtc: string;
  readonly newVersionId: string;
}

export interface RemoveBudgetOutcome {
  readonly changed: boolean;
  readonly version: BudgetVersion | null;
}

export interface CurrentBudgetCategoryRow {
  readonly category: Category;
  readonly amountMinor: MinorUnits;
}

export interface CurrentBudgetsView {
  readonly monthKey: MonthKey;
  readonly overall: MinorUnits | null;
  readonly categoryBudgets: readonly CurrentBudgetCategoryRow[];
  readonly categorySum: MinorUnits;
  readonly categorySumOverBy: MinorUnits | null;
}

export interface BudgetHistoryInput {
  readonly target: BudgetTarget;
  readonly trackingStartedOn: LocalDate;
  readonly todayDate: LocalDate;
}

export interface GetBudgetVersionAtInput {
  readonly targetKey: string;
  readonly monthKey: MonthKey;
}

function parseMonthInput(monthKey: number): MonthKey | null {
  return parseMonthKey(monthKey);
}

function latestEffectiveRow(
  db: AppDatabase,
  targetKey: string,
  monthKey: MonthKey,
): BudgetVersionRow | undefined {
  return db
    .select()
    .from(budgetVersions)
    .where(
      and(
        eq(budgetVersions.targetKey, targetKey),
        lte(budgetVersions.effectiveFromMonth, monthKey),
      ),
    )
    .orderBy(desc(budgetVersions.effectiveFromMonth))
    .limit(1)
    .get();
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function getBudgetForMonth(
  db: AppDatabase,
  input: GetBudgetForMonthInput,
): DbResult<MinorUnits | null> {
  const monthKey = parseMonthInput(input.monthKey);
  if (monthKey === null) {
    return err(validationError('input_invalid', { field: 'monthKey' }));
  }
  return runQuery('budgets.lookup', () => {
    const row = latestEffectiveRow(db, targetKeyOf(input.target), monthKey);
    if (row === undefined) return ok(null);
    return ok(mapBudgetVersionRow(row).amountMinor);
  });
}

export function getBudgetVersionAt(
  db: AppDatabase,
  input: GetBudgetVersionAtInput,
): DbResult<BudgetVersion | null> {
  const monthKey = parseMonthInput(input.monthKey);
  if (monthKey === null) {
    return err(validationError('input_invalid', { field: 'monthKey' }));
  }
  return runQuery('budgets.getVersionAt', () => {
    const row = db
      .select()
      .from(budgetVersions)
      .where(
        and(
          eq(budgetVersions.targetKey, input.targetKey),
          eq(budgetVersions.effectiveFromMonth, monthKey),
        ),
      )
      .get();
    return ok(row === undefined ? null : mapBudgetVersionRow(row));
  });
}

export function listBudgetVersionsForTarget(
  db: AppDatabase,
  targetKey: string,
): DbResult<BudgetVersion[]> {
  return runQuery('budgets.listForTarget', () => {
    const rows = db
      .select()
      .from(budgetVersions)
      .where(eq(budgetVersions.targetKey, targetKey))
      .orderBy(asc(budgetVersions.effectiveFromMonth), asc(budgetVersions.id))
      .all();
    return ok(rows.map(mapBudgetVersionRow));
  });
}

export function listBudgetVersionsForExport(db: AppDatabase): DbResult<BudgetVersion[]> {
  return runQuery('budgets.listForExport', () => {
    const rows = db.select().from(budgetVersions).all().map(mapBudgetVersionRow);
    return ok([...sortBudgetVersionsForExport(rows)]);
  });
}

export function setBudget(
  db: AppDatabase,
  input: SetBudgetRepositoryInput,
): DbResult<BudgetVersion> {
  const currentMonth = parseMonthInput(input.currentMonth);
  if (currentMonth === null) {
    return err(validationError('input_invalid', { field: 'currentMonth' }));
  }
  const amount = toMinorUnits(input.amountMinor);
  if (amount === null) {
    return err(validationError('amount_invalid', { field: 'amountMinor' }));
  }
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  if (!isValidBudgetVersionId(input.newVersionId)) {
    return err(validationError('input_invalid', { field: 'newVersionId' }));
  }
  return runWrite('budgets.set', () =>
    db.transaction((tx) => {
      const categoriesList = tx.select().from(categories).all().map(mapCategoryRow);
      const targetResult = validateBudgetEditTarget(input.target, categoriesList);
      if (!targetResult.ok) return targetResult;
      const target = targetResult.value;
      const targetKey = targetKeyOf(target);
      const scope = target.scope;
      const categoryId = target.scope === 'category' ? target.categoryId : null;

      tx.delete(budgetVersions)
        .where(
          and(
            eq(budgetVersions.targetKey, targetKey),
            gt(budgetVersions.effectiveFromMonth, currentMonth),
          ),
        )
        .run();

      const existing = tx
        .select()
        .from(budgetVersions)
        .where(
          and(
            eq(budgetVersions.targetKey, targetKey),
            eq(budgetVersions.effectiveFromMonth, currentMonth),
          ),
        )
        .get();

      if (existing !== undefined) {
        const row = tx
          .update(budgetVersions)
          .set({ amountMinor: amount, updatedAt: input.nowUtc })
          .where(eq(budgetVersions.id, existing.id))
          .returning()
          .all()[0];
        if (row === undefined) throw new RangeError('Budget update returned no row');
        return ok(mapBudgetVersionRow(row));
      }

      const row = tx
        .insert(budgetVersions)
        .values({
          id: input.newVersionId,
          targetKey,
          scope,
          categoryId,
          effectiveFromMonth: currentMonth,
          amountMinor: amount,
          createdAt: input.nowUtc,
          updatedAt: input.nowUtc,
        })
        .returning()
        .all()[0];
      if (row === undefined) throw new RangeError('Budget insert returned no row');
      return ok(mapBudgetVersionRow(row));
    }),
  );
}

export function removeBudget(
  db: AppDatabase,
  input: RemoveBudgetRepositoryInput,
): DbResult<RemoveBudgetOutcome> {
  const currentMonth = parseMonthInput(input.currentMonth);
  if (currentMonth === null) {
    return err(validationError('input_invalid', { field: 'currentMonth' }));
  }
  if (!isValidUtcTimestamp(input.nowUtc)) {
    return err(validationError('input_invalid', { field: 'nowUtc' }));
  }
  if (!isValidBudgetVersionId(input.newVersionId)) {
    return err(validationError('input_invalid', { field: 'newVersionId' }));
  }
  return runWrite('budgets.remove', () =>
    db.transaction((tx): DbResult<RemoveBudgetOutcome> => {
      const categoriesList = tx.select().from(categories).all().map(mapCategoryRow);
      const targetResult = validateBudgetEditTarget(input.target, categoriesList);
      if (!targetResult.ok) return targetResult;
      const target = targetResult.value;
      const targetKey = targetKeyOf(target);
      const scope = target.scope;
      const categoryId = target.scope === 'category' ? target.categoryId : null;

      const future = tx
        .select({ id: budgetVersions.id })
        .from(budgetVersions)
        .where(
          and(
            eq(budgetVersions.targetKey, targetKey),
            gt(budgetVersions.effectiveFromMonth, currentMonth),
          ),
        )
        .limit(1)
        .get();
      const hadFuture = future !== undefined;
      if (hadFuture) {
        tx.delete(budgetVersions)
          .where(
            and(
              eq(budgetVersions.targetKey, targetKey),
              gt(budgetVersions.effectiveFromMonth, currentMonth),
            ),
          )
          .run();
      }

      const existing = tx
        .select()
        .from(budgetVersions)
        .where(
          and(
            eq(budgetVersions.targetKey, targetKey),
            eq(budgetVersions.effectiveFromMonth, currentMonth),
          ),
        )
        .get();

      if (existing !== undefined) {
        if (existing.amountMinor === null && !hadFuture) {
          return ok({ changed: false, version: null });
        }
        const row = tx
          .update(budgetVersions)
          .set({ amountMinor: null, updatedAt: input.nowUtc })
          .where(eq(budgetVersions.id, existing.id))
          .returning()
          .all()[0];
        if (row === undefined) throw new RangeError('Budget remove update returned no row');
        return ok({ changed: true, version: mapBudgetVersionRow(row) });
      }

      const latest = latestEffectiveRow(tx, targetKey, currentMonth);
      const currentBudget = latest?.amountMinor ?? null;
      if (currentBudget !== null) {
        const row = tx
          .insert(budgetVersions)
          .values({
            id: input.newVersionId,
            targetKey,
            scope,
            categoryId,
            effectiveFromMonth: currentMonth,
            amountMinor: null,
            createdAt: input.nowUtc,
            updatedAt: input.nowUtc,
          })
          .returning()
          .all()[0];
        if (row === undefined) throw new RangeError('Budget remove insert returned no row');
        return ok({ changed: true, version: mapBudgetVersionRow(row) });
      }

      return ok({ changed: hadFuture, version: null });
    }),
  );
}

export function getCurrentBudgets(
  db: AppDatabase,
  input: { readonly currentMonth: MonthKey },
): DbResult<CurrentBudgetsView> {
  const currentMonth = parseMonthInput(input.currentMonth);
  if (currentMonth === null) {
    return err(validationError('input_invalid', { field: 'currentMonth' }));
  }
  return runQuery('budgets.current', () =>
    db.transaction((tx) => {
      const overallRow = latestEffectiveRow(tx, 'overall', currentMonth);
      const overall = overallRow === undefined ? null : mapBudgetVersionRow(overallRow).amountMinor;

      const activeCategories = tx
        .select()
        .from(categories)
        .where(and(eq(categories.kind, 'expense'), eq(categories.isArchived, false)))
        .orderBy(asc(categories.sortOrder), asc(categories.nameKey), asc(categories.id))
        .all()
        .map(mapCategoryRow);

      const categoryBudgets: CurrentBudgetCategoryRow[] = [];
      let sum = 0;
      for (const category of activeCategories) {
        const row = latestEffectiveRow(tx, category.id, currentMonth);
        if (row === undefined) continue;
        const version = mapBudgetVersionRow(row);
        if (version.amountMinor === null) continue;
        const amount = version.amountMinor;
        categoryBudgets.push({ category, amountMinor: amount });
        sum += amount;
      }
      const categorySum = requireTotalMinorUnits(sum);
      let categorySumOverBy: MinorUnits | null = null;
      if (overall !== null && sum > overall) {
        categorySumOverBy = requireMinorUnits(sum - overall);
      }
      return ok({
        monthKey: currentMonth,
        overall,
        categoryBudgets,
        categorySum,
        categorySumOverBy,
      });
    }),
  );
}

export function listBudgetHistoryScopes(db: AppDatabase): DbResult<readonly BudgetHistoryScope[]> {
  return runQuery('budgets.historyScopes', () => {
    const rows = db
      .select()
      .from(categories)
      .where(
        and(
          eq(categories.kind, 'expense'),
          sql`(
            EXISTS (SELECT 1 FROM budget_versions bv WHERE bv.category_id = ${categories.id})
            OR EXISTS (SELECT 1 FROM entries e WHERE e.category_id = ${categories.id} AND e.kind = 'expense')
          )`,
        ),
      )
      .all()
      .map(mapCategoryRow);

    const compareByNameId = (a: Category, b: Category): number =>
      compareStrings(a.nameKey, b.nameKey) || compareStrings(a.id, b.id);
    const active = rows
      .filter((category) => !category.isArchived)
      .sort(
        (a, b) =>
          a.sortOrder - b.sortOrder ||
          compareStrings(a.nameKey, b.nameKey) ||
          compareStrings(a.id, b.id),
      );
    const archived = rows.filter((category) => category.isArchived).sort(compareByNameId);

    const scopes: BudgetHistoryScope[] = [
      { target: OVERALL_TARGET, targetKey: 'overall', category: null },
    ];
    for (const category of [...active, ...archived]) {
      scopes.push({
        target: categoryTarget(category.id),
        targetKey: category.id,
        category,
      });
    }
    return ok(scopes);
  });
}

export function getBudgetHistoryRows(
  db: AppDatabase,
  input: BudgetHistoryInput,
): DbResult<BudgetHistoryRows> {
  if (!isValidLocalDate(input.trackingStartedOn)) {
    return err(validationError('date_invalid', { field: 'trackingStartedOn' }));
  }
  if (!isValidLocalDate(input.todayDate)) {
    return err(validationError('date_invalid', { field: 'todayDate' }));
  }
  return runQuery('budgets.historyRows', () =>
    db.transaction((tx) => {
      let categoriesList: Category[] = [];
      if (input.target.scope === 'category') {
        const categoryRow = tx
          .select()
          .from(categories)
          .where(eq(categories.id, input.target.categoryId))
          .get();
        if (categoryRow !== undefined) {
          categoriesList = [mapCategoryRow(categoryRow)];
        }
      }
      const historyStartResult = scopeHistoryStartOn(
        input.target,
        input.trackingStartedOn,
        categoriesList,
      );
      if (!historyStartResult.ok) return historyStartResult;
      const historyStartOn = historyStartResult.value;
      const completeMonths = completeTrackedMonths(input.todayDate, historyStartOn, HISTORY_MONTHS);

      const targetKey = targetKeyOf(input.target);
      const versions = tx
        .select()
        .from(budgetVersions)
        .where(eq(budgetVersions.targetKey, targetKey))
        .all()
        .map(mapBudgetVersionRow);

      let entryRows: (typeof entries.$inferSelect)[] = [];
      if (completeMonths.length > 0) {
        const newest = completeMonths[0];
        const oldest = completeMonths[completeMonths.length - 1];
        if (newest === undefined || oldest === undefined) {
          throw new RangeError('Could not determine budget history month range');
        }
        const fromDate = monthStartDate(oldest);
        const toDate = monthEndDate(newest);
        const conditions: SQL[] = [
          eq(entries.kind, 'expense'),
          sql`${entries.occurredOn} >= ${fromDate}`,
          sql`${entries.occurredOn} <= ${toDate}`,
        ];
        if (input.target.scope === 'category') {
          conditions.push(eq(entries.categoryId, input.target.categoryId));
        }
        entryRows = tx
          .select()
          .from(entries)
          .where(and(...conditions))
          .orderBy(asc(entries.occurredOn), asc(entries.createdAt), asc(entries.id))
          .all();
      }
      const entryList = entryRows.map(mapEntryRow);
      const result = buildBudgetHistoryRows({
        target: input.target,
        entries: entryList,
        categories: categoriesList,
        versions,
        trackingStartedOn: input.trackingStartedOn,
        todayDate: input.todayDate,
      });
      if (!result.ok) return result;
      return ok(result.value);
    }),
  );
}
