/**
 * Diagnostics route placeholder for P5 so Incident details -> Open Diagnostics
 * is never a dead link. P11 replaces this with the full Diagnostics screen.
 */
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { useTheme, useTypography } from '@/design/theme';
import { layout, spacing } from '@/design/tokens';
import { ScreenHeader } from '@/ui/ScreenHeader';

export function DiagnosticsPlaceholderScreen() {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  return (
    <View
      testID="diagnostics-screen"
      style={[styles.root, { backgroundColor: theme.colors.background }]}
    >
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + spacing.xxxl },
        ]}
      >
        <ScreenHeader
          mode="bar"
          title={en.diagnostics.title}
          onBack={() => {
            router.back();
          }}
          leadingTestID="diagnostics-back-button"
        />
        <View style={styles.body}>
          <Text style={[type.body, { color: theme.colors.textSecondary }]}>
            {en.diagnostics.incidents.empty}
          </Text>
          <Text style={[type.bodySmall, { color: theme.colors.textSecondary }]}>
            {en.incident.privacyNote}
          </Text>
        </View>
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
    gap: spacing.xl,
  },
  body: {
    gap: spacing.sm,
  },
});
