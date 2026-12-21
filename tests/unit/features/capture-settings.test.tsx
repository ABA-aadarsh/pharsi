import * as mockReact from 'react';
import {
  AppState,
  StyleSheet,
  type AppStateStatus,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { getIncidentPresenter, getIncidentTechnicalSummary } from '@/copy/presenters';
import { colorsByTheme } from '@/design/tokens';
import type { CaptureConfig } from '@/domain/capture';
import { IncidentCode, type PermissionStatus } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { CaptureSettingsScreen } from '@/features/capture/CaptureSettingsScreen';
import type { PlatformResult } from '@/platform/contracts';
import { createPlatformFailure } from '@/platform/contracts';
import type { InstalledAppInfo } from '@/platform/message-capture';
import { messageCapture } from '@/platform/message-capture';
import { notificationScheduler } from '@/platform/notifications';
import type {
  CaptureSettingsView,
  ReadCaptureOptions,
  SaveWatchedAppsInput,
} from '@/services/capture-service';
import type { ServiceResult } from '@/services/results';
import {
  createDeferred,
  createFakeRuntime,
  makeAppFailure,
  renderWithProviders,
  styleOf,
  type FakeRuntimeHarness,
} from '../../helpers/ui';

const mockBack = jest.fn();
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockNavigate = jest.fn();
let mockPathname = '/settings/capture';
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

const DEFAULT_VIEW: CaptureSettingsView = {
  config: { sourcePackages: [] },
  notificationAccessGranted: true,
  pharsiNotificationsEnabled: true,
  ownPermissionStatus: 'granted',
};

function makeView(overrides: Partial<CaptureSettingsView> = {}): CaptureSettingsView {
  return {
    ...DEFAULT_VIEW,
    ...overrides,
    config: overrides.config ?? DEFAULT_VIEW.config,
  };
}

interface CaptureSettingsEnv {
  readonly harness: FakeRuntimeHarness;
  readonly getSettingsView: jest.Mock<
    Promise<ServiceResult<CaptureSettingsView>>,
    [ReadCaptureOptions?]
  >;
  readonly listInstalledApps: jest.Mock<
    Promise<ServiceResult<readonly InstalledAppInfo[]>>,
    [ReadCaptureOptions?]
  >;
  readonly saveWatchedApps: jest.Mock<
    Promise<ServiceResult<CaptureConfig>>,
    [SaveWatchedAppsInput]
  >;
  readonly syncConfig: jest.Mock<Promise<ServiceResult<CaptureConfig>>, [ReadCaptureOptions?]>;
}

function makeEnv(
  initialView: CaptureSettingsView = DEFAULT_VIEW,
  installedApps: readonly InstalledAppInfo[] = [],
): CaptureSettingsEnv {
  const getSettingsView = jest.fn<
    Promise<ServiceResult<CaptureSettingsView>>,
    [ReadCaptureOptions?]
  >(() => Promise.resolve(ok(initialView)));
  const listInstalledApps = jest.fn<
    Promise<ServiceResult<readonly InstalledAppInfo[]>>,
    [ReadCaptureOptions?]
  >(() => Promise.resolve(ok(installedApps)));
  const saveWatchedApps = jest.fn<Promise<ServiceResult<CaptureConfig>>, [SaveWatchedAppsInput]>(
    (input) => Promise.resolve(ok({ sourcePackages: [...input.packageNames].sort() })),
  );
  const syncConfig = jest.fn<Promise<ServiceResult<CaptureConfig>>, [ReadCaptureOptions?]>(() =>
    Promise.resolve(ok({ sourcePackages: [] })),
  );
  const harness = createFakeRuntime({
    overrides: {
      capture: {
        getSettingsView,
        listInstalledApps,
        saveWatchedApps,
        syncConfig,
      },
    },
  });
  return { harness, getSettingsView, listInstalledApps, saveWatchedApps, syncConfig };
}

function platformFailure(code: IncidentCode) {
  return createPlatformFailure({
    code,
    context: { phase: 'navigate', reason: 'unavailable' },
  });
}

describe('CaptureSettingsScreen', () => {
  beforeEach(() => {
    mockBack.mockClear();
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    mockPathname = '/settings/capture';
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows loading skeletons then the loaded capture content with insets', async () => {
    const env = makeEnv();
    const deferred = createDeferred<ServiceResult<CaptureSettingsView>>();
    env.getSettingsView.mockImplementationOnce(() => deferred.promise);

    const view = await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });

    expect(screen.getByTestId('capture-settings-screen')).toBeTruthy();
    expect(styleOf(screen.getByTestId('capture-settings-screen')).paddingTop).toBe(24);
    expect(screen.getByText(en.capture.title)).toBeTruthy();
    expect(screen.getByTestId('capture-back-button')).toBeTruthy();
    expect(screen.getByTestId('capture-settings-loading')).toBeTruthy();
    expect(screen.queryByTestId('capture-intro-card')).toBeNull();
    expect(screen.queryByTestId('capture-notifications-status')).toBeNull();

    const scroll = screen.getByTestId('capture-settings-scroll');
    const contentStyle =
      StyleSheet.flatten(scroll.props.contentContainerStyle as StyleProp<ViewStyle>) ?? {};
    expect(contentStyle.paddingTop).toBe(12);
    expect(contentStyle.paddingBottom).toBe(16 + 32);

    await act(() => {
      deferred.resolve(ok(DEFAULT_VIEW));
    });

    await waitFor(() => {
      expect(screen.getByTestId('capture-intro-card')).toBeTruthy();
    });
    expect(screen.queryByTestId('capture-settings-loading')).toBeNull();
    expect(screen.getByText(en.capture.introTitle)).toBeTruthy();
    expect(screen.getByText(en.capture.introBody)).toBeTruthy();
    expect(screen.getByText(en.capture.privacyLine)).toBeTruthy();
    expect(screen.getByText(en.capture.setupLabel)).toBeTruthy();
    expect(screen.getByText(en.capture.appsLabel)).toBeTruthy();
    expect(env.getSettingsView).toHaveBeenCalledWith({
      source: 'capture',
      trigger: 'screen_load',
    });
    expect(env.listInstalledApps).toHaveBeenCalledWith({
      source: 'capture',
      trigger: 'screen_load',
    });

    await fireEvent.press(screen.getByTestId('capture-back-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    await view.unmount();
  });

  it('shows an ErrorState with Retry and Details on load failure, and retry reloads', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.CAPTURE_STATUS_CHECK_FAILED,
      operation: 'capture.getSettings',
      incidentId: '11111111-1111-4111-8111-111111111111',
    });
    const env = makeEnv();
    env.getSettingsView.mockResolvedValueOnce(err(failure));

    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });

    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    expect(screen.getByTestId('capture-settings-screen')).toBeTruthy();
    expect(screen.getByText(en.errorState.title)).toBeTruthy();
    expect(screen.getByText(/Code CAPTURE_STATUS_CHECK_FAILED/)).toBeTruthy();
    expect(
      screen.getByText(getIncidentPresenter(IncidentCode.CAPTURE_STATUS_CHECK_FAILED).body),
    ).toBeTruthy();

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });

    const callsBefore = env.getSettingsView.mock.calls.length;
    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(screen.getByTestId('capture-intro-card')).toBeTruthy();
    });
    expect(env.getSettingsView.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it('shows On statuses, hides restricted help and battery note, and renders no ignore-rule controls', async () => {
    const env = makeEnv();
    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-notifications-on')).toBeTruthy();
    });
    expect(screen.getByTestId('capture-notifications-on').props.children).toBe(en.capture.statusOn);
    expect(screen.getByTestId('capture-access-on').props.children).toBe(en.capture.statusOn);
    expect(screen.getByText(en.capture.notificationsHelper)).toBeTruthy();
    expect(screen.getByText(en.capture.accessHelper)).toBeTruthy();
    expect(screen.getByTestId('capture-open-access-button')).toBeTruthy();
    expect(screen.queryByTestId('capture-allow-notifications-button')).toBeNull();
    expect(screen.queryByTestId('capture-open-notifications-settings-button')).toBeNull();
    expect(screen.queryByTestId('capture-restricted-settings-help')).toBeNull();
    expect(screen.queryByText(en.capture.batteryNote)).toBeNull();
    expect(screen.queryByText(/ignore/i)).toBeNull();
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
  });

  it('shows Off statuses and restricted-settings warning with battery note while access is off', async () => {
    const env = makeEnv(
      makeView({
        notificationAccessGranted: false,
        pharsiNotificationsEnabled: true,
        ownPermissionStatus: 'denied',
      }),
    );
    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-notifications-off')).toBeTruthy();
    });
    expect(screen.getByTestId('capture-notifications-off').props.children).toBe(
      en.capture.statusOff,
    );
    expect(screen.getByTestId('capture-access-off').props.children).toBe(en.capture.statusOff);
    expect(screen.queryByTestId('capture-allow-notifications-button')).toBeNull();
    expect(screen.getByTestId('capture-open-notifications-settings-button')).toBeTruthy();

    const help = screen.getByTestId('capture-restricted-settings-help');
    expect(within(help).getByText(en.capture.restrictedSettingsHelp)).toBeTruthy();
    expect(styleOf(help).backgroundColor).toBe(colorsByTheme.light.warningContainer);
    expect(styleOf(within(help).getByText(en.capture.restrictedSettingsHelp)).color).toBe(
      colorsByTheme.light.onWarningContainer,
    );
    expect(screen.getByText(en.capture.batteryNote)).toBeTruthy();
  });

  it('shows Off and open notification settings when app-level notifications are disabled', async () => {
    const env = makeEnv(
      makeView({
        notificationAccessGranted: true,
        pharsiNotificationsEnabled: false,
        ownPermissionStatus: 'granted',
      }),
    );
    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-notifications-off')).toBeTruthy();
    });
    expect(screen.getByTestId('capture-access-on')).toBeTruthy();
    expect(screen.queryByTestId('capture-allow-notifications-button')).toBeNull();
    expect(screen.getByTestId('capture-open-notifications-settings-button')).toBeTruthy();
    expect(screen.queryByTestId('capture-restricted-settings-help')).toBeNull();
    expect(screen.queryByText(en.capture.batteryNote)).toBeNull();
  });

  it('shows Allow notifications only when undetermined, guards double presses, requests, and refreshes status', async () => {
    let currentView = makeView({ ownPermissionStatus: 'undetermined' });
    const env = makeEnv(currentView);
    env.getSettingsView.mockImplementation(() => Promise.resolve(ok(currentView)));
    const deferred = createDeferred<PlatformResult<PermissionStatus>>();
    const requestSpy = jest
      .spyOn(notificationScheduler, 'requestPermission')
      .mockImplementationOnce(() => deferred.promise);

    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-allow-notifications-button')).toBeTruthy();
    });
    expect(screen.queryByTestId('capture-open-notifications-settings-button')).toBeNull();
    expect(screen.getByTestId('capture-notifications-off')).toBeTruthy();
    const initialCalls = env.getSettingsView.mock.calls.length;

    await fireEvent.press(screen.getByTestId('capture-allow-notifications-button'));
    expect(requestSpy).toHaveBeenCalledTimes(1);
    expect(
      screen.getByTestId('capture-allow-notifications-button').props.accessibilityState,
    ).toMatchObject({ disabled: true, busy: true });
    await fireEvent.press(screen.getByTestId('capture-allow-notifications-button'));
    expect(requestSpy).toHaveBeenCalledTimes(1);

    currentView = makeView({ ownPermissionStatus: 'granted' });
    await act(() => {
      deferred.resolve(ok<PermissionStatus>('granted'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('capture-notifications-on')).toBeTruthy();
    });
    expect(env.getSettingsView.mock.calls.length).toBeGreaterThan(initialCalls);
    expect(screen.queryByTestId('capture-allow-notifications-button')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('shows CAPTURE_PERMISSION_REQUEST_FAILED inline with Details when requesting permission fails', async () => {
    const env = makeEnv(makeView({ ownPermissionStatus: 'undetermined' }));
    const requestSpy = jest
      .spyOn(notificationScheduler, 'requestPermission')
      .mockResolvedValue(err(platformFailure(IncidentCode.REMINDER_PERMISSION_REQUEST_FAILED)));

    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-allow-notifications-button')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('capture-allow-notifications-button'));
    const card = screen.getByTestId('capture-notifications-status');
    await waitFor(() => {
      expect(within(card).getByTestId('error-notice')).toBeTruthy();
    });
    expect(requestSpy).toHaveBeenCalledTimes(1);
    expect(
      within(card).getByText(
        getIncidentPresenter(IncidentCode.CAPTURE_PERMISSION_REQUEST_FAILED).title,
      ),
    ).toBeTruthy();
    expect(within(card).getByText(/Code CAPTURE_PERMISSION_REQUEST_FAILED/)).toBeTruthy();
    expect(within(card).queryByTestId('error-notice-retry')).toBeNull();

    const logs = await env.harness.logger.readLogs();
    const incidents = logs.incidents.filter(
      (incident) => incident.code === IncidentCode.CAPTURE_PERMISSION_REQUEST_FAILED,
    );
    expect(incidents).toHaveLength(1);
    expect(incidents[0]?.operation).toBe('reminder.permission');
    expect(incidents[0]?.context).toMatchObject({
      source: 'capture',
      trigger: 'mutation',
      phase: 'permission_request',
      step: 'permission',
      reason: 'unavailable',
    });

    await fireEvent.press(within(card).getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(
      within(screen.getByTestId('incident-code-chip')).getByText(
        'CAPTURE_PERMISSION_REQUEST_FAILED',
      ),
    ).toBeTruthy();
  });

  it('maps a rejected requestPermission promise to CAPTURE_PERMISSION_REQUEST_FAILED', async () => {
    const env = makeEnv(makeView({ ownPermissionStatus: 'undetermined' }));
    jest
      .spyOn(notificationScheduler, 'requestPermission')
      .mockRejectedValue(new Error('native request failed'));

    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-allow-notifications-button')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('capture-allow-notifications-button'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code CAPTURE_PERMISSION_REQUEST_FAILED/)).toBeTruthy();
  });

  it('opens Pharsi notification settings, notification access, and watched app settings', async () => {
    const installed: readonly InstalledAppInfo[] = [
      { packageName: 'com.example.bank', label: 'Example Bank' },
    ];
    const env = makeEnv(
      makeView({
        ownPermissionStatus: 'denied',
        notificationAccessGranted: false,
        config: { sourcePackages: ['com.example.bank'] },
      }),
      installed,
    );
    const openSettingsSpy = jest
      .spyOn(notificationScheduler, 'openSettings')
      .mockResolvedValue(ok(undefined));
    const openAccessSpy = jest.spyOn(messageCapture, 'openNotificationAccessSettings');
    const openAppSpy = jest.spyOn(messageCapture, 'openAppNotificationSettings');

    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-open-notifications-settings-button')).toBeTruthy();
    });

    await fireEvent.press(screen.getByTestId('capture-open-notifications-settings-button'));
    await waitFor(() => {
      expect(openSettingsSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();

    await fireEvent.press(screen.getByTestId('capture-open-access-button'));
    await waitFor(() => {
      expect(openAccessSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();

    await fireEvent.press(screen.getByTestId('capture-watched-app-settings-com.example.bank'));
    await waitFor(() => {
      expect(openAppSpy).toHaveBeenCalledWith('com.example.bank');
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('shows SYSTEM_SETTINGS_OPEN_FAILED inline with Details when opening Pharsi notification settings fails', async () => {
    const env = makeEnv(makeView({ ownPermissionStatus: 'denied' }));
    jest
      .spyOn(notificationScheduler, 'openSettings')
      .mockResolvedValue(err(platformFailure(IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED)));

    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-open-notifications-settings-button')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('capture-open-notifications-settings-button'));

    const card = screen.getByTestId('capture-notifications-status');
    await waitFor(() => {
      expect(within(card).getByTestId('error-notice')).toBeTruthy();
    });
    expect(
      within(card).getByText(getIncidentPresenter(IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED).title),
    ).toBeTruthy();
    expect(within(card).getByText(/Code SYSTEM_SETTINGS_OPEN_FAILED/)).toBeTruthy();

    await fireEvent.press(within(card).getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(
      within(screen.getByTestId('incident-code-chip')).getByText('SYSTEM_SETTINGS_OPEN_FAILED'),
    ).toBeTruthy();
  });

  it('shows SYSTEM_SETTINGS_OPEN_FAILED inline when opening notification access fails', async () => {
    const env = makeEnv(makeView({ notificationAccessGranted: false }));
    const openAccessSpy = jest
      .spyOn(messageCapture, 'openNotificationAccessSettings')
      .mockImplementation(() => {
        throw new Error('cannot open access settings');
      });

    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-open-access-button')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('capture-open-access-button'));
    const card = screen.getByTestId('capture-access-status');
    await waitFor(() => {
      expect(within(card).getByTestId('error-notice')).toBeTruthy();
    });
    expect(openAccessSpy).toHaveBeenCalledTimes(1);
    expect(within(card).getByText(/Code SYSTEM_SETTINGS_OPEN_FAILED/)).toBeTruthy();
    expect(within(card).queryByTestId('error-notice-retry')).toBeNull();
  });

  it('shows a screen-level SYSTEM_SETTINGS_OPEN_FAILED notice with Details when opening app settings fails', async () => {
    const installed: readonly InstalledAppInfo[] = [
      { packageName: 'com.example.bank', label: 'Example Bank' },
    ];
    const env = makeEnv(makeView({ config: { sourcePackages: ['com.example.bank'] } }), installed);
    const openAppSpy = jest
      .spyOn(messageCapture, 'openAppNotificationSettings')
      .mockImplementation(() => {
        throw new Error('cannot open app settings');
      });

    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-watched-app-settings-com.example.bank')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('capture-watched-app-settings-com.example.bank'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(openAppSpy).toHaveBeenCalledWith('com.example.bank');
    expect(
      screen.getByText(getIncidentPresenter(IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED).title),
    ).toBeTruthy();
    expect(screen.getByText(/Code SYSTEM_SETTINGS_OPEN_FAILED/)).toBeTruthy();

    const logs = await env.harness.logger.readLogs();
    const incidents = logs.incidents.filter(
      (incident) => incident.code === IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED,
    );
    expect(incidents).toHaveLength(1);
    expect(incidents[0]?.operation).toBe('notification.settings.open');
    expect(incidents[0]?.context).toMatchObject({
      source: 'capture',
      trigger: 'mutation',
      phase: 'navigate',
      reason: 'unavailable',
    });

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
  });

  it('shows none count, empty watched state, and Choose apps navigates to the picker', async () => {
    const env = makeEnv();
    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-apps-card')).toBeTruthy();
    });
    expect(screen.getByTestId('capture-apps-count').props.children).toBe(en.capture.appsNone);
    expect(screen.queryByTestId('capture-watched-apps')).toBeNull();
    await fireEvent.press(screen.getByTestId('capture-choose-apps-button'));
    expect(mockPush).toHaveBeenCalledWith('/settings/capture/apps');
  });

  it('shows one-watched-app copy and ordered installed then missing watched rows', async () => {
    const installed: readonly InstalledAppInfo[] = [
      { packageName: 'com.example.z', label: 'Zeta Pay' },
      { packageName: 'com.example.b', label: 'Alpha Bank' },
      { packageName: 'com.example.a', label: 'alpha bank' },
    ];
    const oneEnv = makeEnv(makeView({ config: { sourcePackages: ['com.example.a'] } }), installed);
    const oneView = await renderWithProviders(<CaptureSettingsScreen />, {
      harness: oneEnv.harness,
    });
    await waitFor(() => {
      expect(screen.getByTestId('capture-apps-count').props.children).toBe(en.capture.appsCountOne);
    });
    expect(screen.getByTestId('capture-watched-apps')).toBeTruthy();
    await oneView.unmount();

    const env = makeEnv(
      makeView({
        config: {
          sourcePackages: [
            'com.example.z',
            'com.example.missingB',
            'com.example.a',
            'com.example.missingA',
            'com.example.b',
          ],
        },
      }),
      installed,
    );
    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-apps-count').props.children).toBe('5 apps watched');
    });
    const rows = screen.getAllByTestId(/^capture-watched-app-row-/);
    expect(rows.map((row) => String(row.props.testID))).toEqual([
      'capture-watched-app-row-com.example.a',
      'capture-watched-app-row-com.example.b',
      'capture-watched-app-row-com.example.z',
      'capture-watched-app-row-com.example.missingA',
      'capture-watched-app-row-com.example.missingB',
    ]);

    const missingRow = screen.getByTestId('capture-watched-app-row-com.example.missingA');
    expect(within(missingRow).getByText('com.example.missingA')).toBeTruthy();
    expect(within(missingRow).getByText(en.capture.notInstalled)).toBeTruthy();
    expect(
      within(missingRow).queryByTestId('capture-watched-app-settings-com.example.missingA'),
    ).toBeNull();
    expect(screen.getByTestId('capture-watched-app-settings-com.example.a')).toBeTruthy();

    const installedRow = screen.getByTestId('capture-watched-app-row-com.example.a');
    expect(within(installedRow).getByText('alpha bank')).toBeTruthy();
  });

  it('removes a missing source with the remaining packages, guards double presses, and invalidates', async () => {
    const installed: readonly InstalledAppInfo[] = [
      { packageName: 'com.example.bank', label: 'Example Bank' },
    ];
    const env = makeEnv(
      makeView({
        config: { sourcePackages: ['com.example.bank', 'com.example.missing'] },
      }),
      installed,
    );
    const deferred = createDeferred<ServiceResult<CaptureConfig>>();
    env.saveWatchedApps.mockImplementationOnce(() => deferred.promise);

    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-remove-missing-source-com.example.missing')).toBeTruthy();
    });
    const callsBefore = env.getSettingsView.mock.calls.length;
    const removeButton = screen.getByTestId('capture-remove-missing-source-com.example.missing');
    await fireEvent.press(removeButton);
    expect(env.saveWatchedApps).toHaveBeenCalledWith({
      packageNames: ['com.example.bank'],
      source: 'capture',
      trigger: 'mutation',
    });
    expect(
      screen.getByTestId('capture-remove-missing-source-com.example.missing').props
        .accessibilityState,
    ).toMatchObject({ disabled: true, busy: true });
    await fireEvent.press(screen.getByTestId('capture-remove-missing-source-com.example.missing'));
    expect(env.saveWatchedApps).toHaveBeenCalledTimes(1);
    expect(
      screen.getByTestId('capture-watched-app-settings-com.example.bank').props.accessibilityState,
    ).toMatchObject({ disabled: true });

    await act(() => {
      deferred.resolve(ok({ sourcePackages: ['com.example.bank'] }));
    });
    await waitFor(() => {
      expect(env.getSettingsView.mock.calls.length).toBeGreaterThan(callsBefore);
    });
    expect(
      screen.getByTestId('capture-remove-missing-source-com.example.missing').props
        .accessibilityState,
    ).toMatchObject({ disabled: false, busy: false });
  });

  it('shows CAPTURE_SYNC_FAILED with Retry calling syncConfig, keeps notice on retry failure, and clears on success', async () => {
    const installed: readonly InstalledAppInfo[] = [
      { packageName: 'com.example.bank', label: 'Example Bank' },
    ];
    const env = makeEnv(
      makeView({
        config: { sourcePackages: ['com.example.bank', 'com.example.missing'] },
      }),
      installed,
    );
    const saveFailure = makeAppFailure({
      code: IncidentCode.CAPTURE_SYNC_FAILED,
      operation: 'capture.saveWatchedApps',
      incidentId: '22222222-2222-4222-8222-222222222222',
      summary: getIncidentTechnicalSummary(IncidentCode.CAPTURE_SYNC_FAILED),
    });
    env.saveWatchedApps.mockResolvedValueOnce(err(saveFailure));
    const retryFailure = makeAppFailure({
      code: IncidentCode.CAPTURE_SYNC_FAILED,
      operation: 'capture.syncConfig',
      incidentId: '33333333-3333-4333-8333-333333333333',
      summary: getIncidentTechnicalSummary(IncidentCode.CAPTURE_SYNC_FAILED),
    });
    env.syncConfig
      .mockResolvedValueOnce(err(retryFailure))
      .mockResolvedValueOnce(ok({ sourcePackages: ['com.example.bank'] }));

    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-remove-missing-source-com.example.missing')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('capture-remove-missing-source-com.example.missing'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(
      screen.getByText(getIncidentPresenter(IncidentCode.CAPTURE_SYNC_FAILED).title),
    ).toBeTruthy();
    expect(screen.getByText(/Code CAPTURE_SYNC_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('error-notice-retry')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(env.syncConfig).toHaveBeenCalledWith({
        source: 'capture',
        trigger: 'user_retry',
      });
    });
    await waitFor(() => {
      expect(screen.getByText(/Code CAPTURE_SYNC_FAILED/)).toBeTruthy();
    });
    expect(screen.getByTestId('error-notice-retry')).toBeTruthy();

    const callsBefore = env.getSettingsView.mock.calls.length;
    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(screen.queryByTestId('error-notice')).toBeNull();
    });
    expect(env.syncConfig).toHaveBeenCalledTimes(2);
    await waitFor(() => {
      expect(env.getSettingsView.mock.calls.length).toBeGreaterThan(callsBefore);
    });
  });

  it('shows a fallback ErrorNotice with Details for a validation failure when removing a source', async () => {
    const installed: readonly InstalledAppInfo[] = [
      { packageName: 'com.example.bank', label: 'Example Bank' },
    ];
    const env = makeEnv(
      makeView({
        config: { sourcePackages: ['com.example.bank', 'com.example.missing'] },
      }),
      installed,
    );
    env.saveWatchedApps.mockResolvedValueOnce(
      err({ kind: 'validation', code: 'source_invalid', field: 'sourcePackage' }),
    );

    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-remove-missing-source-com.example.missing')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('capture-remove-missing-source-com.example.missing'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(en.incident.unknownTitle)).toBeTruthy();
    expect(screen.queryByTestId('error-notice-retry')).toBeNull();
  });

  it('refreshes capture status on pathname focus and AppState active', async () => {
    const env = makeEnv();
    const appStateHandlers: ((state: AppStateStatus) => void)[] = [];
    const addSpy = jest.spyOn(AppState, 'addEventListener').mockImplementation((type, handler) => {
      if (type === 'change') appStateHandlers.push(handler);
      return { remove: jest.fn() };
    });

    await renderWithProviders(<CaptureSettingsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-intro-card')).toBeTruthy();
    });
    const initialCalls = env.getSettingsView.mock.calls.length;

    await act(() => {
      setMockPathname('/settings');
    });
    expect(env.getSettingsView.mock.calls.length).toBe(initialCalls);
    await act(() => {
      setMockPathname('/settings/capture');
    });
    await waitFor(() => {
      expect(env.getSettingsView.mock.calls.length).toBeGreaterThan(initialCalls);
    });

    const afterFocus = env.getSettingsView.mock.calls.length;
    await act(() => {
      for (const handler of [...appStateHandlers]) handler('active');
    });
    await waitFor(() => {
      expect(env.getSettingsView.mock.calls.length).toBeGreaterThan(afterFocus);
    });
    addSpy.mockRestore();
  });
});
