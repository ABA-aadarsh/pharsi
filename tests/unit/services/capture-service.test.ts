import { getCaptureConfig, replaceCaptureSources } from '@/db/repositories/capture-repo';
import { sanitizeContext } from '@/domain/diagnostics';
import { IncidentCode } from '@/domain/errors';
import { createCaptureService, type CaptureService } from '@/services/capture-service';
import type {
  CaptureNativeStatus,
  CaptureServiceHealth,
  MessageCapturePort,
  PendingCaptureCandidate,
} from '@/platform/message-capture';
import {
  createServiceEnv,
  serviceFailure,
  serviceValidation,
  type ServiceTestEnvironment,
} from '../../data/services/helpers';

const NOW_UTC = '2030-01-01T10:00:00.000Z';

const VALID_CANDIDATE: PendingCaptureCandidate = {
  id: 'cap-1',
  sourcePackage: 'com.example.bank',
  sourceAppLabel: 'Example Bank',
  kind: 'expense',
  amountMinor: 125_000,
  occurredOn: '2026-12-21',
  capturedAt: 1_797_000_000_000,
};

async function seedConfig(env: ServiceTestEnvironment, packages: readonly string[]): Promise<void> {
  const result = await replaceCaptureSources(env.db, { packages, nowUtc: NOW_UTC });
  if (!result.ok) throw new Error(`expected capture source seed: ${result.error.kind}`);
}

function serviceWithPort(env: ServiceTestEnvironment, port: MessageCapturePort): CaptureService {
  return createCaptureService({
    db: env.db,
    clock: env.clock,
    ids: env.ids,
    logger: env.logger,
    port,
    notifications: env.scheduler,
  });
}

function withPortOverrides(
  env: ServiceTestEnvironment,
  overrides: Partial<MessageCapturePort>,
): MessageCapturePort {
  return { ...env.messageCapture, ...overrides };
}

describe('capture service (data, sql.js + fake port)', () => {
  let env: ServiceTestEnvironment;

  beforeEach(async () => {
    env = await createServiceEnv();
  });

  afterEach(() => {
    env.close();
  });

  describe('getSettingsView', () => {
    it('returns sorted config, native status, and own permission status with passed source/trigger', async () => {
      await seedConfig(env, ['com.example.wallet', 'com.example.bank']);
      env.messageCapture.setStatus({
        notificationAccessGranted: false,
        notificationsEnabled: true,
      });
      env.scheduler.permission = 'denied';

      const result = await env.services.capture.getSettingsView({
        source: 'settings',
        trigger: 'user_retry',
      });
      if (!result.ok) throw new Error(`expected settings view: ${result.error.kind}`);
      expect(result.value).toEqual({
        config: { sourcePackages: ['com.example.bank', 'com.example.wallet'] },
        notificationAccessGranted: false,
        pharsiNotificationsEnabled: true,
        ownPermissionStatus: 'denied',
      });
      expect(env.messageCapture.calls).toEqual(['getStatus']);
      expect(env.scheduler.calls).toContain('getPermissionStatus');

      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(0);
      const trace = logs.traces.find(
        (item) => item.operation === 'capture.getSettings' && item.event === 'operation',
      );
      expect(trace).toMatchObject({
        outcome: 'ok',
        context: { source: 'settings', trigger: 'user_retry' },
      });
    });

    it('maps native status throws and invalid status shapes to CAPTURE_STATUS_CHECK_FAILED', async () => {
      await seedConfig(env, ['com.canary.bank']);

      env.messageCapture.failNext('getStatus', new Error('CANARY_STATUS_TEXT'));
      const thrown = serviceFailure(await env.services.capture.getSettingsView());
      expect(thrown).toMatchObject({
        code: IncidentCode.CAPTURE_STATUS_CHECK_FAILED,
        operation: 'capture.getSettings',
        context: {
          phase: 'capture',
          step: 'read_config',
          reason: 'unavailable',
        },
      });
      expect(JSON.stringify(thrown)).not.toContain('com.canary.bank');

      const invalidPort = withPortOverrides(env, {
        getStatus: () =>
          ({
            notificationAccessGranted: 'yes',
            notificationsEnabled: true,
          }) as unknown as CaptureNativeStatus,
      });
      const invalid = serviceFailure(await serviceWithPort(env, invalidPort).getSettingsView());
      expect(invalid).toMatchObject({
        code: IncidentCode.CAPTURE_STATUS_CHECK_FAILED,
        operation: 'capture.getSettings',
        context: {
          phase: 'capture',
          step: 'read_config',
          reason: 'unavailable',
        },
      });

      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(2);
      expect(logs.incidents.map((incident) => incident.code)).toEqual([
        IncidentCode.CAPTURE_STATUS_CHECK_FAILED,
        IncidentCode.CAPTURE_STATUS_CHECK_FAILED,
      ]);
      for (const incident of logs.incidents) {
        expect(incident.context).toMatchObject({
          phase: 'capture',
          step: 'read_config',
          reason: 'unavailable',
          source: 'capture',
        });
      }
      expect(JSON.stringify(logs)).not.toContain('CANARY_STATUS_TEXT');
      expect(JSON.stringify(logs)).not.toContain('com.canary.bank');
    });

    it('maps permission status failure results and rejected checks to CAPTURE_STATUS_CHECK_FAILED', async () => {
      env.scheduler.failNext('getPermissionStatus');
      const result = serviceFailure(await env.services.capture.getSettingsView());
      expect(result).toMatchObject({
        code: IncidentCode.CAPTURE_STATUS_CHECK_FAILED,
        operation: 'capture.getSettings',
        context: {
          phase: 'permission_check',
          step: 'permission',
          reason: 'unavailable',
        },
      });

      env.scheduler.getPermissionStatus = () => Promise.reject(new Error('CANARY_PERMISSION_TEXT'));
      const rejected = serviceFailure(await env.services.capture.getSettingsView());
      expect(rejected).toMatchObject({
        code: IncidentCode.CAPTURE_STATUS_CHECK_FAILED,
        operation: 'capture.getSettings',
        context: {
          phase: 'permission_check',
          step: 'permission',
          reason: 'unavailable',
        },
      });

      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(2);
      expect(logs.incidents[0]?.context).toMatchObject({
        phase: 'permission_check',
        step: 'permission',
        reason: 'unavailable',
      });
      expect(JSON.stringify(logs)).not.toContain('CANARY_PERMISSION_TEXT');
    });

    it('maps capture config read failures to DB_QUERY_FAILED', async () => {
      env.failNextQuery();
      const failure = serviceFailure(await env.services.capture.getSettingsView());
      expect(failure).toMatchObject({
        code: IncidentCode.DB_QUERY_FAILED,
        operation: 'capture.getSettings',
      });
      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(1);
      expect(logs.incidents[0]).toMatchObject({
        code: IncidentCode.DB_QUERY_FAILED,
        operation: 'capture.getSettings',
      });
    });
  });

  describe('saveWatchedApps and syncConfig', () => {
    it('returns validation errors inline without DB writes, sync calls, or incidents', async () => {
      const invalid = await env.services.capture.saveWatchedApps({
        packageNames: ['not a package CANARY_VALUE'],
      });
      expect(serviceValidation(invalid)).toMatchObject({
        code: 'source_invalid',
        field: 'sourcePackage',
      });
      expect(JSON.stringify(serviceValidation(invalid))).not.toContain('CANARY_VALUE');

      const duplicate = await env.services.capture.saveWatchedApps({
        packageNames: ['com.example.bank', 'com.example.bank'],
      });
      expect(serviceValidation(duplicate)).toMatchObject({
        code: 'source_invalid',
        field: 'sourcePackage',
      });

      const stored = await getCaptureConfig(env.db);
      if (!stored.ok) throw new Error('expected config read');
      expect(stored.value).toEqual({ sourcePackages: [] });
      expect(env.messageCapture.calls).toEqual([]);
      expect((await env.logger.readLogs()).incidents).toHaveLength(0);
    });

    it('replaces sources atomically with clock timestamp and syncs sorted packages', async () => {
      const result = await env.services.capture.saveWatchedApps({
        packageNames: ['com.example.wallet', 'com.canary.bank', 'com.example.pay'],
        source: 'settings',
        trigger: 'mutation',
      });
      if (!result.ok) throw new Error(`expected save success: ${result.error.kind}`);
      const sorted = ['com.canary.bank', 'com.example.pay', 'com.example.wallet'];
      expect(result.value).toEqual({ sourcePackages: sorted });

      const stored = await getCaptureConfig(env.db);
      if (!stored.ok) throw new Error('expected config read');
      expect(stored.value).toEqual({ sourcePackages: sorted });

      const rows = env.raw.exec(
        'SELECT package_name, added_at FROM capture_sources ORDER BY package_name',
      );
      expect(rows[0]?.values).toEqual(sorted.map((packageName) => [packageName, NOW_UTC]));

      expect(env.messageCapture.syncConfigCalls).toEqual([{ sourcePackages: sorted }]);
      expect(env.messageCapture.state.config.sourcePackages).toEqual(sorted);

      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(0);
      const trace = logs.traces.find(
        (item) => item.operation === 'capture.saveWatchedApps' && item.event === 'operation',
      );
      expect(trace).toMatchObject({
        outcome: 'ok',
        context: { source: 'settings', trigger: 'mutation' },
      });
    });

    it('keeps saved DB rows when native sync throws, then syncConfig retries successfully', async () => {
      env.messageCapture.failNext('syncConfig', new Error('CANARY_SYNC_TEXT'));
      const failure = serviceFailure(
        await env.services.capture.saveWatchedApps({
          packageNames: ['com.canary.bank', 'com.example.bank'],
          source: 'settings',
          trigger: 'mutation',
        }),
      );
      expect(failure).toMatchObject({
        code: IncidentCode.CAPTURE_SYNC_FAILED,
        operation: 'capture.saveWatchedApps',
        context: {
          phase: 'capture',
          step: 'config_sync',
          reason: 'unavailable',
        },
      });
      expect(JSON.stringify(failure)).not.toContain('com.canary.bank');

      const stored = await getCaptureConfig(env.db);
      if (!stored.ok) throw new Error('expected config read');
      expect(stored.value).toEqual({
        sourcePackages: ['com.canary.bank', 'com.example.bank'],
      });
      expect(env.messageCapture.syncConfigCalls).toEqual([]);

      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(1);
      expect(logs.incidents[0]).toMatchObject({
        code: IncidentCode.CAPTURE_SYNC_FAILED,
        operation: 'capture.saveWatchedApps',
        context: {
          phase: 'capture',
          step: 'config_sync',
          reason: 'unavailable',
          source: 'settings',
        },
      });
      expect(JSON.stringify(logs)).not.toContain('com.canary.bank');
      expect(JSON.stringify(logs)).not.toContain('CANARY_SYNC_TEXT');

      const retry = await env.services.capture.syncConfig({
        source: 'capture',
        trigger: 'user_retry',
      });
      if (!retry.ok) throw new Error(`expected sync retry success: ${retry.error.kind}`);
      expect(retry.value).toEqual({
        sourcePackages: ['com.canary.bank', 'com.example.bank'],
      });
      expect(env.messageCapture.syncConfigCalls).toEqual([
        { sourcePackages: ['com.canary.bank', 'com.example.bank'] },
      ]);
      const afterRetry = await env.logger.readLogs();
      expect(afterRetry.incidents).toHaveLength(1);
      const trace = afterRetry.traces.find(
        (item) => item.operation === 'capture.syncConfig' && item.event === 'operation',
      );
      expect(trace).toMatchObject({
        outcome: 'ok',
        context: { source: 'capture', trigger: 'user_retry' },
      });
    });

    it('maps syncConfig native throws and config read failures', async () => {
      await seedConfig(env, ['com.canary.bank']);
      env.messageCapture.failNext('syncConfig');
      const syncFailure = serviceFailure(
        await env.services.capture.syncConfig({
          source: 'capture',
          trigger: 'restore_complete',
        }),
      );
      expect(syncFailure).toMatchObject({
        code: IncidentCode.CAPTURE_SYNC_FAILED,
        operation: 'capture.syncConfig',
        context: {
          phase: 'capture',
          step: 'config_sync',
          reason: 'unavailable',
          source: 'capture',
          trigger: 'restore_complete',
        },
      });

      env.failNextQuery();
      const readFailure = serviceFailure(await env.services.capture.syncConfig());
      expect(readFailure).toMatchObject({
        code: IncidentCode.DB_QUERY_FAILED,
        operation: 'capture.syncConfig',
      });
      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(2);
      expect(logs.incidents.map((incident) => incident.code).sort()).toEqual(
        [IncidentCode.CAPTURE_SYNC_FAILED, IncidentCode.DB_QUERY_FAILED].sort(),
      );
    });

    it('maps DB write and post-write config read failures without syncing', async () => {
      env.raw.run(
        "CREATE TRIGGER abort_capture_sources BEFORE INSERT ON capture_sources BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;",
      );
      const writeFailure = serviceFailure(
        await env.services.capture.saveWatchedApps({
          packageNames: ['com.example.bank'],
        }),
      );
      expect(writeFailure).toMatchObject({
        code: IncidentCode.DB_WRITE_FAILED,
        operation: 'capture.saveWatchedApps',
      });
      expect(env.messageCapture.calls).toEqual([]);
      env.raw.run('DROP TRIGGER abort_capture_sources');

      env.failNextQuery();
      const readAfterWrite = serviceFailure(
        await env.services.capture.saveWatchedApps({
          packageNames: ['com.canary.bank'],
        }),
      );
      expect(readAfterWrite).toMatchObject({
        code: IncidentCode.DB_QUERY_FAILED,
        operation: 'capture.saveWatchedApps',
      });
      expect(env.messageCapture.calls).toEqual([]);
      const stored = await getCaptureConfig(env.db);
      if (!stored.ok) throw new Error('expected config read');
      expect(stored.value).toEqual({ sourcePackages: ['com.canary.bank'] });
      expect((await env.logger.readLogs()).incidents).toHaveLength(2);
    });
  });

  describe('installed apps and icons', () => {
    it('lists installed apps and maps native rejection to CAPTURE_APPS_LIST_FAILED', async () => {
      const apps = [
        { packageName: 'com.example.bank', label: 'Example Bank' },
        { packageName: 'com.example.wallet', label: 'Example Wallet' },
      ];
      env.messageCapture.setApps(apps);
      const okResult = await env.services.capture.listInstalledApps({
        source: 'capture',
        trigger: 'screen_load',
      });
      if (!okResult.ok) throw new Error(`expected apps list: ${okResult.error.kind}`);
      expect(okResult.value).toEqual(apps);

      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(0);
      const trace = logs.traces.find(
        (item) => item.operation === 'capture.listInstalledApps' && item.event === 'operation',
      );
      expect(trace).toMatchObject({
        outcome: 'ok',
        context: { source: 'capture', trigger: 'screen_load' },
      });

      env.messageCapture.failNext('listInstalledApps', new Error('CANARY_APPS_TEXT'));
      const failure = serviceFailure(await env.services.capture.listInstalledApps());
      expect(failure).toMatchObject({
        code: IncidentCode.CAPTURE_APPS_LIST_FAILED,
        operation: 'capture.listInstalledApps',
        context: {
          phase: 'capture',
          step: 'list_apps',
          reason: 'unavailable',
        },
      });
      expect(JSON.stringify(failure)).not.toContain('Example Bank');
      const afterFailure = await env.logger.readLogs();
      expect(afterFailure.incidents).toHaveLength(1);
      expect(afterFailure.incidents[0]).toMatchObject({
        code: IncidentCode.CAPTURE_APPS_LIST_FAILED,
        operation: 'capture.listInstalledApps',
        context: {
          phase: 'capture',
          step: 'list_apps',
          reason: 'unavailable',
        },
      });
      expect(JSON.stringify(afterFailure)).not.toContain('CANARY_APPS_TEXT');
    });

    it('returns the app icon, and returns ok null on failure or invalid packages without incidents', async () => {
      env.messageCapture.setIcon('com.example.bank', 'base64-png-icon');
      const icon = await env.services.capture.getAppIcon('com.example.bank', {
        source: 'capture',
        trigger: 'screen_load',
      });
      expect(icon).toEqual({ ok: true, value: 'base64-png-icon' });
      expect(env.messageCapture.iconRequests).toEqual(['com.example.bank']);

      env.messageCapture.failNext('getAppIcon', new Error('CANARY_ICON_TEXT'));
      const failed = await env.services.capture.getAppIcon('com.example.bank');
      expect(failed).toEqual({ ok: true, value: null });

      for (const invalidPackage of ['', 'bad package', 'com.pharsi.app']) {
        const invalid = await env.services.capture.getAppIcon(invalidPackage);
        expect(invalid).toEqual({ ok: true, value: null });
      }
      const missing = await env.services.capture.getAppIcon('com.example.missing');
      expect(missing).toEqual({ ok: true, value: null });
      expect(env.messageCapture.iconRequests).toEqual([
        'com.example.bank',
        'com.example.bank',
        'com.example.missing',
      ]);

      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(0);
      expect(JSON.stringify(logs)).not.toContain('CANARY_ICON_TEXT');
    });
  });

  describe('takeCapture', () => {
    it('converts a pending candidate to a view and removes it from the port', async () => {
      env.messageCapture.setPending([VALID_CANDIDATE]);
      const result = await env.services.capture.takeCapture('cap-1', {
        source: 'capture',
        trigger: 'screen_load',
      });
      if (!result.ok || result.value === null) {
        throw new Error(`expected capture candidate: ${result.ok ? 'null' : result.error.kind}`);
      }
      expect(result.value).toEqual({
        id: 'cap-1',
        sourcePackage: 'com.example.bank',
        sourceAppLabel: 'Example Bank',
        kind: 'expense',
        amountMinor: 125_000,
        occurredOn: '2026-12-21',
        capturedAt: 1_797_000_000_000,
      });
      expect(Object.keys(result.value).sort()).toEqual([
        'amountMinor',
        'capturedAt',
        'id',
        'kind',
        'occurredOn',
        'sourceAppLabel',
        'sourcePackage',
      ]);
      expect('notificationKey' in result.value).toBe(false);
      expect(env.messageCapture.state.pending.size).toBe(0);
      expect(env.messageCapture.takeCaptureIds).toEqual(['cap-1']);

      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(0);
      const trace = logs.traces.find(
        (item) => item.operation === 'capture.takeCapture' && item.event === 'operation',
      );
      expect(trace).toMatchObject({
        outcome: 'ok',
        context: { source: 'capture', trigger: 'screen_load' },
      });
    });

    it('accepts income candidates and never copies extra native fields', async () => {
      env.messageCapture.setPending([
        {
          ...VALID_CANDIDATE,
          id: 'cap-income',
          kind: 'income',
          amountMinor: 50_000,
          occurredOn: '2026-12-20',
        },
      ]);
      const result = await env.services.capture.takeCapture('cap-income');
      if (!result.ok) throw new Error(`expected income candidate: ${result.error.kind}`);
      expect(result.value).toMatchObject({
        id: 'cap-income',
        kind: 'income',
        amountMinor: 50_000,
        occurredOn: '2026-12-20',
      });
    });

    it('returns ok null when the candidate is missing and rejects an empty id', async () => {
      const missing = await env.services.capture.takeCapture('missing-id');
      expect(missing).toEqual({ ok: true, value: null });
      expect(env.messageCapture.takeCaptureIds).toEqual(['missing-id']);

      for (const invalidId of ['', '   ']) {
        const failure = serviceFailure(await env.services.capture.takeCapture(invalidId));
        expect(failure).toMatchObject({
          code: IncidentCode.CAPTURE_READ_FAILED,
          operation: 'capture.takeCapture',
          context: {
            phase: 'capture',
            step: 'take_capture',
            reason: 'invalid_settings',
          },
        });
      }
      expect(env.messageCapture.takeCaptureIds).toEqual(['missing-id']);
      expect((await env.logger.readLogs()).incidents).toHaveLength(2);
    });

    it('maps native takeCapture throws to CAPTURE_READ_FAILED', async () => {
      env.messageCapture.failNext('takeCapture', new Error('CANARY_READ_TEXT'));
      const failure = serviceFailure(await env.services.capture.takeCapture('cap-1'));
      expect(failure).toMatchObject({
        code: IncidentCode.CAPTURE_READ_FAILED,
        operation: 'capture.takeCapture',
        context: {
          phase: 'capture',
          step: 'take_capture',
          reason: 'unavailable',
        },
      });
      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(1);
      expect(JSON.stringify(logs)).not.toContain('CANARY_READ_TEXT');
    });

    it('rejects malformed native candidates with CAPTURE_READ_FAILED invalid_settings', async () => {
      const invalidCandidates: readonly unknown[] = [
        'not-an-object',
        [],
        { ...VALID_CANDIDATE, id: '' },
        { ...VALID_CANDIDATE, sourcePackage: 'com.pharsi.app' },
        { ...VALID_CANDIDATE, sourcePackage: 'bad package' },
        { ...VALID_CANDIDATE, sourceAppLabel: 42 },
        { ...VALID_CANDIDATE, kind: 'transfer' },
        { ...VALID_CANDIDATE, amountMinor: 0 },
        { ...VALID_CANDIDATE, amountMinor: 10_000_000_000 },
        { ...VALID_CANDIDATE, amountMinor: 1.5 },
        { ...VALID_CANDIDATE, occurredOn: '2026-02-30' },
        { ...VALID_CANDIDATE, occurredOn: 'not-a-date' },
        { ...VALID_CANDIDATE, occurredOn: 2026_1221 },
        { ...VALID_CANDIDATE, capturedAt: -1 },
        { ...VALID_CANDIDATE, capturedAt: 1.5 },
      ];

      for (const invalid of invalidCandidates) {
        const port = withPortOverrides(env, {
          takeCapture: () => invalid as PendingCaptureCandidate | null,
        });
        const failure = serviceFailure(await serviceWithPort(env, port).takeCapture('cap-1'));
        expect(failure).toMatchObject({
          code: IncidentCode.CAPTURE_READ_FAILED,
          operation: 'capture.takeCapture',
          context: {
            phase: 'capture',
            step: 'take_capture',
            reason: 'invalid_settings',
          },
        });
        expect(JSON.stringify(failure)).not.toContain('Example Bank');
        expect(JSON.stringify(failure)).not.toContain('125000');
      }
      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(invalidCandidates.length);
      for (const incident of logs.incidents) {
        expect(incident.context).toMatchObject({
          phase: 'capture',
          step: 'take_capture',
          reason: 'invalid_settings',
          source: 'capture',
        });
      }
    });
  });

  describe('consumeServiceFailures', () => {
    it('returns ok with zero failures and resets health without incidents', async () => {
      const result = await env.services.capture.consumeServiceFailures({
        source: 'capture',
        trigger: 'app_start',
      });
      expect(result).toEqual({ ok: true, value: { failures: 0 } });
      expect(env.messageCapture.calls).toEqual(['consumeServiceFailures']);
      expect(env.messageCapture.state.health).toEqual({
        failures: 0,
        lastStep: null,
        lastReason: null,
      });

      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(0);
      const trace = logs.traces.find(
        (item) => item.operation === 'capture.consumeServiceFailures' && item.event === 'operation',
      );
      expect(trace).toMatchObject({
        outcome: 'ok',
        context: { source: 'capture', trigger: 'app_start' },
      });
    });

    it('maps positive service health counters to CAPTURE_SERVICE_FAILED safe context', async () => {
      const cases = [
        { nativeStep: 'parse_notification', step: 'parse_notification', reason: 'os_error' },
        { nativeStep: 'store_pending', step: 'store_pending', reason: 'unavailable' },
        { nativeStep: 'post_notification', step: 'post_notification', reason: 'constraint' },
        { nativeStep: 'config_read', step: 'read_config', reason: 'unknown' },
      ] as const;

      for (const entry of cases) {
        env.messageCapture.setHealth({
          failures: 2,
          lastStep: entry.nativeStep,
          lastReason: entry.reason,
        });
        const failure = serviceFailure(
          await env.services.capture.consumeServiceFailures({
            source: 'capture',
            trigger: 'app_foreground',
          }),
        );
        expect(failure).toMatchObject({
          code: IncidentCode.CAPTURE_SERVICE_FAILED,
          operation: 'capture.consumeServiceFailures',
          context: {
            phase: 'capture',
            step: entry.step,
            reason: entry.reason,
            source: 'capture',
            trigger: 'app_foreground',
          },
        });
        expect(Object.keys(failure.context).sort()).toEqual([
          'phase',
          'reason',
          'source',
          'step',
          'trigger',
        ]);
        expect(sanitizeContext(failure.context)).toEqual(failure.context);
        expect(env.messageCapture.state.health).toEqual({
          failures: 0,
          lastStep: null,
          lastReason: null,
        });
      }

      env.messageCapture.setHealth({ failures: 1, lastStep: null, lastReason: null });
      const fallback = serviceFailure(await env.services.capture.consumeServiceFailures());
      expect(fallback).toMatchObject({
        code: IncidentCode.CAPTURE_SERVICE_FAILED,
        operation: 'capture.consumeServiceFailures',
        context: {
          phase: 'capture',
          step: 'parse_notification',
          reason: 'unknown',
        },
      });

      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(cases.length + 1);
      for (const incident of logs.incidents) {
        expect(incident.code).toBe(IncidentCode.CAPTURE_SERVICE_FAILED);
        expect(JSON.stringify(incident.context)).not.toContain('com.');
        expect(JSON.stringify(incident.context)).not.toContain('125000');
      }
    });

    it('maps native throws, invalid native health shapes, and missing fields safely', async () => {
      env.messageCapture.failNext('consumeServiceFailures', new Error('CANARY_HEALTH_TEXT'));
      const thrown = serviceFailure(await env.services.capture.consumeServiceFailures());
      expect(thrown).toMatchObject({
        code: IncidentCode.CAPTURE_SERVICE_FAILED,
        operation: 'capture.consumeServiceFailures',
        context: {
          phase: 'capture',
          step: 'consume_service_health',
          reason: 'os_error',
        },
      });

      const invalidHealths: readonly unknown[] = [
        null,
        'bad-health',
        { failures: -1, lastStep: null, lastReason: null },
        { failures: 1.5, lastStep: null, lastReason: null },
        { failures: 1, lastStep: 'bad_step', lastReason: 'os_error' },
        { failures: 1, lastStep: 'store_pending', lastReason: 'bad_reason' },
      ];
      const before = (await env.logger.readLogs()).incidents.length;
      for (const invalid of invalidHealths) {
        const port = withPortOverrides(env, {
          consumeServiceFailures: () => invalid as CaptureServiceHealth,
        });
        const failure = serviceFailure(await serviceWithPort(env, port).consumeServiceFailures());
        expect(failure).toMatchObject({
          code: IncidentCode.CAPTURE_SERVICE_FAILED,
          operation: 'capture.consumeServiceFailures',
          context: {
            phase: 'capture',
            step: 'consume_service_health',
            reason: 'unknown',
          },
        });
      }

      const logs = await env.logger.readLogs();
      expect(logs.incidents).toHaveLength(before + invalidHealths.length);
      expect(JSON.stringify(logs)).not.toContain('CANARY_HEALTH_TEXT');
    });
  });

  it('exposes no ignore-rule or phrase configuration on the service or port surfaces', () => {
    type ForbiddenCaptureKeys =
      | 'addIgnoreRule'
      | 'saveIgnoreRule'
      | 'listIgnoreRules'
      | 'ignorePhrase'
      | 'ignorePhrases'
      | 'setIgnorePhrase'
      | 'rulePhrase';
    const serviceHasNoRuleKey: Extract<keyof CaptureService, ForbiddenCaptureKeys> extends never
      ? true
      : never = true;
    const portHasNoRuleKey: Extract<keyof MessageCapturePort, ForbiddenCaptureKeys> extends never
      ? true
      : never = true;
    expect(serviceHasNoRuleKey).toBe(true);
    expect(portHasNoRuleKey).toBe(true);

    const serviceRecord = env.services.capture as unknown as Record<string, unknown>;
    expect(Object.keys(serviceRecord).some((key) => /ignore|phrase|rule/i.test(key))).toBe(false);
    expect(Object.keys(env.messageCapture).some((key) => /ignore|phrase|rule/i.test(key))).toBe(
      false,
    );
  });
});
