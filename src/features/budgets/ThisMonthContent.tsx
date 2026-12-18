/**
 * This month tab content for Budgets (UX spec §5.6.1): category-sum warning,
 * overall budget card or no-budget card, category budget rows, add-category
 * affordance, and the no-budgets empty state.
 */
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { en } from '@/copy/en';
import {
  budgetCategorySumWarningText,
  budgetOverText,
  budgetRemainingText,
  spentOfParts,
  spentOfText,
} from '@/copy/format';
import { useTheme, useTypography } from '@/design/theme';
import { radii, spacing } from '@/design/tokens';
import type { Category } from '@/domain/categories';
import { formatMoney, type MinorUnits } from '@/domain/money';
import type {
  CategoryBudgetRow,
  OverallBudgetRow,
  ThisMonthBudgetsView,
} from '@/services/budget-service';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { CategoryBadge } from '@/ui/CategoryBadge';
import { EmptyState } from '@/ui/EmptyState';
import { MascotBadge } from '@/ui/MascotBadge';
import { ProgressBar } from '@/ui/ProgressBar';
import { SectionLabel } from '@/ui/SectionLabel';
import { BudgetWarningBanner } from './BudgetWarningBanner';

export interface ThisMonthContentProps {
  readonly view: ThisMonthBudgetsView;
  readonly onOpenOverall: () => void;
  readonly onOpenCategory: (category: Category) => void;
  readonly onAddCategory: () => void;
}

interface SpentOfLineProps {
  readonly spent: MinorUnits;
  readonly budget: MinorUnits;
  readonly textStyle: StyleProp<TextStyle>;
  readonly spentStyle: StyleProp<TextStyle>;
  readonly restStyle: StyleProp<TextStyle>;
  readonly testID?: string;
}

function SpentOfLine({
  spent,
  budget,
  textStyle,
  spentStyle,
  restStyle,
  testID,
}: SpentOfLineProps) {
  const parts = spentOfParts(formatMoney(spent), formatMoney(budget));
  return (
    <Text {...(testID !== undefined ? { testID } : {})} style={[textStyle, restStyle]}>
      {parts.prefix.length > 0 ? parts.prefix : null}
      <Text style={spentStyle}>{parts.spent}</Text>
      {parts.suffix}
    </Text>
  );
}

function remainingOrOverLine(
  remainingMinor: MinorUnits | null,
  overMinor: MinorUnits | null,
): string | null {
  if (overMinor !== null) return budgetOverText(formatMoney(overMinor));
  if (remainingMinor !== null) return budgetRemainingText(formatMoney(remainingMinor));
  return null;
}

function progressValueText(
  spent: MinorUnits,
  budget: MinorUnits,
  overMinor: MinorUnits | null,
): string {
  if (overMinor !== null) return budgetOverText(formatMoney(overMinor));
  return spentOfText(formatMoney(spent), formatMoney(budget));
}

function OverallBudgetCard({
  overall,
  onEdit,
}: {
  readonly overall: OverallBudgetRow;
  readonly onEdit: () => void;
}) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const over = overall.overMinor !== null;
  const statusText = remainingOrOverLine(overall.remainingMinor, overall.overMinor);
  return (
    <Card testID="budget-overall-card" style={styles.overallCard}>
      <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
        {en.budgets.overall.label}
      </Text>
      <SpentOfLine
        spent={overall.spent}
        budget={overall.budget}
        textStyle={type.h3}
        spentStyle={[type.h3, { color: colors.textPrimary }]}
        restStyle={{ color: colors.textSecondary }}
        testID="budget-overall-spent-of"
      />
      <ProgressBar
        testID="budget-overall-progress"
        progress={overall.budget > 0 ? overall.spent / overall.budget : 0}
        tone={over ? 'danger' : 'primary'}
        accessibilityLabel={en.budgets.overall.label}
        accessibilityValueText={progressValueText(overall.spent, overall.budget, overall.overMinor)}
      />
      {statusText !== null ? (
        <Text
          testID="budget-overall-status"
          style={[type.body, { color: over ? colors.dangerText : colors.textSecondary }]}
        >
          {statusText}
        </Text>
      ) : null}
      <Button
        label={en.budgets.overall.editA11y}
        accessibilityLabel={en.budgets.overall.editA11y}
        variant="text"
        onPress={onEdit}
        testID="budget-overall-edit"
        style={styles.editButton}
      />
    </Card>
  );
}

function NoOverallBudgetCard({ onSet }: { readonly onSet: () => void }) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  return (
    <Card
      testID="budget-overall-none"
      style={[styles.noOverallCard, { borderStyle: 'dashed', borderColor: colors.outlineStrong }]}
    >
      <MascotBadge pose="thinking" size={72} />
      <Text style={[type.body, styles.centeredText, { color: colors.textPrimary }]}>
        {en.budgets.overall.none}
      </Text>
      <Button
        label={en.budgets.overall.set}
        variant="primary"
        onPress={onSet}
        testID="budget-overall-set"
      />
    </Card>
  );
}

function CategoryBudgetRowView({
  row,
  onPress,
}: {
  readonly row: CategoryBudgetRow;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const over = row.overMinor !== null;
  const statusText = remainingOrOverLine(row.remainingMinor, row.overMinor);
  return (
    <Pressable
      testID={`budget-category-row-${row.category.id}`}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={row.category.name}
      style={({ pressed }) => [
        styles.categoryRow,
        {
          backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
          borderColor: colors.outline,
        },
      ]}
    >
      <View style={styles.categoryRowHeader}>
        <CategoryBadge iconKey={row.category.iconKey} colorKey={row.category.colorKey} size={40} />
        <Text
          numberOfLines={1}
          style={[type.bodyStrong, styles.categoryRowName, { color: colors.textPrimary }]}
        >
          {row.category.name}
        </Text>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <ChevronRight size={20} strokeWidth={2} color={colors.textTertiary} />
        </View>
      </View>
      <SpentOfLine
        spent={row.spent}
        budget={row.budget}
        textStyle={type.bodySmall}
        spentStyle={[type.bodySmall, { color: colors.textPrimary }]}
        restStyle={{ color: colors.textSecondary }}
      />
      <ProgressBar
        testID={`budget-category-progress-${row.category.id}`}
        progress={row.budget > 0 ? row.spent / row.budget : 0}
        tone={over ? 'danger' : 'primary'}
        accessibilityLabel={row.category.name}
        accessibilityValueText={progressValueText(row.spent, row.budget, row.overMinor)}
      />
      {statusText !== null ? (
        <Text style={[type.bodySmall, { color: over ? colors.dangerText : colors.textSecondary }]}>
          {statusText}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function ThisMonthContent({
  view,
  onOpenOverall,
  onOpenCategory,
  onAddCategory,
}: ThisMonthContentProps) {
  const type = useTypography();
  const colors = useTheme().colors;

  if (!view.hasAnyBudget) {
    return (
      <EmptyState
        testID="budgets-empty-state"
        pose="thinking"
        mascotSize={128}
        mascotAccessibilityLabel={en.a11y.mascot.thinking}
        title={en.budgets.empty.title}
        body={en.budgets.empty.body}
      >
        <Button
          label={en.budgets.overall.set}
          variant="primary"
          fullWidth
          onPress={onOpenOverall}
          testID="budget-overall-set"
        />
        <Button
          label={en.budgets.category.add}
          variant="tonal"
          fullWidth
          onPress={onAddCategory}
          testID="budget-category-add"
        />
      </EmptyState>
    );
  }

  const showCategorySection =
    view.categoryRows.length > 0 || view.availableCategoryOptions.length > 0;
  const warningText =
    view.overall !== null && view.categorySumOverBy !== null
      ? budgetCategorySumWarningText(
          formatMoney(view.categorySum),
          formatMoney(view.categorySumOverBy),
        )
      : null;

  return (
    <View style={styles.contentStack}>
      {warningText !== null ? (
        <BudgetWarningBanner testID="budget-category-sum-warning" text={warningText} />
      ) : null}
      {view.overall !== null ? (
        <OverallBudgetCard overall={view.overall} onEdit={onOpenOverall} />
      ) : (
        <NoOverallBudgetCard onSet={onOpenOverall} />
      )}
      {showCategorySection ? (
        <View style={styles.categorySection}>
          <SectionLabel label={en.budgets.categories.title} />
          {view.categoryRows.map((row) => (
            <CategoryBudgetRowView
              key={row.category.id}
              row={row}
              onPress={() => {
                onOpenCategory(row.category);
              }}
            />
          ))}
          {view.availableCategoryOptions.length > 0 ? (
            <Button
              label={en.budgets.category.add}
              variant="tonal"
              fullWidth
              onPress={onAddCategory}
              testID="budget-category-add"
            />
          ) : (
            <Text
              testID="budget-category-all-set"
              style={[type.caption, { color: colors.textSecondary }]}
            >
              {en.budgets.category.allSet}
            </Text>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  contentStack: {
    gap: spacing.xl,
  },
  overallCard: {
    gap: spacing.sm,
  },
  editButton: {
    alignSelf: 'flex-start',
  },
  noOverallCard: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  centeredText: {
    textAlign: 'center',
  },
  categorySection: {
    gap: spacing.md,
  },
  categoryRow: {
    minHeight: 88,
    borderRadius: radii.card,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  categoryRowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  categoryRowName: {
    flex: 1,
    minWidth: 0,
  },
});
