import { StyleSheet, Text } from 'react-native';
import { en } from '@/copy/en';
import {
  noBudgetSpentText,
  overBudgetText,
  remainingText,
  spentOfBudgetText,
  spentOfText,
} from '@/copy/format';
import { useTheme, useTypography } from '@/design/theme';
import { spacing } from '@/design/tokens';
import { formatMoney } from '@/domain/money';
import type { ThisMonthBudgetsView } from '@/services/budget-service';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ProgressBar } from '@/ui/ProgressBar';

export interface MonthCardProps {
  readonly view: ThisMonthBudgetsView;
  readonly onSetBudget: () => void;
}

/** This-month card on Today: overall budget progress or spent amount + budget link. */
export function MonthCard({ view, onSetBudget }: MonthCardProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const overall = view.overall;
  return (
    <Card testID="today-month-card" style={styles.card}>
      <Text style={[type.h3, { color: colors.textPrimary }]}>{en.today.month.title}</Text>
      {overall !== null ? (
        <>
          <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
            {en.today.month.overallLabel}
          </Text>
          <Text style={[type.body, { color: colors.textPrimary }]}>
            {spentOfBudgetText(formatMoney(overall.spent), formatMoney(overall.budget))}
          </Text>
          <ProgressBar
            testID="today-month-progress"
            progress={overall.budget > 0 ? overall.spent / overall.budget : 0}
            tone={overall.overMinor !== null ? 'danger' : 'primary'}
            accessibilityLabel={en.today.month.title}
            accessibilityValueText={
              overall.overMinor !== null
                ? overBudgetText(formatMoney(overall.overMinor))
                : spentOfText(formatMoney(overall.spent), formatMoney(overall.budget))
            }
          />
          {overall.overMinor !== null ? (
            <Text style={[type.body, { color: colors.dangerText }]}>
              {overBudgetText(formatMoney(overall.overMinor))}
            </Text>
          ) : overall.remainingMinor !== null ? (
            <Text style={[type.body, { color: colors.textSecondary }]}>
              {remainingText(formatMoney(overall.remainingMinor))}
            </Text>
          ) : null}
        </>
      ) : (
        <>
          <Text style={[type.body, { color: colors.textPrimary }]}>
            {noBudgetSpentText(formatMoney(view.overallSpent))}
          </Text>
          <Button
            label={en.today.month.setBudget}
            variant="text"
            onPress={onSetBudget}
            testID="today-set-budget-link"
          />
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
  },
});
