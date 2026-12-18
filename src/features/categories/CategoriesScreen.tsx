/**
 * Categories list screen (UX spec §5.8; FR-020 to FR-024).
 *
 * Active/archived categories per kind, Expense/Income segmented control
 * defaulting to Expense, add/edit navigation, direct restore from archived
 * rows, loading skeletons, and ErrorState / ErrorNotice handling.
 */
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { en } from '@/copy/en';
import { categoryRestoreA11yLabel, formatArchivedLabel } from '@/copy/format';
import type { IncidentNoticeView } from '@/copy/presenters';
import { createAsyncEventHandler, fireAndForget } from '@/core/event-action';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import type { Category, CategoryKind } from '@/domain/categories';
import { isKind } from '@/domain/validation';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useGlobalNotice } from '@/providers/GlobalNoticeProvider';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import {
  incidentViewFromUnknown,
  invalidateAfterWrite,
  queryKeys,
  runServiceQuery,
} from '@/providers/query';
import { useToast } from '@/providers/ToastProvider';
import { Button } from '@/ui/Button';
import { CategoryBadge } from '@/ui/CategoryBadge';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { ErrorState } from '@/ui/ErrorState';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SectionLabel } from '@/ui/SectionLabel';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { SkeletonBlock } from '@/ui/Skeleton';
import { mapCategoryServiceError } from './error-mapping';

export interface CategoriesScreenProps {
  /** Route query `kind`; defaults to Expense. */
  readonly initialKind?: CategoryKind;
}

const SKELETON_ROWS = [0, 1, 2, 3] as const;

interface CategoryRowProps {
  readonly category: Category;
  readonly onPress: () => void;
  readonly archived?: boolean;
}

function CategoryRow({ category, onPress, archived = false }: CategoryRowProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  return (
    <Pressable
      testID={`category-row-${category.id}`}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={category.name}
      style={({ pressed }) => [
        styles.row,
        archived ? [styles.archivedRowBody, { opacity: 0.8 }] : null,
        pressed ? { backgroundColor: colors.surfaceMuted } : null,
      ]}
    >
      <CategoryBadge iconKey={category.iconKey} colorKey={category.colorKey} size={40} />
      <Text
        numberOfLines={1}
        style={[type.bodyStrong, styles.rowName, { color: colors.textPrimary }]}
      >
        {category.name}
      </Text>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <ChevronRight size={20} strokeWidth={2} color={colors.textTertiary} />
      </View>
    </Pressable>
  );
}

export function CategoriesScreen({ initialKind = 'expense' }: CategoriesScreenProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { services, queryClient } = useBootstrap();
  const { showToast } = useToast();
  const { openIncident } = useIncidentSheet();
  const { showGlobalNotice } = useGlobalNotice();

  const [kind, setKind] = useState<CategoryKind>(initialKind);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restoreErrorView, setRestoreErrorView] = useState<IncidentNoticeView | null>(null);
  const [restoreInlineMessage, setRestoreInlineMessage] = useState<string | null>(null);
  const restoreBusyRef = useRef(false);

  const categoriesQuery = useQuery({
    queryKey: queryKeys.categories.list(kind),
    queryFn: () =>
      runServiceQuery(() =>
        services.categories.listCategories({
          kind,
          includeArchived: true,
          source: 'settings',
          trigger: 'screen_load',
        }),
      ),
  });

  const retryAsync = async (): Promise<void> => {
    await categoriesQuery.refetch();
  };
  const handleRetry = createAsyncEventHandler(retryAsync, (error: unknown): void => {
    showGlobalNotice(incidentViewFromUnknown(error));
  });

  const handleKindChange = (value: string): void => {
    if (!isKind(value)) return;
    setKind(value);
    setRestoreErrorView(null);
    setRestoreInlineMessage(null);
  };

  const handleOpenCategory = (categoryId: string): void => {
    router.push(`/settings/category-edit?id=${encodeURIComponent(categoryId)}`);
  };

  const handleAddCategory = (): void => {
    router.push(`/settings/category-edit?kind=${kind}`);
  };

  const restoreFromListAsync = async (category: Category): Promise<void> => {
    if (restoreBusyRef.current) return;
    restoreBusyRef.current = true;
    setRestoringId(category.id);
    setRestoreErrorView(null);
    setRestoreInlineMessage(null);
    try {
      const result = await services.categories.restoreCategory(category.id, {
        source: 'settings',
        trigger: 'mutation',
      });
      if (!result.ok) {
        const outcome = mapCategoryServiceError(result.error, kind);
        switch (outcome.kind) {
          case 'name':
          case 'inline':
            setRestoreInlineMessage(outcome.message);
            return;
          case 'notice':
            setRestoreErrorView(outcome.view);
            return;
          case 'ignored':
            return;
        }
      }
      await invalidateAfterWrite(queryClient);
      showToast({ message: en.categories.restoredToast, mascot: true });
    } catch (error: unknown) {
      setRestoreErrorView(incidentViewFromUnknown(error));
    } finally {
      restoreBusyRef.current = false;
      setRestoringId(null);
    }
  };

  const handleRestoreCategory = (category: Category): void => {
    fireAndForget(restoreFromListAsync(category), (error: unknown): void => {
      setRestoreErrorView(incidentViewFromUnknown(error));
    });
  };

  const categories = categoriesQuery.data ?? [];
  const active = categories.filter((category) => !category.isArchived);
  const archived = categories.filter((category) => category.isArchived);
  const errorView = categoriesQuery.isError ? incidentViewFromUnknown(categoriesQuery.error) : null;

  return (
    <View
      testID="categories-screen"
      style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}
    >
      <View style={styles.column}>
        <ScreenHeader
          mode="bar"
          title={en.categories.title}
          onBack={() => {
            router.back();
          }}
          leadingTestID="categories-back-button"
        />

        <View style={styles.segmentWrap}>
          <SegmentedControl
            value={kind}
            onChange={handleKindChange}
            options={[
              {
                value: 'expense',
                label: en.common.expense,
                accessibilityLabel: en.common.expense,
                testID: 'categories-tab-expense',
              },
              {
                value: 'income',
                label: en.common.income,
                accessibilityLabel: en.common.income,
                testID: 'categories-tab-income',
              },
            ]}
          />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxxl }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {errorView !== null ? (
            <ErrorState
              view={errorView}
              onRetry={handleRetry}
              onDetails={() => {
                openIncident(errorView);
              }}
              retrying={categoriesQuery.isFetching}
              style={styles.errorState}
            />
          ) : categoriesQuery.isPending ? (
            <View testID="categories-loading" style={styles.loadingList}>
              {SKELETON_ROWS.map((row) => (
                <View key={row} style={styles.skeletonRow}>
                  <SkeletonBlock width={40} height={40} radius={radii.badge} />
                  <SkeletonBlock width="55%" height={20} radius={radii.badge} />
                </View>
              ))}
            </View>
          ) : (
            <>
              <View style={styles.activeSection}>
                {active.map((category) => (
                  <CategoryRow
                    key={category.id}
                    category={category}
                    onPress={() => {
                      handleOpenCategory(category.id);
                    }}
                  />
                ))}
                <Button
                  label={en.categories.add}
                  variant="tonal"
                  fullWidth
                  onPress={handleAddCategory}
                  testID="categories-add-button"
                  style={styles.addButton}
                />
              </View>

              {archived.length > 0 ? (
                <View testID="categories-archived-section" style={styles.archivedSection}>
                  <View style={styles.archivedHeader}>
                    <SectionLabel
                      label={formatArchivedLabel(archived.length)}
                      testID="categories-archived-label"
                    />
                    <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                      {en.categories.archivedNote}
                    </Text>
                  </View>

                  {restoreErrorView !== null ? (
                    <ErrorNotice
                      view={restoreErrorView}
                      onDetails={() => {
                        openIncident(restoreErrorView);
                      }}
                    />
                  ) : null}

                  {archived.map((category) => (
                    <View key={category.id} style={styles.archivedRow}>
                      <CategoryRow
                        category={category}
                        archived
                        onPress={() => {
                          handleOpenCategory(category.id);
                        }}
                      />
                      <Button
                        label={en.categories.restore}
                        variant="text"
                        accessibilityLabel={categoryRestoreA11yLabel(category.name)}
                        loading={restoringId === category.id}
                        loadingLabel={en.common.saving}
                        disabled={restoringId !== null}
                        onPress={() => {
                          handleRestoreCategory(category);
                        }}
                        testID={`category-restore-${category.id}`}
                      />
                    </View>
                  ))}

                  {restoreInlineMessage !== null ? (
                    <Text
                      testID="categories-restore-error"
                      accessibilityLiveRegion="polite"
                      style={[type.bodySmall, { color: colors.dangerText }]}
                    >
                      {restoreInlineMessage}
                    </Text>
                  ) : null}
                </View>
              ) : null}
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
  segmentWrap: {
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.sm,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.lg,
    gap: spacing.xxl,
    flexGrow: 1,
  },
  activeSection: {
    gap: spacing.xs,
  },
  row: {
    minHeight: 60,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: radii.badge,
  },
  rowName: {
    flex: 1,
    minWidth: 0,
  },
  addButton: {
    marginTop: spacing.sm,
  },
  archivedSection: {
    gap: spacing.sm,
  },
  archivedHeader: {
    gap: spacing.xs,
  },
  archivedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  archivedRowBody: {
    flex: 1,
  },
  loadingList: {
    gap: spacing.md,
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 60,
  },
  errorState: {
    paddingHorizontal: 0,
  },
});
