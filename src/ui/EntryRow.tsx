import { Pressable, StyleSheet, Text, View } from 'react-native';
import { editEntryA11yLabel } from '@/copy/format';
import { useTheme, useTypography } from '@/design/theme';
import { spacing } from '@/design/tokens';
import type { Category } from '@/domain/categories';
import type { Entry } from '@/domain/entries';
import { signedEntryAmountText } from '@/domain/entries';
import { CategoryBadge } from './CategoryBadge';
import { MoneyText } from './MoneyText';

export interface EntryRowProps {
  readonly entry: Entry;
  readonly category: Category;
  readonly onPress?: () => void;
  readonly testID?: string;
}

/** Shared record row (UX §5.4). Entire row is a button when onPress is given. */
export function EntryRow({ entry, category, onPress, testID }: EntryRowProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const signedText = signedEntryAmountText(entry);
  const a11yLabel = editEntryA11yLabel(category.name, signedText, entry.note);
  const content = (
    <>
      <CategoryBadge iconKey={category.iconKey} colorKey={category.colorKey} size={40} />
      <View style={styles.textBlock}>
        <Text numberOfLines={1} style={[type.bodyStrong, { color: colors.textPrimary }]}>
          {category.name}
        </Text>
        {entry.note !== null ? (
          <Text numberOfLines={1} style={[type.bodySmall, { color: colors.textSecondary }]}>
            {entry.note}
          </Text>
        ) : null}
      </View>
      <MoneyText
        minor={entry.amountMinor}
        signed={entry.kind}
        variant="amount"
        tone={entry.kind === 'income' ? 'success' : 'default'}
      />
    </>
  );

  if (onPress !== undefined) {
    return (
      <Pressable
        testID={testID}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={a11yLabel}
        style={({ pressed }) => [
          styles.row,
          pressed ? { backgroundColor: colors.surfaceMuted } : null,
        ]}
      >
        {content}
      </Pressable>
    );
  }

  return (
    <View testID={testID} accessible accessibilityLabel={a11yLabel} style={styles.row}>
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 64,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderRadius: 12,
  },
  textBlock: {
    flex: 1,
    minWidth: 0,
  },
});
