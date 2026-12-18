import { IncidentCode } from '@/domain/errors';
import { useEffect } from 'react';
import { AppState, Text, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { getIncidentPresenter } from '@/copy/presenters';
import { err, ok } from '@/domain/result';
import { DATE_TICK_INTERVAL_MS, AppProviders } from '@/providers/AppProviders';
import { useBootstrap, type BootstrapContextValue } from '@/providers/bootstrap-context';
import type { ReminderReconcileInput, ReminderReconcileOutcome } from '@/services/reminder-service';
import type { ServiceResult } from '@/services/results';
import {
  TEST_METRICS,
  createFakeRuntime,
  makeAppFailure,
  type FakeRuntimeHarness,
} from '../../helpers/ui';

function CaptureProbe({ capture }: { readonly capture: (value: BootstrapContextValue) => void }) {
  const context = useBootstrap();
  useEffect(() => {
    capture(context);
  }, [capture, context]);
  return <Text testID="lifecycle-date">{context.localDate}</Text>;
}

async function renderLifecycle(
  harness: FakeRuntimeHarness,
  capture: (value: BootstrapContextValue) => void,
) {
  return render(
    <SafeAreaProvider initialMetrics={TEST_METRICS}>
      <AppProviders runtime={harness.runtime} fontsLoaded>
        <CaptureProbe capture={capture} />
      </AppProviders>
    </SafeAreaProvider>,
  );
}

function withReconcile(
  harness: FakeRuntimeHarness,
  reconcileReminder: (
    input: ReminderReconcileInput,
  ) => Promise<ServiceResult<ReminderReconcileOutcome>>,
): FakeRuntimeHarness {
  return {
    ...harness,
    runtime: {
      ...harness.runtime,
      container: {
        ...harness.services,
        reminders: { ...harness.services.reminders, reconcileReminder },
      },
    },
  };
}

describe('AppLifecycle', () => {
  it('runs startup reconcile once without prompting and refreshes the time zone', async () => {
    const base = createFakeRuntime();
    const reconcileReminder = jest.fn<
      Promise<ServiceResult<ReminderReconcileOutcome>>,
      [ReminderReconcileInput]
    >(() => Promise.resolve(ok({ kind: 'off' })));
    const harness = withReconcile(base, reconcileReminder);
    let captured: BootstrapContextValue | null = null;
    await renderLifecycle(harness, (value) => {
      captured = value;
    });
    await waitFor(() => {
      expect(reconcileReminder).toHaveBeenCalledTimes(1);
    });
    expect(reconcileReminder).toHaveBeenCalledWith({
      allowPermissionPrompt: false,
      source: 'startup',
      trigger: 'app_start',
    });
    expect(base.clock.refreshCount()).toBe(1);
    expect(captured).not.toBeNull();
  });

  it('surfaces startup reconcile failures as a global notice whose Details opens the sheet', async () => {
    const base = createFakeRuntime();
    const failure = makeAppFailure({
      code: IncidentCode.REMINDER_SCHEDULE_FAILED,
      operation: 'reminder.reconcile',
    });
    const harness = withReconcile(base, () => Promise.resolve(err(failure)));
    await renderLifecycle(harness, () => undefined);
    const presenter = getIncidentPresenter('REMINDER_SCHEDULE_FAILED');
    await waitFor(() => {
      expect(screen.getByTestId('global-error-notice')).toBeTruthy();
    });
    expect(screen.getByText(presenter.title)).toBeTruthy();
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED · Ref 11111111/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.getByText(en.incident.privacyNote)).toBeTruthy();
    });
  });

  it('refreshes time zone, reconciles, and invalidates local-date queries on foreground', async () => {
    const base = createFakeRuntime();
    const reconcileReminder = jest.fn<
      Promise<ServiceResult<ReminderReconcileOutcome>>,
      [ReminderReconcileInput]
    >(() => Promise.resolve(ok({ kind: 'off' })));
    const harness = withReconcile(base, reconcileReminder);

    let currentState: AppStateStatus = 'active';
    const listeners: ((state: AppStateStatus) => void)[] = [];
    const originalDescriptor = Object.getOwnPropertyDescriptor(AppState, 'currentState');
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      get: () => currentState,
    });
    const addSpy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      listeners.push(handler);
      return { remove: jest.fn() };
    });

    let captured: BootstrapContextValue | null = null;
    await renderLifecycle(harness, (value) => {
      captured = value;
    });
    await waitFor(() => {
      expect(reconcileReminder).toHaveBeenCalledTimes(1);
    });
    const context = captured as unknown as BootstrapContextValue;
    const invalidateSpy = jest.spyOn(context.queryClient, 'invalidateQueries');

    base.clock.setNow('2026-12-18T15:30:00.000Z');
    currentState = 'background';
    await act(() => {
      for (const listener of listeners) listener('background');
    });
    currentState = 'active';
    await act(() => {
      for (const listener of listeners) listener('active');
    });

    await waitFor(() => {
      expect(reconcileReminder).toHaveBeenCalledTimes(2);
    });
    expect(reconcileReminder).toHaveBeenLastCalledWith({
      allowPermissionPrompt: false,
      source: 'foreground',
      trigger: 'app_foreground',
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['entries'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['budgets'] });
    await waitFor(() => {
      expect(screen.getByTestId('lifecycle-date').props.children).toBe('2026-12-18');
    });
    expect(base.clock.refreshCount()).toBeGreaterThanOrEqual(2);

    addSpy.mockRestore();
    if (originalDescriptor !== undefined) {
      Object.defineProperty(AppState, 'currentState', originalDescriptor);
    }
  });

  it('ticks while foregrounded and invalidates local-date queries when the date changes', async () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(AppState, 'currentState');
    Object.defineProperty(AppState, 'currentState', {
      configurable: true,
      get: () => 'active',
    });
    const addSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation(() => ({ remove: jest.fn() }));
    let tick: (() => void) | null = null;
    let intervalMs = 0;
    const fakeIntervalHandle = 1 as unknown as ReturnType<typeof setInterval>;
    const realSetInterval = globalThis.setInterval.bind(globalThis);
    const realClearInterval = globalThis.clearInterval.bind(globalThis);
    const setIntervalSpy = jest
      .spyOn(globalThis, 'setInterval')
      .mockImplementation((handler: (...args: unknown[]) => void, timeout?: number) => {
        if (timeout !== DATE_TICK_INTERVAL_MS) {
          return realSetInterval(handler, timeout);
        }
        intervalMs = timeout;
        tick = () => {
          handler();
        };
        return fakeIntervalHandle;
      });
    const clearIntervalSpy = jest
      .spyOn(globalThis, 'clearInterval')
      .mockImplementation((handle) => {
        if ((handle as unknown) === (fakeIntervalHandle as unknown)) return;
        realClearInterval(handle);
      });
    const base = createFakeRuntime();
    const harness = withReconcile(base, () => Promise.resolve(ok({ kind: 'off' })));
    let captured: BootstrapContextValue | null = null;
    await renderLifecycle(harness, (value) => {
      captured = value;
    });
    await waitFor(() => {
      expect(captured).not.toBeNull();
    });
    expect(intervalMs).toBe(DATE_TICK_INTERVAL_MS);
    const context = captured as unknown as BootstrapContextValue;
    const invalidateSpy = jest.spyOn(context.queryClient, 'invalidateQueries');
    base.clock.setNow('2026-12-18T15:30:00.000Z');
    await act(async () => {
      tick?.();
      await Promise.resolve();
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['entries'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['budgets'] });
    await waitFor(() => {
      expect(screen.getByTestId('lifecycle-date').props.children).toBe('2026-12-18');
    });
    // A second tick without a date change does nothing.
    const callsBefore = invalidateSpy.mock.calls.length;
    await act(async () => {
      tick?.();
      await Promise.resolve();
    });
    expect(invalidateSpy.mock.calls.length).toBe(callsBefore);
    setIntervalSpy.mockRestore();
    clearIntervalSpy.mockRestore();
    addSpy.mockRestore();
    if (originalDescriptor !== undefined) {
      Object.defineProperty(AppState, 'currentState', originalDescriptor);
    }
  });
});
