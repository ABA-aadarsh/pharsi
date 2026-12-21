import { IncidentCode, type SafeContext } from '@/domain/errors';
import { useEffect } from 'react';
import { AppState, Text, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { en } from '@/copy/en';
import { getIncidentPresenter } from '@/copy/presenters';
import { mappedFailure, runOperation } from '@/core/operations';
import type { CaptureConfig } from '@/domain/capture';
import { err, ok } from '@/domain/result';
import { DATE_TICK_INTERVAL_MS, AppProviders } from '@/providers/AppProviders';
import { useBootstrap, type BootstrapContextValue } from '@/providers/bootstrap-context';
import { queryKeys } from '@/providers/query';
import type { ServiceContainer } from '@/services/app-bootstrap';
import type { CaptureService } from '@/services/capture-service';
import type { ReminderReconcileInput, ReminderReconcileOutcome } from '@/services/reminder-service';
import type { ServiceResult } from '@/services/results';
import {
  TEST_METRICS,
  createFakeRuntime,
  createFakeSettings,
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

function withCapture(
  harness: FakeRuntimeHarness,
  capture: Partial<CaptureService>,
): FakeRuntimeHarness {
  const container: ServiceContainer = {
    ...harness.runtime.container,
    capture: { ...harness.runtime.container.capture, ...capture },
  };
  return {
    ...harness,
    services: container,
    runtime: { ...harness.runtime, container },
  };
}

function captureFailure<T>(
  harness: FakeRuntimeHarness,
  code: IncidentCode,
  operation: 'capture.syncConfig' | 'capture.consumeServiceFailures',
  context: SafeContext,
): Promise<ServiceResult<T>> {
  return runOperation(
    {
      logger: harness.logger,
      now: () => harness.clock.now(),
      newId: () => harness.ids.newId(),
      operation,
      source: 'capture',
      context,
    },
    () => err(mappedFailure(code, context)),
  );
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
    // Jest spyOn on the preset's jest.fn restores a cleared mock; reinstate
    // the default RN subscription result for later tests.
    addSpy.mockImplementation(() => ({ remove: jest.fn() }));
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
    addSpy.mockImplementation(() => ({ remove: jest.fn() }));
    if (originalDescriptor !== undefined) {
      Object.defineProperty(AppState, 'currentState', originalDescriptor);
    }
  });

  it('syncs capture config and consumes service failures on startup with app_start', async () => {
    const base = createFakeRuntime();
    const order: string[] = [];
    const syncConfig = jest.fn(() => {
      order.push('sync');
      return Promise.resolve(ok({ sourcePackages: [] }));
    });
    const consumeServiceFailures = jest.fn(() => {
      order.push('consume');
      return Promise.resolve(ok({ failures: 0 }));
    });
    const harness = withCapture(base, { syncConfig, consumeServiceFailures });
    await renderLifecycle(harness, () => undefined);

    await waitFor(() => {
      expect(consumeServiceFailures).toHaveBeenCalledTimes(1);
    });
    expect(syncConfig).toHaveBeenCalledTimes(1);
    expect(syncConfig).toHaveBeenCalledWith({ source: 'capture', trigger: 'app_start' });
    expect(consumeServiceFailures).toHaveBeenCalledWith({
      source: 'capture',
      trigger: 'app_start',
    });
    expect(order).toEqual(['sync', 'consume']);
    expect((await base.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('logs and surfaces capture sync failures as a throttled global notice', async () => {
    const base = createFakeRuntime();
    const context: SafeContext = {
      phase: 'capture',
      step: 'config_sync',
      reason: 'unavailable',
    };
    const syncConfig = jest.fn(() =>
      captureFailure<CaptureConfig>(
        base,
        IncidentCode.CAPTURE_SYNC_FAILED,
        'capture.syncConfig',
        context,
      ),
    );
    const consumeServiceFailures = jest.fn(() => Promise.resolve(ok({ failures: 0 })));
    const harness = withCapture(base, { syncConfig, consumeServiceFailures });
    await renderLifecycle(harness, () => undefined);

    await waitFor(() => {
      expect(screen.getByTestId('global-error-notice')).toBeTruthy();
    });
    const presenter = getIncidentPresenter(IncidentCode.CAPTURE_SYNC_FAILED);
    expect(screen.getByText(presenter.title)).toBeTruthy();
    expect(screen.getByText(/Code CAPTURE_SYNC_FAILED/)).toBeTruthy();
    await waitFor(() => {
      expect(consumeServiceFailures).toHaveBeenCalledTimes(1);
    });
    const logs = await base.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.CAPTURE_SYNC_FAILED,
      operation: 'capture.syncConfig',
    });
  });

  it('logs and surfaces startup capture service health failures as a global notice', async () => {
    const base = createFakeRuntime();
    const syncConfig = jest.fn(() => Promise.resolve(ok({ sourcePackages: [] })));
    const consumeServiceFailures = jest.fn(() =>
      captureFailure<{ readonly failures: number }>(
        base,
        IncidentCode.CAPTURE_SERVICE_FAILED,
        'capture.consumeServiceFailures',
        { phase: 'capture', step: 'store_pending', reason: 'constraint' },
      ),
    );
    const harness = withCapture(base, { syncConfig, consumeServiceFailures });
    await renderLifecycle(harness, () => undefined);

    await waitFor(() => {
      expect(screen.getByTestId('global-error-notice')).toBeTruthy();
    });
    const presenter = getIncidentPresenter(IncidentCode.CAPTURE_SERVICE_FAILED);
    expect(screen.getByText(presenter.title)).toBeTruthy();
    expect(screen.getByText(/Code CAPTURE_SERVICE_FAILED/)).toBeTruthy();
    expect(consumeServiceFailures).toHaveBeenCalledWith({
      source: 'capture',
      trigger: 'app_start',
    });
    const logs = await base.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.CAPTURE_SERVICE_FAILED,
      operation: 'capture.consumeServiceFailures',
    });
  });

  it('consumes capture service failures in the foreground with app_foreground and surfaces failure', async () => {
    const base = createFakeRuntime();
    const syncConfig = jest.fn(() => Promise.resolve(ok({ sourcePackages: [] })));
    let calls = 0;
    const consumeServiceFailures = jest.fn(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(ok({ failures: 0 }));
      return captureFailure<{ readonly failures: number }>(
        base,
        IncidentCode.CAPTURE_SERVICE_FAILED,
        'capture.consumeServiceFailures',
        {
          phase: 'capture',
          step: 'parse_notification',
          reason: 'os_error',
          trigger: 'app_foreground',
        },
      );
    });
    const harness = withCapture(base, { syncConfig, consumeServiceFailures });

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
    try {
      await renderLifecycle(harness, () => undefined);
      await waitFor(() => {
        expect(consumeServiceFailures).toHaveBeenCalledTimes(1);
      });
      expect(consumeServiceFailures).toHaveBeenCalledWith({
        source: 'capture',
        trigger: 'app_start',
      });

      currentState = 'background';
      await act(() => {
        for (const listener of listeners) listener('background');
      });
      currentState = 'active';
      await act(() => {
        for (const listener of listeners) listener('active');
      });
      await waitFor(() => {
        expect(consumeServiceFailures).toHaveBeenCalledTimes(2);
      });
      expect(consumeServiceFailures).toHaveBeenLastCalledWith({
        source: 'capture',
        trigger: 'app_foreground',
      });
      expect(syncConfig).toHaveBeenCalledTimes(1);
      await waitFor(() => {
        expect(screen.getByTestId('global-error-notice')).toBeTruthy();
      });
      expect(screen.getByText(/Code CAPTURE_SERVICE_FAILED/)).toBeTruthy();
      const logs = await base.logger.readLogs();
      expect(logs.incidents).toHaveLength(1);
      expect(logs.incidents[0]).toMatchObject({
        code: IncidentCode.CAPTURE_SERVICE_FAILED,
        operation: 'capture.consumeServiceFailures',
        context: { trigger: 'app_foreground' },
      });
    } finally {
      addSpy.mockRestore();
      addSpy.mockImplementation(() => ({ remove: jest.fn() }));
      if (originalDescriptor !== undefined) {
        Object.defineProperty(AppState, 'currentState', originalDescriptor);
      }
    }
  });

  it('resyncs capture config on container change with restore_complete and not on invalidation or settings changes', async () => {
    const base = createFakeRuntime();
    const syncConfig = jest.fn(() => Promise.resolve(ok({ sourcePackages: [] })));
    const consumeServiceFailures = jest.fn(() => Promise.resolve(ok({ failures: 0 })));
    const harness = withCapture(base, { syncConfig, consumeServiceFailures });
    let captured: BootstrapContextValue | null = null;
    await renderLifecycle(harness, (value) => {
      captured = value;
    });
    await waitFor(() => {
      expect(syncConfig).toHaveBeenCalledTimes(1);
    });
    expect(syncConfig).toHaveBeenLastCalledWith({ source: 'capture', trigger: 'app_start' });
    await waitFor(() => {
      expect(consumeServiceFailures).toHaveBeenCalledTimes(1);
    });
    const context = captured as unknown as BootstrapContextValue;

    const invalidateSpy = jest.spyOn(context.queryClient, 'invalidateQueries');
    await act(async () => {
      context.applySettings(createFakeSettings({ themeMode: 'dark' }));
      await context.queryClient.invalidateQueries({ queryKey: queryKeys.entries.all });
      await context.queryClient.invalidateQueries({ queryKey: queryKeys.capture.all });
      await context.queryClient.invalidateQueries({ queryKey: queryKeys.capture.settings });
    });
    invalidateSpy.mockRestore();
    expect(syncConfig).toHaveBeenCalledTimes(1);
    expect(consumeServiceFailures).toHaveBeenCalledTimes(1);

    const restoredBase = createFakeRuntime();
    const restoredSyncConfig = jest.fn(() =>
      Promise.resolve(ok({ sourcePackages: ['com.example.bank'] })),
    );
    const restoredConsume = jest.fn(() => Promise.resolve(ok({ failures: 0 })));
    const restoredHarness = withCapture(restoredBase, {
      syncConfig: restoredSyncConfig,
      consumeServiceFailures: restoredConsume,
    });
    await act(() => {
      context.resetAfterRestore({
        container: restoredHarness.runtime.container,
        settings: restoredBase.settings,
      });
    });
    await waitFor(() => {
      expect(restoredSyncConfig).toHaveBeenCalledTimes(1);
    });
    expect(restoredSyncConfig).toHaveBeenCalledWith({
      source: 'capture',
      trigger: 'restore_complete',
    });
    await waitFor(() => {
      expect(restoredConsume).toHaveBeenCalledTimes(1);
    });
    expect(restoredConsume).toHaveBeenCalledWith({ source: 'capture', trigger: 'app_start' });
    expect(syncConfig).toHaveBeenCalledTimes(1);
    expect(consumeServiceFailures).toHaveBeenCalledTimes(1);
  });
});
