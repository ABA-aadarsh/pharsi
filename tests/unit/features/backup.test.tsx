import { useEffect } from 'react';
import { Text } from 'react-native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { getIncidentPresenter, getIncidentTechnicalSummary } from '@/copy/presenters';
import { useTheme } from '@/design/theme';
import { localDateTimeLabel } from '@/domain/dates';
import { IncidentCode, cancelled } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { useBootstrap, type BootstrapContextValue } from '@/providers/bootstrap-context';
import type { BackupExportResult } from '@/services/backup-service';
import type { ServiceResult } from '@/services/results';
import type { RestoreApplyOutcome } from '@/services/restore-service';
import { BackupScreen } from '@/features/backup';
import { makePreparedRestore } from '../../helpers/restore';
import {
  createDeferred,
  createFakeRuntime,
  createFakeSettings,
  makeAppFailure,
  renderWithProviders,
} from '../../helpers/ui';

const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockPush = jest.fn();
const mockNavigate = jest.fn();

jest.mock('expo-router', () => {
  const actual = jest.requireActual<Record<string, unknown>>('expo-router');
  return {
    ...actual,
    useRouter: () => ({
      replace: mockReplace,
      back: mockBack,
      push: mockPush,
      navigate: mockNavigate,
    }),
  };
});

function makeFailure(code: IncidentCode, incidentId = '11111111-1111-4111-8111-111111111111') {
  return makeAppFailure({
    code,
    operation: 'backup.export',
    incidentId,
    summary: getIncidentTechnicalSummary(code),
  });
}

function ContextProbe({ capture }: { readonly capture: (value: BootstrapContextValue) => void }) {
  const context = useBootstrap();
  const theme = useTheme();
  useEffect(() => {
    capture(context);
  }, [capture, context]);
  return <Text testID="theme-probe">{theme.name}</Text>;
}

describe('BackupScreen', () => {
  beforeEach(() => {
    mockReplace.mockClear();
    mockBack.mockClear();
    mockPush.mockClear();
    mockNavigate.mockClear();
  });

  it('renders the Backup, Restore, and Spreadsheet export cards with never-backed-up state and back action', async () => {
    await renderWithProviders(<BackupScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('backup-last-status').props.children).toBe(en.backup.last.never);
    });
    expect(screen.getByText(en.backup.title)).toBeTruthy();
    expect(screen.getByText(en.backup.body)).toBeTruthy();
    expect(screen.getByText(en.backup.readableWarning)).toBeTruthy();
    expect(screen.getByText(en.restore.title)).toBeTruthy();
    expect(screen.getByText(en.restore.body)).toBeTruthy();
    expect(screen.getByText(en.restore.chooseFile)).toBeTruthy();
    expect(screen.getByText(en.csv.title)).toBeTruthy();
    expect(screen.getByText(en.csv.body)).toBeTruthy();
    expect(screen.getByText(en.csv.export)).toBeTruthy();
    expect(screen.getByTestId('backup-now-button')).toBeTruthy();
    expect(screen.getByTestId('restore-choose-file-button')).toBeTruthy();
    expect(screen.getByTestId('csv-export-button')).toBeTruthy();
    expect(screen.queryByTestId('backup-stale-notice')).toBeNull();
    await fireEvent.press(screen.getByTestId('backup-back-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('shows recent, stale, and never last-backup details with file name caption and stale guidance', async () => {
    const recent = await renderWithProviders(<BackupScreen />, {
      settings: createFakeSettings({
        lastBackupAt: '2026-12-17T06:00:00.000Z',
        lastBackupFileName: 'pharsi-backup-20261217-114500.json',
      }),
    });
    await waitFor(() => {
      expect(screen.getByTestId('backup-last-status').props.children).toBe('Last backup: today.');
    });
    expect(screen.getByTestId('backup-last-file').props.children).toBe(
      'File: pharsi-backup-20261217-114500.json',
    );
    expect(screen.queryByTestId('backup-stale-notice')).toBeNull();
    await recent.unmount();

    const stale = await renderWithProviders(<BackupScreen />, {
      settings: createFakeSettings({
        lastBackupAt: '2026-12-10T06:00:00.000Z',
        lastBackupFileName: 'pharsi-backup-20261210-114500.json',
      }),
    });
    await waitFor(() => {
      expect(screen.getByTestId('backup-last-status').props.children).toBe(
        'Last backup: 7 days ago.',
      );
    });
    expect(screen.getByText(en.backup.staleNotice)).toBeTruthy();
    expect(screen.getByTestId('backup-stale-notice')).toBeTruthy();
    await stale.unmount();

    const never = await renderWithProviders(<BackupScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('backup-last-status').props.children).toBe(en.backup.last.never);
    });
    expect(screen.queryByTestId('backup-stale-notice')).toBeNull();
    expect(screen.queryByTestId('backup-last-file')).toBeNull();
    await never.unmount();
  });

  it('backs up now, shows the saved toast with mascot, and refreshes last-backup info', async () => {
    await renderWithProviders(<BackupScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('backup-last-status')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('backup-now-button'));
    await waitFor(() => {
      expect(screen.getByText(en.backup.savedToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByTestId('backup-last-status').props.children).toBe('Last backup: today.');
    });
    expect(screen.getByTestId('backup-last-file').props.children).toMatch(/^File: pharsi-backup-/);
    expect(screen.queryByTestId('error-notice')).toBeNull();
  });

  it('disables the backup button with Saving backup… while in flight', async () => {
    const deferred = createDeferred<ServiceResult<BackupExportResult>>();
    const exportBackup = jest.fn(() => deferred.promise);
    const harness = createFakeRuntime({ overrides: { backup: { exportBackup } } });
    await renderWithProviders(<BackupScreen />, { harness });
    await fireEvent.press(screen.getByTestId('backup-now-button'));
    expect(exportBackup).toHaveBeenCalledTimes(1);
    expect(screen.getByText(en.backup.saving)).toBeTruthy();
    expect(screen.getByTestId('backup-now-button').props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    await fireEvent.press(screen.getByTestId('backup-now-button'));
    expect(exportBackup).toHaveBeenCalledTimes(1);
    await act(() => {
      deferred.resolve(
        ok({
          outcome: 'saved',
          fileName: 'pharsi-backup-x.json',
          savedAt: '2030-01-01T10:00:00.000Z',
        }),
      );
    });
    await waitFor(() => {
      expect(screen.getByText(en.backup.savedToast)).toBeTruthy();
    });
    expect(screen.getByTestId('backup-now-button').props.accessibilityState).toMatchObject({
      busy: false,
      disabled: false,
    });
  });

  it('treats picker cancellation as silent with no toast, error, or status change', async () => {
    const exportBackup = jest.fn(() =>
      Promise.resolve(ok<BackupExportResult>({ outcome: 'cancelled' })),
    );
    const harness = createFakeRuntime({ overrides: { backup: { exportBackup } } });
    await renderWithProviders(<BackupScreen />, { harness });
    await waitFor(() => {
      expect(screen.getByTestId('backup-last-status')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('backup-now-button'));
    await waitFor(() => {
      expect(exportBackup).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('backup-now-button').props.accessibilityState).toMatchObject({
        busy: false,
      });
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(screen.queryByText(en.backup.savedToast)).toBeNull();
    expect(screen.getByTestId('backup-last-status').props.children).toBe(en.backup.last.never);
  });

  it('shows a backup failure ErrorNotice with incident Details, then clears it on the next success', async () => {
    const failure = makeFailure(IncidentCode.BACKUP_WRITE_FAILED);
    const exportBackup = jest
      .fn()
      .mockResolvedValueOnce(err(failure))
      .mockResolvedValueOnce(
        ok<BackupExportResult>({
          outcome: 'saved',
          fileName: 'pharsi-backup-x.json',
          savedAt: '2030-01-01T10:00:00.000Z',
        }),
      );
    const harness = createFakeRuntime({ overrides: { backup: { exportBackup } } });
    await renderWithProviders(<BackupScreen />, { harness });
    await fireEvent.press(screen.getByTestId('backup-now-button'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(getIncidentPresenter(failure.code).title)).toBeTruthy();
    expect(screen.getByText(/Code BACKUP_WRITE_FAILED/)).toBeTruthy();
    expect(screen.queryByText(en.backup.savedToast)).toBeNull();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await fireEvent.press(screen.getByTestId('backup-now-button'));
    await waitFor(() => {
      expect(screen.getByText(en.backup.savedToast)).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('error-notice')).toBeNull();
    });
  });

  it('shows partial timestamp-update copy without claiming the backup failed', async () => {
    const failure = makeFailure(IncidentCode.BACKUP_TIMESTAMP_UPDATE_FAILED);
    const exportBackup = jest.fn(() =>
      Promise.resolve(
        ok<BackupExportResult>({
          outcome: 'partial',
          fileName: 'pharsi-backup-x.json',
          savedAt: '2030-01-01T10:00:00.000Z',
          failure,
        }),
      ),
    );
    const harness = createFakeRuntime({ overrides: { backup: { exportBackup } } });
    await renderWithProviders(<BackupScreen />, { harness });
    await fireEvent.press(screen.getByTestId('backup-now-button'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    const presenter = getIncidentPresenter(IncidentCode.BACKUP_TIMESTAMP_UPDATE_FAILED);
    expect(screen.getByText(presenter.title)).toBeTruthy();
    expect(screen.getAllByText(presenter.body).length).toBeGreaterThan(0);
    expect(screen.getByText(/Code BACKUP_TIMESTAMP_UPDATE_FAILED/)).toBeTruthy();
    expect(
      screen.queryByText(getIncidentPresenter(IncidentCode.BACKUP_WRITE_FAILED).title),
    ).toBeNull();
    expect(screen.queryByText(en.backup.savedToast)).toBeNull();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
  });

  it('exports CSV with loading state and a no-mascot toast without touching backup status', async () => {
    const deferred = createDeferred<ServiceResult<{ fileName: string }>>();
    const exportCsv = jest.fn(() => deferred.promise);
    const harness = createFakeRuntime({ overrides: { csv: { exportCsv } } });
    await renderWithProviders(<BackupScreen />, { harness });
    await waitFor(() => {
      expect(screen.getByTestId('backup-last-status')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('csv-export-button'));
    expect(exportCsv).toHaveBeenCalledTimes(1);
    expect(screen.getByText(en.csv.exporting)).toBeTruthy();
    expect(screen.getByTestId('csv-export-button').props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    await act(() => {
      deferred.resolve(ok({ fileName: 'pharsi-entries-x.csv' }));
    });
    await waitFor(() => {
      expect(screen.getByText(en.csv.exportedToast)).toBeTruthy();
    });
    expect(screen.queryByTestId('toast-mascot', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('backup-last-status').props.children).toBe(en.backup.last.never);
    expect(screen.queryByText(en.backup.savedToast)).toBeNull();
  });

  it('shows CSV failures in the CSV card and keeps cancellation silent', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.CSV_EXPORT_FAILED,
      operation: 'csv.export',
      incidentId: '22222222-2222-4222-8222-222222222222',
      summary: getIncidentTechnicalSummary(IncidentCode.CSV_EXPORT_FAILED),
    });
    const exportCsv = jest
      .fn()
      .mockResolvedValueOnce(err(failure))
      .mockResolvedValueOnce(err(cancelled()));
    const harness = createFakeRuntime({ overrides: { csv: { exportCsv } } });
    await renderWithProviders(<BackupScreen />, { harness });
    await fireEvent.press(screen.getByTestId('csv-export-button'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code CSV_EXPORT_FAILED/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('csv-export-button'));
    await waitFor(() => {
      expect(exportCsv).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('csv-export-button').props.accessibilityState).toMatchObject({
        busy: false,
      });
    });
    // Error persists until a successful action or leaving the screen.
    expect(screen.getByTestId('error-notice')).toBeTruthy();
    expect(screen.queryByText(en.csv.exportedToast)).toBeNull();
  });

  it('shows the validation loading overlay, then an ErrorNotice for invalid restore files without opening preview', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.RESTORE_VALIDATION_FAILED,
      operation: 'backup.restore.preview',
      incidentId: '33333333-3333-4333-8333-333333333333',
      summary: getIncidentTechnicalSummary(IncidentCode.RESTORE_VALIDATION_FAILED),
    });
    const deferred = createDeferred<ServiceResult<ReturnType<typeof makePreparedRestore>>>();
    const pickAndValidateBackup = jest.fn(() => deferred.promise);
    const harness = createFakeRuntime({
      overrides: { restore: { pickAndValidateBackup } },
    });
    await renderWithProviders(<BackupScreen />, { harness });
    await fireEvent.press(screen.getByTestId('restore-choose-file-button'));
    expect(screen.getByTestId('restore-loading-overlay')).toBeTruthy();
    expect(screen.getByTestId('restore-choose-file-button').props.accessibilityState).toMatchObject(
      {
        disabled: true,
      },
    );
    await act(() => {
      deferred.resolve(err(failure));
    });
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.queryByTestId('restore-loading-overlay')).toBeNull();
    expect(screen.getByText(getIncidentPresenter(failure.code).title)).toBeTruthy();
    expect(screen.getByText(/Code RESTORE_VALIDATION_FAILED/)).toBeTruthy();
    expect(screen.queryByTestId('restore-preview-screen')).toBeNull();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
  });

  it('keeps restore picker cancellation silent', async () => {
    const pickAndValidateBackup = jest.fn(() => Promise.resolve(err(cancelled())));
    const harness = createFakeRuntime({
      overrides: { restore: { pickAndValidateBackup } },
    });
    await renderWithProviders(<BackupScreen />, { harness });
    await fireEvent.press(screen.getByTestId('restore-choose-file-button'));
    await waitFor(() => {
      expect(pickAndValidateBackup).toHaveBeenCalledTimes(1);
      expect(
        screen.getByTestId('restore-choose-file-button').props.accessibilityState,
      ).toMatchObject({
        disabled: false,
      });
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(screen.queryByTestId('restore-preview-screen')).toBeNull();
    expect(screen.queryByTestId('restore-loading-overlay')).toBeNull();
  });

  it('shows the restore preview summary, keeps backup-first hidden without live data, and closes without changes', async () => {
    const prepared = makePreparedRestore({ hasCurrentDataToBackUp: false });
    const pickAndValidateBackup = jest.fn(() => Promise.resolve(ok(prepared)));
    const applyRestore = jest.fn();
    const harness = createFakeRuntime({
      overrides: { restore: { pickAndValidateBackup, applyRestore } },
    });
    await renderWithProviders(<BackupScreen />, { harness });
    await fireEvent.press(screen.getByTestId('restore-choose-file-button'));
    await waitFor(() => {
      expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();
    });
    expect(screen.getByText(en.restore.preview.title)).toBeTruthy();
    expect(screen.getByText(en.restore.preview.warning)).toBeTruthy();
    expect(
      screen.getByText(localDateTimeLabel(new Date(prepared.preview.exportedAt), 'Asia/Kathmandu')),
    ).toBeTruthy();
    expect(screen.getByText('Version 1.0.0 (1)')).toBeTruthy();
    expect(screen.getByText('2 records')).toBeTruthy();
    expect(screen.getByText('30 Dec 2029 – 31 Dec 2029')).toBeTruthy();
    expect(screen.getByText('20 Dec 2029')).toBeTruthy();
    expect(screen.queryByTestId('restore-preview-backup-first')).toBeNull();
    await fireEvent.press(screen.getByTestId('restore-preview-close'));
    expect(screen.queryByTestId('restore-preview-screen')).toBeNull();
    expect(applyRestore).not.toHaveBeenCalled();
  });

  it('shows the preview backup-first action only with live data, handles cancel/failure/success without blocking Replace', async () => {
    const prepared = makePreparedRestore({ hasCurrentDataToBackUp: true });
    const exportBackup = jest
      .fn()
      .mockResolvedValueOnce(ok<BackupExportResult>({ outcome: 'cancelled' }))
      .mockResolvedValueOnce(
        err(
          makeAppFailure({
            code: IncidentCode.BACKUP_WRITE_FAILED,
            operation: 'backup.export',
            incidentId: '44444444-4444-4444-8444-444444444444',
            summary: getIncidentTechnicalSummary(IncidentCode.BACKUP_WRITE_FAILED),
          }),
        ),
      )
      .mockResolvedValueOnce(
        ok<BackupExportResult>({
          outcome: 'saved',
          fileName: 'pharsi-backup-now.json',
          savedAt: '2030-01-01T10:00:00.000Z',
        }),
      );
    const harness = createFakeRuntime({
      overrides: {
        backup: { exportBackup },
        restore: { pickAndValidateBackup: () => Promise.resolve(ok(prepared)) },
      },
    });
    await renderWithProviders(<BackupScreen />, { harness });
    await fireEvent.press(screen.getByTestId('restore-choose-file-button'));
    await waitFor(() => {
      expect(screen.getByTestId('restore-preview-backup-first')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('restore-preview-backup-first'));
    await waitFor(() => {
      expect(exportBackup).toHaveBeenCalledTimes(1);
      expect(
        screen.getByTestId('restore-preview-backup-first').props.accessibilityState,
      ).toMatchObject({
        busy: false,
      });
    });
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(screen.queryByText(en.backup.savedToast)).toBeNull();
    expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('restore-preview-backup-first'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByTestId('restore-preview-confirm').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('restore-preview-backup-first'));
    await waitFor(() => {
      expect(screen.getByText(en.backup.savedToast)).toBeTruthy();
    });
    expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();
    expect(screen.getByTestId('restore-preview-confirm').props.accessibilityState).toMatchObject({
      disabled: false,
    });
  });

  it('shows empty-records preview copy as 0 records and No records', async () => {
    const prepared = makePreparedRestore({ empty: true });
    const harness = createFakeRuntime({
      overrides: {
        restore: { pickAndValidateBackup: () => Promise.resolve(ok(prepared)) },
      },
    });
    await renderWithProviders(<BackupScreen />, { harness });
    await fireEvent.press(screen.getByTestId('restore-choose-file-button'));
    await waitFor(() => {
      expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();
    });
    expect(screen.getByText('0 records')).toBeTruthy();
    expect(screen.getByText('No records')).toBeTruthy();
    expect(screen.queryByTestId('restore-preview-backup-first')).toBeNull();
  });

  it('confirms restore, disables controls while applying, resets state/theme, toasts, and navigates Today', async () => {
    const prepared = makePreparedRestore({ hasCurrentDataToBackUp: true });
    const restored = createFakeRuntime({
      settings: {
        themeMode: 'dark',
        reminderEnabled: false,
        onboardingCompletedAt: '2029-12-31T10:00:00.000Z',
      },
    });
    const deferred = createDeferred<RestoreApplyOutcome>();
    const applyRestore = jest.fn(() => deferred.promise);
    const harness = createFakeRuntime({
      overrides: {
        restore: {
          pickAndValidateBackup: () => Promise.resolve(ok(prepared)),
          applyRestore,
        },
      },
    });
    let captured: BootstrapContextValue | null = null;
    await renderWithProviders(
      <>
        <BackupScreen />
        <ContextProbe
          capture={(value) => {
            captured = value;
          }}
        />
      </>,
      { harness },
    );
    await waitFor(() => {
      expect(captured).not.toBeNull();
    });
    const oldQueryClient = (captured as unknown as BootstrapContextValue).queryClient;
    await fireEvent.press(screen.getByTestId('restore-choose-file-button'));
    await waitFor(() => {
      expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('restore-preview-confirm'));
    expect(applyRestore).toHaveBeenCalledWith(prepared.backup, prepared.pickedDisplayName);
    expect(screen.getByText(en.restore.applying)).toBeTruthy();
    for (const testID of [
      'restore-preview-close',
      'restore-preview-cancel',
      'restore-preview-backup-first',
    ]) {
      expect(screen.getByTestId(testID).props.accessibilityState).toMatchObject({
        disabled: true,
      });
    }
    expect(screen.getByTestId('restore-preview-confirm').props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    await fireEvent.press(screen.getByTestId('restore-preview-close'));
    expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();

    await act(() => {
      deferred.resolve({
        outcome: 'restored',
        container: restored.services,
        settings: restored.settings,
        reminder: ok({ kind: 'off' }),
      });
    });
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/today');
    });
    await waitFor(() => {
      expect(screen.getByText(en.restore.restoredToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('restore-preview-screen')).toBeNull();
    await waitFor(() => {
      expect(screen.getByTestId('theme-probe').props.children).toBe('dark');
    });
    const context = captured as unknown as BootstrapContextValue;
    expect(context.settings.themeMode).toBe('dark');
    expect(context.services).toBe(restored.services);
    expect(context.queryClient).not.toBe(oldQueryClient);
    oldQueryClient.clear();
  });

  it('keeps the preview open with an ErrorNotice when apply fails and does not navigate', async () => {
    const prepared = makePreparedRestore();
    const failure = makeAppFailure({
      code: IncidentCode.RESTORE_SWAP_FAILED,
      operation: 'backup.restore',
      incidentId: '55555555-5555-4555-8555-555555555555',
      summary: getIncidentTechnicalSummary(IncidentCode.RESTORE_SWAP_FAILED),
    });
    const applyRestore = jest.fn(() =>
      Promise.resolve<RestoreApplyOutcome>({
        outcome: 'failed',
        failure,
        recovery: { kind: 'unchanged' },
      }),
    );
    const harness = createFakeRuntime({
      overrides: {
        restore: {
          pickAndValidateBackup: () => Promise.resolve(ok(prepared)),
          applyRestore,
        },
      },
    });
    await renderWithProviders(<BackupScreen />, { harness });
    await fireEvent.press(screen.getByTestId('restore-choose-file-button'));
    await waitFor(() => {
      expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('restore-preview-confirm'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(getIncidentPresenter(failure.code).title)).toBeTruthy();
    expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(screen.getByTestId('restore-preview-confirm').props.accessibilityState).toMatchObject({
      busy: false,
      disabled: false,
    });
  });

  it('silently adopts a reopened container after a rolled-back verify failure and keeps the preview open', async () => {
    const prepared = makePreparedRestore();
    const oldEntry = createFakeRuntime({ settings: { themeMode: 'system' } });
    const failure = makeAppFailure({
      code: IncidentCode.RESTORE_VERIFY_FAILED,
      operation: 'backup.restore',
      incidentId: '66666666-6666-4666-8666-666666666666',
      summary: getIncidentTechnicalSummary(IncidentCode.RESTORE_VERIFY_FAILED),
    });
    const applyRestore = jest.fn(() =>
      Promise.resolve<RestoreApplyOutcome>({
        outcome: 'failed',
        failure,
        recovery: {
          kind: 'reopened',
          container: oldEntry.services,
          settings: oldEntry.settings,
        },
      }),
    );
    const harness = createFakeRuntime({
      overrides: {
        restore: {
          pickAndValidateBackup: () => Promise.resolve(ok(prepared)),
          applyRestore,
        },
      },
    });
    let captured: BootstrapContextValue | null = null;
    await renderWithProviders(
      <>
        <BackupScreen />
        <ContextProbe
          capture={(value) => {
            captured = value;
          }}
        />
      </>,
      { harness },
    );
    await waitFor(() => {
      expect(captured).not.toBeNull();
    });
    const oldQueryClient = (captured as unknown as BootstrapContextValue).queryClient;
    await fireEvent.press(screen.getByTestId('restore-choose-file-button'));
    await waitFor(() => {
      expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('restore-preview-confirm'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();
    expect(screen.queryByText(en.restore.restoredToast)).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();
    const context = captured as unknown as BootstrapContextValue;
    expect(context.services).toBe(oldEntry.services);
    expect(context.settings.themeMode).toBe('system');
    expect(context.queryClient).not.toBe(oldQueryClient);
    oldQueryClient.clear();
  });

  it('surfaces a reminder reconcile failure non-blockingly after a successful restore', async () => {
    const prepared = makePreparedRestore();
    const restored = createFakeRuntime({
      settings: {
        themeMode: 'dark',
        onboardingCompletedAt: '2029-12-31T10:00:00.000Z',
      },
    });
    const reminderFailure = makeAppFailure({
      code: IncidentCode.REMINDER_SCHEDULE_FAILED,
      operation: 'reminder.reconcile',
      incidentId: '77777777-7777-4777-8777-777777777777',
      summary: getIncidentTechnicalSummary(IncidentCode.REMINDER_SCHEDULE_FAILED),
    });
    const harness = createFakeRuntime({
      overrides: {
        restore: {
          pickAndValidateBackup: () => Promise.resolve(ok(prepared)),
          applyRestore: () =>
            Promise.resolve<RestoreApplyOutcome>({
              outcome: 'restored',
              container: restored.services,
              settings: restored.settings,
              reminder: err(reminderFailure),
            }),
        },
      },
    });
    let captured: BootstrapContextValue | null = null;
    await renderWithProviders(
      <>
        <BackupScreen />
        <ContextProbe
          capture={(value) => {
            captured = value;
          }}
        />
      </>,
      { harness },
    );
    await waitFor(() => {
      expect(captured).not.toBeNull();
    });
    const oldQueryClient = (captured as unknown as BootstrapContextValue).queryClient;
    await fireEvent.press(screen.getByTestId('restore-choose-file-button'));
    await waitFor(() => {
      expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('restore-preview-confirm'));
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/today');
    });
    await waitFor(() => {
      expect(screen.getByTestId('global-error-notice')).toBeTruthy();
    });
    expect(screen.getByText(en.restore.restoredToast)).toBeTruthy();
    expect(screen.getByText(/Code REMINDER_SCHEDULE_FAILED/)).toBeTruthy();
    oldQueryClient.clear();
  });

  it('surfaces an unexpected backup status refresh rejection through the global notice', async () => {
    const failure = makeFailure(IncidentCode.DB_QUERY_FAILED);
    const getSettings = jest.fn().mockResolvedValue(err(failure));
    const harness = createFakeRuntime({
      overrides: { settings: { getSettings } },
    });
    let captured: BootstrapContextValue | null = null;
    await renderWithProviders(
      <>
        <BackupScreen />
        <ContextProbe
          capture={(value) => {
            captured = value;
          }}
        />
      </>,
      { harness },
    );
    await waitFor(() => {
      expect(screen.getByTestId('error-state')).toBeTruthy();
    });
    await waitFor(() => {
      expect(captured).not.toBeNull();
    });
    const context = captured as unknown as BootstrapContextValue;
    const invalidateSpy = jest
      .spyOn(context.queryClient, 'invalidateQueries')
      .mockRejectedValueOnce(new Error('refresh failed'));
    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(screen.getByTestId('global-error-notice')).toBeTruthy();
    });
    expect(invalidateSpy).toHaveBeenCalled();
    expect(screen.getByText(en.incident.unknownTitle)).toBeTruthy();
    expect(screen.getByText(en.incident.unknownBody)).toBeTruthy();
    invalidateSpy.mockRestore();
  });
});
