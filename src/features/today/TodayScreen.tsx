/**
 * Today screen (UX §5.2, FR-035): header/local date, Today and month queries,
 * loading skeletons, ErrorState, the empty state, populated summary/list, and
 * the check-in card when the route carries `checkIn=1`.
 */
import { StyleSheet, Text, View, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { formatLocalDateLabel } from '@/domain/dates';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import { WashBackground } from '@/design/WashBackground';
import { createAsyncEventHandler } from '@/core/event-action';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import { useGlobalNotice } from '@/providers/GlobalNoticeProvider';
import { incidentViewFromUnknown } from '@/providers/query';
import { useToast } from '@/providers/ToastProvider';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { EmptyState } from '@/ui/EmptyState';
import { EntryRow } from '@/ui/EntryRow';
import { ErrorState } from '@/ui/ErrorState';
import { MoneyText } from '@/ui/MoneyText';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SectionLabel } from '@/ui/SectionLabel';
import { SkeletonBlock } from '@/ui/Skeleton';
import { CheckInCard } from './CheckInCard';
import { MonthCard } from './MonthCard';
import { useTodayQueries } from './useTodayQueries';

export interface TodayScreenProps {
  /** Route query `/today?checkIn=1` enables the check-in card. */
  readonly checkIn?: boolean;
}

export function TodayScreen({ checkIn = false }: TodayScreenProps) {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { showGlobalNotice } = useGlobalNotice();
  const { openIncident } = useIncidentSheet();
  const { showToast } = useToast();
  const { localDate } = useBootstrap();
  const { todayQuery, monthQuery } = useTodayQueries();
  const colors = theme.colors;

  const hasError = todayQuery.isError || monthQuery.isError;
  const error = todayQuery.error ?? monthQuery.error;
  const loading = todayQuery.isPending || monthQuery.isPending;
  const todayView = todayQuery.data;
  const monthView = monthQuery.data;

  const retryAsync = async (): Promise<void> => {
    await Promise.all([todayQuery.refetch(), monthQuery.refetch()]);
  };
  const handleRetry = createAsyncEventHandler(retryAsync, (errorValue: unknown) => {
    showGlobalNotice(incidentViewFromUnknown(errorValue));
  });

  const handleSetBudget = (): void => {
    router.navigate('/budgets');
  };
  const handleAddExpense = (): void => {
    router.push('/add');
  };
  const handleAddIncome = (): void => {
    router.push('/add?kind=income');
  };
  const handleOpenEntry = (entryId: string): void => {
    router.push(`/entry/${entryId}`);
  };
  const handleCheckInDone = (): void => {
    showToast({ message: en.today.checkin.doneToast, mascot: true });
    router.replace('/today');
  };

  return (
    <View testID="today-screen" style={[styles.root, { backgroundColor: colors.background }]}>
      <WashBackground>
        <ScrollView
          contentContainerStyle={[
            styles.content,
            {
              paddingTop: insets.top + spacing.md,
              paddingBottom: insets.bottom + spacing.xxxl,
            },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <ScreenHeader
            title={en.today.title}
            subtitle={formatLocalDateLabel(localDate)}
            testID="today-header"
          />

          {hasError ? (
            <ErrorState
              view={incidentViewFromUnknown(error)}
              onRetry={handleRetry}
              onDetails={() => {
                openIncident(incidentViewFromUnknown(error));
              }}
              retrying={todayQuery.isFetching || monthQuery.isFetching}
              style={styles.errorState}
            />
          ) : loading || todayView === undefined || monthView === undefined ? (
            <View testID="today-loading" style={styles.loading}>
              <SkeletonBlock height={132} radius={radii.card} />
              <SkeletonBlock height={64} radius={radii.card} />
              <SkeletonBlock height={64} radius={radii.card} />
              <SkeletonBlock height={40} width="60%" />
            </View>
          ) : (
            <>
              {checkIn ? (
                <CheckInCard
                  recordCount={todayView.entries.length}
                  onAddExpense={handleAddExpense}
                  onAddIncome={handleAddIncome}
                  onDone={handleCheckInDone}
                />
              ) : null}

              <MonthCard view={monthView} onSetBudget={handleSetBudget} />

              {todayView.entries.length === 0 ? (
                checkIn ? (
                  <EmptyState
                    testID="today-empty-state"
                    pose="peek"
                    mascotSize={112}
                    mascotAccessibilityLabel={en.a11y.mascot.peek}
                    title={en.today.empty.title}
                    body={en.today.empty.body}
                  />
                ) : (
                  <EmptyState
                    testID="today-empty-state"
                    pose="peek"
                    mascotSize={132}
                    mascotAccessibilityLabel={en.a11y.mascot.peek}
                    title={en.today.empty.title}
                    body={en.today.empty.body}
                  >
                    <Button
                      label={en.today.empty.addExpense}
                      variant="primary"
                      fullWidth
                      onPress={handleAddExpense}
                      testID="today-add-expense-button"
                    />
                    <Button
                      label={en.today.empty.addIncome}
                      variant="tonal"
                      fullWidth
                      onPress={handleAddIncome}
                      testID="today-add-income-button"
                    />
                  </EmptyState>
                )
              ) : (
                <>
                  <Card testID="today-summary-card" style={styles.summaryCard}>
                    <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                      {en.today.summary.spentToday}
                    </Text>
                    <MoneyText
                      minor={todayView.totals.spent}
                      variant="h1"
                      testID="today-spent-total"
                    />
                    {todayView.totals.received > 0 ? (
                      <View style={styles.receivedRow}>
                        <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                          {en.today.summary.receivedToday}
                        </Text>
                        <MoneyText
                          minor={todayView.totals.received}
                          signed="income"
                          variant="amount"
                          tone="success"
                          testID="today-received-total"
                        />
                      </View>
                    ) : null}
                  </Card>
                  <View style={styles.entriesSection}>
                    <SectionLabel label={en.today.entries.title} />
                    {todayView.entries.map((view) => (
                      <EntryRow
                        key={view.entry.id}
                        entry={view.entry}
                        category={view.category}
                        onPress={() => {
                          handleOpenEntry(view.entry.id);
                        }}
                        testID={`today-entry-${view.entry.id}`}
                      />
                    ))}
                  </View>
                </>
              )}
            </>
          )}
        </ScrollView>
      </WashBackground>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    paddingHorizontal: layout.screenHorizontalPadding,
    gap: spacing.xl,
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
    flexGrow: 1,
  },
  errorState: {
    paddingHorizontal: 0,
  },
  loading: {
    gap: spacing.md,
  },
  summaryCard: {
    gap: spacing.xs,
  },
  receivedRow: {
    marginTop: spacing.xs,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  entriesSection: {
    gap: spacing.xs,
  },
});
