import * as mockReact from 'react';
import * as mockReactNative from 'react-native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { getIncidentPresenter } from '@/copy/presenters';
import { IncidentCode, cancelled, validationError } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import type { CompleteOnboardingServiceInput } from '@/services/settings-service';
import type { ReminderReconcileInput, ReminderReconcileOutcome } from '@/services/reminder-service';
import type { ServiceResult } from '@/services/results';
import { OnboardingScreen } from '@/features/onboarding';
import {
  createDeferred,
  createFakeRuntime,
  createFakeSettings,
  makeAppFailure,
  renderWithProviders,
} from '../../helpers/ui';

const mockReplace = jest.fn();
const mockPush = jest.fn();
const mockNavigate = jest.fn();
const mockBack = jest.fn();

jest.mock('expo-router', () => {
  const actual = jest.requireActual<Record<string, unknown>>('expo-router');
  return {
    ...actual,
    useRouter: () => ({
      replace: mockReplace,
      push: mockPush,
      navigate: mockNavigate,
      back: mockBack,
    }),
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

const COMPLETED_SETTINGS = createFakeSettings({
  onboardingCompletedAt: '2026-12-17T15:30:00.000Z',
});

function defaultReconcileMock(outcome: ReminderReconcileOutcome = { kind: 'off' }) {
  return jest.fn<Promise<ServiceResult<ReminderReconcileOutcome>>, [ReminderReconcileInput]>(() =>
    Promise.resolve(ok(outcome)),
  );
}

describe('OnboardingScreen', () => {
  beforeEach(() => {
    mockReplace.mockClear();
    mockPush.mockClear();
    mockNavigate.mockClear();
    mockBack.mockClear();
  });

  it('shows defaults: reminder on, 9:00 PM, permission note, start button, and no restore button', async () => {
    await renderWithProviders(<OnboardingScreen />);
    expect(screen.getByText(en.onboarding.title)).toBeTruthy();
    expect(screen.getByText(en.onboarding.body)).toBeTruthy();
    const toggle = screen.getByLabelText(en.onboarding.reminderToggleA11y);
    expect(toggle.props.value).toBe(true);
    expect(screen.getByText('9:00 PM')).toBeTruthy();
    expect(screen.getByText(en.onboarding.reminder.permissionNote)).toBeTruthy();
    expect(screen.getByTestId('onboarding-start-button')).toBeTruthy();
    expect(screen.queryByText(en.onboarding.restore)).toBeNull();
    expect(screen.getByLabelText(en.a11y.mascot.wave)).toBeTruthy();
  });

  it('toggle off hides the time row and permission note', async () => {
    await renderWithProviders(<OnboardingScreen />);
    const toggle = screen.getByLabelText(en.onboarding.reminderToggleA11y);
    await fireEvent(toggle, 'change', { nativeEvent: { value: false } });
    expect(toggle.props.value).toBe(false);
    expect(screen.queryByText('9:00 PM')).toBeNull();
    expect(screen.queryByText(en.onboarding.reminder.permissionNote)).toBeNull();
    await fireEvent(toggle, 'change', { nativeEvent: { value: true } });
    expect(screen.getByText('9:00 PM')).toBeTruthy();
  });

  it('opens the native time picker, applies selected time, and handles dismissal', async () => {
    await renderWithProviders(<OnboardingScreen />);
    await fireEvent.press(screen.getByTestId('onboarding-reminder-time'));
    expect(screen.getByTestId('mock-picker-set')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('mock-picker-dismiss'));
    expect(screen.queryByTestId('mock-picker-set')).toBeNull();
    expect(screen.getByText('9:00 PM')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('onboarding-reminder-time'));
    await fireEvent.press(screen.getByTestId('mock-picker-set'));
    expect(screen.getByText('10:30 PM')).toBeTruthy();
    expect(screen.queryByTestId('mock-picker-set')).toBeNull();
  });

  it('saves onboarding state first, guards double taps, and completes after reconcile', async () => {
    const deferred = createDeferred<ServiceResult<typeof COMPLETED_SETTINGS>>();
    const completeOnboarding = jest.fn(
      (_input: CompleteOnboardingServiceInput) => deferred.promise,
    );
    const reconcileReminder = defaultReconcileMock({
      kind: 'scheduled',
      notificationId: 'n1',
      hour: 21,
      minute: 0,
    });
    const harness = createFakeRuntime({
      overrides: {
        settings: { completeOnboarding },
        reminders: { reconcileReminder },
      },
    });
    await renderWithProviders(<OnboardingScreen />, { harness });
    const start = screen.getByTestId('onboarding-start-button');
    await fireEvent.press(start);
    await fireEvent.press(start);
    expect(completeOnboarding).toHaveBeenCalledTimes(1);
    expect(completeOnboarding).toHaveBeenCalledWith({
      themeMode: 'system',
      reminderEnabled: true,
      reminderHour: 21,
      reminderMinute: 0,
    });
    expect(screen.getByText(en.onboarding.starting)).toBeTruthy();
    expect(start.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    expect(reconcileReminder).not.toHaveBeenCalled();

    await act(() => {
      deferred.resolve(ok(COMPLETED_SETTINGS));
    });
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/today');
    });
    expect(reconcileReminder).toHaveBeenCalledWith({
      allowPermissionPrompt: true,
      source: 'onboarding',
      trigger: 'onboarding_start',
    });
  });

  it('still completes when notification permission is denied (not an incident)', async () => {
    const harness = createFakeRuntime({
      overrides: {
        settings: { completeOnboarding: () => Promise.resolve(ok(COMPLETED_SETTINGS)) },
        reminders: {
          reconcileReminder: defaultReconcileMock({
            kind: 'pausedPermission',
            permissionStatus: 'denied',
          }),
        },
      },
    });
    await renderWithProviders(<OnboardingScreen />, { harness });
    await fireEvent.press(screen.getByTestId('onboarding-start-button'));
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/today');
    });
    expect(screen.queryByTestId('global-error-notice')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('shows ErrorNotice, stays on onboarding, and creates no incident for save failure', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'onboarding.complete',
      incidentId: '11111111-1111-4111-8111-111111111111',
    });
    const reconcileReminder = defaultReconcileMock();
    const harness = createFakeRuntime({
      overrides: {
        settings: { completeOnboarding: () => Promise.resolve(err(failure)) },
        reminders: { reconcileReminder },
      },
    });
    await renderWithProviders(<OnboardingScreen />, { harness });
    await fireEvent.press(screen.getByTestId('onboarding-start-button'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(getIncidentPresenter(failure.code).title)).toBeTruthy();
    expect(screen.getByText(/Code DB_WRITE_FAILED/)).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(reconcileReminder).not.toHaveBeenCalled();
    expect(screen.getByTestId('onboarding-start-button').props.accessibilityState).toMatchObject({
      busy: false,
      disabled: false,
    });

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.getByText(failure.incidentId)).toBeTruthy();
    });
  });

  it('shows ErrorNotice for validation/cancelled/unexpected failures without navigating', async () => {
    const validationHarness = createFakeRuntime({
      overrides: {
        settings: {
          completeOnboarding: () => Promise.resolve(err(validationError('input_invalid'))),
        },
      },
    });
    const first = await renderWithProviders(<OnboardingScreen />, {
      harness: validationHarness,
    });
    await fireEvent.press(screen.getByTestId('onboarding-start-button'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(en.incident.unknownTitle)).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(first.harness.logger.getHealth().unwrittenIncidents).toBe(0);
    await first.unmount();

    const cancelHarness = createFakeRuntime({
      overrides: {
        settings: { completeOnboarding: () => Promise.resolve(err(cancelled())) },
      },
    });
    const second = await renderWithProviders(<OnboardingScreen />, { harness: cancelHarness });
    await fireEvent.press(screen.getByTestId('onboarding-start-button'));
    await waitFor(() => {
      expect(screen.getByTestId('onboarding-start-button').props.accessibilityState).toMatchObject({
        busy: false,
      });
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();
    await second.unmount();

    const throwHarness = createFakeRuntime({
      overrides: {
        settings: {
          completeOnboarding: () => Promise.reject(new Error('unexpected onboarding failure')),
        },
      },
    });
    await renderWithProviders(<OnboardingScreen />, { harness: throwHarness });
    await fireEvent.press(screen.getByTestId('onboarding-start-button'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('navigates to Today and shows a global notice when reminder reconcile fails technically', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.REMINDER_SCHEDULE_FAILED,
      operation: 'reminder.reconcile',
      incidentId: '33333333-3333-4333-8333-333333333333',
    });
    const harness = createFakeRuntime({
      overrides: {
        settings: { completeOnboarding: () => Promise.resolve(ok(COMPLETED_SETTINGS)) },
        reminders: { reconcileReminder: () => Promise.resolve(err(failure)) },
      },
    });
    const view = await renderWithProviders(<OnboardingScreen />, { harness });
    await fireEvent.press(screen.getByTestId('onboarding-start-button'));
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/today');
    });
    await waitFor(() => {
      expect(screen.getByTestId('global-error-notice')).toBeTruthy();
    });
    expect(screen.getAllByText(getIncidentPresenter(failure.code).title).length).toBeGreaterThan(0);
    expect(view.harness.runtime.settings).toBeDefined();
  });

  it('skips reconcile and completes when the reminder toggle is off', async () => {
    const completeOnboarding = jest.fn((_input: CompleteOnboardingServiceInput) =>
      Promise.resolve(ok(COMPLETED_SETTINGS)),
    );
    const reconcileReminder = defaultReconcileMock();
    const harness = createFakeRuntime({
      overrides: {
        settings: { completeOnboarding },
        reminders: { reconcileReminder },
      },
    });
    await renderWithProviders(<OnboardingScreen />, { harness });
    await fireEvent(screen.getByLabelText(en.onboarding.reminderToggleA11y), 'change', {
      nativeEvent: { value: false },
    });
    await fireEvent.press(screen.getByTestId('onboarding-start-button'));
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/today');
    });
    expect(completeOnboarding).toHaveBeenCalledWith({
      themeMode: 'system',
      reminderEnabled: false,
      reminderHour: 21,
      reminderMinute: 0,
    });
    expect(reconcileReminder).not.toHaveBeenCalled();
  });
});
