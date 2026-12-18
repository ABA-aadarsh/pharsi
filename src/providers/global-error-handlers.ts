/**
 * Global JavaScript error handlers (diagnostics spec §1, §3, §7; UX §5.11).
 *
 * Verified against the installed react-native 0.88.2 sources:
 * - Uncaught JS exceptions reach `global.ErrorUtils` (`setGlobalHandler` /
 *   `getGlobalHandler`; `Libraries/vendor/core/ErrorUtils.js`). The installed
 *   handler chains to the previous handler so RN's default reporting/red box
 *   still runs.
 * - Unhandled promise rejections on Hermes are reported through
 *   `global.HermesInternal.enablePromiseRejectionTracker` (the same API RN's
 *   `polyfillPromise.js` uses). RN only enables it in development, so this
 *   installer enables it in every build; release never suppresses the alert.
 *
 * Every occurrence creates exactly one incident through the dedicated direct
 * logging path with a fresh correlation ID, safe context, and scrubbed stack.
 * Native Alert calls are throttled to at most one per 10 seconds; logging is
 * never throttled. Handlers installed before the logger exists queue errors in
 * memory (bounded) and flush them once the runtime environment is bound.
 */
import { Alert } from 'react-native';
import { en } from '@/copy/en';
import { fireAndForget } from '@/core/event-action';
import type { OperationLogger } from '@/core/operations';
import type { OperationName } from '@/domain/diagnostics';
import { IncidentCode } from '@/domain/errors';
import { recordDirectIncident } from './incident-logging';
import type { AppClock, AppIdGenerator } from './runtime-types';

export const GLOBAL_ALERT_THROTTLE_MS = 10_000;
const MAX_PENDING_GLOBAL_ERRORS = 50;

export interface GlobalErrorEnvironment {
  readonly logger: OperationLogger;
  readonly clock: AppClock;
  readonly ids: AppIdGenerator;
}

export type GlobalErrorHandlerFn = (error: unknown, isFatal: boolean) => void;

export interface ErrorUtilsLike {
  readonly getGlobalHandler?: () => GlobalErrorHandlerFn | undefined;
  readonly setGlobalHandler: (handler: GlobalErrorHandlerFn) => void;
}

export interface HermesRejectionTrackerOptions {
  readonly allRejections: boolean;
  readonly onUnhandled: (id: number, rejection: unknown) => void;
  readonly onHandled?: (id: number, rejection: unknown) => void;
}

export interface HermesLike {
  readonly enablePromiseRejectionTracker?: (options: HermesRejectionTrackerOptions) => void;
}

export interface GlobalErrorControllerOptions {
  readonly alert?: (title: string, body: string) => void;
  readonly now?: () => number;
  readonly environment?: GlobalErrorEnvironment | null;
  readonly maxPending?: number;
}

export interface GlobalErrorController {
  handleUncaught(error: unknown, isFatal?: boolean): void;
  handleUnhandledRejection(error: unknown): void;
  bindEnvironment(environment: GlobalErrorEnvironment): void;
  flushPending(): Promise<void>;
  whenIdle(): Promise<void>;
}

export interface InstallGlobalErrorHandlersOptions extends GlobalErrorControllerOptions {
  readonly errorUtils?: ErrorUtilsLike | null;
  readonly hermes?: HermesLike | null;
}

export interface InstalledGlobalErrorHandlers extends GlobalErrorController {
  readonly installedErrorUtils: boolean;
  readonly installedHermesTracker: boolean;
  uninstall(): void;
}

interface PendingGlobalError {
  readonly code: IncidentCode;
  readonly operation: OperationName;
  readonly error: unknown;
}

function defaultAlert(title: string, body: string): void {
  Alert.alert(title, body, [{ text: en.common.ok }]);
}

function readGlobalErrorUtils(): ErrorUtilsLike | null {
  const candidate = (globalThis as unknown as { ErrorUtils?: unknown }).ErrorUtils;
  if (typeof candidate !== 'object' || candidate === null) return null;
  const errorUtils = candidate as Partial<ErrorUtilsLike>;
  return typeof errorUtils.setGlobalHandler === 'function' ? (candidate as ErrorUtilsLike) : null;
}

function readGlobalHermes(): HermesLike | null {
  const candidate = (globalThis as unknown as { HermesInternal?: unknown }).HermesInternal;
  if (typeof candidate !== 'object' || candidate === null) return null;
  const hermes = candidate as Partial<HermesLike>;
  return typeof hermes.enablePromiseRejectionTracker === 'function' ? candidate : null;
}

/**
 * Create the controller that logs global errors and shows the throttled native
 * Alert. Synchronous handlers never throw and never return promises.
 */
export function createGlobalErrorController(
  options: GlobalErrorControllerOptions = {},
): GlobalErrorController {
  const alert = options.alert ?? defaultAlert;
  const now = options.now ?? (() => Date.now());
  const maxPending = Math.max(0, options.maxPending ?? MAX_PENDING_GLOBAL_ERRORS);

  let environment: GlobalErrorEnvironment | null = options.environment ?? null;
  let pending: PendingGlobalError[] = [];
  let lastAlertAt: number | null = null;
  const inFlight = new Set<Promise<void>>();

  const surfaceThrottledAlert = (): void => {
    const current = now();
    if (lastAlertAt !== null && current - lastAlertAt < GLOBAL_ALERT_THROTTLE_MS) return;
    lastAlertAt = current;
    try {
      alert(en.globalError.title, en.globalError.body);
    } catch (_error) {
      return;
    }
  };

  const logAsync = async (
    target: GlobalErrorEnvironment,
    entry: PendingGlobalError,
  ): Promise<void> => {
    try {
      await recordDirectIncident(target, {
        code: entry.code,
        operation: entry.operation,
        error: entry.error,
        context: { source: 'global' },
      });
    } catch (_error) {
      return;
    }
  };

  const track = (task: Promise<void>): void => {
    inFlight.add(task);
    const done = task.then(() => {
      inFlight.delete(task);
    });
    fireAndForget(done, () => {
      inFlight.delete(task);
    });
  };

  const report = (entry: PendingGlobalError): void => {
    surfaceThrottledAlert();
    if (environment === null) {
      pending.push(entry);
      if (pending.length > maxPending) pending = pending.slice(pending.length - maxPending);
      return;
    }
    track(logAsync(environment, entry));
  };

  const whenIdle = async (): Promise<void> => {
    while (inFlight.size > 0) {
      const current = [...inFlight];
      await Promise.all(current);
    }
  };

  return {
    handleUncaught(error: unknown, _isFatal?: boolean): void {
      report({
        code: IncidentCode.UNCAUGHT_EXCEPTION,
        operation: 'global.uncaught',
        error,
      });
    },
    handleUnhandledRejection(error: unknown): void {
      report({
        code: IncidentCode.UNHANDLED_PROMISE_REJECTION,
        operation: 'global.unhandled_rejection',
        error,
      });
    },
    bindEnvironment(next: GlobalErrorEnvironment): void {
      environment = next;
      const queued = pending;
      pending = [];
      for (const entry of queued) track(logAsync(next, entry));
    },
    flushPending(): Promise<void> {
      return whenIdle();
    },
    whenIdle,
  };
}

/**
 * Install global error handlers on `ErrorUtils` and Hermes promise rejection
 * tracking. Missing platform hooks are guarded; installation is best effort and
 * never throws. Uninstall restores the previous ErrorUtils handler when one
 * was present (Hermes tracking cannot be disabled).
 */
export function installGlobalErrorHandlers(
  options: InstallGlobalErrorHandlersOptions = {},
): InstalledGlobalErrorHandlers {
  const controller = createGlobalErrorController(options);
  const errorUtils = options.errorUtils === undefined ? readGlobalErrorUtils() : options.errorUtils;
  const hermes = options.hermes === undefined ? readGlobalHermes() : options.hermes;

  let installedErrorUtils = false;
  let installedHermesTracker = false;
  let previousHandler: GlobalErrorHandlerFn | null = null;

  if (errorUtils !== null) {
    try {
      const existing = errorUtils.getGlobalHandler?.();
      previousHandler = typeof existing === 'function' ? existing : null;
      const chained: GlobalErrorHandlerFn = (error, isFatal) => {
        controller.handleUncaught(error, isFatal);
        if (previousHandler !== null) previousHandler(error, isFatal);
      };
      errorUtils.setGlobalHandler(chained);
      installedErrorUtils = true;
    } catch (_error) {
      installedErrorUtils = false;
      previousHandler = null;
    }
  }

  if (hermes !== null && typeof hermes.enablePromiseRejectionTracker === 'function') {
    try {
      hermes.enablePromiseRejectionTracker({
        allRejections: true,
        onUnhandled: (_id, rejection) => {
          controller.handleUnhandledRejection(rejection);
        },
      });
      installedHermesTracker = true;
    } catch (_error) {
      installedHermesTracker = false;
    }
  }

  return {
    handleUncaught: (error, isFatal) => {
      controller.handleUncaught(error, isFatal);
    },
    handleUnhandledRejection: (error) => {
      controller.handleUnhandledRejection(error);
    },
    bindEnvironment: (environment) => {
      controller.bindEnvironment(environment);
    },
    flushPending: () => controller.flushPending(),
    whenIdle: () => controller.whenIdle(),
    installedErrorUtils,
    installedHermesTracker,
    uninstall(): void {
      if (!installedErrorUtils || errorUtils === null) return;
      if (previousHandler === null) return;
      try {
        errorUtils.setGlobalHandler(previousHandler);
      } catch (_error) {
        return;
      }
    },
  };
}
