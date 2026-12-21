import type { Category } from '@/domain/categories';
import type { MonthKey } from '@/domain/dates';
import {
  buildHistoryAnalytics,
  filterHistoryEntries,
  groupHistoryEntries,
  isSpendingAnalyticsVisible,
  type HistoryEntryView,
  type HistoryTypeFilter,
} from '@/domain/history-analytics';
import { localDate, makeCategory, makeEntry, minor } from '../../helpers/domain';
import { mk } from './test-builders';

const FOOD = makeCategory({
  id: 'cat_food',
  name: 'Food & Drink',
  nameKey: 'food & drink',
});
const TRANSPORT = makeCategory({
  id: 'cat_transport',
  name: 'Transport',
  nameKey: 'transport',
  iconKey: 'bus',
  colorKey: 'sky',
});
const CLOTHES = makeCategory({
  id: 'cat_clothes',
  name: 'Clothes',
  nameKey: 'clothes',
  iconKey: 'shopping-bag',
  colorKey: 'pink',
});
const ARCHIVED = makeCategory({
  id: 'cat_archived',
  name: 'Old Food',
  nameKey: 'old food',
  isArchived: true,
  archivedAt: '2026-11-01T00:00:00.000Z',
});
const SALARY = makeCategory({
  id: 'cat_salary',
  kind: 'income',
  name: 'Salary',
  nameKey: 'salary',
  iconKey: 'briefcase',
  colorKey: 'blue',
});
const SNACK_A = makeCategory({
  id: 'cat_snacks_a',
  name: 'Snacks A',
  nameKey: 'snacks',
});
const SNACK_B = makeCategory({
  id: 'cat_snacks_b',
  name: 'Snacks B',
  nameKey: 'snacks',
});
const ZEBRA = makeCategory({
  id: 'cat_zebra',
  name: 'Zebra',
  nameKey: 'Zebra',
});
const APPLE = makeCategory({
  id: 'cat_apple',
  name: 'apple',
  nameKey: 'apple',
});

const TODAY = localDate('2026-12-17');

function view(
  id: string,
  kind: 'expense' | 'income',
  amount: number,
  category: Category,
  occurredOn: string,
): HistoryEntryView {
  return {
    entry: makeEntry({
      id,
      kind,
      amountMinor: minor(amount),
      categoryId: category.id,
      occurredOn: localDate(occurredOn),
    }),
    category,
  };
}

function ids(entries: readonly HistoryEntryView[]): readonly string[] {
  return entries.map((item) => item.entry.id);
}

function invalidMonthKey(value: number): MonthKey {
  return value as MonthKey;
}

describe('filterHistoryEntries', () => {
  const entries: readonly HistoryEntryView[] = [
    view('e1', 'expense', 5000, FOOD, '2026-12-17'),
    view('e2', 'income', 90000, SALARY, '2026-12-17'),
    view('e3', 'expense', 2000, TRANSPORT, '2026-12-16'),
    view('e4', 'expense', 3000, FOOD, '2026-12-16'),
    view('e5', 'income', 10000, SALARY, '2026-12-10'),
  ];

  it('filters by type, category, both, and none while preserving order', () => {
    expect(ids(filterHistoryEntries(entries, 'all', null))).toEqual(['e1', 'e2', 'e3', 'e4', 'e5']);
    expect(ids(filterHistoryEntries(entries, 'expense', null))).toEqual(['e1', 'e3', 'e4']);
    expect(ids(filterHistoryEntries(entries, 'income', null))).toEqual(['e2', 'e5']);
    expect(ids(filterHistoryEntries(entries, 'all', TRANSPORT.id))).toEqual(['e3']);
    expect(ids(filterHistoryEntries(entries, 'expense', FOOD.id))).toEqual(['e1', 'e4']);
    expect(ids(filterHistoryEntries(entries, 'expense', SALARY.id))).toEqual([]);
    expect(ids(filterHistoryEntries(entries, 'income', FOOD.id))).toEqual([]);
    expect(ids(filterHistoryEntries(entries, 'all', 'missing-category'))).toEqual([]);
    expect(filterHistoryEntries([], 'all', null)).toEqual([]);
  });

  it('does not mutate the input array', () => {
    const frozen = Object.freeze([...entries]);
    filterHistoryEntries(frozen, 'expense', FOOD.id);
    expect(frozen).toEqual(entries);
    expect(ids(frozen)).toEqual(['e1', 'e2', 'e3', 'e4', 'e5']);
  });
});

describe('groupHistoryEntries', () => {
  it('returns no groups for an empty list', () => {
    expect(groupHistoryEntries([], TODAY)).toEqual([]);
  });

  it('labels Today, Yesterday, and other dates and groups consecutive equal dates', () => {
    const entries: readonly HistoryEntryView[] = [
      view('e1', 'expense', 5000, FOOD, '2026-12-17'),
      view('e2', 'expense', 2000, TRANSPORT, '2026-12-17'),
      view('e3', 'income', 90000, SALARY, '2026-12-16'),
      view('e4', 'expense', 1000, FOOD, '2026-12-10'),
      view('e5', 'expense', 1500, FOOD, '2026-12-16'),
      view('e6', 'expense', 2000, FOOD, '2026-12-17'),
    ];
    const groups = groupHistoryEntries(entries, TODAY);
    expect(groups.map((group) => group.date)).toEqual([
      '2026-12-17',
      '2026-12-16',
      '2026-12-10',
      '2026-12-16',
      '2026-12-17',
    ]);
    expect(groups.map((group) => group.title)).toEqual([
      'Today',
      'Yesterday',
      '10 Dec 2026',
      'Yesterday',
      'Today',
    ]);
    expect(groups.map((group) => ids(group.entries))).toEqual([
      ['e1', 'e2'],
      ['e3'],
      ['e4'],
      ['e5'],
      ['e6'],
    ]);
  });

  it('sums expense and income totals per day without netting both kinds', () => {
    const entries: readonly HistoryEntryView[] = [
      view('e1', 'expense', 5000, FOOD, '2026-12-17'),
      view('e2', 'expense', 2500, TRANSPORT, '2026-12-17'),
      view('e3', 'income', 90000, SALARY, '2026-12-17'),
      view('e4', 'income', 10000, SALARY, '2026-12-16'),
      view('e5', 'expense', 1500, FOOD, '2026-12-15'),
    ];
    const groups = groupHistoryEntries(entries, TODAY);
    expect(
      groups.map((group) => ({
        date: group.date,
        spentMinor: group.spentMinor,
        receivedMinor: group.receivedMinor,
      })),
    ).toEqual([
      { date: '2026-12-17', spentMinor: 7500, receivedMinor: 90000 },
      { date: '2026-12-16', spentMinor: 0, receivedMinor: 10000 },
      { date: '2026-12-15', spentMinor: 1500, receivedMinor: 0 },
    ]);
  });

  it('computes totals from the filtered input it is given', () => {
    const entries: readonly HistoryEntryView[] = [
      view('e1', 'expense', 5000, FOOD, '2026-12-17'),
      view('e2', 'income', 90000, SALARY, '2026-12-17'),
      view('e3', 'expense', 2500, TRANSPORT, '2026-12-16'),
    ];
    const expensesOnly = filterHistoryEntries(entries, 'expense', null);
    const groups = groupHistoryEntries(expensesOnly, TODAY);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      date: '2026-12-17',
      spentMinor: 5000,
      receivedMinor: 0,
    });
    expect(ids(groups[0]?.entries ?? [])).toEqual(['e1']);
    expect(groups[1]).toMatchObject({
      date: '2026-12-16',
      spentMinor: 2500,
      receivedMinor: 0,
    });
    expect(ids(groups[1]?.entries ?? [])).toEqual(['e3']);
  });

  it('does not mutate the input array or entry order', () => {
    const entries: readonly HistoryEntryView[] = [
      view('e1', 'expense', 5000, FOOD, '2026-12-17'),
      view('e2', 'expense', 1000, FOOD, '2026-12-17'),
      view('e3', 'income', 90000, SALARY, '2026-12-16'),
    ];
    const frozen = Object.freeze([...entries]);
    groupHistoryEntries(frozen, TODAY);
    expect(frozen).toEqual(entries);
    expect(ids(frozen)).toEqual(['e1', 'e2', 'e3']);
  });
});

describe('buildHistoryAnalytics', () => {
  describe('totals and category breakdown', () => {
    it('returns zero-valued analytics for an empty month', () => {
      const analytics = buildHistoryAnalytics(mk(202612), [], null);
      expect(analytics.totalSpentMinor).toBe(0);
      expect(analytics.breakdown).toEqual([]);
      expect(analytics.chartTotalMinor).toBe(0);
      expect(analytics.chartActiveDayCount).toBe(0);
      expect(analytics.daily).toHaveLength(31);
      expect(analytics.daily.every((point) => point.spentMinor === 0)).toBe(true);
      expect(analytics.weekly).toHaveLength(5);
      expect(analytics.weekly.every((point) => point.spentMinor === 0)).toBe(true);
    });

    it('returns zero spending analytics for a month with only income', () => {
      const entries: readonly HistoryEntryView[] = [
        view('i1', 'income', 90000, SALARY, '2026-12-01'),
        view('i2', 'income', 10000, SALARY, '2026-12-15'),
      ];
      const analytics = buildHistoryAnalytics(mk(202612), entries, null);
      expect(analytics.totalSpentMinor).toBe(0);
      expect(analytics.breakdown).toEqual([]);
      expect(analytics.chartTotalMinor).toBe(0);
      expect(analytics.chartActiveDayCount).toBe(0);
      expect(analytics.daily.every((point) => point.spentMinor === 0)).toBe(true);
      expect(analytics.weekly.every((point) => point.spentMinor === 0)).toBe(true);
    });

    it('builds a descending breakdown from expenses only, summing per category and including archived ones', () => {
      const entries: readonly HistoryEntryView[] = [
        view('e1', 'expense', 6000, FOOD, '2026-12-01'),
        view('e2', 'expense', 4000, FOOD, '2026-12-02'),
        view('e3', 'expense', 12000, TRANSPORT, '2026-12-03'),
        view('e4', 'expense', 5000, CLOTHES, '2026-12-04'),
        view('e5', 'expense', 3000, ARCHIVED, '2026-12-05'),
        view('i1', 'income', 50000, SALARY, '2026-12-06'),
      ];
      const analytics = buildHistoryAnalytics(mk(202612), entries, null);
      expect(analytics.totalSpentMinor).toBe(30000);
      expect(analytics.breakdown).toEqual([
        { category: TRANSPORT, spentMinor: 12000 },
        { category: FOOD, spentMinor: 10000 },
        { category: CLOTHES, spentMinor: 5000 },
        { category: ARCHIVED, spentMinor: 3000 },
      ]);
      expect(analytics.breakdown.some((row) => row.category.id === SALARY.id)).toBe(false);
    });

    it('breaks equal-spend ties by nameKey code units and then category id', () => {
      const entries: readonly HistoryEntryView[] = [
        view('e1', 'expense', 3000, SNACK_B, '2026-12-01'),
        view('e2', 'expense', 3000, APPLE, '2026-12-02'),
        view('e3', 'expense', 3000, ZEBRA, '2026-12-03'),
        view('e4', 'expense', 3000, SNACK_A, '2026-12-04'),
      ];
      const analytics = buildHistoryAnalytics(mk(202612), entries, null);
      expect(analytics.breakdown.map((row) => row.category.id)).toEqual([
        ZEBRA.id,
        APPLE.id,
        SNACK_A.id,
        SNACK_B.id,
      ]);
    });

    it('handles a single expense category', () => {
      const entries: readonly HistoryEntryView[] = [
        view('e1', 'expense', 5000, FOOD, '2026-12-10'),
      ];
      const analytics = buildHistoryAnalytics(mk(202612), entries, null);
      expect(analytics.totalSpentMinor).toBe(5000);
      expect(analytics.breakdown).toEqual([{ category: FOOD, spentMinor: 5000 }]);
    });
  });

  describe('chart scope', () => {
    const entries: readonly HistoryEntryView[] = [
      view('e1', 'expense', 5000, FOOD, '2026-12-01'),
      view('e2', 'expense', 3000, TRANSPORT, '2026-12-02'),
      view('e3', 'income', 90000, SALARY, '2026-12-01'),
    ];

    it('uses all expenses when no category is focused', () => {
      const analytics = buildHistoryAnalytics(mk(202612), entries, null);
      expect(analytics.totalSpentMinor).toBe(8000);
      expect(analytics.chartTotalMinor).toBe(8000);
      expect(analytics.daily[0]).toMatchObject({ date: '2026-12-01', spentMinor: 5000 });
      expect(analytics.daily[1]).toMatchObject({ date: '2026-12-02', spentMinor: 3000 });
      expect(analytics.weekly[0]).toEqual({ startDay: 1, endDay: 7, spentMinor: 8000 });
      expect(analytics.chartActiveDayCount).toBe(2);
    });

    it('narrows chart totals, daily points, weekly buckets, and active days to the focused expense category', () => {
      const analytics = buildHistoryAnalytics(mk(202612), entries, FOOD.id);
      expect(analytics.totalSpentMinor).toBe(8000);
      expect(analytics.breakdown).toEqual([
        { category: FOOD, spentMinor: 5000 },
        { category: TRANSPORT, spentMinor: 3000 },
      ]);
      expect(analytics.chartTotalMinor).toBe(5000);
      expect(analytics.daily[0]?.spentMinor).toBe(5000);
      expect(analytics.daily[1]?.spentMinor).toBe(0);
      expect(analytics.weekly[0]).toEqual({ startDay: 1, endDay: 7, spentMinor: 5000 });
      expect(analytics.chartActiveDayCount).toBe(1);
    });

    it('returns zero chart scope for a focused id with no expense entries', () => {
      const analytics = buildHistoryAnalytics(mk(202612), entries, 'missing-category');
      expect(analytics.totalSpentMinor).toBe(8000);
      expect(analytics.chartTotalMinor).toBe(0);
      expect(analytics.daily.every((point) => point.spentMinor === 0)).toBe(true);
      expect(analytics.weekly.every((point) => point.spentMinor === 0)).toBe(true);
      expect(analytics.chartActiveDayCount).toBe(0);
    });

    it('treats an income category focus passed as null as all expenses and never charts income', () => {
      const analytics = buildHistoryAnalytics(mk(202612), entries, null);
      const chartedTotal = analytics.daily.reduce((sum, point) => sum + point.spentMinor, 0);
      expect(chartedTotal).toBe(8000);
      const incomeOnly = buildHistoryAnalytics(
        mk(202612),
        [view('i1', 'income', 90000, SALARY, '2026-12-01')],
        null,
      );
      expect(incomeOnly.chartTotalMinor).toBe(0);
      expect(incomeOnly.chartActiveDayCount).toBe(0);
    });
  });

  describe('daily points', () => {
    const monthCases: readonly {
      readonly monthKey: MonthKey;
      readonly length: number;
      readonly lastDate: string;
    }[] = [
      { monthKey: mk(202302), length: 28, lastDate: '2023-02-28' },
      { monthKey: mk(202402), length: 29, lastDate: '2024-02-29' },
      { monthKey: mk(202404), length: 30, lastDate: '2024-04-30' },
      { monthKey: mk(202612), length: 31, lastDate: '2026-12-31' },
    ];

    it('creates one calendar point per day for 28, 29, 30, and 31-day months', () => {
      for (const monthCase of monthCases) {
        const analytics = buildHistoryAnalytics(monthCase.monthKey, [], null);
        expect(analytics.daily).toHaveLength(monthCase.length);
        const monthPrefix = `${String(monthCase.monthKey).slice(0, 4)}-${String(
          monthCase.monthKey % 100,
        ).padStart(2, '0')}`;
        expect(analytics.daily.map((point) => point.dayOfMonth)).toEqual(
          Array.from({ length: monthCase.length }, (_unused, index) => index + 1),
        );
        expect(analytics.daily.map((point) => point.date)).toEqual(
          Array.from(
            { length: monthCase.length },
            (_unused, index) => `${monthPrefix}-${String(index + 1).padStart(2, '0')}`,
          ),
        );
        expect(analytics.daily[0]?.date).toBe(`${monthPrefix}-01`);
        expect(analytics.daily[analytics.daily.length - 1]?.date).toBe(monthCase.lastDate);
      }
    });

    it('buckets chart-scope expenses by date and leaves other days at zero', () => {
      const entries: readonly HistoryEntryView[] = [
        view('e1', 'expense', 2000, FOOD, '2026-12-02'),
        view('e2', 'expense', 3000, FOOD, '2026-12-15'),
        view('e3', 'expense', 4000, TRANSPORT, '2026-12-15'),
        view('e4', 'income', 50000, SALARY, '2026-12-03'),
        view('e5', 'expense', 1000, FOOD, '2026-12-15'),
      ];
      const analytics = buildHistoryAnalytics(mk(202612), entries, null);
      expect(analytics.daily).toHaveLength(31);
      expect(analytics.daily[1]).toMatchObject({ dayOfMonth: 2, spentMinor: 2000 });
      expect(analytics.daily[2]).toMatchObject({ dayOfMonth: 3, spentMinor: 0 });
      expect(analytics.daily[14]).toMatchObject({ dayOfMonth: 15, spentMinor: 8000 });
      expect(analytics.daily.filter((point) => point.spentMinor > 0)).toHaveLength(2);
      expect(analytics.chartActiveDayCount).toBe(2);
      expect(analytics.totalSpentMinor).toBe(10000);
      expect(analytics.chartTotalMinor).toBe(10000);
    });

    it('includes leap-day spending on February 29', () => {
      const entries: readonly HistoryEntryView[] = [
        view('e1', 'expense', 4500, FOOD, '2024-02-29'),
        view('e2', 'expense', 1500, FOOD, '2024-02-01'),
      ];
      const analytics = buildHistoryAnalytics(mk(202402), entries, null);
      expect(analytics.daily).toHaveLength(29);
      expect(analytics.daily[0]).toMatchObject({ date: '2024-02-01', spentMinor: 1500 });
      expect(analytics.daily[28]).toMatchObject({
        date: '2024-02-29',
        dayOfMonth: 29,
        spentMinor: 4500,
      });
      expect(analytics.chartActiveDayCount).toBe(2);
    });
  });

  describe('weekly buckets', () => {
    it('uses four buckets for a 28-day February and sums days 22 through 28 in the last bucket', () => {
      const entries: readonly HistoryEntryView[] = [
        view('e1', 'expense', 1000, FOOD, '2023-02-01'),
        view('e2', 'expense', 2000, FOOD, '2023-02-28'),
      ];
      const analytics = buildHistoryAnalytics(mk(202302), entries, null);
      expect(analytics.weekly).toEqual([
        { startDay: 1, endDay: 7, spentMinor: 1000 },
        { startDay: 8, endDay: 14, spentMinor: 0 },
        { startDay: 15, endDay: 21, spentMinor: 0 },
        { startDay: 22, endDay: 28, spentMinor: 2000 },
      ]);
    });

    it('uses five buckets for a 29-day February with the leap day in the last bucket', () => {
      const entries: readonly HistoryEntryView[] = [
        view('e1', 'expense', 2000, FOOD, '2024-02-28'),
        view('e2', 'expense', 4500, FOOD, '2024-02-29'),
      ];
      const analytics = buildHistoryAnalytics(mk(202402), entries, null);
      expect(analytics.weekly).toEqual([
        { startDay: 1, endDay: 7, spentMinor: 0 },
        { startDay: 8, endDay: 14, spentMinor: 0 },
        { startDay: 15, endDay: 21, spentMinor: 0 },
        { startDay: 22, endDay: 28, spentMinor: 2000 },
        { startDay: 29, endDay: 29, spentMinor: 4500 },
      ]);
    });

    it('uses five buckets for a 30-day month with days 29 and 30 summed in the last bucket', () => {
      const entries: readonly HistoryEntryView[] = [
        view('e1', 'expense', 1000, FOOD, '2024-04-28'),
        view('e2', 'expense', 2000, FOOD, '2024-04-29'),
        view('e3', 'expense', 3000, FOOD, '2024-04-30'),
      ];
      const analytics = buildHistoryAnalytics(mk(202404), entries, null);
      expect(analytics.weekly).toEqual([
        { startDay: 1, endDay: 7, spentMinor: 0 },
        { startDay: 8, endDay: 14, spentMinor: 0 },
        { startDay: 15, endDay: 21, spentMinor: 0 },
        { startDay: 22, endDay: 28, spentMinor: 1000 },
        { startDay: 29, endDay: 30, spentMinor: 5000 },
      ]);
    });

    it('uses five buckets for a 31-day month with exact 7-day boundaries and days 29-31 summed', () => {
      const entries: readonly HistoryEntryView[] = [
        view('d01', 'expense', 100, FOOD, '2026-12-01'),
        view('d07', 'expense', 100, FOOD, '2026-12-07'),
        view('d08', 'expense', 100, FOOD, '2026-12-08'),
        view('d14', 'expense', 100, FOOD, '2026-12-14'),
        view('d15', 'expense', 100, FOOD, '2026-12-15'),
        view('d21', 'expense', 100, FOOD, '2026-12-21'),
        view('d22', 'expense', 100, FOOD, '2026-12-22'),
        view('d28', 'expense', 100, FOOD, '2026-12-28'),
        view('d29', 'expense', 100, FOOD, '2026-12-29'),
        view('d30', 'expense', 100, FOOD, '2026-12-30'),
        view('d31', 'expense', 100, FOOD, '2026-12-31'),
      ];
      const analytics = buildHistoryAnalytics(mk(202612), entries, null);
      expect(analytics.weekly).toEqual([
        { startDay: 1, endDay: 7, spentMinor: 200 },
        { startDay: 8, endDay: 14, spentMinor: 200 },
        { startDay: 15, endDay: 21, spentMinor: 200 },
        { startDay: 22, endDay: 28, spentMinor: 200 },
        { startDay: 29, endDay: 31, spentMinor: 300 },
      ]);
    });

    it('computes weekly sums from the focused chart scope', () => {
      const entries: readonly HistoryEntryView[] = [
        view('e1', 'expense', 1000, FOOD, '2026-12-02'),
        view('e2', 'expense', 2000, TRANSPORT, '2026-12-02'),
        view('e3', 'expense', 4000, FOOD, '2026-12-30'),
      ];
      const focused = buildHistoryAnalytics(mk(202612), entries, FOOD.id);
      expect(focused.weekly[0]).toEqual({ startDay: 1, endDay: 7, spentMinor: 1000 });
      expect(focused.weekly[4]).toEqual({ startDay: 29, endDay: 31, spentMinor: 4000 });
      const all = buildHistoryAnalytics(mk(202612), entries, null);
      expect(all.weekly[0]).toEqual({ startDay: 1, endDay: 7, spentMinor: 3000 });
      expect(all.weekly[4]).toEqual({ startDay: 29, endDay: 31, spentMinor: 4000 });
    });
  });

  describe('chartActiveDayCount', () => {
    it('counts only chart-scope days with positive spending', () => {
      const entries: readonly HistoryEntryView[] = [
        view('e1', 'expense', 1000, FOOD, '2026-12-01'),
        view('e2', 'expense', 1500, FOOD, '2026-12-01'),
        view('e3', 'expense', 2000, TRANSPORT, '2026-12-02'),
        view('e4', 'income', 90000, SALARY, '2026-12-03'),
      ];
      expect(buildHistoryAnalytics(mk(202612), entries, null).chartActiveDayCount).toBe(2);
      expect(buildHistoryAnalytics(mk(202612), entries, FOOD.id).chartActiveDayCount).toBe(1);
      expect(
        buildHistoryAnalytics(mk(202612), [view('i1', 'income', 90000, SALARY, '2026-12-03')], null)
          .chartActiveDayCount,
      ).toBe(0);
    });
  });

  describe('validation and immutability', () => {
    it('throws RangeError for an invalid month key', () => {
      const invalidKeys = [
        invalidMonthKey(202400),
        invalidMonthKey(202413),
        invalidMonthKey(20241),
        invalidMonthKey(0),
        invalidMonthKey(-202401),
        invalidMonthKey(Number.NaN),
        invalidMonthKey(Number.POSITIVE_INFINITY),
      ];
      for (const monthKey of invalidKeys) {
        expect(() => buildHistoryAnalytics(monthKey, [], null)).toThrow(RangeError);
      }
      expect(() =>
        buildHistoryAnalytics(
          invalidMonthKey(202613),
          [view('e1', 'expense', 1000, FOOD, '2026-12-01')],
          FOOD.id,
        ),
      ).toThrow(RangeError);
    });

    it('does not mutate input arrays, entry order, or entry objects', () => {
      const entries: readonly HistoryEntryView[] = Object.freeze([
        view('e1', 'expense', 3000, FOOD, '2024-02-29'),
        view('e2', 'income', 90000, SALARY, '2024-02-29'),
        view('e3', 'expense', 7500, TRANSPORT, '2024-02-01'),
        view('e4', 'expense', 1200, FOOD, '2024-02-15'),
      ]);
      const orderBefore = ids(entries);
      const objectsBefore = entries.map((item) => item.entry);
      const categoriesBefore = entries.map((item) => item.category);

      filterHistoryEntries(entries, 'expense', TRANSPORT.id);
      groupHistoryEntries(entries, localDate('2024-02-29'));
      const all = buildHistoryAnalytics(mk(202402), entries, null);
      const focused = buildHistoryAnalytics(mk(202402), entries, FOOD.id);

      expect(all.breakdown.map((row) => row.category.id)).toEqual([TRANSPORT.id, FOOD.id]);
      expect(focused.chartTotalMinor).toBe(4200);
      expect(ids(entries)).toEqual(orderBefore);
      expect(entries.map((item) => item.entry)).toEqual(objectsBefore);
      expect(entries.map((item) => item.category)).toEqual(categoriesBefore);
    });
  });
});

describe('isSpendingAnalyticsVisible', () => {
  it('shows analytics for all/expense types with no category or an expense category and positive spending', () => {
    const shownTypes: readonly HistoryTypeFilter[] = ['all', 'expense'];
    for (const typeFilter of shownTypes) {
      expect(isSpendingAnalyticsVisible(typeFilter, null, 100)).toBe(true);
      expect(isSpendingAnalyticsVisible(typeFilter, FOOD, 100)).toBe(true);
      expect(isSpendingAnalyticsVisible(typeFilter, SALARY, 100)).toBe(false);
      expect(isSpendingAnalyticsVisible(typeFilter, null, 0)).toBe(false);
      expect(isSpendingAnalyticsVisible(typeFilter, FOOD, 0)).toBe(false);
      expect(isSpendingAnalyticsVisible(typeFilter, SALARY, 0)).toBe(false);
    }
  });

  it('hides analytics for every category and total when the income type is selected', () => {
    for (const selectedCategory of [null, FOOD, SALARY]) {
      expect(isSpendingAnalyticsVisible('income', selectedCategory, 0)).toBe(false);
      expect(isSpendingAnalyticsVisible('income', selectedCategory, 100)).toBe(false);
    }
  });
});
