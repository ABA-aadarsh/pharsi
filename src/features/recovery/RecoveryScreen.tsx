/**
 * Recovery screen for fatal startup/database failures (UX §5.11, FR-096).
 *
 * Shows the oops mascot, explanation, incident card with Details, primary
 * Restore from backup (works even when the live database is corrupt or absent
 * because restore stages an independent database), tonal Export diagnostics
 * (database state reported unavailable), and secondary Try again that reruns
 * database initialization/migrations. Export works because the logger is
 * initialized independently before the database. No reset, clear-data, or
 * start-fresh action exists. Hardware back exits the root screen through
 * default Android back behaviour.
 */
import { useRef, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { buildIncidentNoticeView, type IncidentNoticeView } from '@/copy/presenters';
import { fireAndForget } from '@/core/event-action';
import { useTheme, useTypography } from '@/design/theme';
import { layout, spacing } from '@/design/tokens';
import type { AppFailure } from '@/domain/errors';
import {
  RestoreLoadingOverlay,
  RestorePreviewModal,
  useRestoreFlow,
  type RestoredResult,
} from '@/features/backup';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import { incidentViewFromError, incidentViewFromUnknown } from '@/providers/query';
import { useToast } from '@/providers/ToastProvider';
import type { DiagnosticsService } from '@/services/diagnostics-service';
import type { RestoreService } from '@/services/restore-service';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { MascotBadge } from '@/ui/MascotBadge';

export interface RecoveryScreenProps {
  readonly failure: AppFailure;
  readonly onTryAgain: () => void;
  readonly retrying?: boolean;
  readonly restoreService?: RestoreService | null;
  readonly diagnosticsService?: DiagnosticsService | null;
  readonly onRestored?: (result: RestoredResult) => void;
  readonly timeZone?: string;
}

interface RecoveryLayoutProps {
  readonly failure: AppFailure;
  readonly onTryAgain: () => void;
  readonly retrying: boolean;
  readonly onRestore?: () => void;
  readonly restoreLoading: boolean;
  readonly restoreDisabled: boolean;
  readonly restoreError: IncidentNoticeView | null;
  readonly onExportDiagnostics?: () => void;
  readonly exportLoading: boolean;
  readonly exportDisabled: boolean;
  readonly exportError: IncidentNoticeView | null;
  readonly children?: ReactNode;
}

function RecoveryLayout({
  failure,
  onTryAgain,
  retrying,
  onRestore,
  restoreLoading,
  restoreDisabled,
  restoreError,
  onExportDiagnostics,
  exportLoading,
  exportDisabled,
  exportError,
  children,
}: RecoveryLayoutProps) {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const { openIncident } = useIncidentSheet();
  const view = buildIncidentNoticeView({
    code: failure.code,
    incidentId: failure.incidentId,
    summary: failure.summary,
  });
  return (
    <View
      testID="recovery-screen"
      style={[styles.root, { backgroundColor: theme.colors.background }]}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + spacing.xxl,
            paddingBottom: insets.bottom + spacing.xxl,
          },
        ]}
      >
        <MascotBadge pose="oops" size={144} accessibilityLabel={en.a11y.mascot.oops} />
        <Text
          accessibilityRole="header"
          style={[type.h1, styles.center, { color: theme.colors.textPrimary }]}
        >
          {en.recovery.title}
        </Text>
        <Text style={[type.body, styles.center, { color: theme.colors.textSecondary }]}>
          {en.recovery.body}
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
        {restoreError !== null ? (
          <ErrorNotice
            view={restoreError}
            onDetails={() => {
              openIncident(restoreError);
            }}
            style={styles.notice}
          />
        ) : null}
        {exportError !== null ? (
          <ErrorNotice
            view={exportError}
            onDetails={() => {
              openIncident(exportError);
            }}
            style={styles.notice}
            testID="recovery-export-error-notice"
          />
        ) : null}
        {onRestore !== undefined ? (
          <Button
            label={en.recovery.restore}
            variant="primary"
            fullWidth
            loading={restoreLoading}
            loadingLabel={en.onboarding.restoring}
            disabled={restoreDisabled}
            onPress={onRestore}
            testID="recovery-restore-button"
          />
        ) : null}
        {onExportDiagnostics !== undefined ? (
          <Button
            label={en.recovery.exportDiagnostics}
            variant="tonal"
            fullWidth
            loading={exportLoading}
            loadingLabel={en.diagnostics.exporting}
            disabled={exportDisabled}
            onPress={onExportDiagnostics}
            testID="recovery-export-diagnostics-button"
          />
        ) : null}
        <Button
          label={en.recovery.tryAgain}
          variant="secondary"
          fullWidth
          loading={retrying}
          loadingLabel={en.recovery.tryAgain}
          disabled={retrying}
          onPress={onTryAgain}
          testID="recovery-try-again-button"
        />
      </ScrollView>
      {children}
    </View>
  );
}

interface RecoveryExportState {
  readonly exporting: boolean;
  readonly errorView: IncidentNoticeView | null;
  readonly handleExport: () => void;
}

function useRecoveryDiagnosticsExport(
  diagnosticsService: DiagnosticsService | null | undefined,
): RecoveryExportState {
  const { showToast } = useToast();
  const [exporting, setExporting] = useState(false);
  const [errorView, setErrorView] = useState<IncidentNoticeView | null>(null);
  const busyRef = useRef(false);

  const exportAsync = async (): Promise<void> => {
    if (diagnosticsService === undefined || diagnosticsService === null) return;
    if (busyRef.current) return;
    busyRef.current = true;
    setExporting(true);
    setErrorView(null);
    try {
      const result = await diagnosticsService.exportDiagnostics({
        source: 'recovery',
        trigger: 'mutation',
      });
      if (!result.ok) {
        const view = incidentViewFromError(result.error) ?? incidentViewFromUnknown(result.error);
        setErrorView(view);
        return;
      }
      if (result.value.outcome === 'cancelled') return;
      showToast({ message: en.diagnostics.exportedToast, mascot: true });
    } catch (error: unknown) {
      setErrorView(incidentViewFromUnknown(error));
    } finally {
      busyRef.current = false;
      setExporting(false);
    }
  };

  const handleExport = (): void => {
    if (diagnosticsService === undefined || diagnosticsService === null) return;
    if (busyRef.current) return;
    fireAndForget(exportAsync(), (error: unknown) => {
      setErrorView(incidentViewFromUnknown(error));
      busyRef.current = false;
      setExporting(false);
    });
  };

  return { exporting, errorView, handleExport };
}

function RecoveryWithRestore({
  failure,
  onTryAgain,
  retrying,
  restoreService,
  onRestored,
  timeZone,
  exportState,
  diagnosticsAvailable,
}: RecoveryScreenProps & {
  readonly restoreService: RestoreService;
  readonly exportState: RecoveryExportState;
  readonly diagnosticsAvailable: boolean;
}) {
  const flow = useRestoreFlow({
    restore: restoreService,
    source: 'recovery',
    onRestored: (result) => {
      onRestored?.(result);
    },
  });
  return (
    <RecoveryLayout
      failure={failure}
      onTryAgain={onTryAgain}
      retrying={retrying ?? false}
      onRestore={flow.chooseFile}
      restoreLoading={flow.applying}
      restoreDisabled={flow.picking || flow.applying}
      restoreError={flow.screenError}
      {...(diagnosticsAvailable
        ? {
            onExportDiagnostics: exportState.handleExport,
          }
        : {})}
      exportLoading={exportState.exporting}
      exportDisabled={exportState.exporting}
      exportError={exportState.errorView}
    >
      <RestoreLoadingOverlay visible={flow.picking} />
      {flow.prepared !== null ? (
        <RestorePreviewModal
          prepared={flow.prepared}
          timeZone={timeZone ?? 'UTC'}
          applying={flow.applying}
          errorView={flow.previewError}
          backupFirstBusy={flow.backupFirstBusy}
          backupFirstErrorView={flow.backupFirstError}
          onClose={flow.closePreview}
          onConfirm={flow.confirmApply}
        />
      ) : null}
    </RecoveryLayout>
  );
}

export function RecoveryScreen(props: RecoveryScreenProps) {
  const { failure, onTryAgain, retrying = false, restoreService, diagnosticsService } = props;
  const exportState = useRecoveryDiagnosticsExport(diagnosticsService);
  const diagnosticsAvailable = diagnosticsService !== undefined && diagnosticsService !== null;
  if (restoreService !== undefined && restoreService !== null) {
    return (
      <RecoveryWithRestore
        failure={failure}
        onTryAgain={onTryAgain}
        retrying={retrying}
        restoreService={restoreService}
        exportState={exportState}
        diagnosticsAvailable={diagnosticsAvailable}
        {...(props.onRestored !== undefined ? { onRestored: props.onRestored } : {})}
        {...(props.timeZone !== undefined ? { timeZone: props.timeZone } : {})}
      />
    );
  }
  return (
    <RecoveryLayout
      failure={failure}
      onTryAgain={onTryAgain}
      retrying={retrying}
      restoreLoading={false}
      restoreDisabled={false}
      restoreError={null}
      {...(diagnosticsAvailable ? { onExportDiagnostics: exportState.handleExport } : {})}
      exportLoading={exportState.exporting}
      exportDisabled={exportState.exporting}
      exportError={exportState.errorView}
    />
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    alignItems: 'center',
    paddingHorizontal: layout.screenHorizontalPadding,
    gap: spacing.lg,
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
