import { StyleSheet, Text, View } from 'react-native';
import { en } from '@/copy/en';
import { useTheme } from '@/design/theme';
import { layout, spacing, typography } from '@/design/tokens';

/**
 * Phase 0 placeholder root gate. The real gate (Recovery, Onboarding, or the
 * tab shell) and providers arrive in later phases.
 */
export default function RootGatePlaceholder() {
  const theme = useTheme();
  return (
    <View
      testID="root-gate"
      style={[styles.container, { backgroundColor: theme.colors.background }]}
    >
      <Text
        accessibilityRole="header"
        style={[styles.title, typography.h1, { color: theme.colors.textPrimary }]}
      >
        {en.common.appName}
      </Text>
      <Text style={[styles.subtitle, typography.body, { color: theme.colors.textSecondary }]}>
        {en.today.empty.title}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: layout.screenHorizontalPadding,
  },
  title: {
    textAlign: 'center',
  },
  subtitle: {
    marginTop: spacing.sm,
    textAlign: 'center',
  },
});
