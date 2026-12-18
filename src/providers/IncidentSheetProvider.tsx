/**
 * Incident details sheet provider (UX §3.4; diagnostics spec §7).
 *
 * Shows safe incident fields, chronological steps from the merged logger
 * traces sharing the correlation ID, privacy note, Close, and Open Diagnostics
 * unless the Diagnostics screen is already active. Never renders raw error
 * messages, raw context, or HTML; only allowlisted safe context key/value rows.
 */
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { en } from '@/copy/en';
import {
  buildIncidentNoticeView,
  shortIncidentRef,
  type IncidentNoticeView,
} from '@/copy/presenters';
import { useTheme, useTypography } from '@/design/theme';
import { radii, spacing } from '@/design/tokens';
import { localDateTimeLabel, localDateTimeLabelWithZone } from '@/domain/dates';
import {
  isSafeContextKey,
  type LogIncidentRecord,
  type LogTraceRecord,
} from '@/domain/diagnostics';
import { fireAndForget } from '@/core/event-action';
import { Button } from '@/ui/Button';
import { Sheet } from '@/ui/Sheet';
import type { AppClock, AppLogger } from './runtime-types';
import { fallbackNoticeView } from './query';

export interface IncidentSheetStep {
  readonly id: string;
  readonly timeLabel: string;
  readonly event: string;
  readonly contextEntries: readonly { readonly key: string; readonly value: string }[];
}

export interface IncidentSheetDetails {
  readonly operation?: string;
  readonly occurredAtLabel?: string;
  readonly summary: string;
  readonly steps: readonly IncidentSheetStep[];
}

interface IncidentSheetState {
  readonly view: IncidentNoticeView;
  readonly notFound: boolean;
  readonly openedById: boolean;
}

export interface IncidentSheetContextValue {
  readonly incident: IncidentNoticeView | null;
  readonly details: IncidentSheetDetails | null;
  readonly notFound: boolean;
  openIncident: (view: IncidentNoticeView) => void;
  openIncidentById: (incidentId: string) => void;
  closeIncident: () => void;
  /** Diagnostics screen signals it is mounted so Open Diagnostics is hidden. */
  setDiagnosticsScreenActive: (active: boolean) => void;
}

export interface IncidentSheetProviderProps {
  readonly logger: AppLogger;
  readonly clock: AppClock;
  readonly onOpenDiagnostics?: () => void;
  readonly children: ReactNode;
}

const IncidentSheetContext = createContext<IncidentSheetContextValue | null>(null);

function contextEntriesFromTrace(
  trace: LogTraceRecord,
): readonly { readonly key: string; readonly value: string }[] {
  const entries: { readonly key: string; readonly value: string }[] = [];
  for (const [key, value] of Object.entries(trace.context)) {
    if (value === undefined) continue;
    if (!isSafeContextKey(key)) continue;
    entries.push({ key, value: typeof value === 'string' ? value : String(value) });
  }
  return entries;
}

function orderedTracesForCorrelation(
  traces: readonly LogTraceRecord[],
  correlationId: string,
): readonly LogTraceRecord[] {
  const indexed: { readonly trace: LogTraceRecord; readonly index: number }[] = [];
  traces.forEach((trace, index) => {
    if (trace.correlationId === correlationId) indexed.push({ trace, index });
  });
  indexed.sort((a, b) => a.trace.ts.localeCompare(b.trace.ts) || a.index - b.index);
  return indexed.map((entry) => entry.trace);
}

function buildLoadedIncident(
  incident: LogIncidentRecord,
  traces: readonly LogTraceRecord[],
  clock: AppClock,
): { readonly view: IncidentNoticeView; readonly details: IncidentSheetDetails } {
  const zone = clock.timeZone();
  const related = orderedTracesForCorrelation(traces, incident.correlationId);
  const steps = related.map((trace, index) => ({
    id: `${trace.correlationId}:${String(index)}:${trace.ts}`,
    timeLabel: localDateTimeLabel(new Date(trace.ts), zone),
    event: trace.event,
    contextEntries: contextEntriesFromTrace(trace),
  }));
  return {
    view: buildIncidentNoticeView({
      code: incident.code,
      incidentId: incident.incidentId,
      summary: incident.summary,
    }),
    details: {
      operation: incident.operation,
      occurredAtLabel: localDateTimeLabelWithZone(new Date(incident.occurredAt), zone),
      summary: incident.summary,
      steps,
    },
  };
}

function FieldRow({ label, value }: { readonly label: string; readonly value: string }) {
  const theme = useTheme();
  const type = useTypography();
  return (
    <View style={styles.fieldRow}>
      <Text style={[type.bodySmall, { color: theme.colors.textSecondary }]}>{label}</Text>
      <Text selectable style={[type.body, { color: theme.colors.textPrimary }]}>
        {value}
      </Text>
    </View>
  );
}

export function IncidentSheetProvider({
  logger,
  clock,
  onOpenDiagnostics,
  children,
}: IncidentSheetProviderProps) {
  const theme = useTheme();
  const type = useTypography();
  const colors = theme.colors;
  const [state, setState] = useState<IncidentSheetState | null>(null);
  const [details, setDetails] = useState<IncidentSheetDetails | null>(null);
  const [diagnosticsActive, setDiagnosticsActive] = useState(false);
  const requestRef = useRef(0);

  const loadIncident = useCallback(
    (view: IncidentNoticeView, requestId: number, openedById: boolean): void => {
      const readLogs = logger.readLogs?.bind(logger);
      if (readLogs === undefined) {
        if (openedById) {
          setState((current) =>
            current !== null && requestRef.current === requestId
              ? { ...current, notFound: true }
              : current,
          );
        }
        return;
      }
      const work = async (): Promise<{
        readonly view: IncidentNoticeView;
        readonly details: IncidentSheetDetails;
      } | null> => {
        const logs = await readLogs();
        const incident = logs.incidents.find((item) => item.incidentId === view.incidentId);
        if (incident === undefined) return null;
        return buildLoadedIncident(incident, logs.traces, clock);
      };
      fireAndForget(
        work().then((loaded) => {
          if (requestRef.current !== requestId) return;
          if (loaded === null) {
            if (openedById) {
              setState((current) => (current !== null ? { ...current, notFound: true } : current));
            }
            return;
          }
          setState({ view: loaded.view, notFound: false, openedById });
          setDetails(loaded.details);
        }),
        () => {
          if (requestRef.current !== requestId) return;
          if (openedById) {
            setState((current) => (current !== null ? { ...current, notFound: true } : current));
          }
        },
      );
    },
    [logger, clock],
  );

  const openIncident = useCallback(
    (view: IncidentNoticeView): void => {
      requestRef.current += 1;
      const requestId = requestRef.current;
      setDetails(null);
      setState({ view, notFound: false, openedById: false });
      loadIncident(view, requestId, false);
    },
    [loadIncident],
  );

  const openIncidentById = useCallback(
    (incidentId: string): void => {
      requestRef.current += 1;
      const requestId = requestRef.current;
      const fallback = fallbackNoticeView();
      const placeholder: IncidentNoticeView = {
        ...fallback,
        incidentId,
        shortRef: shortIncidentRef(incidentId),
      };
      setDetails(null);
      setState({ view: placeholder, notFound: false, openedById: true });
      loadIncident(placeholder, requestId, true);
    },
    [loadIncident],
  );

  const closeIncident = useCallback((): void => {
    requestRef.current += 1;
    setState(null);
    setDetails(null);
  }, []);

  const setDiagnosticsScreenActive = useCallback((active: boolean): void => {
    setDiagnosticsActive(active);
  }, []);

  const value = useMemo<IncidentSheetContextValue>(
    () => ({
      incident: state?.view ?? null,
      details,
      notFound: state?.notFound ?? false,
      openIncident,
      openIncidentById,
      closeIncident,
      setDiagnosticsScreenActive,
    }),
    [state, details, openIncident, openIncidentById, closeIncident, setDiagnosticsScreenActive],
  );

  const currentView = state?.view ?? null;
  const notFound = state?.notFound ?? false;
  const summary = details?.summary ?? currentView?.technicalSummary ?? en.incident.unknownBody;
  const steps = details?.steps ?? [];
  const showOpenDiagnostics = !notFound && onOpenDiagnostics !== undefined && !diagnosticsActive;

  const footer =
    currentView !== null ? (
      <>
        {showOpenDiagnostics ? (
          <Button
            label={en.incident.openDiagnostics}
            variant="tonal"
            fullWidth
            testID="incident-sheet-open-diagnostics"
            onPress={() => {
              closeIncident();
              onOpenDiagnostics();
            }}
          />
        ) : null}
        <Button
          label={en.common.close}
          variant="text"
          fullWidth
          testID="incident-sheet-close"
          onPress={closeIncident}
        />
      </>
    ) : undefined;

  return (
    <IncidentSheetContext.Provider value={value}>
      {children}
      <Sheet
        visible={currentView !== null}
        onClose={closeIncident}
        title={en.incident.title}
        testID="incident-sheet"
        {...(footer !== undefined ? { footer } : {})}
      >
        {currentView === null ? null : notFound ? (
          <Text style={[type.body, { color: colors.textSecondary }]}>
            {en.incident.unavailable}
          </Text>
        ) : (
          <>
            {currentView.code.length > 0 ? (
              <View
                testID="incident-code-chip"
                style={[styles.codeChip, { backgroundColor: colors.surfaceMuted }]}
              >
                <Text style={[type.caption, { color: colors.textPrimary }]}>
                  {currentView.code}
                </Text>
              </View>
            ) : null}
            {currentView.incidentId.length > 0 ? (
              <FieldRow label={en.incident.field.id} value={currentView.incidentId} />
            ) : null}
            {details?.operation !== undefined ? (
              <FieldRow label={en.incident.field.operation} value={details.operation} />
            ) : null}
            {details?.occurredAtLabel !== undefined ? (
              <FieldRow label={en.incident.field.time} value={details.occurredAtLabel} />
            ) : null}
            <FieldRow label={en.incident.field.summary} value={summary} />
            <View style={styles.stepsBlock}>
              <Text accessibilityRole="header" style={[type.h3, { color: colors.textPrimary }]}>
                {en.incident.stepsTitle}
              </Text>
              {steps.length === 0 ? (
                <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
                  {en.incident.trace.empty}
                </Text>
              ) : (
                steps.map((step) => (
                  <View key={step.id} style={styles.stepRow}>
                    <View style={styles.stepHeader}>
                      <Text style={[type.caption, { color: colors.textSecondary }]}>
                        {step.timeLabel}
                      </Text>
                      <Text style={[type.bodySmall, { color: colors.textPrimary }]}>
                        {step.event}
                      </Text>
                    </View>
                    {step.contextEntries.map((entry) => (
                      <Text
                        key={entry.key}
                        style={[type.bodySmall, { color: colors.textSecondary }]}
                      >
                        {`${entry.key}: ${entry.value}`}
                      </Text>
                    ))}
                  </View>
                ))
              )}
            </View>
            <Text style={[type.bodySmall, { color: colors.textSecondary }]}>
              {en.incident.privacyNote}
            </Text>
          </>
        )}
      </Sheet>
    </IncidentSheetContext.Provider>
  );
}

export function useIncidentSheet(): IncidentSheetContextValue {
  const value = useContext(IncidentSheetContext);
  if (value === null) {
    throw new Error('useIncidentSheet must be used within IncidentSheetProvider');
  }
  return value;
}

const styles = StyleSheet.create({
  codeChip: {
    alignSelf: 'flex-start',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
  fieldRow: {
    gap: 2,
  },
  stepsBlock: {
    gap: spacing.sm,
  },
  stepRow: {
    gap: 2,
  },
  stepHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    alignItems: 'center',
  },
});
