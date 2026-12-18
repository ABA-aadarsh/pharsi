/**
 * Root gate view (UX §3.7): loading background while fonts/bootstrap settle,
 * Recovery on fatal startup failure, or the provider-wrapped app navigator.
 */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { ThemeProvider, useTheme } from '@/design/theme';
import { AppProviders } from '@/providers/AppProviders';
import { IncidentSheetProvider } from '@/providers/IncidentSheetProvider';
import { RecoveryScreen } from '@/features/recovery';
import type { AppBootstrapPhase } from './useAppBootstrap';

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
  readonly children: ReactNode;
}

export function RootGate({
  fontsLoaded,
  fontsSettled,
  phase,
  retrying,
  onRetryBootstrap,
  onOpenDiagnostics,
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
    >
      {children}
    </AppProviders>
  );
}
