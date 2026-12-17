import {
  HISTORY_MONTHS,
  OVERALL_TARGET,
  SUITABILITY_MIN_MONTHS,
  SUITABILITY_WINDOW,
  budgetForMonth,
  buildBudgetHistoryRows,
  buildBudgetHistoryScopes,
  buildMonthRow,
  categorySumOverBy,
  categoryTarget,
  classifyAgainstMedian,
  computeAdvice,
  currentCategorySum,
  endCategoryBudgetOnArchive,
  removeBudget,
  roundMedianToRupees,
  scopeHistoryStartOn,
  setBudget,
  sortBudgetVersionsForExport,
  suggestAmountForMedian,
  targetKeyOf,
  validateBudgetEditTarget,
  type BudgetVersion,
} from '@/domain/budgets';
import {
  TS,
  category,
  categoryVersion,
  entry,
  expectErrValue,
  expectOkValue,
  ld,
  minor,
  mk,
  overallVersion,
  total,
} from './test-builders';

const NEW_ID = '1e2f3a4b-5c6d-4e7f-8a9b-0c1d2e3f4a5b';

const food = category({ id: 'preset_expense_food_drink' });
const transport = category({
  id: 'preset_expense_transport',
  name: 'Transport',
  nameKey: 'transport',
  iconKey: 'bus',
  colorKey: 'sky',
  sortOrder: 2,
});
const salary = category({
  id: 'preset_income_salary',
  kind: 'income',
  name: 'Salary',
  nameKey: 'salary',
  iconKey: 'briefcase',
  colorKey: 'blue',
});

describe('Budget constants and targets', () => {
  it('exports spec constants and target helpers', () => {
    expect(SUITABILITY_WINDOW).toBe(3);
    expect(SUITABILITY_MIN_MONTHS).toBe(2);
    expect(HISTORY_MONTHS).toBe(6);
    expect(OVERALL_TARGET).toEqual({ scope: 'overall' });
    expect(categoryTarget('cat')).toEqual({ scope: 'category', categoryId: 'cat' });
    expect(targetKeyOf(OVERALL_TARGET)).toBe('overall');
    expect(targetKeyOf(categoryTarget('cat'))).toBe('cat');
  });

  it('validates budget edit targets and rejects income, archived, and missing categories', () => {
    const archived = category({ id: 'archived', isArchived: true, archivedAt: TS });
    expect(expectOkValue(validateBudgetEditTarget(OVERALL_TARGET, [food]))).toBe(OVERALL_TARGET);
    expect(expectOkValue(validateBudgetEditTarget(categoryTarget(food.id), [food]))).toEqual(
      categoryTarget(food.id),
    );
    expect(
      expectErrValue(validateBudgetEditTarget(categoryTarget(salary.id), [food, salary])),
    ).toMatchObject({ code: 'kind_mismatch' });
    expect(
      expectErrValue(validateBudgetEditTarget(categoryTarget(archived.id), [food, archived])),
    ).toMatchObject({ code: 'category_archived' });
    expect(
      expectErrValue(validateBudgetEditTarget(categoryTarget('missing'), [food])),
    ).toMatchObject({ code: 'category_not_found' });
  });
});

describe('Budget version lookup', () => {
  it('matches the §12.2 worked lookup example', () => {
    const versions = [
      categoryVersion('v1', food.id, 202601, 800000),
      categoryVersion('v2', food.id, 202603, 1000000),
      categoryVersion('v3', food.id, 202605, null),
    ];
    const target = categoryTarget(food.id);
    expect(budgetForMonth(versions, target, mk(202512))).toBeNull();
    expect(budgetForMonth(versions, target, mk(202601))).toBe(800000);
    expect(budgetForMonth(versions, target, mk(202602))).toBe(800000);
    expect(budgetForMonth(versions, target, mk(202603))).toBe(1000000);
    expect(budgetForMonth(versions, target, mk(202604))).toBe(1000000);
    expect(budgetForMonth(versions, target, mk(202605))).toBeNull();
    expect(budgetForMonth(versions, target, mk(202612))).toBeNull();
  });

  it('keeps targets independent and allows a later version after a null version', () => {
    const versions = [
      overallVersion('o1', 202601, 500000),
      categoryVersion('f1', food.id, 202601, 200000),
      categoryVersion('f2', food.id, 202605, null),
      categoryVersion('f3', food.id, 202608, 300000),
      categoryVersion('t1', transport.id, 202601, 400000),
    ];
    expect(budgetForMonth(versions, OVERALL_TARGET, mk(202606))).toBe(500000);
    expect(budgetForMonth(versions, categoryTarget(food.id), mk(202606))).toBeNull();
    expect(budgetForMonth(versions, categoryTarget(food.id), mk(202608))).toBe(300000);
    expect(budgetForMonth(versions, categoryTarget(transport.id), mk(202601))).toBe(400000);
    expect(budgetForMonth(versions, categoryTarget(salary.id), mk(202612))).toBeNull();
    expect(budgetForMonth([], OVERALL_TARGET, mk(202612))).toBeNull();
  });
});

describe('Set budget', () => {
  it('inserts a new current-month version with target fields and timestamps', () => {
    const result = expectOkValue(
      setBudget({
        versions: [],
        target: OVERALL_TARGET,
        amountMinor: 500000,
        currentMonth: mk(202612),
        nowUtc: TS,
        newVersionId: NEW_ID,
        categories: [food],
      }),
    );
    expect(result.version).toEqual({
      id: NEW_ID,
      targetKey: 'overall',
      scope: 'overall',
      categoryId: null,
      effectiveFromMonth: mk(202612),
      amountMinor: 500000,
      createdAt: TS,
      updatedAt: TS,
    });
    expect(result.versions).toEqual([result.version]);
  });

  it('inserts a category version and rejects invalid amounts or targets', () => {
    const result = expectOkValue(
      setBudget({
        versions: [],
        target: categoryTarget(food.id),
        amountMinor: 250000,
        currentMonth: mk(202612),
        nowUtc: TS,
        newVersionId: NEW_ID,
        categories: [food],
      }),
    );
    expect(result.version).toMatchObject({
      targetKey: food.id,
      scope: 'category',
      categoryId: food.id,
      amountMinor: 250000,
    });
    for (const amountMinor of [0, -1, 1.5, 10_000_000_001]) {
      expect(
        expectErrValue(
          setBudget({
            versions: [],
            target: OVERALL_TARGET,
            amountMinor,
            currentMonth: mk(202612),
            nowUtc: TS,
            newVersionId: NEW_ID,
            categories: [food],
          }),
        ),
      ).toMatchObject({ code: 'amount_invalid', field: 'amountMinor' });
    }
    expect(
      expectErrValue(
        setBudget({
          versions: [],
          target: categoryTarget(salary.id),
          amountMinor: 1000,
          currentMonth: mk(202612),
          nowUtc: TS,
          newVersionId: NEW_ID,
          categories: [food, salary],
        }),
      ),
    ).toMatchObject({ code: 'kind_mismatch' });
    const archived = category({ id: 'arch', isArchived: true, archivedAt: TS });
    expect(
      expectErrValue(
        setBudget({
          versions: [],
          target: categoryTarget(archived.id),
          amountMinor: 1000,
          currentMonth: mk(202612),
          nowUtc: TS,
          newVersionId: NEW_ID,
          categories: [food, archived],
        }),
      ),
    ).toMatchObject({ code: 'category_archived' });
  });

  it('updates current month in place, deletes future versions, and preserves past targets', () => {
    const versions = [
      overallVersion('o-jan', 202601, 800000),
      overallVersion('o-jun', 202606, 1000000),
      overallVersion('o-jul', 202607, 1200000),
      categoryVersion('f-jun', food.id, 202606, 100000),
      categoryVersion('f-jul', food.id, 202607, 200000),
      categoryVersion('t-jul', transport.id, 202607, 300000),
    ];
    const now = '2027-01-02T03:04:05.678Z';
    const result = expectOkValue(
      setBudget({
        versions,
        target: OVERALL_TARGET,
        amountMinor: 1100000,
        currentMonth: mk(202606),
        nowUtc: now,
        newVersionId: 'unused-id',
        categories: [food, transport],
      }),
    );
    expect(result.version).toEqual({
      ...versions[1],
      amountMinor: 1100000,
      updatedAt: now,
    });
    expect(result.versions.map((version) => version.id)).toEqual([
      'o-jan',
      'o-jun',
      'f-jun',
      'f-jul',
      't-jul',
    ]);
    expect(budgetForMonth(result.versions, OVERALL_TARGET, mk(202605))).toBe(800000);
    expect(budgetForMonth(result.versions, OVERALL_TARGET, mk(202606))).toBe(1100000);
    expect(budgetForMonth(result.versions, OVERALL_TARGET, mk(202607))).toBe(1100000);
    expect(budgetForMonth(result.versions, categoryTarget(transport.id), mk(202607))).toBe(300000);
  });

  it('edits from June without changing Jan–May results', () => {
    const initial = [
      categoryVersion('v1', food.id, 202601, 800000),
      categoryVersion('v2', food.id, 202603, 1000000),
      categoryVersion('v3', food.id, 202605, null),
    ];
    const result = expectOkValue(
      setBudget({
        versions: initial,
        target: categoryTarget(food.id),
        amountMinor: 1200000,
        currentMonth: mk(202606),
        nowUtc: TS,
        newVersionId: NEW_ID,
        categories: [food],
      }),
    );
    const target = categoryTarget(food.id);
    expect(budgetForMonth(result.versions, target, mk(202601))).toBe(800000);
    expect(budgetForMonth(result.versions, target, mk(202603))).toBe(1000000);
    expect(budgetForMonth(result.versions, target, mk(202605))).toBeNull();
    expect(budgetForMonth(result.versions, target, mk(202606))).toBe(1200000);
    expect(result.versions).toHaveLength(4);
  });
});

describe('Remove budget', () => {
  it('nulls an existing current version, deletes future versions, and keeps past months', () => {
    const versions = [
      overallVersion('o-jan', 202601, 800000),
      overallVersion('o-jun', 202606, 1000000),
      overallVersion('o-jul', 202607, 1200000),
    ];
    const now = '2027-01-02T03:04:05.678Z';
    const result = expectOkValue(
      removeBudget({
        versions,
        target: OVERALL_TARGET,
        currentMonth: mk(202606),
        nowUtc: now,
        newVersionId: NEW_ID,
        categories: [food],
      }),
    );
    expect(result.changed).toBe(true);
    expect(result.versions.map((version) => version.id)).toEqual(['o-jan', 'o-jun']);
    expect(result.versions[1]).toEqual({
      ...versions[1],
      amountMinor: null,
      updatedAt: now,
    });
    expect(budgetForMonth(result.versions, OVERALL_TARGET, mk(202605))).toBe(800000);
    expect(budgetForMonth(result.versions, OVERALL_TARGET, mk(202606))).toBeNull();
    expect(budgetForMonth(result.versions, OVERALL_TARGET, mk(202607))).toBeNull();
  });

  it('is idempotent when the current version is already null and no future exists', () => {
    const versions = [overallVersion('o-jun', 202606, null)];
    const result = expectOkValue(
      removeBudget({
        versions,
        target: OVERALL_TARGET,
        currentMonth: mk(202606),
        nowUtc: TS,
        newVersionId: NEW_ID,
        categories: [food],
      }),
    );
    expect(result.changed).toBe(false);
    expect(result.versions).toEqual(versions);
  });

  it('inserts a null version when an earlier version is effective', () => {
    const versions = [overallVersion('o-jan', 202601, 800000)];
    const result = expectOkValue(
      removeBudget({
        versions,
        target: OVERALL_TARGET,
        currentMonth: mk(202606),
        nowUtc: TS,
        newVersionId: NEW_ID,
        categories: [food],
      }),
    );
    expect(result.changed).toBe(true);
    expect(result.versions).toHaveLength(2);
    expect(result.versions[1]).toEqual({
      id: NEW_ID,
      targetKey: 'overall',
      scope: 'overall',
      categoryId: null,
      effectiveFromMonth: mk(202606),
      amountMinor: null,
      createdAt: TS,
      updatedAt: TS,
    });
    expect(budgetForMonth(result.versions, OVERALL_TARGET, mk(202605))).toBe(800000);
    expect(budgetForMonth(result.versions, OVERALL_TARGET, mk(202606))).toBeNull();
  });

  it('inserts a category null version and does nothing when no budget is effective', () => {
    const versions = [categoryVersion('f-jan', food.id, 202601, 800000)];
    const removed = expectOkValue(
      removeBudget({
        versions,
        target: categoryTarget(food.id),
        currentMonth: mk(202606),
        nowUtc: TS,
        newVersionId: NEW_ID,
        categories: [food],
      }),
    );
    expect(removed.versions[1]).toMatchObject({
      id: NEW_ID,
      targetKey: food.id,
      scope: 'category',
      categoryId: food.id,
      amountMinor: null,
    });
    const none = expectOkValue(
      removeBudget({
        versions: [overallVersion('o-jan', 202601, null)],
        target: OVERALL_TARGET,
        currentMonth: mk(202606),
        nowUtc: TS,
        newVersionId: NEW_ID,
        categories: [food],
      }),
    );
    expect(none.changed).toBe(false);
    const empty = expectOkValue(
      removeBudget({
        versions: [],
        target: OVERALL_TARGET,
        currentMonth: mk(202606),
        nowUtc: TS,
        newVersionId: NEW_ID,
        categories: [food],
      }),
    );
    expect(empty).toEqual({ versions: [], changed: false });
  });

  it('deletes future versions without inserting when current budget is already null', () => {
    const versions = [
      overallVersion('o-jan', 202601, null),
      overallVersion('o-jul', 202607, 500000),
    ];
    const result = expectOkValue(
      removeBudget({
        versions,
        target: OVERALL_TARGET,
        currentMonth: mk(202606),
        nowUtc: TS,
        newVersionId: NEW_ID,
        categories: [food],
      }),
    );
    expect(result.changed).toBe(true);
    expect(result.versions.map((version) => version.id)).toEqual(['o-jan']);
  });

  it('updates an existing null current version when a future version exists', () => {
    const versions = [
      overallVersion('o-jun', 202606, null),
      overallVersion('o-jul', 202607, 500000),
    ];
    const now = '2027-01-02T03:04:05.678Z';
    const result = expectOkValue(
      removeBudget({
        versions,
        target: OVERALL_TARGET,
        currentMonth: mk(202606),
        nowUtc: now,
        newVersionId: NEW_ID,
        categories: [food],
      }),
    );
    expect(result.changed).toBe(true);
    expect(result.versions).toHaveLength(1);
    expect(result.versions[0]).toEqual({ ...versions[0], updatedAt: now });
    expect(
      expectErrValue(
        removeBudget({
          versions,
          target: categoryTarget(salary.id),
          currentMonth: mk(202606),
          nowUtc: now,
          newVersionId: NEW_ID,
          categories: [food, salary],
        }),
      ),
    ).toMatchObject({ code: 'kind_mismatch' });
  });
});

describe('Archive-time budget ending helper', () => {
  it('no-ops without current or future budgets and updates existing null current rows', () => {
    const noChange = endCategoryBudgetOnArchive({
      versions: [categoryVersion('f-jan', food.id, 202601, null)],
      categoryId: food.id,
      currentMonth: mk(202606),
      nowUtc: TS,
      newVersionId: NEW_ID,
    });
    expect(noChange.changed).toBe(false);

    const versions = [
      categoryVersion('f-jun', food.id, 202606, null, { updatedAt: '2026-12-01T00:00:00.000Z' }),
      categoryVersion('f-jul', food.id, 202607, 500000),
    ];
    const updated = endCategoryBudgetOnArchive({
      versions,
      categoryId: food.id,
      currentMonth: mk(202606),
      nowUtc: TS,
      newVersionId: NEW_ID,
    });
    expect(updated.changed).toBe(true);
    expect(updated.versions).toEqual([{ ...versions[0], updatedAt: TS }]);
  });
});

describe('Category sum warning', () => {
  it('sums current non-null category budgets and excludes overall and null', () => {
    const versions = [
      overallVersion('o', 202612, 900000),
      categoryVersion('f', food.id, 202612, 300000),
      categoryVersion('t', transport.id, 202612, 250000),
      categoryVersion('f-old', food.id, 202601, 100000),
      categoryVersion('h', 'health', 202612, null),
      categoryVersion('g', 'groceries', 202604, 100000),
      categoryVersion('future', 'travel', 202701, 900000),
    ];
    expect(currentCategorySum(versions, mk(202612))).toBe(650000);
    expect(currentCategorySum([], mk(202612))).toBe(0);
    expect(categorySumOverBy(versions, mk(202612))).toBeNull();
    expect(
      categorySumOverBy([...versions, overallVersion('o', 202612, 700000)], mk(202612)),
    ).toBeNull();
    const withOverall = [...versions, overallVersion('o2', 202601, 500000)];
    // Existing overall 'o' 202612:900000 wins at 202612; use a separate list.
    expect(categorySumOverBy(withOverall, mk(202612))).toBeNull();
    const lowerOverall = [
      overallVersion('o', 202612, 500000),
      categoryVersion('f', food.id, 202612, 300000),
      categoryVersion('t', transport.id, 202612, 250000),
    ];
    expect(categorySumOverBy(lowerOverall, mk(202612))).toBe(50000);
    const equalOverall = [
      overallVersion('o', 202612, 650000),
      categoryVersion('f', food.id, 202612, 300000),
      categoryVersion('t', transport.id, 202612, 350000),
    ];
    expect(categorySumOverBy(equalOverall, mk(202612))).toBeNull();
  });
});

describe('Scope history start', () => {
  it('uses tracking start overall and the later of tracking and category creation', () => {
    const tracking = ld('2026-09-15');
    expect(expectOkValue(scopeHistoryStartOn(OVERALL_TARGET, tracking, [food]))).toBe(tracking);
    const later = category({ id: 'later', createdOn: ld('2026-11-01') });
    expect(expectOkValue(scopeHistoryStartOn(categoryTarget(later.id), tracking, [later]))).toBe(
      ld('2026-11-01'),
    );
    const earlier = category({ id: 'earlier', createdOn: ld('2026-01-01') });
    expect(
      expectOkValue(scopeHistoryStartOn(categoryTarget(earlier.id), tracking, [earlier])),
    ).toBe(tracking);
    const archivedLater = category({
      id: 'arch',
      createdOn: ld('2026-12-01'),
      isArchived: true,
      archivedAt: TS,
    });
    expect(
      expectOkValue(
        scopeHistoryStartOn(categoryTarget(archivedLater.id), tracking, [archivedLater]),
      ),
    ).toBe(ld('2026-12-01'));
    expect(
      expectErrValue(scopeHistoryStartOn(categoryTarget('missing'), tracking, [food])),
    ).toMatchObject({ code: 'category_not_found' });
    expect(
      expectErrValue(scopeHistoryStartOn(categoryTarget(salary.id), tracking, [salary])),
    ).toMatchObject({ code: 'kind_mismatch' });
  });
});

describe('Budget month rows', () => {
  it('builds status and difference for every budget comparison', () => {
    expect(buildMonthRow(mk(202612), minor(500), null)).toEqual({
      monthKey: mk(202612),
      labelShort: 'Dec 2026',
      actual: 500,
      budget: null,
      status: 'no_budget',
      differenceMinor: null,
    });
    expect(buildMonthRow(mk(202612), minor(1200), minor(1000))).toEqual({
      monthKey: mk(202612),
      labelShort: 'Dec 2026',
      actual: 1200,
      budget: 1000,
      status: 'over',
      differenceMinor: 200,
    });
    expect(buildMonthRow(mk(202612), minor(800), minor(1000))).toMatchObject({
      status: 'under',
      differenceMinor: 200,
    });
    expect(buildMonthRow(mk(202612), minor(1000), minor(1000))).toMatchObject({
      status: 'on_budget',
      differenceMinor: 0,
    });
    expect(buildMonthRow(mk(202612), total(0), total(0))).toMatchObject({
      status: 'on_budget',
      differenceMinor: 0,
    });
  });
});

describe('Suitability advice', () => {
  const today = ld('2027-02-15');
  const tracking = ld('2026-11-01');
  const foodVersions = [
    categoryVersion('f-nov', food.id, 202611, 700000),
    categoryVersion('f-dec', food.id, 202612, 1000000),
    categoryVersion('f-jan', food.id, 202701, 1200000),
  ];
  const foodEntries = [
    entry({
      id: 'e1',
      categoryId: food.id,
      amountMinor: minor(500000),
      occurredOn: ld('2026-11-10'),
    }),
    entry({
      id: 'e2',
      categoryId: food.id,
      amountMinor: minor(300000),
      occurredOn: ld('2026-11-20'),
    }),
    entry({
      id: 'e3',
      categoryId: food.id,
      amountMinor: minor(950000),
      occurredOn: ld('2026-12-12'),
    }),
    entry({
      id: 'e4',
      categoryId: food.id,
      amountMinor: minor(1200000),
      occurredOn: ld('2027-01-05'),
    }),
    entry({
      id: 'e5',
      kind: 'income',
      categoryId: salary.id,
      amountMinor: minor(9999999),
      occurredOn: ld('2026-11-01'),
    }),
    entry({
      id: 'e6',
      categoryId: transport.id,
      amountMinor: minor(777777),
      occurredOn: ld('2026-12-01'),
    }),
  ];

  it('matches the §12.1 three-month worked example for Tight, Usual, and Roomy', () => {
    const base = {
      target: categoryTarget(food.id),
      entries: foodEntries,
      categories: [food, transport, salary],
      versions: foodVersions,
      trackingStartedOn: tracking,
      todayDate: today,
    };
    const tight = expectOkValue(computeAdvice({ ...base, proposedAmountMinor: minor(700000) }));
    expect(tight.status).toBe('tight');
    expect(tight.label).toBe('tight');
    expect(tight.tightPercent).toBe(26);
    expect(tight.cushionRupees).toBeNull();
    expect(tight.cushionMinor).toBeNull();
    expect(tight.median).toEqual({ numerator: 950000, denominator: 1 });
    expect(tight.medianRoundedRupees).toBe(9500);
    expect(tight.suggestedAmountMinor).toBe(950000);
    expect(tight.early).toBe(false);
    expect(tight.completeMonthCount).toBe(3);
    expect(tight.months.map((row) => row.monthKey)).toEqual([mk(202701), mk(202612), mk(202611)]);
    expect(tight.months.map((row) => row.labelShort)).toEqual(['Jan 2027', 'Dec 2026', 'Nov 2026']);
    expect(tight.months.map((row) => row.actual)).toEqual([1200000, 950000, 800000]);
    expect(tight.months.map((row) => row.status)).toEqual(['on_budget', 'under', 'over']);
    expect(tight.months[1]).toMatchObject({ differenceMinor: 50000 });
    expect(tight.months[2]).toMatchObject({ differenceMinor: 100000 });

    const usual = expectOkValue(computeAdvice({ ...base, proposedAmountMinor: minor(900000) }));
    expect(usual.status).toBe('usual');
    expect(usual.label).toBe('usual');
    expect(usual.tightPercent).toBeNull();
    expect(usual.cushionRupees).toBeNull();

    const roomy = expectOkValue(computeAdvice({ ...base, proposedAmountMinor: minor(1100000) }));
    expect(roomy.status).toBe('roomy');
    expect(roomy.label).toBe('roomy');
    expect(roomy.cushionRupees).toBe(1500);
    expect(roomy.cushionMinor).toBe(150000);
    expect(roomy.tightPercent).toBeNull();

    const awaiting = expectOkValue(computeAdvice({ ...base, proposedAmountMinor: null }));
    expect(awaiting.status).toBe('awaiting_amount');
    expect(awaiting.label).toBeNull();
    expect(awaiting.medianRoundedRupees).toBe(9500);
    expect(awaiting.suggestedAmountMinor).toBe(950000);
  });

  it('handles exact 0.90 and 1.10 boundaries and one paisa outside', () => {
    const median = { numerator: 950000, denominator: 1 };
    expect(classifyAgainstMedian(median, minor(855000))).toEqual({
      label: 'usual',
      tightPercent: null,
      cushionRupees: null,
      cushionMinor: null,
    });
    expect(classifyAgainstMedian(median, minor(854999))).toMatchObject({
      label: 'tight',
      tightPercent: 10,
    });
    expect(classifyAgainstMedian(median, minor(1045000))).toMatchObject({ label: 'usual' });
    expect(classifyAgainstMedian(median, minor(1045001))).toMatchObject({
      label: 'roomy',
      cushionRupees: 950,
      cushionMinor: 95000,
    });
  });

  it('compares correctly with a 2-month .5 paisa median', () => {
    const median = { numerator: 200001, denominator: 2 };
    expect(classifyAgainstMedian(median, minor(90000))).toMatchObject({ label: 'tight' });
    expect(classifyAgainstMedian(median, minor(90001))).toMatchObject({ label: 'usual' });
    expect(classifyAgainstMedian(median, minor(110000))).toMatchObject({ label: 'usual' });
    expect(classifyAgainstMedian(median, minor(110001))).toMatchObject({ label: 'roomy' });

    const result = expectOkValue(
      computeAdvice({
        target: OVERALL_TARGET,
        entries: [
          entry({ id: 'dec', amountMinor: minor(100000), occurredOn: ld('2026-12-10') }),
          entry({ id: 'jan', amountMinor: minor(100001), occurredOn: ld('2027-01-10') }),
        ],
        categories: [food],
        versions: [],
        trackingStartedOn: ld('2026-12-01'),
        todayDate: today,
        proposedAmountMinor: minor(90001),
      }),
    );
    expect(result.early).toBe(true);
    expect(result.median).toEqual({ numerator: 200001, denominator: 2 });
    expect(result.medianRoundedRupees).toBe(1000);
    expect(result.suggestedAmountMinor).toBe(100000);
    expect(result.status).toBe('usual');
  });

  it('returns insufficient with zero or one complete tracked month', () => {
    const zero = expectOkValue(
      computeAdvice({
        target: OVERALL_TARGET,
        entries: [],
        categories: [food],
        versions: [],
        trackingStartedOn: ld('2026-12-01'),
        todayDate: ld('2026-12-17'),
        proposedAmountMinor: minor(100000),
      }),
    );
    expect(zero).toMatchObject({
      status: 'insufficient',
      early: false,
      completeMonthCount: 0,
      months: [],
      median: null,
      medianRoundedRupees: null,
      suggestedAmountMinor: null,
      label: null,
      tightPercent: null,
      cushionRupees: null,
      cushionMinor: null,
    });
    const one = expectOkValue(
      computeAdvice({
        target: OVERALL_TARGET,
        entries: [entry({ id: 'e', amountMinor: minor(50000), occurredOn: ld('2026-11-10') })],
        categories: [food],
        versions: [],
        trackingStartedOn: ld('2026-11-01'),
        todayDate: ld('2026-12-17'),
        proposedAmountMinor: null,
      }),
    );
    expect(one).toMatchObject({
      status: 'insufficient',
      early: false,
      completeMonthCount: 1,
      median: null,
      suggestedAmountMinor: null,
    });
    expect(one.months).toHaveLength(1);
    expect(one.months[0]).toMatchObject({ monthKey: mk(202611), actual: 50000 });
  });

  it('produces an early estimate for exactly two complete months', () => {
    const result = expectOkValue(
      computeAdvice({
        target: OVERALL_TARGET,
        entries: [
          entry({ id: 'd', amountMinor: minor(100000), occurredOn: ld('2026-12-10') }),
          entry({ id: 'j', amountMinor: minor(150000), occurredOn: ld('2027-01-10') }),
        ],
        categories: [food],
        versions: [],
        trackingStartedOn: ld('2026-12-01'),
        todayDate: today,
        proposedAmountMinor: null,
      }),
    );
    expect(result).toMatchObject({
      status: 'awaiting_amount',
      early: true,
      completeMonthCount: 2,
      median: { numerator: 250000, denominator: 2 },
      medianRoundedRupees: 1250,
      suggestedAmountMinor: 130000,
      label: null,
    });
    expect(result.months.map((row) => row.monthKey)).toEqual([mk(202701), mk(202612)]);
    const labelled = expectOkValue(
      computeAdvice({
        target: OVERALL_TARGET,
        entries: [
          entry({ id: 'd', amountMinor: minor(100000), occurredOn: ld('2026-12-10') }),
          entry({ id: 'j', amountMinor: minor(150000), occurredOn: ld('2027-01-10') }),
        ],
        categories: [food],
        versions: [],
        trackingStartedOn: ld('2026-12-01'),
        todayDate: today,
        proposedAmountMinor: minor(125000),
      }),
    );
    expect(labelled.status).toBe('usual');
    expect(labelled.early).toBe(true);
  });

  it('uses the latest three of more than three complete months', () => {
    const result = expectOkValue(
      computeAdvice({
        target: OVERALL_TARGET,
        entries: [
          entry({ id: 'jun', amountMinor: minor(9000000), occurredOn: ld('2026-06-10') }),
          entry({ id: 'sep', amountMinor: minor(8000000), occurredOn: ld('2026-09-10') }),
          entry({ id: 'nov', amountMinor: minor(100000), occurredOn: ld('2026-11-10') }),
          entry({ id: 'dec', amountMinor: minor(200000), occurredOn: ld('2026-12-10') }),
          entry({ id: 'jan', amountMinor: minor(300000), occurredOn: ld('2027-01-10') }),
        ],
        categories: [food],
        versions: [],
        trackingStartedOn: ld('2026-06-01'),
        todayDate: today,
        proposedAmountMinor: null,
      }),
    );
    expect(result.completeMonthCount).toBe(8);
    expect(result.early).toBe(false);
    expect(result.months.map((row) => row.monthKey)).toEqual([mk(202701), mk(202612), mk(202611)]);
    expect(result.months.map((row) => row.actual)).toEqual([300000, 200000, 100000]);
    expect(result.median).toEqual({ numerator: 200000, denominator: 1 });
  });

  it('counts zero actual months in the median', () => {
    const three = expectOkValue(
      computeAdvice({
        target: OVERALL_TARGET,
        entries: [
          entry({ id: 'dec', amountMinor: minor(200000), occurredOn: ld('2026-12-10') }),
          entry({ id: 'jan', amountMinor: minor(100000), occurredOn: ld('2027-01-10') }),
        ],
        categories: [food],
        versions: [],
        trackingStartedOn: ld('2026-11-01'),
        todayDate: today,
        proposedAmountMinor: null,
      }),
    );
    expect(three.months.map((row) => row.actual)).toEqual([100000, 200000, 0]);
    expect(three.median).toEqual({ numerator: 100000, denominator: 1 });

    const two = expectOkValue(
      computeAdvice({
        target: OVERALL_TARGET,
        entries: [entry({ id: 'jan', amountMinor: minor(100000), occurredOn: ld('2027-01-10') })],
        categories: [food],
        versions: [],
        trackingStartedOn: ld('2026-12-01'),
        todayDate: today,
        proposedAmountMinor: null,
      }),
    );
    expect(two.months.map((row) => row.actual)).toEqual([100000, 0]);
    expect(two.median).toEqual({ numerator: 100000, denominator: 2 });
    expect(two.medianRoundedRupees).toBe(500);
    expect(two.suggestedAmountMinor).toBe(50000);
  });

  it('reports no_spending when the median is zero', () => {
    const three = expectOkValue(
      computeAdvice({
        target: OVERALL_TARGET,
        entries: [],
        categories: [food],
        versions: [],
        trackingStartedOn: ld('2026-11-01'),
        todayDate: today,
        proposedAmountMinor: minor(100000),
      }),
    );
    expect(three).toMatchObject({
      status: 'no_spending',
      early: false,
      completeMonthCount: 3,
      median: { numerator: 0, denominator: 1 },
      medianRoundedRupees: 0,
      suggestedAmountMinor: null,
      label: null,
      tightPercent: null,
      cushionRupees: null,
      cushionMinor: null,
    });
    expect(three.months).toHaveLength(3);
    const two = expectOkValue(
      computeAdvice({
        target: OVERALL_TARGET,
        entries: [],
        categories: [food],
        versions: [],
        trackingStartedOn: ld('2026-12-01'),
        todayDate: today,
        proposedAmountMinor: null,
      }),
    );
    expect(two).toMatchObject({
      status: 'no_spending',
      early: true,
      median: { numerator: 0, denominator: 2 },
    });
    expect(classifyAgainstMedian({ numerator: 0, denominator: 1 }, minor(1000))).toEqual({
      label: null,
      tightPercent: null,
      cushionRupees: null,
      cushionMinor: null,
    });
    expect(suggestAmountForMedian({ numerator: 0, denominator: 1 })).toBeNull();
  });

  it('rounds tight percent half-up and roomy cushion half-up with a minimum Rs 1', () => {
    expect(classifyAgainstMedian({ numerator: 200, denominator: 1 }, minor(179))).toMatchObject({
      label: 'tight',
      tightPercent: 11,
    });
    expect(classifyAgainstMedian({ numerator: 200, denominator: 1 }, minor(180))).toMatchObject({
      label: 'usual',
    });
    expect(classifyAgainstMedian({ numerator: 1, denominator: 1 }, minor(2))).toEqual({
      label: 'roomy',
      tightPercent: null,
      cushionRupees: 1,
      cushionMinor: 100,
    });
    expect(classifyAgainstMedian({ numerator: 1000, denominator: 1 }, minor(1250))).toEqual({
      label: 'roomy',
      tightPercent: null,
      cushionRupees: 3,
      cushionMinor: 300,
    });
    expect(classifyAgainstMedian({ numerator: 1000, denominator: 1 }, minor(1249))).toMatchObject({
      cushionRupees: 2,
    });
  });

  it('rounds the displayed median to the nearest rupee half-up', () => {
    expect(roundMedianToRupees({ numerator: 125050, denominator: 1 })).toBe(1251);
    expect(roundMedianToRupees({ numerator: 125049, denominator: 1 })).toBe(1250);
    expect(roundMedianToRupees({ numerator: 125000, denominator: 1 })).toBe(1250);
    expect(roundMedianToRupees({ numerator: 50, denominator: 1 })).toBe(1);
    expect(roundMedianToRupees({ numerator: 49, denominator: 1 })).toBe(0);
    expect(roundMedianToRupees({ numerator: 950000, denominator: 1 })).toBe(9500);
  });

  it('suggests amounts rounded half-up below and at the Rs 1,000 boundary with a Rs 10 minimum', () => {
    expect(suggestAmountForMedian({ numerator: 99999, denominator: 1 })).toBe(100000);
    expect(suggestAmountForMedian({ numerator: 100000, denominator: 1 })).toBe(100000);
    expect(suggestAmountForMedian({ numerator: 104999, denominator: 1 })).toBe(100000);
    expect(suggestAmountForMedian({ numerator: 105000, denominator: 1 })).toBe(110000);
    expect(suggestAmountForMedian({ numerator: 1, denominator: 1 })).toBe(1000);
    expect(suggestAmountForMedian({ numerator: 499, denominator: 1 })).toBe(1000);
    expect(suggestAmountForMedian({ numerator: 500, denominator: 1 })).toBe(1000);
    expect(suggestAmountForMedian({ numerator: 1499, denominator: 1 })).toBe(1000);
    expect(suggestAmountForMedian({ numerator: 1500, denominator: 1 })).toBe(2000);
    expect(suggestAmountForMedian({ numerator: 125000, denominator: 1 })).toBe(130000);
  });

  it('excludes a category partial month using category createdOn', () => {
    const midMonthCategory = category({
      id: 'cafe',
      name: 'Cafe',
      nameKey: 'cafe',
      iconKey: 'coffee',
      colorKey: 'brown',
      createdOn: ld('2026-12-15'),
    });
    const result = expectOkValue(
      computeAdvice({
        target: categoryTarget(midMonthCategory.id),
        entries: [
          entry({
            id: 'nov',
            categoryId: 'cafe',
            amountMinor: minor(999999),
            occurredOn: ld('2026-11-10'),
          }),
          entry({
            id: 'dec',
            categoryId: 'cafe',
            amountMinor: minor(888888),
            occurredOn: ld('2026-12-20'),
          }),
          entry({
            id: 'jan',
            categoryId: 'cafe',
            amountMinor: minor(100000),
            occurredOn: ld('2027-01-10'),
          }),
          entry({
            id: 'feb',
            categoryId: 'cafe',
            amountMinor: minor(200000),
            occurredOn: ld('2027-02-10'),
          }),
        ],
        categories: [midMonthCategory],
        versions: [],
        trackingStartedOn: ld('2026-11-01'),
        todayDate: ld('2027-03-15'),
        proposedAmountMinor: null,
      }),
    );
    expect(result.completeMonthCount).toBe(2);
    expect(result.early).toBe(true);
    expect(result.months.map((row) => row.monthKey)).toEqual([mk(202702), mk(202701)]);
    expect(result.months.map((row) => row.actual)).toEqual([200000, 100000]);
    expect(result.median).toEqual({ numerator: 300000, denominator: 2 });
    expect(result.medianRoundedRupees).toBe(1500);
  });

  it('resolves archived expense categories for read-only advice and history', () => {
    const archived = category({
      id: 'archived_food',
      name: 'Archived Food',
      nameKey: 'archived food',
      isArchived: true,
      archivedAt: TS,
      createdOn: ld('2026-10-01'),
    });
    const entries = [
      entry({
        id: 'a1',
        categoryId: archived.id,
        amountMinor: minor(100000),
        occurredOn: ld('2026-12-10'),
      }),
      entry({
        id: 'a2',
        categoryId: archived.id,
        amountMinor: minor(200000),
        occurredOn: ld('2027-01-10'),
      }),
    ];
    const advice = expectOkValue(
      computeAdvice({
        target: categoryTarget(archived.id),
        entries,
        categories: [archived],
        versions: [categoryVersion('v', archived.id, 202612, 150000)],
        trackingStartedOn: ld('2026-10-01'),
        todayDate: today,
        proposedAmountMinor: minor(150000),
      }),
    );
    expect(advice.median).toEqual({ numerator: 100000, denominator: 1 });
    expect(advice.months.map((row) => row.monthKey)).toEqual([mk(202701), mk(202612), mk(202611)]);
    expect(advice.months[1]?.budget).toBe(150000);
    const history = expectOkValue(
      buildBudgetHistoryRows({
        target: categoryTarget(archived.id),
        entries,
        categories: [archived],
        versions: [categoryVersion('v', archived.id, 202612, 150000)],
        trackingStartedOn: ld('2026-10-01'),
        todayDate: today,
      }),
    );
    expect(history.historyStartOn).toBe(ld('2026-10-01'));
    expect(history.months.map((row) => row.monthKey)).toEqual([
      mk(202701),
      mk(202612),
      mk(202611),
      mk(202610),
    ]);
  });

  it('includes all expenses for overall scope and ignores income', () => {
    const result = expectOkValue(
      computeAdvice({
        target: OVERALL_TARGET,
        entries: [
          entry({
            id: 'food',
            categoryId: food.id,
            amountMinor: minor(100000),
            occurredOn: ld('2026-12-10'),
          }),
          entry({
            id: 'transport',
            categoryId: transport.id,
            amountMinor: minor(50000),
            occurredOn: ld('2026-12-11'),
          }),
          entry({
            id: 'income',
            kind: 'income',
            categoryId: salary.id,
            amountMinor: minor(999999),
            occurredOn: ld('2026-12-12'),
          }),
        ],
        categories: [food, transport, salary],
        versions: [],
        trackingStartedOn: ld('2026-11-01'),
        todayDate: today,
        proposedAmountMinor: null,
      }),
    );
    const dec = result.months.find((row) => row.monthKey === mk(202612));
    expect(dec?.actual).toBe(150000);
  });

  it('rejects missing or income category targets', () => {
    const base = {
      entries: [],
      categories: [food, salary],
      versions: [],
      trackingStartedOn: ld('2026-11-01'),
      todayDate: today,
      proposedAmountMinor: null,
    };
    expect(
      expectErrValue(computeAdvice({ ...base, target: categoryTarget('missing') })),
    ).toMatchObject({ code: 'category_not_found' });
    expect(
      expectErrValue(computeAdvice({ ...base, target: categoryTarget(salary.id) })),
    ).toMatchObject({ code: 'kind_mismatch' });
  });
});

describe('Budget history rows and scopes', () => {
  const today = ld('2027-02-15');
  const tracking = ld('2026-01-01');

  it('returns the newest six complete months with rows and excludes the current month', () => {
    const entries = [
      entry({ id: 'dec', amountMinor: minor(100000), occurredOn: ld('2026-12-10') }),
      entry({ id: 'jan', amountMinor: minor(300000), occurredOn: ld('2027-01-10') }),
    ];
    const versions = [
      overallVersion('v-dec', 202612, 150000),
      overallVersion('v-jan', 202701, 300000),
      overallVersion('v-feb', 202702, 999999),
    ];
    const result = expectOkValue(
      buildBudgetHistoryRows({
        target: OVERALL_TARGET,
        entries,
        categories: [food],
        versions,
        trackingStartedOn: tracking,
        todayDate: today,
      }),
    );
    expect(result.historyStartOn).toBe(tracking);
    expect(result.months.map((row) => row.monthKey)).toEqual([
      mk(202701),
      mk(202612),
      mk(202611),
      mk(202610),
      mk(202609),
      mk(202608),
    ]);
    expect(result.months[0]).toMatchObject({ actual: 300000, budget: 300000, status: 'on_budget' });
    expect(result.months[1]).toMatchObject({ actual: 100000, budget: 150000, status: 'under' });
    expect(result.months[2]?.status).toBe('no_budget');
  });

  it('starts category history at the later category createdOn', () => {
    const late = category({
      id: 'late',
      name: 'Late',
      nameKey: 'late',
      createdOn: ld('2026-11-15'),
    });
    const result = expectOkValue(
      buildBudgetHistoryRows({
        target: categoryTarget(late.id),
        entries: [],
        categories: [late],
        versions: [],
        trackingStartedOn: ld('2026-09-01'),
        todayDate: today,
      }),
    );
    expect(result.historyStartOn).toBe(ld('2026-11-15'));
    expect(result.months.map((row) => row.monthKey)).toEqual([mk(202701), mk(202612)]);
  });

  it('returns empty history when no complete tracked months exist and validates targets', () => {
    const empty = expectOkValue(
      buildBudgetHistoryRows({
        target: OVERALL_TARGET,
        entries: [],
        categories: [food],
        versions: [],
        trackingStartedOn: ld('2027-02-01'),
        todayDate: today,
      }),
    );
    expect(empty.months).toEqual([]);
    expect(
      expectErrValue(
        buildBudgetHistoryRows({
          target: categoryTarget(salary.id),
          entries: [],
          categories: [salary],
          versions: [],
          trackingStartedOn: tracking,
          todayDate: today,
        }),
      ),
    ).toMatchObject({ code: 'kind_mismatch' });
    expect(
      expectErrValue(
        buildBudgetHistoryRows({
          target: categoryTarget('missing'),
          entries: [],
          categories: [food],
          versions: [],
          trackingStartedOn: tracking,
          todayDate: today,
        }),
      ),
    ).toMatchObject({ code: 'category_not_found' });
  });

  it('builds history scopes for used expense categories ordered active then archived', () => {
    const activeFood = category({ id: 'food', sortOrder: 0 });
    const activeTransport = category({
      id: 'transport',
      name: 'Transport',
      nameKey: 'transport',
      sortOrder: 2,
    });
    const unused = category({
      id: 'unused',
      name: 'Unused',
      nameKey: 'unused',
      sortOrder: 1,
    });
    const activeHealth = category({
      id: 'health',
      name: 'Health',
      nameKey: 'health',
      sortOrder: 5,
    });
    const archivedZeta = category({
      id: 'zeta',
      name: 'Zeta',
      nameKey: 'zeta',
      sortOrder: 0,
      isArchived: true,
      archivedAt: TS,
    });
    const archivedAlpha = category({
      id: 'alpha',
      name: 'Alpha',
      nameKey: 'alpha',
      sortOrder: 1,
      isArchived: true,
      archivedAt: '2026-11-01T00:00:00.000Z',
    });
    const incomeUsed = category({
      id: 'salary',
      kind: 'income',
      name: 'Salary',
      nameKey: 'salary',
      iconKey: 'briefcase',
      colorKey: 'blue',
    });
    const scopes = buildBudgetHistoryScopes({
      categories: [
        activeFood,
        activeTransport,
        unused,
        activeHealth,
        archivedZeta,
        archivedAlpha,
        incomeUsed,
      ],
      entries: [
        entry({ id: 'e1', categoryId: 'transport', amountMinor: minor(1000) }),
        entry({ id: 'e2', categoryId: 'zeta', amountMinor: minor(1000) }),
        entry({
          id: 'e3',
          kind: 'income',
          categoryId: 'salary',
          amountMinor: minor(1000),
        }),
      ],
      versions: [
        categoryVersion('v1', 'food', 202612, 1000),
        categoryVersion('v2', 'health', 202612, null),
        categoryVersion('v3', 'alpha', 202612, 1000),
        overallVersion('o1', 202612, 5000),
      ],
    });
    expect(scopes.map((scope) => scope.targetKey)).toEqual([
      'overall',
      'food',
      'transport',
      'health',
      'alpha',
      'zeta',
    ]);
    expect(scopes[0]).toEqual({ target: OVERALL_TARGET, targetKey: 'overall', category: null });
    expect(scopes[1]?.target).toEqual(categoryTarget('food'));
    expect(scopes[1]?.category).toBe(activeFood);
    expect(buildBudgetHistoryScopes({ categories: [], entries: [], versions: [] })).toEqual([
      { target: OVERALL_TARGET, targetKey: 'overall', category: null },
    ]);
  });

  it('breaks history scope sort ties by nameKey and id', () => {
    const a1 = category({ id: 'a1', name: 'Alpha', nameKey: 'alpha', sortOrder: 0 });
    const a2 = category({ id: 'a2', name: 'Alpha', nameKey: 'alpha', sortOrder: 0 });
    const b = category({ id: 'b', name: 'Beta', nameKey: 'beta', sortOrder: 0 });
    const scopes = buildBudgetHistoryScopes({
      categories: [b, a2, a1],
      entries: [
        entry({ id: 'e1', categoryId: 'a1' }),
        entry({ id: 'e2', categoryId: 'a2' }),
        entry({ id: 'e3', categoryId: 'b' }),
      ],
      versions: [],
    });
    expect(scopes.map((scope) => scope.targetKey)).toEqual(['overall', 'a1', 'a2', 'b']);
    const archived1 = category({
      id: 'z1',
      name: 'Same',
      nameKey: 'same',
      isArchived: true,
      archivedAt: TS,
    });
    const archived2 = category({
      id: 'z2',
      name: 'Same',
      nameKey: 'same',
      isArchived: true,
      archivedAt: TS,
    });
    const archivedScopes = buildBudgetHistoryScopes({
      categories: [archived2, archived1],
      entries: [entry({ id: 'e1', categoryId: 'z1' }), entry({ id: 'e2', categoryId: 'z2' })],
      versions: [],
    });
    expect(archivedScopes.map((scope) => scope.targetKey)).toEqual(['overall', 'z1', 'z2']);
  });

  it('sorts budget versions deterministically for export', () => {
    const versions: BudgetVersion[] = [
      categoryVersion('cb-dec', 'cat_b', 202612, 100),
      overallVersion('o-jan-b', 202701, 100),
      categoryVersion('ca-jan', 'cat_a', 202701, 100),
      overallVersion('o-jan-a', 202701, 100),
      categoryVersion('cb-jan', 'cat_b', 202601, 100),
      overallVersion('o-jun', 202601, 100),
    ];
    expect(sortBudgetVersionsForExport(versions).map((version) => version.id)).toEqual([
      'o-jun',
      'o-jan-a',
      'o-jan-b',
      'ca-jan',
      'cb-jan',
      'cb-dec',
    ]);
    expect(sortBudgetVersionsForExport([])).toEqual([]);
  });
});
