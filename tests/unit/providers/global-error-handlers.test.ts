import { Alert } from 'react-native';
import { en } from '@/copy/en';
import { IncidentCode } from '@/domain/errors';
import {
  GLOBAL_ALERT_THROTTLE_MS,
  createGlobalErrorController,
  installGlobalErrorHandlers,
  type ErrorUtilsLike,
  type GlobalErrorHandlerFn,
  type HermesLike,
  type HermesRejectionTrackerOptions,
} from '@/providers/global-error-handlers';
import { createFakeRuntime, type FakeRuntimeHarness } from '../../helpers/ui';

function environmentFor(harness: FakeRuntimeHarness) {
  return { logger: harness.logger, clock: harness.clock, ids: harness.ids };
}

describe('global JS error handlers', () => {
  it('installs on RN 0.88 ErrorUtils and Hermes rejection tracking, chains the previous handler, logs once per occurrence, and throttles alerts to 10 seconds', async () => {
    const harness = createFakeRuntime();
    const alert = jest.fn();
    const previous = jest.fn((_error: unknown, _isFatal: boolean): void => undefined);
    let currentHandler: GlobalErrorHandlerFn = (error, isFatal) => {
      previous(error, isFatal);
    };
    const errorUtils: ErrorUtilsLike = {
      getGlobalHandler: () => currentHandler,
      setGlobalHandler: (handler) => {
        currentHandler = handler;
      },
    };
    const hermesCapture: { options: HermesRejectionTrackerOptions | null } = { options: null };
    const hermes: HermesLike = {
      enablePromiseRejectionTracker: (options) => {
        hermesCapture.options = options;
      },
    };
    let nowMs = 5_000;
    const installed = installGlobalErrorHandlers({
      errorUtils,
      hermes,
      alert,
      now: () => nowMs,
      environment: environmentFor(harness),
    });
    expect(installed.installedErrorUtils).toBe(true);
    expect(installed.installedHermesTracker).toBe(true);
    const tracker = hermesCapture.options;
    if (tracker === null) throw new Error('Hermes tracker was not enabled');
    expect(tracker.allRejections).toBe(true);
    expect(currentHandler).not.toBe(previous);

    const uncaughtOne = new Error('canary-secret-message-483921');
    currentHandler(uncaughtOne, false);
    await installed.whenIdle();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenLastCalledWith(en.globalError.title, en.globalError.body);
    expect(previous).toHaveBeenCalledWith(uncaughtOne, false);

    let logs = await harness.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.UNCAUGHT_EXCEPTION,
      operation: 'global.uncaught',
      context: { source: 'global' },
      errorName: 'Error',
    });
    expect(logs.incidents[0]?.correlationId).not.toBe(logs.incidents[0]?.incidentId);
    expect(JSON.stringify(logs.incidents[0])).not.toContain('canary-secret-message-483921');
    expect(logs.incidents[0]?.stackFrames.every((frame) => frame.startsWith('at '))).toBe(true);
    expect(logs.traces[0]).toMatchObject({
      operation: 'global.uncaught',
      correlationId: logs.incidents[0]?.correlationId,
      outcome: 'failed',
    });

    nowMs += GLOBAL_ALERT_THROTTLE_MS - 1;
    const uncaughtTwo = new Error('second failure');
    currentHandler(uncaughtTwo, true);
    await installed.whenIdle();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(previous).toHaveBeenCalledWith(uncaughtTwo, true);
    logs = await harness.logger.readLogs();
    expect(logs.incidents).toHaveLength(2);
    expect(logs.incidents[0]?.incidentId).not.toBe(logs.incidents[1]?.incidentId);

    nowMs += 1;
    const uncaughtThree = new Error('third failure');
    currentHandler(uncaughtThree, false);
    await installed.whenIdle();
    expect(alert).toHaveBeenCalledTimes(2);
    logs = await harness.logger.readLogs();
    expect(logs.incidents).toHaveLength(3);

    const rejection = new Error('rejected canary-note-7f3a');
    tracker.onUnhandled(1, rejection);
    await installed.whenIdle();
    expect(alert).toHaveBeenCalledTimes(2);
    logs = await harness.logger.readLogs();
    expect(logs.incidents).toHaveLength(4);
    const rejectionIncident = logs.incidents.find(
      (incident) => incident.code === IncidentCode.UNHANDLED_PROMISE_REJECTION,
    );
    expect(rejectionIncident).toMatchObject({
      operation: 'global.unhandled_rejection',
      context: { source: 'global' },
    });
    expect(JSON.stringify(rejectionIncident)).not.toContain('canary-note-7f3a');
    expect(previous).toHaveBeenCalledTimes(3);

    nowMs += GLOBAL_ALERT_THROTTLE_MS;
    tracker.onUnhandled(2, new Error('later rejection'));
    await installed.whenIdle();
    expect(alert).toHaveBeenCalledTimes(3);

    installed.uninstall();
    currentHandler(new Error('after uninstall'), false);
    expect(previous).toHaveBeenCalledTimes(4);
    expect(alert).toHaveBeenCalledTimes(3);
  });

  it('queues errors until the logger environment is bound and works when platform hooks are missing', async () => {
    const harness = createFakeRuntime();
    const alert = jest.fn();
    const installed = installGlobalErrorHandlers({
      errorUtils: null,
      hermes: null,
      alert,
      now: () => 1_000,
    });
    expect(installed.installedErrorUtils).toBe(false);
    expect(installed.installedHermesTracker).toBe(false);
    installed.handleUncaught(new Error('early uncaught'));
    installed.handleUnhandledRejection(new Error('early rejection'));
    expect(alert).toHaveBeenCalledTimes(1);
    expect((await harness.logger.readLogs()).incidents).toHaveLength(0);

    installed.bindEnvironment(environmentFor(harness));
    await installed.flushPending();
    const logs = await harness.logger.readLogs();
    expect(logs.incidents).toHaveLength(2);
    expect(logs.incidents.map((incident) => incident.code)).toEqual(
      expect.arrayContaining([
        IncidentCode.UNCAUGHT_EXCEPTION,
        IncidentCode.UNHANDLED_PROMISE_REJECTION,
      ]),
    );
    expect(alert).toHaveBeenCalledTimes(1);
    installed.uninstall();
  });

  it('bounds queued pending errors to the configured maximum', async () => {
    const harness = createFakeRuntime();
    const controller = createGlobalErrorController({
      alert: jest.fn(),
      now: () => 2_000,
      maxPending: 1,
    });
    controller.handleUncaught(new Error('first'));
    controller.handleUncaught(new Error('second'));
    controller.bindEnvironment(environmentFor(harness));
    await controller.flushPending();
    const logs = await harness.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]?.code).toBe(IncidentCode.UNCAUGHT_EXCEPTION);
  });

  it('shows the default native Alert with the global error copy and OK button', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    let currentHandler: GlobalErrorHandlerFn | undefined;
    const errorUtils: ErrorUtilsLike = {
      setGlobalHandler: (handler) => {
        currentHandler = handler;
      },
    };
    const harness = createFakeRuntime();
    const installed = installGlobalErrorHandlers({
      errorUtils,
      hermes: null,
      environment: environmentFor(harness),
    });
    currentHandler?.(new Error('boom'), false);
    await installed.whenIdle();
    expect(alertSpy).toHaveBeenCalledWith(en.globalError.title, en.globalError.body, [
      { text: en.common.ok },
    ]);
    installed.uninstall();
    alertSpy.mockRestore();
  });

  it('guards platform hook failures without throwing and handles missing default globals', async () => {
    const harness = createFakeRuntime();
    const alert = jest.fn();
    const errorUtils: ErrorUtilsLike = {
      getGlobalHandler: () => undefined,
      setGlobalHandler: () => {
        throw new Error('cannot install');
      },
    };
    const hermes: HermesLike = {
      enablePromiseRejectionTracker: () => {
        throw new Error('cannot enable');
      },
    };
    const installed = installGlobalErrorHandlers({
      errorUtils,
      hermes,
      alert,
      now: () => 3_000,
      environment: environmentFor(harness),
    });
    expect(installed.installedErrorUtils).toBe(false);
    expect(installed.installedHermesTracker).toBe(false);
    installed.handleUncaught(new Error('still handled'));
    await installed.whenIdle();
    expect((await harness.logger.readLogs()).incidents).toHaveLength(1);
    expect(alert).toHaveBeenCalledTimes(1);
    installed.uninstall();

    const defaultInstalled = installGlobalErrorHandlers({
      alert: () => undefined,
      environment: environmentFor(harness),
    });
    defaultInstalled.handleUncaught(new Error('default globals'));
    await defaultInstalled.whenIdle();
    expect((await harness.logger.readLogs()).incidents).toHaveLength(2);
    defaultInstalled.uninstall();
  });

  it('keeps the previous handler when getGlobalHandler is absent and tolerates alert failures', async () => {
    const harness = createFakeRuntime();
    let currentHandler: GlobalErrorHandlerFn | undefined;
    const errorUtils: ErrorUtilsLike = {
      setGlobalHandler: (handler) => {
        currentHandler = handler;
      },
    };
    const installed = installGlobalErrorHandlers({
      errorUtils,
      hermes: null,
      alert: () => {
        throw new Error('alert exploded');
      },
      now: () => 4_000,
      environment: environmentFor(harness),
    });
    expect(() => {
      currentHandler?.(new Error('boom'), false);
    }).not.toThrow();
    await installed.whenIdle();
    expect((await harness.logger.readLogs()).incidents).toHaveLength(1);
    installed.uninstall();
  });
});
