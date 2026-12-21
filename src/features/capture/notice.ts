/**
 * Shared capture-screen error-to-notice mapping: incidents keep their real
 * incident reference; validation or unexpected errors use the safe fallback.
 */
import type { IncidentNoticeView } from '@/copy/presenters';
import { incidentViewFromError, incidentViewFromUnknown } from '@/providers/query';

export function noticeFromCaptureError(error: unknown): IncidentNoticeView {
  return incidentViewFromError(error) ?? incidentViewFromUnknown(error);
}
