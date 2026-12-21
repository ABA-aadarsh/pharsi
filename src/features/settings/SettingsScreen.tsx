/**
 * Settings root (UX §5.7, FR-070/071/073): Reminders, Appearance, Categories
 * row, Data rows (Backup & restore, Diagnostics), and About. Each row has a
 * working destination; no incident count or badge is shown on Diagnostics.
 */
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import {
  ArchiveRestore,
  ChevronRight,
  MessageSquareText,
  NotebookPen,
  Tags,
} from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { formatVersionLabel, settingsBackupSubtitle } from '@/copy/format';
import { ageInLocalDays, isBackupStale } from '@/domain/dates';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import { useBootstrap } from '@/providers/bootstrap-context';
import { queryKeys, runServiceQuery } from '@/providers/query';
import { Card } from '@/ui/Card';
import { ScreenHeader } from '@/ui/ScreenHeader';
import { SectionLabel } from '@/ui/SectionLabel';
import { SkeletonBlock } from '@/ui/Skeleton';
import { AppearanceCard } from './AppearanceCard';
import { ReminderCard } from './ReminderCard';

export function SettingsScreen() {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { appInfo, services, runtime, settings } = useBootstrap();
  const colors = theme.colors;
  const backupQuery = useQuery({
    queryKey: queryKeys.backupStatus,
    queryFn: () =>
      runServiceQuery(() =>
        services.settings.getSettings({ source: 'settings', trigger: 'screen_load' }),
      ),
  });
  const fallbackAgeDays =
    settings.lastBackupAt === null
      ? null
      : ageInLocalDays(settings.lastBackupAt, runtime.clock.now(), runtime.clock.timeZone());
  const backupAgeDays = backupQuery.isError
    ? fallbackAgeDays
    : backupQuery.data !== undefined
      ? backupQuery.data.backup.ageDays
      : undefined;
  const backupSubtitleStale = isBackupStale(backupAgeDays ?? null);
  return (
    <View testID="settings-screen" style={[styles.root, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + spacing.xxxl },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <ScreenHeader title={en.settings.title} />

        <View style={styles.section}>
          <SectionLabel label={en.settings.section.reminders} />
          <ReminderCard />
        </View>

        <View style={styles.section}>
          <SectionLabel label={en.settings.section.appearance} />
          <AppearanceCard />
        </View>

        <View style={styles.section}>
          <Card compact style={styles.rowCard}>
            <Pressable
              testID="settings-categories-row"
              onPress={() => {
                router.push('/settings/categories');
              }}
              accessibilityRole="button"
              accessibilityLabel={en.settings.section.categories}
              accessibilityHint={en.settings.categories.subtitle}
              style={({ pressed }) => [
                styles.row,
                pressed ? { backgroundColor: colors.surfaceMuted } : null,
              ]}
            >
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[styles.rowIcon, { backgroundColor: colors.primaryContainer }]}
              >
                <Tags size={20} strokeWidth={2} color={colors.onPrimaryContainer} />
              </View>
              <View style={styles.rowText}>
                <Text style={[type.bodyStrong, { color: colors.textPrimary }]}>
                  {en.settings.section.categories}
                </Text>
                <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                  {en.settings.categories.subtitle}
                </Text>
              </View>
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <ChevronRight size={20} strokeWidth={2} color={colors.textTertiary} />
              </View>
            </Pressable>
          </Card>
        </View>

        <View style={styles.section}>
          <SectionLabel label={en.settings.section.capture} />
          <Card compact style={styles.rowCard}>
            <Pressable
              testID="settings-capture-row"
              onPress={() => {
                router.push('/settings/capture');
              }}
              accessibilityRole="button"
              accessibilityLabel={en.settings.section.capture}
              accessibilityHint={en.settings.capture.subtitle}
              style={({ pressed }) => [
                styles.row,
                pressed ? { backgroundColor: colors.surfaceMuted } : null,
              ]}
            >
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[styles.rowIcon, { backgroundColor: colors.primaryContainer }]}
              >
                <MessageSquareText size={20} strokeWidth={2} color={colors.onPrimaryContainer} />
              </View>
              <View style={styles.rowText}>
                <Text style={[type.bodyStrong, { color: colors.textPrimary }]}>
                  {en.settings.section.capture}
                </Text>
                <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                  {en.settings.capture.subtitle}
                </Text>
              </View>
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <ChevronRight size={20} strokeWidth={2} color={colors.textTertiary} />
              </View>
            </Pressable>
          </Card>
        </View>

        <View style={styles.section}>
          <SectionLabel label={en.settings.section.data} />
          <Card compact style={styles.rowCard}>
            <Pressable
              testID="settings-backup-row"
              onPress={() => {
                router.push('/settings/backup');
              }}
              accessibilityRole="button"
              accessibilityLabel={en.settings.backup.rowTitle}
              accessibilityHint={
                backupAgeDays === undefined
                  ? en.settings.backup.rowTitle
                  : settingsBackupSubtitle(backupAgeDays)
              }
              style={({ pressed }) => [
                styles.row,
                pressed ? { backgroundColor: colors.surfaceMuted } : null,
              ]}
            >
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[styles.rowIcon, { backgroundColor: colors.primaryContainer }]}
              >
                <ArchiveRestore size={20} strokeWidth={2} color={colors.onPrimaryContainer} />
              </View>
              <View style={styles.rowText}>
                <Text style={[type.bodyStrong, { color: colors.textPrimary }]}>
                  {en.settings.backup.rowTitle}
                </Text>
                {backupAgeDays === undefined ? (
                  <SkeletonBlock
                    testID="settings-backup-subtitle-loading"
                    width={180}
                    height={14}
                  />
                ) : (
                  <Text
                    testID="settings-backup-subtitle"
                    style={[
                      type.bodySmall,
                      { color: backupSubtitleStale ? colors.warningText : colors.textSecondary },
                    ]}
                  >
                    {settingsBackupSubtitle(backupAgeDays)}
                  </Text>
                )}
              </View>
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <ChevronRight size={20} strokeWidth={2} color={colors.textTertiary} />
              </View>
            </Pressable>
            <Pressable
              testID="settings-diagnostics-row"
              onPress={() => {
                router.push('/settings/diagnostics');
              }}
              accessibilityRole="button"
              accessibilityLabel={en.settings.diagnostics.rowTitle}
              accessibilityHint={en.settings.diagnostics.subtitle}
              style={({ pressed }) => [
                styles.row,
                styles.rowDivider,
                { borderTopColor: colors.outline },
                pressed ? { backgroundColor: colors.surfaceMuted } : null,
              ]}
            >
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[styles.rowIcon, { backgroundColor: colors.primaryContainer }]}
              >
                <NotebookPen size={20} strokeWidth={2} color={colors.onPrimaryContainer} />
              </View>
              <View style={styles.rowText}>
                <Text style={[type.bodyStrong, { color: colors.textPrimary }]}>
                  {en.settings.diagnostics.rowTitle}
                </Text>
                <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                  {en.settings.diagnostics.subtitle}
                </Text>
              </View>
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <ChevronRight size={20} strokeWidth={2} color={colors.textTertiary} />
              </View>
            </Pressable>
          </Card>
        </View>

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
  rowCard: {
    padding: 0,
  },
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radii.card,
  },
  rowDivider: {
    borderTopWidth: 1,
    borderTopLeftRadius: 0,
    borderTopRightRadius: 0,
  },
  rowIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.badge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xxs,
  },
  aboutCard: {
    gap: spacing.xs,
  },
});
