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

interface PharsiMessageCaptureNativeModule {
  getStatus(): CaptureNativeStatus;
  openNotificationAccessSettings(): void;
  openAppNotificationSettings(packageName: string): void;
  listInstalledApps(): Promise<InstalledAppInfo[]>;
  getAppIcon(packageName: string): Promise<string | null>;
  syncConfig(sourcePackages: readonly string[]): void;
  takeCapture(id: string): PendingCaptureCandidate | null;
  consumeServiceFailures(): CaptureServiceHealth;
}

const nativeModule = requireNativeModule<PharsiMessageCaptureNativeModule>('PharsiMessageCapture');

export function getStatus(): CaptureNativeStatus {
  return nativeModule.getStatus();
}

export function openNotificationAccessSettings(): void {
  nativeModule.openNotificationAccessSettings();
}

export function openAppNotificationSettings(packageName: string): void {
  nativeModule.openAppNotificationSettings(packageName);
}

export function listInstalledApps(): Promise<InstalledAppInfo[]> {
  return nativeModule.listInstalledApps();
}

export function getAppIcon(packageName: string): Promise<string | null> {
  return nativeModule.getAppIcon(packageName);
}

export function syncConfig(config: CaptureNativeConfig): void {
  nativeModule.syncConfig(config.sourcePackages);
}

export function takeCapture(id: string): PendingCaptureCandidate | null {
  return nativeModule.takeCapture(id);
}

export function consumeServiceFailures(): CaptureServiceHealth {
  return nativeModule.consumeServiceFailures();
}

export default nativeModule;
