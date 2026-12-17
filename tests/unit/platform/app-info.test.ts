import { UNKNOWN_INFO, createAppInfo } from '@/platform/app-info';

interface MockApplicationState {
  nativeApplicationVersion: string | null;
  nativeBuildVersion: string | null;
  applicationName: string | null;
  applicationId: string | null;
  throwOnRead: boolean;
}

interface MockConstantsState {
  expoConfig: Record<string, unknown> | null;
  throwOnRead: boolean;
}

interface MockPlatformState {
  constants: Record<string, unknown>;
  throwOnRead: boolean;
}

const mockApplicationState: MockApplicationState = {
  nativeApplicationVersion: '1.2.3',
  nativeBuildVersion: '42',
  applicationName: 'Pharsi',
  applicationId: 'com.pharsi.app',
  throwOnRead: false,
};

const mockConstantsState: MockConstantsState = {
  expoConfig: {
    name: 'Pharsi',
    version: '1.2.3',
    sdkVersion: '58.0.0',
    android: { package: 'com.pharsi.app', versionCode: 42 },
  },
  throwOnRead: false,
};

const mockPlatformState: MockPlatformState = {
  constants: {
    Release: '15',
    Version: 35,
    Manufacturer: 'Google',
    Model: 'sdk_gphone64_x86_64',
    reactNativeVersion: { major: 0, minor: 88, patch: 2, prerelease: undefined },
    Serial: 'SHOULD_NOT_READ',
    Fingerprint: 'SHOULD_NOT_READ',
  },
  throwOnRead: false,
};

jest.mock('expo-application', () => ({
  get nativeApplicationVersion(): string | null {
    if (mockApplicationState.throwOnRead) throw new Error('application read failed');
    return mockApplicationState.nativeApplicationVersion;
  },
  get nativeBuildVersion(): string | null {
    if (mockApplicationState.throwOnRead) throw new Error('application read failed');
    return mockApplicationState.nativeBuildVersion;
  },
  get applicationName(): string | null {
    if (mockApplicationState.throwOnRead) throw new Error('application read failed');
    return mockApplicationState.applicationName;
  },
  get applicationId(): string | null {
    if (mockApplicationState.throwOnRead) throw new Error('application read failed');
    return mockApplicationState.applicationId;
  },
}));

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    get expoConfig(): Record<string, unknown> | null {
      if (mockConstantsState.throwOnRead) throw new Error('constants read failed');
      return mockConstantsState.expoConfig;
    },
  },
}));

jest.mock('react-native', () => ({
  Platform: {
    get constants(): Record<string, unknown> {
      if (mockPlatformState.throwOnRead) throw new Error('platform read failed');
      return mockPlatformState.constants;
    },
  },
}));

describe('platform app info', () => {
  beforeEach(() => {
    mockApplicationState.nativeApplicationVersion = '1.2.3';
    mockApplicationState.nativeBuildVersion = '42';
    mockApplicationState.applicationName = 'Pharsi';
    mockApplicationState.applicationId = 'com.pharsi.app';
    mockApplicationState.throwOnRead = false;
    mockConstantsState.expoConfig = {
      name: 'Pharsi',
      version: '1.2.3',
      sdkVersion: '58.0.0',
      android: { package: 'com.pharsi.app', versionCode: 42 },
    };
    mockConstantsState.throwOnRead = false;
    mockPlatformState.constants = {
      Release: '15',
      Version: 35,
      Manufacturer: 'Google',
      Model: 'sdk_gphone64_x86_64',
      reactNativeVersion: { major: 0, minor: 88, patch: 2, prerelease: undefined },
      Serial: 'SHOULD_NOT_READ',
      Fingerprint: 'SHOULD_NOT_READ',
    };
    mockPlatformState.throwOnRead = false;
  });

  it('reads app, device, and runtime metadata with no unique identifiers', () => {
    const snapshot = createAppInfo().get();
    expect(snapshot).toEqual({
      appName: 'Pharsi',
      appVersion: '1.2.3',
      buildNumber: 42,
      packageName: 'com.pharsi.app',
      osVersion: '15',
      apiLevel: 35,
      manufacturer: 'Google',
      model: 'sdk_gphone64_x86_64',
      expoSdk: '58.0.0',
      reactNative: '0.88.2',
    });
    expect(Object.keys(snapshot).sort()).toEqual([
      'apiLevel',
      'appName',
      'appVersion',
      'buildNumber',
      'expoSdk',
      'manufacturer',
      'model',
      'osVersion',
      'packageName',
      'reactNative',
    ]);
    expect(JSON.stringify(snapshot)).not.toContain('SHOULD_NOT_READ');
  });

  it('falls back to expo config and then safe unknown values', () => {
    mockApplicationState.nativeApplicationVersion = null;
    mockApplicationState.nativeBuildVersion = null;
    mockApplicationState.applicationName = null;
    mockApplicationState.applicationId = null;
    mockConstantsState.expoConfig = {
      name: 'Pharsi',
      version: '2.0.0',
      android: { package: 'com.pharsi.app', versionCode: 7 },
    };
    let snapshot = createAppInfo().get();
    expect(snapshot.appVersion).toBe('2.0.0');
    expect(snapshot.buildNumber).toBe(7);
    expect(snapshot.packageName).toBe('com.pharsi.app');
    expect(snapshot.expoSdk).toBe(UNKNOWN_INFO);

    mockConstantsState.expoConfig = null;
    mockPlatformState.constants = {};
    snapshot = createAppInfo().get();
    expect(snapshot).toEqual({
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
    });
  });

  it('sanitizes control characters and caps device strings at 80 characters', () => {
    mockPlatformState.constants = {
      Release: '15\n',
      Version: '35',
      Manufacturer: `Google\u0000${'A'.repeat(120)}`,
      Model: '  Pixel\n  6  ',
      reactNativeVersion: { major: 0, minor: 88, patch: 'bad' },
    };
    const snapshot = createAppInfo().get();
    expect(snapshot.osVersion).toBe('15');
    expect(snapshot.apiLevel).toBe(35);
    expect(snapshot.model).toBe('Pixel  6');
    expect(snapshot.manufacturer).toHaveLength(80);
    expect(snapshot.manufacturer).not.toContain('\u0000');
  });

  it('never throws when Expo metadata modules throw and returns unknown values', () => {
    mockApplicationState.throwOnRead = true;
    mockConstantsState.throwOnRead = true;
    mockPlatformState.throwOnRead = true;
    const appInfo = createAppInfo();
    expect(() => appInfo.get()).not.toThrow();
    const snapshot = appInfo.get();
    expect(snapshot.appVersion).toBe(UNKNOWN_INFO);
    expect(snapshot.buildNumber).toBe(0);
    expect(snapshot.apiLevel).toBe(0);
    expect(snapshot.reactNative).toBe(UNKNOWN_INFO);
  });

  it('rejects unsafe package names and non-integer build numbers', () => {
    mockApplicationState.applicationId = 'bad package/name';
    mockApplicationState.nativeBuildVersion = 'v12';
    mockConstantsState.expoConfig = { android: { versionCode: 'bad' } };
    mockPlatformState.constants = { Version: -3, Manufacturer: 42 };
    const snapshot = createAppInfo().get();
    expect(snapshot.packageName).toBe(UNKNOWN_INFO);
    expect(snapshot.buildNumber).toBe(0);
    expect(snapshot.apiLevel).toBe(0);
    expect(snapshot.manufacturer).toBe(UNKNOWN_INFO);
  });
});
