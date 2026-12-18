/**
 * Root gate view (UX §3.7): loading background while fonts/bootstrap settle,
 * Recovery on fatal startup failure, or the provider-wrapped app navigator.
 */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { ThemeProvider, useTheme } from '@/design/theme';
import type { AppFailure } from '@/domain/errors';
import { AppProviders } from '@/providers/AppProviders';
import { ErrorBoundary } from '@/providers/ErrorBoundary';
import { GlobalNoticeProvider } from '@/providers/GlobalNoticeProvider';
import { IncidentSheetProvider } from '@/providers/IncidentSheetProvider';
import { LogDegradedNotice } from '@/providers/LogDegradedNotice';
import { ToastProvider } from '@/providers/ToastProvider';
import type { DiagnosticsService } from '@/services/diagnostics-service';
import type { RestoreService } from '@/services/restore-service';
import { RecoveryScreen } from '@/features/recovery';
import type { AppBootstrapPhase, RecoveryRestoreSuccess } from './useAppBootstrap';

function LoadingView() {
  const theme = useTheme();
  return (
    <View testID="app-loading" style={{ flex: 1, backgroundColor: theme.colors.background }} />
  );
}

export interface RootGateProps {
  readonly fontsLoaded: boolean;
  readonly fontsSettled: boolean;
  readonly phase: AppBootstrapPhase;
  readonly retrying: boolean;
  readonly onRetryBootstrap: () => void;
  readonly onOpenDiagnostics?: () => void;
  readonly recoveryRestore?: RestoreService | null;
  readonly recoveryDiagnostics?: DiagnosticsService | null;
  readonly onRecoveryRestored?: (result: RecoveryRestoreSuccess) => void;
  readonly onEnterRecovery?: (failure: AppFailure) => void;
  readonly children: ReactNode;
}

export function RootGate({
  fontsLoaded,
  fontsSettled,
  phase,
  retrying,
  onRetryBootstrap,
  onOpenDiagnostics,
  recoveryRestore = null,
  recoveryDiagnostics = null,
  onRecoveryRestored,
  onEnterRecovery,
  children,
}: RootGateProps) {
  if (!fontsSettled || phase.status === 'loading') {
    return (
      <ThemeProvider preference="system" fontsLoaded={fontsLoaded}>
        <LoadingView />
      </ThemeProvider>
    );
  }

  if (phase.status === 'recovery') {
    return (
      <ThemeProvider preference="system" fontsLoaded={fontsLoaded}>
        <IncidentSheetProvider logger={phase.base.logger} clock={phase.base.clock}>
          <ToastProvider>
            <GlobalNoticeProvider now={() => phase.base.clock.now().getTime()}>
              <LogDegradedNotice
                {...(phase.base.getLogDegradedIncident !== undefined
                  ? { getIncident: phase.base.getLogDegradedIncident }
                  : {})}
                {...(phase.base.subscribeLogDegraded !== undefined
                  ? { subscribe: phase.base.subscribeLogDegraded }
                  : {})}
              />
              <ErrorBoundary
                logger={phase.base.logger}
                clock={phase.base.clock}
                ids={phase.base.ids}
              >
                <RecoveryScreen
                  failure={phase.failure}
                  onTryAgain={onRetryBootstrap}
                  retrying={retrying}
                  restoreService={recoveryRestore}
                  diagnosticsService={recoveryDiagnostics}
                  timeZone={phase.base.clock.timeZone()}
                  {...(onRecoveryRestored !== undefined ? { onRestored: onRecoveryRestored } : {})}
                />
              </ErrorBoundary>
            </GlobalNoticeProvider>
          </ToastProvider>
        </IncidentSheetProvider>
      </ThemeProvider>
    );
  }

  return (
    <AppProviders
      runtime={phase.runtime}
      fontsLoaded={fontsLoaded}
      {...(onOpenDiagnostics !== undefined ? { onOpenDiagnostics } : {})}
      {...(onEnterRecovery !== undefined ? { onFatalFailure: onEnterRecovery } : {})}
    >
      {children}
    </AppProviders>
  );
}
