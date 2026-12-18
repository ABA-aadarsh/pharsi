/**
 * History route placeholder for P5. P6 replaces this with the month selector,
 * filters, summary, grouped list, and empty states.
 */
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { useTheme } from '@/design/theme';
import { layout, spacing } from '@/design/tokens';
import { EmptyState } from '@/ui/EmptyState';
import { ScreenHeader } from '@/ui/ScreenHeader';

export function HistoryScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      testID="history-screen"
      style={[styles.root, { backgroundColor: theme.colors.background }]}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + spacing.xxxl },
        ]}
      >
        <ScreenHeader title={en.history.title} />
        <EmptyState
          pose="peek"
          mascotSize={112}
          mascotAccessibilityLabel={en.a11y.mascot.peek}
          title={en.history.empty.title}
          body={en.history.empty.body}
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
