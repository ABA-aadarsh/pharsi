import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { en, formatCopy } from '@/copy/en';
import { getIncidentPresenter } from '@/copy/presenters';
import type { CaptureConfig } from '@/domain/capture';
import { IncidentCode, validationError } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { clearAppIconCache } from '@/features/capture/AppIcon';
import { CaptureAppsScreen } from '@/features/capture/CaptureAppsScreen';
import type { InstalledAppInfo } from '@/platform/message-capture';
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

interface CaptureAppsEnv {
  readonly harness: FakeRuntimeHarness;
  readonly listInstalledApps: jest.Mock<
    Promise<ServiceResult<readonly InstalledAppInfo[]>>,
    [ReadCaptureOptions?]
  >;
  readonly getSettingsView: jest.Mock<
    Promise<ServiceResult<CaptureSettingsView>>,
    [ReadCaptureOptions?]
  >;
  readonly saveWatchedApps: jest.Mock<
    Promise<ServiceResult<CaptureConfig>>,
    [SaveWatchedAppsInput]
  >;
  readonly getAppIcon: jest.Mock<
    Promise<ServiceResult<string | null>>,
    [string, ReadCaptureOptions?]
  >;
}

interface CaptureAppsEnvOptions {
  readonly apps?: readonly InstalledAppInfo[];
  readonly savedSources?: readonly string[];
  readonly getAppIcon?: (packageName: string) => Promise<ServiceResult<string | null>>;
}

function makeEnv(options: CaptureAppsEnvOptions = {}): CaptureAppsEnv {
  const settingsView: CaptureSettingsView = {
    config: { sourcePackages: options.savedSources ?? [] },
    notificationAccessGranted: true,
    pharsiNotificationsEnabled: true,
    ownPermissionStatus: 'granted',
  };
  const apps = options.apps ?? [];
  const listInstalledApps = jest.fn<
    Promise<ServiceResult<readonly InstalledAppInfo[]>>,
    [ReadCaptureOptions?]
  >(() => Promise.resolve(ok(apps)));
  const getSettingsView = jest.fn<
    Promise<ServiceResult<CaptureSettingsView>>,
    [ReadCaptureOptions?]
  >(() => Promise.resolve(ok(settingsView)));
  const saveWatchedApps = jest.fn<Promise<ServiceResult<CaptureConfig>>, [SaveWatchedAppsInput]>(
    (input) => Promise.resolve(ok({ sourcePackages: [...input.packageNames].sort() })),
  );
  const getAppIcon = jest.fn<Promise<ServiceResult<string | null>>, [string, ReadCaptureOptions?]>(
    (packageName) =>
      options.getAppIcon !== undefined
        ? options.getAppIcon(packageName)
        : Promise.resolve(ok(null)),
  );
  const harness = createFakeRuntime({
    overrides: {
      capture: {
        listInstalledApps,
        getSettingsView,
        saveWatchedApps,
        getAppIcon,
      },
    },
  });
  return { harness, listInstalledApps, getSettingsView, saveWatchedApps, getAppIcon };
}

const BANK: InstalledAppInfo = { packageName: 'com.example.bank', label: 'Example Bank' };
const WALLET: InstalledAppInfo = { packageName: 'com.example.wallet', label: 'Example Wallet' };
const ALPHA: InstalledAppInfo = { packageName: 'com.example.alpha', label: 'Alpha Pay' };

async function renderLoaded(env: CaptureAppsEnv): Promise<void> {
  await renderWithProviders(<CaptureAppsScreen />, { harness: env.harness });
  await waitFor(() => {
    expect(screen.getByTestId('capture-apps-search')).toBeTruthy();
  });
  await waitFor(() => {
    expect(screen.queryByTestId('capture-apps-loading')).toBeNull();
  });
}

describe('CaptureAppsScreen', () => {
  beforeEach(() => {
    mockBack.mockClear();
    mockPush.mockClear();
    mockReplace.mockClear();
    mockNavigate.mockClear();
    clearAppIconCache();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows skeleton rows while loading, then installed apps sorted by label then package and excludes own package', async () => {
    const apps: readonly InstalledAppInfo[] = [
      { packageName: 'com.z.bank', label: 'Zeta Bank' },
      { packageName: 'com.b.bank', label: 'Alpha Bank' },
      { packageName: 'com.a.bank', label: 'alpha bank' },
      { packageName: 'com.pharsi.app', label: 'Pharsi' },
    ];
    const deferred = createDeferred<ServiceResult<readonly InstalledAppInfo[]>>();
    const env = makeEnv({ apps });
    env.listInstalledApps.mockImplementationOnce(() => deferred.promise);

    await renderWithProviders(<CaptureAppsScreen />, { harness: env.harness });

    expect(screen.getByTestId('capture-apps-screen')).toBeTruthy();
    expect(styleOf(screen.getByTestId('capture-apps-screen')).paddingTop).toBe(24);
    expect(screen.getByText(en.capture.apps.title)).toBeTruthy();
    expect(screen.getByTestId('capture-apps-back-button')).toBeTruthy();
    expect(screen.getByTestId('capture-apps-guidance')).toBeTruthy();
    expect(screen.getByText(en.capture.apps.guidance)).toBeTruthy();
    const search = screen.getByTestId('capture-apps-search');
    expect(search.props.placeholder).toBe(en.capture.apps.searchPlaceholder);
    expect(search.props.accessibilityLabel).toBe(en.capture.apps.searchA11y);
    const loading = screen.getByTestId('capture-apps-loading');
    expect(loading.props.accessibilityLabel).toBe(en.capture.apps.loadingA11y);
    expect(screen.getByTestId('capture-apps-save-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.queryAllByTestId(/^capture-app-row-/)).toHaveLength(0);

    await act(() => {
      deferred.resolve(ok(apps));
    });

    await waitFor(() => {
      expect(screen.getAllByTestId(/^capture-app-row-/)).toHaveLength(3);
    });
    expect(screen.queryByTestId('capture-apps-loading')).toBeNull();
    expect(env.listInstalledApps).toHaveBeenCalledWith({
      source: 'capture',
      trigger: 'screen_load',
    });
    expect(env.getSettingsView).toHaveBeenCalledWith({
      source: 'capture',
      trigger: 'screen_load',
    });
    const rows = screen.getAllByTestId(/^capture-app-row-/);
    expect(rows.map((row) => String(row.props.testID))).toEqual([
      'capture-app-row-com.a.bank',
      'capture-app-row-com.b.bank',
      'capture-app-row-com.z.bank',
    ]);
    expect(screen.queryByTestId('capture-app-row-com.pharsi.app')).toBeNull();
    expect(screen.getByTestId('capture-apps-save-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('filters labels case-insensitively with trimmed input and never searches package names', async () => {
    const env = makeEnv({
      apps: [BANK, { packageName: 'com.secret.zzz', label: 'Bank One' }, WALLET],
    });
    await renderLoaded(env);
    await waitFor(() => {
      expect(screen.getAllByTestId(/^capture-app-row-/)).toHaveLength(3);
    });

    const search = screen.getByTestId('capture-apps-search');
    await fireEvent.changeText(search, '  EXAMPLE  ');
    expect(screen.getByTestId('capture-app-row-com.example.bank')).toBeTruthy();
    expect(screen.getByTestId('capture-app-row-com.example.wallet')).toBeTruthy();
    expect(screen.queryByTestId('capture-app-row-com.secret.zzz')).toBeNull();

    await fireEvent.changeText(search, '   ');
    expect(screen.getAllByTestId(/^capture-app-row-/)).toHaveLength(3);

    await fireEvent.changeText(search, 'secret');
    expect(screen.queryAllByTestId(/^capture-app-row-/)).toHaveLength(0);
    const empty = screen.getByTestId('capture-apps-empty');
    expect(within(empty).getByText(en.capture.apps.emptyTitle)).toBeTruthy();
    expect(within(empty).getByText(en.capture.apps.emptyBody)).toBeTruthy();
    expect(screen.getByTestId('capture-apps-save-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('shows the empty state with guidance and search when no apps are installed', async () => {
    const env = makeEnv({ apps: [], savedSources: [] });
    await renderLoaded(env);
    await waitFor(() => {
      expect(screen.getByTestId('capture-apps-empty')).toBeTruthy();
    });
    expect(screen.getByTestId('capture-apps-guidance')).toBeTruthy();
    expect(screen.getByTestId('capture-apps-search')).toBeTruthy();
    expect(screen.getByText(en.capture.apps.emptyTitle)).toBeTruthy();
    expect(screen.getByText(en.capture.apps.emptyBody)).toBeTruthy();
  });

  it('renders icon data URIs, falls back to a letter tile on null or failure, and caches icons across mounts', async () => {
    const env = makeEnv({
      apps: [
        { packageName: 'com.example.one', label: 'Alpha One' },
        { packageName: 'com.example.two', label: 'Beta Two' },
        { packageName: 'com.example.three', label: 'Gamma Three' },
        { packageName: 'com.pharsi.app', label: 'Pharsi' },
      ],
      savedSources: [],
      getAppIcon: (packageName) => {
        if (packageName === 'com.example.one') return Promise.resolve(ok('QUJDRA=='));
        if (packageName === 'com.example.two') return Promise.resolve(ok(null));
        return Promise.reject(new Error('icon failed'));
      },
    });

    const first = await renderWithProviders(<CaptureAppsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('capture-app-icon-image-com.example.one')).toBeTruthy();
    });
    const image = screen.getByTestId('capture-app-icon-image-com.example.one');
    expect(image.props.source).toEqual({ uri: 'data:image/png;base64,QUJDRA==' });
    const imageStyle = styleOf(image);
    expect(imageStyle.width).toBe(36);
    expect(imageStyle.height).toBe(36);

    await waitFor(() => {
      expect(screen.getByTestId('capture-app-icon-fallback-com.example.two')).toBeTruthy();
      expect(screen.getByTestId('capture-app-icon-fallback-com.example.three')).toBeTruthy();
    });
    expect(
      within(screen.getByTestId('capture-app-icon-fallback-com.example.two')).getByText('B'),
    ).toBeTruthy();
    expect(
      within(screen.getByTestId('capture-app-icon-fallback-com.example.three')).getByText('G'),
    ).toBeTruthy();
    expect(env.getAppIcon).toHaveBeenCalledTimes(3);
    expect(env.getAppIcon).not.toHaveBeenCalledWith('com.pharsi.app', expect.anything());

    const callsAfterFirst = env.getAppIcon.mock.calls.length;
    await first.unmount();
    await renderWithProviders(<CaptureAppsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getAllByTestId(/^capture-app-row-/)).toHaveLength(3);
    });
    expect(screen.getByTestId('capture-app-icon-image-com.example.one')).toBeTruthy();
    expect(
      within(screen.getByTestId('capture-app-icon-fallback-com.example.two')).getByText('B'),
    ).toBeTruthy();
    expect(env.getAppIcon.mock.calls.length).toBe(callsAfterFirst);
  });

  it('exposes one accessible switch control per row with checked state and toggles on row press', async () => {
    const env = makeEnv({ apps: [BANK, WALLET], savedSources: ['com.example.bank'] });
    await renderLoaded(env);
    await waitFor(() => {
      expect(screen.getAllByTestId(/^capture-app-row-/)).toHaveLength(2);
    });

    const bankRow = screen.getByTestId('capture-app-row-com.example.bank');
    const walletRow = screen.getByTestId('capture-app-row-com.example.wallet');
    expect(bankRow.props.accessibilityRole).toBe('switch');
    expect(bankRow.props.accessibilityLabel).toBe(
      formatCopy(en.capture.apps.watchA11y, { app: 'Example Bank' }),
    );
    expect(bankRow.props.accessibilityState).toMatchObject({ checked: true });
    expect(walletRow.props.accessibilityState).toMatchObject({ checked: false });
    const switches = screen.getAllByRole('switch');
    expect(switches).toHaveLength(2);

    const bankSwitch = screen.getByTestId('capture-app-switch-com.example.bank');
    expect(bankSwitch.props.value).toBe(true);
    expect(bankSwitch.props.accessible).toBe(false);
    expect(bankSwitch.props.importantForAccessibility).toBe('no');
    expect(bankSwitch.props.pointerEvents).toBe('none');

    const saveButton = screen.getByTestId('capture-apps-save-button');
    expect(saveButton.props.accessibilityState).toMatchObject({ disabled: true });

    await fireEvent.press(walletRow);
    expect(
      screen.getByTestId('capture-app-row-com.example.wallet').props.accessibilityState,
    ).toMatchObject({ checked: true });
    expect(screen.getByTestId('capture-app-switch-com.example.wallet').props.value).toBe(true);
    expect(screen.getByTestId('capture-apps-save-button').props.accessibilityState).toMatchObject({
      disabled: false,
    });

    await fireEvent(
      screen.getByTestId('capture-app-switch-com.example.wallet'),
      'valueChange',
      false,
    );
    expect(
      screen.getByTestId('capture-app-row-com.example.wallet').props.accessibilityState,
    ).toMatchObject({ checked: false });
    expect(screen.getByTestId('capture-apps-save-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });

    await fireEvent.press(screen.getByTestId('capture-app-row-com.example.wallet'));
    expect(
      screen.getByTestId('capture-app-row-com.example.wallet').props.accessibilityState,
    ).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByTestId('capture-app-row-com.example.wallet'));
    expect(
      screen.getByTestId('capture-app-row-com.example.wallet').props.accessibilityState,
    ).toMatchObject({ checked: false });
    expect(screen.getByTestId('capture-apps-save-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('saves sorted selected packages with loading guard, invalidates, shows the toast without mascot, and goes back', async () => {
    const env = makeEnv({ apps: [BANK, WALLET, ALPHA], savedSources: ['com.example.bank'] });
    const deferred = createDeferred<ServiceResult<CaptureConfig>>();
    env.saveWatchedApps.mockImplementationOnce(() => deferred.promise);
    await renderLoaded(env);
    await waitFor(() => {
      expect(screen.getAllByTestId(/^capture-app-row-/)).toHaveLength(3);
    });

    await fireEvent.press(screen.getByTestId('capture-app-row-com.example.wallet'));
    await fireEvent.press(screen.getByTestId('capture-app-row-com.example.alpha'));
    const saveButton = screen.getByTestId('capture-apps-save-button');
    expect(saveButton.props.accessibilityState).toMatchObject({ disabled: false });

    await fireEvent.press(saveButton);
    expect(env.saveWatchedApps).toHaveBeenCalledWith({
      packageNames: ['com.example.alpha', 'com.example.bank', 'com.example.wallet'],
      source: 'capture',
      trigger: 'mutation',
    });
    expect(screen.getByTestId('capture-apps-save-button').props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    expect(screen.getByText(en.common.saving)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('capture-apps-save-button'));
    expect(env.saveWatchedApps).toHaveBeenCalledTimes(1);

    const listCallsBefore = env.listInstalledApps.mock.calls.length;
    await act(() => {
      deferred.resolve(
        ok({ sourcePackages: ['com.example.alpha', 'com.example.bank', 'com.example.wallet'] }),
      );
    });

    await waitFor(() => {
      expect(screen.getByText(en.capture.appsSavedToast)).toBeTruthy();
    });
    expect(screen.queryByTestId('toast-mascot', { includeHiddenElements: true })).toBeNull();
    expect(mockBack).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(env.listInstalledApps.mock.calls.length).toBeGreaterThan(listCallsBefore);
    });
  });

  it('keeps selection and shows an ErrorNotice in the footer on technical save failure without navigating', async () => {
    const env = makeEnv({ apps: [BANK, WALLET], savedSources: ['com.example.bank'] });
    const failure = makeAppFailure({
      code: IncidentCode.CAPTURE_SYNC_FAILED,
      operation: 'capture.saveWatchedApps',
      incidentId: '44444444-4444-4444-8444-444444444444',
    });
    env.saveWatchedApps.mockResolvedValueOnce(err(failure));
    await renderLoaded(env);
    await waitFor(() => {
      expect(screen.getAllByTestId(/^capture-app-row-/)).toHaveLength(2);
    });

    await fireEvent.press(screen.getByTestId('capture-app-row-com.example.wallet'));
    await fireEvent.press(screen.getByTestId('capture-apps-save-button'));

    const footer = screen.getByTestId('capture-apps-footer');
    await waitFor(() => {
      expect(within(footer).getByTestId('error-notice')).toBeTruthy();
    });
    expect(
      within(footer).getByText(getIncidentPresenter(IncidentCode.CAPTURE_SYNC_FAILED).title),
    ).toBeTruthy();
    expect(within(footer).getByText(/Code CAPTURE_SYNC_FAILED/)).toBeTruthy();
    expect(within(footer).getByText(en.capture.apps.save)).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(
      screen.getByTestId('capture-app-row-com.example.wallet').props.accessibilityState,
    ).toMatchObject({ checked: true });
    expect(screen.getByTestId('capture-app-switch-com.example.wallet').props.value).toBe(true);
    expect(screen.getByTestId('capture-apps-save-button').props.accessibilityState).toMatchObject({
      busy: false,
      disabled: false,
    });
  });

  it('keeps selection and shows a fallback ErrorNotice on validation save failure without navigating', async () => {
    const env = makeEnv({ apps: [BANK, WALLET], savedSources: ['com.example.bank'] });
    env.saveWatchedApps.mockResolvedValueOnce(
      err(validationError('source_invalid', { field: 'sourcePackage' })),
    );
    await renderLoaded(env);
    await waitFor(() => {
      expect(screen.getAllByTestId(/^capture-app-row-/)).toHaveLength(2);
    });

    await fireEvent.press(screen.getByTestId('capture-app-row-com.example.wallet'));
    await fireEvent.press(screen.getByTestId('capture-apps-save-button'));

    const footer = screen.getByTestId('capture-apps-footer');
    await waitFor(() => {
      expect(within(footer).getByTestId('error-notice')).toBeTruthy();
    });
    expect(within(footer).getByText(en.incident.unknownTitle)).toBeTruthy();
    expect(within(footer).queryByText(/Code /)).toBeNull();
    expect(mockBack).not.toHaveBeenCalled();
    expect(
      screen.getByTestId('capture-app-row-com.example.wallet').props.accessibilityState,
    ).toMatchObject({ checked: true });
  });

  it('discards unsaved toggles silently when Back is pressed', async () => {
    const env = makeEnv({ apps: [BANK, WALLET], savedSources: ['com.example.bank'] });
    await renderLoaded(env);
    await waitFor(() => {
      expect(screen.getAllByTestId(/^capture-app-row-/)).toHaveLength(2);
    });
    await fireEvent.press(screen.getByTestId('capture-app-row-com.example.wallet'));
    await fireEvent.press(screen.getByTestId('capture-apps-back-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(env.saveWatchedApps).not.toHaveBeenCalled();
  });

  it('shows an ErrorState with Retry and Details on load failure, then loads rows on retry', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.CAPTURE_APPS_LIST_FAILED,
      operation: 'capture.listInstalledApps',
      incidentId: '55555555-5555-4555-8555-555555555555',
    });
    const env = makeEnv({ apps: [BANK] });
    env.listInstalledApps.mockResolvedValueOnce(err(failure));

    await renderWithProviders(<CaptureAppsScreen />, { harness: env.harness });
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    expect(screen.getByText(en.errorState.title)).toBeTruthy();
    expect(screen.getByText(/Code CAPTURE_APPS_LIST_FAILED/)).toBeTruthy();
    expect(
      screen.getByText(getIncidentPresenter(IncidentCode.CAPTURE_APPS_LIST_FAILED).body),
    ).toBeTruthy();
    expect(screen.getByTestId('capture-apps-save-button').props.accessibilityState).toMatchObject({
      disabled: true,
    });

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });

    const callsBefore = env.listInstalledApps.mock.calls.length;
    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(screen.getByTestId('capture-app-row-com.example.bank')).toBeTruthy();
    });
    expect(env.listInstalledApps.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it('does not show missing installed saved sources and drops them on save', async () => {
    const env = makeEnv({
      apps: [BANK, WALLET],
      savedSources: ['com.example.bank', 'com.example.missing'],
    });
    await renderLoaded(env);
    await waitFor(() => {
      expect(screen.getAllByTestId(/^capture-app-row-/)).toHaveLength(2);
    });
    expect(screen.queryByTestId('capture-app-row-com.example.missing')).toBeNull();
    expect(screen.queryByText('com.example.missing')).toBeNull();
    expect(
      screen.getByTestId('capture-app-row-com.example.bank').props.accessibilityState,
    ).toMatchObject({ checked: true });

    await fireEvent.press(screen.getByTestId('capture-app-row-com.example.wallet'));
    await fireEvent.press(screen.getByTestId('capture-apps-save-button'));
    await waitFor(() => {
      expect(env.saveWatchedApps).toHaveBeenCalledWith({
        packageNames: ['com.example.bank', 'com.example.wallet'],
        source: 'capture',
        trigger: 'mutation',
      });
    });
  });

  it('keeps rows tall with two-line labels and pins the footer outside the scroll area', async () => {
    const env = makeEnv({ apps: [BANK], savedSources: [] });
    await renderLoaded(env);
    await waitFor(() => {
      expect(screen.getByTestId('capture-app-row-com.example.bank')).toBeTruthy();
    });
    const row = screen.getByTestId('capture-app-row-com.example.bank');
    const rowStyle = styleOf(row);
    expect(rowStyle.minHeight).toBe(64);
    expect(rowStyle.height).toBeUndefined();
    const label = within(row).getByText('Example Bank');
    expect(label.props.numberOfLines).toBe(2);

    const scroll = screen.getByTestId('capture-apps-scroll');
    const footer = screen.getByTestId('capture-apps-footer');
    expect(within(scroll).queryByTestId('capture-apps-footer')).toBeNull();
    expect(within(footer).getByTestId('capture-apps-save-button')).toBeTruthy();

    const scrollStyle = StyleSheet.flatten(
      scroll.props.contentContainerStyle as StyleProp<ViewStyle>,
    );
    expect(scrollStyle).toMatchObject({
      paddingHorizontal: 20,
    });
  });
});
