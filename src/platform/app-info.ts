/**
 * App and device metadata for diagnostics and About (diagnostics spec §9,
 * architecture spec §6). Reads only non-identifying build/device values; it
 * never calls `expo-application` unique-ID APIs. Every field has a safe
 * "unknown"/0 fallback and the adapter never throws.
 */
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import type { AppInfo, AppInfoSnapshot } from '@/platform/contracts';

export const UNKNOWN_INFO = 'unknown';
const MAX_GENERAL_LENGTH = 120;
const MAX_DEVICE_LENGTH = 80;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function tryRead(reader: () => unknown): unknown {
  try {
    return reader();
  } catch (_error) {
    return undefined;
  }
}

function sanitizeInfoString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return UNKNOWN_INFO;
  const cleaned = value.replace(/[\u0000-\u001F\u007F-\u009F]/gu, '').trim();
  if (cleaned.length === 0) return UNKNOWN_INFO;
  return cleaned.slice(0, maxLength);
}

function sanitizePackageName(value: unknown): string {
  if (typeof value !== 'string') return UNKNOWN_INFO;
  const cleaned = value.trim();
  if (cleaned.length === 0 || cleaned.length > MAX_GENERAL_LENGTH) {
    return cleaned.length > MAX_GENERAL_LENGTH
      ? cleaned.slice(0, MAX_GENERAL_LENGTH)
      : UNKNOWN_INFO;
  }
  return /^[A-Za-z0-9_.-]+$/.test(cleaned) ? cleaned : UNKNOWN_INFO;
}

function readBuildNumber(applicationBuild: unknown, configBuild: unknown): number {
  const candidates: unknown[] = [applicationBuild, configBuild];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate >= 0) {
      return candidate;
    }
    if (typeof candidate === 'string' && /^\d{1,9}$/.test(candidate.trim())) {
      const parsed = Number(candidate.trim());
      if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
    }
  }
  return 0;
}

function readApiLevel(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d{1,5}$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
  }
  return 0;
}

function formatReactNativeVersion(value: unknown): string {
  if (!isRecord(value)) return UNKNOWN_INFO;
  const major = value.major;
  const minor = value.minor;
  const patch = value.patch;
  if (
    typeof major === 'number' &&
    typeof minor === 'number' &&
    typeof patch === 'number' &&
    Number.isSafeInteger(major) &&
    Number.isSafeInteger(minor) &&
    Number.isSafeInteger(patch)
  ) {
    return `${String(major)}.${String(minor)}.${String(patch)}`;
  }
  return UNKNOWN_INFO;
}

function readSnapshot(): AppInfoSnapshot {
  const config = tryRead(() => Constants.expoConfig);
  const configRecord = isRecord(config) ? config : {};
  const androidConfig = isRecord(configRecord.android) ? configRecord.android : {};
  const platformConstants = tryRead(() => Platform.constants);
  const constantsRecord = isRecord(platformConstants) ? platformConstants : {};

  const appVersion = sanitizeInfoString(
    tryRead(() => Application.nativeApplicationVersion) ?? configRecord.version,
    MAX_GENERAL_LENGTH,
  );
  const appName = sanitizeInfoString(
    tryRead(() => Application.applicationName) ?? configRecord.name,
    MAX_GENERAL_LENGTH,
  );
  const packageName = sanitizePackageName(
    tryRead(() => Application.applicationId) ?? androidConfig.package,
  );
  const buildNumber = readBuildNumber(
    tryRead(() => Application.nativeBuildVersion),
    androidConfig.versionCode,
  );
  const expoSdkRaw = configRecord.sdkVersion;
  const expoSdk =
    typeof expoSdkRaw === 'string' && expoSdkRaw.trim().length > 0
      ? sanitizeInfoString(expoSdkRaw, MAX_GENERAL_LENGTH)
      : UNKNOWN_INFO;

  return {
    appName,
    appVersion,
    buildNumber,
    packageName,
    osVersion: sanitizeInfoString(constantsRecord.Release, MAX_GENERAL_LENGTH),
    apiLevel: readApiLevel(constantsRecord.Version),
    manufacturer: sanitizeInfoString(constantsRecord.Manufacturer, MAX_DEVICE_LENGTH),
    model: sanitizeInfoString(constantsRecord.Model, MAX_DEVICE_LENGTH),
    expoSdk,
    reactNative: formatReactNativeVersion(constantsRecord.reactNativeVersion),
  };
}

function unknownSnapshot(): AppInfoSnapshot {
  return {
    appName: UNKNOWN_INFO,
    appVersion: UNKNOWN_INFO,
    buildNumber: 0,
    packageName: UNKNOWN_INFO,
    osVersion: UNKNOWN_INFO,
    apiLevel: 0,
    manufacturer: UNKNOWN_INFO,
    model: UNKNOWN_INFO,
    expoSdk: UNKNOWN_INFO,
    reactNative: UNKNOWN_INFO,
  };
}

/**
 * Create the AppInfo adapter. `get()` always returns a complete safe snapshot,
 * even when Expo metadata modules fail.
 */
export function createAppInfo(): AppInfo {
  return {
    get: (): AppInfoSnapshot => {
      try {
        return readSnapshot();
      } catch (_error) {
        return unknownSnapshot();
      }
    },
  };
}

export const systemAppInfo: AppInfo = createAppInfo();
