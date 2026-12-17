import { IncidentCode } from '@/domain/errors';
import {
  NOTIFICATION_CHANNEL_ID,
  type ReminderResponseEvent,
  type ScheduledReminderRecord,
} from '@/platform/contracts';
import { createNotificationScheduler } from '@/platform/notifications';

interface MockSubscription {
  readonly remove: jest.Mock<undefined, []>;
}

const mockSetNotificationHandler = jest.fn<undefined, [unknown]>();
const mockSetNotificationChannelAsync = jest.fn<Promise<unknown>, [string, unknown]>();
const mockGetPermissionsAsync = jest.fn<Promise<unknown>, []>();
const mockRequestPermissionsAsync = jest.fn<Promise<unknown>, []>();
const mockGetAllScheduledNotificationsAsync = jest.fn<Promise<readonly unknown[]>, []>();
const mockScheduleNotificationAsync = jest.fn<Promise<string>, [unknown]>();
const mockCancelScheduledNotificationAsync = jest.fn<Promise<void>, [string]>();
const mockGetLastNotificationResponse = jest.fn<unknown, []>();
const mockClearLastNotificationResponse = jest.fn<undefined, []>();
const mockOpenSettings = jest.fn<Promise<void>, []>();
const mockAddNotificationResponseReceivedListener = jest.fn<
  MockSubscription,
  [(response: unknown) => void]
>();

jest.mock('expo-notifications', () => ({
  AndroidImportance: {
    UNKNOWN: 0,
    UNSPECIFIED: 1,
    NONE: 2,
    MIN: 3,
    LOW: 4,
    DEFAULT: 5,
    HIGH: 6,
    MAX: 7,
  },
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  SchedulableTriggerInputTypes: {
    CALENDAR: 'calendar',
    DAILY: 'daily',
    WEEKLY: 'weekly',
    MONTHLY: 'monthly',
    YEARLY: 'yearly',
    DATE: 'date',
    TIME_INTERVAL: 'timeInterval',
  },
  setNotificationHandler: (handler: unknown) => {
    mockSetNotificationHandler(handler);
  },
  setNotificationChannelAsync: (id: string, channel: unknown) =>
    mockSetNotificationChannelAsync(id, channel),
  getPermissionsAsync: () => mockGetPermissionsAsync(),
  requestPermissionsAsync: () => mockRequestPermissionsAsync(),
  getAllScheduledNotificationsAsync: () => mockGetAllScheduledNotificationsAsync(),
  scheduleNotificationAsync: (request: unknown) => mockScheduleNotificationAsync(request),
  cancelScheduledNotificationAsync: (id: string) => mockCancelScheduledNotificationAsync(id),
  getLastNotificationResponse: () => mockGetLastNotificationResponse(),
  clearLastNotificationResponse: () => {
    mockClearLastNotificationResponse();
  },
  addNotificationResponseReceivedListener: (listener: (response: unknown) => void) =>
    mockAddNotificationResponseReceivedListener(listener),
}));

jest.mock('expo-linking', () => ({
  openSettings: () => mockOpenSettings(),
}));

const DEFAULT_ACTION = 'expo.modules.notifications.actions.DEFAULT';

function validResponse(url = '/today?checkIn=1', kind = 'daily_check_in'): unknown {
  return {
    actionIdentifier: DEFAULT_ACTION,
    notification: {
      date: 1,
      request: {
        identifier: 'notif-1',
        content: {
          title: "Pharsi's daily check-in",
          body: 'Anything to log from today? Take a moment to review.',
          data: { kind, url },
        },
        trigger: { type: 'daily', hour: 21, minute: 0 },
      },
    },
  };
}

describe('NotificationScheduler adapter', () => {
  beforeEach(() => {
    mockSetNotificationHandler.mockReset();
    mockSetNotificationChannelAsync.mockReset();
    mockSetNotificationChannelAsync.mockResolvedValue(null);
    mockGetPermissionsAsync.mockReset();
    mockRequestPermissionsAsync.mockReset();
    mockGetAllScheduledNotificationsAsync.mockReset();
    mockScheduleNotificationAsync.mockReset();
    mockCancelScheduledNotificationAsync.mockReset();
    mockCancelScheduledNotificationAsync.mockResolvedValue(undefined);
    mockGetLastNotificationResponse.mockReset();
    mockClearLastNotificationResponse.mockReset();
    mockOpenSettings.mockReset();
    mockOpenSettings.mockResolvedValue(undefined);
    mockAddNotificationResponseReceivedListener.mockReset();
  });

  it('configures the foreground handler with banner/list/sound on and badge off', async () => {
    const scheduler = createNotificationScheduler();
    expect(scheduler.setNotificationHandler()).toEqual({ ok: true, value: undefined });
    const handler = mockSetNotificationHandler.mock.calls[0]?.[0];
    expect(handler).toBeDefined();
    const typedHandler = handler as {
      readonly handleNotification: (n: unknown) => Promise<Record<string, unknown>>;
    };
    await expect(typedHandler.handleNotification({})).resolves.toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    });
  });

  it('maps a handler registration throw to a safe failure', () => {
    mockSetNotificationHandler.mockImplementation(() => {
      throw Object.assign(new Error('handler failed /secret'), { code: 'EERR' });
    });
    const result = createNotificationScheduler().setNotificationHandler();
    expect(result).toMatchObject({
      ok: false,
      error: {
        kind: 'platform_failure',
        code: IncidentCode.UNEXPECTED_ERROR,
        context: { phase: 'init', systemErrorCode: 'EERR' },
      },
    });
    expect(JSON.stringify(result)).not.toContain('/secret');
  });

  it('creates the exact daily-check-in channel and maps failures to REMINDER_SCHEDULE_FAILED', async () => {
    const scheduler = createNotificationScheduler();
    expect(await scheduler.ensureChannel()).toEqual({ ok: true, value: undefined });
    expect(mockSetNotificationChannelAsync).toHaveBeenCalledWith(NOTIFICATION_CHANNEL_ID, {
      name: 'Daily check-in',
      description: "A daily reminder to review today's records.",
      importance: 5,
      sound: 'default',
      vibrationPattern: [0, 250, 250, 250],
      enableVibrate: true,
      enableLights: true,
      lightColor: '#2B63F0',
      showBadge: false,
    });

    mockSetNotificationChannelAsync.mockRejectedValue(new Error('channel failed at /data/SECRET'));
    const failed = await scheduler.ensureChannel();
    expect(failed).toMatchObject({
      ok: false,
      error: {
        kind: 'platform_failure',
        code: IncidentCode.REMINDER_SCHEDULE_FAILED,
        context: { phase: 'channel' },
      },
    });
    expect(JSON.stringify(failed)).not.toContain('SECRET');
  });

  it('maps permission responses to granted/denied/undetermined/unavailable', async () => {
    const scheduler = createNotificationScheduler();
    const cases: readonly [unknown, string][] = [
      [{ status: 'granted', granted: true, canAskAgain: true }, 'granted'],
      [{ status: 'denied', granted: false, canAskAgain: true }, 'denied'],
      [{ status: 'undetermined', granted: false, canAskAgain: true }, 'undetermined'],
      [{ status: 'something-else', granted: false, canAskAgain: false }, 'unavailable'],
      [null, 'unavailable'],
    ];
    for (const [response, expected] of cases) {
      mockGetPermissionsAsync.mockResolvedValue(response);
      expect(await scheduler.getPermissionStatus()).toEqual({ ok: true, value: expected });
    }
    expect(mockRequestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('ensures the channel before requesting permission and maps failures', async () => {
    const scheduler = createNotificationScheduler();
    mockSetNotificationChannelAsync.mockResolvedValue(null);
    mockRequestPermissionsAsync.mockResolvedValue({ status: 'granted', granted: true });

    expect(await scheduler.requestPermission()).toEqual({ ok: true, value: 'granted' });
    expect(mockSetNotificationChannelAsync.mock.invocationCallOrder[0]).toBeLessThan(
      mockRequestPermissionsAsync.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );

    mockRequestPermissionsAsync.mockRejectedValue(new Error('request failed CANARY'));
    const requestFailed = await scheduler.requestPermission();
    expect(requestFailed).toMatchObject({
      ok: false,
      error: {
        code: IncidentCode.REMINDER_PERMISSION_REQUEST_FAILED,
        context: { phase: 'permission_request' },
      },
    });
    expect(JSON.stringify(requestFailed)).not.toContain('CANARY');

    mockSetNotificationChannelAsync.mockRejectedValue(new Error('channel failed'));
    const channelFailed = await scheduler.requestPermission();
    expect(channelFailed).toMatchObject({
      ok: false,
      error: { code: IncidentCode.REMINDER_SCHEDULE_FAILED, context: { phase: 'channel' } },
    });
  });

  it('maps getPermissionStatus and list failures to REMINDER_STATE_CHECK_FAILED', async () => {
    const scheduler = createNotificationScheduler();
    mockGetPermissionsAsync.mockRejectedValue(new Error('permission check failed'));
    expect(await scheduler.getPermissionStatus()).toMatchObject({
      ok: false,
      error: {
        code: IncidentCode.REMINDER_STATE_CHECK_FAILED,
        context: { phase: 'permission_check' },
      },
    });

    mockGetAllScheduledNotificationsAsync.mockRejectedValue(new Error('list failed'));
    expect(await scheduler.listScheduledReminders()).toMatchObject({
      ok: false,
      error: {
        code: IncidentCode.REMINDER_STATE_CHECK_FAILED,
        context: { phase: 'list' },
      },
    });
  });

  it('schedules one DAILY best-effort check-in with exact content and no action buttons', async () => {
    const scheduler = createNotificationScheduler();
    mockScheduleNotificationAsync.mockResolvedValue('scheduled-1');

    const result = await scheduler.scheduleDailyReminder({ hour: 21, minute: 0 });
    expect(result).toEqual({ ok: true, value: { id: 'scheduled-1' } });
    expect(mockSetNotificationChannelAsync.mock.invocationCallOrder[0]).toBeLessThan(
      mockScheduleNotificationAsync.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
    const request = mockScheduleNotificationAsync.mock.calls[0]?.[0];
    expect(request).toEqual({
      content: {
        title: "Pharsi's daily check-in",
        body: 'Anything to log from today? Take a moment to review.',
        sound: 'default',
        data: { kind: 'daily_check_in', url: '/today?checkIn=1' },
      },
      trigger: {
        type: 'daily',
        hour: 21,
        minute: 0,
        channelId: 'daily-check-in',
        delivery: 'bestEffort',
      },
    });
    const typedRequest = request as {
      readonly content: Record<string, unknown>;
      readonly trigger: Record<string, unknown>;
    };
    expect(typedRequest.content).not.toHaveProperty('categoryIdentifier');
    expect(typedRequest.content).not.toHaveProperty('actions');
    expect(typedRequest.trigger.delivery).toBe('bestEffort');
    expect(typedRequest.trigger).not.toHaveProperty('alarmClock');
  });

  it('rejects invalid times and maps channel/schedule failures to REMINDER_SCHEDULE_FAILED', async () => {
    const scheduler = createNotificationScheduler();
    expect(await scheduler.scheduleDailyReminder({ hour: 24, minute: 0 })).toMatchObject({
      ok: false,
      error: { code: IncidentCode.REMINDER_SCHEDULE_FAILED, context: { phase: 'schedule' } },
    });
    expect(mockScheduleNotificationAsync).not.toHaveBeenCalled();

    mockScheduleNotificationAsync.mockRejectedValue(new Error('schedule failed CANARY'));
    const scheduleFailed = await scheduler.scheduleDailyReminder({ hour: 9, minute: 30 });
    expect(scheduleFailed).toMatchObject({
      ok: false,
      error: {
        code: IncidentCode.REMINDER_SCHEDULE_FAILED,
        context: { phase: 'schedule' },
      },
    });
    expect(JSON.stringify(scheduleFailed)).not.toContain('CANARY');

    mockSetNotificationChannelAsync.mockRejectedValue(new Error('channel failed'));
    const channelFailed = await scheduler.scheduleDailyReminder({ hour: 9, minute: 30 });
    expect(channelFailed).toMatchObject({
      ok: false,
      error: { code: IncidentCode.REMINDER_SCHEDULE_FAILED, context: { phase: 'channel' } },
    });
    expect(mockScheduleNotificationAsync).toHaveBeenCalledTimes(1);
  });

  it('maps scheduled notifications to safe reminder records only', async () => {
    mockGetAllScheduledNotificationsAsync.mockResolvedValue([
      {
        identifier: 'a',
        content: { data: { kind: 'daily_check_in', url: '/today?checkIn=1' } },
        trigger: { type: 'daily', hour: 21, minute: 5 },
      },
      {
        identifier: 'b',
        content: { data: { kind: 'other' } },
        trigger: { type: 'daily', hour: 8, minute: 0 },
      },
      {
        identifier: 'c',
        content: { data: {} },
        trigger: { type: 'timeInterval', seconds: 60, repeats: true },
      },
      {
        identifier: 'd',
        content: { data: { kind: 'daily_check_in' } },
        trigger: { type: 'daily', hour: 25, minute: 0 },
      },
      { identifier: '', content: {}, trigger: null },
      null,
    ]);
    const result = await createNotificationScheduler().listScheduledReminders();
    const expected: readonly ScheduledReminderRecord[] = [
      { id: 'a', hour: 21, minute: 5, kind: 'daily_check_in' },
      { id: 'b', hour: 8, minute: 0, kind: null },
      { id: 'c', hour: null, minute: null, kind: null },
      { id: 'd', hour: null, minute: null, kind: 'daily_check_in' },
    ];
    expect(result).toEqual({ ok: true, value: expected });
  });

  it('cancels one or many reminders and maps failures to REMINDER_CANCEL_FAILED', async () => {
    const scheduler = createNotificationScheduler();
    expect(await scheduler.cancelReminder('id-1')).toEqual({ ok: true, value: undefined });
    expect(mockCancelScheduledNotificationAsync).toHaveBeenCalledWith('id-1');
    expect(await scheduler.cancelReminder('')).toEqual({ ok: true, value: undefined });
    expect(mockCancelScheduledNotificationAsync).toHaveBeenCalledTimes(1);

    expect(await scheduler.cancelReminders(['a', 'b'])).toEqual({ ok: true, value: undefined });
    expect(mockCancelScheduledNotificationAsync.mock.calls.map((call) => call[0])).toEqual([
      'id-1',
      'a',
      'b',
    ]);

    mockCancelScheduledNotificationAsync.mockRejectedValueOnce(new Error('cancel failed'));
    const failed = await scheduler.cancelReminder('c');
    expect(failed).toMatchObject({
      ok: false,
      error: { code: IncidentCode.REMINDER_CANCEL_FAILED, context: { phase: 'cancel' } },
    });

    mockCancelScheduledNotificationAsync.mockRejectedValueOnce(new Error('cancel failed'));
    const multiFailed = await scheduler.cancelReminders(['d', 'e']);
    expect(multiFailed).toMatchObject({
      ok: false,
      error: { code: IncidentCode.REMINDER_CANCEL_FAILED, context: { phase: 'cancel' } },
    });
  });

  it('opens Android settings via Linking and maps failure to SYSTEM_SETTINGS_OPEN_FAILED', async () => {
    const scheduler = createNotificationScheduler();
    expect(await scheduler.openSettings()).toEqual({ ok: true, value: undefined });
    expect(mockOpenSettings).toHaveBeenCalledTimes(1);

    mockOpenSettings.mockRejectedValue(new Error('settings failed /secret/CANARY'));
    const failed = await scheduler.openSettings();
    expect(failed).toMatchObject({
      ok: false,
      error: {
        code: IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED,
        context: { phase: 'navigate' },
      },
    });
    expect(JSON.stringify(failed)).not.toContain('CANARY');
  });

  it('validates cold-start and warm notification responses safely', async () => {
    const scheduler = createNotificationScheduler();

    mockGetLastNotificationResponse.mockReturnValue(null);
    expect(await scheduler.getLastResponse()).toEqual({ ok: true, value: null });

    mockGetLastNotificationResponse.mockReturnValue(validResponse());
    expect(await scheduler.getLastResponse()).toEqual({
      ok: true,
      value: {
        kind: 'tap',
        data: { kind: 'daily_check_in', url: '/today?checkIn=1' },
      },
    });

    for (const invalid of [
      validResponse('/today'),
      validResponse('/today?checkIn=1', 'other'),
      { ...(validResponse() as Record<string, unknown>), actionIdentifier: 'other-action' },
      { actionIdentifier: DEFAULT_ACTION, notification: null },
      null,
    ]) {
      if (invalid === null) continue;
      mockGetLastNotificationResponse.mockReturnValue(invalid);
      expect(await scheduler.getLastResponse()).toEqual({
        ok: true,
        value: { kind: 'ignored' },
      });
    }

    mockGetLastNotificationResponse.mockImplementation(() => {
      throw new Error('last response failed CANARY');
    });
    const lastFailed = await scheduler.getLastResponse();
    expect(lastFailed).toMatchObject({
      ok: false,
      error: {
        code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
        context: { phase: 'list' },
      },
    });
    expect(JSON.stringify(lastFailed)).not.toContain('CANARY');
  });

  it('clears the last response and maps failures to REMINDER_RESPONSE_HANDLING_FAILED', async () => {
    const scheduler = createNotificationScheduler();
    expect(await scheduler.clearLastResponse()).toEqual({ ok: true, value: undefined });
    expect(mockClearLastNotificationResponse).toHaveBeenCalledTimes(1);

    mockClearLastNotificationResponse.mockImplementation(() => {
      throw new Error('clear failed');
    });
    const failed = await scheduler.clearLastResponse();
    expect(failed).toMatchObject({
      ok: false,
      error: {
        code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
        context: { phase: 'cleanup' },
      },
    });
  });

  it('subscribes to warm responses, validates payloads, and removes the subscription', () => {
    const remove = jest.fn<undefined, []>();
    mockAddNotificationResponseReceivedListener.mockReturnValue({ remove });
    const scheduler = createNotificationScheduler();
    const events: ReminderResponseEvent[] = [];
    const subscription = scheduler.subscribeToResponses((event) => events.push(event));
    expect(subscription.ok).toBe(true);
    const listener = mockAddNotificationResponseReceivedListener.mock.calls[0]?.[0];
    expect(listener).toBeDefined();
    listener?.(validResponse());
    listener?.(validResponse('/wrong'));
    expect(events).toEqual([
      { kind: 'tap', data: { kind: 'daily_check_in', url: '/today?checkIn=1' } },
      { kind: 'ignored' },
    ]);
    if (subscription.ok) subscription.value.remove();
    expect(remove).toHaveBeenCalledTimes(1);

    mockAddNotificationResponseReceivedListener.mockImplementation(() => {
      throw new Error('subscribe failed');
    });
    expect(scheduler.subscribeToResponses(() => undefined)).toMatchObject({
      ok: false,
      error: {
        code: IncidentCode.REMINDER_RESPONSE_HANDLING_FAILED,
        context: { phase: 'list' },
      },
    });
  });
});
