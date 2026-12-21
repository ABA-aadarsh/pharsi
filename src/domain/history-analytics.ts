/**
 * Pure History filtering, date grouping, and spending analytics
 * (history analytics spec §2.3). No React, service, or database imports.
 */
import type { Category } from '@/domain/categories';
import {
  addDays,
  dateLabel,
  monthEndDate,
  monthStartDate,
  parseMonthKey,
  type LocalDate,
  type MonthKey,
} from '@/domain/dates';
import type { Entry } from '@/domain/entries';

export type HistoryTypeFilter = 'all' | 'expense' | 'income';
export type SpendChartMode = 'daily' | 'weekly';

export interface HistoryEntryView {
  readonly entry: Entry;
  readonly category: Category;
}

export interface HistoryDateGroup {
  readonly date: LocalDate;
  readonly title: string;
  readonly entries: readonly HistoryEntryView[];
  readonly spentMinor: number;
  readonly receivedMinor: number;
}

export interface CategorySpendRow {
  readonly category: Category;
  readonly spentMinor: number;
}

export interface DailySpendPoint {
  readonly date: LocalDate;
  readonly dayOfMonth: number;
  readonly spentMinor: number;
}

export interface WeeklySpendPoint {
  readonly startDay: number;
  readonly endDay: number;
  readonly spentMinor: number;
}

export interface HistoryAnalytics {
  readonly totalSpentMinor: number;
  readonly breakdown: readonly CategorySpendRow[];
  readonly chartTotalMinor: number;
  readonly chartActiveDayCount: number;
  readonly daily: readonly DailySpendPoint[];
  readonly weekly: readonly WeeklySpendPoint[];
}

/** Filter by kind and category while preserving input order; never mutates input. */
export function filterHistoryEntries(
  entries: readonly HistoryEntryView[],
  typeFilter: HistoryTypeFilter,
  categoryId: string | null,
): readonly HistoryEntryView[] {
  return entries.filter(
    (view) =>
      (typeFilter === 'all' || view.entry.kind === typeFilter) &&
      (categoryId === null || view.entry.categoryId === categoryId),
  );
}

interface MutableDateGroup {
  readonly date: LocalDate;
  readonly title: string;
  readonly entries: HistoryEntryView[];
  spentMinor: number;
  receivedMinor: number;
}

/** Group consecutive entries sharing a local date; totals reflect the given entries. */
export function groupHistoryEntries(
  entries: readonly HistoryEntryView[],
  todayLocal: LocalDate,
): readonly HistoryDateGroup[] {
  const groups: MutableDateGroup[] = [];
  for (const view of entries) {
    const date = view.entry.occurredOn;
    let group = groups[groups.length - 1];
    if (group === undefined || group.date !== date) {
      group = {
        date,
        title: dateLabel(date, todayLocal),
        entries: [],
        spentMinor: 0,
        receivedMinor: 0,
      };
      groups.push(group);
    }
    group.entries.push(view);
    if (view.entry.kind === 'expense') {
      group.spentMinor += view.entry.amountMinor;
    } else {
      group.receivedMinor += view.entry.amountMinor;
    }
  }
  return groups;
}

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function compareBreakdownRows(a: CategorySpendRow, b: CategorySpendRow): number {
  if (a.spentMinor !== b.spentMinor) return b.spentMinor - a.spentMinor;
  const nameOrder = compareCodeUnits(a.category.nameKey, b.category.nameKey);
  if (nameOrder !== 0) return nameOrder;
  return compareCodeUnits(a.category.id, b.category.id);
}

interface CategorySpendAccumulator {
  readonly category: Category;
  spentMinor: number;
}

/** Build month spending analytics; throws RangeError for an invalid monthKey. */
export function buildHistoryAnalytics(
  monthKey: MonthKey,
  entries: readonly HistoryEntryView[],
  focusedExpenseCategoryId: string | null,
): HistoryAnalytics {
  const parsedMonthKey = parseMonthKey(monthKey);
  if (parsedMonthKey === null) {
    throw new RangeError('buildHistoryAnalytics expects a valid month key');
  }
  const startDate = monthStartDate(parsedMonthKey);
  const lastDay = Number(monthEndDate(parsedMonthKey).slice(8, 10));

  let totalSpentMinor = 0;
  let chartTotalMinor = 0;
  const expenseByCategory = new Map<string, CategorySpendAccumulator>();
  const chartSpentByDate = new Map<LocalDate, number>();

  for (const view of entries) {
    if (view.entry.kind !== 'expense') continue;
    const amountMinor = view.entry.amountMinor;
    totalSpentMinor += amountMinor;

    const existing = expenseByCategory.get(view.entry.categoryId);
    if (existing === undefined) {
      expenseByCategory.set(view.entry.categoryId, {
        category: view.category,
        spentMinor: amountMinor,
      });
    } else {
      existing.spentMinor += amountMinor;
    }

    if (focusedExpenseCategoryId === null || view.entry.categoryId === focusedExpenseCategoryId) {
      chartTotalMinor += amountMinor;
      const occurredOn = view.entry.occurredOn;
      chartSpentByDate.set(occurredOn, (chartSpentByDate.get(occurredOn) ?? 0) + amountMinor);
    }
  }

  const breakdown: CategorySpendRow[] = [];
  for (const accumulator of expenseByCategory.values()) {
    if (accumulator.spentMinor > 0) {
      breakdown.push({
        category: accumulator.category,
        spentMinor: accumulator.spentMinor,
      });
    }
  }
  breakdown.sort(compareBreakdownRows);

  const daily: DailySpendPoint[] = [];
  for (let dayOfMonth = 1; dayOfMonth <= lastDay; dayOfMonth++) {
    const date = addDays(startDate, dayOfMonth - 1);
    daily.push({
      date,
      dayOfMonth,
      spentMinor: chartSpentByDate.get(date) ?? 0,
    });
  }

  const bucketRanges: readonly { readonly startDay: number; readonly endDay: number }[] = [
    { startDay: 1, endDay: 7 },
    { startDay: 8, endDay: 14 },
    { startDay: 15, endDay: 21 },
    { startDay: 22, endDay: 28 },
    ...(lastDay >= 29 ? [{ startDay: 29, endDay: lastDay }] : []),
  ];
  const weekly: WeeklySpendPoint[] = bucketRanges.map((range) => {
    let spentMinor = 0;
    for (let day = range.startDay; day <= range.endDay; day++) {
      spentMinor += daily[day - 1]?.spentMinor ?? 0;
    }
    return { startDay: range.startDay, endDay: range.endDay, spentMinor };
  });

  let chartActiveDayCount = 0;
  for (const point of daily) {
    if (point.spentMinor > 0) chartActiveDayCount += 1;
  }

  return {
    totalSpentMinor,
    breakdown,
    chartTotalMinor,
    chartActiveDayCount,
    daily,
    weekly,
  };
}

/** Analytics cards show only for non-income views with no income category focus and spending. */
export function isSpendingAnalyticsVisible(
  typeFilter: HistoryTypeFilter,
  selectedCategory: Category | null,
  totalSpentMinor: number,
): boolean {
  return (
    typeFilter !== 'income' &&
    (selectedCategory === null || selectedCategory.kind === 'expense') &&
    totalSpentMinor > 0
  );
}
