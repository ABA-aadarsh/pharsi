/**
 * Settings service (domain spec §8.1; FR-001, FR-071, FR-072, FR-073).
 *
 * Reads and writes the single app_settings row through the settings
 * repository. User-initiated operations run through runOperation at this
 * boundary (`onboarding.complete`, `settings.update`).
 */
import { completeOnboarding as completeOnboardingRepo } from '@/db/repositories/settings-repo';
import {
  updateLastBackupInfo as updateLastBackupInfoRepo,
  updateReminderSettings,
  updateThemeMode,
  type AppSettings,
  type UpdateLastBackupInput,
  type UpdateReminderInput,
  type UpdateThemeInput,
} from '@/db/repositories/settings-repo';
import { ageInLocalDays, ageLabel, isBackupStale } from '@/domain/dates';
import type { SafeSource, SafeTrigger } from '@/domain/errors';
import { ok } from '@/domain/result';
import type { ServiceResult } from '@/services/results';
import {
  contextOptions,
  createServiceRunner,
  mapDbResult,
  queryOperationOptions,
  writeOperationOptions,
} from '@/services/results';
import {
  loadSettingsRow,
  takeClockSnapshot,
  type BaseServiceDeps,
} from '@/services/service-helpers';

export interface BackupStatusView {
  readonly lastBackupAt: string | null;
  readonly lastBackupFileName: string | null;
  readonly ageDays: number | null;
  readonly ageLabel: string | null;
  readonly stale: boolean;
}

export interface SettingsView {
  readonly settings: AppSettings;
  readonly backup: BackupStatusView;
}

export interface ReadSettingsOptions {
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface UpdateThemeServiceInput {
  readonly themeMode: string;
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface UpdateReminderServiceInput {
  readonly reminderEnabled: boolean;
  readonly reminderHour: number;
  readonly reminderMinute: number;
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface CompleteOnboardingServiceInput {
  readonly themeMode: string;
  readonly reminderEnabled: boolean;
  readonly reminderHour: number;
  readonly reminderMinute: number;
}

export interface UpdateLastBackupServiceInput {
  readonly lastBackupAt: string;
  readonly lastBackupFileName: string;
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface SettingsService {
  /** Read settings plus backup age/stale view derived from the injected clock. */
  getSettings(options?: ReadSettingsOptions): Promise<ServiceResult<SettingsView>>;
  /** Save the theme mode; invalid modes are validation errors, not incidents. */
  updateTheme(input: UpdateThemeServiceInput): Promise<ServiceResult<AppSettings>>;
  /** Save reminder preference and time; out-of-range values are validation errors. */
  updateReminder(input: UpdateReminderServiceInput): Promise<ServiceResult<AppSettings>>;
  /**
   * Complete onboarding: tracking start = current local date, completion time =
   * now, theme and reminder preference/time saved in one atomic UPDATE. Callers
   * run reminder reconcile after this succeeds.
   */
  completeOnboarding(input: CompleteOnboardingServiceInput): Promise<ServiceResult<AppSettings>>;
  /** Record last confirmed backup metadata (used by the backup flow). */
  updateLastBackupInfo(input: UpdateLastBackupServiceInput): Promise<ServiceResult<AppSettings>>;
}

function buildBackupStatus(settings: AppSettings, deps: BaseServiceDeps): BackupStatusView {
  if (settings.lastBackupAt === null) {
    return {
      lastBackupAt: null,
      lastBackupFileName: null,
      ageDays: null,
      ageLabel: null,
      stale: isBackupStale(null),
    };
  }
  const now = deps.clock.now();
  const days = ageInLocalDays(settings.lastBackupAt, now, deps.clock.timeZone());
  return {
    lastBackupAt: settings.lastBackupAt,
    lastBackupFileName: settings.lastBackupFileName,
    ageDays: days,
    ageLabel: ageLabel(days),
    stale: isBackupStale(days),
  };
}

export function createSettingsService(deps: BaseServiceDeps): SettingsService {
  const runner = createServiceRunner(deps);

  return {
    getSettings(options?: ReadSettingsOptions): Promise<ServiceResult<SettingsView>> {
      return runner.run(queryOperationOptions(contextOptions(options)), async () => {
        const settingsResult = await loadSettingsRow(deps.db);
        if (!settingsResult.ok) return settingsResult;
        return ok({
          settings: settingsResult.value,
          backup: buildBackupStatus(settingsResult.value, deps),
        });
      });
    },

    updateTheme(input: UpdateThemeServiceInput): Promise<ServiceResult<AppSettings>> {
      const snapshot = takeClockSnapshot(deps.clock);
      const repoInput: UpdateThemeInput = {
        themeMode: input.themeMode,
        nowUtc: snapshot.nowUtc,
      };
      return runner.run(
        writeOperationOptions('settings.update', {
          source: input.source ?? 'settings',
          trigger: input.trigger ?? 'mutation',
        }),
        async () => mapDbResult(await updateThemeMode(deps.db, repoInput)),
      );
    },

    updateReminder(input: UpdateReminderServiceInput): Promise<ServiceResult<AppSettings>> {
      const snapshot = takeClockSnapshot(deps.clock);
      const repoInput: UpdateReminderInput = {
        reminderEnabled: input.reminderEnabled,
        reminderHour: input.reminderHour,
        reminderMinute: input.reminderMinute,
        nowUtc: snapshot.nowUtc,
      };
      return runner.run(
        writeOperationOptions('settings.update', {
          source: input.source ?? 'settings',
          trigger: input.trigger ?? 'mutation',
        }),
        async () => mapDbResult(await updateReminderSettings(deps.db, repoInput)),
      );
    },

    completeOnboarding(input: CompleteOnboardingServiceInput): Promise<ServiceResult<AppSettings>> {
      const snapshot = takeClockSnapshot(deps.clock);
      return runner.run(
        writeOperationOptions('onboarding.complete', {
          source: 'onboarding',
          trigger: 'onboarding_start',
        }),
        async () =>
          mapDbResult(
            await completeOnboardingRepo(deps.db, {
              themeMode: input.themeMode,
              reminderEnabled: input.reminderEnabled,
              reminderHour: input.reminderHour,
              reminderMinute: input.reminderMinute,
              localDate: snapshot.localDate,
              nowUtc: snapshot.nowUtc,
            }),
          ),
      );
    },

    updateLastBackupInfo(input: UpdateLastBackupServiceInput): Promise<ServiceResult<AppSettings>> {
      const snapshot = takeClockSnapshot(deps.clock);
      const repoInput: UpdateLastBackupInput = {
        lastBackupAt: input.lastBackupAt,
        lastBackupFileName: input.lastBackupFileName,
        nowUtc: snapshot.nowUtc,
      };
      return runner.run(
        writeOperationOptions('settings.update', {
          source: input.source ?? 'backup',
          trigger: input.trigger ?? 'mutation',
        }),
        async () => mapDbResult(await updateLastBackupInfoRepo(deps.db, repoInput)),
      );
    },
  };
}
