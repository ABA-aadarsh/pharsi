/**
 * Expo notifications wrapper for the daily check-in reminder (architecture
 * spec §6.3; product spec FR-032 to FR-036; backup spec §4.3 reminder
 * reconcile).
 *
 * Channel, trigger, content, permission statuses, schedule listing, cancel,
 * settings open, and response validation all map native failures to safe
 * PlatformFailures with the relevant reminder incident code. The adapter never
 * logs incidents; invalid notification payloads are reported as `ignored`
 * without raising an incident.
 */
import * as Linking from 'expo-linking';
import {
  AndroidImportance,
  DEFAULT_ACTION_IDENTIFIER,
  SchedulableTriggerInputTypes,
  addNotificationResponseReceivedListener,
  cancelScheduledNotificationAsync,
  clearLastNotificationResponse,
  getAllScheduledNotificationsAsync,
  getLastNotificationResponse,
  getPermissionsAsync,
  requestPermissionsAsync,
  scheduleNotificationAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
} from 'expo-notifications';
import { en } from '@/copy/en';
import { IncidentCode, type PermissionStatus, type SafePhase } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import {
  NOTIFICATION_CHANNEL_DESCRIPTION,
  NOTIFICATION_CHANNEL_ID,
  NOTIFICATION_CHANNEL_LIGHT_COLOR,
  NOTIFICATION_CHANNEL_NAME,
  REMINDER_CHECK_IN_URL,
  REMINDER_DATA_KIND,
  createPlatformFailure,
  platformFailureFromUnknown,
  type DailyReminderInput,
  type NotificationScheduler,
  type PlatformResult,
  type PlatformSubscription,
  type ReminderNotificationData,
  type ReminderResponseEvent,
  type ScheduledReminderRecord,
} from '@/platform/contracts';

const REMINDER_VIBRATION_PATTERN = [0, 250, 250, 250];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function guard<T>(
  code: IncidentCode,
  phase: SafePhase,
  run: () => Promise<PlatformResult<T>> | PlatformResult<T>,
): Promise<PlatformResult<T>> {
  try {
    return await run();
  } catch (error) {
    return err(platformFailureFromUnknown(error, { code, phase }));
  }
}

function mapPermissionStatus(value: unknown): PermissionStatus {
  if (!isRecord(value)) return 'unavailable';
  if (value.granted === true || value.status === 'granted') return 'granted';
  if (value.status === 'denied') return 'denied';
  if (value.status === 'undetermined') return 'undetermined';
  return 'unavailable';
}

function isValidHour(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 23;
}

function isValidMinute(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 59;
}

function mapScheduledRequest(value: unknown): ScheduledReminderRecord | null {
  if (!isRecord(value)) return null;
  const identifier = value.identifier;
  if (typeof identifier !== 'string' || identifier.length === 0) return null;

  let kind: ScheduledReminderRecord['kind'] = null;
  const content = value.content;
  if (isRecord(content)) {
    const data = content.data;
    if (isRecord(data) && data.kind === REMINDER_DATA_KIND) kind = 'daily_check_in';
  }

  let hour: number | null = null;
  let minute: number | null = null;
  const trigger = value.trigger;
  if (isRecord(trigger) && trigger.type === 'daily') {
    if (isValidHour(trigger.hour) && isValidMinute(trigger.minute)) {
      hour = trigger.hour;
      minute = trigger.minute;
    }
  }

  return { id: identifier, hour, minute, kind };
}

function validateResponse(value: unknown): ReminderResponseEvent {
  if (!isRecord(value)) return { kind: 'ignored' };
  if (value.actionIdentifier !== DEFAULT_ACTION_IDENTIFIER) {
    return { kind: 'ignored' };
  }
  const notification = value.notification;
  if (!isRecord(notification)) return { kind: 'ignored' };
  const request = notification.request;
  if (!isRecord(request)) return { kind: 'ignored' };
  const content = request.content;
  if (!isRecord(content)) return { kind: 'ignored' };
  const data = content.data;
  if (!isRecord(data)) return { kind: 'ignored' };
  if (data.kind !== REMINDER_DATA_KIND || data.url !== REMINDER_CHECK_IN_URL) {
    return { kind: 'ignored' };
  }
  const validData: ReminderNotificationData = {
    kind: REMINDER_DATA_KIND,
    url: REMINDER_CHECK_IN_URL,
  };
  return { kind: 'tap', data: validData };
}

export function createNotificationScheduler(): NotificationScheduler {
  const ensureChannel = (): Promise<PlatformResult<void>> =>
    guard(IncidentCode.REMINDER_SCHEDULE_FAILED, 'channel', async () => {
      await setNotificationChannelAsync(NOTIFICATION_CHANNEL_ID, {
        name: en.notifications.channelName,
        description: en.notifications.channelDescription,
        importance: AndroidImportance.DEFAULT,
        sound: 'default',
        vibrationPattern: [...REMINDER_VIBRATION_PATTERN],
        enableVibrate: true,
        enableLights: true,
        lightColor: NOTIFICATION_CHANNEL_LIGHT_COLOR,
        showBadge: false,
      });
      return ok(undefined);
    });

  const cancelReminder = (id: string): Promise<PlatformResult<void>> => {
    if (id.length === 0) return Promise.resolve(ok(undefined));
    return guard(IncidentCode.REMINDER_CANCEL_FAILED, 'cancel', async () => {
      await cancelScheduledNotificationAsync(id);
      return ok(undefined);
    });
  };

  return {
    setNotificationHandler(): PlatformResult<void> {
      try {
        setNotificationHandler({
          handleNotification: () =>
            Promise.resolve({
              shouldShowBanner: true,
              shouldShowList: true,
              shouldPlaySound: true,
              shouldSetBadge: false,
            }),
        });
        return ok(undefined);
      } catch (error) {
        return err(
          platformFailureFromUnknown(error, {
            code: IncidentCode.UNEXPECTED_ERROR,
            phase: 'init',
          }),
        );
      }
    },

    ensureChannel,

    getPermissionStatus(): Promise<PlatformResult<PermissionStatus>> {
      return guard(IncidentCode.REMINDER_STATE_CHECK_FAILED, 'permission_check', async () => {
        const response = await getPermissionsAsync();
        return ok(mapPermissionStatus(response));
      });
    },

    requestPermission(): Promise<PlatformResult<PermissionStatus>> {
      return guard(
        IncidentCode.REMINDER_PERMISSION_REQUEST_FAILED,
        'permission_request',
        async () => {
          const channelResult = await ensureChannel();
          if (!channelResult.ok) return err(channelResult.error);
          const response = await requestPermissionsAsync();
          return ok(mapPermissionStatus(response));
        },
      );
    },

    listScheduledReminders(): Promise<PlatformResult<readonly ScheduledReminderRecord[]>> {
      return guard(IncidentCode.REMINDER_STATE_CHECK_FAILED, 'list', async () => {
        const requests = await getAllScheduledNotificationsAsync();
        const records: ScheduledReminderRecord[] = [];
        for (const request of requests) {
          const record = mapScheduledRequest(request);
          if (record !== null) records.push(record);
        }
        return ok(records);
      });
    },

    scheduleDailyReminder(
      input: DailyReminderInput,
    ): Promise<PlatformResult<{ readonly id: string }>> {
      if (!isValidHour(input.hour) || !isValidMinute(input.minute)) {
        return Promise.resolve(
          err(
            createPlatformFailure({
              code: IncidentCode.REMINDER_SCHEDULE_FAILED,
              context: { phase: 'schedule', reason: 'unknown' },
            }),
          ),
        );
      }
      return guard(IncidentCode.REMINDER_SCHEDULE_FAILED, 'schedule', async () => {
        const channelResult = await ensureChannel();
        if (!channelResult.ok) return err(channelResult.error);
        const id = await scheduleNotificationAsync({
          content: {
            title: en.notifications.title,
            body: en.notifications.body,
            sound: 'default',
            data: { kind: REMINDER_DATA_KIND, url: REMINDER_CHECK_IN_URL },
          },
          trigger: {
            type: SchedulableTriggerInputTypes.DAILY,
            hour: input.hour,
            minute: input.minute,
            channelId: NOTIFICATION_CHANNEL_ID,
            delivery: 'bestEffort',
          },
        });
        return ok({ id });
      });
    },

    cancelReminder,

    async cancelReminders(ids: readonly string[]): Promise<PlatformResult<void>> {
      for (const id of ids) {
        const result = await cancelReminder(id);
        if (!result.ok) return err(result.error);
      }
      return ok(undefined);
    },

    openSettings(): Promise<PlatformResult<void>> {
      return guard(IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED, 'navigate', async () => {
        await Linking.openSettings();
        return ok(undefined);
      });
    },

    getLastResponse(): Promise<PlatformResult<ReminderResponseEvent | null>> {
      return guard(IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED, 'list', () => {
        const response = getLastNotificationResponse();
        if (response === null) return ok(null);
        return ok(validateResponse(response));
      });
    },

    clearLastResponse(): Promise<PlatformResult<void>> {
      return guard(IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED, 'cleanup', () => {
        clearLastNotificationResponse();
        return ok(undefined);
      });
    },

    subscribeToResponses(
      listener: (event: ReminderResponseEvent) => void,
    ): PlatformResult<PlatformSubscription> {
      try {
        const subscription = addNotificationResponseReceivedListener((response) => {
          listener(validateResponse(response));
        });
        const handle: PlatformSubscription = {
          remove: (): void => {
            subscription.remove();
          },
        };
        return ok(handle);
      } catch (error) {
        return err(
          platformFailureFromUnknown(error, {
            code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
            phase: 'list',
          }),
        );
      }
    },
  };
}

export const notificationScheduler: NotificationScheduler = createNotificationScheduler();

/** Convenience export for early module-scope handler registration in app root. */
export function configureNotificationHandler(): PlatformResult<void> {
  return notificationScheduler.setNotificationHandler();
}

/** Constants kept internal to the adapter but fixed by architecture §6.3. */
export const REMINDER_CHANNEL = {
  id: NOTIFICATION_CHANNEL_ID,
  name: NOTIFICATION_CHANNEL_NAME,
  description: NOTIFICATION_CHANNEL_DESCRIPTION,
  lightColor: NOTIFICATION_CHANNEL_LIGHT_COLOR,
} as const;
