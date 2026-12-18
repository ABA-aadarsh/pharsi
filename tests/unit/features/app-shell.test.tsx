import { IncidentCode, cancelled } from '@/domain/errors';
import * as mockReact from 'react';
import * as mockReactNative from 'react-native';
import { Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { err, ok } from '@/domain/result';
import type { AppBootstrapper, BootstrapOutcome, BootstrappedApp } from '@/services/app-bootstrap';
import type { ReminderResponseOutcome } from '@/services/reminder-service';
import type { ServiceResult } from '@/services/results';
import type { RestoreService } from '@/services/restore-service';
import { RootGate } from '@/features/app-shell/RootGate';
import { resolveGateRoute } from '@/features/app-shell/gate';
import {
  useAppBootstrap,
  type AppBootstrapPhase,
  type UseAppBootstrapDeps,
  type UseAppBootstrapResult,
} from '@/features/app-shell/useAppBootstrap';
import { useNotificationResponses } from '@/features/app-shell/useNotificationResponses';
import { useBootstrap } from '@/providers/bootstrap-context';
import type { BootstrapRuntime } from '@/providers/runtime-types';
import type { AppSettings } from '@/providers/bootstrap-context';
import IndexRoute from '../../../app/index';
import {
  TEST_METRICS,
  createFakeRuntime,
  createFakeSettings,
  makeAppFailure,
  renderWithProviders,
  type FakeRuntimeHarness,
} from '../../helpers/ui';

const mockRedirectHrefs: string[] = [];

jest.mock('expo-router', () => {
  const actual = jest.requireActual<Record<string, unknown>>('expo-router');
  function MockRedirect({ href }: { readonly href: string }) {
    mockRedirectHrefs.push(href);
    return mockReact.createElement(mockReactNative.Text, { testID: 'redirect' }, href);
  }
  return { ...actual, Redirect: MockRedirect };
});

function bootstrappedFrom(harness: FakeRuntimeHarness, settings: AppSettings): BootstrappedApp {
  return {
    ...harness.services,
    prepared: {
      connection: null as unknown as BootstrappedApp['prepared']['connection'],
      schemaVersion: 1,
      appliedMigrationTags: [],
      journalMode: 'wal',
      integrityCheck: 'quick_check',
      settings,
    },
  };
}

function makeBootstrapper(
  bootstrapOutcomes: BootstrapOutcome[],
  tryAgainOutcomes: BootstrapOutcome[],
): {
  readonly bootstrapper: AppBootstrapper;
  readonly bootstrap: jest.Mock;
  readonly tryAgain: jest.Mock;
} {
  let bootstrapIndex = 0;
  let retryIndex = 0;
  const bootstrap = jest.fn((): Promise<BootstrapOutcome> => {
    const outcome =
      bootstrapOutcomes[bootstrapIndex] ?? bootstrapOutcomes[bootstrapOutcomes.length - 1];
    bootstrapIndex += 1;
    if (outcome === undefined) return Promise.reject(new Error('missing bootstrap outcome'));
    return Promise.resolve(outcome);
  });
  const tryAgain = jest.fn((): Promise<BootstrapOutcome> => {
    const outcome = tryAgainOutcomes[retryIndex] ?? tryAgainOutcomes[tryAgainOutcomes.length - 1];
    retryIndex += 1;
    if (outcome === undefined) return Promise.reject(new Error('missing retry outcome'));
    return Promise.resolve(outcome);
  });
  const recoveryRestore: RestoreService = {
    pickAndValidateBackup: () => Promise.resolve(err(cancelled())),
    prepareRestoreFromPickedFile: () => Promise.resolve(err(cancelled())),
    applyRestore: () =>
      Promise.resolve({
        outcome: 'failed',
        failure: makeAppFailure({ code: IncidentCode.UNEXPECTED_ERROR }),
        recovery: { kind: 'unchanged' },
      }),
  };
  const recoveryDiagnostics = {
    listIncidents: () =>
      Promise.resolve(
        ok({
          incidents: [],
          totalIncidentCount: 0,
          logHealth: {
            writeStatus: 'ok' as const,
            readStatus: 'ok' as const,
            filesPresent: 0,
            unwrittenIncidents: 0,
            unreadableLines: 0,
          },
          logAvailable: true,
        }),
      ),
    exportDiagnostics: () =>
      Promise.resolve(
        ok({ outcome: 'saved' as const, fileName: 'pharsi-diagnostics-20261217-210000.json' }),
      ),
  };
  return {
    bootstrapper: {
      bootstrap,
      tryAgain,
      createRecoveryRestore: () => recoveryRestore,
      createRecoveryDiagnostics: () => recoveryDiagnostics,
    },
    bootstrap,
    tryAgain,
  };
}

function BootstrapHookProbe({ deps }: { readonly deps: UseAppBootstrapDeps }) {
  const { phase, retrying, retryBootstrap } = useAppBootstrap(deps);
  const label =
    phase.status === 'ready'
      ? `ready:${phase.runtime.settings.themeMode}`
      : phase.status === 'recovery'
        ? `recovery:${phase.failure.code}`
        : 'loading';
  return (
    <>
      <mockReactNative.Text testID="phase">{label}</mockReactNative.Text>
      <mockReactNative.Text testID="retrying">{retrying ? 'yes' : 'no'}</mockReactNative.Text>
      <mockReactNative.Pressable
        testID="retry"
        onPress={() => {
          retryBootstrap();
        }}
      >
        <mockReactNative.Text>retry</mockReactNative.Text>
      </mockReactNative.Pressable>
    </>
  );
}

describe('gate route resolution', () => {
  it('routes incomplete onboarding to onboarding and completed to Today', () => {
    expect(resolveGateRoute(createFakeSettings())).toBe('/onboarding');
    expect(
      resolveGateRoute(createFakeSettings({ onboardingCompletedAt: '2026-12-17T15:30:00.000Z' })),
    ).toBe('/today');
  });

  it('root index redirects using settings state', async () => {
    mockRedirectHrefs.length = 0;
    const onboarding = await renderWithProviders(<IndexRoute />, {
      settings: { onboardingCompletedAt: null },
    });
    expect(screen.getByTestId('redirect').props.children).toBe('/onboarding');
    await onboarding.unmount();

    await renderWithProviders(<IndexRoute />, {
      settings: { onboardingCompletedAt: '2026-12-17T15:30:00.000Z' },
    });
    expect(screen.getByTestId('redirect').props.children).toBe('/today');
    expect(mockRedirectHrefs).toEqual(['/onboarding', '/today']);
  });
});

describe('useAppBootstrap', () => {
  async function renderHookWithDeps(deps: UseAppBootstrapDeps) {
    return render(
      <SafeAreaProvider initialMetrics={TEST_METRICS}>
        <BootstrapHookProbe deps={deps} />
      </SafeAreaProvider>,
    );
  }

  function makeDeps(
    harness: FakeRuntimeHarness,
    bootstrapper: AppBootstrapper,
    overrides: Partial<UseAppBootstrapDeps> = {},
  ): UseAppBootstrapDeps {
    return {
      clock: harness.clock,
      ids: harness.ids,
      appInfo: harness.runtime.appInfo,
      initLogger: () =>
        Promise.resolve({
          logger: harness.logger,
          logDegraded: false,
          getLogDegradedIncident: () => null,
        }),
      createBootstrapper: () => bootstrapper,
      ...overrides,
    };
  }

  it('bootstraps to ready, runs afterLoggerReady, and exposes runtime settings', async () => {
    const harness = createFakeRuntime({
      settings: { themeMode: 'dark', onboardingCompletedAt: '2026-12-17T15:30:00.000Z' },
    });
    const settings = harness.settings;
    const { bootstrapper } = makeBootstrapper([ok(bootstrappedFrom(harness, settings))], []);
    const afterLoggerReady = jest.fn(() => Promise.resolve());
    await renderHookWithDeps(makeDeps(harness, bootstrapper, { afterLoggerReady }));
    await waitFor(() => {
      expect(screen.getByTestId('phase').props.children).toBe('ready:dark');
    });
    expect(afterLoggerReady).toHaveBeenCalledTimes(1);
  });

  it('maps bootstrap failure to recovery and retries with double-tap guard', async () => {
    const harness = createFakeRuntime();
    const failure = makeAppFailure({ code: IncidentCode.DB_OPEN_FAILED, operation: 'app.startup' });
    const settings = createFakeSettings({ onboardingCompletedAt: '2026-12-17T15:30:00.000Z' });
    let resolveRetry: (outcome: BootstrapOutcome) => void = () => undefined;
    const retryPromise = new Promise<BootstrapOutcome>((resolve) => {
      resolveRetry = resolve;
    });
    const { bootstrapper, tryAgain } = makeBootstrapper([err(failure)], []);
    tryAgain.mockImplementationOnce(() => retryPromise);
    await renderHookWithDeps(makeDeps(harness, bootstrapper));
    await waitFor(() => {
      expect(screen.getByTestId('phase').props.children).toBe('recovery:DB_OPEN_FAILED');
    });

    const retryButton = screen.getByTestId('retry');
    await fireEvent.press(retryButton);
    await fireEvent.press(retryButton);
    expect(tryAgain).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByTestId('retrying').props.children).toBe('yes');
    });
    await act(() => {
      resolveRetry(ok(bootstrappedFrom(harness, settings)));
    });
    await waitFor(() => {
      expect(screen.getByTestId('phase').props.children).toBe('ready:system');
    });
    expect(screen.getByTestId('retrying').props.children).toBe('no');
  });

  it('keeps recovery with the new incident when retry fails again', async () => {
    const harness = createFakeRuntime();
    const firstFailure = makeAppFailure({
      code: IncidentCode.DB_OPEN_FAILED,
      incidentId: '11111111-1111-4111-8111-111111111111',
    });
    const secondFailure = makeAppFailure({
      code: IncidentCode.DB_INTEGRITY_CHECK_FAILED,
      incidentId: '22222222-2222-4222-8222-222222222222',
    });
    const { bootstrapper } = makeBootstrapper([err(firstFailure)], [err(secondFailure)]);
    await renderHookWithDeps(makeDeps(harness, bootstrapper));
    await waitFor(() => {
      expect(screen.getByTestId('phase').props.children).toBe('recovery:DB_OPEN_FAILED');
    });
    await fireEvent.press(screen.getByTestId('retry'));
    await waitFor(() => {
      expect(screen.getByTestId('phase').props.children).toBe('recovery:DB_INTEGRITY_CHECK_FAILED');
    });
  });

  it('logs ASSET_LOAD_FAILED once with operation font.load when fonts fail', async () => {
    const harness = createFakeRuntime();
    const settings = createFakeSettings();
    const { bootstrapper } = makeBootstrapper([ok(bootstrappedFrom(harness, settings))], []);
    const deps = makeDeps(harness, bootstrapper, { fontError: new Error('font missing') });
    await renderHookWithDeps(deps);
    await waitFor(() => {
      expect(screen.getByTestId('phase').props.children).toBe('ready:system');
    });
    await waitFor(async () => {
      const logs = await harness.logger.readLogs();
      expect(logs.incidents).toHaveLength(1);
    });
    const logs = await harness.logger.readLogs();
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.ASSET_LOAD_FAILED,
      operation: 'font.load',
    });
  });

  it('maps an unexpected initLogger rejection to a recovery state', async () => {
    const harness = createFakeRuntime();
    const { bootstrapper } = makeBootstrapper([], []);
    await renderHookWithDeps(
      makeDeps(harness, bootstrapper, {
        initLogger: () => Promise.reject(new Error('logger init exploded')),
      }),
    );
    await waitFor(() => {
      expect(screen.getByTestId('phase').props.children).toBe('recovery:UNEXPECTED_ERROR');
    });
  });

  it('completes a Recovery restore into a ready runtime with pending toast/notice and can enter Recovery again', async () => {
    const harness = createFakeRuntime();
    const failure = makeAppFailure({ code: IncidentCode.DB_OPEN_FAILED, operation: 'app.startup' });
    const { bootstrapper } = makeBootstrapper([err(failure)], []);
    const restored = createFakeRuntime({
      settings: {
        themeMode: 'dark',
        reminderEnabled: false,
        onboardingCompletedAt: '2029-12-31T10:00:00.000Z',
      },
    });
    const reminderFailure = makeAppFailure({
      code: IncidentCode.REMINDER_SCHEDULE_FAILED,
      operation: 'reminder.reconcile',
    });
    let captured: UseAppBootstrapResult | null = null;
    function ResultProbe({ deps }: { readonly deps: UseAppBootstrapDeps }) {
      const result = useAppBootstrap(deps);
      mockReact.useEffect(() => {
        captured = result;
      }, [result]);
      const label =
        result.phase.status === 'ready'
          ? `ready:${result.phase.runtime.settings.themeMode}`
          : result.phase.status === 'recovery'
            ? `recovery:${result.phase.failure.code}`
            : 'loading';
      return <mockReactNative.Text testID="phase">{label}</mockReactNative.Text>;
    }
    await render(
      <SafeAreaProvider initialMetrics={TEST_METRICS}>
        <ResultProbe deps={makeDeps(harness, bootstrapper)} />
      </SafeAreaProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('phase').props.children).toBe('recovery:DB_OPEN_FAILED');
    });
    const hookResult = captured as unknown as UseAppBootstrapResult;
    expect(hookResult.recoveryRestore).not.toBeNull();
    await act(() => {
      hookResult.completeRecoveryRestore({
        outcome: 'restored',
        container: restored.services,
        settings: restored.settings,
        reminder: err(reminderFailure),
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('phase').props.children).toBe('ready:dark');
    });
    const afterRestore = captured as unknown as UseAppBootstrapResult;
    expect(afterRestore.phase.status).toBe('ready');
    if (afterRestore.phase.status === 'ready') {
      expect(afterRestore.phase.runtime.container).toBe(restored.services);
      expect(afterRestore.phase.runtime.pendingToast).toEqual({
        message: en.restore.restoredToast,
        mascot: true,
      });
      expect(afterRestore.phase.runtime.pendingGlobalNotice?.code).toBe(
        IncidentCode.REMINDER_SCHEDULE_FAILED,
      );
    }
    const secondFailure = makeAppFailure({
      code: IncidentCode.DB_INTEGRITY_CHECK_FAILED,
      operation: 'app.startup',
    });
    await act(() => {
      hookResult.enterRecovery(secondFailure);
    });
    await waitFor(() => {
      expect(screen.getByTestId('phase').props.children).toBe('recovery:DB_INTEGRITY_CHECK_FAILED');
    });
  });

  it('ignores retry before the bootstrapper exists', async () => {
    const harness = createFakeRuntime();
    const { bootstrapper, tryAgain } = makeBootstrapper([], []);
    const never = new Promise<never>(() => undefined);
    await renderHookWithDeps(makeDeps(harness, bootstrapper, { initLogger: () => never }));
    expect(screen.getByTestId('phase').props.children).toBe('loading');
    await fireEvent.press(screen.getByTestId('retry'));
    expect(tryAgain).not.toHaveBeenCalled();
  });
});

describe('RootGate', () => {
  const recoveryFailure = makeAppFailure({
    code: IncidentCode.DB_MIGRATION_FAILED,
    operation: 'app.startup',
    incidentId: '66666666-6666-4666-8666-666666666666',
  });

  function basePhase(harness: FakeRuntimeHarness): AppBootstrapPhase {
    return {
      status: 'recovery',
      failure: recoveryFailure,
      base: {
        clock: harness.clock,
        ids: harness.ids,
        logger: harness.logger,
        appInfo: harness.runtime.appInfo,
        logDegraded: false,
      },
    };
  }

  async function renderGate(
    props: Omit<Parameters<typeof RootGate>[0], 'children'>,
    children = <Text>app navigator</Text>,
  ) {
    return render(
      <SafeAreaProvider initialMetrics={TEST_METRICS}>
        <RootGate {...props}>{children}</RootGate>
      </SafeAreaProvider>,
    );
  }

  it('shows the splash/loading background until fonts settle and bootstrap is done', async () => {
    const harness = createFakeRuntime();
    const view = await renderGate({
      fontsLoaded: false,
      fontsSettled: false,
      phase: { status: 'loading' },
      retrying: false,
      onRetryBootstrap: jest.fn(),
    });
    expect(screen.getByTestId('app-loading')).toBeTruthy();
    await view.unmount();

    const second = await renderGate({
      fontsLoaded: true,
      fontsSettled: true,
      phase: { status: 'loading' },
      retrying: false,
      onRetryBootstrap: jest.fn(),
    });
    expect(screen.getByTestId('app-loading')).toBeTruthy();
    await second.unmount();

    const third = await renderGate({
      fontsLoaded: false,
      fontsSettled: false,
      phase: { status: 'ready', runtime: harness.runtime },
      retrying: false,
      onRetryBootstrap: jest.fn(),
    });
    expect(screen.getByTestId('app-loading')).toBeTruthy();
    await third.unmount();
  });

  it('renders Recovery with Restore, Export diagnostics, Try again on bootstrap failure and retries bootstrap', async () => {
    const harness = createFakeRuntime();
    const onRetryBootstrap = jest.fn();
    const onRecoveryRestored = jest.fn();
    const recoveryRestore: RestoreService = {
      pickAndValidateBackup: () => Promise.resolve(err(cancelled())),
      prepareRestoreFromPickedFile: () => Promise.resolve(err(cancelled())),
      applyRestore: () =>
        Promise.resolve({
          outcome: 'failed',
          failure: makeAppFailure({ code: IncidentCode.UNEXPECTED_ERROR }),
          recovery: { kind: 'unchanged' },
        }),
    };
    await renderGate({
      fontsLoaded: true,
      fontsSettled: true,
      phase: basePhase(harness),
      retrying: false,
      onRetryBootstrap,
      recoveryRestore,
      recoveryDiagnostics: harness.services.diagnostics,
      onRecoveryRestored,
    });
    expect(screen.getByTestId('recovery-screen')).toBeTruthy();
    expect(screen.getByText(en.recovery.title)).toBeTruthy();
    expect(screen.getByText(en.recovery.body)).toBeTruthy();
    expect(screen.getByText(/Code DB_MIGRATION_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('recovery-restore-button')).toBeTruthy();
    expect(screen.getByText(en.recovery.restore)).toBeTruthy();
    expect(screen.getByTestId('recovery-export-diagnostics-button')).toBeTruthy();
    expect(screen.getByText(en.recovery.exportDiagnostics)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('recovery-export-diagnostics-button'));
    await waitFor(() => {
      expect(screen.getByText(en.diagnostics.exportedToast)).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('recovery-try-again-button'));
    expect(onRetryBootstrap).toHaveBeenCalledTimes(1);
  });

  it('renders the ready app with providers and theme from runtime settings', async () => {
    const harness = createFakeRuntime({
      settings: {
        themeMode: 'dark',
        onboardingCompletedAt: '2026-12-17T15:30:00.000Z',
      },
    });
    const runtime: BootstrapRuntime = harness.runtime;
    function ReadyProbe() {
      const context = useBootstrap();
      return (
        <Text testID="ready-probe">
          {`${context.settings.themeMode}|${context.services === runtime.container ? 'same' : 'different'}`}
        </Text>
      );
    }
    await renderGate(
      {
        fontsLoaded: true,
        fontsSettled: true,
        phase: { status: 'ready', runtime },
        retrying: false,
        onRetryBootstrap: jest.fn(),
      },
      <ReadyProbe />,
    );
    await waitFor(() => {
      expect(screen.getByTestId('ready-probe').props.children).toBe('dark|same');
    });
  });
});

describe('useNotificationResponses', () => {
  it('does nothing before enabled, consumes once, subscribes, and removes on unmount', async () => {
    const remove = jest.fn();
    const navigate = jest.fn();
    const consumeInitialNotificationResponse = jest.fn<
      Promise<ServiceResult<ReminderResponseOutcome>>,
      [(url: string) => void | Promise<void>]
    >(() => Promise.resolve(ok({ action: 'none' })));
    const subscribeToNotificationResponses = jest.fn<
      Promise<ServiceResult<{ remove(): void }>>,
      [(url: string) => void | Promise<void>, unknown]
    >(() => Promise.resolve(ok({ remove })));
    const harness = createFakeRuntime({
      overrides: {
        reminders: {
          consumeInitialNotificationResponse,
          subscribeToNotificationResponses,
        },
      },
    });
    let capturedSubscribeNav: ((url: string) => void | Promise<void>) | null = null;
    subscribeToNotificationResponses.mockImplementationOnce((nav) => {
      capturedSubscribeNav = nav;
      return Promise.resolve(ok({ remove }));
    });

    function Observer({ enabled }: { readonly enabled: boolean }) {
      useNotificationResponses({ enabled, navigate });
      return <Text testID="observer">observer</Text>;
    }

    const disabledView = await renderWithProviders(<Observer enabled={false} />, { harness });
    expect(consumeInitialNotificationResponse).not.toHaveBeenCalled();
    await disabledView.unmount();

    const view = await renderWithProviders(<Observer enabled />, { harness });
    await waitFor(() => {
      expect(subscribeToNotificationResponses).toHaveBeenCalledTimes(1);
    });
    expect(consumeInitialNotificationResponse).toHaveBeenCalledTimes(1);
    expect(consumeInitialNotificationResponse).toHaveBeenCalledWith(expect.any(Function));
    const subscribeCall = subscribeToNotificationResponses.mock.calls[0];
    expect(typeof subscribeCall?.[0]).toBe('function');
    expect(subscribeCall?.[1]).toMatchObject({
      source: 'notification',
      onHandled: expect.any(Function) as unknown,
    });
    const nav = capturedSubscribeNav as unknown as (url: string) => void | Promise<void>;
    await nav('/today?checkIn=1');
    expect(navigate).toHaveBeenCalledWith('/today?checkIn=1');
    await view.unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('surfaces warm handled failures from the subscription as a global notice', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
      operation: 'reminder.response',
      incidentId: '77777777-7777-4777-8777-777777777777',
    });
    let handled: ((result: ServiceResult<ReminderResponseOutcome>) => void) | null = null;
    const subscribeToNotificationResponses = jest.fn(
      (
        _nav: (url: string) => void | Promise<void>,
        options?: { readonly onHandled?: (result: ServiceResult<ReminderResponseOutcome>) => void },
      ) => {
        handled = options?.onHandled ?? null;
        return Promise.resolve(ok({ remove: jest.fn() }));
      },
    );
    const harness = createFakeRuntime({
      overrides: {
        reminders: { subscribeToNotificationResponses },
      },
    });
    function Observer() {
      useNotificationResponses({ enabled: true, navigate: jest.fn() });
      return <Text testID="observer">observer</Text>;
    }
    await renderWithProviders(<Observer />, { harness });
    await waitFor(() => {
      expect(subscribeToNotificationResponses).toHaveBeenCalledTimes(1);
    });
    await act(() => {
      handled?.(err(failure));
    });
    await waitFor(() => {
      expect(screen.getByTestId('global-error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code REMINDER_RESPONSE_HANDLING_FAILED/)).toBeTruthy();
  });

  it('surfaces failure results and unexpected rejections as global notices', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
      operation: 'reminder.response',
    });
    const consumeInitialNotificationResponse = jest.fn(() => Promise.resolve(err(failure)));
    const subscribeToNotificationResponses = jest.fn(() =>
      Promise.resolve(ok({ remove: jest.fn() })),
    );
    const harness = createFakeRuntime({
      overrides: {
        reminders: { consumeInitialNotificationResponse, subscribeToNotificationResponses },
      },
    });
    function Observer() {
      useNotificationResponses({ enabled: true, navigate: jest.fn() });
      return <Text testID="observer">observer</Text>;
    }
    await renderWithProviders(<Observer />, { harness });
    await waitFor(() => {
      expect(screen.getByTestId('global-error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code REMINDER_RESPONSE_HANDLING_FAILED/)).toBeTruthy();

    const rejectHarness = createFakeRuntime({
      overrides: {
        reminders: {
          consumeInitialNotificationResponse: () => Promise.reject(new Error('observer exploded')),
          subscribeToNotificationResponses: () => Promise.resolve(ok({ remove: jest.fn() })),
        },
      },
    });
    const second = await renderWithProviders(<Observer />, { harness: rejectHarness });
    await waitFor(() => {
      expect(second.getByTestId('global-error-notice')).toBeTruthy();
    });
  });
});
