import { Text, type StyleProp, type TextStyle } from 'react-native';
import { useTheme, useTypography } from '@/design/theme';
import type { TypographyVariant } from '@/design/tokens';
import {
  formatMoney,
  formatSignedExpense,
  formatSignedIncome,
  type MinorUnits,
} from '@/domain/money';

export type MoneyTone = 'default' | 'success' | 'danger' | 'secondary' | 'tertiary';

export interface MoneyTextProps {
  readonly minor: MinorUnits;
  readonly signed?: 'expense' | 'income';
  readonly variant?: TypographyVariant;
  readonly tone?: MoneyTone;
  readonly testID?: string;
  readonly accessibilityLabel?: string;
  readonly style?: StyleProp<TextStyle>;
}

function toneColor(theme: ReturnType<typeof useTheme>, tone: MoneyTone): string {
  switch (tone) {
    case 'default':
      return theme.colors.textPrimary;
    case 'success':
      return theme.colors.successText;
    case 'danger':
      return theme.colors.dangerText;
    case 'secondary':
      return theme.colors.textSecondary;
    case 'tertiary':
      return theme.colors.textTertiary;
  }
}

/** Formatted money text using domain formatting and tabular numerals. */
export function MoneyText({
  minor,
  signed,
  variant = 'amount',
  tone,
  testID,
  accessibilityLabel,
  style,
}: MoneyTextProps) {
  const theme = useTheme();
  const type = useTypography();
  const text =
    signed === 'expense'
      ? formatSignedExpense(minor)
      : signed === 'income'
        ? formatSignedIncome(minor)
        : formatMoney(minor);
  const resolvedTone: MoneyTone = tone ?? (signed === 'income' ? 'success' : 'default');
  return (
    <Text
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      style={[
        type[variant],
        { color: toneColor(theme, resolvedTone), fontVariant: ['tabular-nums'] },
        style,
      ]}
    >
      {text}
    </Text>
  );
}
