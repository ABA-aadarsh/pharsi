/**
 * Screen-level capture platform actions (capture spec A2, A3; architecture
 * spec A4.3, A6.5).
 *
 * CaptureService intentionally does not expose settings-open or permission
 * request methods, so the Message capture screen uses these small wrappers
 * around the platform adapters inside `runOperation`. Each operation maps
 * adapter failures or rejections to the documented incident code with safe
 * context and logs once at the operation boundary.
 */
import {
  mappedFailure,
  runOperation,
  type OperationLogger,
  type OperationResult,
} from '@/core/operations';
import { IncidentCode, type PermissionStatus } from '@/domain/errors';
import { err, ok } from '@/domain/result';
import type { Clock, IdGenerator } from '@/platform/contracts';
import { messageCapture } from '@/platform/message-capture';
import { notificationScheduler } from '@/platform/notifications';

export interface CapturePlatformActionDeps {
  readonly logger: OperationLogger;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

export interface CapturePlatformActions {
  openNotificationAccessSettings(): Promise<OperationResult<void>>;
  openAppNotificationSettings(packageName: string): Promise<OperationResult<void>>;
  openPharsiNotificationSettings(): Promise<OperationResult<void>>;
  requestPharsiNotifications(): Promise<OperationResult<PermissionStatus>>;
}

function settingsOpenFailure() {
  return mappedFailure(IncidentCode.SYSTEM_SETTINGS_OPEN_FAILED, {
    phase: 'navigate',
    reason: 'unavailable',
  });
}

function permissionRequestFailure() {
  return mappedFailure(IncidentCode.CAPTURE_PERMISSION_REQUEST_FAILED, {
    phase: 'permission_request',
    step: 'permission',
    reason: 'unavailable',
  });
}

export function createCapturePlatformActions(
  deps: CapturePlatformActionDeps,
): CapturePlatformActions {
  const environment = {
    logger: deps.logger,
    now: () => deps.clock.now(),
    newId: () => deps.ids.newId(),
  };

  return {
    openNotificationAccessSettings(): Promise<OperationResult<void>> {
      return runOperation<undefined>(
        {
          ...environment,
          operation: 'notification.settings.open',
          source: 'capture',
          context: { trigger: 'mutation' },
        },
        () => {
          try {
            messageCapture.openNotificationAccessSettings();
            return ok(undefined);
          } catch (_error) {
            return err(settingsOpenFailure());
          }
        },
      );
    },

    openAppNotificationSettings(packageName: string): Promise<OperationResult<void>> {
      return runOperation<undefined>(
        {
          ...environment,
          operation: 'notification.settings.open',
          source: 'capture',
          context: { trigger: 'mutation' },
        },
        () => {
          try {
            messageCapture.openAppNotificationSettings(packageName);
            return ok(undefined);
          } catch (_error) {
            return err(settingsOpenFailure());
          }
        },
      );
    },

    openPharsiNotificationSettings(): Promise<OperationResult<void>> {
      return runOperation<undefined>(
        {
          ...environment,
          operation: 'notification.settings.open',
          source: 'capture',
          context: { trigger: 'mutation' },
        },
        async () => {
          try {
            const result = await notificationScheduler.openSettings();
            if (!result.ok) return err(settingsOpenFailure());
            return ok(undefined);
          } catch (_error) {
            return err(settingsOpenFailure());
          }
        },
      );
    },

    requestPharsiNotifications(): Promise<OperationResult<PermissionStatus>> {
      return runOperation<PermissionStatus>(
        {
          ...environment,
          operation: 'reminder.permission',
          source: 'capture',
          context: { trigger: 'mutation' },
        },
        async () => {
          try {
            const result = await notificationScheduler.requestPermission();
            if (!result.ok) return err(permissionRequestFailure());
            return ok(result.value);
          } catch (_error) {
            return err(permissionRequestFailure());
          }
        },
      );
    },
  };
}
