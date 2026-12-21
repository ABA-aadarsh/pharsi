import * as mockReact from 'react';
import { useEffect } from 'react';
import * as mockReactNative from 'react-native';
import * as SystemUI from 'expo-system-ui';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppState, Text, type AppStateStatus } from 'react-native';
import { en } from '@/copy/en';
import { getIncidentPresenter } from '@/copy/presenters';
import { colorsByTheme } from '@/design/tokens';
import { useTheme } from '@/design/theme';
import { IncidentCode } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { AppProviders } from '@/providers/AppProviders';
import {
  useBootstrap,
  type AppSettings,
  type BootstrapContextValue,
} from '@/providers/bootstrap-context';
import { queryKeys } from '@/providers/query';
import type {
  ReminderReadOptions,
  ReminderReconcileInput,
  ReminderReconcileOutcome,
  ReminderSettingsOpenOptions,
  ReminderState,
} from '@/services/reminder-service';
import type { ServiceResult } from '@/services/results';
import { SettingsScreen } from '@/features/settings';
import {
  TEST_METRICS,
  createDeferred,
  createFakeRuntime,
  createFakeSettings,
  makeAppFailure,
  renderWithProviders,
  styleOf,
  type FakeRuntimeHarness,
  type FakeServiceOverrides,
} from '../../helpers/ui';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockNavigate = jest.fn();
const mockBack = jest.fn();
let mockPathname = '/settings';
const mockPathnameListeners = new Set<() => void>();

function setMockPathname(next: string): void {
  mockPathname = next;
  for (const listener of [...mockPathnameListeners]) listener();
}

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
    usePathname: () =>
      mockReact.useSyncExternalStore(
        (listener: () => void) => {
          mockPathnameListeners.add(listener);
          return () => {
            mockPathnameListeners.delete(listener);
          };
        },
        () => mockPathname,
        () => mockPathname,
      ),
  };
});

jest.mock('@react-native-community/datetimepicker', () => {
  function MockDateTimePicker(props: {
    readonly onValueChange?: (event: unknown, date: Date) => void;
    readonly onDismiss?: () => void;
  }) {
    return mockReact.createElement(
      mockReact.Fragment,
      null,
      mockReact.createElement(
        mockReactNative.Pressable,
        {
          testID: 'mock-picker-dismiss',
          onPress: () => {
            props.onDismiss?.();
          },
        },
        mockReact.createElement(mockReactNative.Text, null, 'dismiss'),
      ),
      mockReact.createElement(
        mockReactNative.Pressable,
        {
          testID: 'mock-picker-set',
          onPress: () => {
            props.onValueChange?.(
              { nativeEvent: { timestamp: 0, utcOffset: 0 } },
              new Date(2000, 0, 1, 22, 30, 0, 0),
            );
          },
        },
        mockReact.createElement(mockReactNative.Text, null, 'set'),
      ),
    );
  }
  return { __esModule: true, default: MockDateTimePicker };
});

jest.mock('expo-system-ui', () => ({
  setBackgroundColorAsync: jest.fn(() => Promise.resolve(undefined)),
}));

const SCHEDULED_STATE: ReminderState = {
  kind: 'scheduled',
  hour: 21,
  minute: 0,
  notificationId: 'notif-1',
};

const PAUSED_PERMISSION_STATE: ReminderState = {
  kind: 'pausedPermission',
  permissionStatus: 'denied',
};

const PAUSED_SCHEDULE_STATE: ReminderState = {
  kind: 'pausedSchedule',
  reason: 'missing',
  scheduledCount: 0,
};

function scheduledOutcome(): ReminderReconcileOutcome {
  return {
    kind: 'scheduled',
    hour: 21,
    minute: 0,
    notificationId: 'notif-1',
  };
}

interface ReminderTestEnv {
  readonly harness: FakeRuntimeHarness;
  readonly getReminderState: jest.Mock<
    Promise<ServiceResult<ReminderState>>,
    [ReminderReadOptions?]
  >;
  readonly reconcileReminder: jest.Mock<
    Promise<ServiceResult<ReminderReconcileOutcome>>,
    [ReminderReconcileInput]
  >;
  readonly openNotificationSettings: jest.Mock<
    Promise<ServiceResult<void>>,
    [ReminderSettingsOpenOptions?]
  >;
}

function makeReminderEnv(
  initialSettings: Partial<AppSettings>,
  initialState: ReminderState,
  overrides: FakeServiceOverrides = {},
): ReminderTestEnv {
  const getReminderState = jest.fn<Promise<ServiceResult<ReminderState>>, [ReminderReadOptions?]>(
    () => Promise.resolve(ok(initialState)),
  );
  const reconcileReminder = jest.fn<
    Promise<ServiceResult<ReminderReconcileOutcome>>,
    [ReminderReconcileInput]
  >(() => Promise.resolve(ok(scheduledOutcome())));
  const openNotificationSettings = jest.fn<
    Promise<ServiceResult<void>>,
    [ReminderSettingsOpenOptions?]
  >(() => Promise.resolve(ok(undefined)));
  const harness = createFakeRuntime({
    settings: initialSettings,
    overrides: {
      ...overrides,
      reminders: {
        getReminderState,
        reconcileReminder,
        openNotificationSettings,
        ...overrides.reminders,
      },
    },
  });
  return { harness, getReminderState, reconcileReminder, openNotificationSettings };
}

function ContextProbe({ capture }: { readonly capture: (value: BootstrapContextValue) => void }) {
  const context = useBootstrap();
  useEffect(() => {
    capture(context);
  }, [capture, context]);
  return null;
}

function ThemeProbe() {
  const theme = useTheme();
  return <Text testID="theme-name">{theme.name}</Text>;
}

describe('SettingsScreen', () => {
  const setBackgroundMock = jest.mocked(SystemUI.setBackgroundColorAsync);

  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
    mockPathname = '/settings';
    setBackgroundMock.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders Reminders, Appearance, Categories, Message capture, Data backup and Diagnostics rows, and About', async () => {
    await renderWithProviders(<SettingsScreen />, {
      appVersion: '2.1.0',
      buildNumber: 9,
    });
    await waitFor(() => {
      expect(screen.getByTestId('settings-reminder-status')).toBeTruthy();
    });
    expect(screen.getByText(en.settings.title)).toBeTruthy();
    expect(screen.getByText(en.settings.section.reminders)).toBeTruthy();
    expect(screen.getByText(en.settings.section.appearance)).toBeTruthy();
    expect(screen.getByText(en.settings.section.categories)).toBeTruthy();
    expect(screen.getAllByText(en.settings.section.capture)).toHaveLength(2);
    expect(screen.getByText(en.settings.section.data)).toBeTruthy();
    expect(screen.getByText(en.settings.section.about)).toBeTruthy();
    expect(screen.getByTestId('settings-about-version').props.children).toBe('Version 2.1.0 (9)');
    expect(screen.getByText(en.common.appName)).toBeTruthy();
    expect(screen.getByText(en.settings.about.tagline)).toBeTruthy();
    expect(screen.getByTestId('settings-categories-row')).toBeTruthy();
    expect(screen.getByTestId('settings-capture-row')).toBeTruthy();
    expect(screen.getByText(en.settings.capture.subtitle)).toBeTruthy();
    expect(screen.getByTestId('settings-backup-row')).toBeTruthy();
    expect(screen.getByTestId('settings-diagnostics-row')).toBeTruthy();
    expect(screen.getByText(en.settings.diagnostics.rowTitle)).toBeTruthy();
    expect(screen.getByText(en.settings.diagnostics.subtitle)).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText(en.settings.backup.never)).toBeTruthy();
    });

    const sectionHeaders = screen.getAllByRole('header').map((node) => String(node.props.children));
    const captureIndex = sectionHeaders.indexOf(en.settings.section.capture);
    const dataIndex = sectionHeaders.indexOf(en.settings.section.data);
    expect(captureIndex).toBeGreaterThan(-1);
    expect(dataIndex).toBeGreaterThan(captureIndex);

    const captureRow = screen.getByTestId('settings-capture-row');
    expect(captureRow.props.accessibilityLabel).toBe(en.settings.section.capture);
    expect(captureRow.props.accessibilityHint).toBe(en.settings.capture.subtitle);

    await fireEvent.press(screen.getByTestId('settings-categories-row'));
    expect(mockPush).toHaveBeenCalledWith('/settings/categories');
    mockPush.mockClear();
    await fireEvent.press(captureRow);
    expect(mockPush).toHaveBeenCalledWith('/settings/capture');
    mockPush.mockClear();
    await fireEvent.press(screen.getByTestId('settings-backup-row'));
    expect(mockPush).toHaveBeenCalledWith('/settings/backup');
    mockPush.mockClear();
    await fireEvent.press(screen.getByTestId('settings-diagnostics-row'));
    expect(mockPush).toHaveBeenCalledWith('/settings/diagnostics');
  });

  it.each([
    {
      label: 'never',
      lastBackupAt: null,
      lastBackupFileName: null,
      expected: 'Never backed up. Back up your data.',
      stale: true,
    },
    {
      label: 'today',
      lastBackupAt: '2026-12-17T06:00:00.000Z',
      lastBackupFileName: 'pharsi-backup-20261217-114500.json',
      expected: 'Last backup: today.',
      stale: false,
    },
    {
      label: 'yesterday',
      lastBackupAt: '2026-12-16T06:00:00.000Z',
      lastBackupFileName: 'pharsi-backup-20261216-114500.json',
      expected: 'Last backup: yesterday.',
      stale: false,
    },
    {
      label: 'six days ago',
      lastBackupAt: '2026-12-11T06:00:00.000Z',
      lastBackupFileName: 'pharsi-backup-20261211-114500.json',
      expected: 'Last backup: 6 days ago.',
      stale: false,
    },
    {
      label: 'seven days ago stale',
      lastBackupAt: '2026-12-10T06:00:00.000Z',
      lastBackupFileName: 'pharsi-backup-20261210-114500.json',
      expected: 'Last backup: 7 days ago. Back up your data.',
      stale: true,
    },
  ])(
    'shows the Settings backup subtitle and warning color for $label',
    async ({ lastBackupAt, lastBackupFileName, expected, stale }) => {
      const harness = createFakeRuntime({
        settings: createFakeSettings({ lastBackupAt, lastBackupFileName }),
      });
      const view = await renderWithProviders(<SettingsScreen />, { harness });
      await waitFor(() => {
        expect(screen.getByTestId('settings-backup-subtitle').props.children).toBe(expected);
      });
      const style = styleOf(screen.getByTestId('settings-backup-subtitle'));
      expect(style.color).toBe(
        stale ? colorsByTheme.light.warningText : colorsByTheme.light.textSecondary,
      );
      expect(screen.getByTestId('settings-backup-row').props.accessibilityHint).toBe(expected);
      await view.unmount();
    },
  );

  it('shows the Off state and hides the time row when the preference is off', async () => {
    const env = makeReminderEnv({ reminderEnabled: false }, { kind: 'off' });
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    });
    expect(screen.getByLabelText(en.settings.reminder.toggle).props.value).toBe(false);
    expect(screen.queryByTestId('settings-reminder-time')).toBeNull();
    expect(screen.queryByTestId('settings-reminder-open-settings')).toBeNull();
    expect(screen.queryByTestId('settings-reminder-retry')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('shows the scheduled status with 12-hour time and the Reminder time row', async () => {
    const env = makeReminderEnv({ reminderEnabled: true }, SCHEDULED_STATE);
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText('Every day at 9:00 PM.')).toBeTruthy();
    });
    expect(screen.getByLabelText(en.settings.reminder.toggle).props.value).toBe(true);
    expect(screen.getByTestId('settings-reminder-time')).toBeTruthy();
    expect(screen.getByText('9:00 PM')).toBeTruthy();
    expect(screen.getByText(en.settings.reminder.timeLabel)).toBeTruthy();
    expect(screen.queryByTestId('settings-reminder-open-settings')).toBeNull();
    expect(screen.queryByTestId('settings-reminder-retry')).toBeNull();
  });

  it('shows the blocked state with the permission warning and Open Android settings', async () => {
    const env = makeReminderEnv({ reminderEnabled: true }, PAUSED_PERMISSION_STATE);
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.pausedPermission)).toBeTruthy();
    });
    expect(screen.getByText(en.settings.reminder.permissionWarning)).toBeTruthy();
    expect(screen.getByTestId('settings-reminder-open-settings')).toBeTruthy();
    expect(screen.getByTestId('settings-reminder-time')).toBeTruthy();
    expect(screen.queryByTestId('settings-reminder-retry')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('shows the paused-schedule state with the schedule warning and Try again', async () => {
    const env = makeReminderEnv({ reminderEnabled: true }, PAUSED_SCHEDULE_STATE);
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('settings-reminder-retry')).toBeTruthy();
    });
    expect(screen.getByText(en.settings.reminder.pausedSchedule)).toBeTruthy();
    expect(screen.getByText(en.settings.reminder.scheduleWarning)).toBeTruthy();
    expect(screen.getByTestId('settings-reminder-time')).toBeTruthy();
    expect(screen.queryByTestId('settings-reminder-open-settings')).toBeNull();
  });

  it('shows the paused-schedule status and ErrorNotice when reading reminder state fails', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.REMINDER_STATE_CHECK_FAILED,
      operation: 'reminder.state',
      incidentId: '22222222-2222-4222-8222-222222222222',
    });
    const harness = createFakeRuntime({
      settings: { reminderEnabled: true },
      overrides: {
        reminders: {
          getReminderState: () => Promise.resolve(err(failure)),
          reconcileReminder: () => Promise.resolve(ok(scheduledOutcome())),
        },
      },
    });
    await renderWithProviders(<SettingsScreen />, { harness });
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(en.settings.reminder.pausedSchedule)).toBeTruthy();
    expect(screen.getByText(getIncidentPresenter(failure.code).title)).toBeTruthy();
    expect(screen.getByText(/Code REMINDER_STATE_CHECK_FAILED/)).toBeTruthy();
    expect(screen.queryByTestId('settings-reminder-retry')).toBeNull();

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(failure.incidentId)).toBeTruthy();
  });

  it('toggles on by saving preference true, prompting, reconciling, and refreshing state', async () => {
    const env = makeReminderEnv({ reminderEnabled: false }, { kind: 'off' });
    const updateReminder = jest.spyOn(env.harness.services.settings, 'updateReminder');
    env.reconcileReminder.mockImplementationOnce(() => {
      const outcome = scheduledOutcome();
      env.getReminderState.mockResolvedValue(ok(SCHEDULED_STATE));
      return Promise.resolve(ok(outcome));
    });
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    });
    const callsBefore = env.getReminderState.mock.calls.length;
    await fireEvent(screen.getByTestId('settings-reminder-switch'), 'change', {
      nativeEvent: { value: true },
    });
    await waitFor(() => {
      expect(screen.getByText('Every day at 9:00 PM.')).toBeTruthy();
    });
    expect(updateReminder).toHaveBeenCalledWith({
      reminderEnabled: true,
      reminderHour: 21,
      reminderMinute: 0,
      source: 'settings',
      trigger: 'toggle_on',
    });
    expect(env.reconcileReminder).toHaveBeenCalledWith({
      allowPermissionPrompt: true,
      source: 'settings',
      trigger: 'toggle_on',
    });
    expect(env.getReminderState.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(screen.getByTestId('settings-reminder-time')).toBeTruthy();
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('uses the reconcile outcome for status even if the refetched state lags behind', async () => {
    const env = makeReminderEnv({ reminderEnabled: false }, { kind: 'off' });
    env.reconcileReminder.mockResolvedValueOnce(
      ok({ kind: 'pausedPermission', permissionStatus: 'denied' }),
    );
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    });
    await fireEvent(screen.getByTestId('settings-reminder-switch'), 'change', {
      nativeEvent: { value: true },
    });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.pausedPermission)).toBeTruthy();
    });
    expect(screen.getByTestId('settings-reminder-open-settings')).toBeTruthy();
    expect(screen.getByLabelText(en.settings.reminder.toggle).props.value).toBe(true);
    expect(env.getReminderState).toHaveBeenCalled();
  });

  it('keeps preference on and shows blocked state when permission is denied', async () => {
    const env = makeReminderEnv({ reminderEnabled: false }, { kind: 'off' });
    const updateReminder = jest.spyOn(env.harness.services.settings, 'updateReminder');
    env.reconcileReminder.mockImplementationOnce(() => {
      env.getReminderState.mockResolvedValue(ok(PAUSED_PERMISSION_STATE));
      return Promise.resolve(ok({ kind: 'pausedPermission', permissionStatus: 'denied' }));
    });
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    });
    await fireEvent(screen.getByTestId('settings-reminder-switch'), 'change', {
      nativeEvent: { value: true },
    });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.pausedPermission)).toBeTruthy();
    });
    expect(updateReminder).toHaveBeenCalledWith(expect.objectContaining({ reminderEnabled: true }));
    expect(screen.getByLabelText(en.settings.reminder.toggle).props.value).toBe(true);
    expect(screen.getByTestId('settings-reminder-time')).toBeTruthy();
    expect(screen.getByTestId('settings-reminder-open-settings')).toBeTruthy();
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('reverts the switch, shows ErrorNotice, and skips reconcile when preference save fails', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'settings.update',
      incidentId: '33333333-3333-4333-8333-333333333333',
    });
    const env = makeReminderEnv({ reminderEnabled: false }, { kind: 'off' });
    const deferred = createDeferred<ServiceResult<AppSettings>>();
    const updateReminder = jest
      .spyOn(env.harness.services.settings, 'updateReminder')
      .mockImplementationOnce(() => deferred.promise);
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    });

    const toggle = screen.getByTestId('settings-reminder-switch');
    await fireEvent(toggle, 'change', { nativeEvent: { value: true } });
    expect(screen.getByTestId('settings-reminder-switch').props.value).toBe(true);
    expect(screen.getByTestId('settings-reminder-switch').props.disabled).toBe(true);
    await fireEvent(screen.getByTestId('settings-reminder-switch'), 'change', {
      nativeEvent: { value: true },
    });
    expect(updateReminder).toHaveBeenCalledTimes(1);

    await act(() => {
      deferred.resolve(err(failure));
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByTestId('settings-reminder-switch').props.value).toBe(false);
    expect(screen.getByTestId('settings-reminder-switch').props.disabled).toBe(false);
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    expect(env.reconcileReminder).not.toHaveBeenCalled();
  });

  it('keeps preference true and shows ErrorNotice on reconcile technical failure', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.REMINDER_SCHEDULE_FAILED,
      operation: 'reminder.reconcile',
      incidentId: '44444444-4444-4444-8444-444444444444',
    });
    const env = makeReminderEnv({ reminderEnabled: false }, { kind: 'off' });
    env.reconcileReminder.mockImplementationOnce(() => {
      env.getReminderState.mockResolvedValue(ok(PAUSED_SCHEDULE_STATE));
      return Promise.resolve(err(failure));
    });
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    });
    await fireEvent(screen.getByTestId('settings-reminder-switch'), 'change', {
      nativeEvent: { value: true },
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED/)).toBeTruthy();
    expect(screen.getByText(en.settings.reminder.pausedSchedule)).toBeTruthy();
    expect(screen.getByText(en.settings.reminder.scheduleWarning)).toBeTruthy();
    expect(screen.getByTestId('settings-reminder-retry')).toBeTruthy();
    expect(screen.getByLabelText(en.settings.reminder.toggle).props.value).toBe(true);
    expect(screen.getByTestId('settings-reminder-time')).toBeTruthy();
  });

  it('toggles off by saving preference false, cancelling, showing Off, and hiding time', async () => {
    const env = makeReminderEnv({ reminderEnabled: true }, SCHEDULED_STATE);
    const updateReminder = jest.spyOn(env.harness.services.settings, 'updateReminder');
    env.reconcileReminder.mockImplementationOnce(() => {
      env.getReminderState.mockResolvedValue(ok({ kind: 'off' }));
      return Promise.resolve(ok({ kind: 'off' }));
    });
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText('Every day at 9:00 PM.')).toBeTruthy();
    });
    await fireEvent(screen.getByTestId('settings-reminder-switch'), 'change', {
      nativeEvent: { value: false },
    });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    });
    expect(updateReminder).toHaveBeenCalledWith({
      reminderEnabled: false,
      reminderHour: 21,
      reminderMinute: 0,
      source: 'settings',
      trigger: 'toggle_off',
    });
    expect(env.reconcileReminder).toHaveBeenCalledWith({
      allowPermissionPrompt: false,
      source: 'settings',
      trigger: 'toggle_off',
    });
    expect(screen.getByLabelText(en.settings.reminder.toggle).props.value).toBe(false);
    await waitFor(() => {
      expect(screen.queryByTestId('settings-reminder-time')).toBeNull();
    });
  });

  it('guards double taps while toggling off in flight', async () => {
    const env = makeReminderEnv({ reminderEnabled: true }, SCHEDULED_STATE);
    const deferred = createDeferred<ServiceResult<AppSettings>>();
    const updateReminder = jest
      .spyOn(env.harness.services.settings, 'updateReminder')
      .mockImplementationOnce(() => deferred.promise);
    env.reconcileReminder.mockResolvedValueOnce(ok({ kind: 'off' }));
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText('Every day at 9:00 PM.')).toBeTruthy();
    });
    await fireEvent(screen.getByTestId('settings-reminder-switch'), 'change', {
      nativeEvent: { value: false },
    });
    await fireEvent(screen.getByTestId('settings-reminder-switch'), 'change', {
      nativeEvent: { value: false },
    });
    expect(updateReminder).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('settings-reminder-switch').props.disabled).toBe(true);
    expect(screen.getByTestId('settings-reminder-time').props.accessibilityState).toMatchObject({
      disabled: true,
    });

    const saved = { ...env.harness.settings, reminderEnabled: false };
    await act(() => {
      deferred.resolve(ok(saved));
    });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    });
    expect(screen.queryByTestId('settings-reminder-time')).toBeNull();
    expect(env.reconcileReminder).toHaveBeenCalledTimes(1);
  });

  it('keeps preference false and shows ErrorNotice when cancelling reminders fails', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.REMINDER_CANCEL_FAILED,
      operation: 'reminder.reconcile',
      incidentId: '55555555-5555-4555-8555-555555555555',
    });
    const env = makeReminderEnv({ reminderEnabled: true }, SCHEDULED_STATE);
    env.reconcileReminder.mockImplementationOnce(() => {
      env.getReminderState.mockResolvedValue(ok({ kind: 'off' }));
      return Promise.resolve(err(failure));
    });
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText('Every day at 9:00 PM.')).toBeTruthy();
    });
    await fireEvent(screen.getByTestId('settings-reminder-switch'), 'change', {
      nativeEvent: { value: false },
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code REMINDER_CANCEL_FAILED/)).toBeTruthy();
    expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    expect(screen.getByLabelText(en.settings.reminder.toggle).props.value).toBe(false);
    await waitFor(() => {
      expect(screen.queryByTestId('settings-reminder-time')).toBeNull();
    });
  });

  it('opens the native time picker, saves hour/minute, reconciles without prompting, and refreshes', async () => {
    const env = makeReminderEnv({ reminderEnabled: true }, SCHEDULED_STATE);
    const updateReminder = jest.spyOn(env.harness.services.settings, 'updateReminder');
    env.reconcileReminder.mockImplementationOnce(() => {
      const next: ReminderState = {
        kind: 'scheduled',
        hour: 22,
        minute: 30,
        notificationId: 'notif-2',
      };
      env.getReminderState.mockResolvedValue(ok(next));
      return Promise.resolve(
        ok({
          kind: 'scheduled',
          hour: 22,
          minute: 30,
          notificationId: 'notif-2',
        }),
      );
    });
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText('Every day at 9:00 PM.')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('settings-reminder-time'));
    expect(screen.getByTestId('mock-picker-set')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('mock-picker-dismiss'));
    expect(screen.queryByTestId('mock-picker-set')).toBeNull();
    expect(updateReminder).not.toHaveBeenCalled();
    expect(screen.getByText('9:00 PM')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('settings-reminder-time'));
    await fireEvent.press(screen.getByTestId('mock-picker-set'));
    await waitFor(() => {
      expect(screen.getByText('Every day at 10:30 PM.')).toBeTruthy();
    });
    expect(screen.queryByTestId('mock-picker-set')).toBeNull();
    expect(updateReminder).toHaveBeenCalledWith({
      reminderEnabled: true,
      reminderHour: 22,
      reminderMinute: 30,
      source: 'settings',
      trigger: 'time_change',
    });
    expect(env.reconcileReminder).toHaveBeenCalledWith({
      allowPermissionPrompt: false,
      source: 'settings',
      trigger: 'time_change',
    });
    expect(screen.getByTestId('settings-reminder-time-value').props.children).toBe('10:30 PM');
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('reverts the picker time and shows ErrorNotice when saving the time fails', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'settings.update',
      incidentId: '66666666-6666-4666-8666-666666666666',
    });
    const env = makeReminderEnv({ reminderEnabled: true }, SCHEDULED_STATE);
    const updateReminder = jest
      .spyOn(env.harness.services.settings, 'updateReminder')
      .mockResolvedValueOnce(err(failure));
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText('Every day at 9:00 PM.')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('settings-reminder-time'));
    await fireEvent.press(screen.getByTestId('mock-picker-set'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(updateReminder).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('settings-reminder-time-value').props.children).toBe('9:00 PM');
    expect(screen.getByText('Every day at 9:00 PM.')).toBeTruthy();
    expect(env.reconcileReminder).not.toHaveBeenCalled();
  });

  it('maps a time-change reconcile failure to ErrorNotice while keeping the saved time', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.REMINDER_SCHEDULE_FAILED,
      operation: 'reminder.reconcile',
      incidentId: '77777777-7777-4777-8777-777777777777',
    });
    const env = makeReminderEnv({ reminderEnabled: true }, SCHEDULED_STATE);
    env.reconcileReminder.mockImplementationOnce(() => {
      env.getReminderState.mockResolvedValue(ok(PAUSED_SCHEDULE_STATE));
      return Promise.resolve(err(failure));
    });
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByText('Every day at 9:00 PM.')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('settings-reminder-time'));
    await fireEvent.press(screen.getByTestId('mock-picker-set'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('settings-reminder-time-value').props.children).toBe('10:30 PM');
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.pausedSchedule)).toBeTruthy();
    });
  });

  it('opens Android notification settings, refreshes state, and handles failure', async () => {
    const env = makeReminderEnv({ reminderEnabled: true }, PAUSED_PERMISSION_STATE);
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('settings-reminder-open-settings')).toBeTruthy();
    });
    const callsBefore = env.getReminderState.mock.calls.length;
    await fireEvent.press(screen.getByTestId('settings-reminder-open-settings'));
    await waitFor(() => {
      expect(env.openNotificationSettings).toHaveBeenCalledWith({
        source: 'settings',
        trigger: 'mutation',
      });
    });
    await waitFor(() => {
      expect(env.getReminderState.mock.calls.length).toBeGreaterThan(callsBefore);
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();

    const failure = makeAppFailure({
      code: IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED,
      operation: 'notification.settings.open',
      incidentId: '88888888-8888-4888-8888-888888888888',
    });
    env.openNotificationSettings.mockResolvedValueOnce(err(failure));
    await fireEvent.press(screen.getByTestId('settings-reminder-open-settings'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code SYSTEM_SETTINGS_OPEN_FAILED/)).toBeTruthy();
    expect(screen.getByText(getIncidentPresenter(failure.code).title)).toBeTruthy();
  });

  it('Try again reconciles without prompting and refreshes to scheduled', async () => {
    const env = makeReminderEnv({ reminderEnabled: true }, PAUSED_SCHEDULE_STATE);
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('settings-reminder-retry')).toBeTruthy();
    });
    env.reconcileReminder.mockImplementationOnce(() => {
      env.getReminderState.mockResolvedValue(ok(SCHEDULED_STATE));
      return Promise.resolve(ok(scheduledOutcome()));
    });
    await fireEvent.press(screen.getByTestId('settings-reminder-retry'));
    await waitFor(() => {
      expect(screen.getByText('Every day at 9:00 PM.')).toBeTruthy();
    });
    expect(env.reconcileReminder).toHaveBeenLastCalledWith({
      allowPermissionPrompt: false,
      source: 'settings',
      trigger: 'try_again',
    });
    await waitFor(() => {
      expect(screen.queryByTestId('settings-reminder-retry')).toBeNull();
    });
  });

  it('Try again shows the underlying reminder incident on failure', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.REMINDER_STATE_CHECK_FAILED,
      operation: 'reminder.reconcile',
      incidentId: '99999999-9999-4999-8999-999999999999',
    });
    const env = makeReminderEnv({ reminderEnabled: true }, PAUSED_SCHEDULE_STATE);
    env.reconcileReminder.mockResolvedValueOnce(err(failure));
    await renderWithProviders(<SettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('settings-reminder-retry')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('settings-reminder-retry'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code REMINDER_STATE_CHECK_FAILED/)).toBeTruthy();
    expect(screen.getByText(en.settings.reminder.scheduleWarning)).toBeTruthy();
    expect(screen.getByText(en.settings.reminder.pausedSchedule)).toBeTruthy();
  });

  it('refreshes reminder state on settings refocus and local date changes', async () => {
    const env = makeReminderEnv({ reminderEnabled: true }, PAUSED_SCHEDULE_STATE);
    let captured: BootstrapContextValue | null = null;
    await renderWithProviders(
      <>
        <SettingsScreen />
        <ContextProbe
          capture={(value) => {
            captured = value;
          }}
        />
      </>,
      { harness: env.harness },
    );
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.pausedSchedule)).toBeTruthy();
    });
    await waitFor(() => {
      expect(captured).not.toBeNull();
    });
    const initialCalls = env.getReminderState.mock.calls.length;

    await act(() => {
      setMockPathname('/settings/categories');
    });
    await act(() => {
      setMockPathname('/settings');
    });
    await waitFor(() => {
      expect(env.getReminderState.mock.calls.length).toBeGreaterThan(initialCalls);
    });

    const afterFocusCalls = env.getReminderState.mock.calls.length;
    const context = captured as unknown as BootstrapContextValue;
    env.harness.clock.setNow('2026-12-18T15:30:00.000Z');
    await act(() => {
      context.refreshTimeZone();
    });
    await waitFor(() => {
      expect(env.getReminderState.mock.calls.length).toBeGreaterThan(afterFocusCalls);
    });
  });

  it('refreshes reminder state when the app returns to foreground while Settings is mounted', async () => {
    const env = makeReminderEnv({ reminderEnabled: true }, SCHEDULED_STATE);
    let currentState: AppStateStatus = 'active';
    const listeners: ((state: AppStateStatus) => void)[] = [];
    const originalDescriptor = Object.getOwnPropertyDescriptor(AppState, 'currentState');
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      get: () => currentState,
    });
    const addSpy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      listeners.push(handler);
      return { remove: jest.fn() };
    });

    await render(
      <SafeAreaProvider initialMetrics={TEST_METRICS}>
        <AppProviders runtime={env.harness.runtime} fontsLoaded>
          <SettingsScreen />
        </AppProviders>
      </SafeAreaProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText('Every day at 9:00 PM.')).toBeTruthy();
    });
    await waitFor(() => {
      expect(env.reconcileReminder).toHaveBeenCalled();
    });
    // Allow startup invalidation/refetch to settle before counting foreground calls.
    await act(async () => {
      await Promise.resolve();
    });
    const before = env.getReminderState.mock.calls.length;
    currentState = 'background';
    await act(() => {
      for (const listener of [...listeners]) listener('background');
    });
    currentState = 'active';
    await act(() => {
      for (const listener of [...listeners]) listener('active');
    });
    await waitFor(() => {
      expect(env.getReminderState.mock.calls.length).toBeGreaterThan(before);
    });
    expect(env.reconcileReminder).toHaveBeenLastCalledWith({
      allowPermissionPrompt: false,
      source: 'foreground',
      trigger: 'app_foreground',
    });
    addSpy.mockRestore();
    if (originalDescriptor !== undefined) {
      Object.defineProperty(AppState, 'currentState', originalDescriptor);
    }
  });

  it('saves theme selection immediately, updates ThemeProvider/system bars, and invalidates settings', async () => {
    const harness = createFakeRuntime({
      settings: { themeMode: 'system', reminderEnabled: false },
    });
    const updateTheme = jest.spyOn(harness.services.settings, 'updateTheme');
    let captured: BootstrapContextValue | null = null;
    await renderWithProviders(
      <>
        <SettingsScreen />
        <ThemeProbe />
        <ContextProbe
          capture={(value) => {
            captured = value;
          }}
        />
      </>,
      { harness },
    );
    await waitFor(() => {
      expect(screen.getByTestId('theme-name').props.children).toBe('light');
    });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    });
    await waitFor(() => {
      expect(captured).not.toBeNull();
    });
    const context = captured as unknown as BootstrapContextValue;
    const invalidateSpy = jest.spyOn(context.queryClient, 'invalidateQueries');
    expect(screen.getByTestId('settings-theme-system').props.accessibilityState).toMatchObject({
      selected: true,
    });

    await fireEvent.press(screen.getByTestId('settings-theme-dark'));
    await waitFor(() => {
      expect(screen.getByTestId('theme-name').props.children).toBe('dark');
    });
    expect(updateTheme).toHaveBeenCalledWith({
      themeMode: 'dark',
      source: 'settings',
      trigger: 'mutation',
    });
    expect(screen.getByTestId('settings-theme-dark').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('settings-theme-system').props.accessibilityState).toMatchObject({
      selected: false,
    });
    await waitFor(() => {
      expect(setBackgroundMock).toHaveBeenCalledWith(colorsByTheme.dark.background);
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.settings });
    expect(context.queryClient.getQueryData(queryKeys.settings)).toMatchObject({
      themeMode: 'dark',
    });
  });

  it('reverts selection and shows ErrorNotice when saving the theme fails', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'settings.update',
      incidentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    });
    const harness = createFakeRuntime({
      settings: { themeMode: 'system', reminderEnabled: false },
    });
    const deferred = createDeferred<ServiceResult<AppSettings>>();
    const updateTheme = jest
      .spyOn(harness.services.settings, 'updateTheme')
      .mockImplementationOnce(() => deferred.promise);
    await renderWithProviders(
      <>
        <SettingsScreen />
        <ThemeProbe />
      </>,
      { harness },
    );
    await waitFor(() => {
      expect(screen.getByTestId('theme-name').props.children).toBe('light');
    });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('settings-theme-dark'));
    expect(screen.getByTestId('settings-theme-dark').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(screen.getByTestId('settings-theme-light'));
    expect(updateTheme).toHaveBeenCalledTimes(1);

    await act(() => {
      deferred.resolve(err(failure));
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(screen.getByText(getIncidentPresenter(failure.code).title)).toBeTruthy();
    expect(screen.getByTestId('settings-theme-system').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('settings-theme-dark').props.accessibilityState).toMatchObject({
      selected: false,
    });
    expect(screen.getByTestId('theme-name').props.children).toBe('light');
  });

  it('applies the persisted dark theme at boot and selects Dark', async () => {
    const harness = createFakeRuntime({
      settings: { themeMode: 'dark', reminderEnabled: false },
    });
    await renderWithProviders(
      <>
        <SettingsScreen />
        <ThemeProbe />
      </>,
      { harness },
    );
    await waitFor(() => {
      expect(screen.getByTestId('theme-name').props.children).toBe('dark');
    });
    await waitFor(() => {
      expect(screen.getByText(en.settings.reminder.off)).toBeTruthy();
    });
    expect(screen.getByTestId('settings-theme-dark').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await waitFor(() => {
      expect(setBackgroundMock).toHaveBeenCalledWith(colorsByTheme.dark.background);
    });
  });
});
