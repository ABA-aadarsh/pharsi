/**
 * Budgets screen (UX spec §5.6; FR-050 to FR-060): This month and History
 * segments, overall/category budget cards, category picker sheet, budget
 * editor sheet, loading skeletons, and ErrorState with retry/details.
 */
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { en } from '@/copy/en';
import { createAsyncEventHandler } from '@/core/event-action';
import { useTheme } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import { OVERALL_TARGET, categoryTarget, type BudgetTarget } from '@/domain/budgets';
import type { Category } from '@/domain/categories';
import { monthKeyFromDate } from '@/domain/dates';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useGlobalNotice } from '@/providers/GlobalNoticeProvider';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import { incidentViewFromUnknown, queryKeys, runServiceQuery } from '@/providers/query';
import { ErrorState } from '@/ui/ErrorState';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { SkeletonBlock } from '@/ui/Skeleton';
import { BudgetCategorySheet } from './BudgetCategorySheet';
import { BudgetEditorSheet } from './BudgetEditorSheet';
import { BudgetHistoryContent } from './BudgetHistoryContent';
import { ThisMonthContent } from './ThisMonthContent';

type BudgetSegment = 'thisMonth' | 'history';

interface EditorSelection {
  readonly target: BudgetTarget;
  readonly category: Category | null;
}

export function BudgetsScreen() {
  const theme = useTheme();
  const colors = theme.colors;
  const insets = useSafeAreaInsets();
  const { services, localDate } = useBootstrap();
  const { showGlobalNotice } = useGlobalNotice();
  const { openIncident } = useIncidentSheet();

  const [segment, setSegment] = useState<BudgetSegment>('thisMonth');
  const [selectedScopeId, setSelectedScopeId] = useState<string>('overall');
  const [pickerVisible, setPickerVisible] = useState(false);
  const [editorSelection, setEditorSelection] = useState<EditorSelection | null>(null);

  const monthKey = monthKeyFromDate(localDate);
  const thisMonthQuery = useQuery({
    queryKey: queryKeys.budgets.thisMonth(monthKey),
    queryFn: () =>
      runServiceQuery(() =>
        services.budgets.getThisMonthView({ source: 'budgets', trigger: 'screen_load' }),
      ),
  });

  const historyTarget: BudgetTarget =
    selectedScopeId === 'overall' ? OVERALL_TARGET : categoryTarget(selectedScopeId);
  const historyQuery = useQuery({
    queryKey: queryKeys.budgets.history(selectedScopeId),
    queryFn: () =>
      runServiceQuery(() =>
        services.budgets.getBudgetHistoryView({
          target: historyTarget,
          source: 'budgets',
          trigger: 'screen_load',
        }),
      ),
    enabled: segment === 'history',
  });

  const retryThisMonthAsync = async (): Promise<void> => {
    await thisMonthQuery.refetch();
  };
  const handleRetryThisMonth = createAsyncEventHandler(
    retryThisMonthAsync,
    (error: unknown): void => {
      showGlobalNotice(incidentViewFromUnknown(error));
    },
  );
  const retryHistoryAsync = async (): Promise<void> => {
    await historyQuery.refetch();
  };
  const handleRetryHistory = createAsyncEventHandler(retryHistoryAsync, (error: unknown): void => {
    showGlobalNotice(incidentViewFromUnknown(error));
  });

  const handleSegmentChange = (value: string): void => {
    if (value === 'history') setSegment('history');
    if (value === 'thisMonth') setSegment('thisMonth');
  };

  const openOverallEditor = (): void => {
    setEditorSelection({ target: OVERALL_TARGET, category: null });
  };
  const openCategoryEditor = (category: Category): void => {
    setEditorSelection({ target: categoryTarget(category.id), category });
  };
  const openCategoryPicker = (): void => {
    setPickerVisible(true);
  };
  const handleSelectPickerCategory = (category: Category): void => {
    setPickerVisible(false);
    openCategoryEditor(category);
  };
  const closeEditor = (): void => {
    setEditorSelection(null);
  };

  const thisMonthView = thisMonthQuery.data;
  const historyView = historyQuery.data;
  const thisMonthErrorView = thisMonthQuery.isError
    ? incidentViewFromUnknown(thisMonthQuery.error)
    : null;
  const historyErrorView = historyQuery.isError
    ? incidentViewFromUnknown(historyQuery.error)
    : null;

  const editorKey =
    editorSelection === null
      ? ''
      : editorSelection.target.scope === 'overall'
        ? 'overall'
        : editorSelection.target.categoryId;

  return (
    <View
      testID="budgets-screen"
      style={[styles.root, { backgroundColor: colors.background, paddingTop: insets.top }]}
    >
      <View style={styles.column}>
        <View style={styles.headerWrap}>
          <ScreenHeader title={en.budgets.title} testID="budgets-header" />
          <SegmentedControl
            value={segment}
            onChange={handleSegmentChange}
            options={[
              {
                value: 'thisMonth',
                label: en.budgets.segment.thisMonth,
                testID: 'budgets-segment-this-month',
              },
              {
                value: 'history',
                label: en.budgets.segment.history,
                testID: 'budgets-segment-history',
              },
            ]}
          />
        </View>

        <ScrollView
          key={segment}
          style={styles.scroll}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxxl }]}
          showsVerticalScrollIndicator={false}
        >
          {segment === 'thisMonth' ? (
            thisMonthErrorView !== null ? (
              <ErrorState
                view={thisMonthErrorView}
                onRetry={handleRetryThisMonth}
                onDetails={() => {
                  openIncident(thisMonthErrorView);
                }}
                retrying={thisMonthQuery.isFetching}
                style={styles.errorState}
              />
            ) : thisMonthQuery.isPending || thisMonthView === undefined ? (
              <View testID="budgets-this-month-loading" style={styles.loading}>
                <SkeletonBlock height={148} radius={radii.card} />
                <SkeletonBlock height={132} radius={radii.card} />
                <SkeletonBlock height={64} radius={radii.card} />
              </View>
            ) : (
              <ThisMonthContent
                view={thisMonthView}
                onOpenOverall={openOverallEditor}
                onOpenCategory={openCategoryEditor}
                onAddCategory={openCategoryPicker}
              />
            )
          ) : historyErrorView !== null ? (
            <ErrorState
              view={historyErrorView}
              onRetry={handleRetryHistory}
              onDetails={() => {
                openIncident(historyErrorView);
              }}
              retrying={historyQuery.isFetching}
              style={styles.errorState}
            />
          ) : historyQuery.isPending || historyView === undefined ? (
            <View testID="budgets-history-loading" style={styles.loading}>
              <SkeletonBlock height={112} radius={radii.card} />
              <SkeletonBlock height={112} radius={radii.card} />
              <SkeletonBlock height={112} radius={radii.card} />
            </View>
          ) : (
            <BudgetHistoryContent
              view={historyView}
              selectedScopeId={selectedScopeId}
              onSelectScope={setSelectedScopeId}
            />
          )}
        </ScrollView>
      </View>

      {pickerVisible && thisMonthView !== undefined ? (
        <BudgetCategorySheet
          categories={thisMonthView.availableCategoryOptions}
          onSelect={handleSelectPickerCategory}
          onClose={() => {
            setPickerVisible(false);
          }}
        />
      ) : null}

      {editorSelection !== null ? (
        <BudgetEditorSheet
          key={editorKey}
          target={editorSelection.target}
          category={editorSelection.category}
          onClose={closeEditor}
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
  headerWrap: {
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.md,
    gap: spacing.md,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: layout.screenHorizontalPadding,
    paddingTop: spacing.lg,
    flexGrow: 1,
  },
  errorState: {
    paddingHorizontal: 0,
  },
  loading: {
    gap: spacing.md,
  },
});
