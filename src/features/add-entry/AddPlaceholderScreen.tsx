/**
 * Minimal Add route placeholder for P5: custom modal header with a working
 * Close action, so the centre Add button is navigable and never dead-ends.
 * P6 replaces this with the full amount-first entry form.
 */
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { useTheme } from '@/design/theme';
import { spacing } from '@/design/tokens';
import { ScreenHeader } from '@/ui/ScreenHeader';

export interface AddPlaceholderScreenProps {
  readonly kind?: 'expense' | 'income';
}

export function AddPlaceholderScreen({ kind = 'expense' }: AddPlaceholderScreenProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const title = kind === 'income' ? en.add.title.newIncome : en.add.title.newExpense;
  return (
    <View
      testID="add-screen"
      style={[
        styles.root,
        {
          backgroundColor: theme.colors.background,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      <ScreenHeader
        mode="bar"
        title={title}
        onClose={() => {
          router.back();
        }}
        closeLabel={en.add.closeA11y}
        leadingTestID="add-close-button"
      />
      <View style={styles.body} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  body: {
    flex: 1,
    padding: spacing.xl,
  },
});
