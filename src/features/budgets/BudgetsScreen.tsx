/**
 * Budgets route placeholder for P5. P8 replaces this with This month/History
 * segments, budget cards, picker sheet, and the keypad budget editor.
 */
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { useTheme } from '@/design/theme';
import { layout, spacing } from '@/design/tokens';
import { EmptyState } from '@/ui/EmptyState';
import { ScreenHeader } from '@/ui/ScreenHeader';

export function BudgetsScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      testID="budgets-screen"
      style={[styles.root, { backgroundColor: theme.colors.background }]}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + spacing.xxxl },
        ]}
      >
        <ScreenHeader title={en.budgets.title} />
        <EmptyState
          pose="thinking"
          mascotSize={128}
          mascotAccessibilityLabel={en.a11y.mascot.thinking}
          title={en.budgets.empty.title}
          body={en.budgets.empty.body}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  content: {
    paddingHorizontal: layout.screenHorizontalPadding,
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
    flexGrow: 1,
  },
});
