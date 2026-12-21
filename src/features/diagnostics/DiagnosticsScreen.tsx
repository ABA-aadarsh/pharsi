/**
 * Diagnostics screen (UX §5.10; diagnostics spec §7, §9; FR-093/FR-094).
 *
 * Shows the explanation card and Export diagnostics button, log health
 * banners, and the latest 50 incidents from the merged stored/unwritten log
 * newest first. Tapping a card or an export failure's Details opens the
 * Incident details sheet (without Open Diagnostics because this screen is
 * already Diagnostics). Refetches on focus/foreground and after export.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, TriangleAlert } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import type { IncidentNoticeView } from '@/copy/presenters';
import { fireAndForget } from '@/core/event-action';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import { localDateTimeLabel } from '@/domain/dates';
import { DIAGNOSTICS_MAX_INCIDENTS } from '@/domain/diagnostics';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import {
  incidentViewFromError,
  incidentViewFromUnknown,
  queryKeys,
  runServiceQuery,
} from '@/providers/query';
import { useToast } from '@/providers/ToastProvider';
import type { DiagnosticsIncidentEntry } from '@/services/diagnostics-service';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { ErrorState } from '@/ui/ErrorState';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SectionLabel } from '@/ui/SectionLabel';
import { SkeletonBlock } from '@/ui/Skeleton';

function LogHealthBanner({
  testID,
  message,
}: {
  readonly testID: string;
  readonly message: string;
}) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  return (
    <View
      testID={testID}
      accessibilityLiveRegion="polite"
      style={[styles.banner, { backgroundColor: colors.warningContainer }]}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <TriangleAlert size={20} strokeWidth={2} color={colors.onWarningContainer} />
      </View>
      <Text style={[type.bodySmall, styles.bannerText, { color: colors.onWarningContainer }]}>
        {message}
      </Text>
    </View>
  );
}

function IncidentCard({
  entry,
  timeZone,
  onPress,
}: {
  readonly entry: DiagnosticsIncidentEntry;
  readonly timeZone: string;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const timeLabel = localDateTimeLabel(new Date(entry.incident.occurredAt), timeZone);
  return (
    <Pressable
      testID={`incident-card-${entry.incident.code}`}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${entry.view.title}, ${entry.incident.code}, ${timeLabel}`}
      style={({ pressed }) => [
        styles.incidentCard,
        {
          backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
          borderColor: colors.outline,
        },
      ]}
    >
      <View style={styles.incidentText}>
        <Text style={[type.bodyStrong, { color: colors.textPrimary }]}>{entry.view.title}</Text>
        <Text style={[type.caption, { color: colors.textSecondary }]}>{entry.incident.code}</Text>
        <Text style={[type.bodySmall, { color: colors.textSecondary }]}>{timeLabel}</Text>
      </View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <ChevronRight size={20} strokeWidth={2} color={colors.textTertiary} />
      </View>
    </Pressable>
  );
}

export function DiagnosticsScreen() {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const pathname = usePathname();
  const colors = theme.colors;
  const { services, runtime, queryClient } = useBootstrap();
  const { openIncident, setDiagnosticsScreenActive } = useIncidentSheet();
  const { showToast } = useToast();
  const timeZone = runtime.clock.timeZone();

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<IncidentNoticeView | null>(null);
  const exportingRef = useRef(false);

  const diagnosticsQuery = useQuery({
    queryKey: queryKeys.diagnostics,
    queryFn: () =>
      runServiceQuery(() =>
        services.diagnostics.listIncidents({
          source: 'diagnostics',
          trigger: 'screen_load',
        }),
      ),
  });

  useEffect(() => {
    setDiagnosticsScreenActive(true);
    return () => {
      setDiagnosticsScreenActive(false);
    };
  }, [setDiagnosticsScreenActive]);

  const refreshAsync = useCallback(async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.diagnostics });
  }, [queryClient]);

  const handleRefreshRejection = useCallback((error: unknown): void => {
    setExportError(incidentViewFromUnknown(error));
  }, []);

  const previousPathnameRef = useRef(pathname);
  useEffect(() => {
    if (previousPathnameRef.current === pathname) return;
    previousPathnameRef.current = pathname;
    if (pathname !== '/settings/diagnostics') return;
    fireAndForget(refreshAsync(), handleRefreshRejection);
  }, [pathname, refreshAsync, handleRefreshRejection]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') fireAndForget(refreshAsync(), handleRefreshRejection);
    });
    return () => {
      subscription.remove();
    };
  }, [refreshAsync, handleRefreshRejection]);

  useEffect(() => {
    const subscribe = runtime.subscribeLogDegraded;
    if (subscribe === undefined) return undefined;
    return subscribe(() => {
      fireAndForget(refreshAsync(), handleRefreshRejection);
    });
  }, [runtime.subscribeLogDegraded, refreshAsync, handleRefreshRejection]);

  const exportAsync = async (): Promise<void> => {
    if (exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    setExportError(null);
    try {
      const result = await services.diagnostics.exportDiagnostics({
        source: 'diagnostics',
        trigger: 'mutation',
      });
      if (!result.ok) {
        setExportError(
          incidentViewFromError(result.error) ?? incidentViewFromUnknown(result.error),
        );
        return;
      }
      if (result.value.outcome === 'cancelled') return;
      showToast({ message: en.diagnostics.exportedToast, mascot: true });
      await queryClient.invalidateQueries({ queryKey: queryKeys.diagnostics });
    } catch (error: unknown) {
      setExportError(incidentViewFromUnknown(error));
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  };

  const handleExport = (): void => {
    if (exportingRef.current) return;
    fireAndForget(exportAsync(), (error: unknown) => {
      setExportError(incidentViewFromUnknown(error));
      exportingRef.current = false;
      setExporting(false);
    });
  };

  const handleRetry = (): void => {
    fireAndForget(refreshAsync(), handleRefreshRejection);
  };

  const snapshot = diagnosticsQuery.data;
  const incidents = snapshot?.incidents.slice(0, DIAGNOSTICS_MAX_INCIDENTS) ?? [];
  const latestOnly =
    snapshot !== undefined && snapshot.totalIncidentCount > DIAGNOSTICS_MAX_INCIDENTS;
  const showWriteDegraded =
    snapshot !== undefined &&
    (snapshot.logHealth.writeStatus === 'degraded' || snapshot.logHealth.unwrittenIncidents > 0);
  const showReadDegraded = snapshot !== undefined && snapshot.logHealth.readStatus === 'partial';
  const queryErrorView = diagnosticsQuery.isError
    ? incidentViewFromUnknown(diagnosticsQuery.error)
    : null;

  return (
    <View
      testID="diagnostics-screen"
      style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}
    >
      <View style={styles.column}>
        <ScreenHeader
          mode="bar"
          title={en.diagnostics.title}
          onBack={() => {
            router.back();
          }}
          leadingTestID="diagnostics-back-button"
        />
        <ScrollView
          testID="diagnostics-scroll"
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxxl }]}
          showsVerticalScrollIndicator={false}
        >
          <Card style={styles.card}>
            {exportError !== null ? (
              <ErrorNotice
                view={exportError}
                onDetails={() => {
                  openIncident(exportError);
                }}
              />
            ) : null}
            <Text style={[type.body, { color: colors.textSecondary }]}>{en.diagnostics.intro}</Text>
            <Button
              label={en.diagnostics.export}
              variant="primary"
              fullWidth
              loading={exporting}
              loadingLabel={en.diagnostics.exporting}
              disabled={exporting}
              onPress={handleExport}
              testID="diagnostics-export-button"
            />
          </Card>

          {queryErrorView !== null ? (
            <ErrorState
              view={queryErrorView}
              onRetry={handleRetry}
              onDetails={() => {
                openIncident(queryErrorView);
              }}
              retrying={diagnosticsQuery.isFetching}
            />
          ) : diagnosticsQuery.isPending || snapshot === undefined ? (
            <View testID="diagnostics-loading" style={styles.loading}>
              <SkeletonBlock height={64} radius={radii.card} />
              <SkeletonBlock height={64} radius={radii.card} />
              <SkeletonBlock height={64} radius={radii.card} />
            </View>
          ) : (
            <>
              {showWriteDegraded ? (
                <LogHealthBanner
                  testID="diagnostics-log-banner"
                  message={en.diagnostics.logDegraded}
                />
              ) : null}
              {showReadDegraded ? (
                <LogHealthBanner
                  testID="diagnostics-log-read-banner"
                  message={en.diagnostics.logReadDegraded}
                />
              ) : null}
              <View style={styles.section}>
                <SectionLabel label={en.diagnostics.incidents.title} />
                {incidents.length === 0 ? (
                  <Text style={[type.body, { color: colors.textSecondary }]}>
                    {en.diagnostics.incidents.empty}
                  </Text>
                ) : (
                  <>
                    {latestOnly ? (
                      <Text
                        testID="diagnostics-latest-only"
                        style={[type.caption, { color: colors.textSecondary }]}
                      >
                        {en.diagnostics.incidents.latestOnly}
                      </Text>
                    ) : null}
                    <View style={styles.incidentList}>
                      {incidents.map((entry) => (
                        <IncidentCard
                          key={entry.incident.incidentId}
                          entry={entry}
                          timeZone={timeZone}
                          onPress={() => {
                            openIncident(entry.view);
                          }}
                        />
                      ))}
                    </View>
                  </>
                )}
              </View>
            </>
          )}
        </ScrollView>
      </View>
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
  loading: {
    gap: spacing.md,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    borderRadius: radii.card,
    padding: spacing.lg,
  },
  bannerText: {
    flex: 1,
    minWidth: 0,
  },
  section: {
    gap: spacing.sm,
  },
  incidentList: {
    gap: spacing.sm,
  },
  incidentCard: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: 1,
    borderRadius: radii.card,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  incidentText: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xxs,
  },
});
