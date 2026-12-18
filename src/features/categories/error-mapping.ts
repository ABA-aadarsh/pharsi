/**
 * Shared category service error mapping: validation errors stay inline (no
 * incident), technical failures become an ErrorNotice carrying the incident.
 */
import { en } from '@/copy/en';
import { categoryLastActiveHelper } from '@/copy/format';
import type { IncidentNoticeView } from '@/copy/presenters';
import type { CategoryKind } from '@/domain/categories';
import {
  isAppFailure,
  isCancelled,
  isValidationError,
  type ValidationError,
} from '@/domain/errors';
import { incidentViewFromFailure, incidentViewFromUnknown } from '@/providers/query';

export type CategoryErrorOutcome =
  | { readonly kind: 'name'; readonly message: string }
  | { readonly kind: 'inline'; readonly message: string }
  | { readonly kind: 'notice'; readonly view: IncidentNoticeView }
  | { readonly kind: 'ignored' };

const NAME_VALIDATION_MESSAGES: Partial<Record<ValidationError['code'], string>> = {
  name_required: en.categories.nameRequired,
  name_too_long: en.categories.nameTooLong,
  name_in_use: en.categories.nameInUse,
};

/** Copy for name-field validation codes, or null for other codes. */
export function nameValidationMessage(error: ValidationError): string | null {
  return NAME_VALIDATION_MESSAGES[error.code] ?? null;
}

/** Map a service result error to a UI outcome for category operations. */
export function mapCategoryServiceError(error: unknown, kind: CategoryKind): CategoryErrorOutcome {
  if (isValidationError(error)) {
    const nameMessage = nameValidationMessage(error);
    if (nameMessage !== null) return { kind: 'name', message: nameMessage };
    if (error.code === 'last_active_category') {
      return { kind: 'inline', message: categoryLastActiveHelper(kind) };
    }
    return { kind: 'inline', message: en.incident.unknownTitle };
  }
  if (isCancelled(error)) return { kind: 'ignored' };
  if (isAppFailure(error)) return { kind: 'notice', view: incidentViewFromFailure(error) };
  return { kind: 'notice', view: incidentViewFromUnknown(error) };
}
