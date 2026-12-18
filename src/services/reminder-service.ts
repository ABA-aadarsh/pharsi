/**
 * Reminder service (architecture spec §6.3; FR-032 to FR-036, FR-073).
 *
 * Implements reminder reconcile, state query, Android settings open, and safe
 * notification response handling over injected NotificationScheduler and repos.
 * Permission denial is a state, never an incident; technical failures map to
 * the reminder incident codes and are logged once by runOperation.
 */
import { fireAndForget } from '@/core/event-action';
import { mappedFailure } from '@/core/operations';
import {
  REMINDER_CHECK_IN_URL,
  REMINDER_DATA_KIND,
  type NotificationScheduler,
  type PlatformSubscription,
  type ReminderCheckInUrl,
  type ReminderNotificationData,
  type ReminderResponseEvent,
} from '@/platform/contracts';
import {
  IncidentCode,
  type AppFailure,
  type PermissionStatus,
  type SafeSource,
  type SafeTrigger,
} from '@/domain/errors';
import { err, ok } from '@/domain/result';
import type { ServiceResult } from '@/services/results';
import {
  contextOptions,
  createServiceRunner,
  mapPlatformFailure,
  writeOperationOptions,
} from '@/services/results';
import { loadSettingsRow, type BaseServiceDeps } from '@/services/service-helpers';

export interface ReminderServiceDeps extends BaseServiceDeps {
  readonly notifications: NotificationScheduler;
}

export type ReminderReconcileOutcome =
  | { readonly kind: 'off' }
  | { readonly kind: 'pausedPermission'; readonly permissionStatus: PermissionStatus }
  | {
      readonly kind: 'scheduled';
      readonly notificationId: string;
      readonly hour: number;
      readonly minute: number;
    };

export type ReminderPausedScheduleReason = 'missing' | 'multiple' | 'mismatch';

export type ReminderState =
  | { readonly kind: 'off' }
  | { readonly kind: 'pausedPermission'; readonly permissionStatus: PermissionStatus }
  | {
      readonly kind: 'pausedSchedule';
      readonly reason: ReminderPausedScheduleReason;
      readonly scheduledCount: number;
    }
  | {
      readonly kind: 'scheduled';
      readonly hour: number;
      readonly minute: number;
      readonly notificationId: string;
    };

export interface ReminderReconcileInput {
  readonly allowPermissionPrompt: boolean;
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface ReminderReadOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface ReminderSettingsOpenOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export type ReminderNavigate = (url: string) => void | Promise<void>;

export interface ReminderTapResponseEvent {
  readonly kind: 'tap';
  readonly data: ReminderNotificationData;
}

export type ReminderResponseOutcome =
  | { readonly action: 'navigated'; readonly url: ReminderCheckInUrl }
  | { readonly action: 'ignored' }
  | { readonly action: 'none' };

export interface ReminderSubscribeOptions {
  readonly source?: SafeSource;
  readonly onHandled?: (result: ServiceResult<ReminderResponseOutcome>) => void;
}

export interface ReminderService {
  reconcileReminder(
    input: ReminderReconcileInput,
  ): Promise<ServiceResult<ReminderReconcileOutcome>>;
  getReminderState(options?: ReminderReadOptions): Promise<ServiceResult<ReminderState>>;
  openNotificationSettings(options?: ReminderSettingsOpenOptions): Promise<ServiceResult<void>>;
  handleNotificationResponse(
    event: ReminderResponseEvent,
    navigate: ReminderNavigate,
  ): Promise<ServiceResult<ReminderResponseOutcome>>;
  consumeInitialNotificationResponse(
    navigate: ReminderNavigate,
  ): Promise<ServiceResult<ReminderResponseOutcome>>;
  subscribeToNotificationResponses(
    navigate: ReminderNavigate,
    options?: ReminderSubscribeOptions,
  ): Promise<ServiceResult<PlatformSubscription>>;
}

/** Defensive runtime validation of a scheduler response event. */
export function isValidReminderTapEvent(
  event: ReminderResponseEvent,
): event is ReminderTapResponseEvent {
  if (event.kind !== 'tap') return false;
  const data: unknown = event.data;
  if (typeof data !== 'object' || data === null) return false;
  if (!('kind' in data) || data.kind !== REMINDER_DATA_KIND) return false;
  if (!('url' in data) || data.url !== REMINDER_CHECK_IN_URL) return false;
  return true;
}

export function createReminderService(deps: ReminderServiceDeps): ReminderService {
  const runner = createServiceRunner(deps);
  const scheduler = deps.notifications;

  const reconcileReminder = (
    input: ReminderReconcileInput,
  ): Promise<ServiceResult<ReminderReconcileOutcome>> =>
    runner.run<ReminderReconcileOutcome>(
      writeOperationOptions('reminder.reconcile', contextOptions(input)),
      async (traceStep) => {
        await traceStep('start');
        const settingsResult = await loadSettingsRow(deps.db);
        if (!settingsResult.ok) return settingsResult;
        const settings = settingsResult.value;

        const listResult = await scheduler.listScheduledReminders();
        if (!listResult.ok) {
          return err(
            mapPlatformFailure(listResult.error, IncidentCode.REMINDER_STATE_CHECK_FAILED, {
              phase: 'list',
            }),
          );
        }
        await traceStep('list_scheduled');

        const matchingIds = listResult.value
          .filter((record) => record.kind === REMINDER_DATA_KIND)
          .map((record) => record.id);
        if (matchingIds.length > 0) {
          await traceStep('cancel_existing');
          const cancelResult = await scheduler.cancelReminders(matchingIds);
          if (!cancelResult.ok) {
            return err(
              mapPlatformFailure(cancelResult.error, IncidentCode.REMINDER_CANCEL_FAILED, {
                phase: 'cancel',
              }),
            );
          }
        }

        if (!settings.reminderEnabled) {
          return ok({ kind: 'off' });
        }

        await traceStep('permission');
        const permissionResult = await scheduler.getPermissionStatus();
        if (!permissionResult.ok) {
          return err(
            mapPlatformFailure(permissionResult.error, IncidentCode.REMINDER_STATE_CHECK_FAILED, {
              phase: 'permission_check',
            }),
          );
        }
        let permissionStatus = permissionResult.value;
        if (permissionStatus !== 'granted') {
          if (input.allowPermissionPrompt && permissionStatus === 'undetermined') {
            const requestResult = await scheduler.requestPermission();
            if (!requestResult.ok) {
              return err(
                mapPlatformFailure(
                  requestResult.error,
                  IncidentCode.REMINDER_PERMISSION_REQUEST_FAILED,
                  { phase: 'permission_request', permissionStatus },
                ),
              );
            }
            permissionStatus = requestResult.value;
          }
          if (permissionStatus !== 'granted') {
            return ok({ kind: 'pausedPermission', permissionStatus });
          }
        }

        await traceStep('schedule');
        const scheduleResult = await scheduler.scheduleDailyReminder({
          hour: settings.reminderHour,
          minute: settings.reminderMinute,
        });
        if (!scheduleResult.ok) {
          return err(
            mapPlatformFailure(scheduleResult.error, IncidentCode.REMINDER_SCHEDULE_FAILED, {
              phase: 'schedule',
            }),
          );
        }
        return ok({
          kind: 'scheduled',
          notificationId: scheduleResult.value.id,
          hour: settings.reminderHour,
          minute: settings.reminderMinute,
        });
      },
    );

  const getReminderState = (options?: ReminderReadOptions): Promise<ServiceResult<ReminderState>> =>
    runner.run<ReminderState>(
      writeOperationOptions('reminder.state', contextOptions(options), { phase: 'query' }),
      async () => {
        const settingsResult = await loadSettingsRow(deps.db);
        if (!settingsResult.ok) return settingsResult;
        const settings = settingsResult.value;
        if (!settings.reminderEnabled) return ok({ kind: 'off' });

        const permissionResult = await scheduler.getPermissionStatus();
        if (!permissionResult.ok) {
          return err(
            mapPlatformFailure(permissionResult.error, IncidentCode.REMINDER_STATE_CHECK_FAILED, {
              phase: 'permission_check',
            }),
          );
        }
        const listResult = await scheduler.listScheduledReminders();
        if (!listResult.ok) {
          return err(
            mapPlatformFailure(listResult.error, IncidentCode.REMINDER_STATE_CHECK_FAILED, {
              phase: 'list',
            }),
          );
        }
        if (permissionResult.value !== 'granted') {
          return ok({ kind: 'pausedPermission', permissionStatus: permissionResult.value });
        }
        const checkIns = listResult.value.filter((record) => record.kind === REMINDER_DATA_KIND);
        if (checkIns.length === 1) {
          const only = checkIns[0];
          if (
            only !== undefined &&
            only.hour === settings.reminderHour &&
            only.minute === settings.reminderMinute
          ) {
            return ok({
              kind: 'scheduled',
              hour: settings.reminderHour,
              minute: settings.reminderMinute,
              notificationId: only.id,
            });
          }
        }
        const reason: ReminderPausedScheduleReason =
          checkIns.length === 0 ? 'missing' : checkIns.length > 1 ? 'multiple' : 'mismatch';
        return ok({ kind: 'pausedSchedule', reason, scheduledCount: checkIns.length });
      },
    );

  const handleNotificationResponse = (
    event: ReminderResponseEvent,
    navigate: ReminderNavigate,
  ): Promise<ServiceResult<ReminderResponseOutcome>> =>
    runner.run<ReminderResponseOutcome>(
      writeOperationOptions('reminder.response', {
        source: 'notification',
        trigger: 'notification_tap',
      }),
      async () => {
        if (!isValidReminderTapEvent(event)) return ok({ action: 'ignored' });
        try {
          await navigate(REMINDER_CHECK_IN_URL);
        } catch (_error) {
          return err(
            mappedFailure(IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED, {
              phase: 'navigate',
              reason: 'unknown',
            }),
          );
        }
        return ok({ action: 'navigated', url: REMINDER_CHECK_IN_URL });
      },
    );

  const consumeInitialNotificationResponse = (
    navigate: ReminderNavigate,
  ): Promise<ServiceResult<ReminderResponseOutcome>> =>
    runner.run<ReminderResponseOutcome>(
      writeOperationOptions('reminder.response', {
        source: 'notification',
        trigger: 'notification_tap',
      }),
      async () => {
        const responseResult = await scheduler.getLastResponse();
        if (!responseResult.ok) {
          return err(
            mapPlatformFailure(
              responseResult.error,
              IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
              { phase: 'list' },
            ),
          );
        }
        const event = responseResult.value;
        if (event === null) return ok({ action: 'none' });

        if (!isValidReminderTapEvent(event)) {
          const clearResult = await scheduler.clearLastResponse();
          if (!clearResult.ok) {
            return err(
              mapPlatformFailure(
                clearResult.error,
                IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
                { phase: 'cleanup' },
              ),
            );
          }
          return ok({ action: 'ignored' });
        }

        let navigateFailure: AppFailure | null = null;
        try {
          await navigate(REMINDER_CHECK_IN_URL);
        } catch (_error) {
          navigateFailure = mappedFailure(IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED, {
            phase: 'navigate',
            reason: 'unknown',
          });
        }
        const clearResult = await scheduler.clearLastResponse();
        if (navigateFailure !== null) return err(navigateFailure);
        if (!clearResult.ok) {
          return err(
            mapPlatformFailure(clearResult.error, IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED, {
              phase: 'cleanup',
            }),
          );
        }
        return ok({ action: 'navigated', url: REMINDER_CHECK_IN_URL });
      },
    );

  const subscribeToNotificationResponses = (
    navigate: ReminderNavigate,
    options?: ReminderSubscribeOptions,
  ): Promise<ServiceResult<PlatformSubscription>> =>
    runner.run(
      writeOperationOptions('reminder.response', {
        source: options?.source ?? 'notification',
      }),
      () => {
        const source = options?.source ?? 'notification';
        // Route an unexpected rejection through the service boundary so it is
        // logged once as an incident instead of being silently swallowed.
        const logUnexpectedRejection = (
          error: unknown,
        ): Promise<ServiceResult<ReminderResponseOutcome>> =>
          runner.run<ReminderResponseOutcome>(
            writeOperationOptions('reminder.response', {
              source,
              trigger: 'notification_tap',
            }),
            () => {
              throw error;
            },
          );

        const handleEvent = async (event: ReminderResponseEvent): Promise<void> => {
          let result: ServiceResult<ReminderResponseOutcome>;
          try {
            result = await handleNotificationResponse(event, navigate);
          } catch (error: unknown) {
            result = await logUnexpectedRejection(error);
          }
          if (options?.onHandled === undefined) return;
          try {
            options.onHandled(result);
          } catch (error: unknown) {
            // The subscriber callback threw; log it once without invoking the
            // failing callback again.
            await logUnexpectedRejection(error);
          }
        };

        const subscriptionResult = scheduler.subscribeToResponses((event) => {
          fireAndForget(handleEvent(event), () => {
            // The runner boundary itself failed (for example ID generation),
            // so no safe logging or notice path remains.
          });
        });
        if (!subscriptionResult.ok) {
          return err(
            mapPlatformFailure(
              subscriptionResult.error,
              IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
              { phase: 'list' },
            ),
          );
        }
        return ok(subscriptionResult.value);
      },
    );

  return {
    reconcileReminder,
    getReminderState,
    openNotificationSettings(options?: ReminderSettingsOpenOptions): Promise<ServiceResult<void>> {
      return runner.run(
        writeOperationOptions('notification.settings.open', {
          source: options?.source ?? 'settings',
          trigger: options?.trigger ?? 'mutation',
        }),
        async () => {
          const result = await scheduler.openSettings();
          if (!result.ok) {
            return err(
              mapPlatformFailure(result.error, IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED, {
                phase: 'navigate',
              }),
            );
          }
          return ok(undefined);
        },
      );
    },
    handleNotificationResponse,
    consumeInitialNotificationResponse,
    subscribeToNotificationResponses,
  };
}
