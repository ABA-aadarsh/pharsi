/**
 * One past-month budget row card shared by History and the editor suitability
 * panel (UX spec §5.6.2, §5.6.3; domain spec §9.4–§9.5).
 */
import { StyleSheet, Text } from 'react-native';
import { en } from '@/copy/en';
import {
  budgetMonthBudgetText,
  budgetMonthOverByText,
  budgetMonthSpentText,
  budgetMonthUnderByText,
} from '@/copy/format';
import { useTheme, useTypography } from '@/design/theme';
import { spacing } from '@/design/tokens';
import type { BudgetMonthRow } from '@/domain/budgets';
import { formatMoney } from '@/domain/money';
import { Card } from '@/ui/Card';

export interface BudgetMonthRowViewProps {
  readonly row: BudgetMonthRow;
  readonly label: string;
  readonly compact?: boolean;
  readonly testID?: string;
}

interface StatusLine {
  readonly text: string;
  readonly color: string;
}

function statusLineFor(
  row: BudgetMonthRow,
  colors: ReturnType<typeof useTheme>['colors'],
): StatusLine | null {
  switch (row.status) {
    case 'no_budget':
      return null;
    case 'over':
      return row.differenceMinor === null
        ? null
        : {
            text: budgetMonthOverByText(formatMoney(row.differenceMinor)),
            color: colors.dangerText,
          };
    case 'under':
      return row.differenceMinor === null
        ? null
        : {
            text: budgetMonthUnderByText(formatMoney(row.differenceMinor)),
            color: colors.successText,
          };
    case 'on_budget':
      return { text: en.budget.month.onBudget, color: colors.textSecondary };
  }
}

export function BudgetMonthRowView({
  row,
  label,
  compact = false,
  testID,
}: BudgetMonthRowViewProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const status = statusLineFor(row, colors);
  const budgetText =
    row.budget === null ? en.budget.month.noBudget : budgetMonthBudgetText(formatMoney(row.budget));
  const budgetColor = row.budget === null ? colors.textTertiary : colors.textPrimary;
  return (
    <Card compact={compact} {...(testID !== undefined ? { testID } : {})} style={styles.card}>
      <Text accessibilityRole="header" style={[type.h3, { color: colors.textPrimary }]}>
        {label}
      </Text>
      <Text style={[type.bodySmall, { color: budgetColor }]}>{budgetText}</Text>
      <Text style={[type.bodySmall, { color: colors.textPrimary }]}>
        {budgetMonthSpentText(formatMoney(row.actual))}
      </Text>
      {status !== null ? (
        <Text style={[type.bodySmall, { color: status.color }]}>{status.text}</Text>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.xs,
  },
});
