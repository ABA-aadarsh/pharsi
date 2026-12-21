import * as mockReact from 'react';
import {
  AppState,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
  type AppStateStatus,
} from 'react-native';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { getIncidentPresenter, getIncidentTechnicalSummary } from '@/copy/presenters';
import { localDateTimeLabel, localDateTimeLabelWithZone } from '@/domain/dates';
import type { LogIncidentRecord, LogTraceRecord } from '@/domain/diagnostics';

import { IncidentCode } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import { DiagnosticsScreen } from '@/features/diagnostics';
import type { FailureOnlyResult, ServiceResult } from '@/services/results';
import {
  buildDiagnosticsSnapshotFromLogs,
  type DiagnosticsExportOutcome,
  type DiagnosticsSnapshot,
} from '@/services/diagnostics-service';
import {
  createDeferred,
  createFakeRuntime,
  makeAppFailure,
  renderWithProviders,
  styleOf,
} from '../../helpers/ui';

const mockBack = jest.fn();
let mockPathname = '/settings/diagnostics';
const mockPathnameListeners = new Set<() => void>();

function setMockPathname(next: string): void {
  mockPathname = next;
  for (const listener of [...mockPathnameListeners]) listener();
}

jest.mock('expo-router', () => {
  const actual = jest.requireActual<Record<string, unknown>>('expo-router');
  return {
    ...actual,
    useRouter: () => ({
      back: mockBack,
      push: jest.fn(),
      replace: jest.fn(),
      navigate: jest.fn(),
    }),
    usePathname: () =>
      mockReact.useSyncExternalStore(
        (listener: () => void) => {
          mockPathnameListeners.add(listener);
          return () => {
            mockPathnameListeners.delete(listener);
          };
        },
        () => mockPathname,
        () => mockPathname,
      ),
  };
});

function testUuid(value: number): string {
  return `00000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`;
}

function makeIncidentRecord(
  index: number,
  overrides: Partial<LogIncidentRecord> = {},
): LogIncidentRecord {
  return {
    v: 1,
    kind: 'incident',
    incidentId: testUuid(1000 + index),
    occurredAt: '2026-12-17T15:30:00.000Z',
    code: IncidentCode.DB_QUERY_FAILED,
    operation: 'db.query',
    correlationId: testUuid(2000 + index),
    severity: 'error',
    summary: getIncidentTechnicalSummary(IncidentCode.DB_QUERY_FAILED),
    errorName: 'Error',
    stackFrames: [],
    context: { phase: 'query' },
    appVersion: '1.0.0',
    buildNumber: 1,
    androidApiLevel: 35,
    ...overrides,
  };
}

function snapshotFromIncidents(
  incidents: readonly LogIncidentRecord[],
  overrides: {
    readonly traces?: readonly LogTraceRecord[];
    readonly writeStatus?: 'ok' | 'degraded';
    readonly readStatus?: 'ok' | 'partial';
    readonly filesPresent?: number;
    readonly unwrittenIncidents?: number;
    readonly unreadableLines?: number;
  } = {},
): DiagnosticsSnapshot {
  const traces = overrides.traces ?? [];
  return buildDiagnosticsSnapshotFromLogs({
    incidents,
    traces,
    writeStatus: overrides.writeStatus ?? 'ok',
    readStatus: overrides.readStatus ?? 'ok',
    filesPresent: overrides.filesPresent ?? 1,
    unwrittenIncidents: overrides.unwrittenIncidents ?? 0,
    unwrittenTraces: traces.length,
    unreadableLines: overrides.unreadableLines ?? 0,
    droppedUnwritten: 0,
    logAvailable: true,
  });
}

const EMPTY_SNAPSHOT = snapshotFromIncidents([]);

describe('DiagnosticsScreen', () => {
  beforeEach(() => {
    mockBack.mockClear();
    mockPathname = '/settings/diagnostics';
  });

  it('applies the top safe-area inset to the root and spacing.md to the scroll content', async () => {
    await renderWithProviders(<DiagnosticsScreen />);
    const root = screen.getByTestId('diagnostics-screen');
    expect(styleOf(root).paddingTop).toBe(24);
    const scroll = screen.getByTestId('diagnostics-scroll');
    const contentStyle =
      StyleSheet.flatten(scroll.props.contentContainerStyle as StyleProp<ViewStyle>) ?? {};
    expect(contentStyle.paddingTop).toBe(12);
    expect(contentStyle.paddingBottom).toBe(16 + 32);
  });

  it('renders header, explanation card, export button, and empty incidents; back works', async () => {
    await renderWithProviders(<DiagnosticsScreen />);
    expect(screen.getByTestId('diagnostics-screen')).toBeTruthy();
    expect(screen.getByText(en.diagnostics.title)).toBeTruthy();
    expect(screen.getByText(en.diagnostics.intro)).toBeTruthy();
    expect(screen.getByTestId('diagnostics-export-button')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText(en.diagnostics.incidents.empty)).toBeTruthy();
    });
    expect(screen.getByText(en.diagnostics.incidents.title)).toBeTruthy();
    expect(screen.queryByTestId('diagnostics-log-banner')).toBeNull();
    expect(screen.queryByText(en.diagnostics.logDegraded)).toBeNull();
    expect(screen.queryByText(en.diagnostics.logReadDegraded)).toBeNull();
    await fireEvent.press(screen.getByTestId('diagnostics-back-button'));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('lists newest-first incident cards and opens the Incident sheet with Close only on Diagnostics', async () => {
    const harness = createFakeRuntime();
    harness.clock.setNow('2026-12-17T15:30:00.000Z');
    const older = await harness.logger.recordIncident({
      incidentId: testUuid(3001),
      correlationId: testUuid(4001),
      code: IncidentCode.DB_QUERY_FAILED,
      operation: 'db.query',
      summary: getIncidentTechnicalSummary(IncidentCode.DB_QUERY_FAILED),
      errorName: 'Error',
      context: { phase: 'query', reason: 'unavailable' },
    });
    expect(older.ok).toBe(true);
    harness.clock.setNow('2026-12-17T15:40:00.000Z');
    const newer = await harness.logger.recordIncident({
      incidentId: testUuid(3002),
      correlationId: testUuid(4002),
      code: IncidentCode.RESTORE_VALIDATION_FAILED,
      operation: 'backup.restore.preview',
      summary: getIncidentTechnicalSummary(IncidentCode.RESTORE_VALIDATION_FAILED),
      errorName: 'BackupValidationError',
      context: { phase: 'validate', reason: 'schema' },
    });
    if (!newer.ok) throw new Error('expected newer incident');
    const correlationId = newer.value.correlationId;
    await harness.logger.emitTrace({
      operation: 'backup.restore.preview',
      correlationId,
      event: 'step',
      outcome: 'info',
      context: { phase: 'validate', step: 'start', reason: 'schema' },
    });
    await harness.logger.emitTrace({
      operation: 'backup.restore.preview',
      correlationId,
      event: 'operation',
      outcome: 'failed',
      durationMs: 5,
      context: { phase: 'validate', source: 'backup' },
    });

    await renderWithProviders(<DiagnosticsScreen />, { harness });
    await waitFor(() => {
      expect(screen.getByTestId('incident-card-RESTORE_VALIDATION_FAILED')).toBeTruthy();
    });
    expect(screen.getByTestId('incident-card-DB_QUERY_FAILED')).toBeTruthy();
    const newerCard = screen.getByTestId('incident-card-RESTORE_VALIDATION_FAILED');
    expect(newerCard.props.accessibilityLabel).toContain(
      getIncidentPresenter(IncidentCode.RESTORE_VALIDATION_FAILED).title,
    );
    expect(newerCard.props.accessibilityLabel).toContain('RESTORE_VALIDATION_FAILED');
    const newerTime = localDateTimeLabel(new Date('2026-12-17T15:40:00.000Z'), 'Asia/Kathmandu');
    expect(screen.getByText(newerTime)).toBeTruthy();

    await fireEvent.press(newerCard);
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.getByText('backup.restore.preview')).toBeTruthy();
    });
    expect(screen.getByText('Incident details')).toBeTruthy();
    expect(
      within(screen.getByTestId('incident-code-chip')).getByText('RESTORE_VALIDATION_FAILED'),
    ).toBeTruthy();
    expect(screen.getByText(testUuid(3002))).toBeTruthy();
    expect(screen.getByText(en.incident.field.summary)).toBeTruthy();
    expect(
      screen.getByText(getIncidentTechnicalSummary(IncidentCode.RESTORE_VALIDATION_FAILED)),
    ).toBeTruthy();
    expect(
      screen.getByText(
        localDateTimeLabelWithZone(new Date('2026-12-17T15:40:00.000Z'), 'Asia/Kathmandu'),
      ),
    ).toBeTruthy();
    expect(screen.getByText(en.incident.stepsTitle)).toBeTruthy();
    expect(screen.getByText('step')).toBeTruthy();
    expect(screen.getByText('operation')).toBeTruthy();
    expect(screen.getAllByText('phase: validate').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('step: start')).toBeTruthy();
    expect(screen.getByText(en.incident.privacyNote)).toBeTruthy();
    expect(screen.queryByTestId('incident-sheet-open-diagnostics')).toBeNull();
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });
  });

  it('renders at most 50 cards and the latestOnly caption when more than 50 incidents exist', async () => {
    const incidents = Array.from({ length: 55 }, (_, index) =>
      makeIncidentRecord(index, {
        occurredAt: new Date(Date.UTC(2026, 11, 17, 10, 0, 0) + index * 1000).toISOString(),
      }),
    );
    const listIncidents = jest.fn(() => Promise.resolve(ok(snapshotFromIncidents(incidents))));
    const harness = createFakeRuntime({
      overrides: { diagnostics: { listIncidents } },
    });
    await renderWithProviders(<DiagnosticsScreen />, { harness });
    await waitFor(() => {
      expect(screen.getByTestId('diagnostics-latest-only')).toBeTruthy();
    });
    expect(screen.getByText(en.diagnostics.incidents.latestOnly)).toBeTruthy();
    expect(screen.getAllByTestId('incident-card-DB_QUERY_FAILED')).toHaveLength(50);
    expect(screen.queryByText(en.diagnostics.incidents.empty)).toBeNull();
  });

  it('shows both log health banners for degraded writes/unwritten incidents and partial reads', async () => {
    const harness = createFakeRuntime({
      overrides: {
        diagnostics: {
          listIncidents: () =>
            Promise.resolve(
              ok(
                snapshotFromIncidents([makeIncidentRecord(1)], {
                  writeStatus: 'degraded',
                  readStatus: 'partial',
                  unwrittenIncidents: 2,
                  unreadableLines: 1,
                }),
              ),
            ),
        },
      },
    });
    await renderWithProviders(<DiagnosticsScreen />, { harness });
    await waitFor(() => {
      expect(screen.getByTestId('diagnostics-log-banner')).toBeTruthy();
    });
    expect(screen.getByText(en.diagnostics.logDegraded)).toBeTruthy();
    expect(screen.getByTestId('diagnostics-log-read-banner')).toBeTruthy();
    expect(screen.getByText(en.diagnostics.logReadDegraded)).toBeTruthy();
  });

  it('shows the write-degraded banner when only unwritten incidents remain', async () => {
    const harness = createFakeRuntime({
      overrides: {
        diagnostics: {
          listIncidents: () =>
            Promise.resolve(
              ok(
                snapshotFromIncidents([makeIncidentRecord(1)], {
                  writeStatus: 'ok',
                  unwrittenIncidents: 1,
                }),
              ),
            ),
        },
      },
    });
    await renderWithProviders(<DiagnosticsScreen />, { harness });
    await waitFor(() => {
      expect(screen.getByTestId('diagnostics-log-banner')).toBeTruthy();
    });
    expect(screen.queryByTestId('diagnostics-log-read-banner')).toBeNull();
  });

  it('exports diagnostics with in-flight label, success toast with mascot, and refetches incidents', async () => {
    const deferred = createDeferred<ServiceResult<DiagnosticsExportOutcome>>();
    const listIncidents = jest.fn(() => Promise.resolve(ok(EMPTY_SNAPSHOT)));
    const exportDiagnostics = jest.fn(() => deferred.promise);
    const harness = createFakeRuntime({
      overrides: { diagnostics: { listIncidents, exportDiagnostics } },
    });
    await renderWithProviders(<DiagnosticsScreen />, { harness });
    await waitFor(() => {
      expect(listIncidents).toHaveBeenCalledTimes(1);
    });
    await fireEvent.press(screen.getByTestId('diagnostics-export-button'));
    expect(exportDiagnostics).toHaveBeenCalledWith({
      source: 'diagnostics',
      trigger: 'mutation',
    });
    expect(screen.getByText(en.diagnostics.exporting)).toBeTruthy();
    expect(screen.getByTestId('diagnostics-export-button').props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    await act(() => {
      deferred.resolve(
        ok({
          outcome: 'saved',
          fileName: 'pharsi-diagnostics-20261217-211500.json',
        }),
      );
    });
    await waitFor(() => {
      expect(screen.getByText(en.diagnostics.exportedToast)).toBeTruthy();
    });
    expect(screen.getByTestId('toast-mascot', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('diagnostics-export-button').props.accessibilityState).toMatchObject({
      busy: false,
      disabled: false,
    });
    await waitFor(() => {
      expect(listIncidents).toHaveBeenCalledTimes(2);
    });
  });

  it('ignores cancellation silently with no toast or error', async () => {
    const exportDiagnostics = jest.fn(() =>
      Promise.resolve(ok<DiagnosticsExportOutcome>({ outcome: 'cancelled' })),
    );
    const harness = createFakeRuntime({
      overrides: { diagnostics: { exportDiagnostics } },
    });
    await renderWithProviders(<DiagnosticsScreen />, { harness });
    await fireEvent.press(screen.getByTestId('diagnostics-export-button'));
    await waitFor(() => {
      expect(exportDiagnostics).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId('toast')).toBeNull();
    expect(screen.queryByTestId('error-notice')).toBeNull();
    expect(screen.getByTestId('diagnostics-export-button').props.accessibilityState).toMatchObject({
      busy: false,
      disabled: false,
    });
  });

  it('shows an ErrorNotice on export failure whose Details opens the Incident sheet without Open Diagnostics', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.DIAGNOSTICS_EXPORT_FAILED,
      operation: 'diagnostics.export',
      incidentId: testUuid(5001),
      summary: getIncidentTechnicalSummary(IncidentCode.DIAGNOSTICS_EXPORT_FAILED),
    });
    const exportDiagnostics = jest
      .fn<Promise<ServiceResult<DiagnosticsExportOutcome>>, []>()
      .mockResolvedValueOnce(err(failure))
      .mockResolvedValueOnce(ok({ outcome: 'cancelled' }));
    const harness = createFakeRuntime({
      overrides: { diagnostics: { exportDiagnostics } },
    });
    await renderWithProviders(<DiagnosticsScreen />, { harness });
    await fireEvent.press(screen.getByTestId('diagnostics-export-button'));
    await waitFor(() => {
      expect(screen.getByTestId('error-notice')).toBeTruthy();
    });
    expect(screen.getByText(/Code DIAGNOSTICS_EXPORT_FAILED/)).toBeTruthy();
    expect(
      screen.getByText(getIncidentPresenter(IncidentCode.DIAGNOSTICS_EXPORT_FAILED).title),
    ).toBeTruthy();
    expect(
      screen.getByText(getIncidentPresenter(IncidentCode.DIAGNOSTICS_EXPORT_FAILED).body),
    ).toBeTruthy();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText('DIAGNOSTICS_EXPORT_FAILED')).toBeTruthy();
    expect(screen.queryByTestId('incident-sheet-open-diagnostics')).toBeNull();
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });
    await fireEvent.press(screen.getByTestId('diagnostics-export-button'));
    await waitFor(() => {
      expect(exportDiagnostics).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('error-notice')).toBeNull();
    });
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  it('shows the LOG_WRITE_FAILED global notice once with Details, persists the degraded banner, and clears after recovery', async () => {
    const harness = createFakeRuntime();
    harness.storage.failAppend = true;
    await renderWithProviders(<DiagnosticsScreen />, { harness });
    await waitFor(() => {
      expect(screen.getByText(en.diagnostics.incidents.empty)).toBeTruthy();
    });

    await act(async () => {
      await harness.logger.recordIncident({
        incidentId: testUuid(7001),
        correlationId: testUuid(7002),
        code: IncidentCode.DB_WRITE_FAILED,
        operation: 'entry.create',
        summary: getIncidentTechnicalSummary(IncidentCode.DB_WRITE_FAILED),
        errorName: 'Error',
        context: { phase: 'write', source: 'add' },
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('global-error-notice')).toBeTruthy();
    });
    expect(
      within(screen.getByTestId('global-error-notice')).getByText(
        getIncidentPresenter(IncidentCode.LOG_WRITE_FAILED).title,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Code LOG_WRITE_FAILED/)).toBeTruthy();

    // A second failed write does not create another notice or synthetic incident.
    await act(async () => {
      await harness.logger.recordIncident({
        incidentId: testUuid(7003),
        correlationId: testUuid(7004),
        code: IncidentCode.DB_WRITE_FAILED,
        operation: 'entry.create',
        summary: getIncidentTechnicalSummary(IncidentCode.DB_WRITE_FAILED),
        errorName: 'Error',
        context: { phase: 'write', source: 'add' },
      });
    });
    expect(screen.getAllByTestId('global-error-notice')).toHaveLength(1);
    const degradedLogs = await harness.logger.readLogs();
    expect(
      degradedLogs.incidents.filter((incident) => incident.code === IncidentCode.LOG_WRITE_FAILED),
    ).toHaveLength(1);

    await fireEvent.press(screen.getByTestId('diagnostics-export-button'));
    await waitFor(() => {
      expect(screen.getByTestId('diagnostics-log-banner')).toBeTruthy();
    });
    expect(screen.getByText(en.diagnostics.logDegraded)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(
      within(screen.getByTestId('incident-code-chip')).getByText('LOG_WRITE_FAILED'),
    ).toBeTruthy();
    expect(screen.getByText(en.incident.privacyNote)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });

    harness.storage.failAppend = false;
    await act(async () => {
      await harness.logger.emitTrace({
        operation: 'entry.create',
        correlationId: testUuid(7005),
        event: 'operation',
        outcome: 'ok',
        durationMs: 1,
        context: { phase: 'write', source: 'add' },
      });
    });
    await fireEvent.press(screen.getByTestId('diagnostics-export-button'));
    await waitFor(() => {
      expect(screen.queryByTestId('diagnostics-log-banner')).toBeNull();
    });
  });

  it('shows loading then ErrorState with retry and Details, and refetches on focus/foreground', async () => {
    const failure = makeAppFailure({
      code: IncidentCode.LOG_READ_FAILED,
      operation: 'log.read',
      incidentId: testUuid(6001),
      summary: getIncidentTechnicalSummary(IncidentCode.LOG_READ_FAILED),
    });
    const deferred = createDeferred<FailureOnlyResult<DiagnosticsSnapshot>>();
    const listIncidents = jest
      .fn<Promise<FailureOnlyResult<DiagnosticsSnapshot>>, []>()
      .mockReturnValueOnce(deferred.promise)
      .mockResolvedValueOnce(
        ok(snapshotFromIncidents([makeIncidentRecord(1, { code: IncidentCode.LOG_READ_FAILED })])),
      )
      .mockResolvedValue(ok(EMPTY_SNAPSHOT));
    const appStateHandlers: ((state: AppStateStatus) => void)[] = [];
    const addSpy = jest.spyOn(AppState, 'addEventListener').mockImplementation((type, handler) => {
      if (type === 'change') appStateHandlers.push(handler);
      return { remove: jest.fn() };
    });
    const harness = createFakeRuntime({
      overrides: { diagnostics: { listIncidents } },
    });
    await renderWithProviders(<DiagnosticsScreen />, { harness });
    expect(screen.getByTestId('diagnostics-loading')).toBeTruthy();
    await act(() => {
      deferred.resolve(err(failure));
    });
    await waitFor(() => {
      expect(screen.getByText(en.errorState.title)).toBeTruthy();
    });
    expect(screen.getByText(/Code LOG_READ_FAILED/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('error-notice-details'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });
    await fireEvent.press(screen.getByTestId('error-notice-retry'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-card-LOG_READ_FAILED')).toBeTruthy();
    });
    const callsBefore = listIncidents.mock.calls.length;

    await act(() => {
      setMockPathname('/settings');
    });
    await act(() => {
      setMockPathname('/settings/diagnostics');
    });
    await waitFor(() => {
      expect(listIncidents.mock.calls.length).toBeGreaterThan(callsBefore);
    });
    const callsAfterFocus = listIncidents.mock.calls.length;
    await act(() => {
      for (const handler of appStateHandlers) handler('active');
    });
    await waitFor(() => {
      expect(listIncidents.mock.calls.length).toBeGreaterThan(callsAfterFocus);
    });
    addSpy.mockRestore();
  });
});
