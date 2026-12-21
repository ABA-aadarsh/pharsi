/**
 * History category breakdown card (history analytics spec §3.1).
 *
 * Lists month expense categories sorted by spend with a share bar; tapping a
 * row toggles that category as the History focus.
 */
import { Pressable, StyleSheet, Text, View, type DimensionValue } from 'react-native';
import { categoryShareText } from '@/copy/format';
import { en, formatCopy } from '@/copy/en';
import { useTheme, useTypography } from '@/design/theme';
import { CATEGORY_PALETTE, radii, spacing } from '@/design/tokens';
import type { CategorySpendRow } from '@/domain/history-analytics';
import { formatMoney, toTotalMinorUnits, ZERO_MINOR } from '@/domain/money';
import { Card } from '@/ui/Card';
import { CategoryBadge } from '@/ui/CategoryBadge';

export interface CategoryBreakdownCardProps {
  readonly breakdown: readonly CategorySpendRow[];
  readonly totalSpentMinor: number;
  readonly focusedCategoryId: string | null;
  readonly onToggleCategory: (categoryId: string) => void;
}

export function CategoryBreakdownCard({
  breakdown,
  totalSpentMinor,
  focusedCategoryId,
  onToggleCategory,
}: CategoryBreakdownCardProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const totalMoney = formatMoney(toTotalMinorUnits(totalSpentMinor) ?? ZERO_MINOR);

  return (
    <Card testID="history-breakdown-card" style={styles.card}>
      <Text style={[type.h3, { color: colors.textPrimary }]}>
        {en.history.analytics.breakdownTitle}
      </Text>
      <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
        {formatCopy(en.history.analytics.breakdownSpent, { amount: totalMoney })}
      </Text>
      <Text style={[type.caption, { color: colors.textTertiary }]}>
        {en.history.analytics.breakdownHint}
      </Text>
      {breakdown.map((row) => {
        const { category, spentMinor } = row;
        const selected = focusedCategoryId === category.id;
        const dimmed = focusedCategoryId !== null && !selected;
        const shareText = categoryShareText(spentMinor, totalSpentMinor);
        const amountText = formatMoney(toTotalMinorUnits(spentMinor) ?? ZERO_MINOR);
        const fillPercent =
          totalSpentMinor > 0 ? Math.max(3, Math.round((spentMinor / totalSpentMinor) * 100)) : 0;
        const fillColor = CATEGORY_PALETTE[category.colorKey][theme.name].foreground;
        const fillWidth = `${String(fillPercent)}%` as DimensionValue;
        return (
          <Pressable
            key={category.id}
            testID={`history-breakdown-row-${category.id}`}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={formatCopy(en.history.analytics.rowA11y, {
              category: category.name,
              amount: amountText,
              share: shareText,
            })}
            onPress={() => {
              onToggleCategory(category.id);
            }}
            style={[
              styles.row,
              {
                backgroundColor: selected ? colors.primaryContainer : 'transparent',
                borderColor: selected ? colors.primary : 'transparent',
                opacity: dimmed ? 0.55 : 1,
              },
            ]}
          >
            <View style={styles.rowContent}>
              <View style={styles.rowTop}>
                <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <CategoryBadge
                    iconKey={category.iconKey}
                    colorKey={category.colorKey}
                    size={28}
                  />
                </View>
                <Text
                  numberOfLines={2}
                  style={[type.bodyStrong, styles.name, { color: colors.textPrimary }]}
                >
                  {category.name}
                </Text>
                <View style={styles.meta}>
                  <Text
                    style={[
                      type.amountSmall,
                      styles.amount,
                      { color: colors.textPrimary, fontVariant: ['tabular-nums'] },
                    ]}
                  >
                    {amountText}
                  </Text>
                  <Text style={[type.caption, { color: colors.textSecondary }]}>{shareText}</Text>
                </View>
              </View>
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[styles.barTrack, { backgroundColor: colors.surfaceMuted }]}
              >
                <View
                  testID={`history-breakdown-bar-${category.id}`}
                  style={[styles.barFill, { width: fillWidth, backgroundColor: fillColor }]}
                />
              </View>
            </View>
          </Pressable>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
  },
  row: {
    minHeight: 56,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    gap: spacing.sm,
  },
  rowContent: {
    gap: spacing.sm,
  },
  rowTop: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  name: {
    flex: 1,
    flexShrink: 1,
  },
  meta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 1,
  },
  amount: {
    flexShrink: 1,
  },
  barTrack: {
    height: 6,
    borderRadius: radii.pill,
    width: '100%',
    overflow: 'hidden',
  },
  barFill: {
    height: 6,
    borderRadius: radii.pill,
  },
});
