/**
 * Provider-facing structural runtime types. These interfaces intentionally
 * mirror injected platform/core contracts without importing Expo-backed
 * platform modules into the provider layer.
 */
import type { LoggerHealth, LogReadResult } from '@/core/logger';
import type { OperationLogger } from '@/core/operations';
import type { LogIncidentRecord } from '@/domain/diagnostics';
import type { IncidentNoticeView } from '@/copy/presenters';
import type { ServiceContainer } from '@/services/app-bootstrap';
import type { SettingsView } from '@/services/settings-service';

export interface PendingToast {
  readonly message: string;
  readonly mascot?: boolean;
}

export type AppSettings = SettingsView['settings'];

export interface AppClock {
  now(): Date;
  timeZone(): string;
  refreshTimeZone(): string;
}

export interface AppIdGenerator {
  newId(): string;
}

export interface AppBuildInfo {
  readonly appVersion: string;
  readonly buildNumber: number;
}

export interface AppLogger extends OperationLogger {
  readLogs?: () => Promise<LogReadResult>;
  getHealth?: () => LoggerHealth;
  flushPending?: (timeoutMs?: number) => Promise<void>;
}

export type LogDegradedListener = (incident: LogIncidentRecord) => void;

export interface LoggerSetup {
  readonly logger: AppLogger;
  readonly logDegraded: boolean;
  readonly getLogDegradedIncident?: () => LogIncidentRecord | null;
  readonly subscribeLogDegraded?: (listener: LogDegradedListener) => () => void;
}

export interface BootstrapRuntime {
  readonly container: ServiceContainer;
  readonly logger: AppLogger;
  readonly clock: AppClock;
  readonly ids: AppIdGenerator;
  readonly settings: AppSettings;
  readonly appInfo: AppBuildInfo;
  readonly logDegraded: boolean;
  readonly getLogDegradedIncident?: () => LogIncidentRecord | null;
  readonly subscribeLogDegraded?: (listener: LogDegradedListener) => () => void;
  /** One-shot toast shown when the providers mount (for example after recovery restore). */
  readonly pendingToast?: PendingToast;
  /** One-shot non-blocking failure notice shown when the providers mount. */
  readonly pendingGlobalNotice?: IncidentNoticeView;
}
