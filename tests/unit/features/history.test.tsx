import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { IncidentCode } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { monthKeyFromDate, monthLabelLong, type MonthKey } from '@/domain/dates';
import { summarizeEntries, type EntryKind } from '@/domain/entries';
import { ZERO_MINOR } from '@/domain/money';
import type { Category } from '@/domain/categories';
import type {
  EntryService,
  EntryView,
  HistoryQueryInput,
  HistoryView,
} from '@/services/entry-service';
import type { ServiceResult } from '@/services/results';
import { HistoryScreen } from '@/features/history';
import { makeAppFailure, renderWithProviders } from '../../helpers/ui';
import { localDate, makeCategory, makeEntry, minor } from '../../helpers/domain';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockNavigate = jest.fn();
const mockBack = jest.fn();

jest.mock('expo-router', () => {
  const actual = jest.requireActual<Record<string, unknown>>('expo-router');
  return {
    ...actual,
    useRouter: () => ({
      push: mockPush,
      replace: mockReplace,
      navigate: mockNavigate,
      back: mockBack,
    }),
  };
});

const DECEMBER = monthKeyFromDate(localDate('2026-12-17'));
const NOVEMBER = monthKeyFromDate(localDate('2026-11-15'));
const OCTOBER = monthKeyFromDate(localDate('2026-10-01'));

const FOOD = makeCategory();
const TRANSPORT = makeCategory({
  id: 'preset_expense_transport',
  name: 'Transport',
  nameKey: 'transport',
  iconKey: 'bus',
  colorKey: 'sky',
  sortOrder: 2,
});
const GROCERIES = makeCategory({
  id: 'preset_expense_groceries',
  name: 'Groceries',
  nameKey: 'groceries',
  iconKey: 'shopping-basket',
  colorKey: 'green',
  sortOrder: 1,
});
const SALARY = makeCategory({
  id: 'preset_income_salary',
  kind: 'income',
  name: 'Salary',
  nameKey: 'salary',
  iconKey: 'briefcase',
  colorKey: 'blue',
  sortOrder: 0,
});

function entryView(
  id: string,
  kind: EntryKind,
  amount: number,
  category: Category,
  occurredOn: string,
  createdAt: string,
  note: string | null = null,
): EntryView {
  return {
    entry: makeEntry({
      id,
      kind,
      amountMinor: minor(amount),
      categoryId: category.id,
      occurredOn: localDate(occurredOn),
      createdAt,
      updatedAt: createdAt,
      note,
    }),
    category,
  };
}

const DECEMBER_ENTRIES: readonly EntryView[] = [
  entryView('entry-1', 'expense', 10000, FOOD, '2026-12-17', '2026-12-17T10:00:00.000Z', 'Lunch'),
  entryView('entry-2', 'expense', 5000, TRANSPORT, '2026-12-17', '2026-12-17T09:00:00.000Z'),
  entryView('entry-3', 'income', 100000, SALARY, '2026-12-16', '2026-12-16T09:00:00.000Z'),
  entryView('entry-4', 'expense', 2500, FOOD, '2026-12-10', '2026-12-10T09:00:00.000Z'),
];

const NOVEMBER_ENTRIES: readonly EntryView[] = [
  entryView('entry-5', 'expense', 2500, FOOD, '2026-11-15', '2026-11-15T09:00:00.000Z'),
];

const CATEGORY_ORDER = [FOOD, GROCERIES, TRANSPORT, SALARY];

function historyFor(
  input: HistoryQueryInput,
  allEntries: readonly EntryView[],
  earliestMonthKey: MonthKey,
  currentMonthKey: MonthKey,
): HistoryView {
  const monthKey = input.monthKey as MonthKey;
  const monthEntries = allEntries.filter(
    (view) => monthKeyFromDate(view.entry.occurredOn) === monthKey,
  );
  const filtered = monthEntries.filter(
    (view) =>
      (input.kind === undefined || view.entry.kind === input.kind) &&
      (input.categoryId === undefined || view.entry.categoryId === input.categoryId),
  );
  const categoryOptions = CATEGORY_ORDER.filter((category) =>
    monthEntries.some((view) => view.category.id === category.id),
  );
  return {
    localDate: localDate('2026-12-17'),
    monthKey,
    monthLabelLong: monthLabelLong(monthKey),
    currentMonthKey,
    earliestMonthKey,
    canGoPrevious: monthKey > earliestMonthKey,
    canGoNext: monthKey < currentMonthKey,
    summary: summarizeEntries(monthEntries.map((view) => view.entry)),
    entries: filtered,
    categoryOptions,
    kind: input.kind ?? null,
    categoryId: input.categoryId ?? null,
  };
}

function emptyView(overrides: Partial<HistoryView> = {}): HistoryView {
  return {
    localDate: localDate('2026-12-17'),
    monthKey: DECEMBER,
    monthLabelLong: monthLabelLong(DECEMBER),
    currentMonthKey: DECEMBER,
    earliestMonthKey: DECEMBER,
    canGoPrevious: false,
    canGoNext: false,
    summary: { spent: ZERO_MINOR, received: ZERO_MINOR },
    entries: [],
    categoryOptions: [],
    kind: null,
    categoryId: null,
    ...overrides,
  };
}

function serviceWithHistory(
  implementation: (input: HistoryQueryInput) => Promise<ServiceResult<HistoryView>>,
): {
  readonly getHistoryView: jest.Mock<Promise<ServiceResult<HistoryView>>, [HistoryQueryInput]>;
  readonly overrides: Partial<EntryService>;
} {
  const getHistoryView = jest.fn<Promise<ServiceResult<HistoryView>>, [HistoryQueryInput]>(
    implementation,
  );
  return { getHistoryView, overrides: { getHistoryView } };
}

describe('HistoryScreen', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
  });

  it('renders month selector, full-month summary, month-limited categories, grouped order, and row navigation', async () => {
    const { getHistoryView, overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, DECEMBER_ENTRIES, DECEMBER, DECEMBER))),
    );
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    });

    expect(screen.getByText(en.history.title)).toBeTruthy();
    expect(screen.getByTestId('history-month-label')).toHaveTextContent('December 2026');
    expect(screen.getByTestId('history-summary-received')).toHaveTextContent('Rs\u00a01,000');
    expect(screen.getByText(en.history.summary.spent)).toBeTruthy();
    expect(screen.getByText(en.history.summary.received)).toBeTruthy();

    expect(screen.getByTestId('history-prev-month').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.getByTestId('history-next-month').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.getByLabelText(en.history.prevMonthA11y)).toBeTruthy();
    expect(screen.getByLabelText(en.history.nextMonthA11y)).toBeTruthy();

    expect(screen.getByTestId('history-filter-type-all').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('history-filter-type-expenses')).toBeTruthy();
    expect(screen.getByTestId('history-filter-type-income')).toBeTruthy();
    expect(
      screen.getByTestId('history-filter-category-all').props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(screen.getByTestId(`history-filter-category-${FOOD.id}`)).toBeTruthy();
    expect(screen.getByTestId(`history-filter-category-${TRANSPORT.id}`)).toBeTruthy();
    expect(screen.getByTestId(`history-filter-category-${SALARY.id}`)).toBeTruthy();
    expect(screen.queryByTestId(`history-filter-category-${GROCERIES.id}`)).toBeNull();
    const categoryFilterIDs = screen
      .getAllByTestId(/^history-filter-category-/)
      .map((node) => String(node.props.testID));
    expect(categoryFilterIDs).toEqual([
      'history-filter-category-all',
      `history-filter-category-${FOOD.id}`,
      `history-filter-category-${TRANSPORT.id}`,
      `history-filter-category-${SALARY.id}`,
    ]);

    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByText('Yesterday')).toBeTruthy();
    expect(screen.getByText('10 Dec 2026')).toBeTruthy();
    const rowIDs = screen
      .getAllByTestId(/^history-entry-/)
      .map((node) => String(node.props.testID));
    expect(rowIDs).toEqual([
      'history-entry-entry-1',
      'history-entry-entry-2',
      'history-entry-entry-3',
      'history-entry-entry-4',
    ]);
    expect(screen.getByText('Lunch')).toBeTruthy();
    expect(screen.getByText('−\u00a0Rs\u00a0100')).toBeTruthy();
    expect(screen.getByText('+\u00a0Rs\u00a01,000')).toBeTruthy();
    expect(getHistoryView).toHaveBeenCalledWith({
      monthKey: DECEMBER,
      source: 'history',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId('history-entry-entry-1'));
    expect(mockPush).toHaveBeenCalledWith('/entry/entry-1');
  });

  it('navigates to backdated months, resets category on month change, preserves type, and enforces limits', async () => {
    const allEntries = [...DECEMBER_ENTRIES, ...NOVEMBER_ENTRIES];
    const { getHistoryView, overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, allEntries, OCTOBER, DECEMBER))),
    );
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    });

    expect(screen.getByTestId('history-prev-month').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    expect(screen.getByTestId('history-next-month').props.accessibilityState).toMatchObject({
      disabled: true,
    });

    await fireEvent.press(screen.getByTestId('history-filter-type-expenses'));
    await waitFor(() => {
      expect(getHistoryView).toHaveBeenLastCalledWith({
        monthKey: DECEMBER,
        kind: 'expense',
        source: 'history',
        trigger: 'screen_load',
      });
      expect(screen.getByTestId('history-entry-entry-1')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId(`history-filter-category-${TRANSPORT.id}`));
    await waitFor(() => {
      expect(getHistoryView).toHaveBeenLastCalledWith({
        monthKey: DECEMBER,
        kind: 'expense',
        categoryId: TRANSPORT.id,
        source: 'history',
        trigger: 'screen_load',
      });
      expect(screen.getByTestId('history-entry-entry-2')).toBeTruthy();
      expect(screen.queryByTestId('history-entry-entry-1')).toBeNull();
    });

    await fireEvent.press(screen.getByTestId('history-prev-month'));
    await waitFor(() => {
      expect(screen.getByTestId('history-month-label')).toHaveTextContent('November 2026');
      expect(getHistoryView).toHaveBeenLastCalledWith({
        monthKey: NOVEMBER,
        kind: 'expense',
        source: 'history',
        trigger: 'screen_load',
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a025');
    });
    expect(
      screen.getByTestId('history-filter-category-all').props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(
      screen.getByTestId('history-filter-type-expenses').props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(screen.getByTestId('history-entry-entry-5')).toBeTruthy();
    expect(screen.queryByTestId('history-entry-entry-3')).toBeNull();
    expect(screen.getByTestId('history-prev-month').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    expect(screen.getByTestId('history-next-month').props.accessibilityState).toMatchObject({
      disabled: false,
    });

    await fireEvent.press(screen.getByTestId('history-prev-month'));
    expect(screen.getByTestId('history-month-label')).toHaveTextContent('October 2026');
    await waitFor(() => {
      expect(getHistoryView).toHaveBeenLastCalledWith({
        monthKey: OCTOBER,
        kind: 'expense',
        source: 'history',
        trigger: 'screen_load',
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('history-empty-state')).toBeTruthy();
    });
    expect(screen.getByTestId('history-prev-month').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.getByTestId('history-next-month').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    expect(getHistoryView.mock.calls.map((call) => call[0].monthKey)).toEqual([
      DECEMBER,
      DECEMBER,
      DECEMBER,
      NOVEMBER,
      OCTOBER,
    ]);
  });

  it('combines type and category filters, keeps the summary unfiltered, and clears filtered-empty', async () => {
    const { getHistoryView, overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, DECEMBER_ENTRIES, DECEMBER, DECEMBER))),
    );
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    });

    await fireEvent.press(screen.getByTestId('history-filter-type-expenses'));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-1')).toBeTruthy();
      expect(screen.getByTestId('history-entry-entry-2')).toBeTruthy();
      expect(screen.queryByTestId('history-entry-entry-3')).toBeNull();
    });
    expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    expect(screen.getByTestId('history-summary-received')).toHaveTextContent('Rs\u00a01,000');
    expect(screen.getByTestId(`history-filter-category-${SALARY.id}`)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('history-filter-type-income'));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-3')).toBeTruthy();
      expect(screen.queryByTestId('history-entry-entry-1')).toBeNull();
    });
    expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');

    await fireEvent.press(screen.getByTestId('history-filter-type-all'));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-1')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId(`history-filter-category-${TRANSPORT.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-2')).toBeTruthy();
      expect(screen.queryByTestId('history-entry-entry-1')).toBeNull();
      expect(screen.queryByTestId('history-entry-entry-3')).toBeNull();
    });
    expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    expect(screen.getByTestId('history-summary-received')).toHaveTextContent('Rs\u00a01,000');

    await fireEvent.press(screen.getByTestId('history-filter-type-expenses'));
    await waitFor(() => {
      expect(
        screen.getByTestId('history-filter-type-expenses').props.accessibilityState,
      ).toMatchObject({ selected: true });
    });
    await fireEvent.press(screen.getByTestId(`history-filter-category-${SALARY.id}`));
    await waitFor(() => {
      expect(screen.getByText(en.history.filteredEmpty)).toBeTruthy();
    });
    expect(screen.getByTestId('history-clear-filters')).toBeTruthy();
    expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    expect(screen.getByTestId('history-summary-received')).toHaveTextContent('Rs\u00a01,000');
    expect(getHistoryView).toHaveBeenLastCalledWith({
      monthKey: DECEMBER,
      kind: 'expense',
      categoryId: SALARY.id,
      source: 'history',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId('history-clear-filters'));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-1')).toBeTruthy();
      expect(screen.getByTestId('history-entry-entry-4')).toBeTruthy();
    });
    expect(screen.getByTestId('history-entry-entry-2')).toBeTruthy();
    expect(screen.getByTestId('history-entry-entry-3')).toBeTruthy();
    expect(getHistoryView).toHaveBeenLastCalledWith({
      monthKey: DECEMBER,
      source: 'history',
      trigger: 'screen_load',
    });
    expect(screen.getByTestId('history-filter-type-all').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(
      screen.getByTestId('history-filter-category-all').props.accessibilityState,
    ).toMatchObject({ selected: true });
  });

  it('shows the empty-month mascot state and hides filter rows', async () => {
    const { overrides } = serviceWithHistory(() => Promise.resolve(ok(emptyView())));
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-empty-state')).toBeTruthy();
    });
    expect(screen.getByText(en.history.empty.title)).toBeTruthy();
    expect(screen.getByText(en.history.empty.body)).toBeTruthy();
    expect(screen.getByLabelText(en.a11y.mascot.peek)).toBeTruthy();
    expect(screen.getByTestId('history-month-label')).toHaveTextContent('December 2026');
    expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a00');
    expect(screen.getByTestId('history-summary-received')).toHaveTextContent('Rs\u00a00');
    expect(screen.queryByTestId('history-filter-type-all')).toBeNull();
    expect(screen.queryByTestId('history-filter-category-all')).toBeNull();
    expect(screen.queryByTestId('history-filtered-empty')).toBeNull();
  });

  it('shows summary and list skeletons while loading with the month selector still visible', async () => {
    const pending = new Promise<ServiceResult<HistoryView>>(() => undefined);
    const { overrides } = serviceWithHistory(() => pending);
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    expect(screen.getByTestId('history-screen')).toBeTruthy();
    expect(screen.getByTestId('history-month-label')).toHaveTextContent('December 2026');
    expect(screen.getByTestId('history-prev-month')).toBeTruthy();
    expect(screen.getByTestId('history-next-month')).toBeTruthy();
    expect(screen.getByTestId('history-summary-loading')).toBeTruthy();
    expect(screen.getByTestId('history-loading')).toBeTruthy();
    expect(screen.queryByTestId('history-summary-card')).toBeNull();
  });

  it('shows ErrorState with retry and Details while keeping the month selector on load failure', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      incidentId: '88888888-8888-4888-8888-888888888888',
    });
    const { getHistoryView, overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, DECEMBER_ENTRIES, DECEMBER, DECEMBER))),
    );
    getHistoryView.mockResolvedValueOnce(err(failure));
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_QUERY_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('history-month-label')).toHaveTextContent('December 2026');
    expect(screen.getByTestId('history-prev-month')).toBeTruthy();
    expect(screen.getByTestId('history-next-month')).toBeTruthy();
    expect(screen.queryByTestId('history-summary-card')).toBeNull();

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(failure.incidentId)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });

    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(getHistoryView).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    });
    expect(screen.getByTestId('history-entry-entry-1')).toBeTruthy();
  });
});
