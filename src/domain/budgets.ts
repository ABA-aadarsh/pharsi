/**
 * Budget versions, scope targets, history rows, and the suitability advice
 * algorithm (domain spec §8.4, §9, §12). All money arithmetic is integer paisa
 * and rounding follows the exact integer formulas in the specification.
 */
import {
  completeTrackedMonths,
  compareLocalDates,
  monthKeyFromDate,
  monthLabelShort,
  type LocalDate,
  type MonthKey,
} from '@/domain/dates';
import { err, ok, type Result } from '@/domain/result';
import { ZERO_MINOR, divRoundHalfUp, toMinorUnits, type MinorUnits } from '@/domain/money';
import { validationError, type ValidationError } from '@/domain/errors';
import type { Category } from '@/domain/categories';
import type { Entry } from '@/domain/entries';

export const SUITABILITY_WINDOW = 3;
export const SUITABILITY_MIN_MONTHS = 2;
export const HISTORY_MONTHS = 6;

export type BudgetScope = 'overall' | 'category';

export type BudgetTarget =
  { readonly scope: 'overall' } | { readonly scope: 'category'; readonly categoryId: string };

export const OVERALL_TARGET: BudgetTarget = { scope: 'overall' };

export function categoryTarget(categoryId: string): BudgetTarget {
  return { scope: 'category', categoryId };
}

export function targetKeyOf(target: BudgetTarget): string {
  return target.scope === 'overall' ? 'overall' : target.categoryId;
}

export interface BudgetVersion {
  readonly id: string;
  readonly targetKey: string;
  readonly scope: BudgetScope;
  readonly categoryId: string | null;
  readonly effectiveFromMonth: MonthKey;
  readonly amountMinor: MinorUnits | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type BudgetEntry = Pick<Entry, 'kind' | 'amountMinor' | 'categoryId' | 'occurredOn'>;

function versionMatchesTarget(version: BudgetVersion, target: BudgetTarget): boolean {
  if (target.scope === 'overall') return version.scope === 'overall';
  return version.scope === 'category' && version.categoryId === target.categoryId;
}

/** Latest version at or before `month`; a null amount means no budget. */
export function budgetForMonth(
  versions: readonly BudgetVersion[],
  target: BudgetTarget,
  month: MonthKey,
): MinorUnits | null {
  let best: BudgetVersion | null = null;
  for (const version of versions) {
    if (!versionMatchesTarget(version, target)) continue;
    if (version.effectiveFromMonth > month) continue;
    if (best === null || version.effectiveFromMonth > best.effectiveFromMonth) {
      best = version;
    }
  }
  return best === null ? null : best.amountMinor;
}

/** Find a category by ID. */
function findCategory(categories: readonly Category[], categoryId: string): Category | undefined {
  return categories.find((category) => category.id === categoryId);
}

/**
 * Validate a budget target for a new budget edit: overall is valid; category
 * must exist, be expense, and be active. Archived category budgets cannot be
 * created, changed, or removed.
 */
export function validateBudgetEditTarget(
  target: BudgetTarget,
  categories: readonly Category[],
): Result<BudgetTarget, ValidationError> {
  if (target.scope === 'overall') return ok(OVERALL_TARGET);
  const category = findCategory(categories, target.categoryId);
  if (category === undefined) {
    return err(validationError('category_not_found', { field: 'categoryId' }));
  }
  if (category.kind !== 'expense') {
    return err(validationError('kind_mismatch', { field: 'categoryId' }));
  }
  if (category.isArchived) {
    return err(validationError('category_archived', { field: 'categoryId' }));
  }
  return ok(categoryTarget(category.id));
}

/**
 * Resolve a target for read-only history/advice. Archived expense categories
 * still resolve so their history remains viewable.
 */
function resolveScopeCategory(
  target: BudgetTarget,
  categories: readonly Category[],
): Result<Category | null, ValidationError> {
  if (target.scope === 'overall') return ok(null);
  const category = findCategory(categories, target.categoryId);
  if (category === undefined) {
    return err(validationError('category_not_found', { field: 'categoryId' }));
  }
  if (category.kind !== 'expense') {
    return err(validationError('kind_mismatch', { field: 'categoryId' }));
  }
  return ok(category);
}

export interface SetBudgetInput {
  readonly versions: readonly BudgetVersion[];
  readonly target: BudgetTarget;
  readonly amountMinor: number;
  readonly currentMonth: MonthKey;
  readonly nowUtc: string;
  readonly newVersionId: string;
  readonly categories: readonly Category[];
}

export interface SetBudgetResult {
  readonly versions: readonly BudgetVersion[];
  readonly version: BudgetVersion;
}

/**
 * Set a budget from `currentMonth` onward: deletes future versions for the
 * target and upserts the current month. Months before currentMonth never change.
 */
export function setBudget(input: SetBudgetInput): Result<SetBudgetResult, ValidationError> {
  const targetResult = validateBudgetEditTarget(input.target, input.categories);
  if (!targetResult.ok) return targetResult;
  const target = targetResult.value;
  const amount = toMinorUnits(input.amountMinor);
  if (amount === null) {
    return err(validationError('amount_invalid', { field: 'amountMinor' }));
  }

  const kept: BudgetVersion[] = [];
  for (const version of input.versions) {
    if (versionMatchesTarget(version, target) && version.effectiveFromMonth > input.currentMonth) {
      continue;
    }
    kept.push(version);
  }

  const existingIndex = kept.findIndex(
    (version) =>
      versionMatchesTarget(version, target) && version.effectiveFromMonth === input.currentMonth,
  );

  let saved: BudgetVersion;
  if (existingIndex >= 0) {
    const existing = kept[existingIndex] as BudgetVersion;
    saved = { ...existing, amountMinor: amount, updatedAt: input.nowUtc };
    kept[existingIndex] = saved;
  } else {
    saved = {
      id: input.newVersionId,
      targetKey: targetKeyOf(target),
      scope: target.scope,
      categoryId: target.scope === 'category' ? target.categoryId : null,
      effectiveFromMonth: input.currentMonth,
      amountMinor: amount,
      createdAt: input.nowUtc,
      updatedAt: input.nowUtc,
    };
    kept.push(saved);
  }

  return ok({ versions: kept, version: saved });
}

export interface RemoveBudgetInput {
  readonly versions: readonly BudgetVersion[];
  readonly target: BudgetTarget;
  readonly currentMonth: MonthKey;
  readonly nowUtc: string;
  readonly newVersionId: string;
  readonly categories: readonly Category[];
}

export interface RemoveBudgetResult {
  readonly versions: readonly BudgetVersion[];
  readonly changed: boolean;
}

/**
 * Remove a budget from `currentMonth` onward: delete future versions, then
 * null the current month's version (or insert a null version when an earlier
 * version is effective). Past months keep their effective values.
 */
export function removeBudget(
  input: RemoveBudgetInput,
): Result<RemoveBudgetResult, ValidationError> {
  const targetResult = validateBudgetEditTarget(input.target, input.categories);
  if (!targetResult.ok) return targetResult;
  const target = targetResult.value;

  const currentBudget = budgetForMonth(input.versions, target, input.currentMonth);
  let deletedFuture = false;
  const kept: BudgetVersion[] = [];
  for (const version of input.versions) {
    if (versionMatchesTarget(version, target) && version.effectiveFromMonth > input.currentMonth) {
      deletedFuture = true;
      continue;
    }
    kept.push(version);
  }

  const existingIndex = kept.findIndex(
    (version) =>
      versionMatchesTarget(version, target) && version.effectiveFromMonth === input.currentMonth,
  );

  if (existingIndex >= 0) {
    const existing = kept[existingIndex] as BudgetVersion;
    if (existing.amountMinor === null && !deletedFuture) {
      return ok({ versions: input.versions, changed: false });
    }
    kept[existingIndex] = { ...existing, amountMinor: null, updatedAt: input.nowUtc };
    return ok({ versions: kept, changed: true });
  }

  if (currentBudget !== null) {
    kept.push({
      id: input.newVersionId,
      targetKey: targetKeyOf(target),
      scope: target.scope,
      categoryId: target.scope === 'category' ? target.categoryId : null,
      effectiveFromMonth: input.currentMonth,
      amountMinor: null,
      createdAt: input.nowUtc,
      updatedAt: input.nowUtc,
    });
    return ok({ versions: kept, changed: true });
  }

  return ok({ versions: kept, changed: deletedFuture });
}

export interface EndCategoryBudgetInput {
  readonly versions: readonly BudgetVersion[];
  readonly categoryId: string;
  readonly currentMonth: MonthKey;
  readonly nowUtc: string;
  readonly newVersionId: string;
}

export interface EndCategoryBudgetResult {
  readonly versions: readonly BudgetVersion[];
  readonly changed: boolean;
}

/**
 * Archive-time budget ending: removes current/future effective budget for the
 * category while leaving every earlier month untouched.
 */
export function endCategoryBudgetOnArchive(input: EndCategoryBudgetInput): EndCategoryBudgetResult {
  const target = categoryTarget(input.categoryId);
  const currentBudget = budgetForMonth(input.versions, target, input.currentMonth);
  let hasFuture = false;
  const kept: BudgetVersion[] = [];
  for (const version of input.versions) {
    if (versionMatchesTarget(version, target) && version.effectiveFromMonth > input.currentMonth) {
      hasFuture = true;
      continue;
    }
    kept.push(version);
  }
  if (currentBudget === null && !hasFuture) {
    return { versions: input.versions, changed: false };
  }

  const existingIndex = kept.findIndex(
    (version) =>
      versionMatchesTarget(version, target) && version.effectiveFromMonth === input.currentMonth,
  );
  if (existingIndex >= 0) {
    const existing = kept[existingIndex] as BudgetVersion;
    kept[existingIndex] = { ...existing, amountMinor: null, updatedAt: input.nowUtc };
  } else {
    kept.push({
      id: input.newVersionId,
      targetKey: input.categoryId,
      scope: 'category',
      categoryId: input.categoryId,
      effectiveFromMonth: input.currentMonth,
      amountMinor: null,
      createdAt: input.nowUtc,
      updatedAt: input.nowUtc,
    });
  }
  return { versions: kept, changed: true };
}

/** Sum of non-null current-month category budgets across all category targets. */
export function currentCategorySum(
  versions: readonly BudgetVersion[],
  currentMonth: MonthKey,
): MinorUnits {
  const categoryIds = new Set<string>();
  for (const version of versions) {
    if (version.scope === 'category' && version.categoryId !== null) {
      categoryIds.add(version.categoryId);
    }
  }
  let sum = 0;
  for (const categoryId of categoryIds) {
    const amount = budgetForMonth(versions, categoryTarget(categoryId), currentMonth);
    if (amount !== null) sum += amount;
  }
  return sum as MinorUnits;
}

/** Positive excess of category budgets over the overall budget, or null. */
export function categorySumOverBy(
  versions: readonly BudgetVersion[],
  currentMonth: MonthKey,
): MinorUnits | null {
  const overall = budgetForMonth(versions, OVERALL_TARGET, currentMonth);
  if (overall === null) return null;
  const sum = currentCategorySum(versions, currentMonth);
  if (sum > overall) return (sum - overall) as MinorUnits;
  return null;
}

/** Scope history start: tracking start for Overall; later of tracking and category creation. */
export function scopeHistoryStartOn(
  target: BudgetTarget,
  trackingStartedOn: LocalDate,
  categories: readonly Category[],
): Result<LocalDate, ValidationError> {
  const categoryResult = resolveScopeCategory(target, categories);
  if (!categoryResult.ok) return categoryResult;
  const category = categoryResult.value;
  if (category === null) return ok(trackingStartedOn);
  return ok(
    compareLocalDates(category.createdOn, trackingStartedOn) > 0
      ? category.createdOn
      : trackingStartedOn,
  );
}

/** Sum of expense entries in a month for a scope. */
function actualForMonth(
  entries: readonly BudgetEntry[],
  target: BudgetTarget,
  month: MonthKey,
): MinorUnits {
  let sum = 0;
  for (const entry of entries) {
    if (entry.kind !== 'expense') continue;
    if (monthKeyFromDate(entry.occurredOn) !== month) continue;
    if (target.scope === 'category' && entry.categoryId !== target.categoryId) continue;
    sum += entry.amountMinor;
  }
  return sum as MinorUnits;
}

export type BudgetMonthStatus = 'no_budget' | 'over' | 'under' | 'on_budget';

export interface BudgetMonthRow {
  readonly monthKey: MonthKey;
  readonly labelShort: string;
  readonly actual: MinorUnits;
  readonly budget: MinorUnits | null;
  readonly status: BudgetMonthStatus;
  readonly differenceMinor: MinorUnits | null;
}

export function buildMonthRow(
  monthKey: MonthKey,
  actual: MinorUnits,
  budget: MinorUnits | null,
): BudgetMonthRow {
  const base = {
    monthKey,
    labelShort: monthLabelShort(monthKey),
    actual,
    budget,
  };
  if (budget === null) {
    return { ...base, status: 'no_budget', differenceMinor: null };
  }
  if (actual > budget) {
    return { ...base, status: 'over', differenceMinor: (actual - budget) as MinorUnits };
  }
  if (actual < budget) {
    return { ...base, status: 'under', differenceMinor: (budget - actual) as MinorUnits };
  }
  return { ...base, status: 'on_budget', differenceMinor: ZERO_MINOR };
}

export interface AdviceMedian {
  readonly numerator: number;
  readonly denominator: number;
}

export type AdviceLabel = 'tight' | 'usual' | 'roomy';

export interface AdviceClassification {
  readonly label: AdviceLabel | null;
  readonly tightPercent: number | null;
  readonly cushionRupees: number | null;
  readonly cushionMinor: MinorUnits | null;
}

export type BudgetAdviceStatus = 'insufficient' | 'no_spending' | 'awaiting_amount' | AdviceLabel;

export interface BudgetAdvice {
  readonly status: BudgetAdviceStatus;
  readonly early: boolean;
  readonly completeMonthCount: number;
  readonly months: readonly BudgetMonthRow[];
  readonly median: AdviceMedian | null;
  readonly medianRoundedRupees: number | null;
  readonly suggestedAmountMinor: MinorUnits | null;
  readonly label: AdviceLabel | null;
  readonly tightPercent: number | null;
  readonly cushionRupees: number | null;
  readonly cushionMinor: MinorUnits | null;
}

export function roundMedianToRupees(median: AdviceMedian): number {
  return divRoundHalfUp(median.numerator, 100 * median.denominator);
}

export function suggestAmountForMedian(median: AdviceMedian): MinorUnits | null {
  if (median.numerator === 0) return null;
  const step = median.numerator >= 100_000 * median.denominator ? 10_000 : 1_000;
  const units = divRoundHalfUp(median.numerator, step * median.denominator);
  const suggested = Math.max(1_000, units * step);
  return toMinorUnits(suggested);
}

export function classifyAgainstMedian(
  median: AdviceMedian,
  proposed: MinorUnits,
): AdviceClassification {
  const { numerator, denominator } = median;
  if (numerator === 0) {
    return { label: null, tightPercent: null, cushionRupees: null, cushionMinor: null };
  }
  const scaled = 10 * proposed * denominator;
  if (scaled < 9 * numerator) {
    const p = 100 * (numerator - proposed * denominator);
    const percent = divRoundHalfUp(p, numerator);
    return { label: 'tight', tightPercent: percent, cushionRupees: null, cushionMinor: null };
  }
  if (scaled > 11 * numerator) {
    const dNum = proposed * denominator - numerator;
    const rupees = Math.max(1, divRoundHalfUp(dNum, 100 * denominator));
    const cushionMinor = (rupees * 100) as MinorUnits;
    return { label: 'roomy', tightPercent: null, cushionRupees: rupees, cushionMinor };
  }
  return { label: 'usual', tightPercent: null, cushionRupees: null, cushionMinor: null };
}

export interface ComputeAdviceInput {
  readonly target: BudgetTarget;
  readonly entries: readonly BudgetEntry[];
  readonly categories: readonly Category[];
  readonly versions: readonly BudgetVersion[];
  readonly trackingStartedOn: LocalDate;
  readonly todayDate: LocalDate;
  readonly proposedAmountMinor: MinorUnits | null;
}

/**
 * Compute suitability advice from complete tracked months only (domain spec
 * §9.1–§9.3). Uses the latest two complete months as an early estimate when
 * exactly two exist, and the latest three when three or more exist.
 */
export function computeAdvice(input: ComputeAdviceInput): Result<BudgetAdvice, ValidationError> {
  const categoryResult = resolveScopeCategory(input.target, input.categories);
  if (!categoryResult.ok) return categoryResult;
  const scopeCategory = categoryResult.value;
  const target = input.target;

  let historyStartOn = input.trackingStartedOn;
  if (scopeCategory !== null && compareLocalDates(scopeCategory.createdOn, historyStartOn) > 0) {
    historyStartOn = scopeCategory.createdOn;
  }

  const completeMonths = completeTrackedMonths(input.todayDate, historyStartOn);
  const adviceMonths = completeMonths.slice(0, SUITABILITY_WINDOW);
  const months = adviceMonths.map((month) =>
    buildMonthRow(
      month,
      actualForMonth(input.entries, target, month),
      budgetForMonth(input.versions, target, month),
    ),
  );

  const base = {
    completeMonthCount: completeMonths.length,
    months,
  };

  if (months.length < SUITABILITY_MIN_MONTHS) {
    return ok({
      ...base,
      status: 'insufficient',
      early: false,
      median: null,
      medianRoundedRupees: null,
      suggestedAmountMinor: null,
      label: null,
      tightPercent: null,
      cushionRupees: null,
      cushionMinor: null,
    });
  }

  const actuals = months.map((row) => row.actual as number).sort((a, b) => a - b);
  const early = months.length === 2;
  let numerator: number;
  let denominator: number;
  if (actuals.length === 2) {
    numerator = actuals.reduce((sum, value) => sum + value, 0);
    denominator = 2;
  } else {
    numerator = actuals.reduce(
      (medianValue, value, index) => (index === 1 ? value : medianValue),
      0,
    );
    denominator = 1;
  }
  const median: AdviceMedian = { numerator, denominator };

  if (numerator === 0) {
    return ok({
      ...base,
      status: 'no_spending',
      early,
      median,
      medianRoundedRupees: 0,
      suggestedAmountMinor: null,
      label: null,
      tightPercent: null,
      cushionRupees: null,
      cushionMinor: null,
    });
  }

  const medianRoundedRupees = roundMedianToRupees(median);
  const suggestedAmountMinor = suggestAmountForMedian(median);

  if (input.proposedAmountMinor === null) {
    return ok({
      ...base,
      status: 'awaiting_amount',
      early,
      median,
      medianRoundedRupees,
      suggestedAmountMinor,
      label: null,
      tightPercent: null,
      cushionRupees: null,
      cushionMinor: null,
    });
  }

  const classification = classifyAgainstMedian(median, input.proposedAmountMinor);
  const label = classification.label as AdviceLabel;
  return ok({
    ...base,
    status: label,
    early,
    median,
    medianRoundedRupees,
    suggestedAmountMinor,
    label,
    tightPercent: classification.tightPercent,
    cushionRupees: classification.cushionRupees,
    cushionMinor: classification.cushionMinor,
  });
}

export interface BuildHistoryRowsInput {
  readonly target: BudgetTarget;
  readonly entries: readonly BudgetEntry[];
  readonly categories: readonly Category[];
  readonly versions: readonly BudgetVersion[];
  readonly trackingStartedOn: LocalDate;
  readonly todayDate: LocalDate;
}

export interface BudgetHistoryRows {
  readonly historyStartOn: LocalDate;
  readonly months: readonly BudgetMonthRow[];
}

/** Rows for the budget history tab: newest HISTORY_MONTHS complete months. */
export function buildBudgetHistoryRows(
  input: BuildHistoryRowsInput,
): Result<BudgetHistoryRows, ValidationError> {
  const categoryResult = resolveScopeCategory(input.target, input.categories);
  if (!categoryResult.ok) return categoryResult;
  const scopeCategory = categoryResult.value;
  let historyStartOn = input.trackingStartedOn;
  if (scopeCategory !== null && compareLocalDates(scopeCategory.createdOn, historyStartOn) > 0) {
    historyStartOn = scopeCategory.createdOn;
  }
  const completeMonths = completeTrackedMonths(input.todayDate, historyStartOn);
  const historyMonths = completeMonths.slice(0, HISTORY_MONTHS);
  const months = historyMonths.map((month) =>
    buildMonthRow(
      month,
      actualForMonth(input.entries, input.target, month),
      budgetForMonth(input.versions, input.target, month),
    ),
  );
  return ok({ historyStartOn, months });
}

export interface BudgetHistoryScope {
  readonly target: BudgetTarget;
  readonly targetKey: string;
  readonly category: Category | null;
}

export interface BuildHistoryScopesInput {
  readonly categories: readonly Category[];
  readonly entries: readonly BudgetEntry[];
  readonly versions: readonly BudgetVersion[];
}

/**
 * Scope chips for history: Overall plus expense categories that have at least
 * one budget version or expense entry; active by sort order, then archived by
 * name.
 */
export function buildBudgetHistoryScopes(
  input: BuildHistoryScopesInput,
): readonly BudgetHistoryScope[] {
  const hasUsage = (categoryId: string): boolean => {
    if (
      input.versions.some(
        (version) => version.scope === 'category' && version.categoryId === categoryId,
      )
    ) {
      return true;
    }
    return input.entries.some(
      (entry) => entry.kind === 'expense' && entry.categoryId === categoryId,
    );
  };

  const expenseCategories = input.categories.filter(
    (category) => category.kind === 'expense' && hasUsage(category.id),
  );
  const active = expenseCategories
    .filter((category) => !category.isArchived)
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder ||
        (a.nameKey < b.nameKey ? -1 : a.nameKey > b.nameKey ? 1 : 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  const archived = expenseCategories
    .filter((category) => category.isArchived)
    .sort(
      (a, b) =>
        (a.nameKey < b.nameKey ? -1 : a.nameKey > b.nameKey ? 1 : 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );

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
  return scopes;
}

function compareTargetKeys(a: string, b: string): number {
  if (a === b) return 0;
  if (a === 'overall') return -1;
  if (b === 'overall') return 1;
  return a < b ? -1 : 1;
}

/** Deterministic budget-version export order (backup spec §1.4). */
export function sortBudgetVersionsForExport(
  versions: readonly BudgetVersion[],
): readonly BudgetVersion[] {
  return [...versions].sort(
    (a, b) =>
      compareTargetKeys(a.targetKey, b.targetKey) ||
      a.effectiveFromMonth - b.effectiveFromMonth ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
