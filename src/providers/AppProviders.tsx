/**
 * Root provider composition and app lifecycle side effects
 * (architecture spec §4, §5; UX §3.7).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, AppState } from 'react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import { en } from '@/copy/en';
import { localDateOf, type LocalDate } from '@/domain/dates';
import type { AppFailure, SafeTrigger } from '@/domain/errors';
import { ThemeProvider } from '@/design/theme';
import type { ThemePreference } from '@/design/tokens';
import { fireAndForget } from '@/core/event-action';
import type { ReminderReconcileOutcome } from '@/services/reminder-service';
import type { ServiceContainer } from '@/services/app-bootstrap';
import type { ServiceResult } from '@/services/results';
import type { SettingsView } from '@/services/settings-service';
import {
  BootstrapContext,
  useBootstrap,
  type BootstrapContextValue,
  type ReconcileReminderOptions,
  type ResetAfterRestoreInput,
} from './bootstrap-context';
import { ErrorBoundary } from './ErrorBoundary';
import { GlobalNoticeProvider, useGlobalNotice } from './GlobalNoticeProvider';
import { IncidentSheetProvider } from './IncidentSheetProvider';
import { LogDegradedNotice } from './LogDegradedNotice';
import {
  createAppQueryClient,
  incidentViewFromError,
  incidentViewFromUnknown,
  invalidateAfterWrite,
  invalidateLocalDateQueries,
  queryKeys,
} from './query';
import type { AppSettings, BootstrapRuntime } from './runtime-types';
import { ToastProvider, type ToastSignal } from './ToastProvider';

export const DATE_TICK_INTERVAL_MS = 30_000;

export interface AppRuntimeProviderProps {
  readonly runtime: BootstrapRuntime;
  readonly fontsLoaded: boolean;
  readonly onOpenDiagnostics?: () => void;
  readonly onFatalFailure?: (failure: AppFailure) => void;
  readonly children: ReactNode;
}

/**
 * Provides QueryClient, bootstrap context, theme, toast, incident sheet,
 * global notice, and error boundary. Lifecycle effects are added separately by
 * AppProviders so component tests can mount the same stack without automatic
 * startup reconcile calls.
 */
export function AppRuntimeProvider({
  runtime: initialRuntime,
  fontsLoaded,
  onOpenDiagnostics,
  onFatalFailure,
  children,
}: AppRuntimeProviderProps) {
  const [runtime, setRuntime] = useState<BootstrapRuntime>(initialRuntime);
  const [settings, setSettings] = useState<AppSettings>(initialRuntime.settings);
  const [queryClient, setQueryClient] = useState(() => createAppQueryClient());
  const [, setClockVersion] = useState(0);
  const toastSequenceRef = useRef(1);
  const [toastSignal, setToastSignal] = useState<ToastSignal | null>(() =>
    initialRuntime.pendingToast === undefined
      ? null
      : { id: 1, input: initialRuntime.pendingToast },
  );

  useEffect(
    () => () => {
      queryClient.clear();
    },
    [queryClient],
  );

  const applySettings = useCallback(
    (next: AppSettings): void => {
      setSettings(next);
      setRuntime((previous) => ({ ...previous, settings: next }));
      queryClient.setQueryData(queryKeys.settings, next);
    },
    [queryClient],
  );

  const setThemePreference = useCallback(
    async (preference: ThemePreference): Promise<ServiceResult<AppSettings>> => {
      const result = await runtime.container.settings.updateTheme({
        themeMode: preference,
        source: 'settings',
        trigger: 'mutation',
      });
      if (result.ok) {
        applySettings(result.value);
        await invalidateAfterWrite(queryClient);
      }
      return result;
    },
    [runtime.container, applySettings, queryClient],
  );

  const reconcileReminder = useCallback(
    (options: ReconcileReminderOptions): Promise<ServiceResult<ReminderReconcileOutcome>> => {
      const work = async (): Promise<ServiceResult<ReminderReconcileOutcome>> => {
        const result = await runtime.container.reminders.reconcileReminder({
          allowPermissionPrompt: options.allowPermissionPrompt,
          ...(options.source !== undefined ? { source: options.source } : {}),
          ...(options.trigger !== undefined ? { trigger: options.trigger } : {}),
        });
        await queryClient.invalidateQueries({ queryKey: queryKeys.reminderState });
        return result;
      };
      return work();
    },
    [runtime.container, queryClient],
  );

  const refreshSettings = useCallback(async (): Promise<ServiceResult<SettingsView>> => {
    const result = await runtime.container.settings.getSettings({
      source: 'settings',
      trigger: 'screen_load',
    });
    if (result.ok) applySettings(result.value.settings);
    return result;
  }, [runtime.container, applySettings]);

  const refreshTimeZone = useCallback((): void => {
    runtime.clock.refreshTimeZone();
    setClockVersion((version) => version + 1);
  }, [runtime.clock]);

  const resetAfterRestore = useCallback(
    (next: ResetAfterRestoreInput): void => {
      queryClient.clear();
      setRuntime((previous) => ({
        ...previous,
        container: next.container,
        settings: next.settings,
      }));
      setSettings(next.settings);
      setQueryClient(createAppQueryClient());
      if (next.toast !== undefined) {
        toastSequenceRef.current += 1;
        setToastSignal({ id: toastSequenceRef.current, input: next.toast });
      }
    },
    [queryClient],
  );

  const reportFatalFailure = useCallback(
    (failure: AppFailure): void => {
      onFatalFailure?.(failure);
    },
    [onFatalFailure],
  );

  const localDate: LocalDate = localDateOf(runtime.clock.now(), runtime.clock.timeZone());

  const value = useMemo<BootstrapContextValue>(
    () => ({
      runtime,
      services: runtime.container,
      queryClient,
      settings,
      themePreference: settings.themeMode,
      localDate,
      appInfo: runtime.appInfo,
      applySettings,
      setThemePreference,
      reconcileReminder,
      refreshTimeZone,
      refreshSettings,
      resetAfterRestore,
      reportFatalFailure,
    }),
    [
      runtime,
      queryClient,
      settings,
      localDate,
      applySettings,
      setThemePreference,
      reconcileReminder,
      refreshTimeZone,
      refreshSettings,
      resetAfterRestore,
      reportFatalFailure,
    ],
  );

  const handleBoundaryRetry = useCallback((): void => {
    const work = async (): Promise<void> => {
      await queryClient.resetQueries();
    };
    fireAndForget(work(), () => {
      Alert.alert(en.globalError.title, en.globalError.body, [{ text: en.common.ok }]);
    });
  }, [queryClient]);

  const noticeNow = useCallback((): number => runtime.clock.now().getTime(), [runtime.clock]);

  return (
    <QueryClientProvider client={queryClient}>
      <BootstrapContext.Provider value={value}>
        <ThemeProvider preference={settings.themeMode} fontsLoaded={fontsLoaded}>
          <ToastProvider externalToast={toastSignal}>
            <IncidentSheetProvider
              logger={runtime.logger}
              clock={runtime.clock}
              {...(onOpenDiagnostics !== undefined ? { onOpenDiagnostics } : {})}
            >
              <GlobalNoticeProvider
                now={noticeNow}
                {...(initialRuntime.pendingGlobalNotice !== undefined
                  ? { initialNotice: initialRuntime.pendingGlobalNotice }
                  : {})}
              >
                <LogDegradedNotice
                  {...(runtime.getLogDegradedIncident !== undefined
                    ? { getIncident: runtime.getLogDegradedIncident }
                    : {})}
                  {...(runtime.subscribeLogDegraded !== undefined
                    ? { subscribe: runtime.subscribeLogDegraded }
                    : {})}
                />
                <ErrorBoundary
                  logger={runtime.logger}
                  clock={runtime.clock}
                  ids={runtime.ids}
                  onRetry={handleBoundaryRetry}
                  {...(onOpenDiagnostics !== undefined ? { onOpenDiagnostics } : {})}
                >
                  {children}
                </ErrorBoundary>
              </GlobalNoticeProvider>
            </IncidentSheetProvider>
          </ToastProvider>
        </ThemeProvider>
      </BootstrapContext.Provider>
    </QueryClientProvider>
  );
}

export interface AppProvidersProps {
  readonly runtime: BootstrapRuntime;
  readonly fontsLoaded: boolean;
  readonly onOpenDiagnostics?: () => void;
  readonly onFatalFailure?: (failure: AppFailure) => void;
  readonly children: ReactNode;
}

/** Production provider stack with startup/foreground lifecycle effects. */
export function AppProviders({
  runtime,
  fontsLoaded,
  onOpenDiagnostics,
  onFatalFailure,
  children,
}: AppProvidersProps) {
  return (
    <AppRuntimeProvider
      runtime={runtime}
      fontsLoaded={fontsLoaded}
      {...(onOpenDiagnostics !== undefined ? { onOpenDiagnostics } : {})}
      {...(onFatalFailure !== undefined ? { onFatalFailure } : {})}
    >
      {children}
      <AppLifecycle />
    </AppRuntimeProvider>
  );
}

/**
 * Post-first-paint startup reconcile, foreground refresh, and local-date tick.
 * Never prompts for notification permission.
 */
export function AppLifecycle() {
  const { runtime, refreshTimeZone, reconcileReminder, queryClient, localDate } = useBootstrap();
  const { showGlobalNotice } = useGlobalNotice();
  const lastDateRef = useRef<LocalDate>(localDate);
  const startupDoneRef = useRef(false);
  const previousContainerRef = useRef<ServiceContainer | null>(null);

  const surfaceResult = useCallback(
    (result: ServiceResult<ReminderReconcileOutcome>): void => {
      if (result.ok) return;
      const view = incidentViewFromError(result.error);
      if (view !== null) showGlobalNotice(view, { throttled: true });
    },
    [showGlobalNotice],
  );

  const surfaceUnexpected = useCallback(
    (error: unknown): void => {
      showGlobalNotice(incidentViewFromUnknown(error), { throttled: true });
    },
    [showGlobalNotice],
  );

  const noticeHandlersRef = useRef({ showGlobalNotice, surfaceUnexpected });
  useEffect(() => {
    noticeHandlersRef.current = { showGlobalNotice, surfaceUnexpected };
  }, [showGlobalNotice, surfaceUnexpected]);

  // Mirror capture config to the native listener on startup and after a
  // restore swaps the container, then consume native service health. Keyed
  // strictly on container identity so query invalidations do not resync.
  useEffect(() => {
    const container = runtime.container;
    const previous = previousContainerRef.current;
    previousContainerRef.current = container;
    const trigger: SafeTrigger =
      previous !== null && previous !== container ? 'restore_complete' : 'app_start';
    const run = async (): Promise<void> => {
      const handlers = noticeHandlersRef.current;
      const syncResult = await container.capture.syncConfig({ source: 'capture', trigger });
      if (!syncResult.ok) {
        const view = incidentViewFromError(syncResult.error);
        if (view !== null) handlers.showGlobalNotice(view, { throttled: true });
      }
      const consumeResult = await container.capture.consumeServiceFailures({
        source: 'capture',
        trigger: 'app_start',
      });
      if (!consumeResult.ok) {
        const view = incidentViewFromError(consumeResult.error);
        if (view !== null) handlers.showGlobalNotice(view, { throttled: true });
      }
    };
    fireAndForget(run(), noticeHandlersRef.current.surfaceUnexpected);
  }, [runtime.container]);

  useEffect(() => {
    if (startupDoneRef.current) return;
    startupDoneRef.current = true;
    const run = async (): Promise<void> => {
      refreshTimeZone();
      const result = await reconcileReminder({
        allowPermissionPrompt: false,
        source: 'startup',
        trigger: 'app_start',
      });
      surfaceResult(result);
    };
    fireAndForget(run(), surfaceUnexpected);
  }, [refreshTimeZone, reconcileReminder, surfaceResult, surfaceUnexpected]);

  const consumeCaptureFailures = useCallback((): void => {
    const work = async (): Promise<void> => {
      const result = await runtime.container.capture.consumeServiceFailures({
        source: 'capture',
        trigger: 'app_foreground',
      });
      if (!result.ok) {
        const view = incidentViewFromError(result.error);
        if (view !== null) showGlobalNotice(view, { throttled: true });
      }
    };
    fireAndForget(work(), surfaceUnexpected);
  }, [runtime.container, showGlobalNotice, surfaceUnexpected]);

  useEffect(() => {
    let previousState = AppState.currentState;
    const runForeground = async (): Promise<void> => {
      refreshTimeZone();
      consumeCaptureFailures();
      const after = localDateOf(runtime.clock.now(), runtime.clock.timeZone());
      if (after !== lastDateRef.current) {
        lastDateRef.current = after;
        await invalidateLocalDateQueries(queryClient);
      }
      const result = await reconcileReminder({
        allowPermissionPrompt: false,
        source: 'foreground',
        trigger: 'app_foreground',
      });
      surfaceResult(result);
    };
    const subscription = AppState.addEventListener('change', (nextState) => {
      const wasActive = previousState === 'active';
      previousState = nextState;
      if (nextState === 'active' && !wasActive) {
        fireAndForget(runForeground(), surfaceUnexpected);
      }
    });
    return () => {
      subscription.remove();
    };
  }, [
    runtime.clock,
    refreshTimeZone,
    consumeCaptureFailures,
    reconcileReminder,
    queryClient,
    surfaceResult,
    surfaceUnexpected,
  ]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      const current = localDateOf(runtime.clock.now(), runtime.clock.timeZone());
      if (current === lastDateRef.current) return;
      lastDateRef.current = current;
      refreshTimeZone();
      fireAndForget(invalidateLocalDateQueries(queryClient), surfaceUnexpected);
    }, DATE_TICK_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [runtime.clock, refreshTimeZone, queryClient, surfaceUnexpected]);

  return null;
}
