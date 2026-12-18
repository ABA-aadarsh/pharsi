/**
 * Settings Reminders card (UX §5.7, FR-032/033/073).
 *
 * Owns the reminder state query, preference/time persistence, reconcile
 * actions, and inline ErrorNotice. All technical failures come from service
 * Results (logged once at the service boundary); permission denial is a state,
 * never an incident. Controls are disabled while an action is in flight.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import DateTimePicker, {
  type DateTimePickerChangeEvent,
} from '@react-native-community/datetimepicker';
import { usePathname } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, TriangleAlert } from 'lucide-react-native';
import { en } from '@/copy/en';
import { reminderScheduledStatusText, reminderTimeText } from '@/copy/format';
import type { IncidentNoticeView } from '@/copy/presenters';
import { fireAndForget } from '@/core/event-action';
import { useTheme, useTypography } from '@/design/theme';
import { layout, radii, spacing } from '@/design/tokens';
import { useBootstrap, type AppSettings } from '@/providers/bootstrap-context';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import { incidentViewFromUnknown, queryKeys, runServiceQuery } from '@/providers/query';
import type { ReminderReconcileOutcome, ReminderState } from '@/services/reminder-service';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { noticeFromServiceError } from './service-error';

const SETTINGS_PATH = '/settings';

interface ReminderWarningRowProps {
  readonly testID: string;
  readonly message: string;
  readonly actionLabel: string;
  readonly actionTestID: string;
  readonly onAction: () => void;
  readonly disabled: boolean;
}

function ReminderWarningRow({
  testID,
  message,
  actionLabel,
  actionTestID,
  onAction,
  disabled,
}: ReminderWarningRowProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  return (
    <View testID={testID} style={[styles.warningRow, { backgroundColor: colors.warningContainer }]}>
      <View style={styles.warningTop}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <TriangleAlert size={20} strokeWidth={2} color={colors.onWarningContainer} />
        </View>
        <Text style={[type.bodySmall, styles.warningText, { color: colors.onWarningContainer }]}>
          {message}
        </Text>
      </View>
      <Button
        label={actionLabel}
        variant="text"
        labelColor={colors.onWarningContainer}
        disabled={disabled}
        onPress={onAction}
        testID={actionTestID}
        style={styles.warningAction}
      />
    </View>
  );
}

export function ReminderCard() {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const pathname = usePathname();
  const { services, settings, localDate, applySettings, reconcileReminder, queryClient } =
    useBootstrap();
  const { openIncident } = useIncidentSheet();

  const reminderStateQuery = useQuery({
    queryKey: queryKeys.reminderState,
    queryFn: () =>
      runServiceQuery(() =>
        services.reminders.getReminderState({
          source: 'settings',
          trigger: 'screen_load',
        }),
      ),
  });

  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [actionError, setActionError] = useState<IncidentNoticeView | null>(null);
  const [pickerVisible, setPickerVisible] = useState(false);

  const refreshReminderState = useCallback(async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.reminderState });
  }, [queryClient]);

  const applyReconcileOutcome = useCallback(
    (outcome: ReminderReconcileOutcome): void => {
      queryClient.setQueryData<ReminderState>(queryKeys.reminderState, outcome);
    },
    [queryClient],
  );

  const surfaceRefreshRejection = useCallback((error: unknown): void => {
    setActionError(incidentViewFromUnknown(error));
  }, []);

  // Settings stays mounted across tabs/pushed screens, so a return to
  // `/settings` on the pathname is the focus signal (safe without a navigation
  // context in component tests).
  const previousPathnameRef = useRef(pathname);
  useEffect(() => {
    if (previousPathnameRef.current === pathname) return;
    previousPathnameRef.current = pathname;
    if (pathname !== SETTINGS_PATH) return;
    fireAndForget(refreshReminderState(), surfaceRefreshRejection);
  }, [pathname, refreshReminderState, surfaceRefreshRejection]);

  const previousLocalDateRef = useRef(localDate);
  useEffect(() => {
    if (previousLocalDateRef.current === localDate) return;
    previousLocalDateRef.current = localDate;
    fireAndForget(refreshReminderState(), surfaceRefreshRejection);
  }, [localDate, refreshReminderState, surfaceRefreshRejection]);

  const handleUnexpectedRejection = useCallback((error: unknown): void => {
    setPendingEnabled(null);
    setActionError(incidentViewFromUnknown(error));
  }, []);

  const toggleReminderAsync = async (nextEnabled: boolean): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    setPendingEnabled(nextEnabled);
    let savedSettings: AppSettings | null = null;
    try {
      const saved = await services.settings.updateReminder({
        reminderEnabled: nextEnabled,
        reminderHour: settings.reminderHour,
        reminderMinute: settings.reminderMinute,
        source: 'settings',
        trigger: nextEnabled ? 'toggle_on' : 'toggle_off',
      });
      if (!saved.ok) {
        const notice = noticeFromServiceError(saved.error);
        if (notice !== null) setActionError(notice);
        await refreshReminderState();
        return;
      }
      savedSettings = saved.value;
      const reconciled = await reconcileReminder({
        allowPermissionPrompt: nextEnabled,
        source: 'settings',
        trigger: nextEnabled ? 'toggle_on' : 'toggle_off',
      });
      if (!reconciled.ok) {
        const notice = noticeFromServiceError(reconciled.error);
        if (notice !== null) setActionError(notice);
      } else {
        applyReconcileOutcome(reconciled.value);
      }
    } finally {
      // Apply the persisted preference together with releasing the busy state
      // so the controls re-enable only once the action has settled.
      if (savedSettings !== null) applySettings(savedSettings);
      busyRef.current = false;
      setBusy(false);
      setPendingEnabled(null);
    }
  };

  const changeReminderTimeAsync = async (hour: number, minute: number): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    try {
      const saved = await services.settings.updateReminder({
        reminderEnabled: settings.reminderEnabled,
        reminderHour: hour,
        reminderMinute: minute,
        source: 'settings',
        trigger: 'time_change',
      });
      if (!saved.ok) {
        const notice = noticeFromServiceError(saved.error);
        if (notice !== null) setActionError(notice);
        await refreshReminderState();
        return;
      }
      applySettings(saved.value);
      const reconciled = await reconcileReminder({
        allowPermissionPrompt: false,
        source: 'settings',
        trigger: 'time_change',
      });
      if (!reconciled.ok) {
        const notice = noticeFromServiceError(reconciled.error);
        if (notice !== null) setActionError(notice);
      } else {
        applyReconcileOutcome(reconciled.value);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const openAndroidSettingsAsync = async (): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    try {
      const result = await services.reminders.openNotificationSettings({
        source: 'settings',
        trigger: 'mutation',
      });
      if (!result.ok) {
        const notice = noticeFromServiceError(result.error);
        if (notice !== null) setActionError(notice);
      }
      await refreshReminderState();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const tryAgainAsync = async (): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    try {
      const reconciled = await reconcileReminder({
        allowPermissionPrompt: false,
        source: 'settings',
        trigger: 'try_again',
      });
      if (!reconciled.ok) {
        const notice = noticeFromServiceError(reconciled.error);
        if (notice !== null) setActionError(notice);
      } else {
        applyReconcileOutcome(reconciled.value);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleToggle = (nextEnabled: boolean): void => {
    if (busyRef.current) return;
    fireAndForget(toggleReminderAsync(nextEnabled), handleUnexpectedRejection);
  };

  const handleTimeChange = (hour: number, minute: number): void => {
    if (busyRef.current) return;
    fireAndForget(changeReminderTimeAsync(hour, minute), handleUnexpectedRejection);
  };

  const handleOpenAndroidSettings = (): void => {
    if (busyRef.current) return;
    fireAndForget(openAndroidSettingsAsync(), handleUnexpectedRejection);
  };

  const handleTryAgain = (): void => {
    if (busyRef.current) return;
    fireAndForget(tryAgainAsync(), handleUnexpectedRejection);
  };

  const handleOpenPicker = (): void => {
    if (busyRef.current) return;
    setPickerVisible(true);
  };

  const handlePickerValueChange = (_event: DateTimePickerChangeEvent, selectedDate: Date): void => {
    setPickerVisible(false);
    if (busyRef.current) return;
    handleTimeChange(selectedDate.getHours(), selectedDate.getMinutes());
  };

  const handlePickerDismiss = (): void => {
    setPickerVisible(false);
  };

  const reminderEnabled = settings.reminderEnabled;
  const switchValue = pendingEnabled ?? settings.reminderEnabled;
  const stateFailed = reminderStateQuery.isError;
  const state = reminderStateQuery.data;
  const timeText = reminderTimeText(settings.reminderHour, settings.reminderMinute);
  const pickerDate = new Date(2000, 0, 1, settings.reminderHour, settings.reminderMinute, 0, 0);

  let statusText: string;
  let showPermissionWarning = false;
  let showScheduleWarning = false;
  if (stateFailed) {
    statusText = en.settings.reminder.pausedSchedule;
  } else if (!reminderEnabled) {
    statusText = en.settings.reminder.off;
  } else if (state === undefined) {
    statusText = en.settings.reminder.pausedSchedule;
  } else if (state.kind === 'off') {
    statusText = en.settings.reminder.pausedSchedule;
    showScheduleWarning = true;
  } else if (state.kind === 'scheduled') {
    statusText = reminderScheduledStatusText(state.hour, state.minute);
  } else if (state.kind === 'pausedPermission') {
    statusText = en.settings.reminder.pausedPermission;
    showPermissionWarning = true;
  } else {
    statusText = en.settings.reminder.pausedSchedule;
    showScheduleWarning = true;
  }

  const stateErrorView = stateFailed ? incidentViewFromUnknown(reminderStateQuery.error) : null;
  const noticeView = actionError ?? stateErrorView;

  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <View style={styles.rowText}>
          <Text style={[type.bodyStrong, { color: colors.textPrimary }]}>
            {en.settings.reminder.toggle}
          </Text>
          <Text
            testID="settings-reminder-status"
            style={[type.bodySmall, { color: colors.textSecondary }]}
          >
            {statusText}
          </Text>
        </View>
        <View style={styles.switchWrap}>
          <Switch
            testID="settings-reminder-switch"
            accessibilityLabel={en.settings.reminder.toggle}
            value={switchValue}
            onValueChange={handleToggle}
            disabled={busy}
            trackColor={{ false: colors.outlineStrong, true: colors.primary }}
            thumbColor={theme.isDark ? colors.onPrimary : colors.surface}
          />
        </View>
      </View>

      {showPermissionWarning ? (
        <ReminderWarningRow
          testID="settings-reminder-permission-warning"
          message={en.settings.reminder.permissionWarning}
          actionLabel={en.settings.reminder.openSettings}
          actionTestID="settings-reminder-open-settings"
          onAction={handleOpenAndroidSettings}
          disabled={busy}
        />
      ) : null}

      {showScheduleWarning ? (
        <ReminderWarningRow
          testID="settings-reminder-schedule-warning"
          message={en.settings.reminder.scheduleWarning}
          actionLabel={en.settings.reminder.tryAgain}
          actionTestID="settings-reminder-retry"
          onAction={handleTryAgain}
          disabled={busy}
        />
      ) : null}

      {reminderEnabled ? (
        <Pressable
          testID="settings-reminder-time"
          onPress={handleOpenPicker}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`${en.settings.reminder.timeLabel}, ${timeText}`}
          accessibilityState={{ disabled: busy }}
          style={({ pressed }) => [
            styles.timeRow,
            pressed && !busy ? { backgroundColor: colors.surfaceMuted } : null,
          ]}
        >
          <Text style={[type.label, { color: colors.textPrimary }]}>
            {en.settings.reminder.timeLabel}
          </Text>
          <View style={styles.timeValue}>
            <Text
              testID="settings-reminder-time-value"
              style={[type.label, { color: colors.primaryText }]}
            >
              {timeText}
            </Text>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <ChevronRight size={20} strokeWidth={2} color={colors.textTertiary} />
            </View>
          </View>
        </Pressable>
      ) : null}

      {pickerVisible ? (
        <DateTimePicker
          testID="settings-reminder-time-picker"
          value={pickerDate}
          mode="time"
          is24Hour={false}
          display="default"
          onValueChange={handlePickerValueChange}
          onDismiss={handlePickerDismiss}
        />
      ) : null}

      {noticeView !== null ? (
        <ErrorNotice
          view={noticeView}
          onDetails={() => {
            openIncident(noticeView);
          }}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: spacing.xs,
  },
  switchWrap: {
    minWidth: layout.minTouchTarget,
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  warningRow: {
    borderRadius: radii.card,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  warningTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  warningText: {
    flex: 1,
    minWidth: 0,
  },
  warningAction: {
    alignSelf: 'flex-start',
  },
  timeRow: {
    minHeight: layout.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing.md,
    borderRadius: 12,
    paddingVertical: spacing.xs,
  },
  timeValue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
});
