/**
 * Category picker bottom sheet for adding a category budget (UX spec §5.6.1).
 * Lists active expense categories that have no current budget.
 */
import { Pressable, StyleSheet, Text } from 'react-native';
import { en } from '@/copy/en';
import { useTheme, useTypography } from '@/design/theme';
import { spacing } from '@/design/tokens';
import type { Category } from '@/domain/categories';
import { CategoryBadge } from '@/ui/CategoryBadge';
import { Sheet } from '@/ui/Sheet';

export interface BudgetCategorySheetProps {
  readonly categories: readonly Category[];
  readonly onSelect: (category: Category) => void;
  readonly onClose: () => void;
}

export function BudgetCategorySheet({ categories, onSelect, onClose }: BudgetCategorySheetProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  return (
    <Sheet
      visible
      onClose={onClose}
      title={en.budgets.categoryPicker.title}
      testID="budget-category-sheet"
    >
      {categories.map((category) => (
        <Pressable
          key={category.id}
          testID={`budget-category-option-${category.id}`}
          onPress={() => {
            onSelect(category);
          }}
          accessibilityRole="button"
          accessibilityLabel={category.name}
          style={({ pressed }) => [
            styles.option,
            pressed ? { backgroundColor: colors.surfaceMuted } : null,
          ]}
        >
          <CategoryBadge iconKey={category.iconKey} colorKey={category.colorKey} size={40} />
          <Text style={[type.bodyStrong, styles.optionName, { color: colors.textPrimary }]}>
            {category.name}
          </Text>
        </Pressable>
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  option: {
    minHeight: 56,
    borderRadius: 14,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  optionName: {
    flex: 1,
    minWidth: 0,
  },
});
