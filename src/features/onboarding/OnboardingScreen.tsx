/**
 * Onboarding screen (UX §5.1, FR-001). Saves onboarding state first, then
 * reconciles the optional daily reminder with a permission prompt. A reminder
 * technical failure never traps the owner on onboarding; it is surfaced as a
 * global notice after navigating to Today. P10 adds Restore from backup.
 */
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import DateTimePicker, {
  type DateTimePickerChangeEvent,
} from '@react-native-community/datetimepicker';
import { useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { reminderTimeText } from '@/copy/format';
import { buildIncidentNoticeView, type IncidentNoticeView } from '@/copy/presenters';
import { useTheme, useTypography } from '@/design/theme';
import { layout, spacing } from '@/design/tokens';
import { WashBackground } from '@/design/WashBackground';
import { isAppFailure, isCancelled, type AppError, type Cancelled } from '@/domain/errors';
import { fireAndForget } from '@/core/event-action';
import { RestoreLoadingOverlay, RestorePreviewModal, useRestoreFlow } from '@/features/backup';
import { useBootstrap } from '@/providers/bootstrap-context';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import { useGlobalNotice } from '@/providers/GlobalNoticeProvider';
import {
  fallbackNoticeView,
  incidentViewFromError,
  incidentViewFromUnknown,
  invalidateAfterWrite,
} from '@/providers/query';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { MascotBadge } from '@/ui/MascotBadge';

function noticeFromSaveError(error: AppError | Cancelled): IncidentNoticeView | null {
  if (isAppFailure(error)) {
    return buildIncidentNoticeView({
      code: error.code,
      incidentId: error.incidentId,
      summary: error.summary,
    });
  }
  if (isCancelled(error)) return null;
  return fallbackNoticeView();
}

export function OnboardingScreen() {
  const theme = useTheme();
  const type = useTypography();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const {
    services,
    runtime,
    settings,
    themePreference,
    applySettings,
    reconcileReminder,
    resetAfterRestore,
    reportFatalFailure,
    queryClient,
  } = useBootstrap();
  const { openIncident } = useIncidentSheet();
  const { showGlobalNotice } = useGlobalNotice();

  const [reminderEnabled, setReminderEnabled] = useState(settings.reminderEnabled);
  const [reminderHour, setReminderHour] = useState(settings.reminderHour);
  const [reminderMinute, setReminderMinute] = useState(settings.reminderMinute);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failureView, setFailureView] = useState<IncidentNoticeView | null>(null);
  const startingRef = useRef(false);

  const restoreFlow = useRestoreFlow({
    restore: services.restore,
    backup: services.backup,
    source: 'onboarding',
    onRestored: (result) => {
      resetAfterRestore({
        container: result.container,
        settings: result.settings,
        toast: { message: en.restore.restoredToast, mascot: true },
      });
      if (result.reminder !== null && !result.reminder.ok) {
        const view = incidentViewFromError(result.reminder.error);
        if (view !== null) showGlobalNotice(view, { throttled: true });
      }
      router.replace('/today');
    },
    onRecovered: (recovery) => {
      resetAfterRestore({ container: recovery.container, settings: recovery.settings });
    },
    onFatalFailure: reportFatalFailure,
  });
  const restoreBusy = restoreFlow.picking || restoreFlow.applying;
  const activeNotice = failureView ?? restoreFlow.screenError;

  const colors = theme.colors;
  const timeText = reminderTimeText(reminderHour, reminderMinute);
  const pickerDate = new Date(2000, 0, 1, reminderHour, reminderMinute, 0, 0);

  const handlePickerValueChange = (_event: DateTimePickerChangeEvent, selectedDate: Date): void => {
    setPickerVisible(false);
    setReminderHour(selectedDate.getHours());
    setReminderMinute(selectedDate.getMinutes());
  };

  const handlePickerDismiss = (): void => {
    setPickerVisible(false);
  };

  const startAsync = async (): Promise<void> => {
    if (startingRef.current) return;
    startingRef.current = true;
    setSaving(true);
    setFailureView(null);
    try {
      const saved = await services.settings.completeOnboarding({
        themeMode: themePreference,
        reminderEnabled,
        reminderHour,
        reminderMinute,
      });
      if (!saved.ok) {
        const notice = noticeFromSaveError(saved.error);
        if (notice !== null) setFailureView(notice);
        return;
      }
      applySettings(saved.value);
      await invalidateAfterWrite(queryClient);
      if (reminderEnabled) {
        const reconciled = await reconcileReminder({
          allowPermissionPrompt: true,
          source: 'onboarding',
          trigger: 'onboarding_start',
        });
        if (!reconciled.ok) {
          const view = incidentViewFromError(reconciled.error);
          if (view !== null) showGlobalNotice(view);
        }
      }
      router.replace('/today');
    } catch (error: unknown) {
      setFailureView(incidentViewFromUnknown(error));
    } finally {
      startingRef.current = false;
      setSaving(false);
    }
  };

  const handleStartPress = (): void => {
    if (restoreBusy) return;
    fireAndForget(startAsync(), (error: unknown) => {
      setFailureView(incidentViewFromUnknown(error));
    });
  };

  const handleRestorePress = (): void => {
    if (saving || restoreBusy) return;
    setFailureView(null);
    restoreFlow.chooseFile();
  };

  return (
    <WashBackground testID="onboarding-screen">
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: insets.top + spacing.xxxl,
            paddingBottom: insets.bottom + spacing.xxxl,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <MascotBadge
          pose="wave"
          size={160}
          accessibilityLabel={en.a11y.mascot.wave}
          style={styles.mascot}
        />
        <Text accessibilityRole="header" style={[type.h1, { color: colors.textPrimary }]}>
          {en.onboarding.title}
        </Text>
        <Text style={[type.body, styles.body, { color: colors.textSecondary }]}>
          {en.onboarding.body}
        </Text>

        <Card variant="hero" style={styles.reminderCard}>
          <View style={styles.reminderRow}>
            <View style={styles.reminderText}>
              <Text style={[type.h3, { color: colors.textPrimary }]}>
                {en.onboarding.reminder.title}
              </Text>
              <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                {en.onboarding.reminder.body}
              </Text>
            </View>
            <View style={styles.switchWrap}>
              <Switch
                accessibilityLabel={en.onboarding.reminderToggleA11y}
                value={reminderEnabled}
                onValueChange={setReminderEnabled}
                trackColor={{ false: colors.outlineStrong, true: colors.primary }}
                thumbColor={theme.isDark ? colors.onPrimary : colors.surface}
              />
            </View>
          </View>

          {reminderEnabled ? (
            <>
              <Pressable
                testID="onboarding-reminder-time"
                onPress={() => {
                  setPickerVisible(true);
                }}
                accessibilityRole="button"
                accessibilityLabel={`${en.onboarding.reminder.timeLabel}, ${timeText}`}
                style={({ pressed }) => [
                  styles.timeRow,
                  pressed ? { backgroundColor: colors.surfaceMuted } : null,
                ]}
              >
                <Text style={[type.label, { color: colors.textPrimary }]}>
                  {en.onboarding.reminder.timeLabel}
                </Text>
                <View style={styles.timeValue}>
                  <Text style={[type.label, { color: colors.primaryText }]}>{timeText}</Text>
                  <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <ChevronRight size={20} strokeWidth={2} color={colors.textTertiary} />
                  </View>
                </View>
              </Pressable>
              <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                {en.onboarding.reminder.permissionNote}
              </Text>
            </>
          ) : null}

          {pickerVisible ? (
            <DateTimePicker
              testID="onboarding-time-picker"
              value={pickerDate}
              mode="time"
              is24Hour={false}
              display="default"
              onValueChange={handlePickerValueChange}
              onDismiss={handlePickerDismiss}
            />
          ) : null}
        </Card>

        {activeNotice !== null ? (
          <ErrorNotice
            view={activeNotice}
            onDetails={() => {
              openIncident(activeNotice);
            }}
            style={styles.notice}
          />
        ) : null}

        <Button
          label={en.onboarding.primary}
          loadingLabel={en.onboarding.starting}
          loading={saving}
          disabled={saving || restoreBusy}
          fullWidth
          onPress={handleStartPress}
          testID="onboarding-start-button"
        />
        <Button
          label={en.onboarding.restore}
          loadingLabel={en.onboarding.restoring}
          loading={restoreBusy}
          disabled={saving || restoreBusy}
          variant="tonal"
          fullWidth
          onPress={handleRestorePress}
          testID="onboarding-restore-button"
        />
      </ScrollView>
      <RestoreLoadingOverlay visible={restoreFlow.picking} />
      {restoreFlow.prepared !== null ? (
        <RestorePreviewModal
          prepared={restoreFlow.prepared}
          timeZone={runtime.clock.timeZone()}
          applying={restoreFlow.applying}
          errorView={restoreFlow.previewError}
          backupFirstBusy={restoreFlow.backupFirstBusy}
          backupFirstErrorView={restoreFlow.backupFirstError}
          onClose={restoreFlow.closePreview}
          onConfirm={restoreFlow.confirmApply}
          onBackupFirst={restoreFlow.backupFirst}
        />
      ) : null}
    </WashBackground>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: layout.screenHorizontalPadding,
    gap: spacing.lg,
    width: '100%',
    maxWidth: layout.contentMaxWidth,
    alignSelf: 'center',
    flexGrow: 1,
  },
  mascot: {
    alignSelf: 'center',
    marginBottom: spacing.sm,
  },
  body: {
    marginBottom: spacing.sm,
  },
  reminderCard: {
    padding: spacing.xl,
    gap: spacing.lg,
  },
  reminderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  reminderText: {
    flex: 1,
    gap: spacing.xs,
  },
  switchWrap: {
    minWidth: layout.minTouchTarget,
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timeRow: {
    minHeight: layout.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    borderRadius: 12,
    paddingVertical: spacing.xs,
  },
  timeValue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  notice: {
    alignSelf: 'stretch',
  },
});
