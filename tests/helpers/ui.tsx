/**
 * Component test render helper (testing spec §4): SafeAreaProvider, fake
 * runtime/services/logger, QueryClient retry off, Theme, Toast, IncidentSheet,
 * GlobalNotice, and Error providers via AppRuntimeProvider.
 */
import type { ReactElement } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { render, type RenderResult } from '@testing-library/react-native';
import { SafeAreaProvider, type Metrics } from 'react-native-safe-area-context';
import { createLogger, type Logger, type LogStorage } from '@/core/logger';
import { mappedFailure } from '@/core/operations';
import type { LogIncidentRecord } from '@/domain/diagnostics';
import { validateSourcePackages } from '@/domain/capture';
import { ZERO_MINOR } from '@/domain/money';
import { err, ok } from '@/domain/result';
import { IncidentCode, cancelled, validationError, type AppFailure } from '@/domain/errors';
import {
  localDateOf,
  monthKeyFromDate,
  toLocalDate,
  ageInLocalDays,
  ageLabel,
  isBackupStale,
} from '@/domain/dates';
import type { AppDatabase } from '@/db/database';
import type { SettingsService, SettingsView } from '@/services/settings-service';
import type { EntryService } from '@/services/entry-service';
import type { CategoryService } from '@/services/category-service';
import type { BudgetService } from '@/services/budget-service';
import type { ReminderService } from '@/services/reminder-service';
import type { BackupService } from '@/services/backup-service';
import type { CsvService } from '@/services/csv-service';
import {
  buildDiagnosticsSnapshotFromLogs,
  type DiagnosticsService,
} from '@/services/diagnostics-service';
import type { RestoreService } from '@/services/restore-service';
import type { ServiceContainer } from '@/services/app-bootstrap';
import type { CaptureService } from '@/services/capture-service';
import { ThemeProvider } from '@/design/theme';
import { AppRuntimeProvider } from '@/providers/AppProviders';
import type { BootstrapRuntime } from '@/providers/runtime-types';
import type { AppSettings } from '@/providers/bootstrap-context';
import {
  createFakeClock,
  createFakeIdGenerator,
  createFakeMessageCapturePort,
  type FakeClock,
} from '@/testing/platform-fakes';

export const TEST_METRICS: Metrics = {
  frame: { x: 0, y: 0, width: 360, height: 640 },
  insets: { top: 24, left: 0, right: 0, bottom: 16 },
};

/** In-memory rotating log storage for component tests using the real logger. */
export class MemoryLogStorage implements LogStorage {
  readonly files = new Map<number, string>();
  failAppend = false;
  failRead = false;
  failReadIndex: 0 | 1 | 2 | null = null;

  exists(file: 0 | 1 | 2): Promise<boolean> {
    return Promise.resolve(this.files.has(file));
  }

  size(file: 0 | 1 | 2): Promise<number> {
    return Promise.resolve(this.files.get(file)?.length ?? 0);
  }

  append(file: 0 | 1 | 2, text: string): Promise<void> {
    if (this.failAppend) return Promise.reject(new Error('append failed'));
    this.files.set(file, `${this.files.get(file) ?? ''}${text}`);
    return Promise.resolve();
  }

  read(file: 0 | 1 | 2): Promise<string | null> {
    if (this.failRead || this.failReadIndex === file) {
      return Promise.reject(new Error('read failed'));
    }
    return Promise.resolve(this.files.get(file) ?? null);
  }

  rename(from: 0 | 1 | 2, to: 0 | 1 | 2): Promise<void> {
    const content = this.files.get(from);
    if (content === undefined) return Promise.reject(new Error('missing log file'));
    this.files.delete(from);
    this.files.set(to, content);
    return Promise.resolve();
  }

  delete(file: 0 | 1 | 2): Promise<void> {
    this.files.delete(file);
    return Promise.resolve();
  }
}

export function createFakeSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  const base: AppSettings = {
    id: 1,
    themeMode: 'system',
    reminderEnabled: true,
    reminderHour: 21,
    reminderMinute: 0,
    onboardingCompletedAt: null,
    trackingStartedOn: null,
    lastBackupAt: null,
    lastBackupFileName: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const merged: AppSettings = { ...base, ...overrides };
  if (merged.onboardingCompletedAt !== null && merged.trackingStartedOn === null) {
    const trackingStartedOn = toLocalDate('2026-12-17');
    if (trackingStartedOn === null) throw new Error('invalid default test date');
    return { ...merged, trackingStartedOn };
  }
  return merged;
}

export function makeAppFailure(overrides: Partial<AppFailure> = {}): AppFailure {
  const incidentId = overrides.incidentId ?? '11111111-1111-4111-8111-111111111111';
  return {
    kind: 'failure',
    code: overrides.code ?? IncidentCode.REMINDER_SCHEDULE_FAILED,
    operation: overrides.operation ?? 'reminder.reconcile',
    incidentId,
    correlationId: overrides.correlationId ?? '22222222-2222-4222-8222-222222222222',
    summary:
      overrides.summary ??
      'Creating the notification channel or scheduling the daily reminder failed.',
    context: overrides.context ?? {},
    retryable: overrides.retryable ?? false,
  };
}

export interface FakeServiceOverrides {
  readonly settings?: Partial<SettingsService>;
  readonly entries?: Partial<EntryService>;
  readonly categories?: Partial<CategoryService>;
  readonly budgets?: Partial<BudgetService>;
  readonly reminders?: Partial<ReminderService>;
  readonly backup?: Partial<BackupService>;
  readonly csv?: Partial<CsvService>;
  readonly restore?: Partial<RestoreService>;
  readonly diagnostics?: Partial<DiagnosticsService>;
  readonly capture?: Partial<CaptureService>;
}

function backupView(settings: AppSettings, clock: FakeClock): SettingsView['backup'] {
  if (settings.lastBackupAt === null) {
    return {
      lastBackupAt: null,
      lastBackupFileName: null,
      ageDays: null,
      ageLabel: null,
      stale: true,
    };
  }
  const days = ageInLocalDays(settings.lastBackupAt, clock.now(), clock.timeZone());
  return {
    lastBackupAt: settings.lastBackupAt,
    lastBackupFileName: settings.lastBackupFileName,
    ageDays: days,
    ageLabel: ageLabel(days),
    stale: isBackupStale(days),
  };
}

type SettingsThemeMode = SettingsView['settings']['themeMode'];

function isThemeModeValue(value: string): value is SettingsThemeMode {
  return value === 'system' || value === 'light' || value === 'dark';
}

function createFakeServices(
  clock: FakeClock,
  initialSettings: AppSettings,
  overrides: FakeServiceOverrides,
  logger: Logger,
): ServiceContainer {
  let currentSettings = initialSettings;
  const settings: SettingsService = {
    getSettings() {
      return Promise.resolve(
        ok({ settings: currentSettings, backup: backupView(currentSettings, clock) }),
      );
    },
    updateTheme(input) {
      if (!isThemeModeValue(input.themeMode)) {
        return Promise.resolve(err(validationError('input_invalid', { field: 'themeMode' })));
      }
      currentSettings = {
        ...currentSettings,
        themeMode: input.themeMode,
        updatedAt: clock.now().toISOString(),
      };
      return Promise.resolve(ok(currentSettings));
    },
    updateReminder(input) {
      currentSettings = {
        ...currentSettings,
        reminderEnabled: input.reminderEnabled,
        reminderHour: input.reminderHour,
        reminderMinute: input.reminderMinute,
        updatedAt: clock.now().toISOString(),
      };
      return Promise.resolve(ok(currentSettings));
    },
    completeOnboarding(input) {
      const now = clock.now().toISOString();
      currentSettings = {
        ...currentSettings,
        themeMode: isThemeModeValue(input.themeMode) ? input.themeMode : 'system',
        reminderEnabled: input.reminderEnabled,
        reminderHour: input.reminderHour,
        reminderMinute: input.reminderMinute,
        onboardingCompletedAt: now,
        trackingStartedOn: localDateOf(clock.now(), clock.timeZone()),
        updatedAt: now,
      };
      return Promise.resolve(ok(currentSettings));
    },
    updateLastBackupInfo(input) {
      currentSettings = {
        ...currentSettings,
        lastBackupAt: input.lastBackupAt,
        lastBackupFileName: input.lastBackupFileName,
        updatedAt: clock.now().toISOString(),
      };
      return Promise.resolve(ok(currentSettings));
    },
    ...overrides.settings,
  };

  const invalidEntryResult = () => Promise.resolve(err(validationError('input_invalid')));
  const entries: EntryService = {
    createEntry: invalidEntryResult,
    updateEntry: invalidEntryResult,
    deleteEntry: invalidEntryResult,
    getEntry() {
      return Promise.resolve(ok(null));
    },
    getTodayView() {
      return Promise.resolve(
        ok({
          localDate: localDateOf(clock.now(), clock.timeZone()),
          entries: [],
          totals: { spent: ZERO_MINOR, received: ZERO_MINOR },
        }),
      );
    },
    getHistoryView: invalidEntryResult,
    ...overrides.entries,
  };

  const invalidCategoryResult = () => Promise.resolve(err(validationError('input_invalid')));
  const categories: CategoryService = {
    listCategories() {
      return Promise.resolve(ok([]));
    },
    listRecent() {
      return Promise.resolve(ok([]));
    },
    getCategory() {
      return Promise.resolve(ok(null));
    },
    createCategory: invalidCategoryResult,
    updateCategory: invalidCategoryResult,
    archiveCategory: invalidCategoryResult,
    restoreCategory: invalidCategoryResult,
    deleteCategory: invalidCategoryResult,
    getReferenceCounts() {
      return Promise.resolve(ok({ entries: 0, budgetVersions: 0 }));
    },
    canDelete() {
      return Promise.resolve(ok(true));
    },
    ...overrides.categories,
  };

  const invalidBudgetResult = () => Promise.resolve(err(validationError('input_invalid')));
  const budgets: BudgetService = {
    getThisMonthView() {
      const now = clock.now();
      const localDate = localDateOf(now, clock.timeZone());
      return Promise.resolve(
        ok({
          localDate,
          monthKey: monthKeyFromDate(localDate),
          overallSpent: ZERO_MINOR,
          overall: null,
          categoryRows: [],
          categorySum: ZERO_MINOR,
          categorySumOverBy: null,
          activeExpenseCategories: [],
          availableCategoryOptions: [],
          hasAnyBudget: false,
        }),
      );
    },
    getBudgetEditorView: invalidBudgetResult,
    getBudgetHistoryView: invalidBudgetResult,
    setBudget: invalidBudgetResult,
    removeBudget: invalidBudgetResult,
    ...overrides.budgets,
  };

  const reminders: ReminderService = {
    reconcileReminder() {
      return Promise.resolve(ok({ kind: 'off' }));
    },
    getReminderState() {
      return Promise.resolve(ok({ kind: 'off' }));
    },
    openNotificationSettings() {
      return Promise.resolve(ok(undefined));
    },
    handleNotificationResponse() {
      return Promise.resolve(ok({ action: 'none' }));
    },
    consumeInitialNotificationResponse() {
      return Promise.resolve(ok({ action: 'none' }));
    },
    subscribeToNotificationResponses() {
      return Promise.resolve(ok({ remove: () => undefined }));
    },
    ...overrides.reminders,
  };

  const backup: BackupService = {
    async exportBackup() {
      const now = clock.now();
      const nowUtc = now.toISOString();
      const generatedName = `pharsi-backup-${nowUtc.replace(/[-:TZ.]/g, '').slice(0, 14)}.json`;
      currentSettings = {
        ...currentSettings,
        lastBackupAt: nowUtc,
        lastBackupFileName: generatedName,
        updatedAt: nowUtc,
      };
      return Promise.resolve(
        ok({ outcome: 'saved' as const, fileName: generatedName, savedAt: nowUtc }),
      );
    },
    ...overrides.backup,
  };

  const csv: CsvService = {
    exportCsv() {
      return Promise.resolve(ok({ fileName: 'pharsi-entries-20300101-154500.csv' }));
    },
    ...overrides.csv,
  };

  const restore: RestoreService = {
    pickAndValidateBackup() {
      return Promise.resolve(err(cancelled()));
    },
    prepareRestoreFromPickedFile() {
      return Promise.resolve(err(cancelled()));
    },
    applyRestore() {
      return Promise.resolve({
        outcome: 'failed',
        failure: makeAppFailure({ code: IncidentCode.UNEXPECTED_ERROR }),
        recovery: { kind: 'unchanged' },
      });
    },
    ...overrides.restore,
  };

  const diagnostics: DiagnosticsService = {
    async listIncidents() {
      const logs = await logger.readLogs();
      return ok(buildDiagnosticsSnapshotFromLogs(logs));
    },
    exportDiagnostics() {
      return Promise.resolve(
        ok({
          outcome: 'saved' as const,
          fileName: 'pharsi-diagnostics-20261217-210000.json',
        }),
      );
    },
    ...overrides.diagnostics,
  };

  const capturePort = createFakeMessageCapturePort();
  let captureConfig: { sourcePackages: readonly string[] } = { sourcePackages: [] };
  const capture: CaptureService = {
    getSettingsView() {
      try {
        const status = capturePort.getStatus();
        return Promise.resolve(
          ok({
            config: { sourcePackages: [...captureConfig.sourcePackages] },
            notificationAccessGranted: status.notificationAccessGranted,
            pharsiNotificationsEnabled: status.notificationsEnabled,
            ownPermissionStatus: 'granted' as const,
          }),
        );
      } catch (_error) {
        return Promise.resolve(
          err(
            mappedFailure(IncidentCode.CAPTURE_STATUS_CHECK_FAILED, {
              phase: 'capture',
              step: 'read_config',
              reason: 'unavailable',
            }),
          ),
        );
      }
    },
    saveWatchedApps(input) {
      const validated = validateSourcePackages(input.packageNames);
      if (!validated.ok) return Promise.resolve(err(validated.error));
      captureConfig = { sourcePackages: validated.value };
      try {
        capturePort.syncConfig({ sourcePackages: validated.value });
      } catch (_error) {
        return Promise.resolve(
          err(
            mappedFailure(IncidentCode.CAPTURE_SYNC_FAILED, {
              phase: 'capture',
              step: 'config_sync',
              reason: 'unavailable',
            }),
          ),
        );
      }
      return Promise.resolve(ok({ sourcePackages: [...captureConfig.sourcePackages] }));
    },
    syncConfig() {
      try {
        capturePort.syncConfig({ sourcePackages: captureConfig.sourcePackages });
      } catch (_error) {
        return Promise.resolve(
          err(
            mappedFailure(IncidentCode.CAPTURE_SYNC_FAILED, {
              phase: 'capture',
              step: 'config_sync',
              reason: 'unavailable',
            }),
          ),
        );
      }
      return Promise.resolve(ok({ sourcePackages: [...captureConfig.sourcePackages] }));
    },
    async listInstalledApps() {
      try {
        return ok(await capturePort.listInstalledApps());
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
    async getAppIcon(packageName) {
      try {
        return ok(await capturePort.getAppIcon(packageName));
      } catch (_error) {
        return ok(null);
      }
    },
    takeCapture(id) {
      try {
        const candidate = capturePort.takeCapture(id);
        if (candidate === null) return Promise.resolve(ok(null));
        const occurredOn = toLocalDate(candidate.occurredOn);
        if (occurredOn === null) {
          return Promise.resolve(
            err(
              mappedFailure(IncidentCode.CAPTURE_READ_FAILED, {
                phase: 'capture',
                step: 'take_capture',
                reason: 'invalid_settings',
              }),
            ),
          );
        }
        return Promise.resolve(
          ok({
            id: candidate.id,
            sourcePackage: candidate.sourcePackage,
            sourceAppLabel: candidate.sourceAppLabel,
            kind: candidate.kind,
            amountMinor: candidate.amountMinor,
            occurredOn,
            capturedAt: candidate.capturedAt,
          }),
        );
      } catch (_error) {
        return Promise.resolve(
          err(
            mappedFailure(IncidentCode.CAPTURE_READ_FAILED, {
              phase: 'capture',
              step: 'take_capture',
              reason: 'unavailable',
            }),
          ),
        );
      }
    },
    consumeServiceFailures() {
      try {
        const health = capturePort.consumeServiceFailures();
        if (health.failures > 0) {
          const safeStep =
            health.lastStep === null
              ? 'parse_notification'
              : health.lastStep === 'config_read'
                ? 'read_config'
                : health.lastStep;
          return Promise.resolve(
            err(
              mappedFailure(IncidentCode.CAPTURE_SERVICE_FAILED, {
                phase: 'capture',
                step: safeStep,
                reason: health.lastReason ?? 'unknown',
              }),
            ),
          );
        }
        return Promise.resolve(ok({ failures: 0 }));
      } catch (_error) {
        return Promise.resolve(
          err(
            mappedFailure(IncidentCode.CAPTURE_SERVICE_FAILED, {
              phase: 'capture',
              step: 'consume_service_health',
              reason: 'os_error',
            }),
          ),
        );
      }
    },
    ...overrides.capture,
  };

  return {
    database: {} as unknown as AppDatabase,
    settings,
    entries,
    categories,
    budgets,
    reminders,
    backup,
    csv,
    restore,
    diagnostics,
    capture,
  };
}

export interface FakeRuntimeHarness {
  readonly runtime: BootstrapRuntime;
  readonly clock: FakeClock;
  readonly ids: ReturnType<typeof createFakeIdGenerator>;
  readonly logger: Logger;
  readonly storage: MemoryLogStorage;
  readonly services: ServiceContainer;
  readonly settings: AppSettings;
}

export interface FakeRuntimeOptions {
  readonly clock?: FakeClock;
  readonly settings?: Partial<AppSettings>;
  readonly overrides?: FakeServiceOverrides;
  readonly appVersion?: string;
  readonly buildNumber?: number;
}

export function createFakeRuntime(options: FakeRuntimeOptions = {}): FakeRuntimeHarness {
  const clock = options.clock ?? createFakeClock();
  const ids = createFakeIdGenerator();
  const settings = createFakeSettings(options.settings);
  const storage = new MemoryLogStorage();
  let degradedIncident: LogIncidentRecord | null = null;
  const degradedListeners = new Set<(incident: LogIncidentRecord) => void>();
  const logger = createLogger({
    storage,
    now: () => clock.now(),
    newId: () => ids.newId(),
    appVersion: options.appVersion ?? '1.0.0',
    buildNumber: options.buildNumber ?? 1,
    androidApiLevel: 35,
    onFirstDegraded: (incident) => {
      degradedIncident = incident;
      for (const listener of [...degradedListeners]) listener(incident);
    },
  });
  const services = createFakeServices(clock, settings, options.overrides ?? {}, logger);
  const runtime: BootstrapRuntime = {
    container: services,
    logger,
    clock,
    ids,
    settings,
    appInfo: { appVersion: options.appVersion ?? '1.0.0', buildNumber: options.buildNumber ?? 1 },
    logDegraded: false,
    getLogDegradedIncident: () => degradedIncident,
    subscribeLogDegraded: (listener) => {
      degradedListeners.add(listener);
      return () => {
        degradedListeners.delete(listener);
      };
    },
  };
  return { runtime, clock, ids, logger, storage, services, settings };
}

export interface RenderWithProvidersOptions extends FakeRuntimeOptions {
  readonly runtime?: BootstrapRuntime;
  readonly harness?: FakeRuntimeHarness;
  readonly fontsLoaded?: boolean;
  readonly onOpenDiagnostics?: () => void;
}

export interface RenderWithProvidersResult extends RenderResult {
  readonly harness: FakeRuntimeHarness;
}

export async function renderWithProviders(
  ui: ReactElement,
  options: RenderWithProvidersOptions = {},
): Promise<RenderWithProvidersResult> {
  const harness =
    options.harness ??
    (options.runtime !== undefined
      ? { ...createFakeRuntime(options), runtime: options.runtime }
      : createFakeRuntime(options));
  const runtime = options.runtime ?? harness.runtime;
  const result = await render(
    <SafeAreaProvider initialMetrics={TEST_METRICS}>
      <AppRuntimeProvider
        runtime={runtime}
        fontsLoaded={options.fontsLoaded ?? true}
        {...(options.onOpenDiagnostics !== undefined
          ? { onOpenDiagnostics: options.onOpenDiagnostics }
          : {})}
      >
        {ui}
      </AppRuntimeProvider>
    </SafeAreaProvider>,
  );
  return { ...result, harness };
}

/** Flatten a rendered host element's style without unsafe any access. */
export function styleOf(instance: unknown): Record<string, unknown> {
  const typed = instance as { readonly props?: { readonly style?: unknown } };
  const flattened = StyleSheet.flatten(typed.props?.style as StyleProp<ViewStyle> | undefined);
  return (flattened ?? {}) as unknown as Record<string, unknown>;
}

export async function renderThemed(
  ui: ReactElement,
  preference: 'light' | 'dark' | 'system' = 'light',
): Promise<RenderResult> {
  return render(
    <SafeAreaProvider initialMetrics={TEST_METRICS}>
      <ThemeProvider preference={preference}>{ui}</ThemeProvider>
    </SafeAreaProvider>,
  );
}

export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

export function createDeferred<T>(): Deferred<T> {
  let resolveFn: (value: T) => void = () => undefined;
  let rejectFn: (error: unknown) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
}
