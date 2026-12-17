/**
 * Service result plumbing shared by all application services.
 *
 * Services expose Result-returning async functions. Every operation runs
 * through `runOperation` at the service boundary so incidents are logged once
 * with correlation IDs, while React Query callers can use the unwrap helpers
 * to throw the typed error for query/mutation state.
 *
 * This module is pure TypeScript: no React/Expo imports.
 */
import {
  createOperationRunner,
  mappedFailure,
  type OperationHandler,
  type OperationLogger,
  type OperationResult,
  type OperationRunner,
  type RunOperationOptions,
  type TraceStepFn,
} from '@/core/operations';
import { isDbFailure, type DbFailure, type DbResult } from '@/db/errors';
import {
  isAppFailure,
  type AppError,
  type AppFailure,
  type Cancelled,
  type DomainError,
  type IncidentCode,
  type SafeContext,
  type SafeSource,
  type SafeTrigger,
} from '@/domain/errors';
import { err, ok, type Result } from '@/domain/result';
import type { Clock, IdGenerator, PlatformFailure } from '@/platform/contracts';

/** Characteristic error union of a service operation (includes cancellation paths). */
export type ServiceResult<T> = OperationResult<T>;

/** Result type for operations that can only succeed or produce an AppFailure. */
export type FailureOnlyResult<T> = Result<T, AppFailure>;

export interface ServiceOperationEnvironment {
  readonly logger: OperationLogger;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

export interface ServiceRunner {
  run<T>(options: RunOperationOptions, fn: OperationHandler<T>): Promise<ServiceResult<T>>;
  /** Run an operation whose handler only produces ok or AppFailure. */
  runFailureOnly<T>(
    options: RunOperationOptions,
    fn: (traceStep: TraceStepFn) => Promise<FailureOnlyResult<T>> | FailureOnlyResult<T>,
  ): Promise<FailureOnlyResult<T>>;
}

export interface OperationContextOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

/**
 * Normalize source/trigger options, dropping absent keys (required by
 * exactOptionalPropertyTypes) and returning undefined when both are absent.
 */
export function contextOptions(
  options?: OperationContextOptions,
): OperationContextOptions | undefined {
  if (options === undefined) return undefined;
  if (options.source === undefined && options.trigger === undefined) return undefined;
  return {
    ...(options.source !== undefined ? { source: options.source } : {}),
    ...(options.trigger !== undefined ? { trigger: options.trigger } : {}),
  };
}

function buildOperationContext(options: OperationContextOptions | undefined): SafeContext {
  if (options === undefined) return {};
  return {
    ...(options.source !== undefined ? { source: options.source } : {}),
    ...(options.trigger !== undefined ? { trigger: options.trigger } : {}),
  };
}

/** Options for a read query operation (`db.query`). */
export function queryOperationOptions(
  options?: OperationContextOptions,
  extraContext: SafeContext = {},
): RunOperationOptions {
  return {
    operation: 'db.query',
    ...(options?.source !== undefined ? { source: options.source } : {}),
    context: {
      phase: 'query',
      ...buildOperationContext(options),
      ...extraContext,
    },
  };
}

/** Options for a named write/proactive operation. */
export function writeOperationOptions(
  operation: RunOperationOptions['operation'],
  options?: OperationContextOptions,
  extraContext: SafeContext = {},
): RunOperationOptions {
  return {
    operation,
    ...(options?.source !== undefined ? { source: options.source } : {}),
    context: {
      ...buildOperationContext(options),
      ...extraContext,
    },
  };
}

/** Build the reusable operation runner for one service environment. */
export function createServiceRunner(environment: ServiceOperationEnvironment): ServiceRunner {
  const runner: OperationRunner = createOperationRunner({
    logger: environment.logger,
    now: () => environment.clock.now(),
    newId: () => environment.ids.newId(),
  });

  return {
    run<T>(options: RunOperationOptions, fn: OperationHandler<T>): Promise<ServiceResult<T>> {
      return runner(options, fn);
    },
    async runFailureOnly<T>(
      options: RunOperationOptions,
      fn: (traceStep: TraceStepFn) => Promise<FailureOnlyResult<T>> | FailureOnlyResult<T>,
    ): Promise<FailureOnlyResult<T>> {
      const result = await runner(options, fn);
      if (result.ok) return result;
      if (isAppFailure(result.error)) return err(result.error);
      // A failure-only handler returns only ok or AppFailure; validation and
      // cancellation cannot reach this point.
      throw new RangeError('Failure-only operation returned a non-failure error');
    },
  };
}

/** Convert a repository DB failure into a placeholder failure for runOperation. */
export function mapDbFailure(failure: DbFailure): AppFailure {
  return mappedFailure(failure.code, failure.context, { retryable: failure.retryable });
}

/**
 * Map a repository Result to a service handler Result: validation errors pass
 * through untouched (no incident), DB failures become placeholder AppFailures
 * that the enclosing runOperation boundary logs once.
 */
export function mapDbResult<T>(result: DbResult<T>): Result<T, AppError> {
  if (result.ok) return ok(result.value);
  if (isDbFailure(result.error)) return err(mapDbFailure(result.error));
  return err(result.error);
}

/**
 * Recode a lower-level platform failure to the incident code required by the
 * operation, carrying its safe context and retryable hint.
 */
export function mapPlatformFailure(
  failure: PlatformFailure,
  code: IncidentCode,
  extraContext: SafeContext = {},
): AppFailure {
  return mappedFailure(
    code,
    { ...failure.context, ...extraContext },
    { retryable: failure.retryable },
  );
}

/**
 * Unwrap a Result-returning service call for React Query or mutation helpers,
 * throwing the typed error when the result is a failure.
 */
export function unwrapServiceResult<T>(result: ServiceResult<T>): T {
  if (result.ok) return result.value;
  const error = result.error;
  const message =
    error.kind === 'failure'
      ? error.summary
      : error.kind === 'validation'
        ? `Validation failed: ${error.code}`
        : 'Operation cancelled';
  // Throw an Error instance that still satisfies the AppError/Cancelled shape
  // so React Query holds the typed error and lint accepts an Error throw.
  throw Object.assign(new Error(message), error);
}

/** Run a Result-returning service function and unwrap it for React Query. */
export async function runServiceQuery<T>(execute: () => Promise<ServiceResult<T>>): Promise<T> {
  return unwrapServiceResult(await execute());
}

export type { AppError, Cancelled, DomainError };
