/**
 * Message capture platform port (capture spec §1.3; architecture spec §5.1,
 * §6.1).
 *
 * Wraps the local Expo native module `PharsiMessageCapture`. This is the only
 * app module that loads the native module; services, providers, and tests
 * depend on the `MessageCapturePort` interface instead. The adapter forwards
 * calls directly: synchronous native failures throw and asynchronous native
 * failures reject, so the capture service can map them to safe incidents.
 * No network calls and no logging live here.
 */
import { requireNativeModule } from 'expo';

export interface CaptureNativeStatus {
  readonly notificationAccessGranted: boolean;
  readonly notificationsEnabled: boolean;
}

export interface InstalledAppInfo {
  readonly packageName: string;
  readonly label: string;
}

export interface CaptureNativeConfig {
  readonly sourcePackages: readonly string[];
}

export type CaptureHealthStep =
  'parse_notification' | 'store_pending' | 'post_notification' | 'config_read';

export type CaptureHealthReason = 'os_error' | 'unavailable' | 'constraint' | 'unknown';

export interface PendingCaptureCandidate {
  readonly id: string;
  readonly sourcePackage: string;
  readonly sourceAppLabel: string;
  readonly kind: 'expense' | 'income';
  readonly amountMinor: number;
  readonly occurredOn: string;
  readonly capturedAt: number;
}

export interface CaptureServiceHealth {
  readonly failures: number;
  readonly lastStep: CaptureHealthStep | null;
  readonly lastReason: CaptureHealthReason | null;
}

export interface MessageCapturePort {
  getStatus(): CaptureNativeStatus;
  openNotificationAccessSettings(): void;
  openAppNotificationSettings(packageName: string): void;
  listInstalledApps(): Promise<readonly InstalledAppInfo[]>;
  getAppIcon(packageName: string): Promise<string | null>;
  syncConfig(config: CaptureNativeConfig): void;
  takeCapture(id: string): PendingCaptureCandidate | null;
  consumeServiceFailures(): CaptureServiceHealth;
}

interface NativeMessageCaptureModule {
  getStatus(): CaptureNativeStatus;
  openNotificationAccessSettings(): void;
  openAppNotificationSettings(packageName: string): void;
  listInstalledApps(): Promise<readonly InstalledAppInfo[]>;
  getAppIcon(packageName: string): Promise<string | null>;
  syncConfig(sourcePackages: readonly string[]): void;
  takeCapture(id: string): PendingCaptureCandidate | null;
  consumeServiceFailures(): CaptureServiceHealth;
}

const nativeModule = requireNativeModule<NativeMessageCaptureModule>('PharsiMessageCapture');

/** Production capture port bound to the PharsiMessageCapture native module. */
export const messageCapture: MessageCapturePort = {
  getStatus(): CaptureNativeStatus {
    return nativeModule.getStatus();
  },

  openNotificationAccessSettings(): void {
    nativeModule.openNotificationAccessSettings();
  },

  openAppNotificationSettings(packageName: string): void {
    nativeModule.openAppNotificationSettings(packageName);
  },

  listInstalledApps(): Promise<readonly InstalledAppInfo[]> {
    return nativeModule.listInstalledApps();
  },

  getAppIcon(packageName: string): Promise<string | null> {
    return nativeModule.getAppIcon(packageName);
  },

  syncConfig(config: CaptureNativeConfig): void {
    nativeModule.syncConfig(config.sourcePackages);
  },

  takeCapture(id: string): PendingCaptureCandidate | null {
    return nativeModule.takeCapture(id);
  },

  consumeServiceFailures(): CaptureServiceHealth {
    return nativeModule.consumeServiceFailures();
  },
};
