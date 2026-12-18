/**
 * Direct incident logging path for global handlers such as the React error
 * boundary (diagnostics spec §3). Uses a fresh correlation ID for the incident
 * and matching trace, safe context only, and never raw error messages.
 */
import {
  buildIncidentNoticeView,
  getIncidentTechnicalSummary,
  type IncidentNoticeView,
} from '@/copy/presenters';
import {
  sanitizeContext,
  extractErrorName,
  readErrorStack,
  type OperationName,
} from '@/domain/diagnostics';
import type { IncidentCode, SafeContext } from '@/domain/errors';
import type { OperationLogger } from '@/core/operations';
import type { AppClock, AppIdGenerator } from './runtime-types';

export interface IncidentLogEnvironment {
  readonly logger: OperationLogger;
  readonly clock: AppClock;
  readonly ids: AppIdGenerator;
}

export interface DirectIncidentInput {
  readonly code: IncidentCode;
  readonly operation: OperationName;
  readonly error?: unknown;
  readonly context?: SafeContext;
}

/**
 * Extract a single safe component name from a React component stack. The
 * allowlisted safe context only accepts a componentName token, never the raw
 * component stack text.
 */
export function componentNameFromStack(
  componentStack: string | null | undefined,
): string | undefined {
  if (typeof componentStack !== 'string' || componentStack.length === 0) return undefined;
  const match =
    /\bin\s+([A-Za-z0-9_.\-]{1,80})/.exec(componentStack) ??
    /\bat\s+([A-Za-z0-9_.\-]{1,80})\b/.exec(componentStack);
  return match?.[1];
}

/** Record an incident + failed operation trace directly with one correlation ID. */
export async function recordDirectIncident(
  environment: IncidentLogEnvironment,
  input: DirectIncidentInput,
): Promise<IncidentNoticeView> {
  const incidentId = environment.ids.newId();
  const correlationId = environment.ids.newId();
  const summary = getIncidentTechnicalSummary(input.code);
  const context = sanitizeContext(input.context ?? {});
  const errorName = extractErrorName(input.error);
  const rawStack = readErrorStack(input.error);
  await environment.logger.recordIncident({
    incidentId,
    correlationId,
    code: input.code,
    operation: input.operation,
    summary,
    errorName,
    ...(rawStack !== undefined ? { stack: rawStack } : {}),
    context,
  });
  await environment.logger.emitTrace({
    operation: input.operation,
    correlationId,
    event: 'operation',
    outcome: 'failed',
    durationMs: 0,
    context,
  });
  return buildIncidentNoticeView({ code: input.code, incidentId, summary });
}
