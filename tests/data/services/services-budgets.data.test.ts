import { evaluateBudgetAdvice, evaluateCategorySumWarning } from '@/services/budget-service';
import { getCurrentBudgets } from '@/db/repositories/budgets-repo';
import type { BudgetAdvice } from '@/domain/budgets';
import { parseMonthKey } from '@/domain/dates';
import type { MinorUnits } from '@/domain/money';
import { IncidentCode } from '@/domain/errors';
import {
  createServiceEnv,
  serviceFailure,
  serviceValidation,
  type ServiceTestEnvironment,
} from './helpers';

const FOOD = 'preset_expense_food_drink';
const GROCERIES = 'preset_expense_groceries';
const TRANSPORT = 'preset_expense_transport';
const SALARY = 'preset_income_salary';

function rawValues(env: ServiceTestEnvironment, sql: string): unknown[][] {
  const result = env.raw.exec(sql);
  return result[0]?.values ?? [];
}

async function onboard(env: ServiceTestEnvironment, iso: string): Promise<void> {
  env.clock.setNow(iso);
  const result = await env.services.settings.completeOnboarding({
    themeMode: 'system',
    reminderEnabled: true,
    reminderHour: 21,
    reminderMinute: 0,
  });
  if (!result.ok) throw new Error('expected onboarding');
}

async function addExpense(
  env: ServiceTestEnvironment,
  categoryId: string,
  amountMinor: number,
  occurredOn: string,
): Promise<void> {
  const result = await env.services.entries.createEntry({
    kind: 'expense',
    amountMinor,
    categoryId,
    note: null,
    occurredOn,
  });
  if (!result.ok) throw new Error('expected expense entry');
}

function insertBudgetVersion(
  env: ServiceTestEnvironment,
  input: {
    readonly id: string;
    readonly scope: 'overall' | 'category';
    readonly categoryId: string | null;
    readonly month: number;
    readonly amountMinor: number | null;
  },
): void {
  const targetKey = input.scope === 'overall' ? 'overall' : input.categoryId;
  env.raw.run(
    `INSERT INTO budget_versions
      (id, target_key, scope, category_id, effective_from_month, amount_minor, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '2030-01-01T10:00:00.000Z', '2030-01-01T10:00:00.000Z')`,
    [input.id, targetKey, input.scope, input.categoryId, input.month, input.amountMinor],
  );
}

describe('budget service (data, sql.js)', () => {
  let env: ServiceTestEnvironment;

  beforeEach(async () => {
    env = await createServiceEnv();
  });

  afterEach(() => {
    env.close();
  });

  it('returns an empty This month view with all active category options', async () => {
    const result = await env.services.budgets.getThisMonthView({ source: 'budgets' });
    if (!result.ok) throw new Error('expected this month view');
    expect(result.value).toMatchObject({
      localDate: '2030-01-01',
      monthKey: 203001,
      overallSpent: 0,
      overall: null,
      categoryRows: [],
      categorySum: 0,
      categorySumOverBy: null,
      hasAnyBudget: false,
    });
    expect(result.value.activeExpenseCategories).toHaveLength(13);
    expect(result.value.availableCategoryOptions).toHaveLength(13);
    expect(
      result.value.activeExpenseCategories.every((category) => category.kind === 'expense'),
    ).toBe(true);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(logs.traces[0]).toMatchObject({
      operation: 'db.query',
      outcome: 'ok',
      context: { source: 'budgets', phase: 'query' },
    });
  });

  it('computes spent/budget/remaining/over rows, sum warning, and available category options', async () => {
    env.clock.setNow('2030-01-10T10:00:00.000Z');
    await addExpense(env, FOOD, 25_000, '2030-01-05');
    await addExpense(env, TRANSPORT, 5_000, '2030-01-06');
    const income = await env.services.entries.createEntry({
      kind: 'income',
      amountMinor: 100_000,
      categoryId: SALARY,
      note: null,
      occurredOn: '2030-01-07',
    });
    if (!income.ok) throw new Error('expected income');

    const setOverall = await env.services.budgets.setBudget({
      target: { scope: 'overall' },
      amountMinor: 30_000,
    });
    if (!setOverall.ok) throw new Error('expected overall budget');
    const setFood = await env.services.budgets.setBudget({
      target: { scope: 'category', categoryId: FOOD },
      amountMinor: 20_000,
    });
    if (!setFood.ok) throw new Error('expected food budget');

    const view = await env.services.budgets.getThisMonthView();
    if (!view.ok) throw new Error('expected this month view');
    expect(view.value.overallSpent).toBe(30_000);
    expect(view.value.overall).toEqual({
      category: null,
      spent: 30_000,
      budget: 30_000,
      remainingMinor: 0,
      overMinor: null,
    });
    expect(view.value.categoryRows).toHaveLength(1);
    expect(view.value.categoryRows[0]).toMatchObject({
      category: { id: FOOD },
      spent: 25_000,
      budget: 20_000,
      remainingMinor: null,
      overMinor: 5_000,
    });
    expect(view.value.categorySum).toBe(20_000);
    expect(view.value.categorySumOverBy).toBeNull();
    expect(view.value.hasAnyBudget).toBe(true);
    expect(view.value.availableCategoryOptions.map((category) => category.id)).not.toContain(FOOD);
    expect(view.value.availableCategoryOptions).toHaveLength(12);

    // Lower overall budget below category sum to trigger warning; overall overspends.
    const lowered = await env.services.budgets.setBudget({
      target: { scope: 'overall' },
      amountMinor: 15_000,
    });
    if (!lowered.ok) throw new Error('expected lowered overall budget');
    const overView = await env.services.budgets.getThisMonthView();
    if (!overView.ok) throw new Error('expected over view');
    expect(overView.value.overall).toMatchObject({
      spent: 30_000,
      budget: 15_000,
      remainingMinor: null,
      overMinor: 15_000,
    });
    expect(overView.value.categorySumOverBy).toBe(5_000);

    // Archived category disappears from options and budget rows.
    if (!(await env.services.categories.archiveCategory(GROCERIES)).ok) {
      throw new Error('expected archive');
    }
    const afterArchive = await env.services.budgets.getThisMonthView();
    if (!afterArchive.ok) throw new Error('expected view after archive');
    expect(afterArchive.value.activeExpenseCategories.map((category) => category.id)).not.toContain(
      GROCERIES,
    );
    expect(afterArchive.value.activeExpenseCategories).toHaveLength(12);
  });

  it('validates budget targets and amounts as outcomes without incidents', async () => {
    const incomeTarget = await env.services.budgets.setBudget({
      target: { scope: 'category', categoryId: SALARY },
      amountMinor: 10_000,
    });
    expect(serviceValidation(incomeTarget)).toMatchObject({
      code: 'kind_mismatch',
      field: 'categoryId',
    });

    const missingTarget = await env.services.budgets.setBudget({
      target: { scope: 'category', categoryId: '00000000-0000-4000-8000-00000000ffff' },
      amountMinor: 10_000,
    });
    expect(serviceValidation(missingTarget)).toMatchObject({ code: 'category_not_found' });

    const zeroAmount = await env.services.budgets.setBudget({
      target: { scope: 'overall' },
      amountMinor: 0,
    });
    expect(serviceValidation(zeroAmount)).toMatchObject({
      code: 'amount_invalid',
      field: 'amountMinor',
    });

    if (!(await env.services.categories.archiveCategory(GROCERIES)).ok) {
      throw new Error('expected archive');
    }
    const archivedTarget = await env.services.budgets.setBudget({
      target: { scope: 'category', categoryId: GROCERIES },
      amountMinor: 10_000,
    });
    expect(serviceValidation(archivedTarget)).toMatchObject({
      code: 'category_archived',
      field: 'categoryId',
    });

    const removeIncome = await env.services.budgets.removeBudget({
      target: { scope: 'category', categoryId: SALARY },
    });
    expect(serviceValidation(removeIncome)).toMatchObject({ code: 'kind_mismatch' });

    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('sets budgets current-month onward, deletes future versions, removes idempotently, and preserves past months', async () => {
    env.clock.setNow('2030-01-15T10:00:00.000Z');
    const jan = await env.services.budgets.setBudget({
      target: { scope: 'overall' },
      amountMinor: 50_000,
    });
    if (!jan.ok) throw new Error('expected january budget');
    insertBudgetVersion(env, {
      id: '00000000-0000-4000-8000-00000000b004',
      scope: 'overall',
      categoryId: null,
      month: 203004,
      amountMinor: 99_999,
    });

    env.clock.setNow('2030-02-10T10:00:00.000Z');
    const feb = await env.services.budgets.setBudget({
      target: { scope: 'overall' },
      amountMinor: 60_000,
    });
    if (!feb.ok) throw new Error('expected february budget');
    expect(
      rawValues(
        env,
        "SELECT effective_from_month, amount_minor FROM budget_versions WHERE target_key = 'overall' ORDER BY effective_from_month",
      ),
    ).toEqual([
      [203001, 50_000],
      [203002, 60_000],
    ]);

    const removed = await env.services.budgets.removeBudget({ target: { scope: 'overall' } });
    if (!removed.ok) throw new Error('expected remove');
    expect(removed.value.changed).toBe(true);
    expect(removed.value.version).toMatchObject({
      effectiveFromMonth: 203002,
      amountMinor: null,
    });
    expect(
      rawValues(
        env,
        "SELECT effective_from_month, amount_minor FROM budget_versions WHERE target_key = 'overall' ORDER BY effective_from_month",
      ),
    ).toEqual([
      [203001, 50_000],
      [203002, null],
    ]);

    const again = await env.services.budgets.removeBudget({ target: { scope: 'overall' } });
    if (!again.ok) throw new Error('expected idempotent remove');
    expect(again.value).toEqual({ changed: false, version: null });

    const view = await env.services.budgets.getThisMonthView();
    if (!view.ok) throw new Error('expected february view');
    expect(view.value.overall).toBeNull();

    // Removing in a later month when no version exists but an earlier budget
    // applies inserts a null version at that month.
    env.clock.setNow('2030-03-05T10:00:00.000Z');
    const marchSet = await env.services.budgets.setBudget({
      target: { scope: 'overall' },
      amountMinor: 70_000,
    });
    if (!marchSet.ok) throw new Error('expected march budget');
    env.clock.setNow('2030-04-05T10:00:00.000Z');
    const aprilRemove = await env.services.budgets.removeBudget({
      target: { scope: 'overall' },
    });
    if (!aprilRemove.ok) throw new Error('expected april remove');
    expect(aprilRemove.value.changed).toBe(true);
    expect(
      rawValues(
        env,
        "SELECT effective_from_month, amount_minor FROM budget_versions WHERE target_key = 'overall' ORDER BY effective_from_month",
      ),
    ).toEqual([
      [203001, 50_000],
      [203002, null],
      [203003, 70_000],
      [203004, null],
    ]);

    // No future and current effective null => idempotent no-op.
    env.clock.setNow('2030-04-06T10:00:00.000Z');
    const noOp = await env.services.budgets.removeBudget({ target: { scope: 'overall' } });
    if (!noOp.ok) throw new Error('expected no-op remove');
    expect(noOp.value.changed).toBe(false);

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.filter((trace) => trace.operation === 'budget.set' && trace.outcome === 'ok'),
    ).toHaveLength(3);
    expect(
      logs.traces.filter((trace) => trace.operation === 'budget.remove' && trace.outcome === 'ok')
        .length,
    ).toBeGreaterThanOrEqual(3);
  });

  it('returns insufficient editor data when there are fewer than two complete tracked months', async () => {
    const view = await env.services.budgets.getBudgetEditorView({
      target: { scope: 'overall' },
    });
    if (!view.ok) throw new Error('expected editor view');
    expect(view.value).toMatchObject({
      targetKey: 'overall',
      category: null,
      currentMonth: 203001,
      currentAmountMinor: null,
      categorySumMinor: 0,
    });
    expect(view.value.advice).toMatchObject({
      status: 'insufficient',
      early: false,
      completeMonthCount: 0,
      months: [],
      median: null,
      suggestedAmountMinor: null,
    });
    const evaluated = evaluateBudgetAdvice(view.value.advice, 10_000 as MinorUnits);
    expect(evaluated).toEqual(view.value.advice);
    expect(evaluateCategorySumWarning(null, 10_000 as MinorUnits)).toBeNull();
    expect(evaluateCategorySumWarning(20_000 as MinorUnits, null)).toBeNull();
    expect(evaluateCategorySumWarning(20_000 as MinorUnits, 20_000 as MinorUnits)).toBeNull();
    expect(evaluateCategorySumWarning(20_000 as MinorUnits, 30_000 as MinorUnits)).toBeNull();
    expect(evaluateCategorySumWarning(20_000 as MinorUnits, 10_000 as MinorUnits)).toBe(10_000);
    const absentMedian: BudgetAdvice = {
      ...view.value.advice,
      status: 'awaiting_amount',
      median: null,
    };
    expect(evaluateBudgetAdvice(absentMedian, 10_000 as MinorUnits)).toEqual(absentMedian);
  });

  it('builds a full three-month advice window with past month rows and live evaluation', async () => {
    await onboard(env, '2030-01-01T10:00:00.000Z');
    env.clock.setNow('2030-01-15T10:00:00.000Z');
    if (
      !(
        await env.services.budgets.setBudget({
          target: { scope: 'category', categoryId: FOOD },
          amountMinor: 900_000,
        })
      ).ok
    ) {
      throw new Error('expected january food budget');
    }
    await addExpense(env, FOOD, 800_000, '2030-01-10');

    env.clock.setNow('2030-02-15T10:00:00.000Z');
    if (
      !(
        await env.services.budgets.setBudget({
          target: { scope: 'category', categoryId: FOOD },
          amountMinor: 1_000_000,
        })
      ).ok
    ) {
      throw new Error('expected february food budget');
    }
    await addExpense(env, FOOD, 950_000, '2030-02-10');

    env.clock.setNow('2030-03-15T10:00:00.000Z');
    await addExpense(env, FOOD, 1_200_000, '2030-03-10');

    env.clock.setNow('2030-04-15T10:00:00.000Z');
    if (
      !(
        await env.services.budgets.setBudget({
          target: { scope: 'category', categoryId: TRANSPORT },
          amountMinor: 100_000,
        })
      ).ok
    ) {
      throw new Error('expected transport budget');
    }

    const foodView = await env.services.budgets.getBudgetEditorView({
      target: { scope: 'category', categoryId: FOOD },
    });
    if (!foodView.ok) throw new Error('expected food editor view');
    expect(foodView.value).toMatchObject({
      targetKey: FOOD,
      category: { id: FOOD },
      currentMonth: 203004,
      currentAmountMinor: 1_000_000,
      categorySumMinor: null,
    });
    expect(foodView.value.advice).toMatchObject({
      status: 'awaiting_amount',
      early: false,
      completeMonthCount: 3,
      median: { numerator: 950_000, denominator: 1 },
      medianRoundedRupees: 9_500,
      suggestedAmountMinor: 950_000,
      label: null,
    });
    expect(
      foodView.value.advice.months.map((row) => ({
        monthKey: row.monthKey,
        actual: row.actual,
        budget: row.budget,
        status: row.status,
        differenceMinor: row.differenceMinor,
      })),
    ).toEqual([
      {
        monthKey: 203003,
        actual: 1_200_000,
        budget: 1_000_000,
        status: 'over',
        differenceMinor: 200_000,
      },
      {
        monthKey: 203002,
        actual: 950_000,
        budget: 1_000_000,
        status: 'under',
        differenceMinor: 50_000,
      },
      {
        monthKey: 203001,
        actual: 800_000,
        budget: 900_000,
        status: 'under',
        differenceMinor: 100_000,
      },
    ]);

    const tight = evaluateBudgetAdvice(foodView.value.advice, 700_000 as MinorUnits);
    expect(tight).toMatchObject({ status: 'tight', label: 'tight', tightPercent: 26 });
    const usual = evaluateBudgetAdvice(foodView.value.advice, 900_000 as MinorUnits);
    expect(usual).toMatchObject({
      status: 'usual',
      label: 'usual',
      tightPercent: null,
      cushionRupees: null,
    });
    const roomy = evaluateBudgetAdvice(foodView.value.advice, 1_100_000 as MinorUnits);
    expect(roomy).toMatchObject({
      status: 'roomy',
      label: 'roomy',
      cushionRupees: 1_500,
      cushionMinor: 150_000,
    });
    const awaiting = evaluateBudgetAdvice(foodView.value.advice, null);
    expect(awaiting).toMatchObject({
      status: 'awaiting_amount',
      label: null,
      tightPercent: null,
      cushionRupees: null,
    });

    const overallView = await env.services.budgets.getBudgetEditorView({
      target: { scope: 'overall' },
    });
    if (!overallView.ok) throw new Error('expected overall editor view');
    expect(overallView.value).toMatchObject({
      targetKey: 'overall',
      category: null,
      currentAmountMinor: null,
      categorySumMinor: 1_100_000,
    });
    expect(overallView.value.advice.median).toEqual({ numerator: 950_000, denominator: 1 });
    expect(overallView.value.advice.completeMonthCount).toBe(3);

    // Invalid / non-expense targets are validation outcomes, not incidents.
    const incomeView = await env.services.budgets.getBudgetEditorView({
      target: { scope: 'category', categoryId: SALARY },
    });
    expect(serviceValidation(incomeView)).toMatchObject({ code: 'kind_mismatch' });
    const missingView = await env.services.budgets.getBudgetEditorView({
      target: { scope: 'category', categoryId: '00000000-0000-4000-8000-00000000ffff' },
    });
    expect(serviceValidation(missingView)).toMatchObject({ code: 'category_not_found' });
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('uses a two-month early estimate and a category scope start at its createdOn date', async () => {
    await onboard(env, '2030-01-01T10:00:00.000Z');
    env.clock.setNow('2030-03-15T10:00:00.000Z');
    await addExpense(env, FOOD, 100_000, '2030-01-10');
    await addExpense(env, FOOD, 150_000, '2030-02-10');

    const early = await env.services.budgets.getBudgetEditorView({
      target: { scope: 'category', categoryId: FOOD },
    });
    if (!early.ok) throw new Error('expected early editor view');
    expect(early.value.advice).toMatchObject({
      status: 'awaiting_amount',
      early: true,
      completeMonthCount: 2,
      median: { numerator: 250_000, denominator: 2 },
      medianRoundedRupees: 1_250,
      suggestedAmountMinor: 130_000,
    });
    expect(early.value.advice.months.map((row) => row.monthKey)).toEqual([203002, 203001]);

    // No-spending advice keeps median zero and no suggested amount.
    const noSpend = await env.services.budgets.getBudgetEditorView({
      target: { scope: 'category', categoryId: GROCERIES },
    });
    if (!noSpend.ok) throw new Error('expected no-spending view');
    expect(noSpend.value.advice).toMatchObject({
      status: 'no_spending',
      early: true,
      median: { numerator: 0, denominator: 2 },
      suggestedAmountMinor: null,
    });
    expect(evaluateBudgetAdvice(noSpend.value.advice, 10_000 as MinorUnits)).toEqual(
      noSpend.value.advice,
    );
    const zeroMedianAwaiting: BudgetAdvice = {
      ...noSpend.value.advice,
      status: 'awaiting_amount',
    };
    expect(evaluateBudgetAdvice(zeroMedianAwaiting, 10_000 as MinorUnits)).toMatchObject({
      status: 'awaiting_amount',
      label: null,
    });

    // Category created mid-month excludes that partial month from its scope.
    env.clock.setNow('2030-02-15T10:00:00.000Z');
    const custom = await env.services.categories.createCategory({
      kind: 'expense',
      name: 'Midmonth',
      iconKey: 'coffee',
      colorKey: 'brown',
    });
    if (!custom.ok) throw new Error('expected custom category');
    env.clock.setNow('2030-03-15T10:00:00.000Z');
    await addExpense(env, custom.value.id, 10_000, '2030-02-20');
    await addExpense(env, custom.value.id, 20_000, '2030-03-10');
    env.clock.setNow('2030-04-15T10:00:00.000Z');
    const customView = await env.services.budgets.getBudgetEditorView({
      target: { scope: 'category', categoryId: custom.value.id },
    });
    if (!customView.ok) throw new Error('expected custom editor view');
    expect(customView.value.advice).toMatchObject({
      status: 'insufficient',
      early: false,
      completeMonthCount: 1,
      months: [
        {
          monthKey: 203003,
          labelShort: 'Mar 2030',
          actual: 20_000,
          budget: null,
          status: 'no_budget',
          differenceMinor: null,
        },
      ],
    });
  });

  it('builds the History view with scopes, six-month rows, statuses, and the six-month note condition', async () => {
    await onboard(env, '2030-01-01T10:00:00.000Z');
    env.clock.setNow('2030-08-15T10:00:00.000Z');
    const monthly = [1_000_000, 900_000, 1_100_000, 1_000_000, 1_000_000, 1_000_000, 1_200_000];
    for (const [index, amount] of monthly.entries()) {
      const month = String(index + 1).padStart(2, '0');
      await addExpense(env, FOOD, amount, `2030-${month}-10`);
    }
    await addExpense(env, TRANSPORT, 50_000, '2030-01-11');
    await addExpense(env, GROCERIES, 20_000, '2030-01-12');
    if (!(await env.services.categories.archiveCategory(GROCERIES)).ok) {
      throw new Error('expected groceries archive');
    }
    insertBudgetVersion(env, {
      id: '00000000-0000-4000-8000-00000000c001',
      scope: 'category',
      categoryId: FOOD,
      month: 203001,
      amountMinor: 1_000_000,
    });
    insertBudgetVersion(env, {
      id: '00000000-0000-4000-8000-00000000c002',
      scope: 'overall',
      categoryId: null,
      month: 203001,
      amountMinor: 2_000_000,
    });

    const foodHistory = await env.services.budgets.getBudgetHistoryView({
      target: { scope: 'category', categoryId: FOOD },
    });
    if (!foodHistory.ok) throw new Error('expected food history');
    expect(foodHistory.value).toMatchObject({
      targetKey: FOOD,
      currentMonth: 203008,
      hasMoreThanSixMonths: true,
      totalCompleteMonthCount: 7,
    });
    expect(foodHistory.value.scopes.map((scope) => scope.targetKey)).toEqual([
      'overall',
      FOOD,
      TRANSPORT,
      GROCERIES,
    ]);
    expect(foodHistory.value.months).toHaveLength(6);
    expect(foodHistory.value.months.map((row) => row.monthKey)).toEqual([
      203007, 203006, 203005, 203004, 203003, 203002,
    ]);
    expect(foodHistory.value.months[0]).toMatchObject({
      labelLong: 'July 2030',
      actual: 1_200_000,
      budget: 1_000_000,
      status: 'over',
      differenceMinor: 200_000,
    });
    expect(foodHistory.value.months[1]).toMatchObject({
      actual: 1_000_000,
      budget: 1_000_000,
      status: 'on_budget',
      differenceMinor: 0,
    });
    expect(foodHistory.value.months[4]).toMatchObject({
      monthKey: 203003,
      actual: 1_100_000,
      status: 'over',
      differenceMinor: 100_000,
    });
    expect(foodHistory.value.months[5]).toMatchObject({
      monthKey: 203002,
      actual: 900_000,
      status: 'under',
      differenceMinor: 100_000,
    });

    const overallHistory = await env.services.budgets.getBudgetHistoryView({
      target: { scope: 'overall' },
    });
    if (!overallHistory.ok) throw new Error('expected overall history');
    expect(overallHistory.value.scopes).toHaveLength(4);
    expect(overallHistory.value.months[0]).toMatchObject({
      monthKey: 203007,
      actual: 1_200_000,
      budget: 2_000_000,
      status: 'under',
    });

    const archivedHistory = await env.services.budgets.getBudgetHistoryView({
      target: { scope: 'category', categoryId: GROCERIES },
    });
    if (!archivedHistory.ok) throw new Error('expected archived history');
    expect(archivedHistory.value.months).toHaveLength(6);
    expect(archivedHistory.value.months.every((row) => row.status === 'no_budget')).toBe(true);

    const incomeHistory = await env.services.budgets.getBudgetHistoryView({
      target: { scope: 'category', categoryId: SALARY },
    });
    expect(serviceValidation(incomeHistory)).toMatchObject({ code: 'kind_mismatch' });
    const missingHistory = await env.services.budgets.getBudgetHistoryView({
      target: { scope: 'category', categoryId: '00000000-0000-4000-8000-00000000ffff' },
    });
    expect(serviceValidation(missingHistory)).toMatchObject({ code: 'category_not_found' });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.some((trace) => trace.operation === 'db.query' && trace.outcome === 'ok'),
    ).toBe(true);
  });

  it('returns an empty History view with only the Overall scope when no complete months exist', async () => {
    const history = await env.services.budgets.getBudgetHistoryView({
      target: { scope: 'overall' },
    });
    if (!history.ok) throw new Error('expected history');
    expect(history.value).toMatchObject({
      targetKey: 'overall',
      currentMonth: 203001,
      months: [],
      hasMoreThanSixMonths: false,
      totalCompleteMonthCount: 0,
    });
    expect(history.value.scopes.map((scope) => scope.targetKey)).toEqual(['overall']);
  });

  it('shows a budgeted category with no spending and maps read failures at each View query step', async () => {
    const budget = await env.services.budgets.setBudget({
      target: { scope: 'category', categoryId: GROCERIES },
      amountMinor: 10_000,
    });
    if (!budget.ok) throw new Error('expected groceries budget');
    const view = await env.services.budgets.getThisMonthView();
    if (!view.ok) throw new Error('expected view');
    expect(view.value.overall).toBeNull();
    expect(view.value.hasAnyBudget).toBe(true);
    expect(view.value.categoryRows).toHaveLength(1);
    expect(view.value.categoryRows[0]).toMatchObject({
      spent: 0,
      budget: 10_000,
      remainingMinor: 10_000,
      overMinor: null,
    });
    expect(view.value.categoryRows[0]?.category.id).toBe(GROCERIES);
    expect(view.value.availableCategoryOptions.map((category) => category.id)).toContain(FOOD);

    env.failNextQuery();
    expect(serviceFailure(await env.services.budgets.getThisMonthView())).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
    });
    // 1 overall budget query + 1 active-category query + 13 per-category budget queries.
    env.failQueryAfter(15);
    expect(serviceFailure(await env.services.budgets.getThisMonthView())).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
    });
    env.failQueryAfter(16);
    expect(serviceFailure(await env.services.budgets.getThisMonthView())).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
    });
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(3);
    expect(logs.incidents.every((incident) => incident.code === IncidentCode.DB_QUERY_FAILED)).toBe(
      true,
    );
  });

  it('maps editor and history read failures at each query step to single incidents', async () => {
    await onboard(env, '2030-01-01T10:00:00.000Z');
    env.clock.setNow('2030-04-15T10:00:00.000Z');

    env.failNextQuery();
    expect(
      serviceFailure(
        await env.services.budgets.getBudgetEditorView({
          target: { scope: 'category', categoryId: FOOD },
        }),
      ),
    ).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED });
    env.failQueryAfter(1);
    expect(
      serviceFailure(
        await env.services.budgets.getBudgetEditorView({
          target: { scope: 'category', categoryId: FOOD },
        }),
      ),
    ).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED });
    env.failQueryAfter(2);
    expect(
      serviceFailure(
        await env.services.budgets.getBudgetEditorView({
          target: { scope: 'category', categoryId: FOOD },
        }),
      ),
    ).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED });
    env.failQueryAfter(3);
    expect(
      serviceFailure(
        await env.services.budgets.getBudgetEditorView({
          target: { scope: 'category', categoryId: FOOD },
        }),
      ),
    ).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED });
    // Overall editor: settings, entries range, target versions, then current budgets.
    env.failQueryAfter(3);
    expect(
      serviceFailure(
        await env.services.budgets.getBudgetEditorView({ target: { scope: 'overall' } }),
      ),
    ).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED });

    // History query order: settings (1), entries (2), versions (3), scopes (4).
    env.failNextQuery();
    expect(
      serviceFailure(
        await env.services.budgets.getBudgetHistoryView({ target: { scope: 'overall' } }),
      ),
    ).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED, operation: 'db.query' });
    env.failQueryAfter(1);
    expect(
      serviceFailure(
        await env.services.budgets.getBudgetHistoryView({ target: { scope: 'overall' } }),
      ),
    ).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED, operation: 'db.query' });
    env.failQueryAfter(3);
    expect(
      serviceFailure(
        await env.services.budgets.getBudgetHistoryView({ target: { scope: 'overall' } }),
      ),
    ).toMatchObject({ code: IncidentCode.DB_QUERY_FAILED, operation: 'db.query' });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(8);
    expect(logs.incidents.every((incident) => incident.code === IncidentCode.DB_QUERY_FAILED)).toBe(
      true,
    );
  });

  it('rolls back failed set/remove writes and maps read failures to single correlated incidents', async () => {
    env.clock.setNow('2030-01-15T10:00:00.000Z');
    const initial = await env.services.budgets.setBudget({
      target: { scope: 'overall' },
      amountMinor: 50_000,
    });
    if (!initial.ok) throw new Error('expected initial budget');
    env.clock.setNow('2030-02-10T10:00:00.000Z');
    insertBudgetVersion(env, {
      id: '00000000-0000-4000-8000-00000000d004',
      scope: 'overall',
      categoryId: null,
      month: 203004,
      amountMinor: 99_999,
    });
    env.raw.run(
      "CREATE TRIGGER abort_budget_insert BEFORE INSERT ON budget_versions BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;",
    );

    const setFailure = serviceFailure(
      await env.services.budgets.setBudget({
        target: { scope: 'overall' },
        amountMinor: 60_000,
      }),
    );
    expect(setFailure).toMatchObject({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'budget.set',
    });
    expect(
      rawValues(
        env,
        "SELECT effective_from_month, amount_minor FROM budget_versions WHERE target_key = 'overall' ORDER BY effective_from_month",
      ),
    ).toEqual([
      [203001, 50_000],
      [203004, 99_999],
    ]);
    const view = await env.services.budgets.getThisMonthView();
    if (!view.ok) throw new Error('expected view after failed set');
    expect(view.value.overall?.budget).toBe(50_000);

    env.raw.run('DROP TRIGGER abort_budget_insert');
    env.clock.setNow('2030-01-20T10:00:00.000Z');
    env.raw.run(
      "CREATE TRIGGER abort_budget_update BEFORE UPDATE ON budget_versions BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;",
    );
    const removeFailure = serviceFailure(
      await env.services.budgets.removeBudget({ target: { scope: 'overall' } }),
    );
    expect(removeFailure).toMatchObject({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'budget.remove',
    });
    expect(
      rawValues(
        env,
        "SELECT amount_minor FROM budget_versions WHERE target_key = 'overall' AND effective_from_month = 203001",
      ),
    ).toEqual([[50_000]]);

    let logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(2);
    expect(new Set(logs.incidents.map((incident) => incident.correlationId))).toEqual(
      new Set([removeFailure.correlationId, setFailure.correlationId]),
    );
    expect(logs.incidents.every((incident) => incident.code === IncidentCode.DB_WRITE_FAILED)).toBe(
      true,
    );

    env.failNextQuery();
    const readFailure = serviceFailure(await env.services.budgets.getThisMonthView());
    expect(readFailure).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
    });
    logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(3);
    expect(
      logs.incidents.find((incident) => incident.correlationId === readFailure.correlationId),
    ).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
    });
  });

  it('serves concurrent This month and editor reads after a write without overlapping transactions', async () => {
    await onboard(env, '2030-01-15T10:00:00.000Z');
    const setResult = await env.services.budgets.setBudget({
      target: { scope: 'overall' },
      amountMinor: 50_000,
    });
    if (!setResult.ok) throw new Error('expected budget set');

    const [monthResult, editorResult] = await Promise.all([
      env.services.budgets.getThisMonthView({ source: 'budgets' }),
      env.services.budgets.getBudgetEditorView({ target: { scope: 'overall' } }),
    ]);
    if (!monthResult.ok) throw new Error('expected This month view');
    if (!editorResult.ok) throw new Error('expected editor view');
    expect(monthResult.value.overall?.budget).toBe(50_000);
    expect(editorResult.value.currentAmountMinor).toBe(50_000);

    const month = parseMonthKey(203001);
    if (month === null) throw new Error('expected month key');
    const [first, second] = await Promise.all([
      getCurrentBudgets(env.db, { currentMonth: month }),
      getCurrentBudgets(env.db, { currentMonth: month }),
    ]);
    if (!first.ok) throw new Error('expected first concurrent budget read');
    if (!second.ok) throw new Error('expected second concurrent budget read');
    expect(first.value.overall).toBe(50_000);
    expect(second.value.overall).toBe(50_000);
  });
});
