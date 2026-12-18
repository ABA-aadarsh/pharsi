/**
 * Root bootstrap hook: initializes the logger before the database, creates
 * the app bootstrapper, opens/migrates the DB, validates settings, and maps
 * fatal startup failures to the Recovery state. Font failures are logged once
 * as ASSET_LOAD_FAILED (operation `font.load`) and never block startup.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { en } from '@/copy/en';
import {
  buildIncidentNoticeView,
  getIncidentTechnicalSummary,
  type IncidentNoticeView,
} from '@/copy/presenters';
import { IncidentCode, appFailure, type AppFailure, type SafeContext } from '@/domain/errors';
import type { LogIncidentRecord } from '@/domain/diagnostics';
import { err } from '@/domain/result';
import { mappedFailure, runOperation, type OperationLogger } from '@/core/operations';
import { fireAndForget } from '@/core/event-action';
import { incidentViewFromError } from '@/providers/query';
import type { AppBootstrapper, BootstrappedApp } from '@/services/app-bootstrap';
import type { DiagnosticsService } from '@/services/diagnostics-service';
import type { RestoreApplyOutcome, RestoreService } from '@/services/restore-service';
import type {
  AppBuildInfo,
  AppClock,
  AppIdGenerator,
  AppLogger,
  BootstrapRuntime,
  LoggerSetup,
  LogDegradedListener,
} from '@/providers/runtime-types';

export interface BootstrapBase {
  readonly clock: AppClock;
  readonly ids: AppIdGenerator;
  readonly logger: AppLogger;
  readonly appInfo: AppBuildInfo;
  readonly logDegraded: boolean;
  readonly getLogDegradedIncident?: () => LogIncidentRecord | null;
  readonly subscribeLogDegraded?: (listener: LogDegradedListener) => () => void;
}

export type AppBootstrapPhase =
  | { readonly status: 'loading' }
  | { readonly status: 'recovery'; readonly failure: AppFailure; readonly base: BootstrapBase }
  | { readonly status: 'ready'; readonly runtime: BootstrapRuntime };

export interface UseAppBootstrapDeps {
  readonly clock: AppClock;
  readonly ids: AppIdGenerator;
  readonly appInfo: AppBuildInfo;
  readonly initLogger: () => Promise<LoggerSetup>;
  readonly createBootstrapper: (logger: AppLogger) => AppBootstrapper;
  /** Non-null when bundled fonts failed; logged once after logger init. */
  readonly fontError?: Error | null;
  /** Optional post-logger hook for non-blocking module-scope failures. */
  readonly afterLoggerReady?: (logger: AppLogger) => Promise<void>;
}

export type RecoveryRestoreSuccess = Extract<RestoreApplyOutcome, { readonly outcome: 'restored' }>;

export interface UseAppBootstrapResult {
  readonly phase: AppBootstrapPhase;
  readonly retrying: boolean;
  readonly retryBootstrap: () => void;
  /** Restore service available on the Recovery screen (live DB unusable). */
  readonly recoveryRestore: RestoreService | null;
  /** Diagnostics service for Recovery (database state reported unavailable). */
  readonly recoveryDiagnostics: DiagnosticsService | null;
  /** Transition to the ready app after a successful Recovery restore. */
  readonly completeRecoveryRestore: (result: RecoveryRestoreSuccess) => void;
  /** Enter Recovery when a restore rollback left the live database unusable. */
  readonly enterRecovery: (failure: AppFailure) => void;
}

const UNAVAILABLE_LOGGER: AppLogger = {
  emitTrace: () => Promise.resolve(err({ reason: 'write_failed', message: 'Logger unavailable.' })),
  recordIncident: () =>
    Promise.resolve(err({ reason: 'write_failed', message: 'Logger unavailable.' })),
};

function runtimeFor(
  app: BootstrappedApp,
  setup: LoggerSetup,
  deps: UseAppBootstrapDeps,
): BootstrapRuntime {
  return {
    container: app,
    logger: setup.logger,
    clock: deps.clock,
    ids: deps.ids,
    settings: app.prepared.settings,
    appInfo: deps.appInfo,
    logDegraded: setup.logDegraded,
    ...(setup.getLogDegradedIncident !== undefined
      ? { getLogDegradedIncident: setup.getLogDegradedIncident }
      : {}),
    ...(setup.subscribeLogDegraded !== undefined
      ? { subscribeLogDegraded: setup.subscribeLogDegraded }
      : {}),
  };
}

function unloggedFailure(deps: Pick<UseAppBootstrapDeps, 'ids'>): AppFailure {
  return appFailure({
    code: IncidentCode.UNEXPECTED_ERROR,
    operation: 'app.startup',
    incidentId: deps.ids.newId(),
    correlationId: deps.ids.newId(),
    summary: getIncidentTechnicalSummary(IncidentCode.UNEXPECTED_ERROR),
    context: { phase: 'init', source: 'startup' },
    retryable: false,
  });
}

/** Record ASSET_LOAD_FAILED once through the operation wrapper (`font.load`). */
export async function logFontLoadFailure(
  logger: OperationLogger,
  deps: Pick<UseAppBootstrapDeps, 'clock' | 'ids'>,
): Promise<void> {
  const context: SafeContext = { phase: 'init', source: 'startup' };
  await runOperation(
    {
      logger,
      now: () => deps.clock.now(),
      newId: () => deps.ids.newId(),
      operation: 'font.load',
      source: 'startup',
      context,
    },
    () => err(mappedFailure(IncidentCode.ASSET_LOAD_FAILED, context)),
  );
}

export function recoveryViewFor(failure: AppFailure): IncidentNoticeView {
  return buildIncidentNoticeView({
    code: failure.code,
    incidentId: failure.incidentId,
    summary: failure.summary,
  });
}

export function useAppBootstrap(deps: UseAppBootstrapDeps): UseAppBootstrapResult {
  const [phase, setPhase] = useState<AppBootstrapPhase>({ status: 'loading' });
  const [retrying, setRetrying] = useState(false);
  const [recoveryRestore, setRecoveryRestore] = useState<RestoreService | null>(null);
  const [recoveryDiagnostics, setRecoveryDiagnostics] = useState<DiagnosticsService | null>(null);
  const depsRef = useRef(deps);
  const mountedRef = useRef(true);
  const bootstrapperRef = useRef<AppBootstrapper | null>(null);
  const setupRef = useRef<LoggerSetup | null>(null);
  const baseRef = useRef<BootstrapBase | null>(null);
  const retryingRef = useRef(false);
  const fontLoggedRef = useRef(false);

  useEffect(() => {
    depsRef.current = deps;
  }, [deps]);

  const buildBase = useCallback((setup: LoggerSetup): BootstrapBase => {
    const current = depsRef.current;
    return {
      clock: current.clock,
      ids: current.ids,
      logger: setup.logger,
      appInfo: current.appInfo,
      logDegraded: setup.logDegraded,
      ...(setup.getLogDegradedIncident !== undefined
        ? { getLogDegradedIncident: setup.getLogDegradedIncident }
        : {}),
      ...(setup.subscribeLogDegraded !== undefined
        ? { subscribeLogDegraded: setup.subscribeLogDegraded }
        : {}),
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const run = async (): Promise<void> => {
      const current = depsRef.current;
      const setup = await current.initLogger();
      setupRef.current = setup;
      baseRef.current = buildBase(setup);
      const bootstrapper = current.createBootstrapper(setup.logger);
      bootstrapperRef.current = bootstrapper;
      if (mountedRef.current) {
        setRecoveryRestore(bootstrapper.createRecoveryRestore());
        setRecoveryDiagnostics(bootstrapper.createRecoveryDiagnostics());
      }
      if (current.afterLoggerReady !== undefined) {
        await current.afterLoggerReady(setup.logger);
      }
      const outcome = await bootstrapper.bootstrap();
      if (!mountedRef.current) return;
      if (outcome.ok) {
        setPhase({
          status: 'ready',
          runtime: runtimeFor(outcome.value, setup, depsRef.current),
        });
        return;
      }
      setPhase({
        status: 'recovery',
        failure: outcome.error,
        base: buildBase(setup),
      });
    };
    fireAndForget(run(), () => {
      if (!mountedRef.current) return;
      const current = depsRef.current;
      setPhase({
        status: 'recovery',
        failure: unloggedFailure(current),
        base: baseRef.current ?? {
          clock: current.clock,
          ids: current.ids,
          logger: UNAVAILABLE_LOGGER,
          appInfo: current.appInfo,
          logDegraded: true,
        },
      });
    });
    return () => {
      mountedRef.current = false;
    };
  }, [buildBase]);

  const fontError = deps.fontError ?? null;
  useEffect(() => {
    if (fontLoggedRef.current || fontError === null) return;
    const setup = setupRef.current;
    if (setup === null) return;
    fontLoggedRef.current = true;
    const current = depsRef.current;
    fireAndForget(logFontLoadFailure(setup.logger, current), () => undefined);
  }, [phase, fontError]);

  const retryAsync = useCallback(async (): Promise<void> => {
    if (retryingRef.current) return;
    const bootstrapper = bootstrapperRef.current;
    if (bootstrapper === null) return;
    retryingRef.current = true;
    setRetrying(true);
    try {
      const outcome = await bootstrapper.tryAgain();
      if (!mountedRef.current) return;
      const setup = setupRef.current;
      if (outcome.ok && setup !== null) {
        setPhase({
          status: 'ready',
          runtime: runtimeFor(outcome.value, setup, depsRef.current),
        });
        return;
      }
      if (!outcome.ok) {
        setPhase({
          status: 'recovery',
          failure: outcome.error,
          base:
            baseRef.current ??
            buildBase(
              setup ?? {
                logger: UNAVAILABLE_LOGGER,
                logDegraded: true,
              },
            ),
        });
      }
    } finally {
      if (mountedRef.current) setRetrying(false);
      retryingRef.current = false;
    }
  }, [buildBase]);

  const retryBootstrap = useCallback((): void => {
    fireAndForget(retryAsync(), () => {
      if (!mountedRef.current) return;
      const base = baseRef.current;
      if (base !== null) {
        setPhase({
          status: 'recovery',
          failure: unloggedFailure(depsRef.current),
          base,
        });
      }
    });
  }, [retryAsync]);

  const enterRecovery = useCallback((failure: AppFailure): void => {
    const base = baseRef.current;
    if (base === null || !mountedRef.current) return;
    setPhase({ status: 'recovery', failure, base });
  }, []);

  const completeRecoveryRestore = useCallback((result: RecoveryRestoreSuccess): void => {
    const base = baseRef.current;
    if (base === null || !mountedRef.current) return;
    let pendingGlobalNotice: IncidentNoticeView | undefined;
    if (result.reminder !== null && !result.reminder.ok) {
      const view = incidentViewFromError(result.reminder.error);
      if (view !== null) pendingGlobalNotice = view;
    }
    const runtime: BootstrapRuntime = {
      container: result.container,
      logger: base.logger,
      clock: base.clock,
      ids: base.ids,
      settings: result.settings,
      appInfo: base.appInfo,
      logDegraded: base.logDegraded,
      ...(base.getLogDegradedIncident !== undefined
        ? { getLogDegradedIncident: base.getLogDegradedIncident }
        : {}),
      ...(base.subscribeLogDegraded !== undefined
        ? { subscribeLogDegraded: base.subscribeLogDegraded }
        : {}),
      pendingToast: { message: en.restore.restoredToast, mascot: true },
      ...(pendingGlobalNotice !== undefined ? { pendingGlobalNotice } : {}),
    };
    setPhase({ status: 'ready', runtime });
  }, []);

  return {
    phase,
    retrying,
    retryBootstrap,
    recoveryRestore,
    recoveryDiagnostics,
    completeRecoveryRestore,
    enterRecovery,
  };
}
