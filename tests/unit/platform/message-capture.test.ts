import { messageCapture } from '@/platform/message-capture';
import type { CaptureServiceHealth, PendingCaptureCandidate } from '@/platform/message-capture';

const mockGetStatus = jest.fn<unknown, []>();
const mockOpenNotificationAccessSettings = jest.fn<undefined, []>();
const mockOpenAppNotificationSettings = jest.fn<undefined, [string]>();
const mockListInstalledApps = jest.fn<
  Promise<readonly { packageName: string; label: string }[]>,
  []
>();
const mockGetAppIcon = jest.fn<Promise<string | null>, [string]>();
const mockSyncConfig = jest.fn<undefined, [{ readonly sourcePackages: readonly string[] }]>();
const mockTakeCapture = jest.fn<PendingCaptureCandidate | null, [string]>();
const mockConsumeServiceFailures = jest.fn<CaptureServiceHealth, []>();

jest.mock('expo', () => ({
  requireNativeModule: (name: string) => {
    if (name !== 'PharsiMessageCapture') throw new Error(`Unexpected module: ${name}`);
    return {
      getStatus: () => mockGetStatus(),
      openNotificationAccessSettings: () => {
        mockOpenNotificationAccessSettings();
      },
      openAppNotificationSettings: (packageName: string) => {
        mockOpenAppNotificationSettings(packageName);
      },
      listInstalledApps: () => mockListInstalledApps(),
      getAppIcon: (packageName: string) => mockGetAppIcon(packageName),
      syncConfig: (config: { readonly sourcePackages: readonly string[] }) => {
        mockSyncConfig(config);
      },
      takeCapture: (id: string) => mockTakeCapture(id),
      consumeServiceFailures: () => mockConsumeServiceFailures(),
    };
  },
}));

describe('messageCapture platform adapter', () => {
  beforeEach(() => {
    mockGetStatus.mockReset();
    mockOpenNotificationAccessSettings.mockReset();
    mockOpenAppNotificationSettings.mockReset();
    mockListInstalledApps.mockReset();
    mockGetAppIcon.mockReset();
    mockSyncConfig.mockReset();
    mockTakeCapture.mockReset();
    mockConsumeServiceFailures.mockReset();
  });

  it('forwards every port call to the PharsiMessageCapture native module', async () => {
    const status = { notificationAccessGranted: true, notificationsEnabled: false };
    const apps = [{ packageName: 'com.example.bank', label: 'Example Bank' }];
    const candidate: PendingCaptureCandidate = {
      id: 'cap-1',
      sourcePackage: 'com.example.bank',
      sourceAppLabel: 'Example Bank',
      kind: 'expense',
      amountMinor: 125_000,
      occurredOn: '2026-12-21',
      capturedAt: 1_797_000_000_000,
    };
    const health: CaptureServiceHealth = {
      failures: 2,
      lastStep: 'store_pending',
      lastReason: 'constraint',
    };
    mockGetStatus.mockReturnValue(status);
    mockListInstalledApps.mockResolvedValue(apps);
    mockGetAppIcon.mockResolvedValue('base64-png');
    mockTakeCapture.mockReturnValue(candidate);
    mockConsumeServiceFailures.mockReturnValue(health);

    expect(messageCapture.getStatus()).toBe(status);
    messageCapture.openNotificationAccessSettings();
    messageCapture.openAppNotificationSettings('com.example.bank');
    await expect(messageCapture.listInstalledApps()).resolves.toBe(apps);
    await expect(messageCapture.getAppIcon('com.example.bank')).resolves.toBe('base64-png');
    messageCapture.syncConfig({ sourcePackages: ['com.example.bank'] });
    expect(messageCapture.takeCapture('cap-1')).toBe(candidate);
    expect(messageCapture.consumeServiceFailures()).toBe(health);

    expect(mockGetStatus).toHaveBeenCalledTimes(1);
    expect(mockOpenNotificationAccessSettings).toHaveBeenCalledTimes(1);
    expect(mockOpenAppNotificationSettings).toHaveBeenCalledWith('com.example.bank');
    expect(mockListInstalledApps).toHaveBeenCalledTimes(1);
    expect(mockGetAppIcon).toHaveBeenCalledWith('com.example.bank');
    expect(mockSyncConfig).toHaveBeenCalledWith({ sourcePackages: ['com.example.bank'] });
    expect(mockTakeCapture).toHaveBeenCalledWith('cap-1');
    expect(mockConsumeServiceFailures).toHaveBeenCalledTimes(1);
  });

  it('propagates synchronous throws and async rejections from native calls', async () => {
    const boom = new Error('native failure');
    mockGetStatus.mockImplementation(() => {
      throw boom;
    });
    mockOpenNotificationAccessSettings.mockImplementation(() => {
      throw boom;
    });
    mockOpenAppNotificationSettings.mockImplementation(() => {
      throw boom;
    });
    mockSyncConfig.mockImplementation(() => {
      throw boom;
    });
    mockTakeCapture.mockImplementation(() => {
      throw boom;
    });
    mockConsumeServiceFailures.mockImplementation(() => {
      throw boom;
    });
    mockListInstalledApps.mockRejectedValue(boom);
    mockGetAppIcon.mockRejectedValue(boom);

    expect(() => messageCapture.getStatus()).toThrow(boom);
    expect(() => {
      messageCapture.openNotificationAccessSettings();
    }).toThrow(boom);
    expect(() => {
      messageCapture.openAppNotificationSettings('com.example.bank');
    }).toThrow(boom);
    expect(() => {
      messageCapture.syncConfig({ sourcePackages: [] });
    }).toThrow(boom);
    expect(() => messageCapture.takeCapture('cap-1')).toThrow(boom);
    expect(() => messageCapture.consumeServiceFailures()).toThrow(boom);
    await expect(messageCapture.listInstalledApps()).rejects.toBe(boom);
    await expect(messageCapture.getAppIcon('com.example.bank')).rejects.toBe(boom);
  });
});
