import { IncidentCode } from '@/domain/errors';
import { useEffect } from 'react';
import { Text } from 'react-native';
import { act, screen, waitFor } from '@testing-library/react-native';
import { err, ok } from '@/domain/result';
import { en } from '@/copy/en';
import { buildIncidentNoticeView } from '@/copy/presenters';
import { queryKeys } from '@/providers/query';
import { useBootstrap, type BootstrapContextValue } from '@/providers/bootstrap-context';
import { useTheme } from '@/design/theme';
import type { ReminderReconcileInput, ReminderReconcileOutcome } from '@/services/reminder-service';
import type { ServiceResult } from '@/services/results';
import {
  createFakeRuntime,
  createFakeSettings,
  makeAppFailure,
  renderWithProviders,
} from '../../helpers/ui';

function Probe({ capture }: { readonly capture: (value: BootstrapContextValue) => void }) {
  const context = useBootstrap();
  const theme = useTheme();
  useEffect(() => {
    capture(context);
  }, [capture, context]);
  return (
    <Text testID="probe">
      {`${context.settings.themeMode}|${theme.name}|${context.localDate}|${context.appInfo.appVersion}`}
    </Text>
  );
}

describe('Bootstrap context / AppRuntimeProvider', () => {
  it('exposes runtime services, settings, theme preference, local date, and query cache updates', async () => {
    let captured: BootstrapContextValue | null = null;
    const harness = createFakeRuntime({ settings: { themeMode: 'dark' } });
    await renderWithProviders(
      <Probe
        capture={(value) => {
          captured = value;
        }}
      />,
      { harness },
    );
    expect(screen.getByTestId('probe').props.children).toBe('dark|dark|2026-12-17|1.0.0');
    expect(captured).not.toBeNull();
    const context = captured as unknown as BootstrapContextValue;
    expect(context.services).toBe(harness.services);
    expect(context.runtime.container).toBe(harness.services);
    expect(typeof context.services.capture.getSettingsView).toBe('function');
    expect(context.themePreference).toBe('dark');

    await act(async () => {
      const result = await context.setThemePreference('light');
      expect(result.ok).toBe(true);
    });
    await waitFor(() => {
      expect(screen.getByTestId('probe').props.children).toBe('light|light|2026-12-17|1.0.0');
    });
    expect(context.queryClient.getQueryData(queryKeys.settings)).toMatchObject({
      themeMode: 'light',
    });

    await act(() => {
      context.applySettings(createFakeSettings({ themeMode: 'system' }));
    });
    await waitFor(() => {
      expect(screen.getByTestId('probe').props.children).toBe('system|light|2026-12-17|1.0.0');
    });
    // Assert applySettings updated the cache without throwing.
    expect(context.queryClient.getQueryData(queryKeys.settings)).toMatchObject({
      themeMode: 'system',
    });
  });

  it('returns the service failure when saving the theme fails and keeps the preference', async () => {
    let captured: BootstrapContextValue | null = null;
    const failure = makeAppFailure({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'settings.update',
    });
    const harness = createFakeRuntime({
      overrides: {
        settings: {
          updateTheme: () => Promise.resolve(err(failure)),
        },
      },
    });
    await renderWithProviders(
      <Probe
        capture={(value) => {
          captured = value;
        }}
      />,
      { harness },
    );
    const context = captured as unknown as BootstrapContextValue;
    let resultOk = true;
    await act(async () => {
      const result = await context.setThemePreference('dark');
      resultOk = result.ok;
    });
    expect(resultOk).toBe(false);
    expect(screen.getByTestId('probe').props.children).toBe('system|light|2026-12-17|1.0.0');
  });

  it('reconcileReminder forwards options, invalidates reminder state, and returns failures', async () => {
    let captured: BootstrapContextValue | null = null;
    const current = createFakeRuntime();
    const failure = makeAppFailure({ code: IncidentCode.REMINDER_STATE_CHECK_FAILED });
    const reconcileReminder = jest.fn<
      Promise<ServiceResult<ReminderReconcileOutcome>>,
      [ReminderReconcileInput]
    >(() => Promise.resolve(ok({ kind: 'off' })));

    const harness = {
      ...current,
      runtime: {
        ...current.runtime,
        container: {
          ...current.services,
          reminders: { ...current.services.reminders, reconcileReminder },
        },
      },
    };
    await renderWithProviders(
      <Probe
        capture={(value) => {
          captured = value;
        }}
      />,
      { harness },
    );
    const context = captured as unknown as BootstrapContextValue;
    const spy = jest.spyOn(context.queryClient, 'invalidateQueries');
    await act(async () => {
      const result = await context.reconcileReminder({
        allowPermissionPrompt: true,
        source: 'onboarding',
        trigger: 'onboarding_start',
      });
      expect(result.ok).toBe(true);
    });
    expect(reconcileReminder).toHaveBeenCalledWith({
      allowPermissionPrompt: true,
      source: 'onboarding',
      trigger: 'onboarding_start',
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: queryKeys.reminderState });
    spy.mockRestore();

    reconcileReminder.mockResolvedValueOnce(err(failure));
    await act(async () => {
      const result = await context.reconcileReminder({ allowPermissionPrompt: false });
      expect(result.ok).toBe(false);
    });
    expect(reconcileReminder).toHaveBeenLastCalledWith({ allowPermissionPrompt: false });
  });

  it('refreshes time zone/date, reloads settings, and resets runtime after restore', async () => {
    let captured: BootstrapContextValue | null = null;
    const clock = createFakeRuntime().clock;
    const newSettings = createFakeSettings({
      themeMode: 'dark',
      onboardingCompletedAt: '2026-12-18T00:00:00.000Z',
    });
    const getSettings = jest.fn(() =>
      Promise.resolve(
        ok({
          settings: newSettings,
          backup: {
            lastBackupAt: null,
            lastBackupFileName: null,
            ageDays: null,
            ageLabel: null,
            stale: true,
          },
        }),
      ),
    );
    const harness = createFakeRuntime({
      clock,
      overrides: { settings: { getSettings } },
    });
    await renderWithProviders(
      <Probe
        capture={(value) => {
          captured = value;
        }}
      />,
      { harness },
    );
    const context = captured as unknown as BootstrapContextValue;
    const oldQueryClient = context.queryClient;

    harness.clock.setNow('2026-12-18T15:30:00.000Z');
    await act(() => {
      context.refreshTimeZone();
    });
    await waitFor(() => {
      expect(screen.getByTestId('probe').props.children).toContain('2026-12-18');
    });
    expect(harness.clock.refreshCount()).toBeGreaterThan(0);

    await act(async () => {
      const result = await context.refreshSettings();
      expect(result.ok).toBe(true);
    });
    await waitFor(() => {
      expect(screen.getByTestId('probe').props.children).toBe('dark|dark|2026-12-18|1.0.0');
    });

    const restored = createFakeRuntime({ settings: { themeMode: 'light' } });
    await act(() => {
      context.resetAfterRestore({ container: restored.services, settings: restored.settings });
    });
    await waitFor(() => {
      expect(screen.getByTestId('probe').props.children).toBe('light|light|2026-12-18|1.0.0');
    });
    const nextContext = captured as unknown as BootstrapContextValue;
    expect(nextContext.services).toBe(restored.services);
    expect(nextContext.queryClient).not.toBe(oldQueryClient);
  });

  it('shows a pending toast and non-blocking global notice supplied by the runtime after recovery restore', async () => {
    const harness = createFakeRuntime();
    const notice = buildIncidentNoticeView({
      code: IncidentCode.REMINDER_SCHEDULE_FAILED,
      incidentId: '44444444-4444-4444-8444-444444444444',
    });
    await renderWithProviders(<Text testID="child">ready</Text>, {
      runtime: {
        ...harness.runtime,
        pendingToast: { message: en.restore.restoredToast, mascot: true },
        pendingGlobalNotice: notice,
      },
    });
    await waitFor(() => {
      expect(screen.getByText(en.restore.restoredToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByTestId('global-error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED/)).toBeTruthy();
  });
});
