import { StrictMode, useState } from 'react';
import { BackHandler, Pressable, Text } from 'react-native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import CaptureEntryRoute from '../../../app/capture/[id]';
import { en, formatCopy } from '@/copy/en';
import { getIncidentPresenter, getIncidentTechnicalSummary } from '@/copy/presenters';
import { colorsByTheme } from '@/design/tokens';
import type { CaptureCandidateView } from '@/domain/capture';
import type { Category, CategoryKind } from '@/domain/categories';
import type { Entry } from '@/domain/entries';
import { IncidentCode } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { CaptureEntryScreen } from '@/features/capture';
import type { ReadCaptureOptions } from '@/services/capture-service';
import type { ReadCategoryOptions } from '@/services/category-service';
import type { CreateEntryServiceInput } from '@/services/entry-service';
import type { ServiceResult } from '@/services/results';
import {
  createDeferred,
  createFakeRuntime,
  makeAppFailure,
  renderWithProviders,
  styleOf,
  type FakeRuntimeHarness,
} from '../../helpers/ui';
import { localDate, makeCategory, makeEntry } from '../../helpers/domain';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockNavigate = jest.fn();
const mockBack = jest.fn();
let mockLocalParams: { readonly id?: string } = {};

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
    useLocalSearchParams: () => mockLocalParams,
  };
});

jest.mock('@react-native-community/datetimepicker', () => {
  function MockDateTimePicker() {
    return null;
  }
  return { __esModule: true, default: MockDateTimePicker };
});

jest.mock('expo', () => {
  const actual = jest.requireActual<Record<string, unknown>>('expo');
  return {
    ...actual,
    requireNativeModule: () => ({
      getStatus: () => ({ notificationAccessGranted: true, notificationsEnabled: true }),
      openNotificationAccessSettings: () => undefined,
      openAppNotificationSettings: () => undefined,
      listInstalledApps: () => Promise.resolve([]),
      getAppIcon: () => Promise.resolve(null),
      syncConfig: () => undefined,
      takeCapture: () => null,
      consumeServiceFailures: () => ({ failures: 0, lastStep: null, lastReason: null }),
    }),
  };
});

jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 5 },
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  SchedulableTriggerInputTypes: { DAILY: 'daily' },
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  cancelScheduledNotificationAsync: jest.fn(() => Promise.resolve()),
  clearLastNotificationResponse: jest.fn(),
  getAllScheduledNotificationsAsync: jest.fn(() => Promise.resolve([])),
  getLastNotificationResponse: jest.fn(() => null),
  getPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true, status: 'granted' })),
  requestPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true, status: 'granted' })),
  scheduleNotificationAsync: jest.fn(() => Promise.resolve('notif-1')),
  setNotificationChannelAsync: jest.fn(() => Promise.resolve(null)),
  setNotificationHandler: jest.fn(),
}));

jest.mock('expo-linking', () => ({
  openSettings: jest.fn(() => Promise.resolve()),
}));

const FOOD = makeCategory();
const TRANSPORT = makeCategory({
  id: 'preset_expense_transport',
  name: 'Transport',
  nameKey: 'transport',
  iconKey: 'bus',
  colorKey: 'sky',
  sortOrder: 2,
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

function categoriesForKind(kind: CategoryKind): Category[] {
  return kind === 'income' ? [SALARY] : [FOOD, TRANSPORT];
}

const CANDIDATE: CaptureCandidateView = {
  id: 'cap-1',
  sourcePackage: 'com.example.bank',
  sourceAppLabel: 'Pharsi Test Bank',
  kind: 'expense',
  amountMinor: 125000,
  occurredOn: localDate('2026-12-17'),
  capturedAt: Date.UTC(2026, 11, 17, 10, 0, 0),
};

interface CaptureEntryEnv {
  readonly harness: FakeRuntimeHarness;
  readonly takeCapture: jest.Mock<
    Promise<ServiceResult<CaptureCandidateView | null>>,
    [string, ReadCaptureOptions?]
  >;
  readonly createEntry: jest.Mock<Promise<ServiceResult<Entry>>, [CreateEntryServiceInput]>;
  readonly listRecent: jest.Mock<
    Promise<ServiceResult<Category[]>>,
    [CategoryKind, ReadCategoryOptions?]
  >;
}

function makeEnv(): CaptureEntryEnv {
  const takeCapture = jest.fn<
    Promise<ServiceResult<CaptureCandidateView | null>>,
    [string, ReadCaptureOptions?]
  >(() => Promise.resolve(ok(CANDIDATE)));
  const createEntry = jest.fn<Promise<ServiceResult<Entry>>, [CreateEntryServiceInput]>((input) =>
    Promise.resolve(ok(makeEntry({ kind: input.kind === 'income' ? 'income' : 'expense' }))),
  );
  const listRecent = jest.fn<
    Promise<ServiceResult<Category[]>>,
    [CategoryKind, ReadCategoryOptions?]
  >((kind) => Promise.resolve(ok(categoriesForKind(kind))));
  const harness = createFakeRuntime({
    overrides: {
      capture: { takeCapture },
      entries: { createEntry },
      categories: { listRecent },
    },
  });
  return { harness, takeCapture, createEntry, listRecent };
}

type BackPressHandler = Parameters<typeof BackHandler.addEventListener>[1];
let backHandler: BackPressHandler | null = null;
let backRemove = jest.fn();

function pressHardwareBack(): boolean | null | undefined {
  if (backHandler === null) throw new Error('hardware back handler was not registered');
  return backHandler({ type: 'hardwareBackPress', timeStamp: 0 });
}

function RerenderHost() {
  const [count, setCount] = useState(0);
  return (
    <>
      <Pressable
        testID="rerender-host"
        onPress={() => {
          setCount((value) => value + 1);
        }}
      >
        <Text testID="rerender-count">{String(count)}</Text>
      </Pressable>
      <CaptureEntryScreen captureId="cap-1" />
    </>
  );
}

describe('CaptureEntryScreen', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
    mockLocalParams = {};
    backHandler = null;
    backRemove = jest.fn();
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_eventName, handler) => {
      backHandler = handler;
      return { remove: backRemove };
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows the loading skeleton, calls takeCapture once with capture options, and closes to Today', async () => {
    const env = makeEnv();
    const deferred = createDeferred<ServiceResult<CaptureCandidateView | null>>();
    env.takeCapture.mockImplementationOnce(() => deferred.promise);

    await renderWithProviders(<CaptureEntryScreen captureId="cap-1" />, {
      harness: env.harness,
    });

    expect(screen.getByTestId('capture-entry-loading')).toBeTruthy();
    expect(screen.getByText(en.capture.reviewTitle)).toBeTruthy();
    expect(screen.getByTestId('capture-close-button')).toBeTruthy();
    expect(styleOf(screen.getByTestId('capture-entry-screen')).paddingTop).toBe(24);
    expect(styleOf(screen.getByTestId('capture-entry-screen')).paddingBottom).toBe(16);
    expect(env.takeCapture).toHaveBeenCalledTimes(1);
    expect(env.takeCapture).toHaveBeenCalledWith('cap-1', {
      source: 'capture',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId('capture-close-button'));
    expect(mockReplace).toHaveBeenCalledWith('/today');
    expect(mockBack).not.toHaveBeenCalled();
    expect(env.createEntry).not.toHaveBeenCalled();
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('calls takeCapture once across StrictMode double effects and re-renders', async () => {
    const env = makeEnv();
    await renderWithProviders(
      <StrictMode>
        <RerenderHost />
      </StrictMode>,
      { harness: env.harness },
    );

    await waitFor(() => {
      expect(screen.getByTestId('add-screen')).toBeTruthy();
    });
    expect(env.takeCapture).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('rerender-host'));
    expect(screen.getByTestId('rerender-count').props.children).toBe('1');
    expect(screen.getByTestId('add-screen')).toBeTruthy();
    expect(env.takeCapture).toHaveBeenCalledTimes(1);
  });

  it('prefills the capture EntryForm and saves with source capture, toast, and replace to Today', async () => {
    const env = makeEnv();
    await renderWithProviders(<CaptureEntryScreen captureId="cap-1" />, {
      harness: env.harness,
    });

    await waitFor(() => {
      expect(screen.getByTestId('add-screen')).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.getByTestId(`category-chip-${FOOD.id}`)).toBeTruthy();
    });

    expect(screen.getByText(en.add.title.newExpense)).toBeTruthy();
    expect(screen.getByText(en.add.saveExpense)).toBeTruthy();
    expect(screen.getByTestId('add-amount-display')).toHaveTextContent('Rs\u00a01,250');
    const caption = screen.getByTestId('entry-capture-source');
    expect(caption).toHaveTextContent(
      formatCopy(en.capture.sourceCaption, { app: 'Pharsi Test Bank' }),
    );
    expect(styleOf(caption).color).toBe(colorsByTheme.light.textSecondary);
    expect(screen.getByTestId('entry-note-input').props.value).toBe('');
    expect(screen.queryByTestId('add-delete-button')).toBeNull();
    expect(screen.getByText(en.add.chooseCategory)).toBeTruthy();
    expect(screen.getByTestId(`category-chip-${FOOD.id}`).props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.getByTestId('entry-date-today').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('entry-save-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(env.listRecent).toHaveBeenCalledWith('expense', {
      source: 'capture',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId(`category-chip-${FOOD.id}`));
    expect(screen.queryByText(en.add.chooseCategory)).toBeNull();
    expect(screen.getByTestId('entry-save-button').props.accessibilityState).toMatchObject({
      disabled: false,
    });

    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(env.createEntry).toHaveBeenCalledTimes(1);
    });
    expect(env.createEntry).toHaveBeenCalledWith({
      kind: 'expense',
      amountMinor: 125000,
      categoryId: FOOD.id,
      note: null,
      occurredOn: '2026-12-17',
      source: 'capture',
    });
    await waitFor(() => {
      expect(screen.getByText(en.entry.expenseSavedToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(mockReplace).toHaveBeenCalledWith('/today');
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('prefills income captures with Add income labels and the income saved toast', async () => {
    const env = makeEnv();
    env.takeCapture.mockResolvedValueOnce(
      ok({
        ...CANDIDATE,
        id: 'cap-income',
        kind: 'income',
        amountMinor: 250000,
        sourceAppLabel: 'Wage Wallet',
      }),
    );
    await renderWithProviders(<CaptureEntryScreen captureId="cap-income" />, {
      harness: env.harness,
    });

    await waitFor(() => {
      expect(screen.getByTestId('add-screen')).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.getByTestId(`category-chip-${SALARY.id}`)).toBeTruthy();
    });
    expect(screen.getByText(en.add.title.newIncome)).toBeTruthy();
    expect(screen.getByText(en.add.saveIncome)).toBeTruthy();
    expect(screen.getByTestId('add-amount-display')).toHaveTextContent('Rs\u00a02,500');
    expect(screen.getByTestId('entry-capture-source')).toHaveTextContent(
      'From Wage Wallet notification',
    );
    expect(screen.getByTestId('entry-kind-income').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(env.listRecent).toHaveBeenCalledWith('income', {
      source: 'capture',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId(`category-chip-${SALARY.id}`));
    await fireEvent.press(screen.getByTestId('entry-save-button'));
    await waitFor(() => {
      expect(env.createEntry).toHaveBeenCalledWith({
        kind: 'income',
        amountMinor: 250000,
        categoryId: SALARY.id,
        note: null,
        occurredOn: '2026-12-17',
        source: 'capture',
      });
    });
    await waitFor(() => {
      expect(screen.getByText(en.entry.incomeSavedToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(mockReplace).toHaveBeenCalledWith('/today');
  });

  it('reflects candidate occurredOn with Today, Yesterday, or custom date chips', async () => {
    const cases = [
      { occurredOn: '2026-12-17', selectedTestId: 'entry-date-today', customLabel: null },
      { occurredOn: '2026-12-16', selectedTestId: 'entry-date-yesterday', customLabel: null },
      { occurredOn: '2026-12-10', selectedTestId: 'entry-date-pick', customLabel: '10 Dec 2026' },
    ] as const;

    for (const testCase of cases) {
      const env = makeEnv();
      env.takeCapture.mockResolvedValueOnce(
        ok({ ...CANDIDATE, occurredOn: localDate(testCase.occurredOn) }),
      );
      const view = await renderWithProviders(<CaptureEntryScreen captureId="cap-1" />, {
        harness: env.harness,
      });
      await waitFor(() => {
        expect(screen.getByTestId('add-screen')).toBeTruthy();
      });
      for (const chipTestId of ['entry-date-today', 'entry-date-yesterday', 'entry-date-pick']) {
        expect(screen.getByTestId(chipTestId).props.accessibilityState).toMatchObject({
          selected: chipTestId === testCase.selectedTestId,
        });
      }
      if (testCase.customLabel !== null) {
        expect(screen.getByText(testCase.customLabel)).toBeTruthy();
      }
      await view.unmount();
    }
  });

  it('keeps input and shows ErrorNotice with Details when createEntry fails', async () => {
    const env = makeEnv();
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.create',
      summary: 'A database write or transaction failed.',
      incidentId: '55555555-5555-4555-8555-555555555555',
    });
    env.createEntry.mockResolvedValueOnce(err(failure));
    await renderWithProviders(<CaptureEntryScreen captureId="cap-1" />, {
      harness: env.harness,
    });

    await waitFor(() => {
      expect(screen.getByTestId(`category-chip-${FOOD.id}`)).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId(`category-chip-${FOOD.id}`));
    await fireEvent.changeText(screen.getByTestId('entry-note-input'), 'Coffee');
    await fireEvent.press(screen.getByTestId('entry-save-button'));

    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText("Couldn't save that change")).toBeTruthy();
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('add-amount-display')).toHaveTextContent('Rs\u00a01,250');
    expect(screen.getByTestId('entry-note-input').props.value).toBe('Coffee');
    expect(screen.getByTestId(`category-chip-${FOOD.id}`).props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('entry-capture-source')).toHaveTextContent(
      'From Pharsi Test Bank notification',
    );
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(failure.incidentId)).toBeTruthy();
  });

  it('closes the capture form without creating an entry, toast, or incident', async () => {
    const env = makeEnv();
    await renderWithProviders(<CaptureEntryScreen captureId="cap-1" />, {
      harness: env.harness,
    });
    await waitFor(() => {
      expect(screen.getByTestId(`category-chip-${FOOD.id}`)).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('add-close-button'));
    expect(mockReplace).toHaveBeenCalledWith('/today');
    expect(mockBack).not.toHaveBeenCalled();
    expect(env.createEntry).not.toHaveBeenCalled();
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
    const logs = await env.harness.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
  });

  it('discards on hardware back, returns true, and removes the listener on unmount', async () => {
    const env = makeEnv();
    const view = await renderWithProviders(<CaptureEntryScreen captureId="cap-1" />, {
      harness: env.harness,
    });
    await waitFor(() => {
      expect(screen.getByTestId(`category-chip-${FOOD.id}`)).toBeTruthy();
    });
    expect(backHandler).not.toBeNull();

    const result = pressHardwareBack();
    expect(result).toBe(true);
    expect(mockReplace).toHaveBeenCalledWith('/today');
    expect(mockBack).not.toHaveBeenCalled();
    expect(env.createEntry).not.toHaveBeenCalled();
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
    const logs = await env.harness.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);

    const removesBeforeUnmount = backRemove.mock.calls.length;
    await view.unmount();
    expect(backRemove.mock.calls.length).toBeGreaterThan(removesBeforeUnmount);
  });

  it('hardware back discards while loading without any side effect', async () => {
    const env = makeEnv();
    env.takeCapture.mockImplementationOnce(() => new Promise(() => undefined));
    await renderWithProviders(<CaptureEntryScreen captureId="cap-1" />, {
      harness: env.harness,
    });
    expect(screen.getByTestId('capture-entry-loading')).toBeTruthy();

    const result = pressHardwareBack();
    expect(result).toBe(true);
    expect(mockReplace).toHaveBeenCalledWith('/today');
    expect(env.createEntry).not.toHaveBeenCalled();
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('shows the missing state when takeCapture returns null, with Today, close, and hardware back routing to Today', async () => {
    const env = makeEnv();
    env.takeCapture.mockResolvedValueOnce(ok(null));
    await renderWithProviders(<CaptureEntryScreen captureId="cap-1" />, {
      harness: env.harness,
    });

    await waitFor(() => {
      expect(screen.getByTestId('capture-missing')).toBeTruthy();
    });
    expect(screen.getByText(en.capture.reviewTitle)).toBeTruthy();
    expect(screen.getByText(en.capture.missingTitle)).toBeTruthy();
    expect(screen.getByText(en.capture.missingBody)).toBeTruthy();
    expect(screen.getByLabelText(en.a11y.mascot.peek)).toBeTruthy();
    expect(screen.getByTestId('capture-close-button')).toBeTruthy();
    expect(styleOf(screen.getByTestId('capture-missing')).paddingTop).toBe(24);
    expect(styleOf(screen.getByTestId('capture-missing')).paddingBottom).toBe(16);
    expect(screen.queryByTestId('error-state')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(screen.queryByTestId('toast')).toBeNull();

    await fireEvent.press(screen.getByTestId('capture-missing-today-button'));
    expect(mockReplace).toHaveBeenCalledWith('/today');
    mockReplace.mockClear();

    await fireEvent.press(screen.getByTestId('capture-close-button'));
    expect(mockReplace).toHaveBeenCalledWith('/today');
    mockReplace.mockClear();

    const result = pressHardwareBack();
    expect(result).toBe(true);
    expect(mockReplace).toHaveBeenCalledWith('/today');
    expect(env.createEntry).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
    const logs = await env.harness.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
  });

  it('goes straight to the missing state without calling takeCapture for null or empty ids', async () => {
    const env = makeEnv();
    const first = await renderWithProviders(<CaptureEntryScreen captureId={null} />, {
      harness: env.harness,
    });
    expect(screen.getByTestId('capture-missing')).toBeTruthy();
    expect(screen.getByText(en.capture.missingTitle)).toBeTruthy();
    expect(screen.getByTestId('capture-missing-today-button')).toBeTruthy();
    expect(env.takeCapture).not.toHaveBeenCalled();
    await first.unmount();

    await renderWithProviders(<CaptureEntryScreen captureId="" />, {
      harness: env.harness,
    });
    expect(screen.getByTestId('capture-missing')).toBeTruthy();
    expect(env.takeCapture).not.toHaveBeenCalled();
  });

  it('shows the CAPTURE_READ_FAILED ErrorState with Details, close, and retry resolving a candidate', async () => {
    const env = makeEnv();
    const failure = makeAppFailure({
      code: IncidentCode.CAPTURE_READ_FAILED,
      operation: 'capture.takeCapture',
      summary: getIncidentTechnicalSummary(IncidentCode.CAPTURE_READ_FAILED),
      incidentId: '44444444-4444-4444-8444-444444444444',
    });
    const retryDeferred = createDeferred<ServiceResult<CaptureCandidateView | null>>();
    env.takeCapture
      .mockResolvedValueOnce(err(failure))
      .mockImplementationOnce(() => retryDeferred.promise);
    await renderWithProviders(<CaptureEntryScreen captureId="cap-1" />, {
      harness: env.harness,
    });

    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    const presenter = getIncidentPresenter(IncidentCode.CAPTURE_READ_FAILED);
    expect(screen.getByText(en.capture.reviewTitle)).toBeTruthy();
    expect(screen.getByTestId('capture-close-button')).toBeTruthy();
    expect(screen.getByText(en.errorState.title)).toBeTruthy();
    expect(screen.getByText(presenter.body)).toBeTruthy();
    expect(screen.getByText(/Code CAPTURE_READ_FAILED/)).toBeTruthy();
    expect(env.takeCapture).toHaveBeenCalledTimes(1);
    expect(env.takeCapture).toHaveBeenCalledWith('cap-1', {
      source: 'capture',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(failure.incidentId)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });

    await fireEvent.press(screen.getByTestId('capture-close-button'));
    expect(mockReplace).toHaveBeenCalledWith('/today');
    expect(mockBack).not.toHaveBeenCalled();
    mockReplace.mockClear();

    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(env.takeCapture).toHaveBeenCalledTimes(2);
    });
    expect(env.takeCapture).toHaveBeenLastCalledWith('cap-1', {
      source: 'capture',
      trigger: 'user_retry',
    });
    expect(screen.getByTestId('error-notice-retry').props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });

    await act(() => {
      retryDeferred.resolve(ok(CANDIDATE));
    });
    await waitFor(() => {
      expect(screen.getByTestId('add-screen')).toBeTruthy();
    });
    expect(screen.getByTestId('entry-capture-source')).toHaveTextContent(
      'From Pharsi Test Bank notification',
    );
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('shows the missing state when retry returns null', async () => {
    const env = makeEnv();
    const failure = makeAppFailure({
      code: IncidentCode.CAPTURE_READ_FAILED,
      operation: 'capture.takeCapture',
      summary: getIncidentTechnicalSummary(IncidentCode.CAPTURE_READ_FAILED),
      incidentId: '45454545-4545-4545-8545-454545454545',
    });
    env.takeCapture.mockResolvedValueOnce(err(failure)).mockResolvedValueOnce(ok(null));
    await renderWithProviders(<CaptureEntryScreen captureId="cap-1" />, {
      harness: env.harness,
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(screen.getByTestId('capture-missing')).toBeTruthy();
    });
    expect(env.takeCapture).toHaveBeenCalledTimes(2);
    expect(env.takeCapture).toHaveBeenLastCalledWith('cap-1', {
      source: 'capture',
      trigger: 'user_retry',
    });
    expect(screen.queryByTestId('error-state')).toBeNull();
  });

  it('shows a fallback failed state when takeCapture rejects', async () => {
    const env = makeEnv();
    env.takeCapture.mockRejectedValueOnce(new Error('native failure'));
    await renderWithProviders(<CaptureEntryScreen captureId="cap-1" />, {
      harness: env.harness,
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    expect(screen.getByText(en.incident.unknownBody)).toBeTruthy();
    expect(screen.queryByText(/Code CAPTURE_READ_FAILED/)).toBeNull();
    expect(screen.getByTestId('capture-close-button')).toBeTruthy();
  });
});

describe('CaptureEntryRoute', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
    mockLocalParams = {};
    backHandler = null;
    backRemove = jest.fn();
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_eventName, handler) => {
      backHandler = handler;
      return { remove: backRemove };
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('passes a non-empty route id to CaptureEntryScreen', async () => {
    mockLocalParams = { id: 'cap-route-1' };
    const env = makeEnv();
    const view = await renderWithProviders(<CaptureEntryRoute />, { harness: env.harness });
    await waitFor(() => {
      expect(env.takeCapture).toHaveBeenCalledWith('cap-route-1', {
        source: 'capture',
        trigger: 'screen_load',
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('add-screen')).toBeTruthy();
    });
    await view.unmount();
  });

  it('renders the missing state without calling takeCapture when the id param is absent', async () => {
    mockLocalParams = {};
    const env = makeEnv();
    await renderWithProviders(<CaptureEntryRoute />, { harness: env.harness });
    expect(screen.getByTestId('capture-missing')).toBeTruthy();
    expect(screen.getByText(en.capture.missingTitle)).toBeTruthy();
    expect(env.takeCapture).not.toHaveBeenCalled();
  });
});
