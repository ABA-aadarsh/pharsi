/**
 * Root React error boundary (UX §5.11; diagnostics spec §7): logs
 * REACT_RENDER_ERROR with safe component-name context, shows the oops fallback
 * with Try again, Open Diagnostics when available, and Details.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Alert, ScrollView, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import type { IncidentNoticeView } from '@/copy/presenters';
import { useTheme, useTypography } from '@/design/theme';
import { layout, spacing } from '@/design/tokens';
import { IncidentCode, type SafeContext } from '@/domain/errors';
import { fireAndForget } from '@/core/event-action';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { MascotBadge } from '@/ui/MascotBadge';
import { useIncidentSheet } from './IncidentSheetProvider';
import { componentNameFromStack, recordDirectIncident } from './incident-logging';
import { fallbackNoticeView } from './query';
import type { AppClock, AppIdGenerator, AppLogger } from './runtime-types';

export interface ErrorBoundaryProps {
  readonly children: ReactNode;
  readonly logger: AppLogger;
  readonly clock: AppClock;
  readonly ids: AppIdGenerator;
  readonly onOpenDiagnostics?: () => void;
  readonly onRetry?: () => void;
}

interface ErrorBoundaryState {
  readonly hasError: boolean;
  readonly view: IncidentNoticeView | null;
}

interface ErrorFallbackProps {
  readonly view: IncidentNoticeView;
  readonly onRetry: () => void;
  readonly onOpenDiagnostics?: () => void;
}

function ErrorFallback({ view, onRetry, onOpenDiagnostics }: ErrorFallbackProps) {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const { openIncident } = useIncidentSheet();
  return (
    <ScrollView
      testID="error-fallback"
      style={{ flex: 1, backgroundColor: theme.colors.background }}
      contentContainerStyle={[
        styles.fallbackContent,
        { paddingTop: insets.top + spacing.xxl, paddingBottom: insets.bottom + spacing.xxl },
      ]}
    >
      <MascotBadge pose="oops" size={120} accessibilityLabel={en.a11y.mascot.oops} />
      <Text
        accessibilityRole="header"
        style={[type.h1, styles.center, { color: theme.colors.textPrimary }]}
      >
        {en.errorFallback.title}
      </Text>
      <Text style={[type.body, styles.center, { color: theme.colors.textSecondary }]}>
        {en.errorFallback.body}
      </Text>
      <ErrorNotice
        view={view}
        omitTitle
        omitBody
        onDetails={() => {
          openIncident(view);
        }}
        style={styles.notice}
      />
      <Button
        label={en.common.retry}
        variant="primary"
        fullWidth
        onPress={onRetry}
        testID="error-fallback-retry"
      />
      {onOpenDiagnostics !== undefined ? (
        <Button
          label={en.errorFallback.openDiagnostics}
          variant="tonal"
          fullWidth
          onPress={onOpenDiagnostics}
          testID="error-fallback-open-diagnostics"
        />
      ) : null}
    </ScrollView>
  );
}

type FallbackGuardProps = ErrorFallbackProps;

interface FallbackGuardState {
  readonly failed: boolean;
}

/** Last-resort guard: if the fallback itself throws, show a minimal native Alert. */
class FallbackGuard extends Component<FallbackGuardProps, FallbackGuardState> {
  override state: FallbackGuardState = { failed: false };

  static getDerivedStateFromError(): FallbackGuardState {
    return { failed: true };
  }

  override componentDidCatch(): void {
    Alert.alert(en.errorFallback.title, en.errorFallback.body, [{ text: en.common.ok }]);
  }

  override render() {
    if (this.state.failed) return null;
    return <ErrorFallback {...this.props} />;
  }
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  private mounted = false;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, view: null };
  }

  static getDerivedStateFromError(): Partial<ErrorBoundaryState> {
    return { hasError: true };
  }

  override componentDidMount(): void {
    this.mounted = true;
  }

  override componentWillUnmount(): void {
    this.mounted = false;
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    const componentName = componentNameFromStack(info.componentStack ?? null);
    const context: SafeContext = componentName !== undefined ? { componentName } : {};
    const work = recordDirectIncident(
      { logger: this.props.logger, clock: this.props.clock, ids: this.props.ids },
      {
        code: IncidentCode.REACT_RENDER_ERROR,
        operation: 'react.render',
        error,
        context,
      },
    ).then((view) => {
      if (this.mounted) this.setState({ view });
    });
    fireAndForget(work, () => {
      if (this.mounted) this.setState({ view: fallbackNoticeView() });
    });
  }

  private readonly handleRetry = (): void => {
    this.setState({ hasError: false, view: null });
    this.props.onRetry?.();
  };

  override render() {
    if (!this.state.hasError) return this.props.children;
    const view = this.state.view ?? fallbackNoticeView();
    return (
      <FallbackGuard
        view={view}
        onRetry={this.handleRetry}
        {...(this.props.onOpenDiagnostics !== undefined
          ? { onOpenDiagnostics: this.props.onOpenDiagnostics }
          : {})}
      />
    );
  }
}

const styles = StyleSheet.create({
  fallbackContent: {
    paddingHorizontal: spacing.xl,
    gap: spacing.lg,
    alignItems: 'center',
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
  },
  center: {
    textAlign: 'center',
  },
  notice: {
    alignSelf: 'stretch',
  },
});
