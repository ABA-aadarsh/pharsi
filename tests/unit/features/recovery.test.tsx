import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { getIncidentPresenter, getIncidentTechnicalSummary } from '@/copy/presenters';
import { IncidentCode, cancelled } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import type { RestoreApplyOutcome, RestoreService } from '@/services/restore-service';
import type { ServiceResult } from '@/services/results';
import { RecoveryScreen } from '@/features/recovery';
import { makePreparedRestore } from '../../helpers/restore';
import {
  createDeferred,
  createFakeRuntime,
  makeAppFailure,
  renderWithProviders,
} from '../../helpers/ui';

function makeFailure() {
  return makeAppFailure({
    code: IncidentCode.DB_OPEN_FAILED,
    operation: 'app.startup',
    incidentId: '11111111-1111-4111-8111-111111111111',
    summary: getIncidentTechnicalSummary(IncidentCode.DB_OPEN_FAILED),
  });
}

function makeRestore(overrides: Partial<RestoreService> = {}): RestoreService {
  return {
    pickAndValidateBackup: jest.fn(() => Promise.resolve(err(cancelled()))),
    prepareRestoreFromPickedFile: jest.fn(() => Promise.resolve(err(cancelled()))),
    applyRestore: jest.fn(() =>
      Promise.resolve<RestoreApplyOutcome>({
        outcome: 'failed',
        failure: makeAppFailure({ code: IncidentCode.UNEXPECTED_ERROR }),
        recovery: { kind: 'unchanged' },
      }),
    ),
    ...overrides,
  };
}

describe('RecoveryScreen', () => {
  it('shows title, body, incident card with Details, Restore and Try again, and no diagnostics/reset actions', async () => {
    const failure = makeFailure();
    const onTryAgain = jest.fn();
    const restore = makeRestore();
    await renderWithProviders(
      <RecoveryScreen
        failure={failure}
        onTryAgain={onTryAgain}
        restoreService={restore}
        timeZone="Asia/Kathmandu"
      />,
    );
    expect(screen.getByTestId('recovery-screen')).toBeTruthy();
    expect(screen.getByText(en.recovery.title)).toBeTruthy();
    expect(screen.getByText(en.recovery.body)).toBeTruthy();
    expect(screen.getByText(/Code DB_OPEN_FAILED/)).toBeTruthy();
    expect(screen.getByTestId('recovery-restore-button')).toBeTruthy();
    expect(screen.getByTestId('recovery-try-again-button')).toBeTruthy();
    expect(screen.queryByTestId('recovery-export-diagnostics-button')).toBeNull();
    expect(screen.queryByText(en.recovery.exportDiagnostics)).toBeNull();
    expect(screen.getByLabelText(en.a11y.mascot.oops)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('recovery-try-again-button'));
    expect(onTryAgain).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
  });

  it('shows a loading overlay and ErrorNotice for an invalid restore file and stays on Recovery', async () => {
    const failure = makeFailure();
    const restoreFailure = makeAppFailure({
      code: IncidentCode.RESTORE_VALIDATION_FAILED,
      operation: 'backup.restore.preview',
      incidentId: '22222222-2222-4222-8222-222222222222',
      summary: getIncidentTechnicalSummary(IncidentCode.RESTORE_VALIDATION_FAILED),
    });
    const deferred = createDeferred<ServiceResult<ReturnType<typeof makePreparedRestore>>>();
    const pickAndValidateBackup = jest.fn(() => deferred.promise);
    const restore = makeRestore({ pickAndValidateBackup });
    await renderWithProviders(
      <RecoveryScreen failure={failure} onTryAgain={jest.fn()} restoreService={restore} />,
    );
    await fireEvent.press(screen.getByTestId('recovery-restore-button'));
    expect(screen.getByTestId('restore-loading-overlay')).toBeTruthy();
    await act(() => {
      deferred.resolve(err(restoreFailure));
    });
    await waitFor(() => {
      expect(screen.getByText(/Code RESTORE_VALIDATION_FAILED/)).toBeTruthy();
    });
    expect(screen.queryByTestId('restore-loading-overlay')).toBeNull();
    expect(screen.getByTestId('recovery-screen')).toBeTruthy();
    expect(screen.queryByTestId('restore-preview-screen')).toBeNull();
    expect(screen.getAllByTestId('error-notice').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(getIncidentPresenter(restoreFailure.code).title)).toBeTruthy();
  });

  it('ignores picker cancellation silently', async () => {
    const pickAndValidateBackup = jest.fn(() => Promise.resolve(err(cancelled())));
    const restore = makeRestore({ pickAndValidateBackup });
    await renderWithProviders(
      <RecoveryScreen failure={makeFailure()} onTryAgain={jest.fn()} restoreService={restore} />,
    );
    await fireEvent.press(screen.getByTestId('recovery-restore-button'));
    await waitFor(() => {
      expect(pickAndValidateBackup).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('recovery-restore-button').props.accessibilityState).toMatchObject({
        disabled: false,
      });
    });
    expect(screen.queryByTestId('restore-loading-overlay')).toBeNull();
    expect(screen.queryByTestId('restore-preview-screen')).toBeNull();
    expect(screen.getAllByTestId('error-notice')).toHaveLength(1);
  });

  it('opens the preview, disables controls while applying, and passes a successful restore upward', async () => {
    const prepared = makePreparedRestore();
    const restored = createFakeRuntime({
      settings: {
        themeMode: 'dark',
        onboardingCompletedAt: '2029-12-31T10:00:00.000Z',
      },
    });
    const deferred = createDeferred<RestoreApplyOutcome>();
    const applyRestore = jest.fn(() => deferred.promise);
    const pickAndValidateBackup = jest.fn(() => Promise.resolve(ok(prepared)));
    const restore = makeRestore({ pickAndValidateBackup, applyRestore });
    const onRestored = jest.fn();
    await renderWithProviders(
      <RecoveryScreen
        failure={makeFailure()}
        onTryAgain={jest.fn()}
        restoreService={restore}
        onRestored={onRestored}
        timeZone="Asia/Kathmandu"
      />,
    );
    await fireEvent.press(screen.getByTestId('recovery-restore-button'));
    await waitFor(() => {
      expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();
    });
    expect(screen.getByText(en.restore.preview.title)).toBeTruthy();
    expect(screen.getByText(en.restore.preview.warning)).toBeTruthy();
    expect(screen.getByText('2 records')).toBeTruthy();
    expect(screen.queryByTestId('restore-preview-backup-first')).toBeNull();
    await fireEvent.press(screen.getByTestId('restore-preview-confirm'));
    expect(applyRestore).toHaveBeenCalledWith(prepared.backup, prepared.pickedDisplayName);
    expect(screen.getByText(en.restore.applying)).toBeTruthy();
    expect(screen.getByTestId('restore-preview-close').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.getByTestId('restore-preview-confirm').props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    const success: RestoreApplyOutcome = {
      outcome: 'restored',
      container: restored.services,
      settings: restored.settings,
      reminder: ok({ kind: 'off' }),
    };
    await act(() => {
      deferred.resolve(success);
    });
    await waitFor(() => {
      expect(onRestored).toHaveBeenCalledWith(success);
    });
    expect(screen.queryByTestId('restore-preview-screen')).toBeNull();
  });

  it('keeps the preview open with ErrorNotice when apply fails on Recovery', async () => {
    const prepared = makePreparedRestore();
    const failure = makeAppFailure({
      code: IncidentCode.RESTORE_VERIFY_FAILED,
      operation: 'backup.restore',
      incidentId: '33333333-3333-4333-8333-333333333333',
      summary: getIncidentTechnicalSummary(IncidentCode.RESTORE_VERIFY_FAILED),
    });
    const restore = makeRestore({
      pickAndValidateBackup: () => Promise.resolve(ok(prepared)),
      applyRestore: () =>
        Promise.resolve<RestoreApplyOutcome>({
          outcome: 'failed',
          failure,
          recovery: { kind: 'recovery' },
        }),
    });
    const onRestored = jest.fn();
    await renderWithProviders(
      <RecoveryScreen
        failure={makeFailure()}
        onTryAgain={jest.fn()}
        restoreService={restore}
        onRestored={onRestored}
      />,
    );
    await fireEvent.press(screen.getByTestId('recovery-restore-button'));
    await waitFor(() => {
      expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('restore-preview-confirm'));
    await waitFor(() => {
      expect(screen.getByText(/Code RESTORE_VERIFY_FAILED/)).toBeTruthy();
    });
    expect(screen.getByTestId('restore-preview-screen')).toBeTruthy();
    expect(screen.getByTestId('recovery-screen')).toBeTruthy();
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('omits the Restore action when no restore service is wired (not a dead link)', async () => {
    await renderWithProviders(<RecoveryScreen failure={makeFailure()} onTryAgain={jest.fn()} />);
    expect(screen.getByTestId('recovery-screen')).toBeTruthy();
    expect(screen.queryByTestId('recovery-restore-button')).toBeNull();
    expect(screen.getByTestId('recovery-try-again-button')).toBeTruthy();
  });
});
