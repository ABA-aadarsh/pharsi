import { Pressable, Text, AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  buildIncidentNoticeView,
  getIncidentPresenter,
  getIncidentTechnicalSummary,
} from '@/copy/presenters';
import { IncidentCode } from '@/domain/errors';
import { err } from '@/domain/result';
import { AppProviders } from '@/providers/AppProviders';
import { PROACTIVE_NOTICE_THROTTLE_MS, useGlobalNotice } from '@/providers/GlobalNoticeProvider';
import type { ReminderReconcileOutcome } from '@/services/reminder-service';
import type { ServiceResult } from '@/services/results';
import {
  TEST_METRICS,
  createFakeRuntime,
  makeAppFailure,
  renderWithProviders,
  type FakeRuntimeHarness,
} from '../../helpers/ui';

function notice(code: IncidentCode, incidentId: string) {
  return buildIncidentNoticeView({
    code,
    incidentId,
    summary: getIncidentTechnicalSummary(code),
  });
}

function NoticeTrigger() {
  const { showGlobalNotice } = useGlobalNotice();
  return (
    <>
      <Pressable
        testID="proactive-a1"
        onPress={() => {
          showGlobalNotice(
            notice(IncidentCode.REMINDER_SCHEDULE_FAILED, '11111111-1111-4111-8111-111111111111'),
            {
              throttled: true,
            },
          );
        }}
      >
        <Text>a1</Text>
      </Pressable>
      <Pressable
        testID="proactive-a2"
        onPress={() => {
          showGlobalNotice(
            notice(IncidentCode.REMINDER_SCHEDULE_FAILED, '22222222-2222-4222-8222-222222222222'),
            {
              throttled: true,
            },
          );
        }}
      >
        <Text>a2</Text>
      </Pressable>
      <Pressable
        testID="proactive-b"
        onPress={() => {
          showGlobalNotice(
            notice(
              IncidentCode.REMINDER_STATE_CHECK_FAILED,
              '44444444-4444-4444-8444-444444444444',
            ),
            {
              throttled: true,
            },
          );
        }}
      >
        <Text>b</Text>
      </Pressable>
      <Pressable
        testID="user-a"
        onPress={() => {
          showGlobalNotice(
            notice(IncidentCode.REMINDER_SCHEDULE_FAILED, '33333333-3333-4333-8333-333333333333'),
          );
        }}
      >
        <Text>user</Text>
      </Pressable>
    </>
  );
}

describe('GlobalNoticeProvider proactive throttling', () => {
  it('shows at most one notice per code per 10 minutes, allows other codes and user-initiated notices', async () => {
    const harness = createFakeRuntime();
    await renderWithProviders(<NoticeTrigger />, { harness });
    await fireEvent.press(screen.getByTestId('proactive-a1'));
    expect(
      screen.getByText(getIncidentPresenter(IncidentCode.REMINDER_SCHEDULE_FAILED).title),
    ).toBeTruthy();
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED · Ref 11111111/)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('proactive-a2'));
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED · Ref 11111111/)).toBeTruthy();
    expect(screen.queryByText(/Ref 22222222/)).toBeNull();

    await fireEvent.press(screen.getByTestId('proactive-b'));
    expect(screen.getByText(/Code REMINDER_STATE_CHECK_FAILED · Ref 44444444/)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('user-a'));
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED · Ref 33333333/)).toBeTruthy();

    harness.clock.advance(PROACTIVE_NOTICE_THROTTLE_MS - 1);
    await fireEvent.press(screen.getByTestId('proactive-a2'));
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED · Ref 33333333/)).toBeTruthy();

    harness.clock.advance(1);
    await fireEvent.press(screen.getByTestId('proactive-a2'));
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED · Ref 22222222/)).toBeTruthy();
  });

  it('shows a pending LOG_WRITE_FAILED notice on mount when the logger degraded before providers mounted', async () => {
    const harness = createFakeRuntime();
    harness.storage.failAppend = true;
    await harness.logger.recordIncident({
      incidentId: '11111111-1111-4111-8111-111111111111',
      correlationId: '22222222-2222-4222-8222-222222222222',
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'entry.create',
      summary: getIncidentTechnicalSummary(IncidentCode.DB_WRITE_FAILED),
      errorName: 'Error',
      context: { phase: 'write' },
    });
    await renderWithProviders(<Text>probe</Text>, { harness });
    await waitFor(() => {
      expect(screen.getByTestId('global-error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code LOG_WRITE_FAILED/)).toBeTruthy();
    expect(
      screen.getByText(getIncidentPresenter(IncidentCode.LOG_WRITE_FAILED).title),
    ).toBeTruthy();
  });

  it('seeds the throttle from a pending initial notice', async () => {
    const harness = createFakeRuntime();
    const runtime = {
      ...harness.runtime,
      pendingGlobalNotice: notice(
        IncidentCode.REMINDER_SCHEDULE_FAILED,
        '11111111-1111-4111-8111-111111111111',
      ),
    };
    await renderWithProviders(<NoticeTrigger />, { runtime, harness });
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED · Ref 11111111/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('proactive-a2'));
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED · Ref 11111111/)).toBeTruthy();
    harness.clock.advance(PROACTIVE_NOTICE_THROTTLE_MS);
    await fireEvent.press(screen.getByTestId('proactive-a2'));
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED · Ref 22222222/)).toBeTruthy();
  });

  it('logs an incident for every proactive startup/foreground failure while throttling the notice', async () => {
    const base = createFakeRuntime();
    let call = 0;
    const incidentIds = [
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    ];
    const reconcileReminder = jest.fn(
      async (): Promise<ServiceResult<ReminderReconcileOutcome>> => {
        const incidentId = incidentIds[call] ?? incidentIds[incidentIds.length - 1] ?? '';
        const correlationId = `99999999-9999-4999-8999-${String(call + 1).padStart(12, '0')}`;
        call += 1;
        await base.logger.recordIncident({
          incidentId,
          correlationId,
          code: IncidentCode.REMINDER_SCHEDULE_FAILED,
          operation: 'reminder.reconcile',
          summary: getIncidentTechnicalSummary(IncidentCode.REMINDER_SCHEDULE_FAILED),
          errorName: 'Error',
          context: { phase: 'schedule' },
        });
        return err(
          makeAppFailure({
            code: IncidentCode.REMINDER_SCHEDULE_FAILED,
            operation: 'reminder.reconcile',
            incidentId,
            correlationId,
          }),
        );
      },
    );
    const harness: FakeRuntimeHarness = {
      ...base,
      runtime: {
        ...base.runtime,
        container: {
          ...base.services,
          reminders: { ...base.services.reminders, reconcileReminder },
        },
      },
    };

    let currentState: AppStateStatus = 'active';
    const listeners: ((state: AppStateStatus) => void)[] = [];
    const originalDescriptor = Object.getOwnPropertyDescriptor(AppState, 'currentState');
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      get: () => currentState,
    });
    const addSpy = jest.spyOn(AppState, 'addEventListener').mockImplementation((type, handler) => {
      if (type === 'change') listeners.push(handler);
      return { remove: jest.fn() };
    });

    try {
      await render(
        <SafeAreaProvider initialMetrics={TEST_METRICS}>
          <AppProviders runtime={harness.runtime} fontsLoaded>
            <Text testID="probe">probe</Text>
          </AppProviders>
        </SafeAreaProvider>,
      );
      await waitFor(() => {
        expect(reconcileReminder).toHaveBeenCalledTimes(1);
      });
      await waitFor(() => {
        expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED · Ref 11111111/)).toBeTruthy();
      });
      expect((await base.logger.readLogs()).incidents).toHaveLength(1);

      const foreground = async (): Promise<void> => {
        currentState = 'background';
        await act(() => {
          for (const listener of listeners) listener('background');
        });
        currentState = 'active';
        await act(() => {
          for (const listener of listeners) listener('active');
        });
      };
      await foreground();
      await waitFor(() => {
        expect(reconcileReminder).toHaveBeenCalledTimes(2);
      });
      expect((await base.logger.readLogs()).incidents).toHaveLength(2);
      expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED · Ref 11111111/)).toBeTruthy();
      expect(screen.queryByText(/Ref 22222222/)).toBeNull();

      base.clock.advance(PROACTIVE_NOTICE_THROTTLE_MS);
      await foreground();
      await waitFor(() => {
        expect(reconcileReminder).toHaveBeenCalledTimes(3);
      });
      expect((await base.logger.readLogs()).incidents).toHaveLength(3);
      await waitFor(() => {
        expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED · Ref 33333333/)).toBeTruthy();
      });
    } finally {
      addSpy.mockRestore();
      if (originalDescriptor !== undefined) {
        Object.defineProperty(AppState, 'currentState', originalDescriptor);
      }
    }
  });
});
