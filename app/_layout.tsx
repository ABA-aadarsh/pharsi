import {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/manrope';
import { Stack, router, useRootNavigationState, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { LogStorage } from '@/core/logger';
import { createLogger } from '@/core/logger';
import { mappedFailure, runOperation } from '@/core/operations';
import type { LogIncidentRecord } from '@/domain/diagnostics';
import { IncidentCode } from '@/domain/errors';
import { err } from '@/domain/result';
import { useTheme } from '@/design/theme';
import { RootGate } from '@/features/app-shell/RootGate';
import { useAppBootstrap } from '@/features/app-shell/useAppBootstrap';
import { useNotificationResponses } from '@/features/app-shell/useNotificationResponses';
import { systemAppInfo } from '@/platform/app-info';
import { createSystemClock } from '@/platform/clock';
import { APP_DIRECTORIES } from '@/platform/contracts';
import { fileExporter } from '@/platform/file-export';
import { filePicker } from '@/platform/file-picker';
import { expoFileStore } from '@/platform/file-store';
import { systemIdGenerator } from '@/platform/ids';
import { createLoggerStorage } from '@/platform/logger-sink';
import { messageCapture } from '@/platform/message-capture';
import { configureNotificationHandler, notificationScheduler } from '@/platform/notifications';
import { sqliteOpener } from '@/platform/sqlite-opener';
import { installGlobalErrorHandlers } from '@/providers/global-error-handlers';
import type {
  AppBuildInfo,
  AppClock,
  AppIdGenerator,
  AppLogger,
  LoggerSetup,
  LogDegradedListener,
} from '@/providers/runtime-types';
import { createAppBootstrapper, type AppBootstrapper } from '@/services/app-bootstrap';

// Hold the native splash screen and install global JS error handlers at module
// scope, before any database work (architecture §4).
SplashScreen.preventAutoHideAsync().catch(() => undefined);
const globalErrorHandlers = installGlobalErrorHandlers();

// Register the foreground notification handler before the DB is touched.
const notificationHandlerResult = configureNotificationHandler();

function unavailableLogStorage(): LogStorage {
  const rejectUnavailable = (): Promise<never> =>
    Promise.reject(new Error('Diagnostic log storage unavailable.'));
  return {
    exists: rejectUnavailable,
    size: rejectUnavailable,
    append: rejectUnavailable,
    read: rejectUnavailable,
    rename: rejectUnavailable,
    delete: rejectUnavailable,
  };
}

interface ProductionEnvironment {
  readonly clock: AppClock;
  readonly ids: AppIdGenerator;
  readonly appInfo: AppBuildInfo;
  readonly initLogger: () => Promise<LoggerSetup>;
  readonly createBootstrapper: (logger: AppLogger) => AppBootstrapper;
  readonly afterLoggerReady: (logger: AppLogger) => Promise<void>;
}

async function logModuleHandlerFailure(
  logger: AppLogger,
  clock: AppClock,
  ids: AppIdGenerator,
): Promise<void> {
  if (notificationHandlerResult.ok) return;
  await runOperation(
    {
      logger,
      now: () => clock.now(),
      newId: () => ids.newId(),
      operation: 'app.startup',
      source: 'startup',
      context: { phase: 'init' },
    },
    () => err(mappedFailure(IncidentCode.UNEXPECTED_ERROR, { phase: 'init' })),
  );
}

function createProductionEnvironment(): ProductionEnvironment {
  const clock = createSystemClock();
  const ids = systemIdGenerator;
  const snapshot = systemAppInfo.get();
  const appInfo: AppBuildInfo = {
    appVersion: snapshot.appVersion,
    buildNumber: snapshot.buildNumber,
  };

  const initLogger = async (): Promise<LoggerSetup> => {
    let storage: LogStorage;
    let logDegraded = false;
    try {
      const directoryResult = await expoFileStore.ensureDirectory(APP_DIRECTORIES.diagnostics);
      if (directoryResult.ok) {
        storage = createLoggerStorage(expoFileStore);
      } else {
        storage = unavailableLogStorage();
        logDegraded = true;
      }
    } catch (_error) {
      storage = unavailableLogStorage();
      logDegraded = true;
    }

    let degradedIncident: LogIncidentRecord | null = null;
    const degradedListeners = new Set<LogDegradedListener>();
    const logger = createLogger({
      storage,
      now: () => clock.now(),
      newId: () => ids.newId(),
      appVersion: snapshot.appVersion,
      buildNumber: snapshot.buildNumber,
      androidApiLevel: snapshot.apiLevel,
      onFirstDegraded: (incident) => {
        degradedIncident = incident;
        for (const listener of [...degradedListeners]) {
          try {
            listener(incident);
          } catch (_error) {
            continue;
          }
        }
      },
    });
    globalErrorHandlers.bindEnvironment({ logger, clock, ids });
    return {
      logger,
      logDegraded: logDegraded || logger.getHealth().writeStatus === 'degraded',
      getLogDegradedIncident: () => degradedIncident,
      subscribeLogDegraded: (listener: LogDegradedListener): (() => void) => {
        degradedListeners.add(listener);
        return () => {
          degradedListeners.delete(listener);
        };
      },
    };
  };

  const createBootstrapper = (logger: AppLogger): AppBootstrapper =>
    createAppBootstrapper({
      opener: sqliteOpener,
      clock,
      ids,
      logger,
      notifications: notificationScheduler,
      messageCapture,
      fileExporter,
      filePicker,
      fileStore: expoFileStore,
      appInfo: systemAppInfo,
    });

  const afterLoggerReady = (logger: AppLogger): Promise<void> =>
    logModuleHandlerFailure(logger, clock, ids);

  return { clock, ids, appInfo, initLogger, createBootstrapper, afterLoggerReady };
}

function RootNavigator() {
  const theme = useTheme();
  const router = useRouter();
  const navigationState = useRootNavigationState();
  const navigationReady = typeof navigationState.key === 'string' && navigationState.key.length > 0;
  useNotificationResponses({
    enabled: navigationReady,
    navigate: (url: string) => {
      router.navigate(url);
    },
  });
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: theme.colors.background },
      }}
    >
      <Stack.Screen name="onboarding" options={{ animation: 'fade' }} />
      <Stack.Screen
        name="add"
        options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="entry/[id]"
        options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="capture/[id]"
        options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
      />
      <Stack.Screen name="settings/categories" options={{ presentation: 'card' }} />
      <Stack.Screen name="settings/category-edit" options={{ presentation: 'card' }} />
      <Stack.Screen name="settings/backup" options={{ presentation: 'card' }} />
      <Stack.Screen name="settings/diagnostics" options={{ presentation: 'card' }} />
      <Stack.Screen name="settings/capture" options={{ presentation: 'card' }} />
      <Stack.Screen name="settings/capture/apps" options={{ presentation: 'card' }} />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    Manrope_800ExtraBold,
  });
  const fontErrorValue = fontError ?? null;
  const fontsSettled = fontsLoaded || fontErrorValue !== null;

  const [environment] = useState<ProductionEnvironment>(() => createProductionEnvironment());

  const bootstrap = useAppBootstrap({
    clock: environment.clock,
    ids: environment.ids,
    appInfo: environment.appInfo,
    initLogger: environment.initLogger,
    createBootstrapper: environment.createBootstrapper,
    afterLoggerReady: environment.afterLoggerReady,
    fontError: fontErrorValue,
  });

  const splashHiddenRef = useRef(false);
  useEffect(() => {
    if (splashHiddenRef.current || !fontsSettled || bootstrap.phase.status === 'loading') return;
    splashHiddenRef.current = true;
    SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsSettled, bootstrap.phase.status]);

  const handleOpenDiagnostics = useCallback((): void => {
    router.push('/settings/diagnostics');
  }, []);

  return (
    <SafeAreaProvider>
      <RootGate
        fontsLoaded={fontsLoaded}
        fontsSettled={fontsSettled}
        phase={bootstrap.phase}
        retrying={bootstrap.retrying}
        onRetryBootstrap={bootstrap.retryBootstrap}
        onOpenDiagnostics={handleOpenDiagnostics}
        recoveryRestore={bootstrap.recoveryRestore}
        recoveryDiagnostics={bootstrap.recoveryDiagnostics}
        onRecoveryRestored={bootstrap.completeRecoveryRestore}
        onEnterRecovery={bootstrap.enterRecovery}
      >
        <RootNavigator />
      </RootGate>
    </SafeAreaProvider>
  );
}
