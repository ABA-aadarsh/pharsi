import { useEffect } from 'react';
import { IncidentCode } from '@/domain/errors';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { checkinRecordedText } from '@/copy/format';
import { err, ok } from '@/domain/result';
import { monthKeyFromDate } from '@/domain/dates';
import { ZERO_MINOR } from '@/domain/money';
import type { TodayView } from '@/services/entry-service';
import type { ThisMonthBudgetsView } from '@/services/budget-service';
import { TodayScreen } from '@/features/today';
import { useBootstrap } from '@/providers/bootstrap-context';
import { queryKeys } from '@/providers/query';
import { makeAppFailure, renderWithProviders, styleOf } from '../../helpers/ui';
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

function emptyToday(entries: TodayView['entries'] = [], totals?: TodayView['totals']): TodayView {
  return {
    localDate: localDate('2026-12-17'),
    entries,
    totals: totals ?? { spent: ZERO_MINOR, received: ZERO_MINOR },
  };
}

function month(overrides: Partial<ThisMonthBudgetsView> = {}): ThisMonthBudgetsView {
  return {
    localDate: localDate('2026-12-17'),
    monthKey: monthKeyFromDate(localDate('2026-12-17')),
    overallSpent: ZERO_MINOR,
    overall: null,
    categoryRows: [],
    categorySum: ZERO_MINOR,
    categorySumOverBy: null,
    activeExpenseCategories: [],
    availableCategoryOptions: [],
    hasAnyBudget: false,
    ...overrides,
  };
}

function QueryClientProbe({
  capture,
}: {
  readonly capture: (client: ReturnType<typeof useBootstrap>['queryClient']) => void;
}) {
  const { queryClient } = useBootstrap();
  useEffect(() => {
    capture(queryClient);
  }, [capture, queryClient]);
  return null;
}

describe('TodayScreen', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
  });

  it('renders the empty state with month card, actions, and navigation', async () => {
    const harness = {
      overrides: {
        entries: { getTodayView: () => Promise.resolve(ok(emptyToday())) },
        budgets: {
          getThisMonthView: () => Promise.resolve(ok(month({ overallSpent: minor(12300) }))),
        },
      },
    };
    await renderWithProviders(<TodayScreen />, harness);
    await waitFor(() => {
      expect(screen.getByText(en.today.empty.title)).toBeTruthy();
    });
    expect(screen.getByText(en.today.title)).toBeTruthy();
    expect(screen.getByText('17 Dec 2026')).toBeTruthy();
    expect(screen.getByTestId('today-month-card')).toBeTruthy();
    expect(screen.getByText('Rs\u00a0123 spent')).toBeTruthy();
    expect(screen.getByTestId('today-set-budget-link')).toBeTruthy();
    expect(screen.getByLabelText(en.a11y.mascot.peek)).toBeTruthy();
    expect(screen.queryByTestId('today-month-progress')).toBeNull();

    await fireEvent.press(screen.getByTestId('today-add-expense-button'));
    expect(mockPush).toHaveBeenCalledWith('/add');
    await fireEvent.press(screen.getByTestId('today-add-income-button'));
    expect(mockPush).toHaveBeenCalledWith('/add?kind=income');
    await fireEvent.press(screen.getByTestId('today-set-budget-link'));
    expect(mockNavigate).toHaveBeenCalledWith('/budgets');
  });

  it('shows the check-in card in check-in mode with the empty support copy', async () => {
    await renderWithProviders(<TodayScreen checkIn />, {
      overrides: {
        entries: { getTodayView: () => Promise.resolve(ok(emptyToday())) },
        budgets: { getThisMonthView: () => Promise.resolve(ok(month())) },
      },
    });
    await waitFor(() => {
      expect(screen.getByTestId('today-checkin-card')).toBeTruthy();
    });
    expect(screen.getByText(en.today.checkin.title)).toBeTruthy();
    expect(screen.getByText(en.today.checkin.empty)).toBeTruthy();
    expect(screen.getByText(en.today.empty.title)).toBeTruthy();
    expect(screen.getByText(en.today.empty.body)).toBeTruthy();
    expect(screen.getByLabelText(en.a11y.mascot.listen)).toBeTruthy();
    expect(styleOf(screen.getByTestId('today-checkin-mascot')).width).toBe(88);
    expect(styleOf(screen.getByLabelText(en.a11y.mascot.peek)).width).toBe(112);
    expect(screen.queryByTestId('today-add-expense-button')).toBeNull();
    expect(screen.queryByTestId('today-add-income-button')).toBeNull();
    expect(screen.getByTestId('today-add-expense-checkin')).toBeTruthy();
    expect(screen.getByTestId('today-add-income-checkin')).toBeTruthy();
    expect(screen.getByTestId('today-checkin-done')).toBeTruthy();
  });

  it('shows overall budget progress and remaining amount', async () => {
    await renderWithProviders(<TodayScreen />, {
      overrides: {
        entries: { getTodayView: () => Promise.resolve(ok(emptyToday())) },
        budgets: {
          getThisMonthView: () =>
            Promise.resolve(
              ok(
                month({
                  overallSpent: minor(25000),
                  hasAnyBudget: true,
                  overall: {
                    category: null,
                    spent: minor(25000),
                    budget: minor(100000),
                    remainingMinor: minor(75000),
                    overMinor: null,
                  },
                }),
              ),
            ),
        },
      },
    });
    await waitFor(() => {
      expect(screen.getByText('Rs\u00a0250 of Rs\u00a01,000 spent')).toBeTruthy();
    });
    expect(screen.getByText(en.today.month.overallLabel)).toBeTruthy();
    expect(screen.getByText('Rs\u00a0750 left')).toBeTruthy();
    const progress = screen.getByTestId('today-month-progress');
    expect(progress.props.accessibilityRole).toBe('progressbar');
    expect(progress).toHaveAccessibilityValue({
      min: 0,
      max: 100,
      now: 25,
      text: 'Rs\u00a0250 of Rs\u00a01,000',
    });
    expect(screen.queryByTestId('today-set-budget-link')).toBeNull();
  });

  it('shows over-budget copy and danger progress state', async () => {
    await renderWithProviders(<TodayScreen />, {
      overrides: {
        entries: { getTodayView: () => Promise.resolve(ok(emptyToday())) },
        budgets: {
          getThisMonthView: () =>
            Promise.resolve(
              ok(
                month({
                  overallSpent: minor(15000),
                  hasAnyBudget: true,
                  overall: {
                    category: null,
                    spent: minor(15000),
                    budget: minor(10000),
                    remainingMinor: null,
                    overMinor: minor(5000),
                  },
                }),
              ),
            ),
        },
      },
    });
    await waitFor(() => {
      expect(screen.getByText('Rs\u00a0150 of Rs\u00a0100 spent')).toBeTruthy();
    });
    expect(screen.getByText('Rs\u00a050 over budget')).toBeTruthy();
    expect(screen.getByTestId('today-month-progress')).toHaveAccessibilityValue({
      min: 0,
      max: 100,
      now: 100,
      text: 'Rs\u00a050 over budget',
    });
  });

  it('shows skeleton loading blocks while Today data loads', async () => {
    const pending = new Promise<never>(() => undefined);
    await renderWithProviders(<TodayScreen />, {
      overrides: {
        entries: { getTodayView: () => pending },
        budgets: { getThisMonthView: () => pending },
      },
    });
    expect(screen.getByTestId('today-loading')).toBeTruthy();
    expect(screen.getByText(en.today.title)).toBeTruthy();
  });

  it('shows ErrorState with retry and Details when loading fails, keeping the header', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      incidentId: '44444444-4444-4444-8444-444444444444',
    });
    const getTodayView = jest
      .fn()
      .mockResolvedValueOnce(err(failure))
      .mockResolvedValueOnce(ok(emptyToday()));
    await renderWithProviders(<TodayScreen />, {
      overrides: {
        entries: { getTodayView },
        budgets: { getThisMonthView: () => Promise.resolve(ok(month())) },
      },
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    expect(screen.getByText(en.errorState.title)).toBeTruthy();
    expect(screen.getByText(en.today.title)).toBeTruthy();
    expect(screen.getByText(/Code DB_QUERY_FAILED/)).toBeTruthy();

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
      expect(getTodayView).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.getByText(en.today.empty.title)).toBeTruthy();
    });
  });

  it('renders a basic populated summary and record list when entries exist today', async () => {
    const food = makeCategory();
    const salary = makeCategory({
      id: 'preset_income_salary',
      kind: 'income',
      name: 'Salary',
      iconKey: 'briefcase',
      colorKey: 'blue',
    });
    const expense = makeEntry({ amountMinor: minor(25000), note: 'Lunch' });
    const income = makeEntry({
      id: '55555555-5555-4555-8555-555555555555',
      kind: 'income',
      amountMinor: minor(200000),
      categoryId: 'preset_income_salary',
      note: null,
    });
    await renderWithProviders(<TodayScreen />, {
      overrides: {
        entries: {
          getTodayView: () =>
            Promise.resolve(
              ok(
                emptyToday(
                  [
                    { entry: expense, category: food },
                    { entry: income, category: salary },
                  ],
                  { spent: minor(25000), received: minor(200000) },
                ),
              ),
            ),
        },
        budgets: { getThisMonthView: () => Promise.resolve(ok(month())) },
      },
    });
    await waitFor(() => {
      expect(screen.getByTestId('today-summary-card')).toBeTruthy();
    });
    expect(screen.getByText(en.today.summary.spentToday)).toBeTruthy();
    expect(screen.getByText('Rs\u00a0250')).toBeTruthy();
    expect(screen.getByText(en.today.summary.receivedToday)).toBeTruthy();
    expect(screen.getAllByText('+\u00a0Rs\u00a02,000').length).toBeGreaterThan(0);
    expect(screen.getByText(en.today.entries.title)).toBeTruthy();
    expect(screen.getByText('Food & Drink')).toBeTruthy();
    expect(screen.getByText('Lunch')).toBeTruthy();
    expect(screen.getByText('Salary')).toBeTruthy();
    expect(screen.queryByText(en.today.empty.title)).toBeNull();
  });

  it('shows signed expense rows in service order, hides zero received line, and navigates to edit', async () => {
    const food = makeCategory();
    const transport = makeCategory({
      id: 'preset_expense_transport',
      name: 'Transport',
      nameKey: 'transport',
      iconKey: 'bus',
      colorKey: 'sky',
      sortOrder: 2,
    });
    const newer = makeEntry({
      id: 'entry-newer',
      amountMinor: minor(25000),
      createdAt: '2026-12-17T11:00:00.000Z',
      updatedAt: '2026-12-17T11:00:00.000Z',
    });
    const older = makeEntry({
      id: 'entry-older',
      amountMinor: minor(5000),
      categoryId: transport.id,
      createdAt: '2026-12-17T09:00:00.000Z',
      updatedAt: '2026-12-17T09:00:00.000Z',
    });
    await renderWithProviders(<TodayScreen />, {
      overrides: {
        entries: {
          getTodayView: () =>
            Promise.resolve(
              ok(
                emptyToday(
                  [
                    { entry: newer, category: food },
                    { entry: older, category: transport },
                  ],
                  { spent: minor(30000), received: ZERO_MINOR },
                ),
              ),
            ),
        },
        budgets: { getThisMonthView: () => Promise.resolve(ok(month())) },
      },
    });
    await waitFor(() => {
      expect(screen.getByTestId('today-summary-card')).toBeTruthy();
    });
    expect(screen.getByText('−\u00a0Rs\u00a0250')).toBeTruthy();
    expect(screen.getByText('−\u00a0Rs\u00a050')).toBeTruthy();
    expect(screen.queryByText(en.today.summary.receivedToday)).toBeNull();
    const rowIDs = screen.getAllByTestId(/^today-entry-/).map((node) => String(node.props.testID));
    expect(rowIDs).toEqual(['today-entry-entry-newer', 'today-entry-entry-older']);
    await fireEvent.press(screen.getByTestId('today-entry-entry-newer'));
    expect(mockPush).toHaveBeenCalledWith('/entry/entry-newer');
  });

  it('shows the recorded count in check-in mode and updates live when records change', async () => {
    const food = makeCategory();
    const first = makeEntry({ id: 'entry-1', amountMinor: minor(25000) });
    const second = makeEntry({
      id: 'entry-2',
      amountMinor: minor(5000),
      createdAt: '2026-12-17T11:00:00.000Z',
      updatedAt: '2026-12-17T11:00:00.000Z',
    });
    let entries = [{ entry: first, category: food }];
    const getTodayView = jest.fn(() =>
      Promise.resolve(ok(emptyToday(entries, { spent: minor(25000), received: ZERO_MINOR }))),
    );
    let capturedClient: ReturnType<typeof useBootstrap>['queryClient'] | null = null;
    await renderWithProviders(
      <>
        <TodayScreen checkIn />
        <QueryClientProbe
          capture={(client) => {
            capturedClient = client;
          }}
        />
      </>,
      {
        overrides: {
          entries: { getTodayView },
          budgets: { getThisMonthView: () => Promise.resolve(ok(month())) },
        },
      },
    );
    await waitFor(() => {
      expect(screen.getByText(checkinRecordedText(1))).toBeTruthy();
    });
    expect(screen.getByText('1 logged today. Anything else?')).toBeTruthy();
    expect(screen.getByTestId('today-summary-card')).toBeTruthy();
    expect(screen.getByTestId('today-checkin-card')).toBeTruthy();
    expect(screen.queryByText(en.today.checkin.empty)).toBeNull();

    entries = [
      { entry: first, category: food },
      { entry: second, category: food },
    ];
    getTodayView.mockImplementation(() =>
      Promise.resolve(ok(emptyToday(entries, { spent: minor(30000), received: ZERO_MINOR }))),
    );
    const client = capturedClient as unknown as ReturnType<typeof useBootstrap>['queryClient'];
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.entries.all });
    });
    await waitFor(() => {
      expect(screen.getByText('2 logged today. Anything else?')).toBeTruthy();
    });
    expect(screen.getByTestId('today-summary-card')).toBeTruthy();
  });

  it('opens Add expense and Add income from the check-in card', async () => {
    await renderWithProviders(<TodayScreen checkIn />, {
      overrides: {
        entries: { getTodayView: () => Promise.resolve(ok(emptyToday())) },
        budgets: { getThisMonthView: () => Promise.resolve(ok(month())) },
      },
    });
    await waitFor(() => {
      expect(screen.getByTestId('today-checkin-card')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('today-add-expense-checkin'));
    expect(mockPush).toHaveBeenCalledWith('/add');
    await fireEvent.press(screen.getByTestId('today-add-income-checkin'));
    expect(mockPush).toHaveBeenCalledWith('/add?kind=income');
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('Done for today replaces the route, shows the saved-mascot toast, and writes nothing', async () => {
    const food = makeCategory();
    const entry = makeEntry({ amountMinor: minor(25000), note: 'Lunch' });
    const createEntry = jest.fn();
    const updateEntry = jest.fn();
    const deleteEntry = jest.fn();
    const getTodayView = jest.fn(() =>
      Promise.resolve(
        ok(emptyToday([{ entry, category: food }], { spent: minor(25000), received: ZERO_MINOR })),
      ),
    );
    await renderWithProviders(<TodayScreen checkIn />, {
      overrides: {
        entries: { getTodayView, createEntry, updateEntry, deleteEntry },
        budgets: { getThisMonthView: () => Promise.resolve(ok(month())) },
      },
    });
    await waitFor(() => {
      expect(screen.getByTestId('today-checkin-done')).toBeTruthy();
    });
    const callsBefore = getTodayView.mock.calls.length;
    await fireEvent.press(screen.getByTestId('today-checkin-done'));
    expect(mockReplace).toHaveBeenCalledWith('/today');
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByText(en.today.checkin.doneToast)).toBeTruthy();
    expect(screen.getByTestId('toast')).toBeTruthy();
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(createEntry).not.toHaveBeenCalled();
    expect(updateEntry).not.toHaveBeenCalled();
    expect(deleteEntry).not.toHaveBeenCalled();
    expect(getTodayView).toHaveBeenCalledTimes(callsBefore);
    expect(screen.getByText('Lunch')).toBeTruthy();
    expect(screen.getByTestId('today-spent-total')).toBeTruthy();
  });

  it('does not render the check-in card or actions when the parameter is absent', async () => {
    await renderWithProviders(<TodayScreen />, {
      overrides: {
        entries: { getTodayView: () => Promise.resolve(ok(emptyToday())) },
        budgets: { getThisMonthView: () => Promise.resolve(ok(month())) },
      },
    });
    await waitFor(() => {
      expect(screen.getByText(en.today.empty.title)).toBeTruthy();
    });
    expect(screen.queryByTestId('today-checkin-card')).toBeNull();
    expect(screen.queryByText(en.today.checkin.title)).toBeNull();
    expect(screen.queryByTestId('today-checkin-done')).toBeNull();
    expect(screen.getByTestId('today-add-expense-button')).toBeTruthy();
    expect(screen.getByTestId('today-add-income-button')).toBeTruthy();
    expect(styleOf(screen.getByLabelText(en.a11y.mascot.peek)).width).toBe(132);
  });

  it('handles loading and error states gracefully in check-in mode', async () => {
    const pending = new Promise<never>(() => undefined);
    const loadingView = await renderWithProviders(<TodayScreen checkIn />, {
      overrides: {
        entries: { getTodayView: () => pending },
        budgets: { getThisMonthView: () => pending },
      },
    });
    expect(screen.getByTestId('today-loading')).toBeTruthy();
    expect(screen.queryByTestId('today-checkin-card')).toBeNull();
    expect(screen.getByText(en.today.title)).toBeTruthy();
    await loadingView.unmount();

    const failure = makeAppFailure({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
    });
    await renderWithProviders(<TodayScreen checkIn />, {
      overrides: {
        entries: { getTodayView: () => Promise.resolve(err(failure)) },
        budgets: { getThisMonthView: () => Promise.resolve(ok(month())) },
      },
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    expect(screen.getByText(en.today.title)).toBeTruthy();
    expect(screen.queryByTestId('today-checkin-card')).toBeNull();
  });
});
