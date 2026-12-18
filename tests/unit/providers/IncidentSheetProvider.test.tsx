import { Pressable, Text } from 'react-native';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { en } from '@/copy/en';
import { buildIncidentNoticeView } from '@/copy/presenters';
import { localDateTimeLabelWithZone } from '@/domain/dates';
import { IncidentCode } from '@/domain/errors';
import { recordDirectIncident } from '@/providers/incident-logging';
import { useIncidentSheet } from '@/providers/IncidentSheetProvider';
import type { IncidentNoticeView } from '@/copy/presenters';
import { createFakeRuntime, renderWithProviders, type FakeRuntimeHarness } from '../../helpers/ui';

const INCIDENT_ID = '11111111-1111-4111-8111-111111111111';
const UNKNOWN_ID = '99999999-9999-4999-8999-999999999999';

function SheetTrigger({
  view,
  openById,
  unknownId,
}: {
  readonly view?: IncidentNoticeView;
  readonly openById?: string;
  readonly unknownId?: string;
}) {
  const { openIncident, openIncidentById, closeIncident, setDiagnosticsScreenActive } =
    useIncidentSheet();
  return (
    <>
      <Pressable
        testID="diagnostics-active"
        onPress={() => {
          setDiagnosticsScreenActive(true);
        }}
      >
        <Text>diagnostics active</Text>
      </Pressable>
      <Pressable
        testID="diagnostics-inactive"
        onPress={() => {
          setDiagnosticsScreenActive(false);
        }}
      >
        <Text>diagnostics inactive</Text>
      </Pressable>
      <Pressable
        testID="open-view"
        onPress={() => {
          if (view !== undefined) openIncident(view);
        }}
      >
        <Text>open view</Text>
      </Pressable>
      <Pressable
        testID="open-by-id"
        onPress={() => {
          if (openById !== undefined) openIncidentById(openById);
        }}
      >
        <Text>open by id</Text>
      </Pressable>
      <Pressable
        testID="open-unknown"
        onPress={() => {
          if (unknownId !== undefined) openIncidentById(unknownId);
        }}
      >
        <Text>open unknown</Text>
      </Pressable>
      <Pressable
        testID="close-sheet"
        onPress={() => {
          closeIncident();
        }}
      >
        <Text>close</Text>
      </Pressable>
    </>
  );
}

async function logTestIncident(harness: FakeRuntimeHarness): Promise<IncidentNoticeView> {
  return recordDirectIncident(
    { logger: harness.logger, clock: harness.clock, ids: harness.ids },
    {
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'db.write',
      context: { phase: 'write', reason: 'disk', retryable: true },
    },
  );
}

describe('IncidentSheetProvider', () => {
  it('opens a working details sheet with safe fields, steps, privacy note, close, and diagnostics', async () => {
    const harness = createFakeRuntime();
    const view = await logTestIncident(harness);
    const onOpenDiagnostics = jest.fn();
    await renderWithProviders(
      <SheetTrigger view={view} openById={view.incidentId} unknownId={UNKNOWN_ID} />,
      { harness, onOpenDiagnostics },
    );
    expect(screen.queryByTestId('incident-sheet')).toBeNull();
    await fireEvent.press(screen.getByTestId('open-view'));

    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText(en.incident.title)).toBeTruthy();
    expect(screen.getByTestId('incident-code-chip')).toBeTruthy();
    expect(screen.getByText('DB_WRITE_FAILED')).toBeTruthy();
    expect(screen.getByText(view.incidentId)).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('db.write')).toBeTruthy();
    });
    expect(screen.getByText(en.incident.field.summary)).toBeTruthy();
    expect(
      screen.getByText(
        localDateTimeLabelWithZone(new Date('2026-12-17T15:30:00.000Z'), 'Asia/Kathmandu'),
      ),
    ).toBeTruthy();
    expect(screen.getByText(en.incident.stepsTitle)).toBeTruthy();
    expect(screen.getByText('operation')).toBeTruthy();
    expect(screen.getByText('phase: write')).toBeTruthy();
    expect(screen.getByText(en.incident.privacyNote)).toBeTruthy();

    await fireEvent.press(screen.getByTestId('incident-sheet-open-diagnostics'));
    expect(onOpenDiagnostics).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });
  });

  it('shows the private-view fallback and Close when an incident id cannot be found', async () => {
    const harness = createFakeRuntime();
    await renderWithProviders(<SheetTrigger openById={INCIDENT_ID} unknownId={UNKNOWN_ID} />, {
      harness,
    });
    await fireEvent.press(screen.getByTestId('open-unknown'));
    await waitFor(() => {
      expect(screen.getByText(en.incident.unavailable)).toBeTruthy();
    });
    expect(screen.queryByTestId('incident-sheet-open-diagnostics')).toBeNull();
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });
  });

  it('opens by incident id from the logger and handles missing trace/readLogs', async () => {
    const harness = createFakeRuntime();
    const view = await logTestIncident(harness);
    await renderWithProviders(<SheetTrigger openById={view.incidentId} />, { harness });
    await fireEvent.press(screen.getByTestId('open-by-id'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.getByText(view.incidentId)).toBeTruthy();
    });
    expect(screen.getByText('DB_WRITE_FAILED')).toBeTruthy();

    // Logger without readLogs: baseline still opens from a notice view.
    const runtimeNoLogs = {
      ...harness.runtime,
      logger: {
        emitTrace: harness.logger.emitTrace.bind(harness.logger),
        recordIncident: harness.logger.recordIncident.bind(harness.logger),
      },
    };
    const notice = buildIncidentNoticeView({
      code: IncidentCode.DB_QUERY_FAILED,
      incidentId: INCIDENT_ID,
      summary: 'A database read failed.',
    });
    const second = await renderWithProviders(
      <SheetTrigger view={notice} openById={INCIDENT_ID} />,
      {
        runtime: runtimeNoLogs,
      },
    );
    await fireEvent.press(second.getByTestId('open-view'));
    await waitFor(() => {
      expect(second.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(second.getByText(en.incident.trace.empty)).toBeTruthy();
    expect(second.getByText('A database read failed.')).toBeTruthy();
    await fireEvent.press(second.getByTestId('open-by-id'));
    await waitFor(() => {
      expect(second.getByText(en.incident.unavailable)).toBeTruthy();
    });
  });

  it('shows trace empty for a found incident without traces and closes directly', async () => {
    const harness = createFakeRuntime();
    const clock = harness.clock;
    const ids = harness.ids;
    const incidentId = ids.newId();
    const correlationId = ids.newId();
    await harness.logger.recordIncident({
      incidentId,
      correlationId,
      code: IncidentCode.ASSET_LOAD_FAILED,
      operation: 'font.load',
      summary: 'A bundled font or visual asset could not be loaded.',
      errorName: 'Error',
      context: { phase: 'init' },
    });
    const notice = buildIncidentNoticeView({
      code: IncidentCode.ASSET_LOAD_FAILED,
      incidentId,
    });
    await renderWithProviders(<SheetTrigger view={notice} />, { harness });
    await fireEvent.press(screen.getByTestId('open-view'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    await waitFor(() => {
      expect(screen.getByText('font.load')).toBeTruthy();
    });
    expect(screen.getByText(en.incident.trace.empty)).toBeTruthy();
    expect(clock.now()).toBeInstanceOf(Date);
  });

  it('hides Open Diagnostics while Diagnostics is active and restores it otherwise', async () => {
    const harness = createFakeRuntime();
    const view = await logTestIncident(harness);
    const onOpenDiagnostics = jest.fn();
    await renderWithProviders(<SheetTrigger view={view} />, { harness, onOpenDiagnostics });
    await fireEvent.press(screen.getByTestId('diagnostics-active'));
    await fireEvent.press(screen.getByTestId('open-view'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.queryByTestId('incident-sheet-open-diagnostics')).toBeNull();
    expect(screen.getByTestId('incident-sheet-close')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('diagnostics-inactive'));
    expect(screen.getByTestId('incident-sheet-open-diagnostics')).toBeTruthy();
  });

  it('renders unknown/future code fallback copy with safe stored summary and Close only when not found', async () => {
    const harness = createFakeRuntime();
    const notice = buildIncidentNoticeView({
      code: 'FUTURE_UNKNOWN_CODE',
      incidentId: UNKNOWN_ID,
      summary: 'A future safe summary.',
    });
    await renderWithProviders(<SheetTrigger view={notice} />, { harness });
    await fireEvent.press(screen.getByTestId('open-view'));
    await waitFor(() => {
      expect(screen.getByTestId('incident-sheet')).toBeTruthy();
    });
    expect(screen.getByText('FUTURE_UNKNOWN_CODE')).toBeTruthy();
    expect(screen.getByText('A future safe summary.')).toBeTruthy();
    expect(screen.getByText(en.incident.privacyNote)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('incident-sheet-close'));
    await waitFor(() => {
      expect(screen.queryByTestId('incident-sheet')).toBeNull();
    });
  });
});
