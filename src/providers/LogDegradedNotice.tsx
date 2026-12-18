/**
 * Bridges the logger's one-per-session first-degraded signal to the global
 * ErrorSnackbar (diagnostics spec §4.4, §7; UX §5.11). A failure that happened
 * before providers mounted is delivered from `getIncident`; later transitions
 * arrive through `subscribe`. The incident itself lives in the logger's
 * unwritten buffer so Incident sheet Details can read it.
 */
import { useEffect, useRef } from 'react';
import { buildIncidentNoticeView } from '@/copy/presenters';
import type { LogIncidentRecord } from '@/domain/diagnostics';
import { useGlobalNotice } from './GlobalNoticeProvider';

export interface LogDegradedNoticeProps {
  readonly getIncident?: () => LogIncidentRecord | null;
  readonly subscribe?: (listener: (incident: LogIncidentRecord) => void) => () => void;
}

export function LogDegradedNotice({ getIncident, subscribe }: LogDegradedNoticeProps) {
  const { showGlobalNotice } = useGlobalNotice();
  const shownIncidentIdRef = useRef<string | null>(null);

  useEffect(() => {
    const surface = (incident: LogIncidentRecord): void => {
      if (shownIncidentIdRef.current === incident.incidentId) return;
      shownIncidentIdRef.current = incident.incidentId;
      showGlobalNotice(
        buildIncidentNoticeView({
          code: incident.code,
          incidentId: incident.incidentId,
          summary: incident.summary,
        }),
        { throttled: true },
      );
    };

    const pending = getIncident?.() ?? null;
    if (pending !== null) surface(pending);
    if (subscribe === undefined) return undefined;
    return subscribe(surface);
  }, [getIncident, subscribe, showGlobalNotice]);

  return null;
}
