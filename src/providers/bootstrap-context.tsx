/**
 * Bootstrap context: runtime container, services, query client, settings,
 * theme preference, local date, reminder helpers, and restore reset hook.
 * Values come only from the root AppRuntimeProvider (no global singletons).
 */
import { createContext, useContext } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import type { ThemePreference } from '@/design/tokens';
import type { LocalDate } from '@/domain/dates';
import type { AppFailure, SafeSource, SafeTrigger } from '@/domain/errors';
import type { ServiceContainer } from '@/services/app-bootstrap';
import type { ReminderReconcileOutcome } from '@/services/reminder-service';
import type { ServiceResult } from '@/services/results';
import type { SettingsView } from '@/services/settings-service';
import type { ToastInput } from './ToastProvider';
import type { AppBuildInfo, AppSettings, BootstrapRuntime } from './runtime-types';

export type {
  AppBuildInfo,
  AppClock,
  AppIdGenerator,
  AppLogger,
  AppSettings,
  BootstrapRuntime,
  LoggerSetup,
  LogDegradedListener,
} from './runtime-types';

export interface ReconcileReminderOptions {
  readonly allowPermissionPrompt: boolean;
  readonly source?: SafeSource;
  readonly trigger?: SafeTrigger;
}

export interface ResetAfterRestoreInput {
  readonly container: ServiceContainer;
  readonly settings: AppSettings;
  /** Optional toast shown after the reset (for example "Backup restored."). */
  readonly toast?: ToastInput;
}

export interface BootstrapContextValue {
  readonly runtime: BootstrapRuntime;
  readonly services: ServiceContainer;
  readonly queryClient: QueryClient;
  readonly settings: AppSettings;
  readonly themePreference: ThemePreference;
  readonly localDate: LocalDate;
  readonly appInfo: AppBuildInfo;
  readonly applySettings: (settings: AppSettings) => void;
  /** Persist the theme through settings service; returns the service Result. */
  readonly setThemePreference: (preference: ThemePreference) => Promise<ServiceResult<AppSettings>>;
  /** Run reminder reconcile and invalidate the reminder state query. */
  readonly reconcileReminder: (
    options: ReconcileReminderOptions,
  ) => Promise<ServiceResult<ReminderReconcileOutcome>>;
  /** Refresh the clock time zone and recompute the local date. */
  readonly refreshTimeZone: () => void;
  /** Re-read settings through the service and apply them on success. */
  readonly refreshSettings: () => Promise<ServiceResult<SettingsView>>;
  /** Replace container/settings and recreate the QueryClient after restore. */
  readonly resetAfterRestore: (next: ResetAfterRestoreInput) => void;
  /** Enter Recovery when a restore rollback failed and the live DB is unusable. */
  readonly reportFatalFailure: (failure: AppFailure) => void;
}

export const BootstrapContext = createContext<BootstrapContextValue | null>(null);

export function useBootstrap(): BootstrapContextValue {
  const value = useContext(BootstrapContext);
  if (value === null) {
    throw new Error('useBootstrap must be used within AppRuntimeProvider');
  }
  return value;
}
