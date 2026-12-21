/**
 * Capture service (capture spec §2, §3, §6; architecture spec §4.3, §6.2).
 *
 * Reads and saves watched source packages in SQLite, mirrors the list into the
 * native listener store through MessageCapturePort, reports capture status and
 * installed apps, consumes pending candidates into safe view data, and turns
 * native service health counters into one CAPTURE_SERVICE_FAILED incident.
 * Every operation runs through runOperation; validation errors are returned
 * inline and never create incidents. No notification text, package list, app
 * label, amount, or notification key is placed in error context.
 */
import { mappedFailure } from '@/core/operations';
import { getCaptureConfig, replaceCaptureSources } from '@/db/repositories/capture-repo';
import {
  isValidCapturePackageName,
  validateSourcePackages,
  type CaptureCandidateView,
  type CaptureConfig,
} from '@/domain/capture';
import { toLocalDate } from '@/domain/dates';
import {
  IncidentCode,
  type PermissionStatus,
  type SafeContext,
  type SafeSource,
  type SafeStep,
  type SafeTrigger,
} from '@/domain/errors';
import { isValidAmountMinor } from '@/domain/money';
import { err, ok } from '@/domain/result';
import type { NotificationScheduler } from '@/platform/contracts';
import type {
  CaptureNativeStatus,
  InstalledAppInfo,
  MessageCapturePort,
} from '@/platform/message-capture';
import type { ServiceResult } from '@/services/results';
import { createServiceRunner, mapDbResult, writeOperationOptions } from '@/services/results';
import { takeClockSnapshot, type BaseServiceDeps } from '@/services/service-helpers';

export interface CaptureServiceDeps extends BaseServiceDeps {
  readonly port: MessageCapturePort;
  readonly notifications: NotificationScheduler;
}

export interface CaptureSettingsView {
  readonly config: CaptureConfig;
  readonly notificationAccessGranted: boolean;
  readonly pharsiNotificationsEnabled: boolean;
  readonly ownPermissionStatus: PermissionStatus;
}

export interface ReadCaptureOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface SaveWatchedAppsInput {
  readonly packageNames: readonly string[];
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface CaptureService {
  getSettingsView(options?: ReadCaptureOptions): Promise<ServiceResult<CaptureSettingsView>>;
  saveWatchedApps(input: SaveWatchedAppsInput): Promise<ServiceResult<CaptureConfig>>;
  syncConfig(options?: ReadCaptureOptions): Promise<ServiceResult<CaptureConfig>>;
  listInstalledApps(
    options?: ReadCaptureOptions,
  ): Promise<ServiceResult<readonly InstalledAppInfo[]>>;
  getAppIcon(
    packageName: string,
    options?: ReadCaptureOptions,
  ): Promise<ServiceResult<string | null>>;
  takeCapture(
    id: string,
    options?: ReadCaptureOptions,
  ): Promise<ServiceResult<CaptureCandidateView | null>>;
  consumeServiceFailures(
    options?: ReadCaptureOptions,
  ): Promise<ServiceResult<{ readonly failures: number }>>;
}

const CAPTURE_SOURCE: SafeSource = 'capture';

const HEALTH_STEPS = [
  'parse_notification',
  'store_pending',
  'post_notification',
  'config_read',
] as const;

const HEALTH_REASONS = ['os_error', 'unavailable', 'constraint', 'unknown'] as const;

type HealthStep = (typeof HEALTH_STEPS)[number];
type HealthReason = (typeof HEALTH_REASONS)[number];

/**
 * Native service health uses `config_read`; the diagnostics safe-step
 * vocabulary names the equivalent step `read_config`.
 */
function toSafeHealthStep(step: HealthStep | null): SafeStep {
  if (step === null) return 'parse_notification';
  if (step === 'config_read') return 'read_config';
  return step;
}

interface OperationContextInput {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isHealthStepOrNull(value: unknown): value is HealthStep | null {
  return (
    value === null ||
    (typeof value === 'string' && (HEALTH_STEPS as readonly string[]).includes(value))
  );
}

function isHealthReasonOrNull(value: unknown): value is HealthReason | null {
  return (
    value === null ||
    (typeof value === 'string' && (HEALTH_REASONS as readonly string[]).includes(value))
  );
}

function isCaptureNativeStatus(value: unknown): value is CaptureNativeStatus {
  return (
    isRecord(value) &&
    typeof value.notificationAccessGranted === 'boolean' &&
    typeof value.notificationsEnabled === 'boolean'
  );
}

function contextFor(
  operation: Parameters<typeof writeOperationOptions>[0],
  options: OperationContextInput | undefined,
  defaultTrigger: SafeTrigger,
): ReturnType<typeof writeOperationOptions> {
  return writeOperationOptions(operation, {
    source: options?.source ?? CAPTURE_SOURCE,
    trigger: options?.trigger ?? defaultTrigger,
  });
}

function statusReadFailure(context: SafeContext) {
  return mappedFailure(IncidentCode.CAPTURE_STATUS_CHECK_FAILED, context);
}

function syncFailure() {
  return mappedFailure(IncidentCode.CAPTURE_SYNC_FAILED, {
    phase: 'capture',
    step: 'config_sync',
    reason: 'unavailable',
  });
}

function readFailure(reason: 'unavailable' | 'invalid_settings') {
  return mappedFailure(IncidentCode.CAPTURE_READ_FAILED, {
    phase: 'capture',
    step: 'take_capture',
    reason,
  });
}

/**
 * Convert a native pending candidate to the public view. Returns null when any
 * field is missing or outside the safe domain; notificationKey and any other
 * extra native field are never copied.
 */
function toCaptureCandidateView(value: unknown): CaptureCandidateView | null {
  if (!isRecord(value)) return null;
  const { id, sourcePackage, sourceAppLabel, kind, amountMinor, occurredOn, capturedAt } = value;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (typeof sourcePackage !== 'string' || !isValidCapturePackageName(sourcePackage)) return null;
  if (typeof sourceAppLabel !== 'string') return null;
  if (kind !== 'expense' && kind !== 'income') return null;
  if (typeof amountMinor !== 'number' || !isValidAmountMinor(amountMinor)) return null;
  if (typeof occurredOn !== 'string') return null;
  const localDate = toLocalDate(occurredOn);
  if (localDate === null) return null;
  if (typeof capturedAt !== 'number' || !Number.isSafeInteger(capturedAt) || capturedAt < 0) {
    return null;
  }
  return {
    id,
    sourcePackage,
    sourceAppLabel,
    kind,
    amountMinor,
    occurredOn: localDate,
    capturedAt,
  };
}

function parseServiceHealth(value: unknown): {
  readonly failures: number;
  readonly lastStep: HealthStep | null;
  readonly lastReason: HealthReason | null;
} | null {
  if (!isRecord(value)) return null;
  const { failures, lastStep, lastReason } = value;
  if (typeof failures !== 'number' || !Number.isSafeInteger(failures) || failures < 0) {
    return null;
  }
  if (!isHealthStepOrNull(lastStep) || !isHealthReasonOrNull(lastReason)) return null;
  return { failures, lastStep, lastReason };
}

export function createCaptureService(deps: CaptureServiceDeps): CaptureService {
  const runner = createServiceRunner(deps);

  const readConfig = async () => mapDbResult(await getCaptureConfig(deps.db));

  const syncPortConfig = (config: CaptureConfig): true | null => {
    try {
      deps.port.syncConfig({ sourcePackages: config.sourcePackages });
      return true;
    } catch (_error) {
      return null;
    }
  };

  return {
    getSettingsView(options?: ReadCaptureOptions): Promise<ServiceResult<CaptureSettingsView>> {
      return runner.run(contextFor('capture.getSettings', options, 'screen_load'), async () => {
        const configResult = await readConfig();
        if (!configResult.ok) return configResult;

        let status: unknown;
        try {
          status = deps.port.getStatus();
        } catch (_error) {
          status = null;
        }
        if (!isCaptureNativeStatus(status)) {
          return err(
            statusReadFailure({
              phase: 'capture',
              step: 'read_config',
              reason: 'unavailable',
            }),
          );
        }

        try {
          const permissionResult = await deps.notifications.getPermissionStatus();
          if (!permissionResult.ok) {
            return err(
              statusReadFailure({
                phase: 'permission_check',
                step: 'permission',
                reason: 'unavailable',
              }),
            );
          }
          return ok({
            config: configResult.value,
            notificationAccessGranted: status.notificationAccessGranted,
            pharsiNotificationsEnabled: status.notificationsEnabled,
            ownPermissionStatus: permissionResult.value,
          });
        } catch (_error) {
          return err(
            statusReadFailure({
              phase: 'permission_check',
              step: 'permission',
              reason: 'unavailable',
            }),
          );
        }
      });
    },

    saveWatchedApps(input: SaveWatchedAppsInput): Promise<ServiceResult<CaptureConfig>> {
      return runner.run(contextFor('capture.saveWatchedApps', input, 'mutation'), async () => {
        const validated = validateSourcePackages(input.packageNames);
        if (!validated.ok) return err(validated.error);

        const snapshot = takeClockSnapshot(deps.clock);
        const replaceResult = await replaceCaptureSources(deps.db, {
          packages: validated.value,
          nowUtc: snapshot.nowUtc,
        });
        const mappedReplace = mapDbResult(replaceResult);
        if (!mappedReplace.ok) return mappedReplace;

        const configResult = await readConfig();
        if (!configResult.ok) return configResult;

        if (syncPortConfig(configResult.value) === null) return err(syncFailure());
        return ok(configResult.value);
      });
    },

    syncConfig(options?: ReadCaptureOptions): Promise<ServiceResult<CaptureConfig>> {
      return runner.run(contextFor('capture.syncConfig', options, 'mutation'), async () => {
        const configResult = await readConfig();
        if (!configResult.ok) return configResult;
        if (syncPortConfig(configResult.value) === null) return err(syncFailure());
        return ok(configResult.value);
      });
    },

    listInstalledApps(
      options?: ReadCaptureOptions,
    ): Promise<ServiceResult<readonly InstalledAppInfo[]>> {
      return runner.run(
        contextFor('capture.listInstalledApps', options, 'screen_load'),
        async () => {
          try {
            return ok(await deps.port.listInstalledApps());
          } catch (_error) {
            return err(
              mappedFailure(IncidentCode.CAPTURE_APPS_LIST_FAILED, {
                phase: 'capture',
                step: 'list_apps',
                reason: 'unavailable',
              }),
            );
          }
        },
      );
    },

    getAppIcon(
      packageName: string,
      options?: ReadCaptureOptions,
    ): Promise<ServiceResult<string | null>> {
      // App icons are part of the installed-apps picker surface; the shared
      // operation name keeps the diagnostics vocabulary closed (architecture §4.3).
      return runner.run(
        contextFor('capture.listInstalledApps', options, 'screen_load'),
        async () => {
          if (
            typeof packageName !== 'string' ||
            packageName.length === 0 ||
            !isValidCapturePackageName(packageName)
          ) {
            return ok(null);
          }
          try {
            const icon = await deps.port.getAppIcon(packageName);
            return ok(typeof icon === 'string' && icon.length > 0 ? icon : null);
          } catch (_error) {
            return ok(null);
          }
        },
      );
    },

    takeCapture(
      id: string,
      options?: ReadCaptureOptions,
    ): Promise<ServiceResult<CaptureCandidateView | null>> {
      return runner.run(contextFor('capture.takeCapture', options, 'screen_load'), () => {
        if (typeof id !== 'string' || id.trim().length === 0) {
          return err(readFailure('invalid_settings'));
        }

        let candidate: unknown;
        try {
          candidate = deps.port.takeCapture(id);
        } catch (_error) {
          return err(readFailure('unavailable'));
        }
        if (candidate === null) return ok(null);

        const view = toCaptureCandidateView(candidate);
        if (view === null) return err(readFailure('invalid_settings'));
        return ok(view);
      });
    },

    consumeServiceFailures(
      options?: ReadCaptureOptions,
    ): Promise<ServiceResult<{ readonly failures: number }>> {
      return runner.run(contextFor('capture.consumeServiceFailures', options, 'app_start'), () => {
        let health: unknown;
        try {
          health = deps.port.consumeServiceFailures();
        } catch (_error) {
          return err(
            mappedFailure(IncidentCode.CAPTURE_SERVICE_FAILED, {
              phase: 'capture',
              step: 'consume_service_health',
              reason: 'os_error',
            }),
          );
        }

        const parsed = parseServiceHealth(health);
        if (parsed === null) {
          return err(
            mappedFailure(IncidentCode.CAPTURE_SERVICE_FAILED, {
              phase: 'capture',
              step: 'consume_service_health',
              reason: 'unknown',
            }),
          );
        }
        if (parsed.failures > 0) {
          return err(
            mappedFailure(IncidentCode.CAPTURE_SERVICE_FAILED, {
              phase: 'capture',
              step: toSafeHealthStep(parsed.lastStep),
              reason: parsed.lastReason ?? 'unknown',
            }),
          );
        }
        return ok({ failures: 0 });
      });
    },
  };
}
