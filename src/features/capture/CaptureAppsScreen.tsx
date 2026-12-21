/**
 * Choose apps screen (capture spec §3.1; architecture spec §6.5). Lists
 * installed launchable apps from the capture service, filters by label case-
 * insensitively, lets the owner toggle watched sources, and saves the full
 * selection from a pinned footer. Initial selection is saved sources
 * intersected with installed apps; missing installed packages are dropped on
 * save. Back discards changes silently.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en, formatCopy } from '@/copy/en';
import type { IncidentNoticeView } from '@/copy/presenters';
import { fireAndForget } from '@/core/event-action';
import { OWN_PACKAGE_NAME } from '@/domain/capture';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import { incidentViewFromUnknown, queryKeys, runServiceQuery } from '@/providers/query';
import { useToast } from '@/providers/ToastProvider';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { ErrorState } from '@/ui/ErrorState';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SkeletonBlock } from '@/ui/Skeleton';
import { TextField } from '@/ui/TextField';
import { AppIcon } from './AppIcon';
import { prepareInstalledApps } from './installedApps';
import { noticeFromCaptureError } from './notice';

const CAPTURE_APPS_QUERY_KEY = [...queryKeys.capture.all, 'apps'] as const;
const LOADING_SKELETON_COUNT = 5;

function sameSelection(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  if (left.size !== right.size) return false;
  for (const packageName of left) {
    if (!right.has(packageName)) return false;
  }
  return true;
}

export function CaptureAppsScreen() {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const colors = theme.colors;
  const { services, queryClient } = useBootstrap();
  const { openIncident } = useIncidentSheet();
  const { showToast } = useToast();

  const appsQuery = useQuery({
    queryKey: CAPTURE_APPS_QUERY_KEY,
    queryFn: async () => {
      const apps = await runServiceQuery(() =>
        services.capture.listInstalledApps({ source: 'capture', trigger: 'screen_load' }),
      );
      const view = await runServiceQuery(() =>
        services.capture.getSettingsView({ source: 'capture', trigger: 'screen_load' }),
      );
      return { apps, savedSources: view.config.sourcePackages };
    },
  });

  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [initialSelection, setInitialSelection] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const initializedRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState<IncidentNoticeView | null>(null);

  useEffect(() => {
    const data = appsQuery.data;
    if (initializedRef.current || data === undefined) return;
    initializedRef.current = true;
    const installedNames = new Set(
      data.apps.filter((app) => app.packageName !== OWN_PACKAGE_NAME).map((app) => app.packageName),
    );
    const initial = new Set(
      data.savedSources.filter(
        (packageName) => packageName !== OWN_PACKAGE_NAME && installedNames.has(packageName),
      ),
    );
    setInitialSelection(initial);
    setSelection(new Set(initial));
  }, [appsQuery.data]);

  const sortedApps = useMemo(
    () => prepareInstalledApps(appsQuery.data?.apps ?? []),
    [appsQuery.data],
  );

  const filteredApps = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (query.length === 0) return sortedApps;
    return sortedApps.filter((app) => app.label.toLowerCase().includes(query));
  }, [search, sortedApps]);

  const dirty = !sameSelection(selection, initialSelection);
  const dataLoaded = appsQuery.data !== undefined;

  const refreshApps = useCallback(async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: CAPTURE_APPS_QUERY_KEY });
  }, [queryClient]);

  const handleRefreshRejection = useCallback((error: unknown): void => {
    setSaveError(noticeFromCaptureError(error));
  }, []);

  const toggleSelection = (packageName: string): void => {
    if (savingRef.current) return;
    setSelection((previous) => {
      const next = new Set(previous);
      if (next.has(packageName)) next.delete(packageName);
      else next.add(packageName);
      return next;
    });
  };

  const handleSave = (): void => {
    if (savingRef.current) return;
    if (!dataLoaded || appsQuery.isError || !dirty) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    fireAndForget(
      (async () => {
        try {
          const packageNames = Array.from(selection).sort();
          const result = await services.capture.saveWatchedApps({
            packageNames,
            source: 'capture',
            trigger: 'mutation',
          });
          if (!result.ok) {
            setSaveError(noticeFromCaptureError(result.error));
            return;
          }
          await queryClient.invalidateQueries({ queryKey: queryKeys.capture.all });
          showToast({ message: en.capture.appsSavedToast });
          router.back();
        } finally {
          savingRef.current = false;
          setSaving(false);
        }
      })(),
      (error: unknown) => {
        setSaveError(noticeFromCaptureError(error));
        savingRef.current = false;
        setSaving(false);
      },
    );
  };

  const queryErrorView = appsQuery.isError ? incidentViewFromUnknown(appsQuery.error) : null;
  const saveDisabled = appsQuery.isPending || appsQuery.isError || !dataLoaded || saving || !dirty;

  return (
    <View
      testID="capture-apps-screen"
      style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}
    >
      <View style={styles.column}>
        <ScreenHeader
          mode="bar"
          title={en.capture.apps.title}
          onBack={() => {
            router.back();
          }}
          leadingTestID="capture-apps-back-button"
        />
        <ScrollView
          testID="capture-apps-scroll"
          style={styles.scroll}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Text
            testID="capture-apps-guidance"
            style={[type.bodySmall, { color: colors.textSecondary }]}
          >
            {en.capture.apps.guidance}
          </Text>
          <TextField
            testID="capture-apps-search"
            accessibilityLabel={en.capture.apps.searchA11y}
            placeholder={en.capture.apps.searchPlaceholder}
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            autoCapitalize="none"
          />

          {queryErrorView !== null ? (
            <ErrorState
              view={queryErrorView}
              onRetry={() => {
                fireAndForget(refreshApps(), handleRefreshRejection);
              }}
              onDetails={() => {
                openIncident(queryErrorView);
              }}
              retrying={appsQuery.isFetching}
            />
          ) : appsQuery.isPending || !dataLoaded ? (
            <View
              testID="capture-apps-loading"
              accessible
              accessibilityLabel={en.capture.apps.loadingA11y}
              style={styles.list}
            >
              {Array.from({ length: LOADING_SKELETON_COUNT }, (_, index) => (
                <SkeletonBlock key={index} height={64} radius={radii.card} />
              ))}
            </View>
          ) : filteredApps.length === 0 ? (
            <View testID="capture-apps-empty" style={styles.empty}>
              <Text
                accessibilityRole="header"
                style={[type.h3, styles.emptyTitle, { color: colors.textPrimary }]}
              >
                {en.capture.apps.emptyTitle}
              </Text>
              <Text style={[type.body, styles.emptyBody, { color: colors.textSecondary }]}>
                {en.capture.apps.emptyBody}
              </Text>
            </View>
          ) : (
            <View style={styles.list}>
              {filteredApps.map((app) => {
                const selected = selection.has(app.packageName);
                return (
                  <Pressable
                    key={app.packageName}
                    testID={`capture-app-row-${app.packageName}`}
                    onPress={() => {
                      toggleSelection(app.packageName);
                    }}
                    disabled={saving}
                    accessibilityRole="switch"
                    accessibilityLabel={formatCopy(en.capture.apps.watchA11y, {
                      app: app.label,
                    })}
                    accessibilityState={{ checked: selected, disabled: saving }}
                    style={({ pressed }) => [
                      styles.row,
                      {
                        backgroundColor: pressed && !saving ? colors.surfaceMuted : colors.surface,
                        borderColor: colors.outline,
                      },
                    ]}
                  >
                    <AppIcon
                      packageName={app.packageName}
                      label={app.label}
                      size={36}
                      imageTestID={`capture-app-icon-image-${app.packageName}`}
                      fallbackTestID={`capture-app-icon-fallback-${app.packageName}`}
                    />
                    <Text
                      style={[type.bodyStrong, styles.rowLabel, { color: colors.textPrimary }]}
                      numberOfLines={2}
                    >
                      {app.label}
                    </Text>
                    <View
                      pointerEvents="none"
                      accessible={false}
                      importantForAccessibility="no"
                      style={styles.switchWrap}
                    >
                      <Switch
                        testID={`capture-app-switch-${app.packageName}`}
                        value={selected}
                        onValueChange={() => {
                          toggleSelection(app.packageName);
                        }}
                        accessible={false}
                        importantForAccessibility="no"
                        pointerEvents="none"
                        trackColor={{ false: colors.outlineStrong, true: colors.primary }}
                        thumbColor={theme.isDark ? colors.onPrimary : colors.surface}
                      />
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
        </ScrollView>

        <View
          testID="capture-apps-footer"
          style={[
            styles.footer,
            {
              borderTopColor: colors.divider,
              paddingBottom: insets.bottom + spacing.md,
            },
          ]}
        >
          {saveError !== null ? (
            <ErrorNotice
              view={saveError}
              onDetails={() => {
                openIncident(saveError);
              }}
            />
          ) : null}
          <Button
            label={en.capture.apps.save}
            variant="primary"
            fullWidth
            loading={saving}
            loadingLabel={en.common.saving}
            disabled={saveDisabled}
            onPress={handleSave}
            testID="capture-apps-save-button"
          />
        </View>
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
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    gap: spacing.md,
  },
  list: {
    gap: spacing.sm,
  },
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: 1,
    borderRadius: radii.card,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  rowLabel: {
    flex: 1,
    minWidth: 0,
  },
  switchWrap: {
    minWidth: layout.minTouchTarget,
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: {
    alignItems: 'center',
    paddingVertical: spacing.xxxl,
    paddingHorizontal: spacing.sm,
    gap: spacing.sm,
  },
  emptyTitle: {
    textAlign: 'center',
  },
  emptyBody: {
    textAlign: 'center',
  },
  footer: {
    borderTopWidth: 1,
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.md,
    gap: spacing.md,
  },
});
