/**
 * Backup & restore screen (UX §5.9; FR-060 to FR-066).
 *
 * Three cards: Backup (readable warning, last-backup details, Back up now),
 * Restore (Choose backup file -> loading overlay -> validation -> preview),
 * and Spreadsheet export (CSV). Errors stay in the relevant card until the
 * next successful action or leaving the screen; cancelling a system picker is
 * silent. Successful backups use the saved-mascot toast; CSV has no mascot.
 */
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { backupFileNameCaption, backupLastLineText } from '@/copy/format';
import type { IncidentNoticeView } from '@/copy/presenters';
import { fireAndForget } from '@/core/event-action';
import { isBackupStale } from '@/domain/dates';
import { isCancelled } from '@/domain/errors';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useGlobalNotice } from '@/providers/GlobalNoticeProvider';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import {
  incidentViewFromError,
  incidentViewFromFailure,
  incidentViewFromUnknown,
  invalidateAfterWrite,
  queryKeys,
  runServiceQuery,
} from '@/providers/query';
import { useToast } from '@/providers/ToastProvider';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { ErrorState } from '@/ui/ErrorState';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SkeletonBlock } from '@/ui/Skeleton';
import { RestoreLoadingOverlay } from './RestoreLoadingOverlay';
import { RestorePreviewModal } from './RestorePreviewModal';
import { useRestoreFlow } from './useRestoreFlow';

function noticeFromError(error: unknown): IncidentNoticeView | null {
  if (isCancelled(error)) return null;
  return incidentViewFromError(error) ?? incidentViewFromUnknown(error);
}

export function BackupScreen() {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const colors = theme.colors;
  const { services, runtime, queryClient, resetAfterRestore, reportFatalFailure } = useBootstrap();
  const { openIncident } = useIncidentSheet();
  const { showToast } = useToast();
  const { showGlobalNotice } = useGlobalNotice();

  const statusQuery = useQuery({
    queryKey: queryKeys.backupStatus,
    queryFn: () =>
      runServiceQuery(() =>
        services.settings.getSettings({ source: 'backup', trigger: 'screen_load' }),
      ),
  });

  const [backupBusy, setBackupBusy] = useState(false);
  const backupBusyRef = useRef(false);
  const [backupError, setBackupError] = useState<IncidentNoticeView | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);
  const csvBusyRef = useRef(false);
  const [csvError, setCsvError] = useState<IncidentNoticeView | null>(null);

  const refreshBackupStatus = async (): Promise<void> => {
    await Promise.all([
      invalidateAfterWrite(queryClient),
      queryClient.invalidateQueries({ queryKey: queryKeys.backupStatus }),
    ]);
  };

  const backupNowAsync = async (): Promise<void> => {
    if (backupBusyRef.current) return;
    backupBusyRef.current = true;
    setBackupBusy(true);
    try {
      const result = await services.backup.exportBackup({
        source: 'backup',
        trigger: 'mutation',
      });
      if (!result.ok) {
        const view = noticeFromError(result.error);
        if (view !== null) setBackupError(view);
        return;
      }
      if (result.value.outcome === 'cancelled') return;
      if (result.value.outcome === 'partial') {
        setBackupError(incidentViewFromFailure(result.value.failure));
        return;
      }
      setBackupError(null);
      showToast({ message: en.backup.savedToast, mascot: true });
      await refreshBackupStatus();
    } catch (error: unknown) {
      setBackupError(incidentViewFromUnknown(error));
    } finally {
      backupBusyRef.current = false;
      setBackupBusy(false);
    }
  };

  const handleBackupNow = (): void => {
    fireAndForget(backupNowAsync(), (error: unknown) => {
      setBackupError(incidentViewFromUnknown(error));
      backupBusyRef.current = false;
      setBackupBusy(false);
    });
  };

  const csvAsync = async (): Promise<void> => {
    if (csvBusyRef.current) return;
    csvBusyRef.current = true;
    setCsvBusy(true);
    try {
      const result = await services.csv.exportCsv({ source: 'backup', trigger: 'mutation' });
      if (!result.ok) {
        const view = noticeFromError(result.error);
        if (view !== null) setCsvError(view);
        return;
      }
      setCsvError(null);
      showToast({ message: en.csv.exportedToast });
    } catch (error: unknown) {
      setCsvError(incidentViewFromUnknown(error));
    } finally {
      csvBusyRef.current = false;
      setCsvBusy(false);
    }
  };

  const handleCsvExport = (): void => {
    fireAndForget(csvAsync(), (error: unknown) => {
      setCsvError(incidentViewFromUnknown(error));
      csvBusyRef.current = false;
      setCsvBusy(false);
    });
  };

  const restoreFlow = useRestoreFlow({
    restore: services.restore,
    backup: services.backup,
    source: 'backup',
    onRestored: (result) => {
      resetAfterRestore({
        container: result.container,
        settings: result.settings,
        toast: { message: en.restore.restoredToast, mascot: true },
      });
      if (result.reminder !== null && !result.reminder.ok) {
        const view = incidentViewFromError(result.reminder.error);
        if (view !== null) showGlobalNotice(view, { throttled: true });
      }
      router.replace('/today');
    },
    onRecovered: (recovery) => {
      resetAfterRestore({ container: recovery.container, settings: recovery.settings });
    },
    onFatalFailure: reportFatalFailure,
    onBackupFirstSaved: async () => {
      showToast({ message: en.backup.savedToast, mascot: true });
      await refreshBackupStatus();
    },
  });

  const backup = statusQuery.data?.backup;
  const ageDays = backup?.ageDays ?? null;
  const stale = isBackupStale(ageDays);
  const backupFileName = backup?.lastBackupFileName ?? null;

  return (
    <View
      testID="backup-screen"
      style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}
    >
      <View style={styles.column}>
        <ScreenHeader
          mode="bar"
          title={en.backup.title}
          onBack={() => {
            router.back();
          }}
          leadingTestID="backup-back-button"
        />
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxxl }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {statusQuery.isError ? (
            <ErrorState
              view={incidentViewFromUnknown(statusQuery.error)}
              onRetry={() => {
                fireAndForget(refreshBackupStatus(), (error: unknown) => {
                  showGlobalNotice(incidentViewFromUnknown(error));
                });
              }}
              onDetails={() => {
                openIncident(incidentViewFromUnknown(statusQuery.error));
              }}
              retrying={statusQuery.isFetching}
            />
          ) : (
            <>
              <Card testID="backup-card" style={styles.card}>
                <Text style={[type.body, { color: colors.textSecondary }]}>{en.backup.body}</Text>
                {backupError !== null ? (
                  <ErrorNotice
                    view={backupError}
                    onDetails={() => {
                      openIncident(backupError);
                    }}
                  />
                ) : null}
                <View testID="backup-last-block" style={styles.lastBlock}>
                  {backup === undefined ? (
                    <SkeletonBlock height={24} width="70%" radius={radii.pill} />
                  ) : backup.lastBackupAt === null ? (
                    <Text
                      testID="backup-last-status"
                      style={[type.bodyStrong, { color: colors.warningText }]}
                    >
                      {backupLastLineText(null)}
                    </Text>
                  ) : (
                    <>
                      <Text
                        testID="backup-last-status"
                        style={[type.bodyStrong, { color: colors.textPrimary }]}
                      >
                        {backupLastLineText(ageDays)}
                      </Text>
                      {backupFileName !== null ? (
                        <Text
                          testID="backup-last-file"
                          style={[type.bodySmall, { color: colors.textSecondary }]}
                        >
                          {backupFileNameCaption(backupFileName)}
                        </Text>
                      ) : null}
                      {stale ? (
                        <Text
                          testID="backup-stale-notice"
                          style={[type.bodySmall, { color: colors.warningText }]}
                        >
                          {en.backup.staleNotice}
                        </Text>
                      ) : null}
                    </>
                  )}
                </View>
                <Button
                  label={en.backup.now}
                  variant="primary"
                  fullWidth
                  loading={backupBusy}
                  loadingLabel={en.backup.saving}
                  disabled={backupBusy}
                  onPress={handleBackupNow}
                  testID="backup-now-button"
                />
                <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                  {en.backup.readableWarning}
                </Text>
              </Card>

              <Card testID="restore-card" style={styles.card}>
                <Text style={[type.h3, { color: colors.textPrimary }]}>{en.restore.title}</Text>
                <Text style={[type.body, { color: colors.textSecondary }]}>{en.restore.body}</Text>
                {restoreFlow.screenError !== null ? (
                  <ErrorNotice
                    view={restoreFlow.screenError}
                    onDetails={() => {
                      if (restoreFlow.screenError !== null) {
                        openIncident(restoreFlow.screenError);
                      }
                    }}
                  />
                ) : null}
                <Button
                  label={en.restore.chooseFile}
                  variant="tonal"
                  fullWidth
                  disabled={restoreFlow.picking || restoreFlow.applying}
                  onPress={restoreFlow.chooseFile}
                  testID="restore-choose-file-button"
                />
              </Card>

              <Card testID="csv-card" style={styles.card}>
                <Text style={[type.h3, { color: colors.textPrimary }]}>{en.csv.title}</Text>
                <Text style={[type.body, { color: colors.textSecondary }]}>{en.csv.body}</Text>
                {csvError !== null ? (
                  <ErrorNotice
                    view={csvError}
                    onDetails={() => {
                      openIncident(csvError);
                    }}
                  />
                ) : null}
                <Button
                  label={en.csv.export}
                  variant="tonal"
                  fullWidth
                  loading={csvBusy}
                  loadingLabel={en.csv.exporting}
                  disabled={csvBusy}
                  onPress={handleCsvExport}
                  testID="csv-export-button"
                />
              </Card>
            </>
          )}
        </ScrollView>
      </View>

      <RestoreLoadingOverlay visible={restoreFlow.picking} />
      {restoreFlow.prepared !== null ? (
        <RestorePreviewModal
          prepared={restoreFlow.prepared}
          timeZone={runtime.clock.timeZone()}
          applying={restoreFlow.applying}
          errorView={restoreFlow.previewError}
          backupFirstBusy={restoreFlow.backupFirstBusy}
          backupFirstErrorView={restoreFlow.backupFirstError}
          onClose={restoreFlow.closePreview}
          onConfirm={restoreFlow.confirmApply}
          onBackupFirst={restoreFlow.backupFirst}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  column: {
    flex: 1,
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
  },
  content: {
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.md,
    gap: spacing.xl,
  },
  card: {
    gap: spacing.md,
  },
  lastBlock: {
    gap: spacing.xs,
  },
});
