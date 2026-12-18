/**
 * Informational category-sum warning banner shared by This month and the
 * overall budget editor (UX spec §5.6.1, §5.6.3).
 */
import { StyleSheet, Text, View } from 'react-native';
import { TriangleAlert } from 'lucide-react-native';
import { useTheme, useTypography } from '@/design/theme';
import { radii, spacing } from '@/design/tokens';

export interface BudgetWarningBannerProps {
  readonly text: string;
  readonly testID?: string;
}

export function BudgetWarningBanner({ text, testID }: BudgetWarningBannerProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  return (
    <View
      {...(testID !== undefined ? { testID } : {})}
      style={[styles.container, { backgroundColor: colors.warningContainer }]}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <TriangleAlert size={22} strokeWidth={2} color={colors.onWarningContainer} />
      </View>
      <Text style={[type.bodySmall, styles.text, { color: colors.onWarningContainer }]}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    borderRadius: radii.card,
    padding: spacing.lg,
  },
  text: {
    flex: 1,
    minWidth: 0,
  },
});
