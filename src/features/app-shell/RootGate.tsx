/**
 * Root gate view (UX §3.7): loading background while fonts/bootstrap settle,
 * Recovery on fatal startup failure, or the provider-wrapped app navigator.
 */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { ThemeProvider, useTheme } from '@/design/theme';
import type { AppFailure } from '@/domain/errors';
import { AppProviders } from '@/providers/AppProviders';
import { IncidentSheetProvider } from '@/providers/IncidentSheetProvider';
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
          <RecoveryScreen
            failure={phase.failure}
            onTryAgain={onRetryBootstrap}
            retrying={retrying}
            restoreService={recoveryRestore}
            timeZone={phase.base.clock.timeZone()}
            {...(onRecoveryRestored !== undefined ? { onRestored: onRecoveryRestored } : {})}
          />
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
