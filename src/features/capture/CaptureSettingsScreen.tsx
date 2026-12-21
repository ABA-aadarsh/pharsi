/**
 * Message capture settings screen (capture spec §2, §3; architecture spec
 * §6.5). Shows setup status for Pharsi notifications and notification access,
 * the watched-app list, and entry points to system settings and Choose apps.
 * One combined query loads the settings view and installed apps; focus,
 * foreground returns, and mutations refresh it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, View } from 'react-native';
import { usePathname, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en, formatCopy } from '@/copy/en';
import type { IncidentNoticeView } from '@/copy/presenters';
import { fireAndForget } from '@/core/event-action';
import { IncidentCode, isAppFailure } from '@/domain/errors';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import { incidentViewFromUnknown, queryKeys, runServiceQuery } from '@/providers/query';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { ErrorState } from '@/ui/ErrorState';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SectionLabel } from '@/ui/SectionLabel';
import { SkeletonBlock } from '@/ui/Skeleton';
import { AppIcon } from './AppIcon';
import { useCapturePlatformActions } from './capturePlatformActions';
import { buildWatchedRows } from './installedApps';
import { noticeFromCaptureError } from './notice';

const CAPTURE_SETTINGS_PATH = '/settings/capture';

interface AppsErrorState {
  readonly view: IncidentNoticeView;
  readonly canRetrySync: boolean;
}

function appsCountLabel(count: number): string {
  if (count === 0) return en.capture.appsNone;
  if (count === 1) return en.capture.appsCountOne;
  return formatCopy(en.capture.appsCountMany, { count: String(count) });
}

function appsErrorFrom(error: unknown): AppsErrorState {
  return {
    view: noticeFromCaptureError(error),
    canRetrySync: isAppFailure(error) && error.code === IncidentCode.CAPTURE_SYNC_FAILED,
  };
}

export function CaptureSettingsScreen() {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const pathname = usePathname();
  const colors = theme.colors;
  const { services, queryClient } = useBootstrap();
  const { openIncident } = useIncidentSheet();
  const platform = useCapturePlatformActions();

  const settingsQuery = useQuery({
    queryKey: queryKeys.capture.settings,
    queryFn: async () => {
      const view = await runServiceQuery(() =>
        services.capture.getSettingsView({ source: 'capture', trigger: 'screen_load' }),
      );
      const installedApps = await runServiceQuery(() =>
        services.capture.listInstalledApps({ source: 'capture', trigger: 'screen_load' }),
      );
      return { view, installedApps };
    },
  });

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const busyRef = useRef(false);
  const busy = busyAction !== null;
  const [notificationError, setNotificationError] = useState<IncidentNoticeView | null>(null);
  const [accessError, setAccessError] = useState<IncidentNoticeView | null>(null);
  const [appsError, setAppsError] = useState<AppsErrorState | null>(null);

  const startBusy = (action: string): boolean => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusyAction(action);
    return true;
  };

  const endBusy = (): void => {
    busyRef.current = false;
    setBusyAction(null);
  };

  const refreshCapture = useCallback(async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.capture.all });
  }, [queryClient]);

  const handleRefreshRejection = useCallback((error: unknown): void => {
    setNotificationError(noticeFromCaptureError(error));
  }, []);

  const previousPathnameRef = useRef(pathname);
  useEffect(() => {
    if (previousPathnameRef.current === pathname) return;
    previousPathnameRef.current = pathname;
    if (pathname !== CAPTURE_SETTINGS_PATH) return;
    fireAndForget(refreshCapture(), handleRefreshRejection);
  }, [pathname, refreshCapture, handleRefreshRejection]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') fireAndForget(refreshCapture(), handleRefreshRejection);
    });
    return () => {
      subscription.remove();
    };
  }, [refreshCapture, handleRefreshRejection]);

  const handleRequestNotifications = (): void => {
    if (!startBusy('requestNotifications')) return;
    setNotificationError(null);
    fireAndForget(
      (async () => {
        try {
          const result = await platform.requestPharsiNotifications();
          if (!result.ok) {
            setNotificationError(noticeFromCaptureError(result.error));
            return;
          }
          await queryClient.invalidateQueries({ queryKey: queryKeys.capture.all });
        } finally {
          endBusy();
        }
      })(),
      (error: unknown) => {
        setNotificationError(noticeFromCaptureError(error));
        endBusy();
      },
    );
  };

  const handleOpenNotificationSettings = (): void => {
    if (!startBusy('openNotificationSettings')) return;
    setNotificationError(null);
    fireAndForget(
      (async () => {
        try {
          const result = await platform.openPharsiNotificationSettings();
          if (!result.ok) setNotificationError(noticeFromCaptureError(result.error));
        } finally {
          endBusy();
        }
      })(),
      (error: unknown) => {
        setNotificationError(noticeFromCaptureError(error));
        endBusy();
      },
    );
  };

  const handleOpenAccess = (): void => {
    if (!startBusy('openAccess')) return;
    setAccessError(null);
    fireAndForget(
      (async () => {
        try {
          const result = await platform.openNotificationAccessSettings();
          if (!result.ok) setAccessError(noticeFromCaptureError(result.error));
        } finally {
          endBusy();
        }
      })(),
      (error: unknown) => {
        setAccessError(noticeFromCaptureError(error));
        endBusy();
      },
    );
  };

  const handleOpenAppSettings = (packageName: string): void => {
    if (!startBusy(`appSettings:${packageName}`)) return;
    setAppsError(null);
    fireAndForget(
      (async () => {
        try {
          const result = await platform.openAppNotificationSettings(packageName);
          if (!result.ok) setAppsError(appsErrorFrom(result.error));
        } finally {
          endBusy();
        }
      })(),
      (error: unknown) => {
        setAppsError(appsErrorFrom(error));
        endBusy();
      },
    );
  };

  const handleRemoveMissing = (packageName: string): void => {
    const data = settingsQuery.data;
    if (data === undefined) return;
    if (!startBusy(`remove:${packageName}`)) return;
    setAppsError(null);
    const remaining = data.view.config.sourcePackages.filter((pkg) => pkg !== packageName);
    fireAndForget(
      (async () => {
        try {
          const result = await services.capture.saveWatchedApps({
            packageNames: remaining,
            source: 'capture',
            trigger: 'mutation',
          });
          if (!result.ok) {
            setAppsError(appsErrorFrom(result.error));
            return;
          }
          await queryClient.invalidateQueries({ queryKey: queryKeys.capture.all });
        } finally {
          endBusy();
        }
      })(),
      (error: unknown) => {
        setAppsError(appsErrorFrom(error));
        endBusy();
      },
    );
  };

  const handleRetrySync = (): void => {
    if (!startBusy('syncConfig')) return;
    fireAndForget(
      (async () => {
        try {
          const result = await services.capture.syncConfig({
            source: 'capture',
            trigger: 'user_retry',
          });
          if (!result.ok) {
            setAppsError(appsErrorFrom(result.error));
            return;
          }
          setAppsError(null);
          await queryClient.invalidateQueries({ queryKey: queryKeys.capture.all });
        } finally {
          endBusy();
        }
      })(),
      (error: unknown) => {
        setAppsError(appsErrorFrom(error));
        endBusy();
      },
    );
  };

  const data = settingsQuery.data;
  const view = data?.view;
  const installedApps = data?.installedApps ?? [];
  const notificationsOn =
    view !== undefined && view.ownPermissionStatus === 'granted' && view.pharsiNotificationsEnabled;
  const accessOn = view?.notificationAccessGranted === true;
  const showAllowNotifications =
    view !== undefined && !notificationsOn && view.ownPermissionStatus === 'undetermined';
  const showOpenNotificationsSettings =
    view !== undefined && !notificationsOn && view.ownPermissionStatus !== 'undetermined';
  const configuredSources = view?.config.sourcePackages ?? [];
  const watchedRows = buildWatchedRows(configuredSources, installedApps);
  const queryErrorView = settingsQuery.isError
    ? incidentViewFromUnknown(settingsQuery.error)
    : null;

  return (
    <View
      testID="capture-settings-screen"
      style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}
    >
      <View style={styles.column}>
        <ScreenHeader
          mode="bar"
          title={en.capture.title}
          onBack={() => {
            router.back();
          }}
          leadingTestID="capture-back-button"
        />
        <ScrollView
          testID="capture-settings-scroll"
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxxl }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {queryErrorView !== null ? (
            <ErrorState
              view={queryErrorView}
              onRetry={() => {
                fireAndForget(refreshCapture(), handleRefreshRejection);
              }}
              onDetails={() => {
                openIncident(queryErrorView);
              }}
              retrying={settingsQuery.isFetching}
            />
          ) : settingsQuery.isPending || data === undefined || view === undefined ? (
            <View testID="capture-settings-loading" style={styles.loading}>
              <SkeletonBlock height={132} radius={radii.card} />
              <SkeletonBlock height={148} radius={radii.card} />
              <SkeletonBlock height={168} radius={radii.card} />
              <SkeletonBlock height={140} radius={radii.card} />
            </View>
          ) : (
            <>
              <Card testID="capture-intro-card" style={styles.card}>
                <Text style={[type.h3, { color: colors.textPrimary }]}>
                  {en.capture.introTitle}
                </Text>
                <Text style={[type.body, { color: colors.textSecondary }]}>
                  {en.capture.introBody}
                </Text>
                <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                  {en.capture.privacyLine}
                </Text>
              </Card>

              <View style={styles.section}>
                <SectionLabel label={en.capture.setupLabel} />

                <Card testID="capture-notifications-status" style={styles.card}>
                  <View style={styles.statusRow}>
                    <View style={styles.statusText}>
                      <Text style={[type.bodyStrong, { color: colors.textPrimary }]}>
                        {en.capture.notificationsTitle}
                      </Text>
                      <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                        {en.capture.notificationsHelper}
                      </Text>
                    </View>
                    <Text
                      testID={
                        notificationsOn ? 'capture-notifications-on' : 'capture-notifications-off'
                      }
                      style={[
                        type.bodyStrong,
                        {
                          color: notificationsOn ? colors.successText : colors.textSecondary,
                        },
                      ]}
                    >
                      {notificationsOn ? en.capture.statusOn : en.capture.statusOff}
                    </Text>
                  </View>
                  {showAllowNotifications ? (
                    <Button
                      label={en.capture.allowNotifications}
                      variant="primary"
                      fullWidth
                      loading={busyAction === 'requestNotifications'}
                      loadingLabel={en.capture.allowNotifications}
                      disabled={busy}
                      onPress={handleRequestNotifications}
                      testID="capture-allow-notifications-button"
                    />
                  ) : showOpenNotificationsSettings ? (
                    <Button
                      label={en.capture.openNotificationsSettings}
                      variant="tonal"
                      fullWidth
                      loading={busyAction === 'openNotificationSettings'}
                      loadingLabel={en.capture.openNotificationsSettings}
                      disabled={busy}
                      onPress={handleOpenNotificationSettings}
                      testID="capture-open-notifications-settings-button"
                    />
                  ) : null}
                  {notificationError !== null ? (
                    <ErrorNotice
                      view={notificationError}
                      onDetails={() => {
                        openIncident(notificationError);
                      }}
                    />
                  ) : null}
                </Card>

                <Card testID="capture-access-status" style={styles.card}>
                  <View style={styles.statusRow}>
                    <View style={styles.statusText}>
                      <Text style={[type.bodyStrong, { color: colors.textPrimary }]}>
                        {en.capture.accessTitle}
                      </Text>
                      <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                        {en.capture.accessHelper}
                      </Text>
                    </View>
                    <Text
                      testID={accessOn ? 'capture-access-on' : 'capture-access-off'}
                      style={[
                        type.bodyStrong,
                        { color: accessOn ? colors.successText : colors.textSecondary },
                      ]}
                    >
                      {accessOn ? en.capture.statusOn : en.capture.statusOff}
                    </Text>
                  </View>
                  <Button
                    label={en.capture.openAccess}
                    variant="tonal"
                    fullWidth
                    loading={busyAction === 'openAccess'}
                    loadingLabel={en.capture.openAccess}
                    disabled={busy}
                    onPress={handleOpenAccess}
                    testID="capture-open-access-button"
                  />
                  {accessError !== null ? (
                    <ErrorNotice
                      view={accessError}
                      onDetails={() => {
                        openIncident(accessError);
                      }}
                    />
                  ) : null}
                  {!accessOn ? (
                    <>
                      <View
                        testID="capture-restricted-settings-help"
                        style={[styles.warningHelp, { backgroundColor: colors.warningContainer }]}
                      >
                        <View
                          accessibilityElementsHidden
                          importantForAccessibility="no-hide-descendants"
                        >
                          <TriangleAlert
                            size={20}
                            strokeWidth={2}
                            color={colors.onWarningContainer}
                          />
                        </View>
                        <Text
                          style={[
                            type.bodySmall,
                            styles.warningText,
                            { color: colors.onWarningContainer },
                          ]}
                        >
                          {en.capture.restrictedSettingsHelp}
                        </Text>
                      </View>
                      <Text style={[type.caption, { color: colors.textTertiary }]}>
                        {en.capture.batteryNote}
                      </Text>
                    </>
                  ) : null}
                </Card>
              </View>

              <View style={styles.section}>
                <SectionLabel label={en.capture.appsLabel} />
                <Card testID="capture-apps-card" style={styles.card}>
                  <Text
                    testID="capture-apps-count"
                    style={[type.bodyStrong, { color: colors.textPrimary }]}
                  >
                    {appsCountLabel(configuredSources.length)}
                  </Text>
                  <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                    {en.capture.appsGuidance}
                  </Text>
                  <Button
                    label={en.capture.chooseApps}
                    variant="tonal"
                    fullWidth
                    onPress={() => {
                      router.push('/settings/capture/apps');
                    }}
                    testID="capture-choose-apps-button"
                  />
                  {watchedRows.length > 0 ? (
                    <View testID="capture-watched-apps" style={styles.watchedList}>
                      {watchedRows.map((row) =>
                        row.app !== null ? (
                          <View
                            key={row.packageName}
                            testID={`capture-watched-app-row-${row.packageName}`}
                            style={styles.watchedRow}
                          >
                            <AppIcon
                              packageName={row.packageName}
                              label={row.app.label}
                              size={32}
                              imageTestID={`capture-watched-app-icon-image-${row.packageName}`}
                              fallbackTestID={`capture-watched-app-icon-fallback-${row.packageName}`}
                            />
                            <Text
                              style={[
                                type.bodyStrong,
                                styles.watchedLabel,
                                { color: colors.textPrimary },
                              ]}
                              numberOfLines={2}
                            >
                              {row.app.label}
                            </Text>
                            <Button
                              label={en.capture.appNotificationSettings}
                              variant="text"
                              disabled={busy}
                              loading={busyAction === `appSettings:${row.packageName}`}
                              loadingLabel={en.capture.appNotificationSettings}
                              onPress={() => {
                                handleOpenAppSettings(row.packageName);
                              }}
                              testID={`capture-watched-app-settings-${row.packageName}`}
                            />
                          </View>
                        ) : (
                          <View
                            key={row.packageName}
                            testID={`capture-watched-app-row-${row.packageName}`}
                            style={styles.watchedRow}
                          >
                            <View style={styles.watchedText}>
                              <Text style={[type.bodyStrong, { color: colors.textPrimary }]}>
                                {row.packageName}
                              </Text>
                              <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                                {en.capture.notInstalled}
                              </Text>
                            </View>
                            <Button
                              label={en.capture.remove}
                              variant="text"
                              labelColor={colors.dangerText}
                              disabled={busy}
                              loading={busyAction === `remove:${row.packageName}`}
                              loadingLabel={en.capture.remove}
                              onPress={() => {
                                handleRemoveMissing(row.packageName);
                              }}
                              testID={`capture-remove-missing-source-${row.packageName}`}
                            />
                          </View>
                        ),
                      )}
                    </View>
                  ) : null}
                </Card>
                {appsError !== null ? (
                  <ErrorNotice
                    view={appsError.view}
                    onDetails={() => {
                      openIncident(appsError.view);
                    }}
                    {...(appsError.canRetrySync
                      ? {
                          onRetry: handleRetrySync,
                          retrying: busyAction === 'syncConfig',
                        }
                      : {})}
                  />
                ) : null}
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
  loading: {
    gap: spacing.md,
  },
  card: {
    gap: spacing.md,
  },
  section: {
    gap: spacing.sm,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  statusText: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
  },
  warningHelp: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    borderRadius: radii.card,
    padding: spacing.lg,
  },
  warningText: {
    flex: 1,
    minWidth: 0,
  },
  watchedList: {
    gap: spacing.sm,
  },
  watchedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.md,
    paddingVertical: spacing.xs,
  },
  watchedLabel: {
    flex: 1,
    minWidth: 0,
  },
  watchedText: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xxs,
  },
});
