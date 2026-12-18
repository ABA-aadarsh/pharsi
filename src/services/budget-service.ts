/**
 * Budget service (domain spec §8.4, §9; FR-050 to FR-060).
 *
 * Read views for This month, the budget editor (advice, past months, current
 * amount), and History; write operations for setting and removing budgets.
 * Advice comes from the pure domain algorithm using complete tracked months.
 */
import {
  getCurrentBudgets,
  getBudgetHistoryRows,
  listBudgetHistoryScopes,
  listBudgetVersionsForTarget,
  removeBudget as removeBudgetRepo,
  setBudget as setBudgetRepo,
  type BudgetHistoryInput,
  type RemoveBudgetOutcome,
} from '@/db/repositories/budgets-repo';
import { listEntriesForMonth, listEntriesInRange } from '@/db/repositories/entries-repo';
import { getCategoryById, listCategories } from '@/db/repositories/categories-repo';
import {
  completeTrackedMonths,
  monthEndDate,
  monthLabelLong,
  monthStartDate,
  type LocalDate,
  type MonthKey,
} from '@/domain/dates';
import {
  HISTORY_MONTHS,
  SUITABILITY_WINDOW,
  budgetForMonth,
  classifyAgainstMedian,
  computeAdvice,
  scopeHistoryStartOn,
  targetKeyOf,
  type BudgetAdvice,
  type BudgetHistoryScope,
  type BudgetMonthRow,
  type BudgetTarget,
  type BudgetVersion,
} from '@/domain/budgets';
import type { Entry } from '@/domain/entries';
import type { SafeSource, SafeTrigger } from '@/domain/errors';
import type { MinorUnits } from '@/domain/money';
import { err, ok } from '@/domain/result';
import type { Category } from '@/domain/categories';
import type { ServiceResult } from '@/services/results';
import {
  contextOptions,
  createServiceRunner,
  mapDbResult,
  queryOperationOptions,
  writeOperationOptions,
} from '@/services/results';
import {
  loadSettingsRow,
  requireTotalMinor,
  takeClockSnapshot,
  type BaseServiceDeps,
} from '@/services/service-helpers';

export interface BudgetProgressFields {
  readonly spent: MinorUnits;
  readonly budget: MinorUnits;
  readonly remainingMinor: MinorUnits | null;
  readonly overMinor: MinorUnits | null;
}

export interface OverallBudgetRow extends BudgetProgressFields {
  readonly category: null;
}

export interface CategoryBudgetRow extends BudgetProgressFields {
  readonly category: Category;
}

export interface ThisMonthBudgetsView {
  readonly localDate: LocalDate;
  readonly monthKey: MonthKey;
  /** Overall expense total for the current month, even when no overall budget exists. */
  readonly overallSpent: MinorUnits;
  readonly overall: OverallBudgetRow | null;
  readonly categoryRows: readonly CategoryBudgetRow[];
  readonly categorySum: MinorUnits;
  readonly categorySumOverBy: MinorUnits | null;
  readonly activeExpenseCategories: readonly Category[];
  readonly availableCategoryOptions: readonly Category[];
  readonly hasAnyBudget: boolean;
}

export interface BudgetEditorView {
  readonly target: BudgetTarget;
  readonly targetKey: string;
  readonly category: Category | null;
  readonly currentMonth: MonthKey;
  readonly currentAmountMinor: MinorUnits | null;
  readonly categorySumMinor: MinorUnits | null;
  readonly advice: BudgetAdvice;
}

export interface BudgetHistoryMonthRow extends BudgetMonthRow {
  readonly labelLong: string;
}

export interface BudgetHistoryView {
  readonly target: BudgetTarget;
  readonly targetKey: string;
  readonly currentMonth: MonthKey;
  readonly scopes: readonly BudgetHistoryScope[];
  readonly months: readonly BudgetHistoryMonthRow[];
  readonly hasMoreThanSixMonths: boolean;
  readonly totalCompleteMonthCount: number;
}

export interface ReadBudgetOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface BudgetEditorInput extends ReadBudgetOptions {
  readonly target: BudgetTarget;
}

export interface BudgetHistoryQueryInput extends ReadBudgetOptions {
  readonly target: BudgetTarget;
}

export interface SetBudgetServiceInput {
  readonly target: BudgetTarget;
  readonly amountMinor: number;
  readonly source?: SafeSource;
}

export interface RemoveBudgetServiceInput {
  readonly target: BudgetTarget;
  readonly source?: SafeSource;
}

export interface BudgetService {
  getThisMonthView(options?: ReadBudgetOptions): Promise<ServiceResult<ThisMonthBudgetsView>>;
  getBudgetEditorView(input: BudgetEditorInput): Promise<ServiceResult<BudgetEditorView>>;
  getBudgetHistoryView(input: BudgetHistoryQueryInput): Promise<ServiceResult<BudgetHistoryView>>;
  setBudget(input: SetBudgetServiceInput): Promise<ServiceResult<BudgetVersion>>;
  removeBudget(input: RemoveBudgetServiceInput): Promise<ServiceResult<RemoveBudgetOutcome>>;
}

function progressFields(spent: MinorUnits, budget: MinorUnits): BudgetProgressFields {
  if (spent > budget) {
    return {
      spent,
      budget,
      remainingMinor: null,
      overMinor: requireTotalMinor(spent - budget),
    };
  }
  return {
    spent,
    budget,
    remainingMinor: requireTotalMinor(budget - spent),
    overMinor: null,
  };
}

/**
 * Re-evaluate advisory label fields for a live proposed amount without a new
 * database query. Insufficient and no-spending states stay unchanged; a null
 * proposed amount returns the awaiting-amount state.
 */
export function evaluateBudgetAdvice(
  advice: BudgetAdvice,
  proposedAmountMinor: MinorUnits | null,
): BudgetAdvice {
  if (advice.status === 'insufficient' || advice.status === 'no_spending') return advice;
  if (advice.median === null) return advice;
  if (proposedAmountMinor === null) {
    return {
      ...advice,
      status: 'awaiting_amount',
      label: null,
      tightPercent: null,
      cushionRupees: null,
      cushionMinor: null,
    };
  }
  const classification = classifyAgainstMedian(advice.median, proposedAmountMinor);
  if (classification.label === null) {
    return {
      ...advice,
      status: 'awaiting_amount',
      label: null,
      tightPercent: null,
      cushionRupees: null,
      cushionMinor: null,
    };
  }
  return {
    ...advice,
    status: classification.label,
    label: classification.label,
    tightPercent: classification.tightPercent,
    cushionRupees: classification.cushionRupees,
    cushionMinor: classification.cushionMinor,
  };
}

/**
 * Live overall-editor warning excess for a proposed amount: null when there is
 * no category sum, no positive proposal, or the sum does not exceed it.
 */
export function evaluateCategorySumWarning(
  categorySumMinor: MinorUnits | null,
  proposedAmountMinor: MinorUnits | null,
): MinorUnits | null {
  if (categorySumMinor === null || proposedAmountMinor === null) return null;
  if (categorySumMinor <= proposedAmountMinor) return null;
  return requireTotalMinor(categorySumMinor - proposedAmountMinor);
}

export function createBudgetService(deps: BaseServiceDeps): BudgetService {
  const runner = createServiceRunner(deps);

  return {
    getThisMonthView(options?: ReadBudgetOptions): Promise<ServiceResult<ThisMonthBudgetsView>> {
      return runner.run(queryOperationOptions(contextOptions(options)), async () => {
        const snapshot = takeClockSnapshot(deps.clock);
        const currentBudgetsResult = await getCurrentBudgets(deps.db, {
          currentMonth: snapshot.monthKey,
        });
        if (!currentBudgetsResult.ok) return mapDbResult(currentBudgetsResult);
        const currentBudgets = currentBudgetsResult.value;

        const entriesResult = await listEntriesForMonth(deps.db, {
          monthKey: snapshot.monthKey,
          kind: 'expense',
        });
        if (!entriesResult.ok) return mapDbResult(entriesResult);
        let overallSpentRaw = 0;
        const spentByCategory = new Map<string, number>();
        for (const entry of entriesResult.value) {
          overallSpentRaw += entry.amountMinor;
          spentByCategory.set(
            entry.categoryId,
            (spentByCategory.get(entry.categoryId) ?? 0) + entry.amountMinor,
          );
        }
        const overallSpent = requireTotalMinor(overallSpentRaw);

        const activeCategoriesResult = await listCategories(deps.db, {
          kind: 'expense',
          includeArchived: false,
        });
        if (!activeCategoriesResult.ok) return mapDbResult(activeCategoriesResult);
        const activeExpenseCategories = activeCategoriesResult.value;

        const categoryRows: CategoryBudgetRow[] = [];
        const budgetedIds = new Set<string>();
        for (const row of currentBudgets.categoryBudgets) {
          budgetedIds.add(row.category.id);
          const spent = requireTotalMinor(spentByCategory.get(row.category.id) ?? 0);
          categoryRows.push({
            category: row.category,
            ...progressFields(spent, row.amountMinor),
          });
        }
        const overall: OverallBudgetRow | null =
          currentBudgets.overall === null
            ? null
            : {
                category: null,
                ...progressFields(overallSpent, currentBudgets.overall),
              };

        return ok({
          localDate: snapshot.localDate,
          monthKey: snapshot.monthKey,
          overallSpent,
          overall,
          categoryRows,
          categorySum: currentBudgets.categorySum,
          categorySumOverBy: currentBudgets.categorySumOverBy,
          activeExpenseCategories,
          availableCategoryOptions: activeExpenseCategories.filter(
            (category) => !budgetedIds.has(category.id),
          ),
          hasAnyBudget: overall !== null || categoryRows.length > 0,
        });
      });
    },

    getBudgetEditorView(input: BudgetEditorInput): Promise<ServiceResult<BudgetEditorView>> {
      return runner.run(queryOperationOptions(contextOptions(input)), async () => {
        const snapshot = takeClockSnapshot(deps.clock);
        const settingsResult = await loadSettingsRow(deps.db);
        if (!settingsResult.ok) return settingsResult;
        const trackingStartedOn = settingsResult.value.trackingStartedOn ?? snapshot.localDate;

        let scopeCategories: Category[] = [];
        let scopeCategory: Category | null = null;
        if (input.target.scope === 'category') {
          const categoryResult = await getCategoryById(deps.db, input.target.categoryId);
          if (!categoryResult.ok) return mapDbResult(categoryResult);
          if (categoryResult.value !== null) {
            scopeCategory = categoryResult.value;
            scopeCategories = [categoryResult.value];
          }
        }

        const historyStartResult = scopeHistoryStartOn(
          input.target,
          trackingStartedOn,
          scopeCategories,
        );
        if (!historyStartResult.ok) return historyStartResult;
        const completeMonths = completeTrackedMonths(
          snapshot.localDate,
          historyStartResult.value,
          SUITABILITY_WINDOW,
        );

        let entries: Entry[] = [];
        if (completeMonths.length > 0) {
          // completeMonths.length > 0 guarantees both indices exist.
          const newestMonth = completeMonths[0] as MonthKey;
          const oldestMonth = completeMonths[completeMonths.length - 1] as MonthKey;
          const entriesResult = await listEntriesInRange(deps.db, {
            fromDate: monthStartDate(oldestMonth),
            toDate: monthEndDate(newestMonth),
            kind: 'expense',
            ...(input.target.scope === 'category' ? { categoryId: input.target.categoryId } : {}),
          });
          if (!entriesResult.ok) return mapDbResult(entriesResult);
          entries = entriesResult.value;
        }

        const targetKey = targetKeyOf(input.target);
        const versionsResult = await listBudgetVersionsForTarget(deps.db, targetKey);
        if (!versionsResult.ok) return mapDbResult(versionsResult);
        const versions = versionsResult.value;

        const adviceResult = computeAdvice({
          target: input.target,
          entries,
          categories: scopeCategories,
          versions,
          trackingStartedOn,
          todayDate: snapshot.localDate,
          proposedAmountMinor: null,
        });
        if (!adviceResult.ok) return err(adviceResult.error);

        let categorySumMinor: MinorUnits | null = null;
        if (input.target.scope === 'overall') {
          const currentBudgetsResult = await getCurrentBudgets(deps.db, {
            currentMonth: snapshot.monthKey,
          });
          if (!currentBudgetsResult.ok) return mapDbResult(currentBudgetsResult);
          categorySumMinor = currentBudgetsResult.value.categorySum;
        }

        return ok({
          target: input.target,
          targetKey,
          category: scopeCategory,
          currentMonth: snapshot.monthKey,
          currentAmountMinor: budgetForMonth(versions, input.target, snapshot.monthKey),
          categorySumMinor,
          advice: adviceResult.value,
        });
      });
    },

    getBudgetHistoryView(
      input: BudgetHistoryQueryInput,
    ): Promise<ServiceResult<BudgetHistoryView>> {
      return runner.run(queryOperationOptions(contextOptions(input)), async () => {
        const snapshot = takeClockSnapshot(deps.clock);
        const settingsResult = await loadSettingsRow(deps.db);
        if (!settingsResult.ok) return settingsResult;
        const trackingStartedOn = settingsResult.value.trackingStartedOn ?? snapshot.localDate;

        const historyInput: BudgetHistoryInput = {
          target: input.target,
          trackingStartedOn,
          todayDate: snapshot.localDate,
        };
        const rowsResult = await getBudgetHistoryRows(deps.db, historyInput);
        if (!rowsResult.ok) return mapDbResult(rowsResult);
        const scopesResult = await listBudgetHistoryScopes(deps.db);
        if (!scopesResult.ok) return mapDbResult(scopesResult);

        const totalCompleteMonthCount = completeTrackedMonths(
          snapshot.localDate,
          rowsResult.value.historyStartOn,
        ).length;
        const months: BudgetHistoryMonthRow[] = rowsResult.value.months.map((row) => ({
          ...row,
          labelLong: monthLabelLong(row.monthKey),
        }));

        return ok({
          target: input.target,
          targetKey: targetKeyOf(input.target),
          currentMonth: snapshot.monthKey,
          scopes: scopesResult.value,
          months,
          hasMoreThanSixMonths: totalCompleteMonthCount > HISTORY_MONTHS,
          totalCompleteMonthCount,
        });
      });
    },

    setBudget(input: SetBudgetServiceInput): Promise<ServiceResult<BudgetVersion>> {
      const snapshot = takeClockSnapshot(deps.clock);
      return runner.run(
        writeOperationOptions('budget.set', {
          source: input.source ?? 'budgets',
          trigger: 'mutation',
        }),
        async () =>
          mapDbResult(
            await setBudgetRepo(deps.db, {
              target: input.target,
              amountMinor: input.amountMinor,
              currentMonth: snapshot.monthKey,
              nowUtc: snapshot.nowUtc,
              newVersionId: deps.ids.newId(),
            }),
          ),
      );
    },

    removeBudget(input: RemoveBudgetServiceInput): Promise<ServiceResult<RemoveBudgetOutcome>> {
      const snapshot = takeClockSnapshot(deps.clock);
      return runner.run(
        writeOperationOptions('budget.remove', {
          source: input.source ?? 'budgets',
          trigger: 'mutation',
        }),
        async () =>
          mapDbResult(
            await removeBudgetRepo(deps.db, {
              target: input.target,
              currentMonth: snapshot.monthKey,
              nowUtc: snapshot.nowUtc,
              newVersionId: deps.ids.newId(),
            }),
          ),
      );
    },
  };
}
