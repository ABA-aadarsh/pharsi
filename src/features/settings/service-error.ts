import { buildIncidentNoticeView, type IncidentNoticeView } from '@/copy/presenters';
import { isAppFailure, isCancelled, type AppError, type Cancelled } from '@/domain/errors';
import { fallbackNoticeView } from '@/providers/query';

/** Map a Settings service Result error to an inline ErrorNotice view. */
export function noticeFromServiceError(error: AppError | Cancelled): IncidentNoticeView | null {
  if (isAppFailure(error)) {
    return buildIncidentNoticeView({
      code: error.code,
      incidentId: error.incidentId,
      summary: error.summary,
    });
  }
  if (isCancelled(error)) return null;
  return fallbackNoticeView();
}
