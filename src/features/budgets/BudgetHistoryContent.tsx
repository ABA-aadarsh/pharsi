/**
 * History tab content for Budgets (UX spec §5.6.2): scope chips, six-month
 * note, newest-first past month cards, and the no-complete-months empty state.
 * Chips stay mounted across pending and error states of the month rows.
 */
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { en } from '@/copy/en';
import type { IncidentNoticeView } from '@/copy/presenters';
import { useTheme, useTypography } from '@/design/theme';
import { radii, spacing } from '@/design/tokens';
import type { BudgetHistoryView } from '@/services/budget-service';
import { CategoryIcon } from '@/ui/CategoryBadge';
import { Chip } from '@/ui/Chip';
import { EmptyState } from '@/ui/EmptyState';
import { ErrorState } from '@/ui/ErrorState';
import { SkeletonBlock } from '@/ui/Skeleton';
import { BudgetMonthRowView } from './BudgetMonthRowView';

export interface BudgetHistoryContentProps {
  readonly view: BudgetHistoryView | null;
  readonly selectedScopeId: string;
  readonly onSelectScope: (scopeId: string) => void;
  readonly errorView: IncidentNoticeView | null;
  readonly onRetry: () => void;
  readonly onDetails: () => void;
  readonly retrying: boolean;
}

export function BudgetHistoryContent({
  view,
  selectedScopeId,
  onSelectScope,
  errorView,
  onRetry,
  onDetails,
  retrying,
}: BudgetHistoryContentProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const scopes = view?.scopes ?? [];
  return (
    <View style={styles.root}>
      {scopes.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scopeRow}
          testID="budget-history-scopes"
        >
          {scopes.map((scope) => {
            const selected = scope.targetKey === selectedScopeId;
            const label =
              scope.category === null ? en.budgets.history.scopeOverall : scope.category.name;
            return (
              <Chip
                key={scope.targetKey}
                label={label}
                selected={selected}
                onPress={() => {
                  onSelectScope(scope.targetKey);
                }}
                {...(scope.category !== null
                  ? {
                      icon: (
                        <CategoryIcon
                          iconKey={scope.category.iconKey}
                          size={18}
                          color={selected ? colors.onPrimaryContainer : colors.textPrimary}
                        />
                      ),
                    }
                  : {})}
                testID={`budget-history-scope-${scope.targetKey}`}
              />
            );
          })}
        </ScrollView>
      ) : null}

      {view?.hasMoreThanSixMonths === true ? (
        <Text
          testID="budget-history-six-month-note"
          style={[type.caption, { color: colors.textSecondary }]}
        >
          {en.budgets.history.sixMonthNote}
        </Text>
      ) : null}

      {errorView !== null ? (
        <ErrorState
          view={errorView}
          onRetry={onRetry}
          onDetails={onDetails}
          retrying={retrying}
          style={styles.errorState}
        />
      ) : view === null ? (
        <View testID="budgets-history-loading" style={styles.loading}>
          <SkeletonBlock height={112} radius={radii.card} />
          <SkeletonBlock height={112} radius={radii.card} />
          <SkeletonBlock height={112} radius={radii.card} />
        </View>
      ) : view.months.length === 0 ? (
        <EmptyState
          testID="budget-history-empty"
          pose="peek"
          mascotSize={112}
          mascotAccessibilityLabel={en.a11y.mascot.peek}
          title={en.budgets.history.empty.title}
          body={en.budgets.history.empty.body}
        />
      ) : (
        <View style={styles.monthList}>
          {view.months.map((row) => (
            <BudgetMonthRowView
              key={row.monthKey}
              row={row}
              label={row.labelLong}
              testID={`budget-history-month-${String(row.monthKey)}`}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: spacing.lg,
  },
  scopeRow: {
    gap: spacing.sm,
    paddingVertical: spacing.xxs,
    paddingRight: spacing.sm,
  },
  monthList: {
    gap: spacing.md,
  },
  loading: {
    gap: spacing.md,
  },
  errorState: {
    paddingHorizontal: 0,
  },
});
