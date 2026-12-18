import { IncidentCode } from '@/domain/errors';
import {
  REMINDER_CHECK_IN_URL,
  createPlatformFailure,
  type ReminderResponseEvent,
} from '@/platform/contracts';
import type { ServiceResult } from '@/services/results';
import type { ReminderResponseOutcome } from '@/services/reminder-service';
import { createServiceEnv, serviceFailure, type ServiceTestEnvironment } from './helpers';

const TAP_EVENT: ReminderResponseEvent = {
  kind: 'tap',
  data: { kind: 'daily_check_in', url: '/today?checkIn=1' },
};

function countCall(env: ServiceTestEnvironment, name: string): number {
  return env.scheduler.calls.filter((call) => call === name).length;
}

describe('reminder service (data, fake scheduler)', () => {
  let env: ServiceTestEnvironment;

  beforeEach(async () => {
    env = await createServiceEnv();
  });

  afterEach(() => {
    env.close();
  });

  it('reconciles by cancelling matching reminders before scheduling a single daily reminder', async () => {
    env.scheduler.scheduled = [
      { id: 'old-check-in', hour: 9, minute: 0, kind: 'daily_check_in' },
      { id: 'unrelated', hour: 10, minute: 0, kind: null },
    ];
    const result = await env.services.reminders.reconcileReminder({
      allowPermissionPrompt: false,
      source: 'startup',
      trigger: 'app_start',
    });
    if (!result.ok) throw new Error('expected reconcile success');
    expect(result.value).toEqual({
      kind: 'scheduled',
      notificationId: 'fake-notification-1',
      hour: 21,
      minute: 0,
    });
    const calls = env.scheduler.calls;
    const listIndex = calls.indexOf('listScheduledReminders');
    const cancelIndex = calls.indexOf('cancelReminders');
    const scheduleIndex = calls.indexOf('scheduleDailyReminder');
    expect(listIndex).toBeGreaterThanOrEqual(0);
    expect(cancelIndex).toBeGreaterThan(listIndex);
    expect(scheduleIndex).toBeGreaterThan(cancelIndex);
    expect(calls).toContain('cancelReminder:old-check-in');
    expect(calls).not.toContain('cancelReminder:unrelated');
    expect(env.scheduler.scheduled.map((item) => item.id)).toEqual([
      'unrelated',
      'fake-notification-1',
    ]);
    expect(env.scheduler.scheduled).toContainEqual({
      id: 'fake-notification-1',
      hour: 21,
      minute: 0,
      kind: 'daily_check_in',
    });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    const completion = logs.traces.find(
      (trace) => trace.operation === 'reminder.reconcile' && trace.event === 'operation',
    );
    expect(completion?.outcome).toBe('ok');
    expect(completion?.context).toMatchObject({ source: 'startup', trigger: 'app_start' });
    const steps = logs.traces
      .filter((trace) => trace.operation === 'reminder.reconcile' && trace.event === 'step')
      .map((trace) => trace.context.step);
    expect(steps).toEqual(['start', 'list_scheduled', 'cancel_existing', 'permission', 'schedule']);
  });

  it('succeeds with no cancel call when no matching reminder exists', async () => {
    env.scheduler.scheduled = [{ id: 'unrelated', hour: 10, minute: 0, kind: null }];
    const result = await env.services.reminders.reconcileReminder({
      allowPermissionPrompt: false,
    });
    if (!result.ok) throw new Error('expected reconcile success');
    expect(result.value.kind).toBe('scheduled');
    expect(countCall(env, 'cancelReminders')).toBe(0);
    expect(env.scheduler.scheduled).toContainEqual({
      id: 'unrelated',
      hour: 10,
      minute: 0,
      kind: null,
    });
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('turns the reminder off by cancelling all matching reminders without scheduling', async () => {
    const updated = await env.services.settings.updateReminder({
      reminderEnabled: false,
      reminderHour: 21,
      reminderMinute: 0,
      trigger: 'toggle_off',
    });
    if (!updated.ok) throw new Error('expected preference off');
    env.scheduler.scheduled = [
      { id: 'one', hour: 21, minute: 0, kind: 'daily_check_in' },
      { id: 'two', hour: 8, minute: 15, kind: 'daily_check_in' },
      { id: 'other', hour: 7, minute: 0, kind: null },
    ];
    const result = await env.services.reminders.reconcileReminder({
      allowPermissionPrompt: false,
      source: 'settings',
      trigger: 'toggle_off',
    });
    if (!result.ok) throw new Error('expected reconcile off');
    expect(result.value).toEqual({ kind: 'off' });
    expect(env.scheduler.scheduled.map((item) => item.id)).toEqual(['other']);
    expect(countCall(env, 'scheduleDailyReminder')).toBe(0);
    expect(countCall(env, 'getPermissionStatus')).toBe(0);
    expect(countCall(env, 'requestPermission')).toBe(0);
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('does not schedule after a failed cancel and logs one REMINDER_CANCEL_FAILED incident', async () => {
    env.scheduler.scheduled = [{ id: 'old', hour: 21, minute: 0, kind: 'daily_check_in' }];
    env.scheduler.failNext('cancelReminders');
    const failure = serviceFailure(
      await env.services.reminders.reconcileReminder({
        allowPermissionPrompt: false,
        source: 'settings',
      }),
    );
    expect(failure).toMatchObject({
      code: IncidentCode.REMINDER_CANCEL_FAILED,
      operation: 'reminder.reconcile',
      context: { phase: 'cancel' },
    });
    expect(countCall(env, 'scheduleDailyReminder')).toBe(0);
    expect(countCall(env, 'getPermissionStatus')).toBe(0);
    expect(env.scheduler.scheduled.map((item) => item.id)).toEqual(['old']);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.REMINDER_CANCEL_FAILED,
      operation: 'reminder.reconcile',
      correlationId: failure.correlationId,
      incidentId: failure.incidentId,
      context: { phase: 'cancel' },
    });
    expect(
      logs.traces.find(
        (trace) => trace.event === 'operation' && trace.correlationId === failure.correlationId,
      )?.outcome,
    ).toBe('failed');
  });

  it('returns pausedPermission without prompting for startup/restore/time changes when permission is not granted', async () => {
    env.scheduler.permission = 'undetermined';
    const startup = await env.services.reminders.reconcileReminder({
      allowPermissionPrompt: false,
      source: 'startup',
      trigger: 'app_start',
    });
    if (!startup.ok) throw new Error('expected startup paused');
    expect(startup.value).toEqual({
      kind: 'pausedPermission',
      permissionStatus: 'undetermined',
    });
    expect(countCall(env, 'requestPermission')).toBe(0);
    expect(countCall(env, 'scheduleDailyReminder')).toBe(0);

    env.scheduler.permission = 'denied';
    const restore = await env.services.reminders.reconcileReminder({
      allowPermissionPrompt: false,
      source: 'restore',
      trigger: 'restore_complete',
    });
    if (!restore.ok) throw new Error('expected restore paused');
    expect(restore.value).toEqual({ kind: 'pausedPermission', permissionStatus: 'denied' });
    expect(countCall(env, 'requestPermission')).toBe(0);

    const timeChange = await env.services.reminders.reconcileReminder({
      allowPermissionPrompt: false,
      source: 'settings',
      trigger: 'time_change',
    });
    if (!timeChange.ok) throw new Error('expected time change paused');
    expect(timeChange.value).toEqual({ kind: 'pausedPermission', permissionStatus: 'denied' });
    expect(countCall(env, 'requestPermission')).toBe(0);
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('prompts only for an allowed toggle-on with undetermined permission and pauses on denial without an incident', async () => {
    env.scheduler.permission = 'undetermined';
    const paused = await env.services.reminders.reconcileReminder({
      allowPermissionPrompt: true,
      source: 'settings',
      trigger: 'toggle_on',
    });
    if (!paused.ok) throw new Error('expected denied permission state');
    expect(paused.value).toEqual({
      kind: 'pausedPermission',
      permissionStatus: 'undetermined',
    });
    expect(countCall(env, 'requestPermission')).toBe(1);
    expect(countCall(env, 'scheduleDailyReminder')).toBe(0);
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);

    // Permanently denied permission never prompts, even when allowPermissionPrompt is true.
    env.scheduler.permission = 'denied';
    const denied = await env.services.reminders.reconcileReminder({
      allowPermissionPrompt: true,
      source: 'onboarding',
      trigger: 'onboarding_start',
    });
    if (!denied.ok) throw new Error('expected denied permission state');
    expect(denied.value).toEqual({ kind: 'pausedPermission', permissionStatus: 'denied' });
    expect(countCall(env, 'requestPermission')).toBe(1);
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('schedules after a toggle-on permission prompt grants access', async () => {
    env.scheduler.permission = 'undetermined';
    const original = env.scheduler.requestPermission.bind(env.scheduler);
    env.scheduler.requestPermission = async () => {
      env.scheduler.permission = 'granted';
      return original();
    };
    const result = await env.services.reminders.reconcileReminder({
      allowPermissionPrompt: true,
      source: 'settings',
      trigger: 'toggle_on',
    });
    if (!result.ok) throw new Error('expected scheduled after grant');
    expect(result.value).toEqual({
      kind: 'scheduled',
      notificationId: 'fake-notification-1',
      hour: 21,
      minute: 0,
    });
    expect(countCall(env, 'requestPermission')).toBe(1);
    expect(countCall(env, 'scheduleDailyReminder')).toBe(1);
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('maps permission request failure to REMINDER_PERMISSION_REQUEST_FAILED with one incident', async () => {
    env.scheduler.permission = 'undetermined';
    env.scheduler.failNext('requestPermission');
    const failure = serviceFailure(
      await env.services.reminders.reconcileReminder({
        allowPermissionPrompt: true,
        source: 'onboarding',
        trigger: 'onboarding_start',
      }),
    );
    expect(failure).toMatchObject({
      code: IncidentCode.REMINDER_PERMISSION_REQUEST_FAILED,
      operation: 'reminder.reconcile',
      context: { phase: 'permission_request', permissionStatus: 'undetermined' },
    });
    expect(countCall(env, 'scheduleDailyReminder')).toBe(0);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.REMINDER_PERMISSION_REQUEST_FAILED,
      correlationId: failure.correlationId,
    });
  });

  it('maps schedule failure to REMINDER_SCHEDULE_FAILED even from a differently coded adapter failure', async () => {
    env.scheduler.failNext(
      'scheduleDailyReminder',
      createPlatformFailure({
        code: IncidentCode.UNEXPECTED_ERROR,
        context: { phase: 'write', reason: 'constraint' },
        retryable: true,
      }),
    );
    const failure = serviceFailure(
      await env.services.reminders.reconcileReminder({
        allowPermissionPrompt: false,
        source: 'settings',
      }),
    );
    expect(failure).toMatchObject({
      code: IncidentCode.REMINDER_SCHEDULE_FAILED,
      operation: 'reminder.reconcile',
      retryable: true,
      context: { phase: 'schedule', reason: 'constraint' },
    });
    const preference = await env.services.settings.getSettings();
    if (!preference.ok) throw new Error('expected settings readable');
    expect(preference.value.settings.reminderEnabled).toBe(true);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.REMINDER_SCHEDULE_FAILED,
      operation: 'reminder.reconcile',
      correlationId: failure.correlationId,
    });
  });

  it('maps list and permission check failures in reconcile to REMINDER_STATE_CHECK_FAILED', async () => {
    env.scheduler.failNext('listScheduledReminders');
    const listFailure = serviceFailure(
      await env.services.reminders.reconcileReminder({ allowPermissionPrompt: false }),
    );
    expect(listFailure).toMatchObject({
      code: IncidentCode.REMINDER_STATE_CHECK_FAILED,
      operation: 'reminder.reconcile',
      context: { phase: 'list' },
    });
    expect(countCall(env, 'getPermissionStatus')).toBe(0);
    expect(countCall(env, 'scheduleDailyReminder')).toBe(0);

    env.scheduler.failNext('getPermissionStatus');
    const permissionFailure = serviceFailure(
      await env.services.reminders.reconcileReminder({ allowPermissionPrompt: false }),
    );
    expect(permissionFailure).toMatchObject({
      code: IncidentCode.REMINDER_STATE_CHECK_FAILED,
      operation: 'reminder.reconcile',
      context: { phase: 'permission_check' },
    });
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(2);
    expect(new Set(logs.incidents.map((incident) => incident.correlationId))).toEqual(
      new Set([permissionFailure.correlationId, listFailure.correlationId]),
    );
  });

  it('reschedules on a time change and turns off on toggle-off after saving the preference', async () => {
    const first = await env.services.reminders.reconcileReminder({
      allowPermissionPrompt: false,
    });
    if (!first.ok) throw new Error('expected first schedule');
    expect(first.value).toMatchObject({ kind: 'scheduled', notificationId: 'fake-notification-1' });

    const change = await env.services.settings.updateReminder({
      reminderEnabled: true,
      reminderHour: 8,
      reminderMinute: 30,
      trigger: 'time_change',
    });
    if (!change.ok) throw new Error('expected time change');
    const rescheduled = await env.services.reminders.reconcileReminder({
      allowPermissionPrompt: false,
      source: 'settings',
      trigger: 'time_change',
    });
    if (!rescheduled.ok) throw new Error('expected reschedule');
    expect(rescheduled.value).toEqual({
      kind: 'scheduled',
      notificationId: 'fake-notification-2',
      hour: 8,
      minute: 30,
    });
    const calls = env.scheduler.calls;
    const lastCancel = calls.lastIndexOf('cancelReminders');
    const lastSchedule = calls.lastIndexOf('scheduleDailyReminder');
    expect(lastCancel).toBeGreaterThan(calls.indexOf('scheduleDailyReminder'));
    expect(lastSchedule).toBeGreaterThan(lastCancel);
    expect(env.scheduler.scheduled).toEqual([
      { id: 'fake-notification-2', hour: 8, minute: 30, kind: 'daily_check_in' },
    ]);

    const state = await env.services.reminders.getReminderState();
    if (!state.ok) throw new Error('expected reminder state');
    expect(state.value).toEqual({
      kind: 'scheduled',
      hour: 8,
      minute: 30,
      notificationId: 'fake-notification-2',
    });

    const off = await env.services.settings.updateReminder({
      reminderEnabled: false,
      reminderHour: 8,
      reminderMinute: 30,
      trigger: 'toggle_off',
    });
    if (!off.ok) throw new Error('expected toggle off');
    const reconciledOff = await env.services.reminders.reconcileReminder({
      allowPermissionPrompt: false,
      source: 'settings',
      trigger: 'toggle_off',
    });
    if (!reconciledOff.ok) throw new Error('expected off');
    expect(reconciledOff.value).toEqual({ kind: 'off' });
    expect(env.scheduler.scheduled).toEqual([]);
    const stateOff = await env.services.reminders.getReminderState();
    if (!stateOff.ok) throw new Error('expected off state');
    expect(stateOff.value).toEqual({ kind: 'off' });
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('reports reminder state for off, pausedPermission, pausedSchedule variants, and scheduled', async () => {
    const fresh = await env.services.reminders.getReminderState({
      source: 'settings',
      trigger: 'screen_load',
    });
    if (!fresh.ok) throw new Error('expected fresh state');
    expect(fresh.value).toEqual({
      kind: 'pausedSchedule',
      reason: 'missing',
      scheduledCount: 0,
    });

    env.scheduler.permission = 'undetermined';
    const blocked = await env.services.reminders.getReminderState();
    if (!blocked.ok) throw new Error('expected blocked state');
    expect(blocked.value).toEqual({
      kind: 'pausedPermission',
      permissionStatus: 'undetermined',
    });
    expect(countCall(env, 'requestPermission')).toBe(0);

    env.scheduler.permission = 'granted';
    env.scheduler.scheduled = [
      { id: 'a', hour: 21, minute: 0, kind: 'daily_check_in' },
      { id: 'b', hour: 21, minute: 0, kind: 'daily_check_in' },
    ];
    const multiple = await env.services.reminders.getReminderState();
    if (!multiple.ok) throw new Error('expected multiple state');
    expect(multiple.value).toEqual({
      kind: 'pausedSchedule',
      reason: 'multiple',
      scheduledCount: 2,
    });

    env.scheduler.scheduled = [{ id: 'a', hour: 20, minute: 0, kind: 'daily_check_in' }];
    const mismatch = await env.services.reminders.getReminderState();
    if (!mismatch.ok) throw new Error('expected mismatch state');
    expect(mismatch.value).toEqual({
      kind: 'pausedSchedule',
      reason: 'mismatch',
      scheduledCount: 1,
    });

    env.scheduler.scheduled = [{ id: 'a', hour: 21, minute: 0, kind: 'daily_check_in' }];
    const scheduled = await env.services.reminders.getReminderState();
    if (!scheduled.ok) throw new Error('expected scheduled state');
    expect(scheduled.value).toEqual({
      kind: 'scheduled',
      hour: 21,
      minute: 0,
      notificationId: 'a',
    });

    const updated = await env.services.settings.updateReminder({
      reminderEnabled: false,
      reminderHour: 21,
      reminderMinute: 0,
    });
    if (!updated.ok) throw new Error('expected preference off');
    const callsBefore = env.scheduler.calls.length;
    const off = await env.services.reminders.getReminderState();
    if (!off.ok) throw new Error('expected off state');
    expect(off.value).toEqual({ kind: 'off' });
    expect(env.scheduler.calls.length).toBe(callsBefore);
    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('maps reminder state query failures to REMINDER_STATE_CHECK_FAILED with one incident', async () => {
    env.scheduler.failNext('getPermissionStatus');
    const permissionFailure = serviceFailure(await env.services.reminders.getReminderState());
    expect(permissionFailure).toMatchObject({
      code: IncidentCode.REMINDER_STATE_CHECK_FAILED,
      operation: 'reminder.state',
      context: { phase: 'permission_check' },
    });

    env.scheduler.failNext('listScheduledReminders');
    const listFailure = serviceFailure(
      await env.services.reminders.getReminderState({ source: 'settings' }),
    );
    expect(listFailure).toMatchObject({
      code: IncidentCode.REMINDER_STATE_CHECK_FAILED,
      operation: 'reminder.state',
      context: { phase: 'list' },
    });
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(2);
    expect(new Set(logs.incidents.map((incident) => incident.correlationId))).toEqual(
      new Set([listFailure.correlationId, permissionFailure.correlationId]),
    );
    expect(
      logs.incidents.every(
        (incident) => incident.code === IncidentCode.REMINDER_STATE_CHECK_FAILED,
      ),
    ).toBe(true);
  });

  it('maps a missing settings row and a settings read failure to single DB_QUERY_FAILED incidents', async () => {
    env.raw.run('DELETE FROM app_settings');
    const missing = serviceFailure(await env.services.reminders.getReminderState());
    expect(missing).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'reminder.state',
      context: { phase: 'query', reason: 'not_found' },
    });

    env.failNextQuery();
    const dbFailure = serviceFailure(
      await env.services.reminders.reconcileReminder({ allowPermissionPrompt: false }),
    );
    expect(dbFailure).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'reminder.reconcile',
    });
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(2);
    expect(new Set(logs.incidents.map((incident) => incident.correlationId))).toEqual(
      new Set([dbFailure.correlationId, missing.correlationId]),
    );
  });

  it('opens Android notification settings and maps failure to SYSTEM_SETTINGS_OPEN_FAILED', async () => {
    const opened = await env.services.reminders.openNotificationSettings();
    if (!opened.ok) throw new Error('expected open settings success');
    expect(env.scheduler.settingsOpenCount).toBe(1);

    env.scheduler.failNext('openSettings');
    const failure = serviceFailure(
      await env.services.reminders.openNotificationSettings({
        source: 'settings',
        trigger: 'user_retry',
      }),
    );
    expect(failure).toMatchObject({
      code: IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED,
      operation: 'notification.settings.open',
      context: { phase: 'navigate' },
    });
    expect(env.scheduler.settingsOpenCount).toBe(1);
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED,
      correlationId: failure.correlationId,
      operation: 'notification.settings.open',
    });
    expect(
      logs.traces.some(
        (trace) => trace.operation === 'notification.settings.open' && trace.outcome === 'ok',
      ),
    ).toBe(true);
  });

  it('handles notification taps, ignores invalid payloads with a trace, and logs navigation failures once', async () => {
    const urls: string[] = [];
    const navigate = (url: string): void => {
      urls.push(url);
    };
    const handled = await env.services.reminders.handleNotificationResponse(TAP_EVENT, navigate);
    if (!handled.ok) throw new Error('expected handled tap');
    expect(handled.value).toEqual({ action: 'navigated', url: REMINDER_CHECK_IN_URL });
    expect(urls).toEqual([REMINDER_CHECK_IN_URL]);

    const ignored = await env.services.reminders.handleNotificationResponse(
      { kind: 'ignored' },
      navigate,
    );
    if (!ignored.ok) throw new Error('expected ignored event');
    expect(ignored.value).toEqual({ action: 'ignored' });
    expect(urls).toHaveLength(1);

    const badUrlEvent = {
      kind: 'tap',
      data: { kind: 'daily_check_in', url: '/somewhere-else' },
    } as unknown as ReminderResponseEvent;
    const badUrl = await env.services.reminders.handleNotificationResponse(badUrlEvent, navigate);
    if (!badUrl.ok) throw new Error('expected malformed ignored');
    expect(badUrl.value).toEqual({ action: 'ignored' });

    const badKindEvent = {
      kind: 'tap',
      data: { kind: 'other', url: REMINDER_CHECK_IN_URL },
    } as unknown as ReminderResponseEvent;
    expect(
      (await env.services.reminders.handleNotificationResponse(badKindEvent, navigate)).ok,
    ).toBe(true);
    const nullDataEvent = { kind: 'tap', data: null } as unknown as ReminderResponseEvent;
    expect(
      (await env.services.reminders.handleNotificationResponse(nullDataEvent, navigate)).ok,
    ).toBe(true);

    const failingNavigate = (): Promise<void> => Promise.reject(new Error('router not ready'));
    const failure = serviceFailure(
      await env.services.reminders.handleNotificationResponse(TAP_EVENT, failingNavigate),
    );
    expect(failure).toMatchObject({
      code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
      operation: 'reminder.response',
      context: { phase: 'navigate' },
    });
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
      correlationId: failure.correlationId,
      operation: 'reminder.response',
    });
    expect(
      logs.traces.filter(
        (trace) => trace.operation === 'reminder.response' && trace.outcome === 'ok',
      ).length,
    ).toBe(5);
    expect(
      logs.traces.filter(
        (trace) => trace.operation === 'reminder.response' && trace.outcome === 'failed',
      ),
    ).toHaveLength(1);
  });

  it('consumes an initial notification response once, clears it, and maps failures once', async () => {
    const urls: string[] = [];
    const navigate = (url: string): void => {
      urls.push(url);
    };
    const none = await env.services.reminders.consumeInitialNotificationResponse(navigate);
    if (!none.ok) throw new Error('expected no response');
    expect(none.value).toEqual({ action: 'none' });

    env.scheduler.lastResponse = TAP_EVENT;
    const first = await env.services.reminders.consumeInitialNotificationResponse(navigate);
    if (!first.ok) throw new Error('expected initial tap');
    expect(first.value).toEqual({ action: 'navigated', url: REMINDER_CHECK_IN_URL });
    expect(urls).toEqual([REMINDER_CHECK_IN_URL]);
    expect(env.scheduler.lastResponse).toBeNull();

    const second = await env.services.reminders.consumeInitialNotificationResponse(navigate);
    if (!second.ok) throw new Error('expected consumed once');
    expect(second.value).toEqual({ action: 'none' });
    expect(urls).toHaveLength(1);

    env.scheduler.lastResponse = { kind: 'ignored' };
    const ignored = await env.services.reminders.consumeInitialNotificationResponse(navigate);
    if (!ignored.ok) throw new Error('expected ignored cold response');
    expect(ignored.value).toEqual({ action: 'ignored' });
    expect(env.scheduler.lastResponse).toBeNull();

    env.scheduler.failNext('getLastResponse');
    const readFailure = serviceFailure(
      await env.services.reminders.consumeInitialNotificationResponse(navigate),
    );
    expect(readFailure).toMatchObject({
      code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
      context: { phase: 'list' },
    });

    env.scheduler.lastResponse = TAP_EVENT;
    const failingNavigate = (): void => {
      throw new Error('navigation failed');
    };
    const navFailure = serviceFailure(
      await env.services.reminders.consumeInitialNotificationResponse(failingNavigate),
    );
    expect(navFailure).toMatchObject({
      code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
      context: { phase: 'navigate' },
    });
    expect(env.scheduler.lastResponse).toBeNull();

    env.scheduler.lastResponse = TAP_EVENT;
    env.scheduler.failNext('clearLastResponse');
    const clearFailure = serviceFailure(
      await env.services.reminders.consumeInitialNotificationResponse(navigate),
    );
    expect(clearFailure).toMatchObject({
      code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
      context: { phase: 'cleanup' },
    });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(3);
    expect(new Set(logs.incidents.map((incident) => incident.correlationId))).toEqual(
      new Set([clearFailure.correlationId, navFailure.correlationId, readFailure.correlationId]),
    );
    expect(logs.incidents.every((incident) => incident.operation === 'reminder.response')).toBe(
      true,
    );
  });

  it('subscribes to warm responses and reports subscription failures with one incident', async () => {
    const urls: string[] = [];
    const navigate = (url: string): void => {
      urls.push(url);
    };
    let resolveHandled: (result: ServiceResult<ReminderResponseOutcome>) => void = () => {
      throw new Error('promise not ready');
    };
    const handledPromise = new Promise<ServiceResult<ReminderResponseOutcome>>((resolve) => {
      resolveHandled = resolve;
    });
    const subscribed = await env.services.reminders.subscribeToNotificationResponses(navigate, {
      source: 'notification',
      onHandled: (result) => {
        resolveHandled(result);
      },
    });
    if (!subscribed.ok) throw new Error('expected subscription');
    env.scheduler.emitResponse(TAP_EVENT);
    const handled = await handledPromise;
    if (!handled.ok) throw new Error('expected warm tap success');
    expect(handled.value).toEqual({ action: 'navigated', url: REMINDER_CHECK_IN_URL });
    expect(urls).toEqual([REMINDER_CHECK_IN_URL]);
    subscribed.value.remove();

    env.scheduler.failNext('subscribeToResponses');
    const failure = serviceFailure(
      await env.services.reminders.subscribeToNotificationResponses(navigate),
    );
    expect(failure).toMatchObject({
      code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
      operation: 'reminder.response',
      context: { phase: 'list' },
    });
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
      correlationId: failure.correlationId,
    });
  });

  it('logs an unexpected rejection in a warm response handler once instead of swallowing it', async () => {
    const navigate = (): void => undefined;
    const callbackError = new Error('subscriber callback failed');
    const onHandled = jest.fn(() => {
      throw callbackError;
    });
    const subscribed = await env.services.reminders.subscribeToNotificationResponses(navigate, {
      source: 'notification',
      onHandled,
    });
    if (!subscribed.ok) throw new Error('expected subscription');
    env.scheduler.emitResponse(TAP_EVENT);
    let logs = await env.logger.readLogs();
    const hasFailureTrace = (): boolean =>
      logs.traces.some(
        (trace) =>
          trace.operation === 'reminder.response' &&
          trace.event === 'operation' &&
          trace.outcome === 'failed',
      );
    for (
      let attempt = 0;
      attempt < 20 && (logs.incidents.length === 0 || !hasFailureTrace());
      attempt += 1
    ) {
      await Promise.resolve();
      logs = await env.logger.readLogs();
    }
    expect(onHandled).toHaveBeenCalledTimes(1);
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.UNEXPECTED_ERROR,
      operation: 'reminder.response',
    });
    expect(hasFailureTrace()).toBe(true);
    subscribed.value.remove();
  });
});
