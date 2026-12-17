/**
 * Operation wrapper `runOperation`: correlation IDs, step tracing, mapping
 * known/unknown errors, single-incident logging, stack scrubbing, and typed
 * Result returns (diagnostics spec §3; architecture spec §5.1/§5.2).
 *
 * Nested helpers never call runOperation for logging and never log incidents
 * themselves. Lower-level adapters return a mapped AppFailure (for example
 * through `mappedFailure` or db `toAppFailure` with a placeholder identity);
 * this boundary assigns incident/correlation IDs and logs exactly once.
 */
import {
  IncidentCode,
  appFailure,
  isAppFailure,
  isCancelled,
  isValidationError,
  type AppError,
  type AppFailure,
  type Cancelled,
  type DomainError,
  type SafeContext,
  type SafeSource,
  type SafeStep,
} from '@/domain/errors';
import { err, ok, type Result } from '@/domain/result';
import {
  extractErrorName,
  readErrorStack,
  sanitizeContext,
  type LogIncidentRecord,
  type LogTraceRecord,
  type OperationName,
  type TraceOutcome,
} from '@/domain/diagnostics';
import { getIncidentPresenter, getIncidentTechnicalSummary } from '@/copy/presenters';
import type { IncidentInput, LogFailure, TraceInput } from '@/core/logger';

export interface OperationLogger {
  emitTrace(input: TraceInput): Promise<Result<LogTraceRecord, LogFailure>>;
  recordIncident(input: IncidentInput): Promise<Result<LogIncidentRecord, LogFailure>>;
}

export interface OperationEnvironment {
  readonly logger: OperationLogger;
  readonly now: () => Date;
  readonly newId: () => string;
}

export interface RunOperationOptions {
  readonly operation: OperationName;
  readonly source?: SafeSource;
  readonly context?: SafeContext;
}

export interface TraceStepOptions {
  readonly outcome?: TraceOutcome;
  readonly context?: SafeContext;
}

export type TraceStepFn = (step: SafeStep, options?: TraceStepOptions) => Promise<void>;

export type OperationHandler<T> = (
  traceStep: TraceStepFn,
) => Promise<Result<T, DomainError>> | Result<T, DomainError>;

export type OperationResult<T> = Result<T, AppError | Cancelled>;

export interface RunOperationRequest extends RunOperationOptions, OperationEnvironment {}

export type OperationRunner = <T>(
  options: RunOperationOptions,
  fn: OperationHandler<T>,
) => Promise<OperationResult<T>>;

/** Failures already logged by a runOperation boundary, preventing double logging. */
const loggedFailures = new WeakSet<AppFailure>();

const UNEXPECTED_SUMMARY = getIncidentTechnicalSummary(IncidentCode.UNEXPECTED_ERROR);

/**
 * Build a placeholder technical failure for a lower-level adapter error. The
 * enclosing `runOperation` boundary assigns real IDs, operation, and logs it.
 */
export function mappedFailure(
  code: IncidentCode,
  context: SafeContext = {},
  options: { readonly retryable?: boolean } = {},
): AppFailure {
  const presenter = getIncidentPresenter(code);
  return appFailure({
    code,
    operation: '',
    incidentId: '',
    correlationId: '',
    summary: presenter.summary ?? UNEXPECTED_SUMMARY,
    context,
    retryable: options.retryable ?? false,
  });
}

async function settleLog(promise: Promise<unknown>): Promise<void> {
  try {
    await promise;
  } catch (_error) {
    return;
  }
}

function safeNowMs(now: () => Date): number {
  try {
    const value = now().getTime();
    return Number.isFinite(value) ? value : 0;
  } catch (_error) {
    return 0;
  }
}

function safeDuration(startMs: number, now: () => Date): number {
  const elapsed = Math.round(safeNowMs(now) - startMs);
  if (!Number.isFinite(elapsed) || elapsed <= 0) return 0;
  return Math.min(Number.MAX_SAFE_INTEGER, elapsed);
}

function buildBaseContext(options: RunOperationOptions): SafeContext {
  return sanitizeContext({
    ...(options.context ?? {}),
    ...(options.source !== undefined ? { source: options.source } : {}),
  });
}

async function executeOperation<T>(
  env: OperationEnvironment,
  options: RunOperationOptions,
  fn: OperationHandler<T>,
): Promise<OperationResult<T>> {
  const correlationId = env.newId();
  const startMs = safeNowMs(env.now);
  const baseContext = buildBaseContext(options);
  const { logger, now } = env;

  const emitCompletion = async (
    outcome: TraceOutcome,
    context: SafeContext,
    durationMs: number,
  ): Promise<void> => {
    await settleLog(
      logger.emitTrace({
        operation: options.operation,
        correlationId,
        event: 'operation',
        outcome,
        durationMs,
        context,
      }),
    );
  };

  const traceStep: TraceStepFn = async (step, stepOptions) => {
    const context = sanitizeContext({
      ...baseContext,
      ...(stepOptions?.context ?? {}),
      step,
    });
    await settleLog(
      logger.emitTrace({
        operation: options.operation,
        correlationId,
        event: 'step',
        outcome: stepOptions?.outcome ?? 'info',
        context,
      }),
    );
  };

  const logAndMapFailure = async (
    failure: AppFailure,
    errorLike: unknown,
  ): Promise<OperationResult<T>> => {
    if (loggedFailures.has(failure)) {
      const context = sanitizeContext({ ...baseContext, ...failure.context });
      await emitCompletion('failed', context, safeDuration(startMs, now));
      return err(failure);
    }
    const incidentId = env.newId();
    const presenter = getIncidentPresenter(failure.code);
    const summary = presenter.summary ?? UNEXPECTED_SUMMARY;
    const context = sanitizeContext({ ...baseContext, ...failure.context });
    const retryable = typeof failure.retryable === 'boolean' ? failure.retryable : false;
    const errorName = extractErrorName(errorLike);
    const rawStack = readErrorStack(errorLike);
    await settleLog(
      logger.recordIncident({
        incidentId,
        correlationId,
        code: failure.code,
        operation: options.operation,
        summary,
        errorName,
        ...(rawStack !== undefined ? { stack: rawStack } : {}),
        context,
      }),
    );
    const resultFailure = appFailure({
      code: failure.code,
      operation: options.operation,
      incidentId,
      correlationId,
      summary,
      context,
      retryable,
    });
    loggedFailures.add(resultFailure);
    await emitCompletion('failed', context, safeDuration(startMs, now));
    return err(resultFailure);
  };

  const handleThrown = async (thrown: unknown): Promise<OperationResult<T>> => {
    if (isValidationError(thrown)) {
      return err(thrown);
    }
    if (isCancelled(thrown)) {
      await emitCompletion('cancelled', baseContext, safeDuration(startMs, now));
      return err(thrown);
    }
    if (isAppFailure(thrown)) {
      return logAndMapFailure(thrown, thrown);
    }
    const incidentId = env.newId();
    const summary = UNEXPECTED_SUMMARY;
    const errorName = extractErrorName(thrown);
    const rawStack = readErrorStack(thrown);
    await settleLog(
      logger.recordIncident({
        incidentId,
        correlationId,
        code: IncidentCode.UNEXPECTED_ERROR,
        operation: options.operation,
        summary,
        errorName,
        ...(rawStack !== undefined ? { stack: rawStack } : {}),
        context: baseContext,
      }),
    );
    const failure = appFailure({
      code: IncidentCode.UNEXPECTED_ERROR,
      operation: options.operation,
      incidentId,
      correlationId,
      summary,
      context: baseContext,
      retryable: false,
    });
    loggedFailures.add(failure);
    await emitCompletion('failed', baseContext, safeDuration(startMs, now));
    return err(failure);
  };

  let result: Result<T, DomainError>;
  try {
    result = await fn(traceStep);
  } catch (thrown) {
    return handleThrown(thrown);
  }

  if (result.ok) {
    await emitCompletion('ok', baseContext, safeDuration(startMs, now));
    return ok(result.value);
  }

  const failure = result.error;
  if (isValidationError(failure)) {
    return err(failure);
  }
  if (isCancelled(failure)) {
    await emitCompletion('cancelled', baseContext, safeDuration(startMs, now));
    return err(failure);
  }
  if (isAppFailure(failure)) {
    return logAndMapFailure(failure, failure);
  }
  return handleThrown(failure);
}

/** Run an operation with an explicit environment (one call-site form). */
export function runOperation<T>(
  request: RunOperationRequest,
  fn: OperationHandler<T>,
): Promise<OperationResult<T>> {
  const environment: OperationEnvironment = {
    logger: request.logger,
    now: request.now,
    newId: request.newId,
  };
  const options: RunOperationOptions = {
    operation: request.operation,
    ...(request.source !== undefined ? { source: request.source } : {}),
    ...(request.context !== undefined ? { context: request.context } : {}),
  };
  return executeOperation(environment, options, fn);
}

/** Bind an environment once and return a reusable `run(options, fn)` helper. */
export function createOperationRunner(env: OperationEnvironment): OperationRunner {
  return <T>(options: RunOperationOptions, fn: OperationHandler<T>) =>
    executeOperation(env, options, fn);
}
