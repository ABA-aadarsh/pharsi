/**
 * History screen (UX spec §5.2/§5.5; FR-040 to FR-043).
 *
 * Month selector with limits from tracking start and earliest entry, full-month
 * summary ignoring filters, type/category filters, grouped SectionList, empty
 * and filtered-empty states, skeletons, and ErrorState keeping the selector.
 */
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, SectionList, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { en } from '@/copy/en';
import { formatDayTotals } from '@/copy/format';
import { createAsyncEventHandler } from '@/core/event-action';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import {
  addMonths,
  monthKeyFromDate,
  monthLabelLong,
  type LocalDate,
  type MonthKey,
} from '@/domain/dates';
import {
  buildHistoryAnalytics,
  filterHistoryEntries,
  groupHistoryEntries,
  isSpendingAnalyticsVisible,
  type HistoryAnalytics,
  type HistoryTypeFilter,
  type SpendChartMode,
} from '@/domain/history-analytics';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useGlobalNotice } from '@/providers/GlobalNoticeProvider';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import { incidentViewFromUnknown, queryKeys, runServiceQuery } from '@/providers/query';
import type { EntryView } from '@/services/entry-service';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { CategoryIcon } from '@/ui/CategoryBadge';
import { Chip } from '@/ui/Chip';
import { EmptyState } from '@/ui/EmptyState';
import { EntryRow } from '@/ui/EntryRow';
import { ErrorState } from '@/ui/ErrorState';
import { MoneyText } from '@/ui/MoneyText';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SkeletonBlock } from '@/ui/Skeleton';
import { CategoryBreakdownCard } from './CategoryBreakdownCard';
import { SpendChartCard } from './SpendChartCard';

interface HistorySection {
  readonly date: LocalDate;
  readonly title: string;
  readonly spentMinor: number;
  readonly receivedMinor: number;
  readonly data: EntryView[];
}

const TYPE_FILTERS: readonly {
  readonly value: HistoryTypeFilter;
  readonly label: string;
  readonly testID: string;
}[] = [
  { value: 'all', label: en.history.filter.allTypes, testID: 'history-filter-type-all' },
  { value: 'expense', label: en.history.filter.expenses, testID: 'history-filter-type-expenses' },
  { value: 'income', label: en.history.filter.income, testID: 'history-filter-type-income' },
];

export function HistoryScreen() {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { services, localDate } = useBootstrap();
  const { openIncident } = useIncidentSheet();
  const { showGlobalNotice } = useGlobalNotice();
  const colors = theme.colors;

  const currentMonthKey = monthKeyFromDate(localDate);
  const [selectedMonth, setSelectedMonth] = useState<MonthKey>(() => monthKeyFromDate(localDate));
  const [typeFilter, setTypeFilter] = useState<HistoryTypeFilter>('all');
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [chartMode, setChartMode] = useState<SpendChartMode>('daily');
  const [fallbackEarliestMonth, setFallbackEarliestMonth] = useState<MonthKey | null>(null);

  const historyQuery = useQuery({
    queryKey: queryKeys.entries.history(selectedMonth),
    queryFn: () =>
      runServiceQuery(() =>
        services.entries.getHistoryView({
          monthKey: selectedMonth,
          source: 'history',
          trigger: 'screen_load',
        }),
      ),
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[2] === selectedMonth ? previousData : undefined,
  });

  const view = historyQuery.data;
  const loadFailed = historyQuery.isError;
  const loading = !loadFailed && (historyQuery.isPending || view === undefined);
  const errorView = loadFailed ? incidentViewFromUnknown(historyQuery.error) : null;
  const earliestMonthKey = view !== undefined ? view.earliestMonthKey : fallbackEarliestMonth;
  const canGoPrevious = earliestMonthKey !== null && selectedMonth > earliestMonthKey;
  const canGoNext = selectedMonth < currentMonthKey;
  const monthHasRecords =
    view !== undefined && view.monthKey === selectedMonth && view.categoryOptions.length > 0;
  const filtersVisible = !loadFailed && monthHasRecords;
  const selectedCategory = useMemo(
    () => view?.categoryOptions.find((category) => category.id === categoryId) ?? null,
    [view, categoryId],
  );
  const effectiveCategoryId = selectedCategory?.id ?? null;
  const filteredEntries = useMemo(
    () =>
      view === undefined ? [] : filterHistoryEntries(view.entries, typeFilter, effectiveCategoryId),
    [view, typeFilter, effectiveCategoryId],
  );
  const analytics = useMemo<HistoryAnalytics | null>(
    () =>
      view === undefined
        ? null
        : buildHistoryAnalytics(
            view.monthKey,
            view.entries,
            selectedCategory?.kind === 'expense' ? selectedCategory.id : null,
          ),
    [view, selectedCategory],
  );
  const chartsVisible =
    analytics !== null &&
    isSpendingAnalyticsVisible(typeFilter, selectedCategory, analytics.totalSpentMinor);
  const sections = useMemo<HistorySection[]>(
    () =>
      view === undefined
        ? []
        : groupHistoryEntries(filteredEntries, localDate).map((group) => ({
            date: group.date,
            title: group.title,
            spentMinor: group.spentMinor,
            receivedMinor: group.receivedMinor,
            data: [...group.entries],
          })),
    [view, filteredEntries, localDate],
  );

  const retryAsync = async (): Promise<void> => {
    await historyQuery.refetch();
  };
  const handleRetry = createAsyncEventHandler(retryAsync, (error: unknown): void => {
    showGlobalNotice(incidentViewFromUnknown(error));
  });

  const handlePreviousMonth = (): void => {
    if (!canGoPrevious) return;
    setFallbackEarliestMonth(view?.earliestMonthKey ?? fallbackEarliestMonth);
    setSelectedMonth(addMonths(selectedMonth, -1));
    setCategoryId(null);
  };

  const handleNextMonth = (): void => {
    if (!canGoNext) return;
    setFallbackEarliestMonth(view?.earliestMonthKey ?? fallbackEarliestMonth);
    setSelectedMonth(addMonths(selectedMonth, 1));
    setCategoryId(null);
  };

  const handleOpenEntry = (entryId: string): void => {
    router.push(`/entry/${entryId}`);
  };

  const handleClearFilters = (): void => {
    setTypeFilter('all');
    setCategoryId(null);
  };

  const handleToggleCategory = (categoryIdToToggle: string): void => {
    setCategoryId(effectiveCategoryId === categoryIdToToggle ? null : categoryIdToToggle);
  };

  const header = (
    <View style={styles.headerWrap}>
      <ScreenHeader title={en.history.title} testID="history-header" />
      <View style={styles.monthSelector}>
        <Pressable
          testID="history-prev-month"
          onPress={handlePreviousMonth}
          disabled={!canGoPrevious}
          accessibilityRole="button"
          accessibilityLabel={en.history.prevMonthA11y}
          accessibilityState={{ disabled: !canGoPrevious }}
          hitSlop={4}
          style={({ pressed }) => [
            styles.monthButton,
            {
              backgroundColor: pressed && canGoPrevious ? colors.surfaceMuted : 'transparent',
              opacity: canGoPrevious ? 1 : 0.4,
            },
          ]}
        >
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <ChevronLeft
              size={24}
              strokeWidth={2}
              color={canGoPrevious ? colors.textPrimary : colors.textTertiary}
            />
          </View>
        </Pressable>
        <Text
          testID="history-month-label"
          accessibilityRole="header"
          style={[type.h3, styles.monthLabel, { color: colors.textPrimary }]}
        >
          {monthLabelLong(selectedMonth)}
        </Text>
        <Pressable
          testID="history-next-month"
          onPress={handleNextMonth}
          disabled={!canGoNext}
          accessibilityRole="button"
          accessibilityLabel={en.history.nextMonthA11y}
          accessibilityState={{ disabled: !canGoNext }}
          hitSlop={4}
          style={({ pressed }) => [
            styles.monthButton,
            {
              backgroundColor: pressed && canGoNext ? colors.surfaceMuted : 'transparent',
              opacity: canGoNext ? 1 : 0.4,
            },
          ]}
        >
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <ChevronRight
              size={24}
              strokeWidth={2}
              color={canGoNext ? colors.textPrimary : colors.textTertiary}
            />
          </View>
        </Pressable>
      </View>

      {loading ? (
        <View testID="history-summary-loading">
          <SkeletonBlock height={96} radius={radii.card} />
        </View>
      ) : null}

      {!loading && !loadFailed && view !== undefined ? (
        <>
          <Card testID="history-summary-card" style={styles.summaryCard}>
            <View style={styles.summaryColumn}>
              <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                {en.history.summary.spent}
              </Text>
              <MoneyText testID="history-summary-spent" minor={view.summary.spent} variant="h3" />
            </View>
            <View style={styles.summaryColumn}>
              <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                {en.history.summary.received}
              </Text>
              <MoneyText
                testID="history-summary-received"
                minor={view.summary.received}
                variant="h3"
              />
            </View>
          </Card>

          {filtersVisible ? (
            <View style={styles.filters}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}
                testID="history-type-filters"
              >
                {TYPE_FILTERS.map((filter) => (
                  <Chip
                    key={filter.value}
                    label={filter.label}
                    selected={typeFilter === filter.value}
                    onPress={() => {
                      setTypeFilter(filter.value);
                    }}
                    testID={filter.testID}
                  />
                ))}
              </ScrollView>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}
                testID="history-category-filters"
              >
                <Chip
                  label={en.history.filter.allCategories}
                  selected={effectiveCategoryId === null}
                  onPress={() => {
                    setCategoryId(null);
                  }}
                  testID="history-filter-category-all"
                />
                {view.categoryOptions.map((category) => {
                  const selected = effectiveCategoryId === category.id;
                  return (
                    <Chip
                      key={category.id}
                      label={category.name}
                      selected={selected}
                      onPress={() => {
                        handleToggleCategory(category.id);
                      }}
                      icon={
                        <CategoryIcon
                          iconKey={category.iconKey}
                          size={18}
                          color={selected ? colors.onPrimaryContainer : colors.textPrimary}
                        />
                      }
                      testID={`history-filter-category-${category.id}`}
                    />
                  );
                })}
              </ScrollView>
            </View>
          ) : null}

          {analytics === null || !filtersVisible ? null : chartsVisible ? (
            <>
              <CategoryBreakdownCard
                breakdown={analytics.breakdown}
                totalSpentMinor={analytics.totalSpentMinor}
                focusedCategoryId={effectiveCategoryId}
                onToggleCategory={handleToggleCategory}
              />
              <SpendChartCard mode={chartMode} onModeChange={setChartMode} analytics={analytics} />
            </>
          ) : view.entries.length > 0 && analytics.totalSpentMinor === 0 ? (
            <Card testID="history-no-spending-card">
              <Text style={[type.body, { color: colors.textSecondary }]}>
                {en.history.analytics.noSpending}
              </Text>
            </Card>
          ) : null}
        </>
      ) : null}
    </View>
  );

  const emptyComponent = loading ? (
    <View testID="history-loading" style={styles.loadingList}>
      <SkeletonBlock height={72} radius={radii.card} />
      <SkeletonBlock height={72} radius={radii.card} />
      <SkeletonBlock height={72} radius={radii.card} />
    </View>
  ) : loadFailed && errorView !== null ? (
    <ErrorState
      view={errorView}
      onRetry={handleRetry}
      onDetails={() => {
        openIncident(errorView);
      }}
      retrying={historyQuery.isFetching}
      style={styles.errorState}
    />
  ) : view !== undefined ? (
    !monthHasRecords ? (
      <EmptyState
        testID="history-empty-state"
        pose="peek"
        mascotSize={112}
        mascotAccessibilityLabel={en.a11y.mascot.peek}
        title={en.history.empty.title}
        body={en.history.empty.body}
      />
    ) : filteredEntries.length === 0 ? (
      <View testID="history-filtered-empty" style={styles.filteredEmpty}>
        <Text style={[type.body, styles.filteredEmptyText, { color: colors.textSecondary }]}>
          {en.history.filteredEmpty}
        </Text>
        <Button
          label={en.history.clearFilters}
          variant="text"
          onPress={handleClearFilters}
          testID="history-clear-filters"
        />
      </View>
    ) : null
  ) : null;

  return (
    <View testID="history-screen" style={[styles.root, { backgroundColor: colors.background }]}>
      <SectionList<EntryView, HistorySection>
        testID="history-list"
        sections={sections}
        keyExtractor={(item) => item.entry.id}
        renderItem={({ item }) => (
          <EntryRow
            entry={item.entry}
            category={item.category}
            onPress={() => {
              handleOpenEntry(item.entry.id);
            }}
            testID={`history-entry-${item.entry.id}`}
          />
        )}
        renderSectionHeader={({ section }) => {
          const totalsText = formatDayTotals(section.spentMinor, section.receivedMinor);
          return (
            <View
              testID={`history-section-header-${section.date}`}
              style={[styles.sectionHeader, { backgroundColor: colors.background }]}
            >
              <Text
                accessibilityRole="header"
                style={[type.label, styles.sectionTitle, { color: colors.textSecondary }]}
              >
                {section.title}
              </Text>
              {totalsText.length > 0 ? (
                <Text
                  testID={`history-day-total-${section.date}`}
                  style={[
                    type.amountSmall,
                    styles.sectionTotal,
                    { color: colors.textPrimary, fontVariant: ['tabular-nums'] },
                  ]}
                >
                  {totalsText}
                </Text>
              ) : null}
            </View>
          );
        }}
        ListHeaderComponent={header}
        ListEmptyComponent={emptyComponent ?? <View />}
        stickySectionHeadersEnabled={false}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + spacing.md,
            paddingBottom: insets.bottom + spacing.xxxl,
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    paddingHorizontal: layout.screenHorizontalPadding,
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
    flexGrow: 1,
  },
  headerWrap: {
    gap: spacing.lg,
  },
  monthSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  monthButton: {
    width: layout.minTouchTarget,
    height: layout.minTouchTarget,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthLabel: {
    flex: 1,
    textAlign: 'center',
  },
  summaryCard: {
    flexDirection: 'row',
    gap: spacing.lg,
  },
  summaryColumn: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
  },
  filters: {
    gap: spacing.sm,
  },
  filterRow: {
    gap: spacing.sm,
    paddingVertical: spacing.xxs,
    paddingRight: spacing.sm,
  },
  loadingList: {
    gap: spacing.md,
    paddingTop: spacing.lg,
  },
  errorState: {
    paddingHorizontal: 0,
  },
  filteredEmpty: {
    alignItems: 'center',
    paddingVertical: spacing.xxxl,
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  filteredEmptyText: {
    textAlign: 'center',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  sectionTitle: {
    flexShrink: 1,
  },
  sectionTotal: {
    flexShrink: 0,
    textAlign: 'right',
    maxWidth: '65%',
  },
});
