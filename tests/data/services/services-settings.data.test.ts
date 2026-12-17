import { IncidentCode } from '@/domain/errors';
import { requireTotalMinor } from '@/services/service-helpers';
import {
  createServiceEnv,
  serviceFailure,
  serviceValidation,
  type ServiceTestEnvironment,
} from './helpers';

describe('settings service (data, sql.js)', () => {
  let env: ServiceTestEnvironment;

  beforeEach(async () => {
    env = await createServiceEnv();
  });

  afterEach(() => {
    env.close();
  });

  it('rejects invalid totals in the shared helper', () => {
    expect(requireTotalMinor(0)).toBe(0);
    expect(() => requireTotalMinor(-1)).toThrow(RangeError);
    expect(() => requireTotalMinor(1.5)).toThrow(RangeError);
  });

  it('reads fresh default settings and backup status with a query trace', async () => {
    const result = await env.services.settings.getSettings({ source: 'settings' });
    if (!result.ok) throw new Error('expected settings view');
    expect(result.value.settings).toMatchObject({
      themeMode: 'system',
      reminderEnabled: true,
      reminderHour: 21,
      reminderMinute: 0,
      onboardingCompletedAt: null,
      trackingStartedOn: null,
      lastBackupAt: null,
      lastBackupFileName: null,
    });
    expect(result.value.backup).toEqual({
      lastBackupAt: null,
      lastBackupFileName: null,
      ageDays: null,
      ageLabel: null,
      stale: true,
    });
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(logs.traces).toContainEqual(
      expect.objectContaining({ operation: 'db.query', outcome: 'ok', event: 'operation' }),
    );
    const completion = logs.traces.find((trace) => trace.event === 'operation');
    expect(completion?.context.source).toBe('settings');
    expect(completion?.context.phase).toBe('query');
  });

  it('completes onboarding using the local clock date and saves reminder settings once', async () => {
    env.clock.setNow('2029-12-31T20:00:00.000Z');
    const result = await env.services.settings.completeOnboarding({
      themeMode: 'dark',
      reminderEnabled: true,
      reminderHour: 7,
      reminderMinute: 30,
    });
    if (!result.ok) throw new Error('expected onboarding success');
    expect(result.value).toMatchObject({
      themeMode: 'dark',
      reminderEnabled: true,
      reminderHour: 7,
      reminderMinute: 30,
      trackingStartedOn: '2030-01-01',
      onboardingCompletedAt: '2029-12-31T20:00:00.000Z',
      updatedAt: '2029-12-31T20:00:00.000Z',
    });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    const completion = logs.traces.find(
      (trace) => trace.operation === 'onboarding.complete' && trace.event === 'operation',
    );
    expect(completion?.outcome).toBe('ok');
    expect(completion?.context.source).toBe('onboarding');
    expect(completion?.context.trigger).toBe('onboarding_start');

    // Second completion is an unreachable-state validation error, never an incident.
    const second = await env.services.settings.completeOnboarding({
      themeMode: 'system',
      reminderEnabled: false,
      reminderHour: 9,
      reminderMinute: 0,
    });
    expect(serviceValidation(second)).toMatchObject({
      code: 'input_invalid',
      field: 'onboarding',
    });
    const afterSecond = await env.logger.readLogs();
    expect(afterSecond.incidents).toHaveLength(0);
  });

  it('rejects invalid onboarding fields as validation errors without incidents', async () => {
    const badTheme = await env.services.settings.completeOnboarding({
      themeMode: 'blue',
      reminderEnabled: true,
      reminderHour: 21,
      reminderMinute: 0,
    });
    expect(serviceValidation(badTheme)).toMatchObject({ field: 'themeMode' });

    const badHour = await env.services.settings.completeOnboarding({
      themeMode: 'system',
      reminderEnabled: true,
      reminderHour: 24,
      reminderMinute: 0,
    });
    expect(serviceValidation(badHour)).toMatchObject({ field: 'reminderHour' });

    const badMinute = await env.services.settings.completeOnboarding({
      themeMode: 'system',
      reminderEnabled: true,
      reminderHour: 21,
      reminderMinute: 60,
    });
    expect(serviceValidation(badMinute)).toMatchObject({ field: 'reminderMinute' });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(logs.traces).toHaveLength(0);
  });

  it('updates theme and rejects invalid theme modes without an incident', async () => {
    env.clock.advance(60_000);
    const updated = await env.services.settings.updateTheme({ themeMode: 'dark' });
    if (!updated.ok) throw new Error('expected theme update');
    expect(updated.value.themeMode).toBe('dark');
    expect(updated.value.updatedAt).toBe('2030-01-01T10:01:00.000Z');

    const invalid = await env.services.settings.updateTheme({ themeMode: 'blue' });
    expect(serviceValidation(invalid)).toMatchObject({ code: 'input_invalid', field: 'themeMode' });

    const stored = await env.services.settings.getSettings();
    if (!stored.ok) throw new Error('expected settings');
    expect(stored.value.settings.themeMode).toBe('dark');
    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(0);
    expect(
      logs.traces.filter(
        (trace) => trace.operation === 'settings.update' && trace.outcome === 'ok',
      ),
    ).toHaveLength(1);
  });

  it('updates reminder preference/time and validates ranges as expected outcomes', async () => {
    const updated = await env.services.settings.updateReminder({
      reminderEnabled: false,
      reminderHour: 6,
      reminderMinute: 15,
      trigger: 'toggle_off',
    });
    if (!updated.ok) throw new Error('expected reminder update');
    expect(updated.value).toMatchObject({
      reminderEnabled: false,
      reminderHour: 6,
      reminderMinute: 15,
    });
    const trace = (await env.logger.readLogs()).traces.find(
      (item) => item.operation === 'settings.update' && item.outcome === 'ok',
    );
    expect(trace?.context.trigger).toBe('toggle_off');

    const badHour = await env.services.settings.updateReminder({
      reminderEnabled: true,
      reminderHour: 24,
      reminderMinute: 0,
    });
    expect(serviceValidation(badHour)).toMatchObject({ field: 'reminderHour' });

    const badMinute = await env.services.settings.updateReminder({
      reminderEnabled: true,
      reminderHour: 21,
      reminderMinute: 60,
    });
    expect(serviceValidation(badMinute)).toMatchObject({ field: 'reminderMinute' });

    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('records backup status age/stale labels and validates backup metadata', async () => {
    env.clock.setNow('2030-01-01T10:00:00.000Z');
    const saved = await env.services.settings.updateLastBackupInfo({
      lastBackupAt: '2029-12-30T20:00:00.000Z',
      lastBackupFileName: 'pharsi-backup-20261217-210000.json',
    });
    if (!saved.ok) throw new Error('expected last backup update');
    expect(saved.value.lastBackupAt).toBe('2029-12-30T20:00:00.000Z');

    const view = await env.services.settings.getSettings();
    if (!view.ok) throw new Error('expected settings view');
    // 2029-12-30T20:00Z is 2029-12-31 01:45 in Asia/Kathmandu; now is 2030-01-01 local.
    expect(view.value.backup).toEqual({
      lastBackupAt: '2029-12-30T20:00:00.000Z',
      lastBackupFileName: 'pharsi-backup-20261217-210000.json',
      ageDays: 1,
      ageLabel: 'yesterday',
      stale: false,
    });

    const staleUpdate = await env.services.settings.updateLastBackupInfo({
      lastBackupAt: '2029-12-20T10:00:00.000Z',
      lastBackupFileName: 'pharsi-backup-old.json',
    });
    if (!staleUpdate.ok) throw new Error('expected stale backup update');
    const staleView = await env.services.settings.getSettings();
    if (!staleView.ok) throw new Error('expected stale settings view');
    expect(staleView.value.backup.ageDays).toBe(12);
    expect(staleView.value.backup.ageLabel).toBe('12 days ago');
    expect(staleView.value.backup.stale).toBe(true);

    const badTime = await env.services.settings.updateLastBackupInfo({
      lastBackupAt: 'not-a-time',
      lastBackupFileName: 'name.json',
    });
    expect(serviceValidation(badTime)).toMatchObject({ field: 'lastBackupAt' });

    const emptyName = await env.services.settings.updateLastBackupInfo({
      lastBackupAt: '2029-12-20T10:00:00.000Z',
      lastBackupFileName: '',
    });
    expect(serviceValidation(emptyName)).toMatchObject({ field: 'lastBackupFileName' });

    const longName = await env.services.settings.updateLastBackupInfo({
      lastBackupAt: '2029-12-20T10:00:00.000Z',
      lastBackupFileName: 'x'.repeat(256),
    });
    expect(serviceValidation(longName)).toMatchObject({ field: 'lastBackupFileName' });

    expect((await env.logger.readLogs()).incidents).toHaveLength(0);
  });

  it('maps an injected write failure to DB_WRITE_FAILED with one correlated incident', async () => {
    env.raw.run(
      "CREATE TRIGGER abort_settings_update BEFORE UPDATE ON app_settings BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;",
    );
    const failure = serviceFailure(await env.services.settings.updateTheme({ themeMode: 'dark' }));
    expect(failure.code).toBe(IncidentCode.DB_WRITE_FAILED);
    expect(failure.operation).toBe('settings.update');

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.DB_WRITE_FAILED,
      operation: 'settings.update',
      correlationId: failure.correlationId,
      incidentId: failure.incidentId,
    });
    expect(
      logs.traces.find(
        (trace) => trace.event === 'operation' && trace.correlationId === failure.correlationId,
      ),
    ).toMatchObject({ outcome: 'failed' });

    const stored = await env.services.settings.getSettings();
    if (!stored.ok) throw new Error('expected settings after failed write');
    expect(stored.value.settings.themeMode).toBe('system');
  });

  it('maps an injected read failure to DB_QUERY_FAILED with one correlated incident', async () => {
    env.failNextQuery();
    const failure = serviceFailure(await env.services.settings.getSettings());
    expect(failure.code).toBe(IncidentCode.DB_QUERY_FAILED);
    expect(failure.operation).toBe('db.query');
    expect(failure.context).toMatchObject({ phase: 'query' });

    const logs = await env.logger.readLogs();
    expect(logs.incidents).toHaveLength(1);
    expect(logs.incidents[0]).toMatchObject({
      code: IncidentCode.DB_QUERY_FAILED,
      correlationId: failure.correlationId,
      operation: 'db.query',
    });
    expect(logs.traces.some((trace) => trace.event === 'step')).toBe(false);
    expect(
      logs.traces.find(
        (trace) => trace.event === 'operation' && trace.correlationId === failure.correlationId,
      )?.outcome,
    ).toBe('failed');
  });
});
