import { Alert, type AlertButton } from 'react-native';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { en } from '@/copy/en';
import {
  budgetCategorySumWarningText,
  budgetEditorCategorySumWarningText,
  budgetNoSpendingBody,
  budgetRoomyBody,
  budgetTightBody,
  budgetTypicalText,
  budgetUsualBody,
  budgetUseTypicalA11yLabel,
  budgetUseTypicalText,
} from '@/copy/format';
import { colorsByTheme } from '@/design/tokens';
import {
  categoryTarget,
  type BudgetAdvice,
  type BudgetMonthRow,
  type BudgetMonthStatus,
  type BudgetTarget,
  type BudgetVersion,
} from '@/domain/budgets';
import type { Category } from '@/domain/categories';
import { parseMonthKey, type MonthKey } from '@/domain/dates';
import { IncidentCode, validationError } from '@/domain/errors';
import { formatMoney, formatPlainRupees, ZERO_MINOR, type MinorUnits } from '@/domain/money';
import { err, ok } from '@/domain/result';
import type { RemoveBudgetOutcome } from '@/db/repositories/budgets-repo';
import type {
  BudgetEditorInput,
  BudgetEditorView,
  BudgetHistoryQueryInput,
  BudgetHistoryView,
  BudgetService,
  CategoryBudgetRow,
  OverallBudgetRow,
  ReadBudgetOptions,
  RemoveBudgetServiceInput,
  SetBudgetServiceInput,
  ThisMonthBudgetsView,
} from '@/services/budget-service';
import type { ServiceResult } from '@/services/results';
import { BudgetsScreen } from '@/features/budgets';
import { createDeferred, makeAppFailure, renderWithProviders, styleOf } from '../../helpers/ui';
import { localDate, makeCategory, minor } from '../../helpers/domain';

const FOOD = makeCategory();
const GROCERIES = makeCategory({
  id: 'preset_expense_groceries',
  name: 'Groceries',
  nameKey: 'groceries',
  iconKey: 'shopping-basket',
  colorKey: 'green',
  sortOrder: 1,
});
const CAFE = makeCategory({
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  name: 'Cafe',
  nameKey: 'cafe',
  iconKey: 'coffee',
  colorKey: 'brown',
  sortOrder: 13,
});
const TRAVEL_ARCHIVED = makeCategory({
  id: 'preset_expense_travel',
  name: 'Travel',
  nameKey: 'travel',
  iconKey: 'plane',
  colorKey: 'sky',
  sortOrder: 11,
  isArchived: true,
  archivedAt: '2026-12-15T00:00:00.000Z',
  updatedAt: '2026-12-15T00:00:00.000Z',
});
const ALL_CATEGORIES: readonly Category[] = [FOOD, GROCERIES, CAFE, TRAVEL_ARCHIVED];

function monthKeyOf(value: number): MonthKey {
  const parsed = parseMonthKey(value);
  if (parsed === null) throw new Error(`invalid month key in test: ${String(value)}`);
  return parsed;
}

function categoryById(id: string): Category {
  const found = ALL_CATEGORIES.find((category) => category.id === id);
  return found ?? FOOD;
}

interface ProgressFields {
  readonly spent: MinorUnits;
  readonly budget: MinorUnits;
  readonly remainingMinor: MinorUnits | null;
  readonly overMinor: MinorUnits | null;
}

function progress(spent: MinorUnits, budget: MinorUnits): ProgressFields {
  if (spent > budget) {
    return { spent, budget, remainingMinor: null, overMinor: minor(spent - budget) };
  }
  return { spent, budget, remainingMinor: minor(budget - spent), overMinor: null };
}

function overallRow(spentValue: number, budgetValue: number): OverallBudgetRow {
  return {
    category: null,
    ...progress(minor(spentValue), minor(budgetValue)),
  };
}

function categoryBudgetRow(
  category: Category,
  spentValue: number,
  budgetValue: number,
): CategoryBudgetRow {
  return {
    category,
    ...progress(minor(spentValue), minor(budgetValue)),
  };
}

function monthView(overrides: Partial<ThisMonthBudgetsView> = {}): ThisMonthBudgetsView {
  return {
    localDate: localDate('2026-12-17'),
    monthKey: monthKeyOf(202612),
    overallSpent: ZERO_MINOR,
    overall: null,
    categoryRows: [],
    categorySum: ZERO_MINOR,
    categorySumOverBy: null,
    activeExpenseCategories: [FOOD],
    availableCategoryOptions: [FOOD],
    hasAnyBudget: false,
    ...overrides,
  };
}

interface MonthRowInput {
  readonly monthKey: number;
  readonly labelShort: string;
  readonly actual: number;
  readonly budget: number | null;
  readonly status: BudgetMonthStatus;
  readonly difference: number | null;
}

function monthRow(input: MonthRowInput): BudgetMonthRow {
  return {
    monthKey: monthKeyOf(input.monthKey),
    labelShort: input.labelShort,
    actual: minor(input.actual),
    budget: input.budget === null ? null : minor(input.budget),
    status: input.status,
    differenceMinor: input.difference === null ? null : minor(input.difference),
  };
}

function makeAdvice(overrides: Partial<BudgetAdvice> = {}): BudgetAdvice {
  return {
    status: 'awaiting_amount',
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
    ...overrides,
  };
}

function insufficientAdvice(): BudgetAdvice {
  return makeAdvice({ status: 'insufficient' });
}

function fullMonths(): BudgetMonthRow[] {
  return [
    monthRow({
      monthKey: 203003,
      labelShort: 'Mar 2030',
      actual: 1_200_000,
      budget: 1_000_000,
      status: 'over',
      difference: 200_000,
    }),
    monthRow({
      monthKey: 203002,
      labelShort: 'Feb 2030',
      actual: 950_000,
      budget: 1_000_000,
      status: 'under',
      difference: 50_000,
    }),
    monthRow({
      monthKey: 203001,
      labelShort: 'Jan 2030',
      actual: 800_000,
      budget: 900_000,
      status: 'under',
      difference: 100_000,
    }),
  ];
}

function fullAdvice(overrides: Partial<BudgetAdvice> = {}): BudgetAdvice {
  return makeAdvice({
    status: 'awaiting_amount',
    early: false,
    completeMonthCount: 3,
    months: fullMonths(),
    median: { numerator: 950_000, denominator: 1 },
    medianRoundedRupees: 9_500,
    suggestedAmountMinor: minor(950_000),
    ...overrides,
  });
}

function earlyAdvice(): BudgetAdvice {
  return makeAdvice({
    status: 'awaiting_amount',
    early: true,
    completeMonthCount: 2,
    months: [
      monthRow({
        monthKey: 203002,
        labelShort: 'Feb 2030',
        actual: 150_000,
        budget: null,
        status: 'no_budget',
        difference: null,
      }),
      monthRow({
        monthKey: 203001,
        labelShort: 'Jan 2030',
        actual: 100_000,
        budget: null,
        status: 'no_budget',
        difference: null,
      }),
    ],
    median: { numerator: 250_000, denominator: 2 },
    medianRoundedRupees: 1_250,
    suggestedAmountMinor: minor(130_000),
  });
}

function noSpendingAdvice(): BudgetAdvice {
  return makeAdvice({
    status: 'no_spending',
    early: true,
    completeMonthCount: 2,
    months: [
      monthRow({
        monthKey: 203002,
        labelShort: 'Feb 2030',
        actual: 0,
        budget: null,
        status: 'no_budget',
        difference: null,
      }),
      monthRow({
        monthKey: 203001,
        labelShort: 'Jan 2030',
        actual: 0,
        budget: null,
        status: 'no_budget',
        difference: null,
      }),
    ],
    median: { numerator: 0, denominator: 2 },
    medianRoundedRupees: 0,
    suggestedAmountMinor: null,
  });
}

function makeEditorView(
  target: BudgetTarget,
  overrides: Partial<BudgetEditorView> = {},
): BudgetEditorView {
  const category = target.scope === 'overall' ? null : categoryById(target.categoryId);
  return {
    target,
    targetKey: target.scope === 'overall' ? 'overall' : target.categoryId,
    category,
    currentMonth: monthKeyOf(202612),
    currentAmountMinor: null,
    categorySumMinor: target.scope === 'overall' ? ZERO_MINOR : null,
    advice: insufficientAdvice(),
    ...overrides,
  };
}

function makeHistoryView(overrides: Partial<BudgetHistoryView> = {}): BudgetHistoryView {
  return {
    target: { scope: 'overall' },
    targetKey: 'overall',
    currentMonth: monthKeyOf(202612),
    scopes: [
      { target: { scope: 'overall' }, targetKey: 'overall', category: null },
      { target: categoryTarget(FOOD.id), targetKey: FOOD.id, category: FOOD },
    ],
    months: [],
    hasMoreThanSixMonths: false,
    totalCompleteMonthCount: 0,
    ...overrides,
  };
}

const HISTORY_SCOPES: BudgetHistoryView['scopes'] = [
  { target: { scope: 'overall' }, targetKey: 'overall', category: null },
  { target: categoryTarget(FOOD.id), targetKey: FOOD.id, category: FOOD },
  { target: categoryTarget(GROCERIES.id), targetKey: GROCERIES.id, category: GROCERIES },
];

function historyMonth(
  monthKey: number,
  labelLong: string,
  labelShort: string,
): BudgetHistoryView['months'][number] {
  return {
    ...monthRow({
      monthKey,
      labelShort,
      actual: 1_000_000,
      budget: 1_000_000,
      status: 'on_budget',
      difference: 0,
    }),
    labelLong,
  };
}

function historyViewFor(
  target: BudgetTarget,
  months: readonly BudgetHistoryView['months'][number][],
  overrides: Partial<BudgetHistoryView> = {},
): BudgetHistoryView {
  const targetKey = target.scope === 'overall' ? 'overall' : target.categoryId;
  return makeHistoryView({
    target,
    targetKey,
    scopes: HISTORY_SCOPES,
    months,
    ...overrides,
  });
}

const SAMPLE_VERSION: BudgetVersion = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  targetKey: 'overall',
  scope: 'overall',
  categoryId: null,
  effectiveFromMonth: monthKeyOf(202612),
  amountMinor: minor(10_000),
  createdAt: '2026-12-17T10:00:00.000Z',
  updatedAt: '2026-12-17T10:00:00.000Z',
};

interface RenderBudgetsOptions {
  readonly view?: ThisMonthBudgetsView;
  readonly editorFor?: (target: BudgetTarget) => BudgetEditorView;
  readonly historyFor?: (target: BudgetTarget) => BudgetHistoryView;
  readonly budgets?: Partial<BudgetService>;
}

async function renderBudgets(options: RenderBudgetsOptions = {}) {
  const initialView = options.view ?? monthView();
  const getThisMonthView = jest.fn(
    (_options?: ReadBudgetOptions): Promise<ServiceResult<ThisMonthBudgetsView>> =>
      Promise.resolve(ok(initialView)),
  );
  const getBudgetEditorView = jest.fn(
    (input: BudgetEditorInput): Promise<ServiceResult<BudgetEditorView>> =>
      Promise.resolve(ok(options.editorFor?.(input.target) ?? makeEditorView(input.target))),
  );
  const getBudgetHistoryView = jest.fn(
    (input: BudgetHistoryQueryInput): Promise<ServiceResult<BudgetHistoryView>> =>
      Promise.resolve(ok(options.historyFor?.(input.target) ?? makeHistoryView())),
  );
  const setBudget = jest.fn(
    (_input: SetBudgetServiceInput): Promise<ServiceResult<BudgetVersion>> =>
      Promise.resolve(ok(SAMPLE_VERSION)),
  );
  const removeBudget = jest.fn(
    (_input: RemoveBudgetServiceInput): Promise<ServiceResult<RemoveBudgetOutcome>> =>
      Promise.resolve(ok({ changed: true, version: null })),
  );
  const rendered = await renderWithProviders(<BudgetsScreen />, {
    overrides: {
      budgets: {
        getThisMonthView,
        getBudgetEditorView,
        getBudgetHistoryView,
        setBudget,
        removeBudget,
        ...(options.budgets ?? {}),
      },
    },
  });
  return {
    ...rendered,
    getThisMonthView,
    getBudgetEditorView,
    getBudgetHistoryView,
    setBudget,
    removeBudget,
  };
}

interface RenderedJsonNode {
  readonly props?: { readonly testID?: unknown };
  readonly children?: readonly (RenderedJsonNode | string)[] | null;
}

function renderedTestIDOrder(node: unknown, order: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const child of node) renderedTestIDOrder(child, order);
    return order;
  }
  if (node === null || typeof node !== 'object') return order;
  const typed = node as RenderedJsonNode;
  if (typeof typed.props?.testID === 'string') order.push(typed.props.testID);
  if (Array.isArray(typed.children)) {
    for (const child of typed.children) renderedTestIDOrder(child, order);
  }
  return order;
}

function renderedTestIDOrderFromScreen(): string[] {
  return renderedTestIDOrder(screen.toJSON());
}

async function pressKeypad(keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    await fireEvent.press(screen.getByTestId(`keypad-key-${key}`));
  }
}

async function pressAlertButton(
  buttons: readonly AlertButton[] | undefined,
  label: string,
): Promise<void> {
  const button = buttons?.find((candidate) => candidate.text === label);
  if (button?.onPress === undefined) return;
  const onPress = button.onPress;
  if (typeof onPress !== 'function') return;
  await act(async () => {
    const result: unknown = (onPress as () => unknown)();
    await Promise.resolve(result);
  });
}

async function openOverallEditorFromEmpty(): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId('budget-overall-set')).toBeTruthy();
  });
  await fireEvent.press(screen.getByTestId('budget-overall-set'));
  await waitFor(() => {
    expect(screen.getByTestId('budget-amount-display')).toBeTruthy();
  });
}

describe('BudgetsScreen This month', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders the empty state, opens the overall editor, and picks a category directly', async () => {
    const getBudgetEditorView = jest.fn(
      (input: BudgetEditorInput): Promise<ServiceResult<BudgetEditorView>> =>
        Promise.resolve(ok(makeEditorView(input.target))),
    );
    const mocks = await renderBudgets({
      view: monthView({ availableCategoryOptions: [FOOD, GROCERIES] }),
      budgets: { getBudgetEditorView },
    });
    await waitFor(() => {
      expect(screen.getByText(en.budgets.empty.title)).toBeTruthy();
    });
    expect(screen.getByTestId('budgets-screen')).toBeTruthy();
    expect(screen.getByText(en.budgets.title)).toBeTruthy();
    expect(screen.getByText(en.budgets.empty.body)).toBeTruthy();
    expect(screen.getByLabelText(en.a11y.mascot.thinking)).toBeTruthy();
    expect(screen.getByTestId('budgets-segment-this-month').props.accessibilityState).toMatchObject(
      { selected: true },
    );
    expect(screen.getByTestId('budgets-segment-history').props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.getByTestId('budget-overall-set')).toBeTruthy();
    expect(screen.getByTestId('budget-category-add')).toBeTruthy();
    expect(screen.queryByTestId('budget-overall-card')).toBeNull();
    expect(screen.queryByTestId('budget-overall-none')).toBeNull();
    expect(screen.queryByTestId('budget-category-sum-warning')).toBeNull();
    expect(screen.queryByText(en.budgets.categories.title)).toBeNull();
    expect(mocks.getThisMonthView).toHaveBeenCalledWith({
      source: 'budgets',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId('budget-overall-set'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-amount-display')).toBeTruthy();
    });
    expect(screen.getByTestId('budget-editor-sheet')).toBeTruthy();
    expect(screen.getByText(en.budget.overallTitle)).toBeTruthy();
    expect(screen.getByTestId('budget-amount-display')).toHaveTextContent('Rs\u00a00');
    expect(getBudgetEditorView).toHaveBeenCalledWith({
      target: { scope: 'overall' },
      source: 'budgets',
      trigger: 'screen_load',
    });
    await fireEvent.press(screen.getByTestId('budget-editor-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('budget-editor-sheet')).toBeNull();
    });

    await fireEvent.press(screen.getByTestId('budget-category-add'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-category-sheet')).toBeTruthy();
    });
    expect(screen.getByText(en.budgets.categoryPicker.title)).toBeTruthy();
    expect(screen.getByTestId(`budget-category-option-${FOOD.id}`)).toBeTruthy();
    expect(screen.getByTestId(`budget-category-option-${GROCERIES.id}`)).toBeTruthy();
    await fireEvent.press(screen.getByTestId(`budget-category-option-${GROCERIES.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('budget-amount-display')).toBeTruthy();
    });
    expect(screen.getByText('Groceries budget')).toBeTruthy();
    expect(screen.queryByTestId('budget-category-sheet')).toBeNull();
    expect(getBudgetEditorView).toHaveBeenCalledWith({
      target: { scope: 'category', categoryId: GROCERIES.id },
      source: 'budgets',
      trigger: 'screen_load',
    });
    await fireEvent.press(screen.getByTestId('budget-editor-close'));
  });

  it('shows overall progress, category rows, picker entry, and category sum warning', async () => {
    const overView = monthView({
      overallSpent: minor(25_000),
      overall: overallRow(25_000, 100_000),
      categoryRows: [categoryBudgetRow(FOOD, 25_000, 20_000)],
      categorySum: minor(20_000),
      categorySumOverBy: minor(10_000),
      activeExpenseCategories: [FOOD, GROCERIES],
      availableCategoryOptions: [GROCERIES],
      hasAnyBudget: true,
    });
    const mocks = await renderBudgets({ view: overView });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-card')).toBeTruthy();
    });
    const warningText = budgetCategorySumWarningText(
      formatMoney(minor(20_000)),
      formatMoney(minor(10_000)),
    );
    expect(screen.getByTestId('budget-category-sum-warning')).toHaveTextContent(warningText);
    expect(screen.getByText(en.budgets.overall.label)).toBeTruthy();
    expect(screen.getByTestId('budget-overall-spent-of')).toHaveTextContent(
      'Rs\u00a0250 of Rs\u00a01,000',
    );
    expect(screen.getByText('Rs\u00a0750 left')).toBeTruthy();
    const overallProgress = screen.getByTestId('budget-overall-progress');
    expect(overallProgress.props.accessibilityRole).toBe('progressbar');
    expect(overallProgress).toHaveAccessibilityValue({
      min: 0,
      max: 100,
      now: 25,
      text: 'Rs\u00a0250 of Rs\u00a01,000',
    });
    expect(screen.getByLabelText(en.budgets.overall.editA11y)).toBeTruthy();
    expect(screen.getByTestId('budget-overall-edit')).toBeTruthy();

    expect(screen.getByText(en.budgets.categories.title)).toBeTruthy();
    const foodRow = screen.getByTestId(`budget-category-row-${FOOD.id}`);
    expect(styleOf(foodRow).minHeight).toBe(88);
    expect(within(foodRow).getByText('Food & Drink')).toBeTruthy();
    expect(within(foodRow).getByText('Rs\u00a0250 of Rs\u00a0200')).toBeTruthy();
    expect(within(foodRow).getByText('Rs\u00a050 over')).toBeTruthy();
    const categoryProgress = screen.getByTestId(`budget-category-progress-${FOOD.id}`);
    expect(categoryProgress.props.accessibilityRole).toBe('progressbar');
    expect(categoryProgress).toHaveAccessibilityValue({
      min: 0,
      max: 100,
      now: 100,
      text: 'Rs\u00a050 over',
    });

    await fireEvent.press(foodRow);
    await waitFor(() => {
      expect(mocks.getBudgetEditorView).toHaveBeenCalledWith({
        target: { scope: 'category', categoryId: FOOD.id },
        source: 'budgets',
        trigger: 'screen_load',
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-amount-display')).toBeTruthy();
    });
    expect(screen.getByText('Food & Drink budget')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('budget-editor-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('budget-editor-sheet')).toBeNull();
    });

    await fireEvent.press(screen.getByTestId('budget-category-add'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-category-sheet')).toBeTruthy();
    });
    expect(screen.queryByTestId(`budget-category-option-${FOOD.id}`)).toBeNull();
    await fireEvent.press(screen.getByTestId(`budget-category-option-${GROCERIES.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('budget-amount-display')).toBeTruthy();
    });
    expect(screen.getByText('Groceries budget')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('budget-editor-close'));
  });

  it('shows over-budget overall styling and danger progress tone', async () => {
    await renderBudgets({
      view: monthView({
        overallSpent: minor(15_000),
        overall: overallRow(15_000, 10_000),
        hasAnyBudget: true,
        availableCategoryOptions: [FOOD],
      }),
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-card')).toBeTruthy();
    });
    expect(screen.getByTestId('budget-overall-spent-of')).toHaveTextContent(
      'Rs\u00a0150 of Rs\u00a0100',
    );
    const statusText = screen.getByTestId('budget-overall-status');
    expect(statusText).toHaveTextContent('Rs\u00a050 over');
    expect(styleOf(statusText).color).toBe(colorsByTheme.light.dangerText);
    const progress = screen.getByTestId('budget-overall-progress');
    expect(progress).toHaveAccessibilityValue({
      min: 0,
      max: 100,
      now: 100,
      text: 'Rs\u00a050 over',
    });
    expect(styleOf(screen.getByTestId('budget-overall-progress-fill')).backgroundColor).toBe(
      colorsByTheme.light.dangerFill,
    );
  });

  it('shows the no-overall card and all-set caption when all categories have budgets', async () => {
    await renderBudgets({
      view: monthView({
        overall: null,
        categoryRows: [categoryBudgetRow(GROCERIES, 10_000, 20_000)],
        categorySum: minor(20_000),
        categorySumOverBy: null,
        activeExpenseCategories: [FOOD, GROCERIES],
        availableCategoryOptions: [],
        hasAnyBudget: true,
      }),
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-none')).toBeTruthy();
    });
    expect(screen.queryByText(en.budgets.empty.title)).toBeNull();
    expect(screen.getByText(en.budgets.overall.none)).toBeTruthy();
    expect(screen.getByTestId('budget-overall-set')).toBeTruthy();
    expect(screen.queryByTestId('budget-overall-card')).toBeNull();
    expect(screen.getByTestId(`budget-category-row-${GROCERIES.id}`)).toBeTruthy();
    expect(screen.getByText('Rs\u00a0100 of Rs\u00a0200')).toBeTruthy();
    expect(screen.getByText('Rs\u00a0100 left')).toBeTruthy();
    expect(screen.queryByTestId('budget-category-add')).toBeNull();
    expect(screen.getByText(en.budgets.category.allSet)).toBeTruthy();
    expect(screen.queryByTestId('budget-category-sum-warning')).toBeNull();
  });

  it('shows skeletons while loading and keeps the header and segments', async () => {
    const pending = new Promise<ServiceResult<ThisMonthBudgetsView>>(() => undefined);
    const getThisMonthView = jest.fn(
      (_options?: ReadBudgetOptions): Promise<ServiceResult<ThisMonthBudgetsView>> => pending,
    );
    await renderBudgets({ budgets: { getThisMonthView } });
    expect(screen.getByTestId('budgets-this-month-loading')).toBeTruthy();
    expect(screen.getByText(en.budgets.title)).toBeTruthy();
    expect(screen.getByTestId('budgets-segment-this-month')).toBeTruthy();
    expect(screen.getByTestId('budgets-segment-history')).toBeTruthy();
  });

  it('shows ErrorState with retry and Details on this-month failure while header stays', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      incidentId: '44444444-4444-4444-8444-444444444444',
    });
    const getThisMonthView = jest
      .fn((_options?: ReadBudgetOptions): Promise<ServiceResult<ThisMonthBudgetsView>> =>
        Promise.resolve(ok(monthView())),
      )
      .mockResolvedValueOnce(err(failure));
    await renderBudgets({ budgets: { getThisMonthView } });
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    expect(screen.getByText(en.errorState.title)).toBeTruthy();
    expect(screen.getByText(/Code DB_QUERY_FAILED/)).toBeTruthy();
    expect(screen.getByText(en.budgets.title)).toBeTruthy();
    expect(screen.getByTestId('budgets-segment-this-month')).toBeTruthy();
    expect(screen.getByTestId('budgets-segment-history')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.getByText(failure.incidentId)).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });

    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(getThisMonthView).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.getByText(en.budgets.empty.title)).toBeTruthy();
    });
  });
});

describe('BudgetsScreen History', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('switches scopes, shows month rows and statuses, six-month note, and calls history service', async () => {
    const months = [
      {
        ...monthRow({
          monthKey: 203007,
          labelShort: 'Jul 2030',
          actual: 1_200_000,
          budget: 1_000_000,
          status: 'over',
          difference: 200_000,
        }),
        labelLong: 'July 2030',
      },
      {
        ...monthRow({
          monthKey: 203006,
          labelShort: 'Jun 2030',
          actual: 900_000,
          budget: 1_000_000,
          status: 'under',
          difference: 100_000,
        }),
        labelLong: 'June 2030',
      },
      {
        ...monthRow({
          monthKey: 203005,
          labelShort: 'May 2030',
          actual: 500_000,
          budget: null,
          status: 'no_budget',
          difference: null,
        }),
        labelLong: 'May 2030',
      },
    ];
    const historyFor = (target: BudgetTarget): BudgetHistoryView =>
      makeHistoryView({
        target,
        targetKey: target.scope === 'overall' ? 'overall' : target.categoryId,
        scopes: [
          { target: { scope: 'overall' }, targetKey: 'overall', category: null },
          { target: categoryTarget(FOOD.id), targetKey: FOOD.id, category: FOOD },
          {
            target: categoryTarget(TRAVEL_ARCHIVED.id),
            targetKey: TRAVEL_ARCHIVED.id,
            category: TRAVEL_ARCHIVED,
          },
        ],
        months,
        hasMoreThanSixMonths: true,
        totalCompleteMonthCount: 7,
      });
    const mocks = await renderBudgets({
      view: monthView({ hasAnyBudget: true, overall: overallRow(0, 10_000) }),
      historyFor,
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-card')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budgets-segment-history'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-history-scope-overall')).toBeTruthy();
    });
    expect(mocks.getBudgetHistoryView).toHaveBeenCalledWith({
      target: { scope: 'overall' },
      source: 'budgets',
      trigger: 'screen_load',
    });
    expect(
      screen.getByTestId('budget-history-scope-overall').props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(
      screen.getByTestId(`budget-history-scope-${FOOD.id}`).props.accessibilityState,
    ).toMatchObject({ selected: false });
    expect(
      screen.getByTestId(`budget-history-scope-${TRAVEL_ARCHIVED.id}`).props.accessibilityState,
    ).toMatchObject({ selected: false });
    expect(screen.getByText(en.budgets.history.sixMonthNote)).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();

    const overRow = screen.getByTestId('budget-history-month-203007');
    expect(within(overRow).getByText('July 2030')).toBeTruthy();
    expect(within(overRow).getByText('Budget Rs\u00a010,000')).toBeTruthy();
    expect(within(overRow).getByText('Spent Rs\u00a012,000')).toBeTruthy();
    const overStatus = within(overRow).getByText('Over by Rs\u00a02,000');
    expect(styleOf(overStatus).color).toBe(colorsByTheme.light.dangerText);

    const underRow = screen.getByTestId('budget-history-month-203006');
    expect(within(underRow).getByText('June 2030')).toBeTruthy();
    expect(within(underRow).getByText('Rs\u00a01,000 under')).toBeTruthy();
    expect(styleOf(within(underRow).getByText('Rs\u00a01,000 under')).color).toBe(
      colorsByTheme.light.successText,
    );

    const noBudgetRow = screen.getByTestId('budget-history-month-203005');
    expect(within(noBudgetRow).getByText('May 2030')).toBeTruthy();
    const noBudgetText = within(noBudgetRow).getByText(en.budget.month.noBudget);
    expect(styleOf(noBudgetText).color).toBe(colorsByTheme.light.textTertiary);
    expect(within(noBudgetRow).getByText('Spent Rs\u00a05,000')).toBeTruthy();
    expect(within(noBudgetRow).queryByText(/Over by|under|On budget/)).toBeNull();

    await fireEvent.press(screen.getByTestId(`budget-history-scope-${FOOD.id}`));
    await waitFor(() => {
      expect(mocks.getBudgetHistoryView).toHaveBeenCalledWith({
        target: { scope: 'category', categoryId: FOOD.id },
        source: 'budgets',
        trigger: 'screen_load',
      });
    });
    await waitFor(() => {
      expect(
        screen.getByTestId(`budget-history-scope-${FOOD.id}`).props.accessibilityState,
      ).toMatchObject({ selected: true });
    });
  });

  it('shows the empty state and hides the six-month note when history has no months', async () => {
    await renderBudgets({
      view: monthView({ hasAnyBudget: true, overall: overallRow(0, 10_000) }),
      historyFor: () => makeHistoryView(),
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-card')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budgets-segment-history'));
    await waitFor(() => {
      expect(screen.getByText(en.budgets.history.empty.title)).toBeTruthy();
    });
    expect(screen.getByText(en.budgets.history.empty.body)).toBeTruthy();
    expect(screen.getByLabelText(en.a11y.mascot.peek)).toBeTruthy();
    expect(screen.queryByTestId('budget-history-six-month-note')).toBeNull();
    expect(screen.getByTestId('budget-history-scope-overall')).toBeTruthy();
  });

  it('shows History loading skeleton and ErrorState with retry keeping header and segments', async () => {
    const pending = new Promise<ServiceResult<BudgetHistoryView>>(() => undefined);
    const getBudgetHistoryView = jest.fn(
      (_input: BudgetHistoryQueryInput): Promise<ServiceResult<BudgetHistoryView>> => pending,
    );
    const first = await renderBudgets({
      view: monthView({ hasAnyBudget: true, overall: overallRow(0, 10_000) }),
      budgets: { getBudgetHistoryView },
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-card')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budgets-segment-history'));
    await waitFor(() => {
      expect(screen.getByTestId('budgets-history-loading')).toBeTruthy();
    });
    expect(screen.getByText(en.budgets.title)).toBeTruthy();
    expect(screen.getByTestId('budgets-segment-history')).toBeTruthy();
    await first.unmount();

    const failure = makeAppFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      incidentId: '55555555-5555-4555-8555-555555555555',
    });
    const retried = jest
      .fn((_input: BudgetHistoryQueryInput): Promise<ServiceResult<BudgetHistoryView>> =>
        Promise.resolve(ok(makeHistoryView())),
      )
      .mockResolvedValueOnce(err(failure));
    await renderBudgets({
      view: monthView({ hasAnyBudget: true, overall: overallRow(0, 10_000) }),
      budgets: { getBudgetHistoryView: retried },
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-card')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budgets-segment-history'));
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_QUERY_FAILED/)).toBeTruthy();
    expect(screen.getByText(en.budgets.title)).toBeTruthy();
    expect(screen.getByTestId('budgets-segment-history')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });
    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(retried).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.getByText(en.budgets.history.empty.title)).toBeTruthy();
    });
  });

  it('keeps the chip row and previous month rows mounted while a scope switch is pending', async () => {
    const deferred = createDeferred<ServiceResult<BudgetHistoryView>>();
    const overallView = historyViewFor(
      { scope: 'overall' },
      [historyMonth(203007, 'July 2030', 'Jul 2030')],
      { hasMoreThanSixMonths: true, totalCompleteMonthCount: 7 },
    );
    const foodView = historyViewFor(categoryTarget(FOOD.id), [
      historyMonth(203006, 'June 2030', 'Jun 2030'),
    ]);
    const groceriesView = historyViewFor(categoryTarget(GROCERIES.id), [
      historyMonth(203005, 'May 2030', 'May 2030'),
    ]);
    const getBudgetHistoryView = jest.fn(
      (input: BudgetHistoryQueryInput): Promise<ServiceResult<BudgetHistoryView>> => {
        if (input.target.scope === 'category') {
          if (input.target.categoryId === GROCERIES.id) return Promise.resolve(ok(groceriesView));
          return deferred.promise;
        }
        return Promise.resolve(ok(overallView));
      },
    );
    await renderBudgets({
      view: monthView({ hasAnyBudget: true, overall: overallRow(0, 10_000) }),
      budgets: { getBudgetHistoryView },
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-card')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budgets-segment-history'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-history-month-203007')).toBeTruthy();
    });
    expect(screen.getByTestId('budget-history-scopes')).toBeTruthy();
    expect(screen.getByTestId('budget-history-six-month-note')).toBeTruthy();

    await fireEvent.press(screen.getByTestId(`budget-history-scope-${FOOD.id}`));
    await waitFor(() => {
      expect(getBudgetHistoryView).toHaveBeenCalledWith({
        target: { scope: 'category', categoryId: FOOD.id },
        source: 'budgets',
        trigger: 'screen_load',
      });
    });
    expect(screen.getByTestId('budget-history-scopes')).toBeTruthy();
    expect(
      screen.getByTestId(`budget-history-scope-${FOOD.id}`).props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(screen.getByTestId('budget-history-month-203007')).toBeTruthy();
    expect(screen.queryByTestId('budget-history-month-203006')).toBeNull();
    expect(screen.queryByTestId('budgets-history-loading')).toBeNull();
    expect(screen.getByTestId('budget-history-six-month-note')).toBeTruthy();
    const pendingOrder = renderedTestIDOrderFromScreen();
    expect(pendingOrder.indexOf('budget-history-scopes')).toBeGreaterThanOrEqual(0);
    expect(pendingOrder.indexOf('budget-history-six-month-note')).toBeGreaterThan(
      pendingOrder.indexOf('budget-history-scopes'),
    );
    expect(pendingOrder.indexOf('budget-history-month-203007')).toBeGreaterThan(
      pendingOrder.indexOf('budget-history-six-month-note'),
    );

    await act(() => {
      deferred.resolve(ok(foodView));
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-history-month-203006')).toBeTruthy();
    });
    expect(screen.queryByTestId('budget-history-month-203007')).toBeNull();
    expect(screen.getByTestId('budget-history-scopes')).toBeTruthy();
    expect(screen.queryByTestId('budgets-history-loading')).toBeNull();
    expect(screen.queryByTestId('budget-history-six-month-note')).toBeNull();

    await fireEvent.press(screen.getByTestId(`budget-history-scope-${GROCERIES.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('budget-history-month-203005')).toBeTruthy();
    });
    expect(screen.queryByTestId('budgets-history-loading')).toBeNull();

    await fireEvent.press(screen.getByTestId('budget-history-scope-overall'));
    expect(screen.getByTestId('budget-history-month-203007')).toBeTruthy();
    expect(screen.queryByTestId('budgets-history-loading')).toBeNull();
    expect(screen.getByTestId('budget-history-six-month-note')).toBeTruthy();
  });

  it('shows the error state below the chips on a failed scope switch and switches away without retrying', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      incidentId: '99999999-9999-4999-8999-999999999999',
    });
    const overallView = historyViewFor(
      { scope: 'overall' },
      [historyMonth(203007, 'July 2030', 'Jul 2030')],
      { hasMoreThanSixMonths: true, totalCompleteMonthCount: 7 },
    );
    const groceriesView = historyViewFor(categoryTarget(GROCERIES.id), [
      historyMonth(203005, 'May 2030', 'May 2030'),
    ]);
    const getBudgetHistoryView = jest.fn(
      (input: BudgetHistoryQueryInput): Promise<ServiceResult<BudgetHistoryView>> => {
        if (input.target.scope === 'category') {
          if (input.target.categoryId === FOOD.id) return Promise.resolve(err(failure));
          if (input.target.categoryId === GROCERIES.id) return Promise.resolve(ok(groceriesView));
        }
        return Promise.resolve(ok(overallView));
      },
    );
    await renderBudgets({
      view: monthView({ hasAnyBudget: true, overall: overallRow(0, 10_000) }),
      budgets: { getBudgetHistoryView },
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-card')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budgets-segment-history'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-history-month-203007')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId(`budget-history-scope-${FOOD.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_QUERY_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('error-notice-retry')).toBeTruthy();
    expect(screen.getByTestId('error-notice-details')).toBeTruthy();
    expect(screen.getByTestId('budget-history-scopes')).toBeTruthy();
    expect(screen.getByTestId('budget-history-scope-overall')).toBeTruthy();
    expect(screen.getByTestId(`budget-history-scope-${GROCERIES.id}`)).toBeTruthy();
    expect(
      screen.getByTestId(`budget-history-scope-${FOOD.id}`).props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(screen.queryByTestId('budget-history-month-203007')).toBeNull();
    expect(screen.queryByTestId('budgets-history-loading')).toBeNull();
    expect(screen.getByTestId('budget-history-six-month-note')).toBeTruthy();
    const errorOrder = renderedTestIDOrderFromScreen();
    expect(errorOrder.indexOf('budget-history-scopes')).toBeGreaterThanOrEqual(0);
    expect(errorOrder.indexOf('budget-history-six-month-note')).toBeGreaterThan(
      errorOrder.indexOf('budget-history-scopes'),
    );
    expect(errorOrder.indexOf('error-state')).toBeGreaterThan(
      errorOrder.indexOf('budget-history-six-month-note'),
    );

    await fireEvent.press(screen.getByTestId(`budget-history-scope-${GROCERIES.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('budget-history-month-203005')).toBeTruthy();
    });
    expect(screen.queryByTestId('error-state')).toBeNull();
    expect(screen.getByTestId('budget-history-scopes')).toBeTruthy();
    expect(screen.queryByTestId('budgets-history-loading')).toBeNull();
    const foodCalls = getBudgetHistoryView.mock.calls.filter(
      ([input]) => input.target.scope === 'category' && input.target.categoryId === FOOD.id,
    );
    expect(foodCalls).toHaveLength(1);
  });

  it('retries a failed scope switch from the error state below the chips', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      incidentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    });
    const overallView = historyViewFor({ scope: 'overall' }, [
      historyMonth(203007, 'July 2030', 'Jul 2030'),
    ]);
    const foodView = historyViewFor(categoryTarget(FOOD.id), [
      historyMonth(203006, 'June 2030', 'Jun 2030'),
    ]);
    let foodAttempts = 0;
    const getBudgetHistoryView = jest.fn(
      (input: BudgetHistoryQueryInput): Promise<ServiceResult<BudgetHistoryView>> => {
        if (input.target.scope === 'category' && input.target.categoryId === FOOD.id) {
          foodAttempts += 1;
          if (foodAttempts === 1) return Promise.resolve(err(failure));
          return Promise.resolve(ok(foodView));
        }
        return Promise.resolve(ok(overallView));
      },
    );
    await renderBudgets({
      view: monthView({ hasAnyBudget: true, overall: overallRow(0, 10_000) }),
      budgets: { getBudgetHistoryView },
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-card')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budgets-segment-history'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-history-month-203007')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId(`budget-history-scope-${FOOD.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });

    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-history-month-203006')).toBeTruthy();
    });
    expect(foodAttempts).toBe(2);
    expect(screen.queryByTestId('error-state')).toBeNull();
    expect(screen.getByTestId('budget-history-scopes')).toBeTruthy();
    expect(screen.queryByTestId('budgets-history-loading')).toBeNull();
  });

  it('shows the History skeleton on initial load and then the loaded content', async () => {
    const deferred = createDeferred<ServiceResult<BudgetHistoryView>>();
    const getBudgetHistoryView = jest.fn(
      (_input: BudgetHistoryQueryInput): Promise<ServiceResult<BudgetHistoryView>> =>
        deferred.promise,
    );
    const overallView = historyViewFor({ scope: 'overall' }, [
      historyMonth(203007, 'July 2030', 'Jul 2030'),
    ]);
    await renderBudgets({
      view: monthView({ hasAnyBudget: true, overall: overallRow(0, 10_000) }),
      budgets: { getBudgetHistoryView },
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-card')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budgets-segment-history'));
    await waitFor(() => {
      expect(screen.getByTestId('budgets-history-loading')).toBeTruthy();
    });
    expect(screen.getByTestId('budgets-segment-history')).toBeTruthy();
    expect(screen.queryByTestId('budget-history-scopes')).toBeNull();
    const loadingOrder = renderedTestIDOrderFromScreen();
    expect(loadingOrder.indexOf('budgets-history-loading')).toBeGreaterThan(
      loadingOrder.indexOf('budgets-segment-history'),
    );

    await act(() => {
      deferred.resolve(ok(overallView));
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-history-month-203007')).toBeTruthy();
    });
    expect(screen.queryByTestId('budgets-history-loading')).toBeNull();
    expect(screen.getByTestId('budget-history-scopes')).toBeTruthy();
  });

  it('shows the empty state below still-mounted chips for a scope with no complete months', async () => {
    const overallView = historyViewFor(
      { scope: 'overall' },
      [historyMonth(203007, 'July 2030', 'Jul 2030')],
      { hasMoreThanSixMonths: true, totalCompleteMonthCount: 7 },
    );
    const emptyFoodView = historyViewFor(categoryTarget(FOOD.id), []);
    const getBudgetHistoryView = jest.fn(
      (input: BudgetHistoryQueryInput): Promise<ServiceResult<BudgetHistoryView>> => {
        if (input.target.scope === 'category' && input.target.categoryId === FOOD.id) {
          return Promise.resolve(ok(emptyFoodView));
        }
        return Promise.resolve(ok(overallView));
      },
    );
    await renderBudgets({
      view: monthView({ hasAnyBudget: true, overall: overallRow(0, 10_000) }),
      budgets: { getBudgetHistoryView },
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-card')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budgets-segment-history'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-history-month-203007')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId(`budget-history-scope-${FOOD.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('budget-history-empty')).toBeTruthy();
    });
    expect(screen.getByText(en.budgets.history.empty.title)).toBeTruthy();
    expect(screen.getByTestId('budget-history-scopes')).toBeTruthy();
    expect(
      screen.getByTestId(`budget-history-scope-${FOOD.id}`).props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(screen.queryByTestId('budget-history-six-month-note')).toBeNull();
    expect(screen.queryByTestId('budgets-history-loading')).toBeNull();
    const emptyOrder = renderedTestIDOrderFromScreen();
    expect(emptyOrder.indexOf('budget-history-empty')).toBeGreaterThan(
      emptyOrder.indexOf('budget-history-scopes'),
    );
  });
});

describe('Budget editor suitability and input', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows insufficient history, disables Save at zero, and enables it after keypad input', async () => {
    await renderBudgets({
      editorFor: (target) =>
        makeEditorView(target, { currentAmountMinor: null, advice: insufficientAdvice() }),
    });
    await openOverallEditorFromEmpty();
    expect(screen.getByText(en.budget.overallTitle)).toBeTruthy();
    expect(screen.getByTestId('budget-editor-close').props.accessibilityLabel).toBe(en.a11y.close);
    expect(screen.getByTestId('budget-amount-display')).toHaveTextContent('Rs\u00a00');
    expect(screen.getByText(en.budget.editor.recurringNote)).toBeTruthy();
    expect(screen.getByText(en.budget.eval.insufficientTitle)).toBeTruthy();
    expect(screen.getByText(en.budget.eval.insufficientBody)).toBeTruthy();
    expect(screen.queryByText(en.budget.eval.earlyCaption)).toBeNull();
    expect(screen.queryByTestId('budget-use-typical-button')).toBeNull();
    expect(screen.queryByText(en.budget.eval.typical)).toBeNull();
    expect(screen.queryByTestId('budget-editor-remove')).toBeNull();
    expect(screen.queryByTestId(/^budget-editor-month-/)).toBeNull();
    expect(screen.queryByTestId(/^budget-advice-card-/)).toBeNull();
    expect(screen.getByTestId('budget-editor-save').props.accessibilityState).toMatchObject({
      disabled: true,
      busy: false,
    });

    await pressKeypad(['1', '0', '0']);
    expect(screen.getByTestId('budget-amount-display')).toHaveTextContent('Rs\u00a0100');
    expect(screen.getByText(en.budget.eval.insufficientTitle)).toBeTruthy();
    expect(screen.getByTestId('budget-editor-save').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    await pressKeypad(['backspace', 'backspace', 'backspace']);
    expect(screen.getByTestId('budget-amount-display')).toHaveTextContent('Rs\u00a00');
    expect(screen.getByTestId('budget-editor-save').props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('shows early advice, month rows, uses the suggestion without decimals, and recomputes usual live', async () => {
    await renderBudgets({
      editorFor: (target) => makeEditorView(target, { advice: earlyAdvice() }),
    });
    await openOverallEditorFromEmpty();
    expect(screen.getByText(en.budget.eval.earlyCaption)).toBeTruthy();
    expect(screen.queryByText(en.budget.eval.fullCaption)).toBeNull();
    expect(screen.getByText(budgetTypicalText(formatPlainRupees(1_250)))).toBeTruthy();
    const useLabel = budgetUseTypicalText(formatMoney(minor(130_000)));
    expect(screen.getByTestId('budget-use-typical-button')).toHaveTextContent(useLabel);
    expect(screen.getByTestId('budget-use-typical-button').props.accessibilityLabel).toBe(
      budgetUseTypicalA11yLabel(formatMoney(minor(130_000))),
    );
    expect(screen.getByText(en.budget.eval.enterAmount)).toBeTruthy();
    expect(screen.queryByTestId(/^budget-advice-card-/)).toBeNull();
    const febRow = screen.getByTestId('budget-editor-month-203002');
    expect(within(febRow).getByText('Feb 2030')).toBeTruthy();
    expect(within(febRow).getByText('Spent Rs\u00a01,500')).toBeTruthy();
    expect(within(febRow).getByText(en.budget.month.noBudget)).toBeTruthy();
    expect(screen.getByTestId('budget-editor-month-203001')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('budget-use-typical-button'));
    expect(screen.getByTestId('budget-amount-display')).toHaveTextContent('Rs\u00a01,300');
    expect(screen.getByTestId('budget-amount-display')).not.toHaveTextContent('.00');
    expect(screen.queryByText(en.budget.eval.enterAmount)).toBeNull();
    expect(screen.getByText(en.budget.eval.usualTitle)).toBeTruthy();
    expect(screen.getByText(budgetUsualBody(formatPlainRupees(1_250)))).toBeTruthy();
    expect(styleOf(screen.getByTestId('budget-advice-card-usual')).backgroundColor).toBe(
      colorsByTheme.light.primaryContainer,
    );
    expect(screen.getByTestId('budget-editor-save').props.accessibilityState).toMatchObject({
      disabled: false,
    });
  });

  it('recomputes full advice live across tight, usual, roomy, and awaiting while keeping Save enabled', async () => {
    await renderBudgets({
      editorFor: (target) => makeEditorView(target, { advice: fullAdvice() }),
    });
    await openOverallEditorFromEmpty();
    expect(screen.getByText(en.budget.eval.fullCaption)).toBeTruthy();
    expect(screen.getByText(budgetTypicalText(formatPlainRupees(9_500)))).toBeTruthy();
    expect(screen.getByTestId('budget-use-typical-button')).toHaveTextContent(
      budgetUseTypicalText(formatMoney(minor(950_000))),
    );
    expect(screen.getByText(en.budget.eval.enterAmount)).toBeTruthy();
    const marchRow = screen.getByTestId('budget-editor-month-203003');
    expect(within(marchRow).getByText('Mar 2030')).toBeTruthy();
    expect(within(marchRow).getByText('Spent Rs\u00a012,000')).toBeTruthy();
    expect(within(marchRow).getByText('Budget Rs\u00a010,000')).toBeTruthy();
    expect(within(marchRow).getByText('Over by Rs\u00a02,000')).toBeTruthy();
    expect(screen.getByTestId('budget-editor-month-203002')).toBeTruthy();
    expect(screen.getByTestId('budget-editor-month-203001')).toBeTruthy();

    await pressKeypad(['7', '0', '0', '0']);
    expect(screen.getByText(en.budget.eval.tightTitle)).toBeTruthy();
    expect(screen.getByText(budgetTightBody(26, formatPlainRupees(9_500)))).toBeTruthy();
    expect(styleOf(screen.getByTestId('budget-advice-card-tight')).backgroundColor).toBe(
      colorsByTheme.light.warningContainer,
    );
    expect(screen.queryByText(en.budget.eval.enterAmount)).toBeNull();
    expect(screen.getByTestId('budget-editor-save').props.accessibilityState).toMatchObject({
      disabled: false,
    });

    await pressKeypad(['backspace', 'backspace', 'backspace', 'backspace', '9', '0', '0', '0']);
    expect(screen.getByText(en.budget.eval.usualTitle)).toBeTruthy();
    expect(screen.getByText(budgetUsualBody(formatPlainRupees(9_500)))).toBeTruthy();

    await pressKeypad([
      'backspace',
      'backspace',
      'backspace',
      'backspace',
      '1',
      '1',
      '0',
      '0',
      '0',
    ]);
    expect(screen.getByText(en.budget.eval.roomyTitle)).toBeTruthy();
    expect(
      screen.getByText(budgetRoomyBody(formatPlainRupees(1_500), formatPlainRupees(9_500))),
    ).toBeTruthy();
    expect(styleOf(screen.getByTestId('budget-advice-card-roomy')).backgroundColor).toBe(
      colorsByTheme.light.successContainer,
    );

    await pressKeypad(['backspace', 'backspace', 'backspace', 'backspace', 'backspace']);
    expect(screen.getByTestId('budget-amount-display')).toHaveTextContent('Rs\u00a00');
    expect(screen.getByText(en.budget.eval.enterAmount)).toBeTruthy();
    expect(screen.queryByTestId(/^budget-advice-card-/)).toBeNull();
    expect(screen.getByTestId('budget-editor-save').props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('shows no-spending labels for overall and category scopes when an amount is entered', async () => {
    const first = await renderBudgets({
      editorFor: (target) => makeEditorView(target, { advice: noSpendingAdvice() }),
    });
    await openOverallEditorFromEmpty();
    expect(screen.queryByTestId('budget-advice-card-no_spending')).toBeNull();
    expect(screen.queryByText(en.budget.eval.enterAmount)).toBeNull();
    await pressKeypad(['5', '0', '0']);
    expect(screen.getByText(en.budget.eval.noSpendingTitle)).toBeTruthy();
    expect(screen.getByText(budgetNoSpendingBody(true, 2))).toBeTruthy();
    expect(styleOf(screen.getByTestId('budget-advice-card-no_spending')).backgroundColor).toBe(
      colorsByTheme.light.surfaceMuted,
    );
    expect(screen.getByTestId('budget-editor-save').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    await first.unmount();

    await renderBudgets({
      view: monthView({ availableCategoryOptions: [FOOD] }),
      editorFor: (target) => makeEditorView(target, { category: FOOD, advice: noSpendingAdvice() }),
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-category-add')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budget-category-add'));
    await waitFor(() => {
      expect(screen.getByTestId(`budget-category-option-${FOOD.id}`)).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId(`budget-category-option-${FOOD.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('budget-amount-display')).toBeTruthy();
    });
    expect(screen.getByText('Food & Drink budget')).toBeTruthy();
    await pressKeypad(['5', '0', '0']);
    expect(screen.getByText(budgetNoSpendingBody(false, 2))).toBeTruthy();
  });

  it('shows the overall editor category-sum warning live when category sum exceeds proposed budget', async () => {
    await renderBudgets({
      view: monthView({
        overallSpent: minor(25_000),
        overall: overallRow(25_000, 10_000),
        categorySum: minor(20_000),
        categorySumOverBy: minor(10_000),
        activeExpenseCategories: [FOOD],
        availableCategoryOptions: [FOOD],
        hasAnyBudget: true,
      }),
      editorFor: (target) =>
        makeEditorView(target, {
          currentAmountMinor: minor(10_000),
          categorySumMinor: minor(20_000),
          advice: insufficientAdvice(),
        }),
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-edit')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budget-overall-edit'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-amount-display')).toBeTruthy();
    });
    expect(screen.getByTestId('budget-amount-display')).toHaveTextContent('Rs\u00a0100');
    expect(
      screen.getByText(
        budgetEditorCategorySumWarningText(formatMoney(minor(20_000)), formatMoney(minor(10_000))),
      ),
    ).toBeTruthy();

    await pressKeypad(['backspace', 'backspace', 'backspace']);
    expect(screen.queryByTestId('budget-editor-category-sum-warning')).toBeNull();
    await pressKeypad(['3', '0', '0']);
    expect(screen.queryByTestId('budget-editor-category-sum-warning')).toBeNull();
    await pressKeypad(['backspace', 'backspace', 'backspace', '1', '5', '0']);
    expect(
      screen.getByText(
        budgetEditorCategorySumWarningText(formatMoney(minor(20_000)), formatMoney(minor(5_000))),
      ),
    ).toBeTruthy();
  });

  it('shows editor loading skeleton and ErrorNotice with retry and Details on load failure', async () => {
    const deferred = createDeferred<ServiceResult<BudgetEditorView>>();
    const getBudgetEditorView = jest.fn(
      (_input: BudgetEditorInput): Promise<ServiceResult<BudgetEditorView>> => deferred.promise,
    );
    const first = await renderBudgets({
      view: monthView({ hasAnyBudget: true, overall: overallRow(0, 10_000) }),
      budgets: { getBudgetEditorView },
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-edit')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budget-overall-edit'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-editor-loading')).toBeTruthy();
    });
    expect(screen.getByTestId('budget-editor-title')).toHaveTextContent(en.budget.overallTitle);
    await act(() => {
      deferred.resolve(ok(makeEditorView({ scope: 'overall' })));
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-amount-display')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budget-editor-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('budget-editor-sheet')).toBeNull();
    });
    await first.unmount();

    const failure = makeAppFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      incidentId: '66666666-6666-4666-8666-666666666666',
    });
    const retried = jest
      .fn((input: BudgetEditorInput): Promise<ServiceResult<BudgetEditorView>> =>
        Promise.resolve(ok(makeEditorView(input.target))),
      )
      .mockResolvedValueOnce(err(failure));
    await renderBudgets({
      view: monthView({ hasAnyBudget: true, overall: overallRow(0, 10_000) }),
      budgets: { getBudgetEditorView: retried },
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-edit')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budget-overall-edit'));
    await waitFor(() => {
      expect(screen.getByText(/Code DB_QUERY_FAILED/)).toBeTruthy();
    });
    expect(screen.getByTestId('budget-editor-sheet')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });
    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(retried).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-amount-display')).toBeTruthy();
    });
  });
});

describe('Budget editor save, remove, and failures', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('saves with in-flight disabled dismissal, closes, shows saved toast with mascot, and refetches', async () => {
    const deferred = createDeferred<ServiceResult<BudgetVersion>>();
    const setBudget = jest.fn(
      (_input: SetBudgetServiceInput): Promise<ServiceResult<BudgetVersion>> => deferred.promise,
    );
    const mocks = await renderBudgets({
      editorFor: (target) => makeEditorView(target, { advice: insufficientAdvice() }),
      budgets: { setBudget },
    });
    await openOverallEditorFromEmpty();
    await pressKeypad(['1', '0', '0']);
    await fireEvent.press(screen.getByTestId('budget-editor-save'));
    await waitFor(() => {
      expect(setBudget).toHaveBeenCalledTimes(1);
    });
    expect(setBudget).toHaveBeenCalledWith({
      target: { scope: 'overall' },
      amountMinor: 10_000,
      source: 'budgets',
    });
    expect(screen.getByText(en.common.saving)).toBeTruthy();
    expect(screen.getByTestId('budget-editor-save').props.accessibilityState).toMatchObject({
      disabled: true,
      busy: true,
    });
    expect(screen.getByTestId('budget-editor-close').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await fireEvent.press(screen.getByTestId('budget-editor-close'));
    await fireEvent.press(
      screen.getByTestId('budget-editor-scrim', { includeHiddenElements: true }),
    );
    expect(screen.getByTestId('budget-editor-sheet')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('budget-editor-save'));
    expect(setBudget).toHaveBeenCalledTimes(1);

    await act(() => {
      deferred.resolve(ok(SAMPLE_VERSION));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('budget-editor-sheet')).toBeNull();
    });
    await waitFor(() => {
      expect(screen.getByText(en.budgets.savedToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(mocks.getThisMonthView.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('keeps the editor open with ErrorNotice on save failure and opens Details', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'budget.set',
      incidentId: '77777777-7777-4777-8777-777777777777',
    });
    const setBudget = jest.fn(
      (_input: SetBudgetServiceInput): Promise<ServiceResult<BudgetVersion>> =>
        Promise.resolve(err(failure)),
    );
    await renderBudgets({
      editorFor: (target) => makeEditorView(target, { advice: insufficientAdvice() }),
      budgets: { setBudget },
    });
    await openOverallEditorFromEmpty();
    await pressKeypad(['1', '0', '0']);
    await fireEvent.press(screen.getByTestId('budget-editor-save'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('budget-editor-sheet')).toBeTruthy();
    expect(screen.getByTestId('budget-amount-display')).toHaveTextContent('Rs\u00a0100');
    expect(screen.queryByText(en.budgets.savedToast)).toBeNull();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.getByText(failure.incidentId)).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });
    await fireEvent.press(screen.getByTestId('budget-editor-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('budget-editor-sheet')).toBeNull();
    });
  });

  it('treats validation outcomes without an incident notice and re-enables Save', async () => {
    const setBudget = jest.fn(
      (_input: SetBudgetServiceInput): Promise<ServiceResult<BudgetVersion>> =>
        Promise.resolve(err(validationError('amount_invalid', { field: 'amountMinor' }))),
    );
    const mocks = await renderBudgets({
      editorFor: (target) => makeEditorView(target, { advice: insufficientAdvice() }),
      budgets: { setBudget },
    });
    await openOverallEditorFromEmpty();
    await pressKeypad(['1', '0', '0']);
    await fireEvent.press(screen.getByTestId('budget-editor-save'));
    await waitFor(() => {
      expect(setBudget).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(screen.queryByTestId('incident-sheet')).toBeNull();
    expect(screen.getByTestId('budget-editor-sheet')).toBeTruthy();
    expect(screen.getByTestId('budget-editor-save').props.accessibilityState).toMatchObject({
      disabled: false,
      busy: false,
    });
    const logs = await mocks.harness.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
  });

  it('cancels then confirms removal and shows the removed toast without a mascot', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const removeBudget = jest.fn(
      (_input: RemoveBudgetServiceInput): Promise<ServiceResult<RemoveBudgetOutcome>> =>
        Promise.resolve(ok({ changed: true, version: null })),
    );
    await renderBudgets({
      view: monthView({
        overallSpent: minor(25_000),
        overall: overallRow(25_000, 100_000),
        hasAnyBudget: true,
      }),
      editorFor: (target) =>
        makeEditorView(target, {
          currentAmountMinor: minor(100_000),
          advice: insufficientAdvice(),
        }),
      budgets: { removeBudget },
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-edit')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budget-overall-edit'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-editor-remove')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budget-editor-remove'));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    const firstCall = alertSpy.mock.calls[0];
    expect(firstCall?.[0]).toBe(en.budget.remove.title);
    expect(firstCall?.[1]).toBe(en.budget.remove.body);
    const firstButtons = firstCall?.[2];
    expect(firstButtons?.map((button) => button.text)).toEqual([
      en.common.cancel,
      en.budget.remove.confirm,
    ]);
    expect(firstButtons?.[1]?.style).toBe('destructive');
    await pressAlertButton(firstButtons, en.common.cancel);
    expect(screen.getByTestId('budget-editor-sheet')).toBeTruthy();
    expect(removeBudget).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('budget-editor-remove'));
    expect(alertSpy).toHaveBeenCalledTimes(2);
    const secondButtons = alertSpy.mock.calls[1]?.[2];
    await pressAlertButton(secondButtons, en.budget.remove.confirm);
    await waitFor(() => {
      expect(removeBudget).toHaveBeenCalledWith({
        target: { scope: 'overall' },
        source: 'budgets',
      });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('budget-editor-sheet')).toBeNull();
    });
    await waitFor(() => {
      expect(screen.getByText(en.budgets.removedToast)).toBeTruthy();
    });
    expect(screen.queryByTestId('toast-mascot', { includeHiddenElements: true })).toBeNull();
  });

  it('keeps the editor open with ErrorNotice on remove failure', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'budget.remove',
      incidentId: '88888888-8888-4888-8888-888888888888',
    });
    const removeBudget = jest.fn(
      (_input: RemoveBudgetServiceInput): Promise<ServiceResult<RemoveBudgetOutcome>> =>
        Promise.resolve(err(failure)),
    );
    await renderBudgets({
      view: monthView({
        overallSpent: minor(25_000),
        overall: overallRow(25_000, 100_000),
        hasAnyBudget: true,
      }),
      editorFor: (target) =>
        makeEditorView(target, {
          currentAmountMinor: minor(100_000),
          advice: insufficientAdvice(),
        }),
      budgets: { removeBudget },
    });
    await waitFor(() => {
      expect(screen.getByTestId('budget-overall-edit')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budget-overall-edit'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-editor-remove')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('budget-editor-remove'));
    await pressAlertButton(alertSpy.mock.calls[0]?.[2], en.budget.remove.confirm);
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('budget-editor-sheet')).toBeTruthy();
    expect(screen.getByTestId('budget-amount-display')).toHaveTextContent('Rs\u00a01,000');
    expect(screen.getByTestId('budget-editor-remove').props.accessibilityState).toMatchObject({
      disabled: false,
      busy: false,
    });
    expect(screen.queryByText(en.budgets.removedToast)).toBeNull();
  });

  it('closes without confirmation and discards unsaved changes via close and scrim', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderBudgets({
      editorFor: (target) =>
        makeEditorView(target, { currentAmountMinor: null, advice: insufficientAdvice() }),
    });
    await openOverallEditorFromEmpty();
    await pressKeypad(['1', '0', '0']);
    expect(screen.getByTestId('budget-amount-display')).toHaveTextContent('Rs\u00a0100');
    await fireEvent.press(screen.getByTestId('budget-editor-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('budget-editor-sheet')).toBeNull();
    });
    expect(alertSpy).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('budget-overall-set'));
    await waitFor(() => {
      expect(screen.getByTestId('budget-editor-sheet')).toBeTruthy();
    });
    expect(screen.getByTestId('budget-amount-display')).toHaveTextContent('Rs\u00a00');
    await pressKeypad(['2', '0', '0']);
    expect(screen.getByTestId('budget-amount-display')).toHaveTextContent('Rs\u00a0200');
    await fireEvent.press(
      screen.getByTestId('budget-editor-scrim', { includeHiddenElements: true }),
    );
    await waitFor(() => {
      expect(screen.queryByTestId('budget-editor-sheet')).toBeNull();
    });
    expect(alertSpy).not.toHaveBeenCalled();
  });
});
