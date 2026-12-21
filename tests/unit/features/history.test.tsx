import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { en, formatCopy } from '@/copy/en';
import { CATEGORY_PALETTE } from '@/design/tokens';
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
import { createFakeClock } from '@/testing/platform-fakes';
import { HistoryScreen } from '@/features/history';
import { createDeferred, makeAppFailure, renderWithProviders, styleOf } from '../../helpers/ui';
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
const FEBRUARY = monthKeyFromDate(localDate('2026-02-10'));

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

const HIDDEN_QUERY = { includeHiddenElements: true } as const;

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

const FEBRUARY_ENTRIES: readonly EntryView[] = [
  entryView('entry-f1', 'expense', 10000, FOOD, '2026-02-05', '2026-02-05T09:00:00.000Z'),
  entryView('entry-f2', 'expense', 5000, FOOD, '2026-02-10', '2026-02-10T09:00:00.000Z'),
  entryView('entry-f3', 'expense', 2500, TRANSPORT, '2026-02-25', '2026-02-25T09:00:00.000Z'),
];

const MIXED_ENTRIES: readonly EntryView[] = [
  entryView('entry-m1', 'expense', 10000, FOOD, '2026-12-15', '2026-12-15T10:00:00.000Z'),
  entryView('entry-m2', 'income', 50000, SALARY, '2026-12-15', '2026-12-15T09:00:00.000Z'),
  entryView('entry-m3', 'expense', 2500, TRANSPORT, '2026-12-14', '2026-12-14T09:00:00.000Z'),
];

const INCOME_ONLY_ENTRIES: readonly EntryView[] = [
  entryView('entry-i1', 'income', 100000, SALARY, '2026-12-16', '2026-12-16T09:00:00.000Z'),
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
    entries: monthEntries,
    categoryOptions,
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

  it('renders summary, filters, analytics cards, grouped entries, date totals, and row navigation', async () => {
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
    const categoryFilterIDs = screen
      .getAllByTestId(/^history-filter-category-/)
      .map((node) => String(node.props.testID));
    expect(categoryFilterIDs).toEqual([
      'history-filter-category-all',
      `history-filter-category-${FOOD.id}`,
      `history-filter-category-${TRANSPORT.id}`,
      `history-filter-category-${SALARY.id}`,
    ]);

    // Category breakdown card.
    expect(screen.getByTestId('history-breakdown-card')).toBeTruthy();
    expect(screen.getByText(en.history.analytics.breakdownTitle)).toBeTruthy();
    expect(
      screen.getByText(formatCopy(en.history.analytics.breakdownSpent, { amount: 'Rs\u00A0175' })),
    ).toBeTruthy();
    expect(screen.getByText(en.history.analytics.breakdownHint)).toBeTruthy();
    const breakdownRowIDs = screen
      .getAllByTestId(/^history-breakdown-row-/)
      .map((node) => String(node.props.testID));
    expect(breakdownRowIDs).toEqual([
      `history-breakdown-row-${FOOD.id}`,
      `history-breakdown-row-${TRANSPORT.id}`,
    ]);
    const foodRow = screen.getByTestId(`history-breakdown-row-${FOOD.id}`);
    expect(foodRow.props.accessibilityRole).toBe('button');
    expect(foodRow.props.accessibilityLabel).toBe('Food & Drink, Rs\u00A0125, 71% of spending');
    expect(foodRow.props.accessibilityState).toMatchObject({ selected: false });
    const transportRow = screen.getByTestId(`history-breakdown-row-${TRANSPORT.id}`);
    expect(transportRow.props.accessibilityLabel).toBe('Transport, Rs\u00A050, 29% of spending');
    expect(
      styleOf(screen.getByTestId(`history-breakdown-bar-${FOOD.id}`, HIDDEN_QUERY)),
    ).toMatchObject({
      width: '71%',
      height: 6,
      backgroundColor: CATEGORY_PALETTE[FOOD.colorKey].light.foreground,
    });
    expect(
      styleOf(screen.getByTestId(`history-breakdown-bar-${TRANSPORT.id}`, HIDDEN_QUERY)),
    ).toMatchObject({
      width: '29%',
      backgroundColor: CATEGORY_PALETTE[TRANSPORT.colorKey].light.foreground,
    });
    expect(styleOf(foodRow)).toMatchObject({ minHeight: 56, opacity: 1 });

    // Spend chart card, default daily.
    expect(screen.getByTestId('history-chart-card')).toBeTruthy();
    expect(screen.getByText(en.history.analytics.dailyTitle)).toBeTruthy();
    expect(screen.getByText('Rs\u00A0175 spent \u00B7 2 days with spending')).toBeTruthy();
    const dailyToggle = screen.getByTestId('history-chart-mode-daily');
    expect(dailyToggle.props.accessibilityLabel).toBe(en.history.analytics.toggleDailyA11y);
    expect(dailyToggle.props.accessibilityState).toMatchObject({ selected: true });
    const weeklyToggle = screen.getByTestId('history-chart-mode-weekly');
    expect(weeklyToggle.props.accessibilityLabel).toBe(en.history.analytics.toggleWeeklyA11y);
    expect(weeklyToggle.props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.getByTestId('history-daily-bars', HIDDEN_QUERY)).toBeTruthy();
    expect(screen.queryByTestId('history-weekly-bars', HIDDEN_QUERY)).toBeNull();
    expect(screen.getByTestId('history-chart-day-first')).toHaveTextContent('1');
    expect(screen.getByTestId('history-chart-day-last')).toHaveTextContent('31');

    // Grouped entries and date headers with day totals.
    const todayHeader = screen.getByTestId('history-section-header-2026-12-17');
    expect(within(todayHeader).getByText('Today').props.accessibilityRole).toBe('header');
    expect(screen.getByTestId('history-day-total-2026-12-17')).toHaveTextContent(
      '\u2212\u00A0Rs\u00A0150',
    );
    expect(styleOf(todayHeader)).toMatchObject({
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
    });
    expect(screen.getByTestId('history-day-total-2026-12-16')).toHaveTextContent(
      '+\u00A0Rs\u00A01,000',
    );
    expect(screen.getByTestId('history-day-total-2026-12-10')).toHaveTextContent(
      '\u2212\u00A0Rs\u00A025',
    );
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
    expect(
      within(screen.getByTestId('history-entry-entry-1')).getByText('\u2212\u00A0Rs\u00A0100'),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('history-entry-entry-3')).getByText('+\u00A0Rs\u00A01,000'),
    ).toBeTruthy();
    expect(getHistoryView).toHaveBeenCalledTimes(1);
    expect(getHistoryView).toHaveBeenCalledWith({
      monthKey: DECEMBER,
      source: 'history',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId('history-entry-entry-1'));
    expect(mockPush).toHaveBeenCalledWith('/entry/entry-1');
  });

  it('navigates backdated months, resets category, preserves type and chart mode, and enforces limits', async () => {
    const allEntries = [...DECEMBER_ENTRIES, ...NOVEMBER_ENTRIES];
    const { getHistoryView, overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, allEntries, OCTOBER, DECEMBER))),
    );
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    });
    expect(getHistoryView).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('history-chart-mode-weekly'));
    await waitFor(() => {
      expect(screen.getByText(en.history.analytics.weeklyTitle)).toBeTruthy();
    });
    expect(screen.getByTestId('history-weekly-bars', HIDDEN_QUERY)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('history-filter-type-expenses'));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-1')).toBeTruthy();
      expect(screen.queryByTestId('history-entry-entry-3')).toBeNull();
    });
    await fireEvent.press(screen.getByTestId(`history-filter-category-${TRANSPORT.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-2')).toBeTruthy();
      expect(screen.queryByTestId('history-entry-entry-1')).toBeNull();
    });
    expect(screen.getByText('Rs\u00A050 spent across 5 weeks')).toBeTruthy();
    expect(getHistoryView).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('history-loading')).toBeNull();
    expect(screen.queryByTestId('history-summary-loading')).toBeNull();

    expect(screen.getByTestId('history-prev-month').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    await fireEvent.press(screen.getByTestId('history-prev-month'));
    await waitFor(() => {
      expect(screen.getByTestId('history-month-label')).toHaveTextContent('November 2026');
    });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00A025');
    });
    expect(getHistoryView).toHaveBeenLastCalledWith({
      monthKey: NOVEMBER,
      source: 'history',
      trigger: 'screen_load',
    });
    expect(getHistoryView).toHaveBeenCalledTimes(2);
    expect(
      screen.getByTestId('history-filter-category-all').props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(
      screen.getByTestId('history-filter-type-expenses').props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(screen.getByTestId('history-chart-mode-weekly').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByText(en.history.analytics.weeklyTitle)).toBeTruthy();
    expect(screen.getByText('Rs\u00A025 spent across 5 weeks')).toBeTruthy();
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
        source: 'history',
        trigger: 'screen_load',
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('history-empty-state')).toBeTruthy();
    });
    expect(screen.queryByTestId('history-breakdown-card')).toBeNull();
    expect(screen.queryByTestId('history-chart-card')).toBeNull();
    expect(screen.queryByTestId('history-no-spending-card')).toBeNull();
    expect(screen.getByTestId('history-prev-month').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.getByTestId('history-next-month').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    expect(getHistoryView.mock.calls.map((call) => call[0].monthKey)).toEqual([
      DECEMBER,
      NOVEMBER,
      OCTOBER,
    ]);
  });

  it('combines type and category filters, hides analytics for income, keeps summary unfiltered, and clears filtered-empty', async () => {
    const { getHistoryView, overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, DECEMBER_ENTRIES, DECEMBER, DECEMBER))),
    );
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    });
    expect(getHistoryView).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('history-filter-type-expenses'));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-1')).toBeTruthy();
      expect(screen.getByTestId('history-entry-entry-2')).toBeTruthy();
      expect(screen.queryByTestId('history-entry-entry-3')).toBeNull();
    });
    expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    expect(screen.getByTestId('history-summary-received')).toHaveTextContent('Rs\u00a01,000');
    expect(screen.getByTestId('history-breakdown-card')).toBeTruthy();
    expect(screen.getByTestId('history-chart-card')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('history-filter-type-income'));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-3')).toBeTruthy();
      expect(screen.queryByTestId('history-entry-entry-1')).toBeNull();
    });
    expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    expect(screen.queryByTestId('history-breakdown-card')).toBeNull();
    expect(screen.queryByTestId('history-chart-card')).toBeNull();
    expect(screen.queryByTestId('history-no-spending-card')).toBeNull();

    await fireEvent.press(screen.getByTestId('history-filter-type-all'));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-1')).toBeTruthy();
    });
    expect(screen.getByTestId('history-breakdown-card')).toBeTruthy();
    expect(screen.getByTestId('history-chart-card')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('history-chart-mode-weekly'));
    await waitFor(() => {
      expect(screen.getByText(en.history.analytics.weeklyTitle)).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId(`history-filter-category-${TRANSPORT.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-2')).toBeTruthy();
      expect(screen.queryByTestId('history-entry-entry-1')).toBeNull();
      expect(screen.queryByTestId('history-entry-entry-3')).toBeNull();
    });
    expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    expect(screen.getByTestId('history-summary-received')).toHaveTextContent('Rs\u00a01,000');
    expect(screen.getByText('Rs\u00A050 spent across 5 weeks')).toBeTruthy();
    expect(screen.getByTestId('history-day-total-2026-12-17')).toHaveTextContent(
      '\u2212\u00A0Rs\u00A050',
    );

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
    expect(screen.queryByTestId('history-breakdown-card')).toBeNull();
    expect(screen.queryByTestId('history-chart-card')).toBeNull();
    expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    expect(screen.getByTestId('history-summary-received')).toHaveTextContent('Rs\u00a01,000');

    await fireEvent.press(screen.getByTestId('history-clear-filters'));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-1')).toBeTruthy();
      expect(screen.getByTestId('history-entry-entry-4')).toBeTruthy();
    });
    expect(screen.getByTestId('history-entry-entry-2')).toBeTruthy();
    expect(screen.getByTestId('history-entry-entry-3')).toBeTruthy();
    expect(screen.getByTestId('history-breakdown-card')).toBeTruthy();
    expect(screen.getByText(en.history.analytics.weeklyTitle)).toBeTruthy();
    expect(getHistoryView).toHaveBeenCalledTimes(1);
    expect(getHistoryView).toHaveBeenLastCalledWith({
      monthKey: DECEMBER,
      source: 'history',
      trigger: 'screen_load',
    });
    expect(screen.queryByTestId('history-loading')).toBeNull();
    expect(screen.queryByTestId('history-summary-loading')).toBeNull();
    expect(screen.getByTestId('history-filter-type-all').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(
      screen.getByTestId('history-filter-category-all').props.accessibilityState,
    ).toMatchObject({ selected: true });
  });

  it('toggles category focus from chips and breakdown rows without refetching', async () => {
    const { getHistoryView, overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, DECEMBER_ENTRIES, DECEMBER, DECEMBER))),
    );
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    });

    await fireEvent.press(screen.getByTestId(`history-filter-category-${TRANSPORT.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-2')).toBeTruthy();
      expect(screen.queryByTestId('history-entry-entry-1')).toBeNull();
    });
    expect(
      screen.getByTestId(`history-filter-category-${TRANSPORT.id}`).props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(screen.getByTestId('history-day-total-2026-12-17')).toHaveTextContent(
      '\u2212\u00A0Rs\u00A050',
    );
    const focusedTransportRow = screen.getByTestId(`history-breakdown-row-${TRANSPORT.id}`);
    const dimmedFoodRow = screen.getByTestId(`history-breakdown-row-${FOOD.id}`);
    expect(focusedTransportRow.props.accessibilityState).toMatchObject({ selected: true });
    expect(styleOf(focusedTransportRow)).toMatchObject({
      backgroundColor: '#E7EEFF',
      opacity: 1,
    });
    expect(styleOf(dimmedFoodRow).opacity).toBe(0.55);
    expect(screen.getByTestId('history-breakdown-card')).toBeTruthy();

    // Pressing the already selected category chip clears the focus.
    await fireEvent.press(screen.getByTestId(`history-filter-category-${TRANSPORT.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-1')).toBeTruthy();
    });
    expect(
      screen.getByTestId('history-filter-category-all').props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(
      screen.getByTestId(`history-filter-category-${TRANSPORT.id}`).props.accessibilityState,
    ).toMatchObject({ selected: false });
    expect(styleOf(screen.getByTestId(`history-breakdown-row-${FOOD.id}`)).opacity).toBe(1);
    expect(screen.getByTestId('history-day-total-2026-12-17')).toHaveTextContent(
      '\u2212\u00A0Rs\u00A0150',
    );

    // Pressing a breakdown row focuses that category and filters list/day totals.
    await fireEvent.press(screen.getByTestId(`history-breakdown-row-${FOOD.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-1')).toBeTruthy();
      expect(screen.getByTestId('history-entry-entry-4')).toBeTruthy();
      expect(screen.queryByTestId('history-entry-entry-2')).toBeNull();
      expect(screen.queryByTestId('history-entry-entry-3')).toBeNull();
    });
    expect(screen.getByTestId('history-section-header-2026-12-17')).toBeTruthy();
    expect(screen.getByTestId('history-section-header-2026-12-10')).toBeTruthy();
    expect(screen.queryByTestId('history-section-header-2026-12-16')).toBeNull();
    expect(screen.getByTestId('history-day-total-2026-12-17')).toHaveTextContent(
      '\u2212\u00A0Rs\u00A0100',
    );
    expect(screen.getByTestId('history-day-total-2026-12-10')).toHaveTextContent(
      '\u2212\u00A0Rs\u00A025',
    );
    expect(
      screen.getByTestId(`history-breakdown-row-${FOOD.id}`).props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(styleOf(screen.getByTestId(`history-breakdown-row-${TRANSPORT.id}`)).opacity).toBe(0.55);
    expect(screen.getByText('Rs\u00A0125 spent \u00B7 2 days with spending')).toBeTruthy();
    expect(screen.getByTestId('history-filter-type-all').props.accessibilityState).toMatchObject({
      selected: true,
    });

    // Pressing the focused row again clears the category.
    await fireEvent.press(screen.getByTestId(`history-breakdown-row-${FOOD.id}`));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-2')).toBeTruthy();
      expect(screen.getByTestId('history-entry-entry-3')).toBeTruthy();
    });
    expect(
      screen.getByTestId(`history-breakdown-row-${FOOD.id}`).props.accessibilityState,
    ).toMatchObject({ selected: false });

    // All categories chip clears an active category too.
    await fireEvent.press(screen.getByTestId(`history-filter-category-${FOOD.id}`));
    await waitFor(() => {
      expect(
        screen.getByTestId(`history-filter-category-${FOOD.id}`).props.accessibilityState,
      ).toMatchObject({ selected: true });
    });
    await fireEvent.press(screen.getByTestId('history-filter-category-all'));
    await waitFor(() => {
      expect(
        screen.getByTestId('history-filter-category-all').props.accessibilityState,
      ).toMatchObject({ selected: true });
    });
    expect(screen.getByTestId('history-entry-entry-2')).toBeTruthy();
    expect(getHistoryView).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('history-loading')).toBeNull();
    expect(screen.queryByTestId('history-summary-loading')).toBeNull();
  });

  it('hides both analytics cards for income type or income category', async () => {
    const { getHistoryView, overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, DECEMBER_ENTRIES, DECEMBER, DECEMBER))),
    );
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    });

    await fireEvent.press(screen.getByTestId('history-filter-type-income'));
    await waitFor(() => {
      expect(screen.getByTestId('history-entry-entry-3')).toBeTruthy();
    });
    expect(screen.queryByTestId('history-breakdown-card')).toBeNull();
    expect(screen.queryByTestId('history-chart-card')).toBeNull();
    expect(screen.queryByTestId('history-no-spending-card')).toBeNull();

    await fireEvent.press(screen.getByTestId('history-filter-type-all'));
    await waitFor(() => {
      expect(screen.getByTestId('history-breakdown-card')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId(`history-filter-category-${SALARY.id}`));
    await waitFor(() => {
      expect(screen.queryByTestId('history-entry-entry-1')).toBeNull();
    });
    expect(screen.queryByTestId('history-breakdown-card')).toBeNull();
    expect(screen.queryByTestId('history-chart-card')).toBeNull();

    await fireEvent.press(screen.getByTestId('history-filter-category-all'));
    await waitFor(() => {
      expect(screen.getByTestId('history-breakdown-card')).toBeTruthy();
    });
    expect(getHistoryView).toHaveBeenCalledTimes(1);
  });

  it('shows the no-spending card and no analytics for an income-only month', async () => {
    const { getHistoryView, overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, INCOME_ONLY_ENTRIES, DECEMBER, DECEMBER))),
    );
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-no-spending-card')).toBeTruthy();
    });
    expect(screen.getByText(en.history.analytics.noSpending)).toBeTruthy();
    expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a00');
    expect(screen.getByTestId('history-summary-received')).toHaveTextContent('Rs\u00a01,000');
    expect(screen.getByTestId('history-entry-entry-i1')).toBeTruthy();
    expect(screen.getByTestId('history-day-total-2026-12-16')).toHaveTextContent(
      '+\u00A0Rs\u00A01,000',
    );
    expect(screen.queryByTestId('history-breakdown-card')).toBeNull();
    expect(screen.queryByTestId('history-chart-card')).toBeNull();

    await fireEvent.press(screen.getByTestId('history-filter-type-income'));
    await waitFor(() => {
      expect(screen.getByTestId('history-no-spending-card')).toBeTruthy();
    });
    expect(getHistoryView).toHaveBeenCalledTimes(1);
  });

  it('shows both day totals for a mixed day and category-only totals when filtered', async () => {
    const { getHistoryView, overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, MIXED_ENTRIES, DECEMBER, DECEMBER))),
    );
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0125');
    });
    expect(screen.getByTestId('history-day-total-2026-12-15')).toHaveTextContent(
      '\u2212\u00A0Rs\u00A0100 \u00B7 +\u00A0Rs\u00A0500',
    );
    expect(screen.getByTestId('history-day-total-2026-12-14')).toHaveTextContent(
      '\u2212\u00A0Rs\u00A025',
    );

    await fireEvent.press(screen.getByTestId(`history-filter-category-${FOOD.id}`));
    await waitFor(() => {
      expect(screen.queryByTestId('history-entry-entry-m3')).toBeNull();
    });
    expect(screen.getByTestId('history-section-header-2026-12-15')).toBeTruthy();
    expect(screen.queryByTestId('history-section-header-2026-12-14')).toBeNull();
    expect(screen.getByTestId('history-day-total-2026-12-15')).toHaveTextContent(
      '\u2212\u00A0Rs\u00A0100',
    );
    expect(screen.getByTestId('history-breakdown-card')).toBeTruthy();
    expect(screen.getByTestId('history-chart-card')).toBeTruthy();
    expect(getHistoryView).toHaveBeenCalledTimes(1);
  });

  it('toggles daily and weekly chart modes with labels and bars for a 31-day month', async () => {
    const { getHistoryView, overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, DECEMBER_ENTRIES, DECEMBER, DECEMBER))),
    );
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    });
    expect(screen.getByText(en.history.analytics.dailyTitle)).toBeTruthy();
    expect(screen.getByTestId('history-daily-bars', HIDDEN_QUERY)).toBeTruthy();
    expect(screen.getByTestId('history-chart-day-last')).toHaveTextContent('31');
    expect(screen.getByText('Rs\u00A0175 spent \u00B7 2 days with spending')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('history-chart-mode-weekly'));
    await waitFor(() => {
      expect(screen.getByText(en.history.analytics.weeklyTitle)).toBeTruthy();
    });
    expect(screen.queryByTestId('history-daily-bars', HIDDEN_QUERY)).toBeNull();
    expect(screen.getByTestId('history-weekly-bars', HIDDEN_QUERY)).toBeTruthy();
    expect(screen.getByText('Rs\u00A0175 spent across 5 weeks')).toBeTruthy();
    expect(screen.getByTestId('history-chart-mode-weekly').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('history-chart-mode-daily').props.accessibilityState).toMatchObject({
      selected: false,
    });
    for (const [startDay, endDay, label] of [
      [1, 7, '1\u20137'],
      [8, 14, '8\u201314'],
      [15, 21, '15\u201321'],
      [22, 28, '22\u201328'],
      [29, 31, '29\u201331'],
    ] as const) {
      expect(
        screen.getByTestId(`history-chart-week-label-${String(startDay)}-${String(endDay)}`),
      ).toHaveTextContent(label);
    }
    expect(screen.queryByTestId('history-chart-day-first')).toBeNull();
    expect(screen.queryByTestId('history-chart-day-last')).toBeNull();

    await fireEvent.press(screen.getByTestId('history-chart-mode-daily'));
    await waitFor(() => {
      expect(screen.getByText(en.history.analytics.dailyTitle)).toBeTruthy();
    });
    expect(screen.getByTestId('history-daily-bars', HIDDEN_QUERY)).toBeTruthy();
    expect(screen.queryByTestId('history-weekly-bars', HIDDEN_QUERY)).toBeNull();
    expect(screen.queryByTestId('history-chart-week-label-1-7')).toBeNull();
    expect(getHistoryView).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('history-loading')).toBeNull();
    expect(screen.queryByTestId('history-summary-loading')).toBeNull();
  });

  it('shows four weekly buckets for a 28-day month', async () => {
    const clock = createFakeClock('2026-02-10T15:30:00.000Z');
    const { overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, FEBRUARY_ENTRIES, FEBRUARY, FEBRUARY))),
    );
    await renderWithProviders(<HistoryScreen />, { clock, overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a0175');
    });
    expect(screen.getByTestId('history-month-label')).toHaveTextContent('February 2026');
    expect(screen.getByTestId('history-chart-day-first')).toHaveTextContent('1');
    expect(screen.getByTestId('history-chart-day-last')).toHaveTextContent('28');
    expect(screen.getByText('Rs\u00A0175 spent \u00B7 3 days with spending')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('history-chart-mode-weekly'));
    await waitFor(() => {
      expect(screen.getByText(en.history.analytics.weeklyTitle)).toBeTruthy();
    });
    expect(screen.getByText('Rs\u00A0175 spent across 4 weeks')).toBeTruthy();
    expect(screen.getByTestId('history-chart-week-label-1-7')).toHaveTextContent('1\u20137');
    expect(screen.getByTestId('history-chart-week-label-8-14')).toHaveTextContent('8\u201314');
    expect(screen.getByTestId('history-chart-week-label-15-21')).toHaveTextContent('15\u201321');
    expect(screen.getByTestId('history-chart-week-label-22-28')).toHaveTextContent('22\u201328');
    expect(screen.queryByTestId('history-chart-week-label-29-28')).toBeNull();
    expect(screen.getAllByTestId(/^history-chart-week-label-/)).toHaveLength(4);
  });

  it('uses singular day copy for one active day with 30-day weekly buckets', async () => {
    const novClock = createFakeClock('2026-11-15T15:30:00.000Z');
    const november = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, NOVEMBER_ENTRIES, NOVEMBER, NOVEMBER))),
    );
    await renderWithProviders(<HistoryScreen />, {
      clock: novClock,
      overrides: { entries: november.overrides },
    });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a025');
    });
    expect(screen.getByText('Rs\u00A025 spent \u00B7 1 day with spending')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('history-chart-mode-weekly'));
    await waitFor(() => {
      expect(screen.getByText('Rs\u00A025 spent across 5 weeks')).toBeTruthy();
    });
    expect(screen.getByTestId('history-chart-week-label-29-30')).toHaveTextContent('29\u201330');
  });

  it('shows <1% share and minimum bar width for tiny category spending', async () => {
    const tinyEntries: readonly EntryView[] = [
      entryView('entry-t1', 'expense', 10000, FOOD, '2026-12-17', '2026-12-17T10:00:00.000Z'),
      entryView('entry-t2', 'expense', 50, TRANSPORT, '2026-12-17', '2026-12-17T09:00:00.000Z'),
    ];
    const { overrides } = serviceWithHistory((input) =>
      Promise.resolve(ok(historyFor(input, tinyEntries, DECEMBER, DECEMBER))),
    );
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00A0100.50');
    });
    expect(
      screen.getByTestId(`history-breakdown-row-${TRANSPORT.id}`).props.accessibilityLabel,
    ).toBe('Transport, Rs\u00A00.50, <1% of spending');
    expect(
      styleOf(screen.getByTestId(`history-breakdown-bar-${TRANSPORT.id}`, HIDDEN_QUERY)).width,
    ).toBe('3%');
    expect(screen.getByTestId(`history-breakdown-bar-${FOOD.id}`, HIDDEN_QUERY)).toBeTruthy();
  });

  it('shows the empty-month mascot state, hides filters and analytics, and shows no cards', async () => {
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
    expect(screen.queryByTestId('history-breakdown-card')).toBeNull();
    expect(screen.queryByTestId('history-chart-card')).toBeNull();
    expect(screen.queryByTestId('history-no-spending-card')).toBeNull();
  });

  it('shows summary and list skeletons while loading with the month selector still visible and no analytics', async () => {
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
    expect(screen.queryByTestId('history-breakdown-card')).toBeNull();
    expect(screen.queryByTestId('history-chart-card')).toBeNull();
    expect(screen.queryByTestId('history-no-spending-card')).toBeNull();
  });

  it('shows skeletons and no analytics while a month change is pending', async () => {
    const pendingNovember = createDeferred<ServiceResult<HistoryView>>();
    const { getHistoryView, overrides } = serviceWithHistory((input) => {
      if (input.monthKey === DECEMBER) {
        return Promise.resolve(ok(historyFor(input, DECEMBER_ENTRIES, NOVEMBER, DECEMBER)));
      }
      return pendingNovember.promise;
    });
    await renderWithProviders(<HistoryScreen />, { overrides: { entries: overrides } });
    await waitFor(() => {
      expect(screen.getByTestId('history-breakdown-card')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('history-prev-month'));
    await waitFor(() => {
      expect(screen.getByTestId('history-month-label')).toHaveTextContent('November 2026');
    });
    expect(screen.getByTestId('history-summary-loading')).toBeTruthy();
    expect(screen.getByTestId('history-loading')).toBeTruthy();
    expect(screen.queryByTestId('history-breakdown-card')).toBeNull();
    expect(screen.queryByTestId('history-chart-card')).toBeNull();
    expect(screen.queryByTestId('history-no-spending-card')).toBeNull();

    await act(async () => {
      pendingNovember.resolve(
        ok(historyFor({ monthKey: NOVEMBER }, NOVEMBER_ENTRIES, NOVEMBER, DECEMBER)),
      );
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.getByTestId('history-summary-spent')).toHaveTextContent('Rs\u00a025');
    });
    expect(screen.getByTestId('history-breakdown-card')).toBeTruthy();
    expect(screen.getByTestId('history-chart-card')).toBeTruthy();
    expect(screen.getByText('Rs\u00A025 spent \u00B7 1 day with spending')).toBeTruthy();
    expect(getHistoryView).toHaveBeenCalledTimes(2);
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
    expect(screen.queryByTestId('history-breakdown-card')).toBeNull();
    expect(screen.queryByTestId('history-chart-card')).toBeNull();
    expect(screen.queryByTestId('history-no-spending-card')).toBeNull();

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
    expect(screen.getByTestId('history-breakdown-card')).toBeTruthy();
    expect(screen.getByTestId('history-chart-card')).toBeTruthy();
  });
});
