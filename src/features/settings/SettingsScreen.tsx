/**
 * Settings route placeholder for P5: About section only, with no dead rows.
 * P9 adds Reminders/Appearance/Categories and P10/P11 add Data rows.
 */
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { formatVersionLabel } from '@/copy/format';
import { useTheme, useTypography } from '@/design/theme';
import { layout, spacing } from '@/design/tokens';
import { useBootstrap } from '@/providers/bootstrap-context';
import { Card } from '@/ui/Card';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SectionLabel } from '@/ui/SectionLabel';

export function SettingsScreen() {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const { appInfo } = useBootstrap();
  const colors = theme.colors;
  return (
    <View testID="settings-screen" style={[styles.root, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + spacing.xxxl },
        ]}
      >
        <ScreenHeader title={en.settings.title} />
        <View style={styles.section}>
          <SectionLabel label={en.settings.section.about} />
          <Card style={styles.aboutCard}>
            <Text style={[type.h3, { color: colors.textPrimary }]}>{en.common.appName}</Text>
            <Text
              testID="settings-about-version"
              style={[type.bodySmall, { color: colors.textSecondary }]}
            >
              {formatVersionLabel(appInfo.appVersion, appInfo.buildNumber)}
            </Text>
            <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
              {en.settings.about.tagline}
            </Text>
          </Card>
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
    gap: spacing.xxl,
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
    flexGrow: 1,
  },
  section: {
    gap: spacing.sm,
  },
  aboutCard: {
    gap: spacing.xs,
  },
});
